import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import {
  IniReader,
  applyImport,
  decodeIniList,
  parseIniText,
  previewImport,
  type ImportedFavorite,
  type ImportedMd5,
  type ImportedMonitor,
  type ImportedSource,
  type ImportPorts,
} from '../src/index.js';

const SECRET = "EXAMPLE-do-not-leak-this-password";
const COOKIE_SECRET = "EXAMPLE-session=topsecretcookievalue";

const SETTINGS_INI = [
  'language=English',
  'blacklistedtags=worst_tag bad:tag',
  'ignoredtags=ignored_one ignored_two',
  'source_1=xml',
  'source_2=json',
  'source_3=regex',
  'source_4=rss',
  'sourceRegistries=https://example.com/sources.xml',
  `api_password=${SECRET}`,
  'hideblacklisted=true',
  'autodownload=false',
  'limit=20',
  'filename_real=%md5%.%ext%',
  'filename_favorites=%artist% - %md5%.%ext%',
  'extensionRotationStatic=jpg,png,gif',
  'extensionRotationAnimated=webm,mp4',
  '',
  '[Save]',
  'ConvertUgoira=true',
  'MetadataPropsysExtensions=jpg jpeg mp4',
  '',
  '[Monitoring]',
  'defaultInterval=86400',
  'defaultDownloadEnabled=true',
  '',
  '[Sources]',
  'Types=icon',
  'Letters=3',
  '',
  '[MysterySection]',
  'whatever=1',
  '',
].join('\n');

function writeProfileDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'grabber-upstream-'));
  fs.writeFileSync(path.join(dir, 'settings.ini'), SETTINGS_INI, 'utf8');

  fs.writeFileSync(
    path.join(dir, 'favorites.json'),
    JSON.stringify({
      favorites: [
        {
          tag: 'solo artist:namu',
          note: 80,
          lastViewed: '2026-01-02T03:04:05',
          postFiltering: ['rating:safe'],
          sites: ['danbooru.donmai.us'],
          monitors: [
            {
              sites: ['danbooru.donmai.us'],
              interval: 3600,
              delay: 600,
              download: true,
              notify: true,
              getBlacklisted: false,
              pathOverride: '',
              filenameOverride: '',
              postFilters: [],
              lastCheck: '2026-01-01T00:00:00',
              lastSuccess: '2026-01-01T01:00:00',
              cumulated: 3,
              preciseCumulated: true,
              query: { tags: ['solo', 'artist:namu'] },
            },
          ],
        },
        { tag: 'landscape', note: 50, lastViewed: '2026-01-03T00:00:00' },
        { tag: 'solo artist:namu', note: 10, lastViewed: '2020-01-01T00:00:00' },
      ],
    }),
    'utf8',
  );

  fs.writeFileSync(
    path.join(dir, 'monitors.json'),
    JSON.stringify({
      version: 1,
      monitors: [
        {
          site: 'gelbooru.com',
          interval: 7200,
          delay: 0,
          download: false,
          notify: false,
          getBlacklisted: true,
          pathOverride: '/custom/path',
          filenameOverride: '%md5%',
          postFilters: ['-bad'],
          lastCheck: '2026-02-01T00:00:00',
          query: { tags: ['landscape'] },
        },
        { sites: ['danbooru.donmai.us'], interval: 3600, query: {} },
      ],
    }),
    'utf8',
  );

  fs.writeFileSync(path.join(dir, 'blacklist.txt'), '# comment\nworst_tag another:tag\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'ignore.txt'), 'ignored_three\n', 'utf8');

  fs.writeFileSync(
    path.join(dir, 'md5s.txt'),
    [
      '0123456789abcdef0123456789abcdefC:\\imgs\\a.jpg',
      'fedcba9876543210fedcba9876543210C:\\imgs\\b.jpg',
      'not-a-valid-md5-line',
      '',
    ].join('\n'),
    'utf8',
  );

  const siteDir = path.join(dir, 'sites', 'Xml', 'danbooru.donmai.us');
  fs.mkdirSync(siteDir, { recursive: true });
  fs.writeFileSync(
    path.join(siteDir, 'settings.ini'),
    ['name=Danbooru', 'login/type=url', 'ssl=true', `cookies=${COOKIE_SECRET}`].join('\n'),
    'utf8',
  );
  fs.writeFileSync(
    path.join(siteDir, 'cookies.txt'),
    `# Netscape HTTP Cookie File\n.example.com\tTRUE\t/\tFALSE\t1893456000\tsession\t${COOKIE_SECRET}\n`,
    'utf8',
  );

  return dir;
}

function makePorts(existing: { sources?: Set<string>; favorites?: Set<string>; blacklist?: Set<string> } = {}): { ports: ImportPorts } {
  const has = (set: Set<string> | undefined, key: string) => set?.has(key) === true;
  const ports: ImportPorts = {
    insertSource: (s: ImportedSource) => (has(existing.sources, s.id) ? 'skipped' : 'inserted'),
    insertFavorite: (f: ImportedFavorite) => (has(existing.favorites, f.tags) ? 'skipped' : 'inserted'),
    insertMonitor: (_m: ImportedMonitor) => 'inserted',
    insertBlacklistTag: (t: string) => (has(existing.blacklist, t) ? 'skipped' : 'inserted'),
    insertIgnoredTag: (_t: string) => 'inserted',
    insertSetting: (_k: string) => 'inserted',
    insertMd5: (_e: ImportedMd5) => 'inserted',
  };
  return { ports };
}

describe('INI parsing', () => {
  it('parses sections, booleans, numbers and lists', () => {
    const parsed = parseIniText(SETTINGS_INI);
    const reader = new IniReader(parsed);
    expect(reader.get('language')).toBe('English');
    expect(reader.asBool('hideblacklisted')).toBe(true);
    expect(reader.asBool('autodownload')).toBe(false);
    expect(reader.asNumber('limit', 0)).toBe(20);
    expect(reader.asList('extensionRotationStatic')).toEqual(['jpg', 'png', 'gif']);
    expect(reader.get('Save/ConvertUgoira')).toBe('true');
    expect(reader.asBool('Save/ConvertUgoira')).toBe(true);
    expect(reader.get('Monitoring/defaultInterval')).toBe('86400');
    expect(reader.sections).toContain('MysterySection');
    expect(parsed.warnings).toEqual([]);
  });

  it('decodes escaped commas, backslashes and percent-escapes', () => {
    expect(decodeIniList('a,b\\,c,d\\\\e')).toEqual(['a', 'b,c', 'd\\e']);
    const parsed = parseIniText('name=%40home%3D1');
    expect(parsed.values.get('name')).toBe('@home=1');
  });

  it('is robust to missing files and malformed lines', () => {
    const parsed = parseIniText('[Broken\nno-equals-here\n=value\nok=yes\n');
    expect(parsed.values.get('ok')).toBe('yes');
    expect(parsed.warnings.length).toBeGreaterThanOrEqual(3);
  });
});

describe('previewImport', () => {
  it('normalizes favorites, monitors, blacklist, md5 and reports unknowns', () => {
    const dir = writeProfileDir();
    const before = fs.readFileSync(path.join(dir, 'settings.ini'), 'utf8');
    const preview = previewImport(dir);
    expect(fs.readFileSync(path.join(dir, 'settings.ini'), 'utf8')).toBe(before);

    expect(preview.favorites).toHaveLength(2);
    expect(preview.favorites[0]?.tags).toBe('solo artist:namu');
    expect(preview.favorites[0]?.note).toBe(80);
    expect(preview.favorites[0]?.sites).toEqual(['danbooru.donmai.us']);

    expect(preview.monitors).toHaveLength(2);
    const favMonitor = preview.monitors.find((m) => m.favoriteTags === 'solo artist:namu');
    expect(favMonitor?.intervalMinutes).toBe(60);
    expect(favMonitor?.delayMinutes).toBe(10);
    expect(favMonitor?.autoDownload).toBe(true);
    const standalone = preview.monitors.find((m) => m.query === 'landscape');
    expect(standalone?.intervalMinutes).toBe(120);
    expect(standalone?.sourceIds).toEqual(['gelbooru.com']);
    expect(standalone?.filenameOverride).toBe('%md5%');

    expect(preview.blacklist).toEqual(expect.arrayContaining(['worst_tag', 'bad:tag', 'another:tag']));
    expect(preview.ignoredTags).toEqual(expect.arrayContaining(['ignored_one', 'ignored_two', 'ignored_three']));

    expect(preview.md5Count).toBe(2);
    expect(preview.md5s[0]?.path).toBe('C:\\imgs\\a.jpg');
    expect(preview.skipped).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ reason: 'invalid-md5-line' }),
        expect.objectContaining({ reason: 'unknown-section', detail: 'MysterySection' }),
      ]),
    );

    expect(preview.filename.template).toBe('%md5%.%ext%');
    expect(preview.filename.favoritesTemplate).toContain('%artist%');
    expect(preview.filename.extensionRotationStatic).toEqual(['jpg', 'png', 'gif']);

    expect(preview.sources).toHaveLength(1);
    expect(preview.sources[0]?.url).toBe('danbooru.donmai.us');
    expect(preview.sources[0]?.hasCookies).toBe(true);
    expect(preview.auth.types).toEqual(['url']);
    expect(preview.auth.sitesWithCookies).toBe(1);
    expect(preview.auth.cookieLines).toBe(1);
    expect(preview.auth.secretKeys).toEqual(expect.arrayContaining(['api_password']));

    const serialized = JSON.stringify(preview);
    expect(serialized).not.toContain(SECRET);
    expect(serialized).not.toContain('topsecretcookievalue');
    expect(preview.settings['api_password']).toBeUndefined();
    expect(preview.settings['language']).toBe('English');
  });

  it('falls back to md5s.sqlite when md5s.txt is absent', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'grabber-md5sql-'));
    fs.writeFileSync(path.join(dir, 'settings.ini'), 'language=English\n', 'utf8');
    const db = new Database(path.join(dir, 'md5s.sqlite'));
    db.exec('CREATE TABLE md5s (md5 CHAR(32), path TEXT)');
    db.prepare('INSERT INTO md5s VALUES (?, ?)').run('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'C:\\x.jpg');
    db.close();

    const preview = previewImport(dir);
    expect(preview.md5Count).toBe(1);
    expect(preview.md5s[0]?.md5).toBe('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
  });

  it('reads legacy favorites.txt when favorites.json is absent', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'grabber-legacy-'));
    fs.writeFileSync(path.join(dir, 'settings.ini'), '', 'utf8');
    fs.writeFileSync(path.join(dir, 'favorites.txt'), 'tag_one|70|2020-05-05T00:00:00\n', 'utf8');
    const preview = previewImport(dir);
    expect(preview.favorites).toHaveLength(1);
    expect(preview.favorites[0]?.tags).toBe('tag_one');
    expect(preview.favorites[0]?.note).toBe(70);
  });

  it('throws for a missing directory', () => {
    expect(() => previewImport(path.join(os.tmpdir(), 'grabber-does-not-exist-12345'))).toThrow(/does not exist/);
  });
});

describe('applyImport', () => {
  it('inserts through ports and skips natural-key duplicates without overwriting', () => {
    const dir = writeProfileDir();
    const preview = previewImport(dir);
    const { ports } = makePorts({
      sources: new Set(['danbooru-donmai-us']),
      favorites: new Set(['landscape']),
      blacklist: new Set(['worst_tag']),
    });
    const result = applyImport(preview, ports);
    expect(result.inserted.sources).toBe(0);
    expect(result.skipped.sources).toBe(1);
    expect(result.inserted.favorites).toBe(1);
    expect(result.skipped.favorites).toBe(1);
    expect(result.inserted.blacklist).toBe(preview.blacklist.length - 1);
    expect(result.skipped.blacklist).toBe(1);
    expect(result.inserted.monitors).toBe(2);
    expect(result.inserted.md5s).toBe(2);
    expect(result.inserted.settings).toBeGreaterThan(0);
  });

  it('is idempotent at the port level: a second apply against populated ports skips all', () => {
    const dir = writeProfileDir();
    const preview = previewImport(dir);
    const applied = { sources: new Set<string>(), favorites: new Set<string>(), settings: new Set<string>() };
    const stateful: ImportPorts = {
      insertSource: (s) => (applied.sources.has(s.id) ? 'skipped' : (applied.sources.add(s.id), 'inserted')),
      insertFavorite: (f) => (applied.favorites.has(f.tags) ? 'skipped' : (applied.favorites.add(f.tags), 'inserted')),
      insertMonitor: () => 'inserted',
      insertBlacklistTag: () => 'inserted',
      insertIgnoredTag: () => 'inserted',
      insertSetting: (k) => (applied.settings.has(k) ? 'skipped' : (applied.settings.add(k), 'inserted')),
      insertMd5: () => 'inserted',
    };
    const first = applyImport(preview, stateful);
    expect(first.inserted.sources).toBe(1);
    const second = applyImport(preview, stateful);
    expect(second.inserted.sources).toBe(0);
    expect(second.skipped.sources).toBe(1);
    expect(second.inserted.favorites).toBe(0);
    expect(second.inserted.settings).toBe(0);
  });
});
