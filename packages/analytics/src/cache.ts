/**
 * Tiny TTL cache for the overview payload. One entry per key, expiry checked
 * on read, explicit invalidation on demand (a write anywhere in the estate
 * calls `invalidate()` and the next read recomputes from SQL).
 */
import type { AppDb } from '@grabber/storage';
import { getOverview, type Overview } from './queries.js';

export interface TtlCacheOptions {
  ttlMs?: number;
  now?: () => number;
}

export class OverviewCache {
  private entry: { value: Overview; expiresAt: number } | null = null;
  private readonly ttlMs: number;
  private readonly now: () => number;

  constructor(opts: TtlCacheOptions = {}) {
    this.ttlMs = opts.ttlMs ?? 30_000;
    this.now = opts.now ?? (() => Date.now());
  }

  get(db: AppDb): Overview {
    const t = this.now();
    if (this.entry && this.entry.expiresAt > t) return this.entry.value;
    const value = getOverview(db);
    this.entry = { value, expiresAt: t + this.ttlMs };
    return value;
  }

  /** Drop the cached payload; the next get() recomputes. */
  invalidate(): void {
    this.entry = null;
  }

  /** True when a fresh (unexpired) payload is being served. */
  hasFresh(): boolean {
    return this.entry !== null && this.entry.expiresAt > this.now();
  }

  clear(): void {
    this.invalidate();
  }
}

/** Generic single-value TTL cache, for callers beyond the overview. */
export class TtlCache<T> {
  private store = new Map<string, { value: T; expiresAt: number }>();
  private readonly ttlMs: number;
  private readonly now: () => number;

  constructor(opts: TtlCacheOptions = {}) {
    this.ttlMs = opts.ttlMs ?? 30_000;
    this.now = opts.now ?? (() => Date.now());
  }

  get(key: string): T | undefined {
    const hit = this.store.get(key);
    if (!hit) return undefined;
    if (hit.expiresAt <= this.now()) {
      this.store.delete(key);
      return undefined;
    }
    return hit.value;
  }

  set(key: string, value: T): void {
    this.store.set(key, { value, expiresAt: this.now() + this.ttlMs });
  }

  invalidate(key?: string): void {
    if (key === undefined) this.store.clear();
    else this.store.delete(key);
  }

  prune(): number {
    const t = this.now();
    let removed = 0;
    for (const [k, v] of this.store) {
      if (v.expiresAt <= t) {
        this.store.delete(k);
        removed++;
      }
    }
    return removed;
  }

  get size(): number {
    return this.store.size;
  }
}
