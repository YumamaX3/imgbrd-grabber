/**
 * DownloadQueue: the engine's worker loop over a JobStore.
 *
 * The queue owns admission (per-source and global concurrency), leases
 * (claim + heartbeat renewal), progress (bytes done, EWMA speed), and the
 * control surface (pause/resume/cancel/retryFailed/reorder/setPriority). It
 * performs no transfer itself: a Downloader callback does the work, so the
 * queue stays testable without a network.
 */
import { setTimeout as delay } from 'node:timers/promises';
import type { JobState, JobView } from '@grabber/domain';
import type { EventSink, JobStore } from './ports.js';
import { assertTransition } from './state-machine.js';
import { backoffDelay, canRetry, type RetryPolicy } from './retry.js';

export interface DownloadOutcome {
  bytesTotal: number;
  md5: string;
  sha256: string;
  resumedFrom?: number;
}

export interface DownloadContext {
  job: JobView;
  signal: AbortSignal;
  onProgress: (bytesDone: number, bytesTotal: number | null) => void;
}

export type Downloader = (context: DownloadContext) => Promise<DownloadOutcome>;

export interface QueueOptions {
  store: JobStore;
  events: EventSink;
  download: Downloader;
  globalConcurrency?: number;
  perSourceConcurrency?: number;
  leaseMs?: number;
  heartbeatIntervalMs?: number;
  pollIntervalMs?: number;
  retry?: RetryPolicy;
  now?: () => number;
}

export interface EnqueueRequest {
  /** Job rows already persisted as pending/queued, in claim order. */
  jobIds: number[];
  priority?: number;
}

interface ActiveJob {
  job: JobView;
  controller: AbortController;
  heartbeat: ReturnType<typeof setInterval> | null;
}

const DEFAULT_RETRY: RetryPolicy = { maxAttempts: 5, baseDelayMs: 500, maxDelayMs: 60_000 };

export class DownloadQueue {
  private readonly store: JobStore;
  private readonly events: EventSink;
  private readonly download: Downloader;
  private readonly globalConcurrency: number;
  private readonly perSourceConcurrency: number;
  private readonly leaseMs: number;
  private readonly heartbeatIntervalMs: number;
  private readonly pollIntervalMs: number;
  private readonly retry: RetryPolicy;
  private readonly now: () => number;

  private readonly active = new Map<number, ActiveJob>();
  /** Aborts for jobs cancelled between claim and launch. */
  private readonly aborts = new Map<number, AbortController>();
  private readonly activeBySource = new Map<string, number>();
  private readonly speeds = new Map<number, { bps: number; at: number; bytes: number }>();
  private readonly priorities = new Map<number, number>();
  private readonly order = new Map<number, number>();
  private orderSeq = 0;
  private paused = false;
  private stopped = false;
  private loopPromise: Promise<void> | null = null;
  private wake: AbortController | null = null;

  constructor(options: QueueOptions) {
    this.store = options.store;
    this.events = options.events;
    this.download = options.download;
    this.globalConcurrency = options.globalConcurrency ?? 4;
    this.perSourceConcurrency = options.perSourceConcurrency ?? 2;
    this.leaseMs = options.leaseMs ?? 30_000;
    this.heartbeatIntervalMs = options.heartbeatIntervalMs ?? Math.max(1000, Math.floor(this.leaseMs / 3));
    this.pollIntervalMs = options.pollIntervalMs ?? 100;
    this.retry = options.retry ?? DEFAULT_RETRY;
    this.now = options.now ?? Date.now;
  }

  /** Record intent for job ids (priority, FIFO order); the store remains the source of truth. */
  enqueue(request: EnqueueRequest): void {
    for (const id of request.jobIds) {
      if (request.priority !== undefined) this.priorities.set(id, request.priority);
      if (!this.order.has(id)) this.order.set(id, ++this.orderSeq);
    }
    this.notify();
  }

  start(): Promise<void> {
    this.stopped = false;
    this.paused = false;
    if (this.loopPromise === null) this.loopPromise = this.loop().finally(() => (this.loopPromise = null));
    return this.loopPromise;
  }

  pause(): void {
    this.paused = true;
    this.events.emit('queue.paused', { active: this.active.size });
  }

  resume(): void {
    this.paused = false;
    this.events.emit('queue.resumed', { active: this.active.size });
    this.notify();
  }

  /** Abort one in-flight job (its .part policy decides what survives) or mark a queued one cancelled. */
  async cancel(id: number): Promise<void> {
    const running = this.active.get(id);
    if (running !== undefined) {
      running.controller.abort(new Error('cancelled'));
      return;
    }
    const claimed = await this.store.get(id).then((job) => job?.state === 'resolving');
    if (claimed) {
      // Claimed but not yet launched: arm the abort; launch adopts it.
      let pending = this.aborts.get(id);
      if (pending === undefined) {
        pending = new AbortController();
        this.aborts.set(id, pending);
      }
      pending.abort(new Error('cancelled'));
      return;
    }
    const job = await this.store.get(id);
    if (job === null) return;
    if (job.state === 'cancelled') return;
    assertTransition(job.state, 'cancelled');
    await this.store.transition(id, 'cancelled');
    this.events.emit('job.cancelled', { id });
  }

  async retryFailed(): Promise<number> {
    const failed = await this.store.list({ state: 'failed' });
    let count = 0;
    for (const job of failed) {
      if (!canRetry(job.attempt, { ...this.retry, maxAttempts: job.maxAttempts })) continue;
      await this.store.transition(job.id, 'retrying');
      await this.store.transition(job.id, 'queued');
      count += 1;
    }
    if (count > 0) {
      this.events.emit('queue.retry', { count });
      this.notify();
    }
    return count;
  }

  reorder(ids: number[]): void {
    for (const id of ids) this.order.set(id, -++this.orderSeq);
  }

  setPriority(id: number, priority: number): void {
    this.priorities.set(id, priority);
    this.notify();
  }

  /** Stop claiming, abort nothing: in-flight jobs drain to their natural end. */
  async stop(): Promise<void> {
    this.stopped = true;
    this.notify();
    if (this.loopPromise !== null) await this.loopPromise;
    while (this.active.size > 0) await delay(10);
  }

  get activeCount(): number {
    return this.active.size;
  }

  private notify(): void {
    const controller = this.wake;
    if (controller !== null) {
      this.wake = null;
      controller.abort();
    }
  }

  /** Sleep that a notify() cuts short. */
  private sleep(ms: number): Promise<void> {
    const controller = new AbortController();
    this.wake = controller;
    return delay(ms, undefined, { signal: controller.signal })
      .then(() => undefined, () => undefined)
      .finally(() => {
        if (this.wake === controller) this.wake = null;
      });
  }

  private canAdmit(job: JobView): boolean {
    if (this.active.size >= this.globalConcurrency) return false;
    const source = job.sourceId ?? '_';
    return (this.activeBySource.get(source) ?? 0) < this.perSourceConcurrency;
  }

  private async loop(): Promise<void> {
    while (!this.stopped) {
      if (this.paused) {
        await this.sleep(this.pollIntervalMs);
        continue;
      }
      const free = this.globalConcurrency - this.active.size;
      if (free <= 0) {
        await this.sleep(this.pollIntervalMs);
        continue;
      }
      const claimed = await this.store.claimDue(free, { leaseMs: this.leaseMs });
      let admitted = 0;
      for (const job of claimed) {
        if (this.stopped) break;
        if (!this.canAdmit(job)) {
          // No capacity for this source: hand it back so another worker can take it.
          // The domain machine has no resolving->queued edge, so the return runs through failed.
          if (job.state === 'resolving' || job.state === 'retrying') {
            await this.store.transition(job.id, 'failed').catch(() => undefined);
          }
          await this.store.transition(job.id, 'queued').catch(() => undefined);
          continue;
        }
        this.launch(job);
        admitted += 1;
      }
      if (admitted === 0) await this.sleep(this.pollIntervalMs);
    }
  }

  private launch(job: JobView): void {
    const controller = this.aborts.get(job.id) ?? new AbortController();
    this.aborts.delete(job.id);
    const entry: ActiveJob = { job, controller, heartbeat: null };
    this.active.set(job.id, entry);
    const source = job.sourceId ?? '_';
    this.activeBySource.set(source, (this.activeBySource.get(source) ?? 0) + 1);
    this.speeds.set(job.id, { bps: 0, at: this.now(), bytes: job.bytesDone });
    entry.heartbeat = setInterval(() => {
      void this.store.renewLease(job.id, this.leaseMs);
    }, this.heartbeatIntervalMs);
    if (typeof entry.heartbeat === 'object' && entry.heartbeat !== null && 'unref' in entry.heartbeat) entry.heartbeat.unref();
    this.events.emit('job.started', { id: job.id, sourceId: job.sourceId });
    void this.run(job, controller);
  }

  private progress(job: JobView, bytesDone: number, bytesTotal: number | null): void {
    const sample = this.speeds.get(job.id) ?? { bps: 0, at: this.now(), bytes: 0 };
    const at = this.now();
    const dt = at - sample.at;
    if (dt > 0) {
      const instant = ((bytesDone - sample.bytes) * 1000) / dt;
      // EWMA with alpha 0.3 smooths bursts without hiding a stall.
      sample.bps = sample.bps === 0 ? instant : 0.3 * instant + 0.7 * sample.bps;
      sample.at = at;
      sample.bytes = bytesDone;
    }
    this.speeds.set(job.id, sample);
    this.events.emit('job.progress', { id: job.id, bytesDone, bytesTotal, speedBps: Math.round(sample.bps) });
  }

  private release(id: number, sourceId: string | null): void {
    const entry = this.active.get(id);
    if (entry?.heartbeat != null) clearInterval(entry.heartbeat);
    this.active.delete(id);
    this.speeds.delete(id);
    const source = sourceId ?? '_';
    const count = (this.activeBySource.get(source) ?? 1) - 1;
    if (count <= 0) this.activeBySource.delete(source);
    else this.activeBySource.set(source, count);
    this.notify();
  }

  private async run(job: JobView, controller: AbortController): Promise<void> {
    try {
      if (job.state === 'queued') await this.store.transition(job.id, 'resolving');
      await this.store.transition(job.id, 'downloading');
      const outcome = await this.download({
        job,
        signal: controller.signal,
        onProgress: (bytesDone, bytesTotal) => this.progress(job, bytesDone, bytesTotal),
      });
      await this.store.transition(job.id, 'verifying', { bytesDone: outcome.bytesTotal, bytesTotal: outcome.bytesTotal });
      await this.store.transition(job.id, 'completed', {
        bytesDone: outcome.bytesTotal,
        bytesTotal: outcome.bytesTotal,
        finishedAt: new Date(this.now()).toISOString(),
      });
      await this.store.recordAttempt(job.id, { ok: true, at: new Date(this.now()).toISOString(), bytesDone: outcome.bytesTotal });
      this.events.emit('job.completed', { id: job.id, md5: outcome.md5, sha256: outcome.sha256 });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const retryAfterMs =
        error instanceof Error && 'retryAfterMs' in error && typeof error.retryAfterMs === 'number'
          ? error.retryAfterMs
          : undefined;
      const at = new Date(this.now()).toISOString();
      await this.store.recordAttempt(job.id, { ok: false, at, error: message, ...(retryAfterMs !== undefined ? { retryAfterMs } : {}) });
      const current = await this.store.get(job.id);
      const state: JobState = current?.state ?? 'downloading';
      if (controller.signal.aborted && current?.state !== 'failed') {
        if (state !== 'cancelled') await this.store.transition(job.id, 'cancelled').catch(() => undefined);
        this.events.emit('job.cancelled', { id: job.id });
      } else if (canRetry(job.attempt, { ...this.retry, maxAttempts: job.maxAttempts })) {
        if (state !== 'retrying') await this.store.transition(job.id, 'retrying', { error: message }).catch(() => undefined);
        const delay = backoffDelay(job.attempt, this.retry, retryAfterMs);
        this.events.emit('job.retry', { id: job.id, attempt: job.attempt, delayMs: delay, error: message });
        setTimeout(() => {
          void this.store
            .get(job.id)
            .then((fresh) => (fresh?.state === 'retrying' ? this.store.transition(job.id, 'queued') : undefined))
            .then(() => this.notify())
            .catch(() => undefined);
        }, delay);
      } else {
        if (state !== 'failed') await this.store.transition(job.id, 'failed', { error: message }).catch(() => undefined);
        this.events.emit('job.failed', { id: job.id, error: message });
      }
    } finally {
      this.release(job.id, job.sourceId);
    }
  }
}
