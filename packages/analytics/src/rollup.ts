/**
 * Daily rollup into `stats_daily` (day, metric, sourceId, value) with a
 * unique index on (day, metric, sourceId). Re-running a day replaces its
 * rows wholesale (delete + insert in one transaction), so the rollup is
 * idempotent: N runs over the same jobs yield exactly one set of rows.
 *
 * Metrics written per day, per source ('' = all sources):
 *   downloads_total, downloads_completed, downloads_failed, downloads_duplicate
 * `getSeries` reads rollups first and falls back to a live aggregate for
 * today (and any day not yet rolled up).
 */
import { and, eq, gte, sql } from 'drizzle-orm';
import { jobs, statsDaily, type AppDb } from '@grabber/storage';
import { dayOf, downloadsByDay, type DayCount } from './queries.js';

export const ROLLUP_METRICS = [
  'downloads_total',
  'downloads_completed',
  'downloads_failed',
  'downloads_duplicate',
] as const;

export type RollupMetric = (typeof ROLLUP_METRICS)[number];

export interface SeriesPoint {
  day: string;
  total: number;
  completed: number;
  failed: number;
  duplicate: number;
  source: 'rollup' | 'live';
}

interface DaySourceRow {
  sourceId: string;
  total: number;
  completed: number;
  failed: number;
  duplicate: number;
}
function toCount(value: number | string | null | undefined): number {
  if (value === null || value === undefined) return 0;
  const n = typeof value === 'string' ? Number(value) : value;
  return Number.isFinite(n) ? n : 0;
}

const ZERO_DAY: DayCount = { day: '', total: 0, completed: 0, failed: 0, duplicate: 0 };

/** Live per-source counts for one day, bucketed by coalesce(finished, created). */
function liveDayBySource(db: AppDb, day: string): DaySourceRow[] {
  const dayExpr = sql<string>`substr(coalesce(${jobs.finishedAt}, ${jobs.createdAt}), 1, 10)`;
  const rows = db
    .select({
      sourceId: jobs.sourceId,
      total: sql<number>`count(*)`,
      completed: sql<number>`count(*) filter (where ${jobs.state} = 'completed')`,
      failed: sql<number>`count(*) filter (where ${jobs.state} = 'failed')`,
      duplicate: sql<number>`count(*) filter (where ${jobs.state} = 'duplicate')`,
    })
    .from(jobs)
    .where(eq(dayExpr, day))
    .groupBy(jobs.sourceId)
    .all();
  return rows.map((r) => ({
    sourceId: r.sourceId ?? '',
    total: toCount(r.total),
    completed: toCount(r.completed),
    failed: toCount(r.failed),
    duplicate: toCount(r.duplicate),
  }));
}

/**
 * Roll one day into stats_daily. Idempotent: the day's existing rows are
 * deleted and rewritten inside a single transaction, so re-running never
 * duplicates and never leaves a half-written day. Returns rows written.
 */
export function rollupDay(db: AppDb, day: string): number {
  const perSource = liveDayBySource(db, day);
  const overall: DaySourceRow = { sourceId: '', total: 0, completed: 0, failed: 0, duplicate: 0 };
  for (const r of perSource) {
    overall.total += r.total;
    overall.completed += r.completed;
    overall.failed += r.failed;
    overall.duplicate += r.duplicate;
  }
  const rows: Array<{ day: string; metric: RollupMetric; sourceId: string; value: number }> = [];
  const push = (sourceId: string, total: number, completed: number, failed: number, duplicate: number) => {
    rows.push({ day, metric: 'downloads_total', sourceId, value: total });
    rows.push({ day, metric: 'downloads_completed', sourceId, value: completed });
    rows.push({ day, metric: 'downloads_failed', sourceId, value: failed });
    rows.push({ day, metric: 'downloads_duplicate', sourceId, value: duplicate });
  };
  push(overall.sourceId, overall.total, overall.completed, overall.failed, overall.duplicate);
  // A null-source bucket already lands on '' (the all-sources key); skip the
  // duplicate write so the unique (day, metric, sourceId) index never collides.
  for (const r of perSource) {
    if (r.sourceId === '') continue;
    push(r.sourceId, r.total, r.completed, r.failed, r.duplicate);
  }

  db.transaction((tx) => {
    tx.delete(statsDaily).where(eq(statsDaily.day, day)).run();
    for (const row of rows) tx.insert(statsDaily).values(row).run();
  });
  return rows.length;
}

/** Roll every day in [fromDay, toDay] inclusive. Returns total rows written. */
export function rollupRange(db: AppDb, fromDay: string, toDay: string): number {
  const start = new Date(`${fromDay}T00:00:00.000Z`).getTime();
  const end = new Date(`${toDay}T00:00:00.000Z`).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return 0;
  let written = 0;
  for (let t = start; t <= end; t += 86_400_000) {
    written += rollupDay(db, dayOf(new Date(t)));
  }
  return written;
}

/** Roll up all days from `days` ago through yesterday (today stays live). */
export function rollupHistory(db: AppDb, days = 30, today: Date = new Date()): number {
  const safeDays = Math.max(1, Math.floor(days) || 1);
  const to = new Date(today.getTime() - 86_400_000);
  const from = new Date(to.getTime() - (safeDays - 1) * 86_400_000);
  return rollupRange(db, dayOf(from), dayOf(to));
}

/**
 * Time series for the last `days` days: rollup rows where present, a live
 * aggregate for today / unrolled days. `source` names which shore answered.
 */
export function getSeries(db: AppDb, days = 30, today: Date = new Date()): SeriesPoint[] {
  const safeDays = Math.max(1, Math.floor(days) || 1);
  const live = new Map(downloadsByDay(db, safeDays, today).map((d) => [d.day, d]));
  const fromDay = dayOf(new Date(today.getTime() - (safeDays - 1) * 86_400_000));

  const rollRows = db
    .select({
      day: statsDaily.day,
      metric: statsDaily.metric,
      value: statsDaily.value,
    })
    .from(statsDaily)
    .where(
      and(
        gte(statsDaily.day, fromDay),
        eq(statsDaily.sourceId, ''),
        sql`${statsDaily.metric} in ('downloads_total','downloads_completed','downloads_failed','downloads_duplicate')`,
      ),
    )
    .all();

  const byDayMetric = new Map<string, Map<string, number>>();
  for (const r of rollRows) {
    let m = byDayMetric.get(r.day);
    if (!m) {
      m = new Map();
      byDayMetric.set(r.day, m);
    }
    m.set(r.metric, toCount(r.value));
  }

  const out: SeriesPoint[] = [];
  for (let i = safeDays - 1; i >= 0; i--) {
    const day = dayOf(new Date(today.getTime() - i * 86_400_000));
    const rolled = byDayMetric.get(day);
    if (rolled) {
      out.push({
        day,
        total: rolled.get('downloads_total') ?? 0,
        completed: rolled.get('downloads_completed') ?? 0,
        failed: rolled.get('downloads_failed') ?? 0,
        duplicate: rolled.get('downloads_duplicate') ?? 0,
        source: 'rollup',
      });
    } else {
      const l = live.get(day) ?? ZERO_DAY;
      out.push({
        day,
        total: l.total,
        completed: l.completed,
        failed: l.failed,
        duplicate: l.duplicate,
        source: 'live',
      });
    }
  }
  return out;
}
