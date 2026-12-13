/**
 * Online backups, restore, and portable config export/import.
 *
 * Backups use the SQLite online-backup API (better-sqlite3 `.backup()`), so a
 * consistent snapshot is taken without closing the live handle. Every backup
 * is verified with `PRAGMA integrity_check` before it is reported as good.
 *
 * Restore is deliberately path-based: it never mutates a live handle. Close
 * the current handle (see `restoreAndReopen` for the close/copy/reopen
 * sequence), copy the verified backup over the target file, then reopen.
 *
 * Config export bundles the portable surface — settings, sources, download
 * profiles, monitors, favorites — as one versioned JSON document. Source
 * credentials are never exported. Secret-looking values are redacted unless
 * the caller opts in with `includeSecrets` AND supplies an explicit
 * `exportKey`; the key itself is never stored, only a fingerprint of it, and
 * import of a secret-bearing document requires the matching key.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import Database from 'better-sqlite3';
import { AppError } from '@grabber/shared';
import { openDatabase, type DbHandle } from './db.js';
import { migrate } from './migrate.js';
import {
  downloadProfiles,
  favorites,
  monitors,
  settings,
  sources,
} from './schema.js';

export type SettingsRow = typeof settings.$inferSelect;
export type SourceRow = typeof sources.$inferSelect;
export type ProfileRow = typeof downloadProfiles.$inferSelect;
export type MonitorRow = typeof monitors.$inferSelect;
export type FavoriteRow = typeof favorites.$inferSelect;

const REDACTED = '[REDACTED]';
const SECRET_KEY_PATTERN =
  /password|passwd|secret|token|api[-_]?key|credential|cookie|authorization|private[-_]?key/i;
const BACKUP_FILE_PATTERN = /^grabber-backup-.*\.sqlite$/;

export interface BackupInfo {
  /** Absolute or caller-rooted path to the backup file. */
  path: string;
  fileName: string;
  /** ISO timestamp parsed from the backup file mtime. */
  createdAt: string;
  sizeBytes: number;
  /** Present only when the caller asked for verification (`listBackups`). */
  integrityOk?: boolean;
}

export interface IntegrityResult {
  ok: boolean;
  messages: string[];
}

export interface CreateBackupOptions {
  /** Timestamp used for the file name (defaults to now); injectable for tests. */
  at?: Date;
}

export interface ExportConfigOptions {
  /** Include secret-looking values instead of redacting them. */
  includeSecrets?: boolean;
  /**
   * Explicit key required whenever `includeSecrets` is true. Only a short
   * SHA-256 fingerprint is stored in the export; the key itself never is.
   */
  exportKey?: string;
  /** Timestamp stamped into the document (defaults to now). */
  now?: Date;
}

export interface ImportConfigOptions {
  /** Key that must match the fingerprint of a secret-bearing export. */
  secretKey?: string;
}

export interface ConfigExport {
  format: 'grabber-config';
  version: 1;
  exportedAt: string;
  containsSecrets: boolean;
  exportKeyFingerprint?: string;
  settings: Record<string, string>;
  sources: SourceRow[];
  profiles: ProfileRow[];
  monitors: MonitorRow[];
  favorites: FavoriteRow[];
}

export interface ImportConfigResult {
  inserted: { settings: number; sources: number; profiles: number; monitors: number; favorites: number };
  skipped: { settings: number; sources: number; profiles: number; monitors: number; favorites: number };
}

export interface RestoreResult {
  targetPath: string;
  /** Copy of the previous target kept beside it, or null when there was none. */
  safetyBackupPath: string | null;
}

function stamp(date: Date): string {
  return date.toISOString().replace(/[:.]/g, '-');
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isSecretKey(key: string): boolean {
  return SECRET_KEY_PATTERN.test(key);
}

/** Deep-redact secret-looking values in parsed JSON-shaped data. */
export function redactSecrets(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => redactSecrets(item));
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      out[key] = isSecretKey(key) ? REDACTED : redactSecrets(entry);
    }
    return out;
  }
  return value;
}

/** Redact a JSON-text column (e.g. a source `config` blob) when it parses. */
function redactJsonText(text: string): string {
  try {
    const parsed: unknown = JSON.parse(text);
    if (isPlainObject(parsed) || Array.isArray(parsed)) return JSON.stringify(redactSecrets(parsed));
  } catch {
    // Not JSON — leave the opaque text untouched.
  }
  return text;
}

function redactRow<T extends Record<string, unknown>>(row: T): T {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (isSecretKey(key)) out[key] = REDACTED;
    else if (typeof value === 'string') out[key] = redactJsonText(value);
    else out[key] = redactSecrets(value);
  }
  return out as T;
}

function keyFingerprint(key: string): string {
  return createHash('sha256').update(key).digest('hex').slice(0, 16);
}

/**
 * Run `PRAGMA integrity_check` against a database file without modifying it.
 * A missing or non-database file reports `ok: false` instead of throwing.
 */
export function checkIntegrity(filePath: string): IntegrityResult {
  if (!fs.existsSync(filePath)) return { ok: false, messages: ['backup file does not exist'] };
  let db: Database.Database | undefined;
  try {
    db = new Database(filePath, { readonly: true, fileMustExist: true });
    const rows = db.pragma('integrity_check', { simple: false }) as Array<{ integrity_check: string }>;
    const messages = rows.map((r) => r.integrity_check);
    const ok = messages.length === 1 && messages[0] === 'ok';
    return { ok, messages };
  } catch (err) {
    return { ok: false, messages: [err instanceof Error ? err.message : String(err)] };
  } finally {
    db?.close();
  }
}

function uniqueBackupPath(backupsDir: string, at: Date): string {
  const base = `grabber-backup-${stamp(at)}.sqlite`;
  let candidate = path.join(backupsDir, base);
  for (let n = 2; fs.existsSync(candidate); n += 1) {
    candidate = path.join(backupsDir, `grabber-backup-${stamp(at)}-${n}.sqlite`);
  }
  return candidate;
}

/** Take an online backup of a raw better-sqlite3 handle into `backupsDir`. */
export async function createBackupFromSqlite(
  sqlite: Database.Database,
  backupsDir: string,
  opts: CreateBackupOptions = {},
): Promise<BackupInfo> {
  fs.mkdirSync(backupsDir, { recursive: true });
  const dest = uniqueBackupPath(backupsDir, opts.at ?? new Date());
  await sqlite.backup(dest);
  const integrity = checkIntegrity(dest);
  if (!integrity.ok) {
    try {
      fs.unlinkSync(dest);
    } catch {
      // Best effort: the throw below carries the real failure.
    }
    throw new AppError(
      'INTERNAL',
      `Backup integrity check failed: ${integrity.messages.join('; ') || 'unknown error'}`,
      500,
      { path: dest, messages: integrity.messages },
    );
  }
  const stat = fs.statSync(dest);
  return {
    path: dest,
    fileName: path.basename(dest),
    createdAt: stat.mtime.toISOString(),
    sizeBytes: stat.size,
    integrityOk: true,
  };
}

/** Take an online backup through a live `DbHandle` (SQLite driver only). */
export function createBackup(
  handle: DbHandle,
  backupsDir: string,
  opts: CreateBackupOptions = {},
): Promise<BackupInfo> {
  if (handle.sqlite === null) {
    throw new AppError('UNSUPPORTED', 'Online backup requires the SQLite driver');
  }
  return createBackupFromSqlite(handle.sqlite, backupsDir, opts);
}

/** List backups in a directory, newest first. A missing directory lists empty. */
export function listBackups(backupsDir: string, opts: { verify?: boolean } = {}): BackupInfo[] {
  if (!fs.existsSync(backupsDir)) return [];
  const found: BackupInfo[] = [];
  for (const fileName of fs.readdirSync(backupsDir)) {
    if (!BACKUP_FILE_PATTERN.test(fileName)) continue;
    const full = path.join(backupsDir, fileName);
    const stat = fs.statSync(full);
    if (!stat.isFile()) continue;
    const info: BackupInfo = {
      path: full,
      fileName,
      createdAt: stat.mtime.toISOString(),
      sizeBytes: stat.size,
    };
    if (opts.verify === true) info.integrityOk = checkIntegrity(full).ok;
    found.push(info);
  }
  found.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.fileName.localeCompare(a.fileName));
  return found;
}

/**
 * Copy a verified backup over `targetPath`. Path-based by design: the caller
 * owns closing any live handle on the target first. The previous target (if
 * any) is kept as a `.pre-restore-*.bak` sibling, and stale WAL/SHM sidecars
 * of the target are removed so they cannot be replayed onto the restored file.
 */
export function restoreFromBackup(backupPath: string, targetPath: string): RestoreResult {
  const source = path.resolve(backupPath);
  const target = path.resolve(targetPath);
  if (source === target) {
    throw new AppError('BAD_REQUEST', 'Backup source and restore target must differ');
  }
  const integrity = checkIntegrity(source);
  if (!integrity.ok) {
    throw new AppError('VALIDATION', `Backup failed integrity check: ${integrity.messages.join('; ') || 'unknown'}`, 422, {
      path: source,
      messages: integrity.messages,
    });
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const at = new Date();
  let safetyBackupPath: string | null = null;
  if (fs.existsSync(target)) {
    safetyBackupPath = `${target}.pre-restore-${stamp(at)}.bak`;
    fs.copyFileSync(target, safetyBackupPath);
  }
  const tmp = `${target}.restore-tmp-${stamp(at)}`;
  fs.copyFileSync(source, tmp);
  fs.renameSync(tmp, target);
  for (const suffix of ['-wal', '-shm', '-journal']) {
    try {
      fs.rmSync(`${target}${suffix}`, { force: true });
    } catch {
      // A sidecar that cannot be removed cannot shadow the restored file on
      // most filesystems; the copy above is the authoritative restore.
    }
  }
  return { targetPath: target, safetyBackupPath };
}

/**
 * Close `handle`, restore `backupPath` over `targetPath`, reopen, and
 * (optionally) apply pending migrations. On restore failure the previous
 * database is reopened so the caller is never left handle-less.
 */
export function restoreAndReopen(opts: {
  handle: DbHandle;
  backupPath: string;
  targetPath: string;
  migrationsDir?: string;
}): DbHandle & RestoreResult {
  const integrity = checkIntegrity(opts.backupPath);
  if (!integrity.ok) {
    throw new AppError('VALIDATION', `Backup failed integrity check: ${integrity.messages.join('; ') || 'unknown'}`, 422, {
      path: opts.backupPath,
      messages: integrity.messages,
    });
  }
  opts.handle.close();
  let result: RestoreResult;
  try {
    result = restoreFromBackup(opts.backupPath, opts.targetPath);
  } catch (err) {
    try {
      const reopened = openDatabase({ location: opts.targetPath, driver: 'sqlite' });
      if (opts.migrationsDir !== undefined && reopened.sqlite !== null) migrate(reopened.sqlite, opts.migrationsDir);
    } catch {
      // Original error is the one that matters.
    }
    throw err;
  }
  const handle = openDatabase({ location: opts.targetPath, driver: 'sqlite' });
  if (opts.migrationsDir !== undefined && handle.sqlite !== null) migrate(handle.sqlite, opts.migrationsDir);
  return Object.assign(handle, result);
}

/**
 * Export the portable configuration surface as one versioned JSON document.
 * Source credentials are never included. Unless `includeSecrets` is set
 * (with an explicit `exportKey`), secret-looking keys and values nested in
 * JSON columns are replaced with `[REDACTED]`.
 */
export function exportConfig(handle: DbHandle, opts: ExportConfigOptions = {}): ConfigExport {
  const includeSecrets = opts.includeSecrets === true;
  if (includeSecrets && (opts.exportKey === undefined || opts.exportKey.trim() === '')) {
    throw new AppError('VALIDATION', 'includeSecrets requires an explicit exportKey', 422);
  }
  const db = handle.db;
  const settingsMap: Record<string, string> = {};
  for (const row of db.select().from(settings).all()) {
    if (!includeSecrets && isSecretKey(row.key)) {
      settingsMap[row.key] = REDACTED;
    } else {
      settingsMap[row.key] = includeSecrets ? row.value : redactJsonText(row.value);
    }
  }
  const keep = <T extends Record<string, unknown>>(row: T): T => (includeSecrets ? row : redactRow(row));
  const out: ConfigExport = {
    format: 'grabber-config',
    version: 1,
    exportedAt: (opts.now ?? new Date()).toISOString(),
    containsSecrets: includeSecrets,
    settings: settingsMap,
    sources: db.select().from(sources).all().map((r) => keep(r as unknown as Record<string, unknown>) as SourceRow),
    profiles: db
      .select()
      .from(downloadProfiles)
      .all()
      .map((r) => keep(r as unknown as Record<string, unknown>) as ProfileRow),
    monitors: db.select().from(monitors).all().map((r) => keep(r as unknown as Record<string, unknown>) as MonitorRow),
    favorites: db.select().from(favorites).all().map((r) => keep(r as unknown as Record<string, unknown>) as FavoriteRow),
  };
  if (includeSecrets) out.exportKeyFingerprint = keyFingerprint(opts.exportKey ?? '');
  return out;
}

function validationError(issues: string[]): AppError {
  return new AppError('VALIDATION', `Invalid config export: ${issues.join('; ')}`, 422, { issues });
}

/**
 * Validate an unknown value as a config export document. Throws a single
 * `AppError('VALIDATION')` listing every issue; returns the normalized
 * document (missing sections default to empty) when valid.
 */
export function validateConfigImport(data: unknown): ConfigExport {
  const issues: string[] = [];
  if (!isPlainObject(data)) throw validationError(['document must be an object']);
  if (data['format'] !== 'grabber-config') issues.push('format must be "grabber-config"');
  if (data['version'] !== 1) issues.push('version must be 1');

  const settingsRaw = data['settings'];
  const settingsMap: Record<string, string> = {};
  if (settingsRaw !== undefined) {
    if (!isPlainObject(settingsRaw)) {
      issues.push('settings must be an object of key/value strings');
    } else {
      for (const [key, value] of Object.entries(settingsRaw)) {
        if (typeof value !== 'string') issues.push(`settings.${key} must be a string`);
        else settingsMap[key] = value;
      }
    }
  }

  const rowArray = (field: string): Record<string, unknown>[] => {
    const raw = data[field];
    if (raw === undefined) return [];
    if (!Array.isArray(raw)) {
      issues.push(`${field} must be an array`);
      return [];
    }
    const rows: Record<string, unknown>[] = [];
    raw.forEach((entry, i) => {
      if (!isPlainObject(entry)) issues.push(`${field}[${i}] must be an object`);
      else rows.push(entry);
    });
    return rows;
  };

  const sourceRows = rowArray('sources');
  sourceRows.forEach((row, i) => {
    if (typeof row['id'] !== 'string' || row['id'] === '') issues.push(`sources[${i}].id must be a non-empty string`);
    if (typeof row['name'] !== 'string' || row['name'] === '') issues.push(`sources[${i}].name must be a non-empty string`);
  });
  const profileRows = rowArray('profiles');
  profileRows.forEach((row, i) => {
    if (typeof row['name'] !== 'string' || row['name'] === '') issues.push(`profiles[${i}].name must be a non-empty string`);
  });
  const monitorRows = rowArray('monitors');
  monitorRows.forEach((row, i) => {
    if (typeof row['name'] !== 'string' || row['name'] === '') issues.push(`monitors[${i}].name must be a non-empty string`);
    if (typeof row['query'] !== 'string' || row['query'] === '') issues.push(`monitors[${i}].query must be a non-empty string`);
  });
  const favoriteRows = rowArray('favorites');
  favoriteRows.forEach((row, i) => {
    if (typeof row['tags'] !== 'string' || row['tags'] === '') issues.push(`favorites[${i}].tags must be a non-empty string`);
  });

  const containsSecrets = data['containsSecrets'] === true;
  const fingerprint = data['exportKeyFingerprint'];
  if (containsSecrets && (typeof fingerprint !== 'string' || fingerprint === '')) {
    issues.push('secret-bearing export is missing its exportKeyFingerprint');
  }
  if (issues.length > 0) throw validationError(issues);

  const out: ConfigExport = {
    format: 'grabber-config',
    version: 1,
    exportedAt: typeof data['exportedAt'] === 'string' ? data['exportedAt'] : new Date(0).toISOString(),
    containsSecrets,
    settings: settingsMap,
    sources: sourceRows as unknown as SourceRow[],
    profiles: profileRows as unknown as ProfileRow[],
    monitors: monitorRows as unknown as MonitorRow[],
    favorites: favoriteRows as unknown as FavoriteRow[],
  };
  if (typeof fingerprint === 'string') out.exportKeyFingerprint = fingerprint;
  return out;
}

function jsonText(value: unknown, fallback: string): string {
  if (typeof value === 'string') return value;
  if (value === undefined || value === null) return fallback;
  return JSON.stringify(value);
}

function boolOr(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

/**
 * Validate and import a config export into the database. Existing records are
 * never overwritten: settings dedupe by key, sources by id, profiles by name,
 * monitors by name+query, favorites by tags. Redacted settings are skipped.
 * A secret-bearing document requires the matching `secretKey`.
 */
export function importConfig(handle: DbHandle, data: unknown, opts: ImportConfigOptions = {}): ImportConfigResult {
  const config = validateConfigImport(data);
  if (config.containsSecrets) {
    const expected = config.exportKeyFingerprint;
    if (
      opts.secretKey === undefined ||
      opts.secretKey === '' ||
      expected === undefined ||
      keyFingerprint(opts.secretKey) !== expected
    ) {
      throw new AppError('VALIDATION', 'Secret-bearing export requires the matching secretKey', 422);
    }
  }
  const db = handle.db;
  const result: ImportConfigResult = {
    inserted: { settings: 0, sources: 0, profiles: 0, monitors: 0, favorites: 0 },
    skipped: { settings: 0, sources: 0, profiles: 0, monitors: 0, favorites: 0 },
  };
  const apply = (): void => {
    const existingSettings = new Set(db.select().from(settings).all().map((r) => r.key));
    for (const [key, value] of Object.entries(config.settings)) {
      if (existingSettings.has(key) || value === REDACTED) {
        result.skipped.settings += 1;
        continue;
      }
      db.insert(settings).values({ key, value }).run();
      existingSettings.add(key);
      result.inserted.settings += 1;
    }

    const existingSources = new Set(db.select().from(sources).all().map((r) => r.id));
    for (const row of config.sources) {
      if (existingSources.has(row.id)) {
        result.skipped.sources += 1;
        continue;
      }
      db.insert(sources)
        .values({
          id: row.id,
          name: row.name,
          origin: typeof row.origin === 'string' ? row.origin : 'bundled',
          registryId: typeof row.registryId === 'string' ? row.registryId : null,
          version: typeof row.version === 'string' ? row.version : null,
          enabled: boolOr(row.enabled, true),
          codePath: typeof row.codePath === 'string' ? row.codePath : null,
          checksum: typeof row.checksum === 'string' ? row.checksum : null,
          sites: jsonText(row.sites, '[]'),
          icon: typeof row.icon === 'string' ? row.icon : null,
          config: jsonText(row.config, '{}'),
        })
        .run();
      existingSources.add(row.id);
      result.inserted.sources += 1;
    }

    const existingProfiles = new Set(db.select().from(downloadProfiles).all().map((r) => r.name));
    for (const row of config.profiles) {
      if (existingProfiles.has(row.name)) {
        result.skipped.profiles += 1;
        continue;
      }
      db.insert(downloadProfiles)
        .values({
          name: row.name,
          directory: typeof row.directory === 'string' ? row.directory : null,
          filenameTemplate: typeof row.filenameTemplate === 'string' ? row.filenameTemplate : '%md5%.%ext%',
          extensionPrefs: jsonText(row.extensionPrefs, '{}'),
          conversion: jsonText(row.conversion, '{}'),
          metadata: jsonText(row.metadata, '{}'),
          duplicatePolicy: typeof row.duplicatePolicy === 'string' ? row.duplicatePolicy : 'skip',
          concurrency: typeof row.concurrency === 'number' ? row.concurrency : 3,
          retry: jsonText(row.retry, '{}'),
          filters: jsonText(row.filters, '{}'),
          sourceRestrictions: jsonText(row.sourceRestrictions, '[]'),
          isDefault: boolOr(row.isDefault, false),
        })
        .run();
      existingProfiles.add(row.name);
      result.inserted.profiles += 1;
    }

    const existingMonitors = new Set(db.select().from(monitors).all().map((r) => `${r.name}\0${r.query}`));
    for (const row of config.monitors) {
      const key = `${row.name}\0${row.query}`;
      if (existingMonitors.has(key)) {
        result.skipped.monitors += 1;
        continue;
      }
      db.insert(monitors)
        .values({
          name: row.name,
          query: row.query,
          sourceIds: jsonText(row.sourceIds, '[]'),
          intervalMinutes: typeof row.intervalMinutes === 'number' ? row.intervalMinutes : 60,
          // profileId refers to the exporting database's ids; drop it on import.
          profileId: null,
          autoDownload: boolOr(row.autoDownload, false),
          maxItemsPerRun: typeof row.maxItemsPerRun === 'number' ? row.maxItemsPerRun : 100,
          delayNewMinutes: typeof row.delayNewMinutes === 'number' ? row.delayNewMinutes : 0,
          notificationPolicy: jsonText(row.notificationPolicy, '{}'),
          enabled: boolOr(row.enabled, true),
          cursorDate: typeof row.cursorDate === 'string' ? row.cursorDate : null,
          cursorId: typeof row.cursorId === 'string' ? row.cursorId : null,
        })
        .run();
      existingMonitors.add(key);
      result.inserted.monitors += 1;
    }

    const existingFavorites = new Set(db.select().from(favorites).all().map((r) => r.tags));
    for (const row of config.favorites) {
      if (existingFavorites.has(row.tags)) {
        result.skipped.favorites += 1;
        continue;
      }
      db.insert(favorites)
        .values({
          name: typeof row.name === 'string' ? row.name : null,
          tags: row.tags,
          group: typeof row.group === 'string' ? row.group : null,
          thumbnail: typeof row.thumbnail === 'string' ? row.thumbnail : null,
          // profileId refers to the exporting database's ids; drop it on import.
          profileId: null,
          lastViewedAt: typeof row.lastViewedAt === 'string' ? row.lastViewedAt : null,
        })
        .run();
      existingFavorites.add(row.tags);
      result.inserted.favorites += 1;
    }
  };
  if (handle.sqlite !== null) handle.sqlite.transaction(apply)();
  else apply();
  return result;
}
