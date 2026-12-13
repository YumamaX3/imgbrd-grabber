import type { NormalizedImage } from '@grabber/domain';
import { isAppError, type ErrorCode, type Logger } from '@grabber/shared';
import type { Clock, DownloadFn, MonitorStore, SearchFn } from './ports.js';
import { computeNextRun } from './schedule.js';
import type { Monitor, MonitorCursor, MonitorRun, MonitorRunStatus } from './types.js';

export interface ExecutorDeps {
  store: MonitorStore;
  search: SearchFn;
  clock: Clock;
  download?: DownloadFn;
  logger?: Logger;
  /** Optional run-completion sink (e.g. the API event bus); called once per finished run, never for skipped claims. */
  onRun?: (run: MonitorRun) => void;
}

export interface ExecutorOptions {
  /** Delay before retrying a failed run whose error is retryable. Default 5 minutes. */
  retryDelayMinutes?: number;
  /** Extra jitter on the next run. Default 0. */
  jitterRatio?: number;
  random?: () => number;
}

export interface ClassifiedError {
  code: ErrorCode;
  message: string;
  retryable: boolean;
}

export type RunOutcome =
  | { status: 'skipped'; monitorId: string; reason: 'already-running' | 'disabled' }
  | { status: 'success' | 'failed'; monitorId: string; runId: string; run: MonitorRun; classifiedError?: ClassifiedError };

const RETRYABLE_CODES: readonly ErrorCode[] = ['RATE_LIMITED', 'NETWORK', 'TIMEOUT', 'UPSTREAM', 'INTERNAL'];

/** Map any thrown value to a stable code plus whether a later run may succeed. */
export function classifyError(e: unknown): ClassifiedError {
  if (isAppError(e)) return { code: e.code, message: e.message, retryable: RETRYABLE_CODES.includes(e.code) };
  if (e instanceof Error) return { code: 'INTERNAL', message: e.message, retryable: true };
  return { code: 'INTERNAL', message: String(e), retryable: true };
}

const EMPTY_CURSOR: MonitorCursor = { minDate: null, minId: null };

function compareIds(a: number | string | null | undefined, b: number | string | null | undefined): number {
  if (a === null || a === undefined) return b === null || b === undefined ? 0 : -1;
  if (b === null || b === undefined) return 1;
  const na = typeof a === 'number' ? a : Number(a);
  const nb = typeof b === 'number' ? b : Number(b);
  if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
  const sa = String(a);
  const sb = String(b);
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}

/** Ascending order: oldest first, id breaking date ties. */
export function compareImages(a: NormalizedImage, b: NormalizedImage): number {
  const da = a.createdAt ?? '';
  const db = b.createdAt ?? '';
  if (da !== db) return da < db ? -1 : 1;
  return compareIds(a.id, b.id);
}

/** Strictly newer than the cursor, in (date, id) order. An empty cursor admits everything. */
export function isNewerThanCursor(image: NormalizedImage, cursor: MonitorCursor | null): boolean {
  if (!cursor || (cursor.minDate === null && cursor.minId === null)) return true;
  const date = image.createdAt ?? '';
  const minDate = cursor.minDate ?? '';
  if (date !== minDate) return date > minDate;
  return compareIds(image.id, cursor.minId) > 0;
}

function isDelayed(image: NormalizedImage, now: Date, delayMinutes: number): boolean {
  if (delayMinutes <= 0 || !image.createdAt) return false;
  const created = Date.parse(image.createdAt);
  if (Number.isNaN(created)) return false;
  return created > now.getTime() - delayMinutes * 60_000;
}

/**
 * Claims and executes one monitor run:
 * claim (atomic) -> search -> admit only-new images (cursor, delay, cap) -> optional download
 * -> persist cursor on success only -> record the run.
 */
export class MonitorExecutor {
  private readonly store: MonitorStore;
  private readonly searchFn: SearchFn;
  private readonly clock: Clock;
  private readonly downloadFn: DownloadFn | undefined;
  private readonly logger: Logger | undefined;
  private readonly onRun: ((run: MonitorRun) => void) | undefined;
  private readonly retryDelayMinutes: number;
  private readonly jitterRatio: number;
  private readonly random: (() => number) | undefined;
  /** In-process guard on top of the store's atomic claim. */
  private readonly active = new Set<string>();

  constructor(deps: ExecutorDeps, options: ExecutorOptions = {}) {
    this.store = deps.store;
    this.searchFn = deps.search;
    this.clock = deps.clock;
    this.downloadFn = deps.download;
    this.logger = deps.logger;
    this.onRun = deps.onRun;
    this.retryDelayMinutes = options.retryDelayMinutes ?? 5;
    this.jitterRatio = options.jitterRatio ?? 0;
    this.random = options.random;
  }

  async execute(monitor: Monitor): Promise<RunOutcome> {
    if (!monitor.enabled) return { status: 'skipped', monitorId: monitor.id, reason: 'disabled' };
    if (this.active.has(monitor.id)) return { status: 'skipped', monitorId: monitor.id, reason: 'already-running' };

    const now = this.clock.now();
    const claimed = await this.store.claimRun(monitor.id, now);
    if (!claimed) return { status: 'skipped', monitorId: monitor.id, reason: 'already-running' };

    this.active.add(monitor.id);
    const startedMs = Date.parse(claimed.startedAt);
    const startedAt = Number.isNaN(startedMs) ? now.toISOString() : claimed.startedAt;
    const current = claimed.monitor;

    try {
      const cursor = (await this.store.loadCursor(current.id)) ?? EMPTY_CURSOR;
      const { images } = await this.searchFn(current);
      const admitted = this.admit(images, cursor, now, current);

      let downloaded = 0;
      let downloadErrors = 0;
      if (current.autoDownload && admitted.length > 0 && this.downloadFn) {
        const counts = await this.downloadFn(current, admitted);
        downloaded = counts.downloaded;
        downloadErrors = counts.errors;
      }

      if (admitted.length > 0) {
        const last = admitted[admitted.length - 1] as NormalizedImage;
        await this.store.saveCursor(current.id, { minDate: last.createdAt ?? cursor.minDate, minId: last.id ?? cursor.minId });
      }

      const finishedAt = this.clock.now().toISOString();
      const run: MonitorRun = {
        monitorId: current.id,
        startedAt,
        finishedAt,
        status: 'success',
        newCount: admitted.length,
        downloadedCount: downloaded,
        errorCount: downloadErrors,
        durationMs: Math.max(0, Date.parse(finishedAt) - Date.parse(startedAt)),
        error: null,
      };
      await this.store.finishRun(claimed.runId, stripMonitorId(run));
      this.notifyRun(run);
      await this.store.updateMonitor({
        ...current,
        lastRunAt: startedAt,
        lastSuccessAt: finishedAt,
        nextRunAt: computeNextRun(new Date(finishedAt), current.intervalMinutes, this.jitterOptions()).toISOString(),
      });
      return { status: 'success', monitorId: current.id, runId: claimed.runId, run };
    } catch (e) {
      const classified = classifyError(e);
      this.logger?.warn({ monitorId: current.id, code: classified.code, err: classified.message }, 'monitor run failed');
      const finishedAt = this.clock.now().toISOString();
      const run: MonitorRun = {
        monitorId: current.id,
        startedAt,
        finishedAt,
        status: 'failed',
        newCount: 0,
        downloadedCount: 0,
        errorCount: 1,
        durationMs: Math.max(0, Date.parse(finishedAt) - Date.parse(startedAt)),
        error: `${classified.code}: ${classified.message}`,
      };
      await this.store.finishRun(claimed.runId, stripMonitorId(run));
      this.notifyRun(run);
      const retryMinutes = classified.retryable ? Math.min(this.retryDelayMinutes, current.intervalMinutes) : current.intervalMinutes;
      await this.store.updateMonitor({
        ...current,
        lastRunAt: startedAt,
        nextRunAt: new Date(Date.parse(finishedAt) + retryMinutes * 60_000).toISOString(),
      });
      return { status: 'failed', monitorId: current.id, runId: claimed.runId, run, classifiedError: classified };
    } finally {
      this.active.delete(monitor.id);
    }
  }

  /**
   * Walk the new images oldest-first and stop at the first one that must wait
   * (still inside the delay window) or that exceeds the cap. Stopping keeps the
   * cursor behind everything unconsumed, so nothing is silently skipped.
   */
  private admit(images: NormalizedImage[], cursor: MonitorCursor, now: Date, monitor: Monitor): NormalizedImage[] {
    const fresh = images.filter((img) => isNewerThanCursor(img, cursor)).sort(compareImages);
    const admitted: NormalizedImage[] = [];
    for (const img of fresh) {
      if (isDelayed(img, now, monitor.delayNewMinutes)) break;
      if (monitor.maxItemsPerRun !== null && admitted.length >= monitor.maxItemsPerRun) break;
      admitted.push(img);
    }
    return admitted;
  }

  /** Fire the optional run sink; a throwing sink must never fail a persisted run. */
  private notifyRun(run: MonitorRun): void {
    if (!this.onRun) return;
    try {
      this.onRun(run);
    } catch {
      // sink errors are the sink's problem, never the run's
    }
  }

  private jitterOptions(): { jitterRatio: number; random?: () => number } {
    return this.random === undefined ? { jitterRatio: this.jitterRatio } : { jitterRatio: this.jitterRatio, random: this.random };
  }
}

function stripMonitorId(run: MonitorRun): Omit<MonitorRun, 'monitorId'> {
  const { monitorId: _ignored, ...rest } = run;
  return rest;
}

export type { MonitorRunStatus };
