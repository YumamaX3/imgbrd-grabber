/**
 * Upstream Imgbrd-Grabber data importer.
 *
 * Sources of truth read here are the files a profile writes on disk (see the
 * upstream `Profile`/`Favorite`/`Monitor` models and the backup roster):
 *
 *   settings.ini          QSettings INI (parsed by ./ini.ts)
 *   favorites.json        { favorites: [{ tag, note, lastViewed, postFiltering,
 *                                         monitors?, sites?, lastImages? }] }
 *   favorites.txt         legacy `tag|note|ISOdate` lines
 *   monitors.json         { version, monitors: [{ sites|site, interval, delay,
 *                         lastSuccess, lastCheck, cumulated, preciseCumulated,
 *                         download, pathOverride, filenameOverride, postFilters,
 *                         notify, getBlacklisted, lastState, query }] }
 *   blacklist.txt         one tag expression per line (`#` comments)
 *   ignore.txt            one ignored tag per line
 *   viewitlater.txt       kept-for-later tags (reported, not imported)
 *   md5s.txt              `md5(32)path` lines
 *   md5s.sqlite           table md5s(md5 CHAR(32), path TEXT)
 *   cookies.txt           Netscape cookie file (per site, presence counted only)
 *   sites/<type>/<url>/settings.ini   per-site settings (login/type, cookies, ...)
 *
 * Safety law: this module NEVER writes to the input directory. Secret values
 * (passwords, tokens, cookie strings, auth config) are counted/reported by
 * presence only and are never copied into the preview, returned rows, or logs.
 *
 * `previewImport(dir)` produces a normalized {@link ImportPreview}.
 * `applyImport(preview, ports)` inserts through injected ports with
 * natural-key dedupe (never overwriting existing records).
 */
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { AppError } from '@grabber/shared';
import { openIni, type IniReader } from './ini.js';

const MD5_PATTERN = /^[0-9a-fA-F]{32}$/;
const SECRET_KEY_PATTERN = /password|passwd|secret|token|api[-_]?key|credential|auth/i;

export interface ImportedSource {
  /** Stable slug derived from the site url/type. */
  id: string;
  name: string;
  url: string;
  origin: 'upstream';
  enabled: boolean;
  /** `login/type` from the per-site settings (never the auth secret itself). */
  authType?: string;
  /** Keys present in the per-site settings (never their secret values). */
  settingKeys: string[];
  /** Whether a cookies key / cookies.txt was present (counted, never copied). */
  hasCookies: boolean;
}

export interface ImportedFavorite {
  /** Search expression (`tag`). */
  tags: string;
  name: string;
  note: number;
  lastViewedAt: string | null;
  group: string | null;
  sites: string[];
  postFiltering: string[];
  /** Monitors embedded in this favorite (also listed top-level). */
  monitors: ImportedMonitor[];
}

export interface ImportedMonitor {
  name: string;
  query: string;
  sourceIds: string[];
  /** Upstream interval is seconds; converted to minutes (min 1). */
  intervalMinutes: number;
  delayMinutes: number;
  autoDownload: boolean;
  notify: boolean;
  getBlacklisted: boolean;
  pathOverride: string | null;
  filenameOverride: string | null;
  postFilters: string[];
  lastCheckAt: string | null;
  lastSuccessAt: string | null;
  /** Id of the favorite this monitor was nested under, if any. */
  favoriteTags?: string;
}

export interface ImportedMd5 {
  md5: string;
  path: string;
}

export interface ImportPreview {
  sources: ImportedSource[];
  favorites: ImportedFavorite[];
  blacklist: string[];
  ignoredTags: string[];
  monitors: ImportedMonitor[];
  md5s: ImportedMd5[];
  md5Count: number;
  settings: Record<string, string>;
  filename: {
    template?: string;
    favoritesTemplate?: string;
    savePath?: string;
    extensionRotationStatic?: string[];
    extensionRotationAnimated?: string[];
    extensionRotationVideo?: string[];
  };
  auth: {
    /** Per-site `login/type` values present, deduplicated. */
    types: string[];
    /** Settings keys that look secret-bearing (names only, never values). */
    secretKeys: string[];
    /** Number of per-site settings files carrying a `cookies` key. */
    sitesWithCookies: number;
    /** Total cookie lines seen across cookies.txt files (values never copied). */
    cookieLines: number;
  };
  skipped: Array<{ reason: string; detail?: string }>;
  warnings: string[];
}

export interface ImportPorts {
  insertSource(source: ImportedSource): 'inserted' | 'skipped';
  insertFavorite(favorite: ImportedFavorite): 'inserted' | 'skipped';
  insertMonitor(monitor: ImportedMonitor): 'inserted' | 'skipped';
  insertBlacklistTag(tag: string): 'inserted' | 'skipped';
  insertIgnoredTag(tag: string): 'inserted' | 'skipped';
  insertSetting(key: string, value: string): 'inserted' | 'skipped';
  insertMd5(entry: ImportedMd5): 'inserted' | 'skipped';
}

export interface ApplyResult {
  inserted: { sources: number; favorites: number; monitors: number; blacklist: number; ignoredTags: number; settings: number; md5s: number };
  skipped: { sources: number; favorites: number; monitors: number; blacklist: number; ignoredTags: number; settings: number; md5s: number };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is string => typeof v === 'string');
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function slugify(value: string): string {
  const slug = value
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug === '' ? 'site' : slug;
}

function readTextLines(filePath: string): string[] | null {
  if (!fs.existsSync(filePath)) return null;
  return fs.readFileSync(filePath, 'utf8').split(/\r\n|\n|\r/);
}

function readJsonFile(filePath: string): unknown | null {
  if (!fs.existsSync(filePath)) return null;
  const text = fs.readFileSync(filePath, 'utf8');
  if (text.trim() === '') return null;
  return JSON.parse(text) as unknown;
}

/** Parse an upstream monitor JSON object into the normalized shape. */
function parseMonitorJson(raw: unknown, warnings: string[], favoriteTags?: string): ImportedMonitor | null {
  const obj = asRecord(raw);
  if (obj === null) {
    warnings.push('monitor entry is not an object; skipped');
    return null;
  }
  const sites = [...asStringArray(obj['sites'])];
  const site = asString(obj['site']);
  if (site !== '' && !sites.includes(site)) sites.push(site);

  const queryObj = asRecord(obj['query']);
  let query = '';
  const queryInput = asRecord(queryObj?.['input']);
  if (queryObj !== null) {
    const tags = asStringArray(queryObj['tags']);
    const endpoint = asString(queryObj['endpoint']);
    const gallery = asRecord(queryObj['gallery']);
    if (tags.length > 0) query = tags.join(' ');
    else if (endpoint !== '') query = endpoint;
    else if (gallery !== null && typeof gallery['url'] === 'string') query = gallery['url'];
    else if (queryInput !== null && typeof queryInput['tags'] === 'string') query = queryInput['tags'];
  }
  if (query === '') {
    warnings.push('monitor without a usable query (tags/endpoint/gallery); skipped');
    return null;
  }

  const intervalSeconds = typeof obj['interval'] === 'number' ? obj['interval'] : 3600;
  const delaySeconds = typeof obj['delay'] === 'number' ? obj['delay'] : 0;
  const monitor: ImportedMonitor = {
    name: query,
    query,
    sourceIds: sites,
    intervalMinutes: Math.max(1, Math.round(intervalSeconds / 60)),
    delayMinutes: Math.max(0, Math.round(delaySeconds / 60)),
    autoDownload: obj['download'] === true,
    notify: obj['notify'] !== false,
    getBlacklisted: obj['getBlacklisted'] === true,
    pathOverride: asString(obj['pathOverride']) || null,
    filenameOverride: asString(obj['filenameOverride']) || null,
    postFilters: asStringArray(obj['postFilters']),
    lastCheckAt: asString(obj['lastCheck']) || null,
    lastSuccessAt: asString(obj['lastSuccess']) || asString(obj['lastCheck']) || null,
  };
  if (favoriteTags !== undefined) monitor.favoriteTags = favoriteTags;
  return monitor;
}

function parseFavoritesJson(raw: unknown, warnings: string[]): ImportedFavorite[] {
  const root = asRecord(raw);
  const list = root !== null && Array.isArray(root['favorites']) ? root['favorites'] : [];
  const out: ImportedFavorite[] = [];
  for (const entry of list) {
    const obj = asRecord(entry);
    if (obj === null) {
      warnings.push('favorites.json entry is not an object; skipped');
      continue;
    }
    const tag = asString(obj['tag']);
    if (tag === '') {
      warnings.push('favorites.json entry without a tag; skipped');
      continue;
    }
    const monitorsRaw = Array.isArray(obj['monitors']) ? obj['monitors'] : [];
    const monitors = monitorsRaw
      .map((m) => parseMonitorJson(m, warnings, tag))
      .filter((m): m is ImportedMonitor => m !== null);
    out.push({
      tags: tag,
      name: tag,
      note: typeof obj['note'] === 'number' ? obj['note'] : 50,
      lastViewedAt: asString(obj['lastViewed']) || null,
      group: null,
      sites: asStringArray(obj['sites']),
      postFiltering: asStringArray(obj['postFiltering']),
      monitors,
    });
  }
  return out;
}

function parseFavoritesTxt(lines: string[], warnings: string[]): ImportedFavorite[] {
  const out: ImportedFavorite[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === '') continue;
    const parts = trimmed.split('|');
    const tag = (parts[0] ?? '').trim();
    if (tag === '') {
      warnings.push('favorites.txt line without a tag; skipped');
      continue;
    }
    const note = parts.length > 1 ? Number(parts[1]) : 50;
    out.push({
      tags: tag,
      name: tag,
      note: Number.isFinite(note) ? note : 50,
      lastViewedAt: parts.length > 2 ? parts[2] ?? null : null,
      group: null,
      sites: [],
      postFiltering: [],
      monitors: [],
    });
  }
  return out;
}

function countCookieLines(filePath: string): number {
  const lines = readTextLines(filePath);
  if (lines === null) return 0;
  let count = 0;
  for (const line of lines) {
    const t = line.trim();
    if (t === '' || t.startsWith('#') || t.startsWith('!')) continue;
    count += 1;
  }
  return count;
}

function readMd5Text(dir: string, skipped: ImportPreview['skipped']): ImportedMd5[] {
  const lines = readTextLines(path.join(dir, 'md5s.txt'));
  if (lines === null) return [];
  const out: ImportedMd5[] = [];
  const seen = new Set<string>();
  for (const line of lines) {
    if (line.trim() === '') continue;
    const md5 = line.slice(0, 32);
    const entryPath = line.slice(32).trim();
    if (!MD5_PATTERN.test(md5)) {
      skipped.push({ reason: 'invalid-md5-line', detail: md5.slice(0, 16) });
      continue;
    }
    const normalized = md5.toLowerCase();
    const key = `${normalized}\u0000${entryPath}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ md5: normalized, path: entryPath });
  }
  return out;
}

function readMd5Sqlite(dir: string, skipped: ImportPreview['skipped'], warnings: string[]): ImportedMd5[] {
  const file = path.join(dir, 'md5s.sqlite');
  if (!fs.existsSync(file)) return [];
  let db: Database.Database | undefined;
  try {
    db = new Database(file, { readonly: true, fileMustExist: true });
    const hasTable = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='md5s'")
      .get() as { name: string } | undefined;
    if (hasTable === undefined) {
      skipped.push({ reason: 'md5s-sqlite-missing-table' });
      return [];
    }
    const rows = db.prepare('SELECT md5, path FROM md5s').all() as Array<{ md5: unknown; path: unknown }>;
    const out: ImportedMd5[] = [];
    const seen = new Set<string>();
    for (const row of rows) {
      if (typeof row.md5 !== 'string' || !MD5_PATTERN.test(row.md5)) {
        skipped.push({ reason: 'invalid-md5-row' });
        continue;
      }
      const md5 = row.md5.toLowerCase();
      const entryPath = typeof row.path === 'string' ? row.path : '';
      const key = `${md5}\u0000${entryPath}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ md5, path: entryPath });
    }
    return out;
  } catch (err) {
    warnings.push(`md5s.sqlite could not be read: ${err instanceof Error ? err.message : String(err)}`);
    return [];
  } finally {
    db?.close();
  }
}

interface SiteDiscovery {
  sources: ImportedSource[];
  authTypes: string[];
  secretKeys: string[];
  sitesWithCookies: number;
  cookieLines: number;
  skipped: ImportPreview['skipped'];
  warnings: string[];
}

function discoverSites(dir: string): SiteDiscovery {
  const sources: ImportedSource[] = [];
  const authTypes = new Set<string>();
  const secretKeys = new Set<string>();
  let sitesWithCookies = 0;
  let cookieLines = 0;
  const skipped: ImportPreview['skipped'] = [];
  const warnings: string[] = [];

  const sitesRoot = path.join(dir, 'sites');
  if (!fs.existsSync(sitesRoot)) return { sources, authTypes: [], secretKeys: [], sitesWithCookies, cookieLines, skipped, warnings };

  let typeEntries: fs.Dirent[];
  try {
    typeEntries = fs.readdirSync(sitesRoot, { withFileTypes: true });
  } catch {
    warnings.push('sites/ directory could not be listed');
    return { sources, authTypes: [], secretKeys: [], sitesWithCookies, cookieLines, skipped, warnings };
  }

  for (const typeEntry of typeEntries) {
    if (!typeEntry.isDirectory()) continue;
    const typeDir = path.join(sitesRoot, typeEntry.name);
    let siteEntries: fs.Dirent[];
    try {
      siteEntries = fs.readdirSync(typeDir, { withFileTypes: true });
    } catch {
      skipped.push({ reason: 'unreadable-source-dir', detail: typeEntry.name });
      continue;
    }
    for (const siteEntry of siteEntries) {
      if (!siteEntry.isDirectory()) continue;
      const urlDirName = siteEntry.name;
      // Upstream stores the site url as a directory name with ':' → '_'.
      const url = urlDirName.replace(/_/g, ':');
      const settingsPath = path.join(typeDir, urlDirName, 'settings.ini');
      let reader: IniReader | null = null;
      if (fs.existsSync(settingsPath)) {
        try {
          reader = openIni(settingsPath);
        } catch {
          warnings.push(`site settings unreadable for ${urlDirName}; imported without settings`);
        }
      }
      const settingKeys = reader !== null ? [...reader.values.keys()] : [];
      let hasCookies = false;
      if (reader !== null) {
        for (const key of settingKeys) {
          if (SECRET_KEY_PATTERN.test(key)) secretKeys.add(key);
          if (key.toLowerCase() === 'cookies' || key.toLowerCase().endsWith('/cookies')) hasCookies = true;
        }
        const loginType = reader.get('login/type');
        if (loginType !== undefined && loginType !== '') authTypes.add(loginType);
      }
      const cookieFileLines = countCookieLines(path.join(typeDir, urlDirName, 'cookies.txt'));
      cookieLines += cookieFileLines;
      if (cookieFileLines > 0) hasCookies = true;
      if (hasCookies) sitesWithCookies += 1;

      const name = reader?.get('name') ?? url;
      const id = slugify(urlDirName);
      sources.push({
        id,
        name: name === '' ? url : name,
        url,
        origin: 'upstream',
        enabled: true,
        ...(reader?.get('login/type') ? { authType: reader.get('login/type') } : {}),
        settingKeys,
        hasCookies,
      });
    }
  }
  return { sources, authTypes: [...authTypes], secretKeys: [...secretKeys], sitesWithCookies, cookieLines, skipped, warnings };
}

/** Known top-level INI keys that carry meaning for the preview. */
const KNOWN_SETTING_KEYS = new Set([
  'blacklistedtags',
  'ignoredtags',
  'whitelistedtags',
  'sourceRegistries',
  'source_1',
  'source_2',
  'source_3',
  'source_4',
  'filename_real',
  'filename_favorites',
  'userAgent',
  'useQtUserAgent',
  'language',
  'add',
  'globalPostFilter',
  'globalPostFilterExplicit',
  'whitelist_download',
  'start',
  'hidefavorites',
  'autodownload',
  'hideblacklisted',
  'showtagwarning',
  'showwarnings',
  'showFilteredImagesCount',
  'getunloadedpages',
  'invertToggle',
  'confirm_close',
  'send_usage_data',
  'check_for_updates',
  'tempPathOverride',
  'limit',
  'columns',
  'tagsautoadd',
  'extensionRotationStatic',
  'extensionRotationAnimated',
  'extensionRotationVideo',
  'preloadAllTabs',
  'favorites_display',
  'md5_flush_interval',
  'Save/FFmpegRemuxWebmToMp4',
  'Save/FFmpegConvertWebmToMp4',
  'Save/FFmpegConvertOverwrite',
  'Save/FFmpegConvertTimeout',
  'Save/ImageConversionOverwrite',
  'Save/ImageConversionTimeout',
  'Save/ConvertUgoira',
  'Save/ConvertUgoiraFormat',
  'Save/ConvertUgoiraDeleteOriginal',
  'Save/ConvertUgoiraOverwrite',
  'Save/ConvertUgoiraTimeout',
  'Monitoring/defaultInterval',
  'Monitoring/defaultDownloadEnabled',
  'Monitoring/defaultNotificationEnabled',
  'Monitoring/defaultDelay',
  'Sources/Types',
  'Sources/Letters',
]);

/**
 * Preview an upstream profile directory without writing anything.
 * Missing optional files are fine; a missing directory throws.
 */
export function previewImport(dir: string): ImportPreview {
  if (!fs.existsSync(dir)) {
    throw new AppError('NOT_FOUND', `Import directory does not exist: ${dir}`, 404);
  }
  const warnings: string[] = [];
  const skipped: ImportPreview['skipped'] = [];

  // --- settings.ini -------------------------------------------------------
  const iniPath = path.join(dir, 'settings.ini');
  const reader = openIni(iniPath);
  warnings.push(...reader.warnings);

  const settings: Record<string, string> = {};
  const secretKeysInSettings: string[] = [];
  for (const [key, value] of reader.values) {
    if (SECRET_KEY_PATTERN.test(key)) {
      secretKeysInSettings.push(key);
      continue;
    }
    settings[key] = value;
  }
  if (secretKeysInSettings.length > 0) {
    warnings.push(
      `settings.ini carries ${secretKeysInSettings.length} secret-looking key(s) (${secretKeysInSettings.join(', ')}); values were not imported`,
    );
  }

  // Unknown sections: record every top-level section that is not recognized
  // as a known settings namespace, so nothing vanishes silently.
  const KNOWN_SECTIONS = new Set(['', 'Save', 'Monitoring', 'Sources', 'Headers', 'Viewer', 'Zoom']);
  for (const section of reader.sections) {
    const top = section.split('/')[0] ?? section;
    if (!KNOWN_SECTIONS.has(top) && !KNOWN_SETTING_KEYS.has(section)) {
      skipped.push({ reason: 'unknown-section', detail: section });
    }
  }

  // --- favorites ----------------------------------------------------------
  let favorites: ImportedFavorite[] = [];
  const favoritesJsonPath = path.join(dir, 'favorites.json');
  if (fs.existsSync(favoritesJsonPath)) {
    try {
      const parsed = readJsonFile(favoritesJsonPath);
      favorites = parsed !== null ? parseFavoritesJson(parsed, warnings) : [];
    } catch (err) {
      warnings.push(`favorites.json could not be parsed: ${err instanceof Error ? err.message : String(err)}`);
    }
  } else {
    const txtLines = readTextLines(path.join(dir, 'favorites.txt'));
    if (txtLines !== null) favorites = parseFavoritesTxt(txtLines, warnings);
  }
  // Dedupe by tags (first wins), mirroring the upstream loader.
  const seenFav = new Set<string>();
  favorites = favorites.filter((f) => {
    if (seenFav.has(f.tags)) return false;
    seenFav.add(f.tags);
    return true;
  });

  // --- monitors -----------------------------------------------------------
  const monitors: ImportedMonitor[] = [];
  for (const fav of favorites) monitors.push(...fav.monitors);
  const monitorsJsonPath = path.join(dir, 'monitors.json');
  if (fs.existsSync(monitorsJsonPath)) {
    try {
      const parsed = readJsonFile(monitorsJsonPath);
      const root = asRecord(parsed);
      const list = root !== null && Array.isArray(root['monitors']) ? root['monitors'] : [];
      for (const entry of list) {
        const monitor = parseMonitorJson(entry, warnings);
        if (monitor !== null) monitors.push(monitor);
      }
    } catch (err) {
      warnings.push(`monitors.json could not be parsed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  // Dedupe monitors by sites+query+postFilters (upstream equivalence).
  const seenMonitors = new Set<string>();
  const dedupedMonitors = monitors.filter((m) => {
    const key = `${m.sourceIds.join('\u0000')}|${m.query}|${m.postFilters.join('\u0000')}`;
    if (seenMonitors.has(key)) return false;
    seenMonitors.add(key);
    return true;
  });

  // --- blacklist / ignored --------------------------------------------------
  const blacklist: string[] = [];
  {
    const fromSettings = (reader.get('blacklistedtags') ?? '').split(/\s+/).filter(Boolean);
    blacklist.push(...fromSettings);
    const lines = readTextLines(path.join(dir, 'blacklist.txt'));
    if (lines !== null) {
      for (const line of lines) {
        const t = line.trim();
        if (t === '' || t.startsWith('#')) continue;
        blacklist.push(...t.split(/\s+/).filter(Boolean));
      }
    }
  }
  const ignoredTags: string[] = [];
  {
    const raw = reader.get('ignoredtags') ?? '';
    if (raw !== '') ignoredTags.push(...raw.split(/[\s\n]+/).filter(Boolean));
    const lines = readTextLines(path.join(dir, 'ignore.txt'));
    if (lines !== null) {
      for (const line of lines) {
        const t = line.trim();
        if (t !== '') ignoredTags.push(t);
      }
    }
  }
  const dedupeStrings = (arr: string[]): string[] => [...new Set(arr)];

  // --- sites / auth -------------------------------------------------------
  const discovery = discoverSites(dir);
  skipped.push(...discovery.skipped);
  warnings.push(...discovery.warnings);

  // --- md5 ----------------------------------------------------------------
  let md5s = readMd5Text(dir, skipped);
  if (md5s.length === 0) md5s = readMd5Sqlite(dir, skipped, warnings);

  // --- filename settings --------------------------------------------------
  const filename: ImportPreview['filename'] = {};
  const template = reader.get('filename_real');
  if (template !== undefined && template !== '') filename.template = template;
  const favTemplate = reader.get('filename_favorites');
  if (favTemplate !== undefined && favTemplate !== '') filename.favoritesTemplate = favTemplate;
  const savePath = reader.get('path');
  if (savePath !== undefined && savePath !== '') filename.savePath = savePath;
  const staticExt = reader.asList('extensionRotationStatic');
  if (staticExt.length > 0) filename.extensionRotationStatic = staticExt;
  const animatedExt = reader.asList('extensionRotationAnimated');
  if (animatedExt.length > 0) filename.extensionRotationAnimated = animatedExt;
  const videoExt = reader.asList('extensionRotationVideo');
  if (videoExt.length > 0) filename.extensionRotationVideo = videoExt;

  // --- kept-for-later is reported, never imported -------------------------
  if (fs.existsSync(path.join(dir, 'viewitlater.txt'))) {
    warnings.push('viewitlater.txt present; kept-for-later tags are not imported');
  }

  return {
    sources: discovery.sources,
    favorites,
    blacklist: dedupeStrings(blacklist),
    ignoredTags: dedupeStrings(ignoredTags),
    monitors: dedupedMonitors,
    md5s,
    md5Count: md5s.length,
    settings,
    filename,
    auth: {
      types: discovery.authTypes,
      secretKeys: [...discovery.secretKeys, ...secretKeysInSettings],
      sitesWithCookies: discovery.sitesWithCookies,
      cookieLines: discovery.cookieLines,
    },
    skipped,
    warnings,
  };
}


/**
 * Apply a preview through injected ports. Each port decides
 * inserted/skipped by natural key; this function never overwrites and
 * never writes to the input directory. Favorite-embedded monitors are
 * applied once (they are also listed in `preview.monitors`).
 */
export function applyImport(preview: ImportPreview, ports: ImportPorts): ApplyResult {
  const result: ApplyResult = {
    inserted: { sources: 0, favorites: 0, monitors: 0, blacklist: 0, ignoredTags: 0, settings: 0, md5s: 0 },
    skipped: { sources: 0, favorites: 0, monitors: 0, blacklist: 0, ignoredTags: 0, settings: 0, md5s: 0 },
  };
  const tally = (
    bucket: 'sources' | 'favorites' | 'monitors' | 'blacklist' | 'ignoredTags' | 'settings' | 'md5s',
    outcome: 'inserted' | 'skipped',
  ): void => {
    result[outcome][bucket] += 1;
  };

  for (const source of preview.sources) tally('sources', ports.insertSource(source));
  for (const favorite of preview.favorites) tally('favorites', ports.insertFavorite(favorite));
  for (const monitor of preview.monitors) tally('monitors', ports.insertMonitor(monitor));
  for (const tag of preview.blacklist) tally('blacklist', ports.insertBlacklistTag(tag));
  for (const tag of preview.ignoredTags) tally('ignoredTags', ports.insertIgnoredTag(tag));
  for (const [key, value] of Object.entries(preview.settings)) tally('settings', ports.insertSetting(key, value));
  for (const entry of preview.md5s) tally('md5s', ports.insertMd5(entry));

  return result;
}
