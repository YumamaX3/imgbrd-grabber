/**
 * Boot-time recovery for monitor runs a crashed process left behind.
 *
 * Intended to run once at startup, before the scheduler starts ticking:
 * every `monitor_executions` row still `running` with no `finishedAt` belongs
 * to a dead process (a live run always stamps its own finish). Those rows
 * are marked `failed` with `interrupted by restart`, and each affected
 * monitor gets a `nextRunAt` so it is claimable again — the store's atomic
 * claim refuses a monitor while a run is active, so clearing the stale run
 * is what unblocks it.
 *
 * `MonitorStore` has no run-listing verb, so recovery speaks the narrow
 * extended surface below; the durable adapter already persists one
 * `monitor_executions` row per run (see storage schema). Finishing goes
 * through the existing `finishRun` (which clears the active claim), then
 * `updateMonitor` reschedules exactly like the executor's failure path.
 */
import type { Clock, MonitorStore } from './ports.js';
import { computeNextRun } from './schedule.js';
import type { Monitor, MonitorRun } from './types.js';

/** Error stamped on runs a restart interrupted. */
export const INTERRUPTED_RUN_ERROR = 'interrupted by restart';

/** One `monitor_executions` row as recovery needs to see it. */
export interface StaleRunRow extends MonitorRun {
  /** Row/run id (the `ClaimedRun.runId` the executor finishes by). */
  id: string;
}

/**
 * Narrow store surface recovery needs, layered on the base `MonitorStore`
 * (which already knows how to finish a run and persist a monitor). Adapters
 * implement the two extra reads against their durable run table.
 */
export interface RecoveryMonitorStore extends MonitorStore {
  /** All runs still recorded as `running`. */
  listRunningRuns(): Promise<StaleRunRow[]> | StaleRunRow[];
  /** The monitor a run belongs to, or null when it no longer exists. */
  getMonitor(monitorId: string): Promise<Monitor | null> | Monitor | null;
}

export interface RecoverStaleRunsOptions {
  /** Clock for finish stamps and rescheduling. Default: the real clock. */
  clock?: Clock;
  /**
   * Minutes until the monitor next runs after an interrupted run.
   * Default: `min(5, intervalMinutes)` — the executor's retry delay.
   */
  retryDelayMinutes?: number;
}

export interface StaleRunRecoveryReport {
  /** Runs marked `failed` because the process died mid-run. */
  failed: number;
  /** Monitors whose `nextRunAt` was (re)set so they are claimable again. */
  rescheduled: number;
}

const DEFAULT_RETRY_DELAY_MINUTES = 5;

/**
 * Mark every stale `running` run failed (`interrupted by restart`) and make
 * sure each affected monitor is rescheduled and no longer locked by the
 * stale claim. Runs that already have a `finishedAt` are left alone even if
 * their status still reads `running`. Call before starting the scheduler;
 * per-run failures are skipped, never aborting the sweep.
 */
export async function recoverStaleRuns(
  store: RecoveryMonitorStore,
  options: RecoverStaleRunsOptions = {},
): Promise<StaleRunRecoveryReport> {
  const now = options.clock?.now() ?? new Date();
  const finishedAt = now.toISOString();
  const retryDelayMinutes = options.retryDelayMinutes ?? DEFAULT_RETRY_DELAY_MINUTES;
  const report: StaleRunRecoveryReport = { failed: 0, rescheduled: 0 };
  const rescheduledMonitors = new Set<string>();

  const running = await store.listRunningRuns();
  for (const row of running) {
    if (row.status !== 'running') continue;
    if (row.finishedAt !== null) continue;

    const startedMs = Date.parse(row.startedAt);
    const durationMs = Number.isNaN(startedMs) ? 0 : Math.max(0, now.getTime() - startedMs);
    const run: Omit<MonitorRun, 'monitorId'> = {
      startedAt: row.startedAt,
      finishedAt,
      status: 'failed',
      newCount: row.newCount,
      downloadedCount: row.downloadedCount,
      errorCount: Math.max(1, row.errorCount),
      durationMs,
      error: INTERRUPTED_RUN_ERROR,
    };

    try {
      await store.finishRun(row.id, run);
    } catch {
      continue;
    }
    report.failed += 1;

    if (rescheduledMonitors.has(row.monitorId)) continue;
    rescheduledMonitors.add(row.monitorId);

    try {
      const monitor = await store.getMonitor(row.monitorId);
      if (monitor === null) continue;
      const waitMinutes = Math.min(retryDelayMinutes, monitor.intervalMinutes);
      const nextRunAt =
        monitor.nextRunAt !== null && !Number.isNaN(Date.parse(monitor.nextRunAt))
          ? monitor.nextRunAt
          : computeNextRun(now, waitMinutes).toISOString();
      await store.updateMonitor({
        ...monitor,
        lastRunAt: monitor.lastRunAt ?? row.startedAt,
        nextRunAt,
      });
      report.rescheduled += 1;
    } catch {
      // The run is failed and the claim cleared; a reschedule miss leaves
      // the monitor due-by-`lastRunAt` or on its next tick, never locked.
    }
  }

  return report;
}
