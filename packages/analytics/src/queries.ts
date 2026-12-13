/**
 * Indexed aggregate statistics. Every reader here is a SQL aggregation
 * (count / sum / groupBy) over the tables' own indexes — never a full-table
 * load into memory, never a filesystem scan. Library totals come from
 * `library_files` rows (SUM(size)), so soft-deleted rows are excluded by
 * predicate rather than by walking disk.
 */
import { count, desc, eq, gte, isNull, sql, sum } from 'drizzle-orm';
import {
  images,
  jobs,
  libraryFiles,
  monitorExecutions,
  monitors,
  sourceHealth,
  sources,
  type AppDb,
} from '@grabber/storage';

export interface Overview {
  jobsByState: Record<string, number>;
  downloads: { total: number; completed: number; failed: number; duplicate: number };
  library: { files: number; bytes: number };
  activeMonitors: number;
  sourcesEnabled: number;
  images: number;
}

export interface DayCount {
  day: string;
  total: number;
  completed: number;
  failed: number;
  duplicate: number;
}

export interface SourceCount {
  sourceId: string;
  total: number;
  completed: number;
  failed: number;
  duplicate: number;
}

export interface MonitorRunRow {
  monitorId: number;
  monitorName: string | null;
  lastRunAt: string | null;
  lastStatus: string | null;
  successCount: number;
  errorCount: number;
  totalRuns: number;
}

export interface SourceHealthRow {
  sourceId: string;
  requests: number;
  errors: number;
  avgMs: number;
  lastOkAt: string | null;
  lastErrorAt: string | null;
  lastError: string | null;
}

export interface StorageByExtRow {
  ext: string;
  files: number;
  bytes: number;
}

/** ISO day (YYYY-MM-DD, UTC) for a Date or an ISO timestamp string. */
export function dayOf(value: Date | string): string {
  const d = typeof value === 'string' ? new Date(value) : value;
  return d.toISOString().slice(0, 10);
}

function toCount(value: number | string | null | undefined): number {
  if (value === null || value === undefined) return 0;
  const n = typeof value === 'string' ? Number(value) : value;
  return Number.isFinite(n) ? n : 0;
}

/** Jobs grouped by state (index `jobs_state_idx`). */
export function jobsByState(db: AppDb): Record<string, number> {
  const rows = db
    .select({ state: jobs.state, n: count() })
    .from(jobs)
    .groupBy(jobs.state)
    .all();
  const out: Record<string, number> = {};
  for (const r of rows) out[r.state] = toCount(r.n);
  return out;
}

/** Download totals: all jobs, plus the three terminal outcome buckets. */
export function downloadTotals(db: AppDb): Overview['downloads'] {
  const row = db
    .select({
      total: count(),
      completed: sql<number>`count(*) filter (where ${jobs.state} = 'completed')`,
      failed: sql<number>`count(*) filter (where ${jobs.state} = 'failed')`,
      duplicate: sql<number>`count(*) filter (where ${jobs.state} = 'duplicate')`,
    })
    .from(jobs)
    .get();
  return {
    total: toCount(row?.total),
    completed: toCount(row?.completed),
    failed: toCount(row?.failed),
    duplicate: toCount(row?.duplicate),
  };
}

/** Live library files (soft-deleted excluded) and their total bytes via SUM. */
export function libraryTotals(db: AppDb): Overview['library'] {
  const row = db
    .select({ files: count(), bytes: sum(libraryFiles.size) })
    .from(libraryFiles)
    .where(isNull(libraryFiles.deletedAt))
    .get();
  return { files: toCount(row?.files), bytes: toCount(row?.bytes) };
}

export function activeMonitors(db: AppDb): number {
  const row = db
    .select({ n: count() })
    .from(monitors)
    .where(eq(monitors.enabled, true))
    .get();
  return toCount(row?.n);
}

export function enabledSources(db: AppDb): number {
  const row = db
    .select({ n: count() })
    .from(sources)
    .where(eq(sources.enabled, true))
    .get();
  return toCount(row?.n);
}

export function imageCount(db: AppDb): number {
  const row = db.select({ n: count() }).from(images).get();
  return toCount(row?.n);
}

/** Full overview payload — the shape the dashboard paints first. */
export function getOverview(db: AppDb): Overview {
  const byState = jobsByState(db);
  const downloads = downloadTotals(db);
  const library = libraryTotals(db);
  return {
    jobsByState: byState,
    downloads,
    library,
    activeMonitors: activeMonitors(db),
    sourcesEnabled: enabledSources(db),
    images: imageCount(db),
  };
}

/**
 * Downloads per day for the last `days` days (including today, zero-filled).
 * Buckets by `coalesce(finishedAt, createdAt)` so a job counts on the day it
 * finished when it finished, else the day it was created; the day expression
 * itself runs in SQL over the indexed job rows.
 */
export function downloadsByDay(db: AppDb, days = 30, today: Date = new Date()): DayCount[] {
  const safeDays = Math.max(1, Math.floor(days) || 1);
  const startDay = dayOf(new Date(today.getTime() - (safeDays - 1) * 86_400_000));
  const startIso = `${startDay}T00:00:00.000Z`;
  const dayExpr = sql<string>`substr(coalesce(${jobs.finishedAt}, ${jobs.createdAt}), 1, 10)`;
  const rows = db
    .select({
      day: dayExpr,
      total: count(),
      completed: sql<number>`count(*) filter (where ${jobs.state} = 'completed')`,
      failed: sql<number>`count(*) filter (where ${jobs.state} = 'failed')`,
      duplicate: sql<number>`count(*) filter (where ${jobs.state} = 'duplicate')`,
    })
    .from(jobs)
    .where(gte(sql`coalesce(${jobs.finishedAt}, ${jobs.createdAt})`, startIso))
    .groupBy(dayExpr)
    .all();

  const byDay = new Map(rows.map((r) => [r.day, r]));
  const out: DayCount[] = [];
  for (let i = safeDays - 1; i >= 0; i--) {
    const day = dayOf(new Date(today.getTime() - i * 86_400_000));
    const r = byDay.get(day);
    out.push({
      day,
      total: r ? toCount(r.total) : 0,
      completed: r ? toCount(r.completed) : 0,
      failed: r ? toCount(r.failed) : 0,
      duplicate: r ? toCount(r.duplicate) : 0,
    });
  }
  return out;
}

/** Downloads grouped by source (index `jobs_source_idx`); null source → ''. */
export function downloadsBySource(db: AppDb): SourceCount[] {
  const rows = db
    .select({
      sourceId: jobs.sourceId,
      total: count(),
      completed: sql<number>`count(*) filter (where ${jobs.state} = 'completed')`,
      failed: sql<number>`count(*) filter (where ${jobs.state} = 'failed')`,
      duplicate: sql<number>`count(*) filter (where ${jobs.state} = 'duplicate')`,
    })
    .from(jobs)
    .groupBy(jobs.sourceId)
    .all();
  return rows
    .map((r) => ({
      sourceId: r.sourceId ?? '',
      total: toCount(r.total),
      completed: toCount(r.completed),
      failed: toCount(r.failed),
      duplicate: toCount(r.duplicate),
    }))
    .sort((a, b) => b.total - a.total || a.sourceId.localeCompare(b.sourceId));
}

/**
 * Per-monitor run history: last execution (status + startedAt) and
 * success/error tallies. Success = status 'success'; error = 'failed' or a
 * recorded error_count. Monitors with no executions still appear, zeroed.
 */
export function monitorRuns(db: AppDb, limit = 100): MonitorRunRow[] {
  const safeLimit = Math.max(1, Math.floor(limit) || 1);
  const tallies = db
    .select({
      monitorId: monitorExecutions.monitorId,
      totalRuns: count(),
      successCount: sql<number>`count(*) filter (where ${monitorExecutions.status} = 'success')`,
      errorCount: sql<number>`count(*) filter (where ${monitorExecutions.status} = 'failed' or ${monitorExecutions.errorCount} > 0)`,
    })
    .from(monitorExecutions)
    .groupBy(monitorExecutions.monitorId)
    .all();
  const tallyBy = new Map(tallies.map((t) => [t.monitorId, t]));

  const lastRows = db
    .select({
      monitorId: monitorExecutions.monitorId,
      status: monitorExecutions.status,
      startedAt: monitorExecutions.startedAt,
    })
    .from(monitorExecutions)
    .orderBy(desc(monitorExecutions.startedAt), desc(monitorExecutions.id))
    .all();
  const lastBy = new Map<number, { status: string; startedAt: string }>();
  for (const r of lastRows) {
    if (!lastBy.has(r.monitorId)) lastBy.set(r.monitorId, { status: r.status, startedAt: r.startedAt });
  }

  const monitorRows = db
    .select({ id: monitors.id, name: monitors.name, lastRunAt: monitors.lastRunAt })
    .from(monitors)
    .orderBy(desc(monitors.lastRunAt))
    .all();

  return monitorRows.slice(0, safeLimit).map((m) => {
    const t = tallyBy.get(m.id);
    const last = lastBy.get(m.id);
    return {
      monitorId: m.id,
      monitorName: m.name,
      lastRunAt: m.lastRunAt ?? last?.startedAt ?? null,
      lastStatus: last?.status ?? null,
      successCount: t ? toCount(t.successCount) : 0,
      errorCount: t ? toCount(t.errorCount) : 0,
      totalRuns: t ? toCount(t.totalRuns) : 0,
    };
  });
}

/**
 * Source health rows joined with the sources register so a broken source
 * still shows its name; ordered worst-first (error rate, then errors).
 */
export function sourceHealthRows(db: AppDb): SourceHealthRow[] {
  const rows = db
    .select({
      sourceId: sourceHealth.sourceId,
      requests: sourceHealth.requests,
      errors: sourceHealth.errors,
      avgMs: sourceHealth.avgMs,
      lastOkAt: sourceHealth.lastOkAt,
      lastErrorAt: sourceHealth.lastErrorAt,
      lastError: sourceHealth.lastError,
    })
    .from(sourceHealth)
    .orderBy(desc(sourceHealth.errors), desc(sourceHealth.requests))
    .all();
  return rows.map((r) => ({
    sourceId: r.sourceId,
    requests: toCount(r.requests),
    errors: toCount(r.errors),
    avgMs: typeof r.avgMs === 'number' ? r.avgMs : toCount(r.avgMs),
    lastOkAt: r.lastOkAt,
    lastErrorAt: r.lastErrorAt,
    lastError: r.lastError,
  }));
}

/** Library storage grouped by extension (live files only), biggest first. */
export function storageByExt(db: AppDb): StorageByExtRow[] {
  const rows = db
    .select({ ext: libraryFiles.ext, files: count(), bytes: sum(libraryFiles.size) })
    .from(libraryFiles)
    .where(isNull(libraryFiles.deletedAt))
    .groupBy(libraryFiles.ext)
    .all();
  return rows
    .map((r) => ({ ext: r.ext ?? '', files: toCount(r.files), bytes: toCount(r.bytes) }))
    .sort((a, b) => b.bytes - a.bytes || a.ext.localeCompare(b.ext));
}

/** Recent executions across all monitors, newest first (bounded, indexed). */
export function recentMonitorRuns(
  db: AppDb,
  limit = 20,
): Array<{ monitorId: number; status: string; startedAt: string; finishedAt: string | null; newCount: number; downloadedCount: number; errorCount: number; error: string | null }> {
  const safeLimit = Math.max(1, Math.floor(limit) || 1);
  return db
    .select({
      monitorId: monitorExecutions.monitorId,
      status: monitorExecutions.status,
      startedAt: monitorExecutions.startedAt,
      finishedAt: monitorExecutions.finishedAt,
      newCount: monitorExecutions.newCount,
      downloadedCount: monitorExecutions.downloadedCount,
      errorCount: monitorExecutions.errorCount,
      error: monitorExecutions.error,
    })
    .from(monitorExecutions)
    .orderBy(desc(monitorExecutions.startedAt), desc(monitorExecutions.id))
    .limit(safeLimit)
    .all();
}

/** Job states present in the table — kept for callers that pin a roster. */
export function jobStatesPresent(db: AppDb): string[] {
  return Object.keys(jobsByState(db)).sort();
}

