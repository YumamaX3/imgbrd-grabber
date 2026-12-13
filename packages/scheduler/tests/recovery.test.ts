import { describe, expect, it } from 'vitest';
import type { ClaimedRun, Clock, MonitorStore } from '../src/ports.js';
import {
  INTERRUPTED_RUN_ERROR,
  recoverStaleRuns,
  type RecoveryMonitorStore,
  type StaleRunRow,
} from '../src/recovery.js';
import type { Monitor, MonitorCursor, MonitorRun } from '../src/types.js';

const NOW = new Date('2026-12-13T12:00:00.000Z');
const ISO = (ms: number): string => new Date(ms).toISOString();

class FixedClock implements Clock {
  constructor(private readonly at: Date) {}
  now(): Date {
    return new Date(this.at.getTime());
  }
}

function monitor(overrides: Partial<Monitor> = {}): Monitor {
  return {
    id: 'm1',
    name: 'Daily wallpapers',
    query: 'landscape',
    sourceIds: ['src1'],
    intervalMinutes: 60,
    downloadProfileId: 'default',
    autoDownload: false,
    maxItemsPerRun: null,
    delayNewMinutes: 0,
    notificationPolicy: 'errors',
    enabled: true,
    lastRunAt: null,
    lastSuccessAt: null,
    nextRunAt: null,
    ...overrides,
  };
}

function staleRun(overrides: Partial<StaleRunRow> = {}): StaleRunRow {
  return {
    id: 'run-1',
    monitorId: 'm1',
    startedAt: ISO(NOW.getTime() - 3_600_000),
    finishedAt: null,
    status: 'running',
    newCount: 0,
    downloadedCount: 0,
    errorCount: 0,
    durationMs: 0,
    error: null,
    ...overrides,
  };
}

/**
 * In-memory RecoveryMonitorStore modelling the durable claim law: a monitor
 * with an active (running, unfinished) run refuses a second claim.
 */
class MemoryRecoveryStore implements RecoveryMonitorStore {
  readonly monitors = new Map<string, Monitor>();
  readonly runs = new Map<string, StaleRunRow>();
  readonly finishes: Array<{ runId: string; run: Omit<MonitorRun, 'monitorId'> }> = [];
  private seq = 0;

  addMonitor(m: Monitor): void {
    this.monitors.set(m.id, { ...m });
  }

  addRun(r: StaleRunRow): void {
    this.runs.set(r.id, { ...r });
  }

  async listRunningRuns(): Promise<StaleRunRow[]> {
    return [...this.runs.values()].filter((r) => r.status === 'running').map((r) => ({ ...r }));
  }

  async getMonitor(monitorId: string): Promise<Monitor | null> {
    const m = this.monitors.get(monitorId);
    return m === undefined ? null : { ...m };
  }

  claimRun(monitorId: string, now: Date): ClaimedRun | null {
    const m = this.monitors.get(monitorId);
    if (m === undefined || !m.enabled) return null;
    const active = [...this.runs.values()].some(
      (r) => r.monitorId === monitorId && r.status === 'running' && r.finishedAt === null,
    );
    if (active) return null;
    const runId = `run-${++this.seq}`;
    return { runId, monitor: { ...m }, startedAt: now.toISOString() };
  }

  finishRun(runId: string, run: Omit<MonitorRun, 'monitorId'>): void {
    this.finishes.push({ runId, run });
    const row = this.runs.get(runId);
    if (row !== undefined) this.runs.set(runId, { ...row, ...run, status: run.status });
  }

  saveCursor(): void {
    // recovery never touches cursors
  }

  loadCursor(): MonitorCursor | null {
    return null;
  }

  listDue(): Promise<Monitor[]> | Monitor[] {
    return [...this.monitors.values()];
  }

  updateMonitor(m: Monitor): void {
    this.monitors.set(m.id, { ...m });
  }
}

// MonitorStore is the base of RecoveryMonitorStore; reference it so the
// extended-surface claim in the doc comment stays honest in tests.
export type { MonitorStore };

describe('recoverStaleRuns', () => {
  it('marks a stale running run failed and makes its monitor claimable again', async () => {
    const store = new MemoryRecoveryStore();
    store.addMonitor(monitor());
    store.addRun(staleRun());

    // Locked before recovery: the atomic claim refuses a second run.
    expect(store.claimRun('m1', NOW)).toBeNull();

    const report = await recoverStaleRuns(store, { clock: new FixedClock(NOW) });

    expect(report).toEqual({ failed: 1, rescheduled: 1 });
    expect(store.finishes).toHaveLength(1);
    expect(store.finishes[0]?.runId).toBe('run-1');
    expect(store.finishes[0]?.run.status).toBe('failed');
    expect(store.finishes[0]?.run.error).toBe(INTERRUPTED_RUN_ERROR);
    expect(store.finishes[0]?.run.finishedAt).toBe(NOW.toISOString());
    expect(store.finishes[0]?.run.errorCount).toBe(1);
    expect(store.finishes[0]?.run.durationMs).toBe(3_600_000);

    const after = store.monitors.get('m1');
    expect(after?.nextRunAt).not.toBeNull();
    // Default retry delay: min(5, interval 60) = 5 minutes out.
    expect(after?.nextRunAt).toBe(ISO(NOW.getTime() + 5 * 60_000));
    expect(after?.lastRunAt).toBe(ISO(NOW.getTime() - 3_600_000));

    // Claimable again: the stale lock is gone.
    const claimed = store.claimRun('m1', NOW);
    expect(claimed).not.toBeNull();
    expect(claimed?.monitor.id).toBe('m1');
  });

  it('preserves an existing nextRunAt instead of pushing it out', async () => {
    const store = new MemoryRecoveryStore();
    const existing = ISO(NOW.getTime() + 42 * 60_000);
    store.addMonitor(monitor({ nextRunAt: existing }));
    store.addRun(staleRun());

    const report = await recoverStaleRuns(store, { clock: new FixedClock(NOW) });

    expect(report.rescheduled).toBe(1);
    expect(store.monitors.get('m1')?.nextRunAt).toBe(existing);
  });

  it('leaves a running row that already has finishedAt alone', async () => {
    const store = new MemoryRecoveryStore();
    store.addMonitor(monitor());
    store.addRun(staleRun({ finishedAt: ISO(NOW.getTime() - 60_000) }));

    const report = await recoverStaleRuns(store, { clock: new FixedClock(NOW) });

    expect(report).toEqual({ failed: 0, rescheduled: 0 });
    expect(store.finishes).toHaveLength(0);
    expect(store.runs.get('run-1')?.finishedAt).toBe(ISO(NOW.getTime() - 60_000)); // untouched
  });

  it('ignores finished runs entirely', async () => {
    const store = new MemoryRecoveryStore();
    store.addMonitor(monitor());
    store.addRun(
      staleRun({ status: 'success', finishedAt: ISO(NOW.getTime() - 3_600_000), error: null }),
    );

    const report = await recoverStaleRuns(store, { clock: new FixedClock(NOW) });

    expect(report).toEqual({ failed: 0, rescheduled: 0 });
    expect(store.finishes).toHaveLength(0);
  });

  it('fails every stale run but reschedules each monitor only once', async () => {
    const store = new MemoryRecoveryStore();
    store.addMonitor(monitor());
    store.addRun(staleRun({ id: 'run-a' }));
    store.addRun(staleRun({ id: 'run-b', startedAt: ISO(NOW.getTime() - 7_200_000) }));

    const report = await recoverStaleRuns(store, { clock: new FixedClock(NOW) });

    expect(report).toEqual({ failed: 2, rescheduled: 1 });
    expect(store.finishes.map((f) => f.runId)).toEqual(['run-a', 'run-b']);
    expect(store.monitors.get('m1')?.nextRunAt).toBe(ISO(NOW.getTime() + 5 * 60_000));
  });

  it('still fails the run when its monitor no longer exists', async () => {
    const store = new MemoryRecoveryStore();
    store.addRun(staleRun({ monitorId: 'ghost' }));

    const report = await recoverStaleRuns(store, { clock: new FixedClock(NOW) });

    expect(report).toEqual({ failed: 1, rescheduled: 0 });
    expect(store.finishes[0]?.run.error).toBe(INTERRUPTED_RUN_ERROR);
  });

  it('honours an explicit retry delay, capped by the interval', async () => {
    const store = new MemoryRecoveryStore();
    store.addMonitor(monitor({ intervalMinutes: 3 }));
    store.addRun(staleRun());

    await recoverStaleRuns(store, { clock: new FixedClock(NOW), retryDelayMinutes: 30 });

    // min(30, 3) = 3 minutes: never wait longer than the monitor's cadence.
    expect(store.monitors.get('m1')?.nextRunAt).toBe(ISO(NOW.getTime() + 3 * 60_000));
  });

  it('is a no-op when nothing is running', async () => {
    const store = new MemoryRecoveryStore();
    store.addMonitor(monitor());

    const report = await recoverStaleRuns(store, { clock: new FixedClock(NOW) });

    expect(report).toEqual({ failed: 0, rescheduled: 0 });
    expect(store.monitors.get('m1')?.nextRunAt).toBeNull();
  });
});
