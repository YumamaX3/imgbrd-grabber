/**
 * Per-domain + global request limiter: concurrency caps and a minimum
 * interval between request starts, with a bounded waiter queue.
 *
 * The engine acquires a lease before each request:
 *   const release = await limiter.acquire({ domain, sourceId });
 *   try { ... } finally { release(); }
 */
import { AppError } from '@grabber/shared';

export interface LimiterOptions {
  /** Max concurrent requests per domain. Default 4. */
  perDomainConcurrency?: number;
  /** Max concurrent requests overall. Default 16. */
  globalConcurrency?: number;
  /** Max concurrent requests per sourceId. Default Infinity. */
  perSourceConcurrency?: number;
  /** Minimum ms between consecutive starts on the same domain. Default 0. */
  minIntervalMs?: number;
  /** Minimum ms between consecutive starts for the same sourceId. Default 0. */
  perSourceMinIntervalMs?: number;
  /** Max queued waiters overall; acquiring beyond this throws. Default 200. */
  maxWaiters?: number;
}

interface Waiter {
  domain: string;
  sourceId?: string;
  resolve: (release: () => void) => void;
  reject: (err: Error) => void;
  settled: boolean;
}

function normalizeDomain(domain: string): string {
  const d = domain.trim().toLowerCase();
  try {
    return new URL(d.includes('://') ? d : `http://${d}`).hostname || d;
  } catch {
    return d;
  }
}

export class RateLimiter {
  private readonly perDomainConcurrency: number;
  private readonly globalConcurrency: number;
  private readonly perSourceConcurrency: number;
  private readonly minIntervalMs: number;
  private readonly perSourceMinIntervalMs: number;
  private readonly maxWaiters: number;

  private readonly domainActive = new Map<string, number>();
  private readonly sourceActive = new Map<string, number>();
  private globalActive = 0;
  private readonly domainLastStart = new Map<string, number>();
  private readonly sourceLastStart = new Map<string, number>();
  private readonly waiters: Waiter[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(opts: LimiterOptions = {}) {
    this.perDomainConcurrency = opts.perDomainConcurrency ?? 4;
    this.globalConcurrency = opts.globalConcurrency ?? 16;
    this.perSourceConcurrency = opts.perSourceConcurrency ?? Number.POSITIVE_INFINITY;
    this.minIntervalMs = opts.minIntervalMs ?? 0;
    this.perSourceMinIntervalMs = opts.perSourceMinIntervalMs ?? 0;
    this.maxWaiters = opts.maxWaiters ?? 200;
  }

  /** Current snapshot (diagnostics/tests). */
  stats(): { globalActive: number; waiters: number; domains: string[] } {
    return { globalActive: this.globalActive, waiters: this.waiters.length, domains: [...this.domainActive.keys()] };
  }

  /**
   * Acquire a slot. Resolves with an idempotent release function.
   * Rejects with AppError('RATE_LIMITED') when the waiter queue is full.
   */
  async acquire(req: { domain: string; sourceId?: string }): Promise<() => void> {
    const domain = normalizeDomain(req.domain);
    const sourceId = req.sourceId;
    if (this.canStart(domain, sourceId, Date.now())) {
      this.start(domain, sourceId);
      return this.makeRelease(domain, sourceId);
    }
    if (this.waiters.length >= this.maxWaiters) {
      throw new AppError('RATE_LIMITED', `Rate limiter queue full (${this.maxWaiters} waiters)`);
    }
    return new Promise<() => void>((resolve, reject) => {
      this.waiters.push({ domain, sourceId, resolve, reject, settled: false });
      this.schedule();
    });
  }

  /** Run `fn` under the limiter; always releases. */
  async run<T>(req: { domain: string; sourceId?: string }, fn: () => Promise<T>): Promise<T> {
    const release = await this.acquire(req);
    try {
      return await fn();
    } finally {
      release();
    }
  }

  /** Reject every waiter (shutdown). */
  close(): void {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    const err = new AppError('RATE_LIMITED', 'Rate limiter closed');
    for (const w of this.waiters.splice(0)) {
      if (!w.settled) { w.settled = true; w.reject(err); }
    }
  }

  private canStart(domain: string, sourceId: string | undefined, now: number): boolean {
    if (this.globalActive >= this.globalConcurrency) return false;
    if ((this.domainActive.get(domain) ?? 0) >= this.perDomainConcurrency) return false;
    if (this.minIntervalMs > 0) {
      const last = this.domainLastStart.get(domain);
      if (last !== undefined && now - last < this.minIntervalMs) return false;
    }
    if (sourceId !== undefined) {
      if ((this.sourceActive.get(sourceId) ?? 0) >= this.perSourceConcurrency) return false;
      if (this.perSourceMinIntervalMs > 0) {
        const last = this.sourceLastStart.get(sourceId);
        if (last !== undefined && now - last < this.perSourceMinIntervalMs) return false;
      }
    }
    return true;
  }

  private start(domain: string, sourceId: string | undefined): void {
    const now = Date.now();
    this.globalActive++;
    this.domainActive.set(domain, (this.domainActive.get(domain) ?? 0) + 1);
    this.domainLastStart.set(domain, now);
    if (sourceId !== undefined) {
      this.sourceActive.set(sourceId, (this.sourceActive.get(sourceId) ?? 0) + 1);
      this.sourceLastStart.set(sourceId, now);
    }
  }

  private makeRelease(domain: string, sourceId: string | undefined): () => void {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.globalActive--;
      const d = (this.domainActive.get(domain) ?? 1) - 1;
      if (d <= 0) this.domainActive.delete(domain); else this.domainActive.set(domain, d);
      if (sourceId !== undefined) {
        const s = (this.sourceActive.get(sourceId) ?? 1) - 1;
        if (s <= 0) this.sourceActive.delete(sourceId); else this.sourceActive.set(sourceId, s);
      }
      this.pump();
    };
  }

  private pump(): void {
    const now = Date.now();
    for (let i = 0; i < this.waiters.length; ) {
      const w = this.waiters[i];
      if (!w || w.settled) { this.waiters.splice(i, 1); continue; }
      if (this.canStart(w.domain, w.sourceId, now)) {
        this.waiters.splice(i, 1);
        w.settled = true;
        this.start(w.domain, w.sourceId);
        w.resolve(this.makeRelease(w.domain, w.sourceId));
      } else {
        i++;
      }
    }
    this.schedule();
  }

  private schedule(): void {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    if (this.waiters.length === 0) return;
    const now = Date.now();
    let delay = Number.POSITIVE_INFINITY;
    for (const w of this.waiters) {
      if (this.minIntervalMs > 0) {
        const last = this.domainLastStart.get(w.domain);
        if (last !== undefined) delay = Math.min(delay, Math.max(0, last + this.minIntervalMs - now));
      }
      if (w.sourceId !== undefined && this.perSourceMinIntervalMs > 0) {
        const last = this.sourceLastStart.get(w.sourceId);
        if (last !== undefined) delay = Math.min(delay, Math.max(0, last + this.perSourceMinIntervalMs - now));
      }
    }
    if (!Number.isFinite(delay)) delay = 1;
    this.timer = setTimeout(() => { this.timer = null; this.pump(); }, Math.max(0, delay));
    this.timer.unref();
  }
}
