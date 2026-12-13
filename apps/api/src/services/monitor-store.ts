/**
 * Drizzle-backed MonitorStore for the scheduler.
 *
 * Overlap safety lives here, in the database: `claimRun` inserts the run row
 * only when the monitor is enabled and has no other `running` execution, all
 * in one synchronous transaction — a second claim for the same monitor
 * returns null instead of double-running, across in-process ticks AND across
 * restarts. `finishRun` stamps the outcome; the executor persists cursor,
 * last-run stamps, and next-run through `saveCursor`/`updateMonitor`.
 *
 * Monitor ids are the scheduler domain's string ids; the table key is an
 * integer primary key, so the adapter maps string ids to/from integer rows
 * and keeps the row id as the claimed run id.
 */
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { AppError, type Logger } from '@grabber/shared';
import type {
  ClaimedRun,
  Monitor,
  MonitorCursor,
  MonitorRun,
  MonitorRunStatus,
  NotificationPolicy,
} from '@grabber/scheduler';
import type { MonitorStore, RecoveryMonitorStore } from '@grabber/scheduler';
import { monitorExecutions, monitors, type AppDb } from '@grabber/storage';

type MonitorRow = typeof monitors.$inferSelect;
type ExecutionRow = typeof monitorExecutions.$inferSelect;

const NOTIFICATION_POLICIES: readonly string[] = ['none', 'errors', 'new', 'always'];

function parseSourceIds(raw: string): string[] {
  try {
    const v = JSON.parse(raw) as unknown;
    return Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : [];
  } catch {
    return [];
  }
}

function parsePolicy(raw: string): NotificationPolicy {
  try {
    const v = JSON.parse(raw) as unknown;
    if (typeof v === 'string' && NOTIFICATION_POLICIES.includes(v)) return v as NotificationPolicy;
    if (v && typeof v === 'object' && 'policy' in v) {
      const p = (v as { policy?: unknown }).policy;
      if (typeof p === 'string' && NOTIFICATION_POLICIES.includes(p)) return p as NotificationPolicy;
    }
  } catch {
    /* fall through */
  }
  return 'errors';
}

/** Stored sentinel for an unlimited per-run cap (domain null). The column is
 * NOT NULL, so -1 round-trips "no cap" losslessly and distinct from any real
 * cap (including a genuine 100). */
const UNLIMITED_CAP = -1;

function toMonitor(row: MonitorRow): Monitor {
  const numericId = String(row.id);
  return {
    id: numericId,
    name: row.name,
    query: row.query,
    sourceIds: parseSourceIds(row.sourceIds),
    intervalMinutes: row.intervalMinutes,
    downloadProfileId: row.profileId !== null ? String(row.profileId) : '',
    autoDownload: row.autoDownload,
    maxItemsPerRun: row.maxItemsPerRun < 0 ? null : row.maxItemsPerRun,
    delayNewMinutes: row.delayNewMinutes,
    notificationPolicy: parsePolicy(row.notificationPolicy),
    enabled: row.enabled,
    lastRunAt: row.lastRunAt,
    lastSuccessAt: row.lastSuccessAt,
    nextRunAt: row.nextRunAt,
  };
}

function toRun(row: ExecutionRow): MonitorRun {
  return {
    monitorId: String(row.monitorId),
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
    status: row.status as MonitorRunStatus,
    newCount: row.newCount,
    downloadedCount: row.downloadedCount,
    errorCount: row.errorCount,
    durationMs: row.durationMs ?? 0,
    error: row.error,
  };
}

export class DrizzleMonitorStore implements MonitorStore, RecoveryMonitorStore {
  constructor(
    private readonly db: AppDb,
    private readonly log?: Logger,
  ) {}

  /** Insert a monitor row (route surface transport). */
  insert(values: {
    name: string;
    query: string;
    sourceIds?: string[];
    intervalMinutes?: number;
    profileId?: number | null;
    autoDownload?: boolean;
    maxItemsPerRun?: number | null;
    delayNewMinutes?: number;
    notificationPolicy?: NotificationPolicy;
    enabled?: boolean;
  }): Monitor {
    const rows = this.db
      .insert(monitors)
      .values({
        name: values.name,
        query: values.query,
        sourceIds: JSON.stringify(values.sourceIds ?? []),
        intervalMinutes: values.intervalMinutes ?? 60,
        profileId: values.profileId ?? null,
        autoDownload: values.autoDownload ?? false,
        maxItemsPerRun: values.maxItemsPerRun === undefined ? 100 : (values.maxItemsPerRun ?? UNLIMITED_CAP),
        delayNewMinutes: values.delayNewMinutes ?? 0,
        notificationPolicy: JSON.stringify(values.notificationPolicy ?? 'errors'),
        enabled: values.enabled ?? true,
        nextRunAt: new Date().toISOString(),
      })
      .returning()
      .all();
    const row = rows[0];
    if (!row) throw new AppError('INTERNAL', 'monitor insert produced no row');
    return toMonitor(row);
  }

  getById(id: string): Monitor | null {
    const numeric = Number(id);
    if (!Number.isInteger(numeric) || numeric <= 0) return null;
    const row = this.db.select().from(monitors).where(eq(monitors.id, numeric)).limit(1).all()[0];
    return row ? toMonitor(row) : null;
  }

  listAll(): Monitor[] {
    return this.db.select().from(monitors).orderBy(asc(monitors.id)).all().map(toMonitor);
  }

  listDue(now: Date): Monitor[] {
    // The scheduler re-checks due-ness with its own selectDue; here we return
    // every enabled monitor cheaply (the due predicate stays in the engine).
    void now;
    return this.db.select().from(monitors).where(eq(monitors.enabled, true)).orderBy(asc(monitors.nextRunAt), asc(monitors.id)).all().map(toMonitor);
  }

  claimRun(monitorId: string, now: Date): ClaimedRun | null {
    const numeric = Number(monitorId);
    if (!Number.isInteger(numeric) || numeric <= 0) return null;
    const nowIso = now.toISOString();
    return this.db.transaction((tx) => {
      const row = tx.select().from(monitors).where(eq(monitors.id, numeric)).limit(1).all()[0];
      if (!row || !row.enabled) return null;
      const running = tx
        .select({ id: monitorExecutions.id })
        .from(monitorExecutions)
        .where(and(eq(monitorExecutions.monitorId, numeric), eq(monitorExecutions.status, 'running')))
        .limit(1)
        .all();
      if (running.length > 0) return null;
      const inserted = tx
        .insert(monitorExecutions)
        .values({ monitorId: numeric, status: 'running', startedAt: nowIso })
        .returning()
        .all()[0];
      if (!inserted) return null;
      return { runId: String(inserted.id), monitor: toMonitor(row), startedAt: nowIso };
    });
  }

  finishRun(runId: string, run: Omit<MonitorRun, 'monitorId'>): void {
    const numeric = Number(runId);
    if (!Number.isInteger(numeric) || numeric <= 0) return;
    this.db
      .update(monitorExecutions)
      .set({
        status: run.status,
        finishedAt: run.finishedAt,
        newCount: run.newCount,
        downloadedCount: run.downloadedCount,
        errorCount: run.errorCount,
        durationMs: run.durationMs,
        error: run.error,
      })
      .where(eq(monitorExecutions.id, numeric))
      .run();
  }

  saveCursor(monitorId: string, cursor: MonitorCursor): void {
    const numeric = Number(monitorId);
    if (!Number.isInteger(numeric) || numeric <= 0) return;
    this.db
      .update(monitors)
      .set({
        cursorDate: cursor.minDate,
        cursorId: cursor.minId !== null && cursor.minId !== undefined ? String(cursor.minId) : null,
      })
      .where(eq(monitors.id, numeric))
      .run();
  }

  loadCursor(monitorId: string): MonitorCursor | null {
    const numeric = Number(monitorId);
    if (!Number.isInteger(numeric) || numeric <= 0) return null;
    const row = this.db.select().from(monitors).where(eq(monitors.id, numeric)).limit(1).all()[0];
    if (!row) return null;
    if (row.cursorDate === null && row.cursorId === null) return null;
    return { minDate: row.cursorDate, minId: row.cursorId };
  }

  updateMonitor(monitor: Monitor): void {
    const numeric = Number(monitor.id);
    if (!Number.isInteger(numeric) || numeric <= 0) return;
    this.db
      .update(monitors)
      .set({
        name: monitor.name,
        query: monitor.query,
        sourceIds: JSON.stringify(monitor.sourceIds),
        intervalMinutes: monitor.intervalMinutes,
        profileId: monitor.downloadProfileId ? Number(monitor.downloadProfileId) || null : null,
        autoDownload: monitor.autoDownload,
        maxItemsPerRun: monitor.maxItemsPerRun ?? UNLIMITED_CAP,
        delayNewMinutes: monitor.delayNewMinutes,
        notificationPolicy: JSON.stringify(monitor.notificationPolicy),
        enabled: monitor.enabled,
        lastRunAt: monitor.lastRunAt,
        lastSuccessAt: monitor.lastSuccessAt,
        nextRunAt: monitor.nextRunAt,
      })
      .where(eq(monitors.id, numeric))
      .run();
  }

  // ---- Recovery surface ----------------------------------------------------

  listRunningRuns(): Array<MonitorRun & { id: string }> {
    return this.db
      .select()
      .from(monitorExecutions)
      .where(eq(monitorExecutions.status, 'running'))
      .orderBy(asc(monitorExecutions.startedAt))
      .all()
      .map((row) => ({ ...toRun(row), id: String(row.id) }));
  }
  getMonitor(monitorId: string): Monitor | null {
    return this.getById(monitorId);
  }

  /** Recent finished runs for the route surface (newest first). */
  listRuns(limit = 50): Array<MonitorRun & { id: string }> {
    return this.db
      .select()
      .from(monitorExecutions)
      .orderBy(desc(monitorExecutions.startedAt))
      .limit(Math.max(1, limit))
      .all()
      .map((row) => ({ ...toRun(row), id: String(row.id) }));
  }
}
