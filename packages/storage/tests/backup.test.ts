import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import {
  checkIntegrity,
  createBackup,
  createBackupFromSqlite,
  exportConfig,
  importConfig,
  listBackups,
  migrate,
  openDatabase,
  restoreAndReopen,
  restoreFromBackup,
  settings,
  sources,
  favorites,
  monitors,
  validateConfigImport,
  type DbHandle,
} from '../src/index.js';

const MIGRATIONS = path.resolve(__dirname, '../../../database/migrations');

function makeDb(): { dir: string; location: string; handle: DbHandle } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'grabber-backup-'));
  const location = path.join(dir, 'data.sqlite');
  const handle = openDatabase({ location, driver: 'sqlite' });
  migrate(handle.sqlite!, MIGRATIONS);
  handle.db.insert(sources).values({ id: 'danbooru', name: 'Danbooru' }).run();
  handle.db.insert(settings).values({ key: 'language', value: 'English' }).run();
  handle.db.insert(settings).values({ key: 'api_token', value: 'super-secret-value' }).run();
  handle.db.insert(favorites).values({ tags: 'solo', name: 'solo' }).run();
  handle.db.insert(monitors).values({ name: 'solo', query: 'solo' }).run();
  return { dir, location, handle };
}

describe('backup/restore', () => {
  it('creates a verified backup and restores it over a later state', async () => {
    const { dir, location, handle } = makeDb();
    const backupsDir = path.join(dir, 'backups');

    const info = await createBackup(handle, backupsDir, { at: new Date('2026-01-01T00:00:00Z') });
    expect(info.integrityOk).toBe(true);
    expect(info.sizeBytes).toBeGreaterThan(0);
    expect(fs.existsSync(info.path)).toBe(true);
    expect(checkIntegrity(info.path).ok).toBe(true);

    const listed = listBackups(backupsDir, { verify: true });
    expect(listed).toHaveLength(1);
    expect(listed[0]?.integrityOk).toBe(true);

    // Mutate the live DB after the backup.
    handle.db.insert(sources).values({ id: 'gelbooru', name: 'Gelbooru' }).run();
    handle.close();

    const reopened = openDatabase({ location, driver: 'sqlite' });
    expect(reopened.db.select().from(sources).all().map((r) => r.id)).toEqual(
      expect.arrayContaining(['danbooru', 'gelbooru']),
    );
    reopened.close();

    const restored = restoreFromBackup(info.path, location);
    expect(restored.safetyBackupPath).not.toBeNull();
    expect(fs.existsSync(restored.safetyBackupPath!)).toBe(true);

    const after = openDatabase({ location, driver: 'sqlite' });
    expect(after.db.select().from(sources).all().map((r) => r.id)).toEqual(['danbooru']);
    after.close();
  });

  it('round-trips through restoreAndReopen and keeps a safety copy', async () => {
    const { dir, location, handle } = makeDb();
    const backupsDir = path.join(dir, 'backups');
    const info = await createBackupFromSqlite(handle.sqlite!, backupsDir);
    handle.db.insert(sources).values({ id: 'extra', name: 'Extra' }).run();

    const reopened = restoreAndReopen({
      handle,
      backupPath: info.path,
      targetPath: location,
      migrationsDir: MIGRATIONS,
    });
    expect(reopened.safetyBackupPath).not.toBeNull();
    expect(reopened.db.select().from(sources).all().map((r) => r.id)).toEqual(['danbooru']);
    reopened.close();
  });

  it('reports integrity failure for a corrupt file without throwing on check', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'grabber-corrupt-'));
    const corrupt = path.join(dir, 'grabber-backup-corrupt.sqlite');
    fs.writeFileSync(corrupt, Buffer.from('this is definitely not a sqlite database file......'));
    const result = checkIntegrity(corrupt);
    expect(result.ok).toBe(false);
    expect(result.messages.length).toBeGreaterThan(0);

    const target = path.join(dir, 'target.sqlite');
    expect(() => restoreFromBackup(corrupt, target)).toThrow(/integrity/i);
    expect(fs.existsSync(target)).toBe(false);
  });

  it('fails createBackup on a postgres-shaped handle (null sqlite)', () => {
    expect(() =>
      createBackup({ db: undefined as never, sqlite: null, close: () => {} }, os.tmpdir()),
    ).toThrow(/SQLite/);
  });

  it('lists no backups for a missing directory', () => {
    expect(listBackups(path.join(os.tmpdir(), 'grabber-no-such-dir-xyz'))).toEqual([]);
  });
});

describe('config export/import', () => {
  it('redacts secrets by default and never exports source credentials', async () => {
    const { handle } = makeDb();
    const exported = exportConfig(handle);
    expect(exported.format).toBe('grabber-config');
    expect(exported.containsSecrets).toBe(false);
    expect(exported.exportKeyFingerprint).toBeUndefined();
    expect(exported.settings['language']).toBe('English');
    expect(exported.settings['api_token']).toBe('[REDACTED]');
    const json = JSON.stringify(exported);
    expect(json).not.toContain('super-secret-value');
    handle.close();
  });

  it('requires an explicit key for secret-bearing export and import', async () => {
    const { handle } = makeDb();
    expect(() => exportConfig(handle, { includeSecrets: true })).toThrow(/exportKey/);

    const withSecrets = exportConfig(handle, { includeSecrets: true, exportKey: 'correct-horse' });
    expect(withSecrets.containsSecrets).toBe(true);
    expect(withSecrets.exportKeyFingerprint).toBeTruthy();
    expect(withSecrets.settings['api_token']).toBe('super-secret-value');

    // Import into a fresh DB: wrong key refused, right key accepted.
    const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'grabber-import-'));
    const handle2 = openDatabase({ location: path.join(dir2, 'x.sqlite'), driver: 'sqlite' });
    migrate(handle2.sqlite!, MIGRATIONS);
    expect(() => importConfig(handle2, withSecrets, { secretKey: 'wrong' })).toThrow(/secretKey/);
    expect(() => importConfig(handle2, withSecrets)).toThrow(/secretKey/);
    const ok = importConfig(handle2, withSecrets, { secretKey: 'correct-horse' });
    expect(ok.inserted.sources).toBe(1);
    expect(ok.inserted.settings).toBeGreaterThanOrEqual(1);
    // Second import skips everything (no overwrite, no duplicates).
    const again = importConfig(handle2, withSecrets, { secretKey: 'correct-horse' });
    expect(again.inserted.sources).toBe(0);
    expect(again.skipped.sources).toBe(1);

    handle.close();
    handle2.close();
  });

  it('validates import documents and reports every issue at once', () => {
    expect(() => validateConfigImport(null)).toThrow(/must be an object/);
    expect(() => validateConfigImport({ format: 'nope', version: 2, sources: [{ id: '' }] })).toThrow(/format/);
    try {
      validateConfigImport({ format: 'grabber-config', version: 1, sources: [{ id: '', name: '' }], monitors: [{}] });
      expect.unreachable();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      expect(msg).toContain('sources[0].id');
      expect(msg).toContain('monitors[0].name');
    }
  });

  it('imports a redacted export, skipping redacted settings', () => {
    const { handle } = makeDb();
    const exported = exportConfig(handle);
    handle.close();

    const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'grabber-import2-'));
    const handle2 = openDatabase({ location: path.join(dir2, 'x.sqlite'), driver: 'sqlite' });
    migrate(handle2.sqlite!, MIGRATIONS);
    const result = importConfig(handle2, exported);
    expect(result.inserted.sources).toBe(1);
    expect(result.inserted.favorites).toBe(1);
    expect(result.inserted.monitors).toBe(1);
    expect(result.skipped.settings).toBe(1); // the redacted api_token
    const rows = handle2.db.select().from(settings).where(eq(settings.key, 'language')).all();
    expect(rows[0]?.value).toBe('English');
    handle2.close();
  });
});

describe('raw sqlite backup', () => {
  it('backs up a bare better-sqlite3 handle', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'grabber-raw-'));
    const db = new Database(path.join(dir, 'raw.sqlite'));
    db.exec('CREATE TABLE t (id TEXT PRIMARY KEY, v TEXT)');
    db.prepare('INSERT INTO t VALUES (?, ?)').run('a', '1');
    const info = await createBackupFromSqlite(db, path.join(dir, 'backups'));
    expect(info.integrityOk).toBe(true);
    db.close();
    const restored = new Database(info.path, { readonly: true });
    const row = restored.prepare('SELECT v FROM t WHERE id = ?').get('a') as { v: string };
    expect(row.v).toBe('1');
    restored.close();
  });
});
