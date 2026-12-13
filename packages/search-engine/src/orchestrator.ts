/**
 * Multi-source search orchestration: fan a query out to many sources through
 * an injected executor, tolerate per-source failure, merge and optionally
 * post-filter, and serve repeats from a bounded LRU/TTL cache.
 *
 * The executor is the only source-specific seam; HTTP lives in the source
 * engine, never here. Cancellation follows the AbortSignal the caller passes:
 * in-flight executors receive the same signal, pending sources never start,
 * and the run resolves partial instead of throwing.
 */
import type { NormalizedImage } from '@grabber/domain';
import { AppError } from '@grabber/shared';
import type { Blacklist, FilterEngineOptions, FilterSet } from './filter.js';
import { applyFilters } from './filter.js';
import type { MergeOptions, MergedImage, SourcePage } from './merge.js';
import { mergeResults } from './merge.js';

export interface SourceDescriptor {
  id: string;
  name?: string;
}

export interface SourceSearchRequest {
  sourceId: string;
  query: string;
  page: number;
  limit: number;
  signal: AbortSignal;
}

export interface SourceSearchOutcome {
  images: NormalizedImage[];
  pageCount: number;
}

export type SearchExecutor = (request: SourceSearchRequest) => Promise<SourceSearchOutcome>;

export interface SourceErrorRecord {
  sourceId: string;
  message: string;
  code?: string;
}

export type SearchProgressEvent =
  | { type: 'source-start'; sourceId: string; started: number; total: number }
  | { type: 'source-done'; sourceId: string; started: number; total: number; images: number; pageCount: number }
  | { type: 'source-error'; sourceId: string; started: number; total: number; error: string }
  | { type: 'cache-hit' };

export interface RunSearchInput {
  sources: readonly SourceDescriptor[];
  query: string;
  page?: number;
  limit?: number;
  perSourceLimit?: number;
  signal?: AbortSignal;
  executor: SearchExecutor;
  concurrency?: number;
  sort?: MergeOptions['sort'];
  randomSeed?: number;
  random?: MergeOptions['random'];
  onProgress?: (event: SearchProgressEvent) => void;
  filter?: FilterEngineOptions;
  cache?: SearchCache;
  /** Override the clock (tests pin TTL expiry). */
  now?: () => number;
  /** When set, merged results are re-read from cache only within this TTL. */
  cacheTtlMs?: number;
}

export interface RunSearchResult {
  images: MergedImage[];
  errors: SourceErrorRecord[];
  /** Max page count over successful sources (0 when none answered). */
  pageCount: number;
  /** Sources that produced a result page (successful or not). */
  attempted: string[];
  /** Sources whose page arrived before cancellation/failure cut the run short. */
  completed: string[];
  fromCache: boolean;
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && (error.name === 'AbortError' || error.message === 'Aborted' || error.message.includes('abort'));
}

function errorMessage(error: unknown): string {
  if (error instanceof AppError) return error.message;
  if (error instanceof Error) return error.message;
  return String(error);
}

function errorCode(error: unknown): string | undefined {
  return error instanceof AppError ? error.code : undefined;
}

/** Bounded LRU cache with per-entry TTL, keyed by an opaque string. */
export class SearchCache {
  private readonly entries = new Map<string, { value: RunSearchResult; expiresAt: number }>();
  private readonly maxEntries: number;
  private readonly ttlMs: number;
  private readonly now: () => number;

  constructor(options: { maxEntries?: number; ttlMs?: number; now?: () => number } = {}) {
    this.maxEntries = options.maxEntries ?? 64;
    this.ttlMs = options.ttlMs ?? 60_000;
    this.now = options.now ?? (() => Date.now());
  }

  get(key: string): RunSearchResult | undefined {
    const entry = this.entries.get(key);
    if (entry === undefined) return undefined;
    if (this.now() >= entry.expiresAt) {
      this.entries.delete(key);
      return undefined;
    }
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  set(key: string, value: RunSearchResult): void {
    if (this.maxEntries <= 0) return;
    this.entries.delete(key);
    this.entries.set(key, { value, expiresAt: this.now() + this.ttlMs });
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  get size(): number {
    return this.entries.size;
  }

  clear(): void {
    this.entries.clear();
  }
}

function cacheKey(sources: readonly SourceDescriptor[], query: string, page: number, limit: number): string {
  return JSON.stringify([sources.map((s) => s.id), query, page, limit]);
}

/**
 * Runs one page of a multi-source search.
 *
 * - Bounded concurrency (default 4): sources start in list order as slots free.
 * - A failing source never sinks the run: its error lands in `errors` and the
 *   remaining sources' results still merge.
 * - An aborted signal stops new starts and resolves with whatever completed;
 *   in-flight executors that honor the signal settle quickly either way.
 * - Results are cached by (sourceIds, query, page, limit) when a cache is
 *   supplied. Error-only runs are never cached (a transient outage must not
 *   poison the cache).
 * - `perSourceLimit`, when set, truncates each source's page before merging;
 *   the merged list is always capped at `limit` when a limit is set.
 */
export async function runSearch(input: RunSearchInput): Promise<RunSearchResult> {
  const page = input.page ?? 1;
  const limit = input.limit ?? 0;
  const concurrency = Math.max(1, input.concurrency ?? 4);
  const signal = input.signal;
  const key = cacheKey(input.sources, input.query, page, limit);

  if (input.cache !== undefined) {
    const hit = input.cache.get(key);
    if (hit !== undefined) {
      input.onProgress?.({ type: 'cache-hit' });
      return { ...hit, fromCache: true };
    }
  }

  const total = input.sources.length;
  const pages: SourcePage[] = [];
  const errors: SourceErrorRecord[] = [];
  const attempted: string[] = [];
  const completed: string[] = [];
  let cursor = 0;
  let started = 0;

  const worker = async (): Promise<void> => {
    for (;;) {
      if (signal?.aborted === true) return;
      const index = cursor++;
      if (index >= total) return;
      const source = input.sources[index] as SourceDescriptor;
      attempted.push(source.id);
      started++;
      input.onProgress?.({ type: 'source-start', sourceId: source.id, started, total });
      try {
        const outcome = await input.executor({
          sourceId: source.id,
          query: input.query,
          page,
          limit: input.perSourceLimit ?? limit,
          signal: signal ?? new AbortController().signal,
        });
        const images = input.perSourceLimit !== undefined ? outcome.images.slice(0, input.perSourceLimit) : outcome.images;
        pages.push({ sourceId: source.id, images, pageCount: outcome.pageCount, sourceOrder: index });
        completed.push(source.id);
        input.onProgress?.({ type: 'source-done', sourceId: source.id, started, total, images: images.length, pageCount: outcome.pageCount });
      } catch (error) {
        if (isAbortError(error) || (signal as AbortSignal | undefined)?.aborted === true) return;
        const record: SourceErrorRecord = { sourceId: source.id, message: errorMessage(error) };
        const code = errorCode(error);
        if (code !== undefined) record.code = code;
        errors.push(record);
        input.onProgress?.({ type: 'source-error', sourceId: source.id, started, total, error: record.message });
      }
    }
  };

  const workers = Array.from({ length: Math.min(concurrency, total) }, () => worker());
  await Promise.all(workers);

  const merged = mergeResults(pages, {
    sort: input.sort ?? 'source',
    ...(input.randomSeed !== undefined ? { randomSeed: input.randomSeed } : {}),
    ...(input.random !== undefined ? { random: input.random } : {}),
  });

  let images = merged.images;
  if (input.filter !== undefined) {
    const filtered = await applyFilters(images, input.filter);
    const kept = new Set(filtered.kept.map((image) => image.key));
    images = images.filter((image) => kept.has(image.key));
  }
  if (limit > 0 && images.length > limit) images = images.slice(0, limit);

  const result: RunSearchResult = {
    images,
    errors,
    pageCount: merged.pageCount,
    attempted,
    completed,
    fromCache: false,
  };
  if (input.cache !== undefined && result.completed.length > 0) {
    input.cache.set(key, result);
  }
  return result;
}

export type { Blacklist, FilterSet };
