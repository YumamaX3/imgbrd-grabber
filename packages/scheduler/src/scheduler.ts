import type { Logger } from '@grabber/shared';
import type { MonitorExecutor, RunOutcome } from './execution.js';
import type { Clock, MonitorStore } from './ports.js';
import { selectDue } from './schedule.js';
import type { Monitor } from './types.js';

export interface SchedulerDeps {
  store: MonitorStore;
  executor: MonitorExecutor;
  clock: Clock;
  logger?: Logger;
}

export interface SchedulerOptions {
  /** Poll period. Default 15 000 ms. */
  tickMs?: number;
  /** Runs dispatched at once. Default 4. */
  concurrency?: number;
}

/**
 * Poll loop: every tick it selects due monitors and dispatches up to `concurrency`
 * of them. Ticks never overlap (a tick is skipped while the previous wave is in
 * flight) and a monitor is never dispatched twice concurrently (the executor's
 * claim refuses the second). `stop()` halts polling and waits for in-flight runs.
 */
export class Scheduler {
  private readonly store: MonitorStore;
  private readonly executor: MonitorExecutor;
  private readonly clock: Clock;
  private readonly logger: Logger | undefined;
  private readonly tickMs: number;
  private readonly concurrency: number;
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;
  private stopped = true;
  private inFlight = new Set<Promise<RunOutcome>>();

  constructor(deps: SchedulerDeps, options: SchedulerOptions = {}) {
    this.store = deps.store;
    this.executor = deps.executor;
    this.clock = deps.clock;
    this.logger = deps.logger;
    this.tickMs = options.tickMs ?? 15_000;
    this.concurrency = options.concurrency ?? 4;
    if (this.tickMs <= 0) throw new RangeError(`tickMs must be positive, got ${this.tickMs}`);
    if (!Number.isInteger(this.concurrency) || this.concurrency < 1) {
      throw new RangeError(`concurrency must be a positive integer, got ${this.concurrency}`);
    }
  }

  get running(): boolean {
    return !this.stopped;
  }

  /** Number of runs this scheduler has dispatched and not yet settled. */
  get pending(): number {
    return this.inFlight.size;
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    void this.tick();
  }

  /** Stop polling and resolve once every in-flight run has settled. */
  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    while (this.inFlight.size > 0) await Promise.allSettled([...this.inFlight]);
  }

  /**
   * One poll wave. Re-entrant calls return immediately with an empty list instead
   * of running a second overlapping tick.
   */
  async tick(): Promise<RunOutcome[]> {
    if (this.ticking) return [];
    this.ticking = true;
    const outcomes: RunOutcome[] = [];
    try {
      const now = this.clock.now();
      const due = selectDue(await this.store.listDue(now), now);
      const settled = await Promise.allSettled(due.slice(0, this.concurrency).map((m) => this.dispatch(m)));
      for (const r of settled) {
        if (r.status === 'fulfilled') outcomes.push(r.value);
        else this.logger?.error({ err: r.reason instanceof Error ? r.reason.message : String(r.reason) }, 'monitor run threw');
      }
    } catch (e) {
      this.logger?.error({ err: e instanceof Error ? e.message : String(e) }, 'scheduler tick failed');
    } finally {
      this.ticking = false;
      this.scheduleNext();
    }
    return outcomes;
  }

  private dispatch(monitor: Monitor): Promise<RunOutcome> {
    // Track the settled-safe view: a failure still resolves for stop(), and the
    // bookkeeping chain never surfaces as an unhandled rejection.
    const run = this.executor.execute(monitor);
    const tracked = run.finally(() => this.inFlight.delete(tracked));
    this.inFlight.add(tracked);
    return tracked;
  }

  private scheduleNext(): void {
    if (this.stopped || this.timer !== null) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.tick();
    }, this.tickMs);
    // Never keep the process alive just for the poll timer.
    this.timer.unref();
  }
}
