import { describe, expect, it } from 'vitest';
import type { NormalizedImage } from '@grabber/domain';
import { AppError } from '@grabber/shared';
import { MonitorExecutor, classifyError, compareImages, isNewerThanCursor } from '../src/execution.js';
import type { ClaimedRun, Clock, DownloadCounts, MonitorStore, SearchResult } from '../src/ports.js';
import { computeNextRun, isDue, selectDue } from '../src/schedule.js';
import { Scheduler } from '../src/scheduler.js';
import type { Monitor, MonitorCursor, MonitorRun } from '../src/types.js';

// ---------------------------------------------------------------- fixtures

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

function image(id: number, createdAt: string, key = `src1:${id}`): NormalizedImage {
  return {
    key,
    sourceId: 'src1',
    sourceName: 'Fake',
    id,
    createdAt,
    tags: [],
    tagsByType: {},
    tokens: {},
  };
}

class FakeClock implements Clock {
  constructor(public at: Date) {}
  now(): Date {
    return new Date(this.at.getTime());
  }
  advance(minutes: number): void {
    this.at = new Date(this.at.getTime() + minutes * 60_000);
  }
}

interface StoreState {
  monitors: Map<string, Monitor>;
  cursors: Map<string, MonitorCursor>;
  active: Set<string>;
  runs: Map<string, MonitorRun>;
  finishes: Array<{ runId: string; run: Omit<MonitorRun, 'monitorId'> }>;
}

class InMemoryStore implements MonitorStore {
  readonly state: StoreState = { monitors: new Map(), cursors: new Map(), active: new Set(), runs: new Map(), finishes: [] };
  private seq = 0;

  add(m: Monitor): void {
    this.state.monitors.set(m.id, { ...m });
  }

  async listDue(now: Date): Promise<Monitor[]> {
    return [...this.state.monitors.values()].filter((m) => isDue(m, now));
  }

  claimRun(monitorId: string, now: Date): ClaimedRun | null {
    const m = this.state.monitors.get(monitorId);
    if (!m || !m.enabled || this.state.active.has(monitorId)) return null;
    this.state.active.add(monitorId);
    const runId = `run-${++this.seq}`;
    return { runId, monitor: { ...m }, startedAt: now.toISOString() };
  }

  finishRun(runId: string, run: Omit<MonitorRun, 'monitorId'>): void {
    const active = [...this.state.active];
    const monitorId = active.length === 1 ? active[0] : undefined;
    if (monitorId) this.state.active.delete(monitorId);
    this.state.runs.set(runId, { monitorId: monitorId ?? '?', ...run });
    this.state.finishes.push({ runId, run });
  }

  saveCursor(monitorId: string, cursor: MonitorCursor): void {
    this.state.cursors.set(monitorId, { ...cursor });
  }

  loadCursor(monitorId: string): MonitorCursor | null {
    const c = this.state.cursors.get(monitorId);
    return c ? { ...c } : null;
  }

  updateMonitor(m: Monitor): void {
    this.state.monitors.set(m.id, { ...m });
  }
}

function searchFrom(images: NormalizedImage[]) {
  const calls: Monitor[] = [];
  const fn = async (m: Monitor): Promise<SearchResult> => {
    calls.push(m);
    return { images, pageCount: 1 };
  };
  return { fn, calls };
}

function downloadFrom(counts: DownloadCounts = { downloaded: 1, errors: 0 }) {
  const calls: Array<{ monitor: Monitor; images: NormalizedImage[] }> = [];
  const fn = async (m: Monitor, images: NormalizedImage[]): Promise<DownloadCounts> => {
    calls.push({ monitor: m, images });
    return counts;
  };
  return { fn, calls };
}

// ---------------------------------------------------------------- schedule

describe('schedule', () => {
  it('computes the next run from the last run plus the interval', () => {
    const from = new Date('2026-01-01T12:00:00.000Z');
    expect(computeNextRun(from, 30).toISOString()).toBe('2026-01-01T12:30:00.000Z');
    expect(computeNextRun(from, 90).toISOString()).toBe('2026-01-01T13:30:00.000Z');
  });

  it('refuses a non-positive interval', () => {
    expect(() => computeNextRun(new Date(), 0)).toThrow(RangeError);
    expect(() => computeNextRun(new Date(), -5)).toThrow(RangeError);
  });

  it('applies deterministic jitter and caps it', () => {
    const from = new Date('2026-01-01T00:00:00.000Z');
    // base 60m + 0.5 * 60m * 0.5 = 75m
    const jittered = computeNextRun(from, 60, { jitterRatio: 0.5, random: () => 0.5 });
    expect(jittered.getTime() - from.getTime()).toBe(75 * 60_000);
    const capped = computeNextRun(from, 60, { jitterRatio: 1, random: () => 1, maxDelayMinutes: 70 });
    expect(capped.getTime() - from.getTime()).toBe(70 * 60_000);
  });

  it('is due immediately when never run, then by nextRunAt', () => {
    const now = new Date('2026-01-01T10:00:00.000Z');
    expect(isDue(monitor(), now)).toBe(true);
    expect(isDue(monitor({ nextRunAt: '2026-01-01T10:00:01.000Z' }), now)).toBe(false);
    expect(isDue(monitor({ nextRunAt: '2026-01-01T09:59:59.000Z' }), now)).toBe(true);
    expect(isDue(monitor({ enabled: false }), now)).toBe(false);
  });

  it('falls back to lastRunAt plus interval when no nextRunAt is stored', () => {
    const now = new Date('2026-01-01T10:00:00.000Z');
    const m = monitor({ lastRunAt: '2026-01-01T09:30:00.000Z', intervalMinutes: 60 });
    expect(isDue(m, now)).toBe(false);
    expect(isDue(m, new Date('2026-01-01T10:31:00.000Z'))).toBe(true);
  });

  it('selects due monitors oldest-due first and drops disabled ones', () => {
    const now = new Date('2026-01-01T10:00:00.000Z');
    const due = selectDue(
      [
        monitor({ id: 'fresh', nextRunAt: '2026-01-01T09:59:00.000Z' }),
        monitor({ id: 'old', nextRunAt: '2026-01-01T08:00:00.000Z' }),
        monitor({ id: 'future', nextRunAt: '2026-01-01T11:00:00.000Z' }),
        monitor({ id: 'off', enabled: false }),
      ],
      now,
    );
    expect(due.map((m) => m.id)).toEqual(['old', 'fresh']);
  });
});

// ---------------------------------------------------------------- incremental semantics

describe('incremental cursor semantics', () => {
  it('admits everything under an empty cursor', () => {
    expect(isNewerThanCursor(image(1, '2026-01-01T00:00:00.000Z'), null)).toBe(true);
    expect(isNewerThanCursor(image(1, '2026-01-01T00:00:00.000Z'), { minDate: null, minId: null })).toBe(true);
  });

  it('admits only strictly newer images, by date then id', () => {
    const cursor: MonitorCursor = { minDate: '2026-01-01T00:00:00.000Z', minId: 5 };
    expect(isNewerThanCursor(image(5, '2026-01-01T00:00:00.000Z'), cursor)).toBe(false);
    expect(isNewerThanCursor(image(6, '2026-01-01T00:00:00.000Z'), cursor)).toBe(true);
    expect(isNewerThanCursor(image(4, '2026-01-01T00:00:00.000Z'), cursor)).toBe(false);
    expect(isNewerThanCursor(image(1, '2025-12-31T23:00:00.000Z'), cursor)).toBe(false);
    expect(isNewerThanCursor(image(1, '2026-01-02T00:00:00.000Z'), cursor)).toBe(true);
  });

  it('orders oldest-first with id breaking date ties', () => {
    const sorted = [image(9, '2026-01-02T00:00:00.000Z'), image(2, '2026-01-01T00:00:00.000Z'), image(1, '2026-01-01T00:00:00.000Z')].sort(compareImages);
    expect(sorted.map((i) => i.id)).toEqual([1, 2, 9]);
  });
});

// ---------------------------------------------------------------- executor

describe('MonitorExecutor', () => {
  it('consumes only images newer than the cursor and advances it', async () => {
    const clock = new FakeClock(new Date('2026-01-10T00:00:00.000Z'));
    const store = new InMemoryStore();
    store.add(monitor());
    store.state.cursors.set('m1', { minDate: '2026-01-05T00:00:00.000Z', minId: 2 });
    const search = searchFrom([image(1, '2026-01-04T00:00:00.000Z'), image(3, '2026-01-05T00:00:00.000Z'), image(4, '2026-01-06T00:00:00.000Z')]);
    const exec = new MonitorExecutor({ store, search: search.fn, clock });

    const outcome = await exec.execute(monitor());
    expect(outcome.status).toBe('success');
    if (outcome.status !== 'success') throw new Error('unreachable');
    expect(outcome.run.newCount).toBe(2);
    expect(store.state.cursors.get('m1')).toEqual({ minDate: '2026-01-06T00:00:00.000Z', minId: 4 });
  });

  it('notifies the onRun sink exactly once per finished run', async () => {
    const clock = new FakeClock(new Date('2026-01-10T00:00:00.000Z'));
    const store = new InMemoryStore();
    store.add(monitor());
    const search = searchFrom([image(1, '2026-01-09T00:00:00.000Z')]);
    const runs: Array<{ monitorId: string; status: string; newCount: number }> = [];
    const exec = new MonitorExecutor({
      store,
      search: search.fn,
      clock,
      onRun: (run) => runs.push({ monitorId: run.monitorId, status: run.status, newCount: run.newCount }),
    });

    const outcome = await exec.execute(monitor());
    expect(outcome.status).toBe('success');
    expect(runs).toEqual([{ monitorId: 'm1', status: 'success', newCount: 1 }]);
  });

  it('a throwing onRun sink never fails a persisted run', async () => {
    const clock = new FakeClock(new Date('2026-01-10T00:00:00.000Z'));
    const store = new InMemoryStore();
    store.add(monitor());
    const search = searchFrom([image(1, '2026-01-09T00:00:00.000Z')]);
    const exec = new MonitorExecutor({
      store,
      search: search.fn,
      clock,
      onRun: () => {
        throw new Error('sink exploded');
      },
    });

    const outcome = await exec.execute(monitor());
    expect(outcome.status).toBe('success');
    expect(store.state.finishes).toHaveLength(1);
  });

  it('honors maxItemsPerRun and leaves the cursor behind the unconsumed tail', async () => {
    const clock = new FakeClock(new Date('2026-01-10T00:00:00.000Z'));
    const store = new InMemoryStore();
    store.add(monitor({ maxItemsPerRun: 2 }));
    const search = searchFrom([image(1, '2026-01-01T00:00:00.000Z'), image(2, '2026-01-02T00:00:00.000Z'), image(3, '2026-01-03T00:00:00.000Z')]);
    const exec = new MonitorExecutor({ store, search: search.fn, clock });

    const outcome = await exec.execute(monitor({ maxItemsPerRun: 2 }));
    if (outcome.status !== 'success') throw new Error('expected success');
    expect(outcome.run.newCount).toBe(2);
    expect(store.state.cursors.get('m1')).toEqual({ minDate: '2026-01-02T00:00:00.000Z', minId: 2 });
  });

  it('holds back images younger than delayNewMinutes', async () => {
    const clock = new FakeClock(new Date('2026-01-10T12:00:00.000Z'));
    const store = new InMemoryStore();
    store.add(monitor({ delayNewMinutes: 60 }));
    const search = searchFrom([
      image(1, '2026-01-10T09:00:00.000Z'), // 3h old: admitted
      image(2, '2026-01-10T11:30:00.000Z'), // 30m old: held
      image(3, '2026-01-10T11:50:00.000Z'), // 10m old: held
    ]);
    const exec = new MonitorExecutor({ store, search: search.fn, clock });

    const outcome = await exec.execute(monitor({ delayNewMinutes: 60 }));
    if (outcome.status !== 'success') throw new Error('expected success');
    expect(outcome.run.newCount).toBe(1);
    expect(store.state.cursors.get('m1')).toEqual({ minDate: '2026-01-10T09:00:00.000Z', minId: 1 });
  });

  it('keeps the cursor when the search fails and schedules a retry', async () => {
    const clock = new FakeClock(new Date('2026-01-10T00:00:00.000Z'));
    const store = new InMemoryStore();
    store.add(monitor());
    store.state.cursors.set('m1', { minDate: '2026-01-05T00:00:00.000Z', minId: 2 });
    const failing = async (): Promise<SearchResult> => {
      throw new Error('upstream exploded');
    };
    const exec = new MonitorExecutor({ store, search: failing, clock }, { retryDelayMinutes: 5 });

    const outcome = await exec.execute(monitor());
    expect(outcome.status).toBe('failed');
    if (outcome.status !== 'failed') throw new Error('unreachable');
    expect(outcome.run.error).toBe('INTERNAL: upstream exploded');
    expect(outcome.classifiedError?.retryable).toBe(true);
    expect(store.state.cursors.get('m1')).toEqual({ minDate: '2026-01-05T00:00:00.000Z', minId: 2 });
    const updated = store.state.monitors.get('m1');
    expect(updated?.nextRunAt).toBe('2026-01-10T00:05:00.000Z');
    expect(updated?.lastSuccessAt).toBeNull();
  });

  it('never overlaps two runs of the same monitor', async () => {
    const clock = new FakeClock(new Date('2026-01-10T00:00:00.000Z'));
    const store = new InMemoryStore();
    store.add(monitor());
    const gate = Promise.withResolvers<void>();
    const search = async (): Promise<SearchResult> => {
      await gate.promise;
      return { images: [image(1, '2026-01-01T00:00:00.000Z')], pageCount: 1 };
    };
    const exec = new MonitorExecutor({ store, search, clock });

    const first = exec.execute(monitor());
    const second = await exec.execute(monitor());
    expect(second).toEqual({ status: 'skipped', monitorId: 'm1', reason: 'already-running' });
    gate.resolve();
    const firstOutcome = await first;
    expect(firstOutcome.status).toBe('success');
  });

  it('skips a disabled monitor without claiming', async () => {
    const clock = new FakeClock(new Date('2026-01-10T00:00:00.000Z'));
    const store = new InMemoryStore();
    store.add(monitor({ enabled: false }));
    const search = searchFrom([]);
    const exec = new MonitorExecutor({ store, search: search.fn, clock });

    expect(await exec.execute(monitor({ enabled: false }))).toEqual({ status: 'skipped', monitorId: 'm1', reason: 'disabled' });
    expect(search.calls).toHaveLength(0);
  });

  it('auto-downloads the admitted images and records both counts', async () => {
    const clock = new FakeClock(new Date('2026-01-10T00:00:00.000Z'));
    const store = new InMemoryStore();
    store.add(monitor({ autoDownload: true }));
    const search = searchFrom([image(1, '2026-01-01T00:00:00.000Z'), image(2, '2026-01-02T00:00:00.000Z')]);
    const download = downloadFrom({ downloaded: 2, errors: 0 });
    const exec = new MonitorExecutor({ store, search: search.fn, download: download.fn, clock });

    const outcome = await exec.execute(monitor({ autoDownload: true }));
    if (outcome.status !== 'success') throw new Error('expected success');
    expect(download.calls[0]?.images.map((i) => i.id)).toEqual([1, 2]);
    expect(outcome.run.downloadedCount).toBe(2);
    expect(outcome.run.errorCount).toBe(0);
  });

  it('does not download when autoDownload is off', async () => {
    const clock = new FakeClock(new Date('2026-01-10T00:00:00.000Z'));
    const store = new InMemoryStore();
    store.add(monitor());
    const search = searchFrom([image(1, '2026-01-01T00:00:00.000Z')]);
    const download = downloadFrom();
    const exec = new MonitorExecutor({ store, search: search.fn, download: download.fn, clock });

    await exec.execute(monitor());
    expect(download.calls).toHaveLength(0);
  });

  it('classifies app errors and keeps non-retryable ones on the full interval', async () => {
    const clock = new FakeClock(new Date('2026-01-10T00:00:00.000Z'));
    const store = new InMemoryStore();
    store.add(monitor({ intervalMinutes: 60 }));
    const failing = async (): Promise<SearchResult> => {
      throw new AppError('VALIDATION', 'bad query');
    };
    const exec = new MonitorExecutor({ store, search: failing, clock });

    const outcome = await exec.execute(monitor({ intervalMinutes: 60 }));
    if (outcome.status !== 'failed') throw new Error('expected failure');
    expect(outcome.classifiedError?.code).toBe('VALIDATION');
    expect(outcome.classifiedError?.retryable).toBe(false);
    expect(store.state.monitors.get('m1')?.nextRunAt).toBe('2026-01-10T01:00:00.000Z');
  });

  it('classifies plain values and errors stably', () => {
    expect(classifyError(new Error('x'))).toEqual({ code: 'INTERNAL', message: 'x', retryable: true });
    expect(classifyError('boom')).toEqual({ code: 'INTERNAL', message: 'boom', retryable: true });
  });
});

// ---------------------------------------------------------------- scheduler

describe('Scheduler', () => {
  it('dispatches due monitors up to concurrency and records the runs', async () => {
    const clock = new FakeClock(new Date('2026-01-10T00:00:00.000Z'));
    const store = new InMemoryStore();
    store.add(monitor({ id: 'a' }));
    store.add(monitor({ id: 'b' }));
    store.add(monitor({ id: 'c', enabled: false }));
    const search = searchFrom([image(1, '2026-01-01T00:00:00.000Z')]);
    const exec = new MonitorExecutor({ store, search: search.fn, clock });
    const sched = new Scheduler({ store, executor: exec, clock }, { tickMs: 10_000, concurrency: 4 });

    const outcomes = await sched.tick();
    expect(outcomes.map((o) => o.monitorId).sort()).toEqual(['a', 'b']);
    expect(store.state.runs.size).toBe(2);
  });

  it('caps a wave at concurrency', async () => {
    const clock = new FakeClock(new Date('2026-01-10T00:00:00.000Z'));
    const store = new InMemoryStore();
    for (const id of ['a', 'b', 'c']) store.add(monitor({ id }));
    const search = searchFrom([]);
    const exec = new MonitorExecutor({ store, search: search.fn, clock });
    const sched = new Scheduler({ store, executor: exec, clock }, { tickMs: 10_000, concurrency: 2 });

    expect(await sched.tick()).toHaveLength(2);
  });

  it('refuses overlapping ticks', async () => {
    const clock = new FakeClock(new Date('2026-01-10T00:00:00.000Z'));
    const store = new InMemoryStore();
    store.add(monitor({ id: 'a' }));
    const gate = Promise.withResolvers<void>();
    const search = async (): Promise<SearchResult> => {
      await gate.promise;
      return { images: [image(1, '2026-01-01T00:00:00.000Z')], pageCount: 1 };
    };
    const exec = new MonitorExecutor({ store, search: search.fn, clock });
    const sched = new Scheduler({ store, executor: exec, clock }, { tickMs: 10_000, concurrency: 1 });

    const first = sched.tick();
    const second = await sched.tick();
    expect(second).toEqual([]);
    gate.resolve();
    await first;
    expect(store.state.runs.size).toBe(1);
  });

  it('pauses when stopped and resumes when started, waiting for in-flight runs', async () => {
    const clock = new FakeClock(new Date('2026-01-10T00:00:00.000Z'));
    const store = new InMemoryStore();
    store.add(monitor({ id: 'a' }));
    const gate = Promise.withResolvers<void>();
    const search = async (): Promise<SearchResult> => {
      await gate.promise;
      return { images: [], pageCount: 0 };
    };
    const exec = new MonitorExecutor({ store, search, clock });
    const sched = new Scheduler({ store, executor: exec, clock }, { tickMs: 5, concurrency: 1 });

    expect(sched.running).toBe(false);
    const wave = sched.tick();
    // Dispatch happens after the store's async listing settles; flush microtasks, never wall-clock.
    for (let i = 0; i < 100 && sched.pending === 0; i++) await Promise.resolve();
    expect(sched.pending).toBe(1);
    const stopping = sched.stop();
    expect(sched.running).toBe(false);
    const early = await Promise.race([stopping.then(() => 'done'), Promise.resolve('pending')]);
    expect(early).toBe('pending');
    gate.resolve();
    await stopping;
    await wave;
    expect(sched.pending).toBe(0);

    // Resume: start re-enters the loop; stop settles it again.
    sched.start();
    expect(sched.running).toBe(true);
    await sched.stop();
    expect(sched.running).toBe(false);
  });

  it('refuses an invalid tick or concurrency', () => {
    const clock = new FakeClock(new Date());
    const store = new InMemoryStore();
    const exec = new MonitorExecutor({ store, search: searchFrom([]).fn, clock });
    expect(() => new Scheduler({ store, executor: exec, clock }, { tickMs: 0 })).toThrow(RangeError);
    expect(() => new Scheduler({ store, executor: exec, clock }, { concurrency: 0 })).toThrow(RangeError);
  });
});
