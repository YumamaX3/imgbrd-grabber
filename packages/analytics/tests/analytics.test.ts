import path from 'node:path';
import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { eq } from 'drizzle-orm';
import {
  images,
  jobs,
  libraryFiles,
  migrate,
  monitorExecutions,
  monitors,
  openDatabase,
  sourceHealth,
  sources,
  statsDaily,
  type DbHandle,
} from '@grabber/storage';
import {
  OverviewCache,
  TtlCache,
  downloadsByDay,
  downloadsBySource,
  getOverview,
  getSeries,
  jobsByState,
  monitorRuns,
  rollupDay,
  rollupRange,
  sourceHealthRows,
  storageByExt,
} from '../src/index.js';

const MIGRATIONS = path.resolve(__dirname, '../../../database/migrations');
const TODAY = new Date('2026-12-13T12:00:00.000Z');

function isoAt(day: string, hour: number): string {
  return `${day}T${String(hour).padStart(2, '0')}:00:00.000Z`;
}

describe('@grabber/analytics', () => {
  let handle: DbHandle;

  beforeEach(() => {
    handle = openDatabase({ location: ':memory:', driver: 'sqlite' });
    migrate(handle.sqlite!, MIGRATIONS);
    const db = handle.db;

    db.insert(sources).values([
      { id: 'danbooru', name: 'Danbooru', enabled: true },
      { id: 'gelbooru', name: 'Gelbooru', enabled: true },
      { id: 'sankaku', name: 'Sankaku', enabled: false },
    ]).run();

    db.insert(images).values([
      { sourceId: 'danbooru', sourceKey: 'danbooru:1', ext: 'jpg' },
      { sourceId: 'danbooru', sourceKey: 'danbooru:2', ext: 'png' },
      { sourceId: 'gelbooru', sourceKey: 'gelbooru:1', ext: 'jpg' },
    ]).run();

    // Jobs: 3 completed, 2 failed, 1 duplicate, 1 downloading (pending-ish), 1 cancelled
    // spread over today, yesterday and 2 days ago; one carries createdAt only.
    db.insert(jobs).values([
      { kind: 'download', state: 'completed', sourceId: 'danbooru', finishedAt: isoAt('2026-12-13', 9), createdAt: isoAt('2026-12-13', 8) },
      { kind: 'download', state: 'completed', sourceId: 'danbooru', finishedAt: isoAt('2026-12-13', 10), createdAt: isoAt('2026-12-13', 8) },
      { kind: 'download', state: 'failed', sourceId: 'gelbooru', finishedAt: isoAt('2026-12-12', 11), createdAt: isoAt('2026-12-12', 10) },
      { kind: 'download', state: 'completed', sourceId: 'gelbooru', finishedAt: isoAt('2026-12-12', 12), createdAt: isoAt('2026-12-12', 10) },
      { kind: 'download', state: 'duplicate', sourceId: 'danbooru', finishedAt: isoAt('2026-12-11', 9), createdAt: isoAt('2026-12-11', 8) },
      { kind: 'download', state: 'failed', sourceId: null, finishedAt: null, createdAt: isoAt('2026-12-13', 7) },
      { kind: 'download', state: 'downloading', sourceId: 'danbooru', finishedAt: null, createdAt: isoAt('2026-12-13', 6) },
      { kind: 'download', state: 'cancelled', sourceId: 'gelbooru', finishedAt: isoAt('2026-12-11', 13), createdAt: isoAt('2026-12-11', 12) },
    ]).run();

    db.insert(libraryFiles).values([
      { path: '/lib/a.jpg', pathKey: '/lib/a.jpg', size: 1000, mtimeMs: 1, ext: 'jpg', sourceId: 'danbooru' },
      { path: '/lib/b.jpg', pathKey: '/lib/b.jpg', size: 2000, mtimeMs: 2, ext: 'jpg', sourceId: 'gelbooru' },
      { path: '/lib/c.png', pathKey: '/lib/c.png', size: 3000, mtimeMs: 3, ext: 'png', sourceId: 'danbooru' },
      { path: '/lib/d.gif', pathKey: '/lib/d.gif', size: 500, mtimeMs: 4, ext: 'gif', sourceId: null, deletedAt: isoAt('2026-12-13', 1) },
    ]).run();

    db.insert(monitors).values([
      { id: 1, name: 'daily-danbooru', query: 'tag', enabled: true, lastRunAt: isoAt('2026-12-13', 6) },
      { id: 2, name: 'paused-watch', query: 'tag2', enabled: false, lastRunAt: null },
    ]).run();

    db.insert(monitorExecutions).values([
      { monitorId: 1, status: 'success', startedAt: isoAt('2026-12-12', 6), finishedAt: isoAt('2026-12-12', 6), newCount: 5, errorCount: 0 },
      { monitorId: 1, status: 'success', startedAt: isoAt('2026-12-13', 6), finishedAt: isoAt('2026-12-13', 6), newCount: 3, errorCount: 0 },
      { monitorId: 1, status: 'failed', startedAt: isoAt('2026-12-11', 6), finishedAt: isoAt('2026-12-11', 6), newCount: 0, errorCount: 2, error: 'boom' },
      { monitorId: 2, status: 'running', startedAt: isoAt('2026-12-10', 6), finishedAt: null, newCount: 0, errorCount: 0 },
    ]).run();

    db.insert(sourceHealth).values([
      { sourceId: 'danbooru', requests: 100, errors: 4, avgMs: 120.5, lastOkAt: isoAt('2026-12-13', 9), lastErrorAt: isoAt('2026-12-13', 8), lastError: '429' },
      { sourceId: 'gelbooru', requests: 50, errors: 0, avgMs: 80, lastOkAt: isoAt('2026-12-13', 10), lastErrorAt: null, lastError: null },
    ]).run();
  });

  afterEach(() => handle.close());

  it('overview: jobsByState, download totals, library bytes, monitors, sources, images', () => {
    const db = handle.db;
    expect(jobsByState(db)).toEqual({
      completed: 3,
      failed: 2,
      duplicate: 1,
      downloading: 1,
      cancelled: 1,
    });

    const ov = getOverview(db);
    expect(ov.jobsByState).toEqual(jobsByState(db));
    expect(ov.downloads).toEqual({ total: 8, completed: 3, failed: 2, duplicate: 1 });
    expect(ov.library).toEqual({ files: 3, bytes: 6000 });
    expect(ov.activeMonitors).toBe(1);
    expect(ov.sourcesEnabled).toBe(2);
    expect(ov.images).toBe(3);
  });

  it('downloadsByDay: last N days including today, zero-filled, bucketed by finished-or-created', () => {
    const db = handle.db;
    const series = downloadsByDay(db, 3, TODAY);
    expect(series.map((s) => s.day)).toEqual(['2026-12-11', '2026-12-12', '2026-12-13']);
    // 11th: duplicate + cancelled(finished) = 2 total, 1 duplicate
    expect(series[0]).toEqual({ day: '2026-12-11', total: 2, completed: 0, failed: 0, duplicate: 1 });
    // 12th: failed + completed
    expect(series[1]).toEqual({ day: '2026-12-12', total: 2, completed: 1, failed: 1, duplicate: 0 });
    // 13th: 2 completed + 1 failed(created-only) + 1 downloading(created)
    expect(series[2]).toEqual({ day: '2026-12-13', total: 4, completed: 2, failed: 1, duplicate: 0 });

    const wide = downloadsByDay(db, 5, TODAY);
    expect(wide[0]).toEqual({ day: '2026-12-09', total: 0, completed: 0, failed: 0, duplicate: 0 });
    expect(wide[1]).toEqual({ day: '2026-12-10', total: 0, completed: 0, failed: 0, duplicate: 0 });
  });

  it('downloadsBySource: grouped, null source folded to empty id, totals descending', () => {
    const db = handle.db;
    const rows = downloadsBySource(db);
    const byId = new Map(rows.map((r) => [r.sourceId, r]));
    expect(byId.get('danbooru')).toEqual({ sourceId: 'danbooru', total: 4, completed: 2, failed: 0, duplicate: 1 });
    expect(byId.get('gelbooru')).toEqual({ sourceId: 'gelbooru', total: 3, completed: 1, failed: 1, duplicate: 0 });
    expect(byId.get('')).toEqual({ sourceId: '', total: 1, completed: 0, failed: 1, duplicate: 0 });
    expect(rows[0]?.sourceId).toBe('danbooru');
  });

  it('monitorRuns: last status per monitor plus success/error tallies', () => {
    const db = handle.db;
    const rows = monitorRuns(db);
    const byId = new Map(rows.map((r) => [r.monitorId, r]));
    expect(byId.get(1)).toMatchObject({
      monitorName: 'daily-danbooru',
      lastStatus: 'success',
      successCount: 2,
      errorCount: 1,
      totalRuns: 3,
    });
    expect(byId.get(2)).toMatchObject({
      monitorName: 'paused-watch',
      lastStatus: 'running',
      successCount: 0,
      errorCount: 0,
      totalRuns: 1,
    });
  });

  it('sourceHealthRows: worst-first ordering with carried fields', () => {
    const db = handle.db;
    const rows = sourceHealthRows(db);
    expect(rows.map((r) => r.sourceId)).toEqual(['danbooru', 'gelbooru']);
    expect(rows[0]).toMatchObject({ requests: 100, errors: 4, avgMs: 120.5, lastError: '429' });
    expect(rows[1]).toMatchObject({ requests: 50, errors: 0, lastError: null });
  });

  it('storageByExt: live files grouped by ext, bytes descending, deleted excluded', () => {
    const db = handle.db;
    expect(storageByExt(db)).toEqual([
      { ext: 'jpg', files: 2, bytes: 3000 },
      { ext: 'png', files: 1, bytes: 3000 },
    ]);
  });

  it('rollupDay is idempotent: re-running a day replaces its rows, never duplicates', () => {
    const db = handle.db;
    const first = rollupDay(db, '2026-12-12');
    const countAfterFirst = db.select().from(statsDaily).all().length;
    const second = rollupDay(db, '2026-12-12');
    const rows = db.select().from(statsDaily).all();

    expect(second).toBe(first);
    expect(rows.length).toBe(countAfterFirst);
    // overall ('') + gelbooru = 2 source buckets × 4 metrics
    expect(first).toBe(8);
    const overall = rows.filter((r) => r.sourceId === '').map((r) => [r.metric, r.value]).sort();
    expect(overall).toEqual([
      ['downloads_completed', 1],
      ['downloads_duplicate', 0],
      ['downloads_failed', 1],
      ['downloads_total', 2],
    ]);
    const gel = rows.filter((r) => r.sourceId === 'gelbooru' && r.metric === 'downloads_total');
    expect(gel).toHaveLength(1);
    expect(gel[0]?.value).toBe(2);
  });

  it('rollupRange + getSeries: rolled days serve from stats_daily, today falls back live', () => {
    const db = handle.db;
    rollupRange(db, '2026-12-11', '2026-12-12');

    const series = getSeries(db, 3, TODAY);
    expect(series.map((s) => [s.day, s.source])).toEqual([
      ['2026-12-11', 'rollup'],
      ['2026-12-12', 'rollup'],
      ['2026-12-13', 'live'],
    ]);
    expect(series[1]).toMatchObject({ total: 2, completed: 1, failed: 1, duplicate: 0 });
    expect(series[0]).toMatchObject({ total: 2, completed: 0, failed: 0, duplicate: 1 });
    expect(series[2]).toMatchObject({ total: 4, completed: 2, failed: 1, duplicate: 0 });

    // Rolling today as well makes it serve from the rollup too — same numbers.
    rollupDay(db, '2026-12-13');
    const after = getSeries(db, 3, TODAY);
    expect(after[2]).toMatchObject({ total: 4, completed: 2, failed: 1, duplicate: 0, source: 'rollup' });

    // A stale rollup row is corrected on re-roll (delete+insert), proving idempotency end-to-end.
    rollupDay(db, '2026-12-12');
    const again = db
      .select()
      .from(statsDaily)
      .where(eq(statsDaily.day, '2026-12-12'))
      .all();
    expect(again.length).toBe(8);
  });

  it('OverviewCache: serves the cached payload until invalidated or expired', () => {
    const db = handle.db;
    let t = 1_000_000;
    const cache = new OverviewCache({ ttlMs: 1000, now: () => t });

    const first = cache.get(db);
    expect(first.downloads.total).toBe(8);

    // A new row lands; the cache still serves the stale payload within TTL.
    db.insert(jobs).values({ kind: 'download', state: 'completed', sourceId: 'danbooru', createdAt: isoAt('2026-12-13', 11) }).run();
    expect(cache.get(db).downloads.total).toBe(8);
    expect(cache.hasFresh()).toBe(true);

    // Invalidation forces a recompute.
    cache.invalidate();
    expect(cache.hasFresh()).toBe(false);
    expect(cache.get(db).downloads.total).toBe(9);

    // Expiry also forces a recompute.
    db.insert(jobs).values({ kind: 'download', state: 'failed', sourceId: 'danbooru', createdAt: isoAt('2026-12-13', 11) }).run();
    t += 2000;
    expect(cache.get(db).downloads.total).toBe(10);
  });

  it('TtlCache: per-key expiry and invalidation', () => {
    let t = 0;
    const c = new TtlCache<number>({ ttlMs: 500, now: () => t });
    c.set('a', 1);
    c.set('b', 2);
    expect(c.get('a')).toBe(1);
    t = 600;
    expect(c.get('a')).toBeUndefined();
    expect(c.get('b')).toBeUndefined();
    c.set('a', 3);
    c.invalidate('a');
    expect(c.get('a')).toBeUndefined();
    c.set('x', 9);
    c.invalidate();
    expect(c.size).toBe(0);
  });
});
