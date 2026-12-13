import type { NormalizedImage } from '@grabber/domain';
import type { Monitor, MonitorCursor, MonitorRun } from './types.js';

/** A run that has been claimed: its id plus the monitor snapshot it was claimed with. */
export interface ClaimedRun {
  runId: string;
  monitor: Monitor;
  startedAt: string;
}

/** Durable side of the scheduler. Every method may be async; the executor never assumes otherwise. */
export interface MonitorStore {
  /** Enabled monitors whose next run is at or before `now`, oldest-due first. */
  listDue(now: Date): Promise<Monitor[]> | Monitor[];
  /**
   * Atomically mark a run started for `monitorId`.
   * Returns null (never throws for this reason) when the monitor is disabled or a run is already active.
   */
  claimRun(monitorId: string, now: Date): Promise<ClaimedRun | null> | ClaimedRun | null;
  finishRun(runId: string, run: Omit<MonitorRun, 'monitorId'>): Promise<void> | void;
  saveCursor(monitorId: string, cursor: MonitorCursor): Promise<void> | void;
  loadCursor(monitorId: string): Promise<MonitorCursor | null> | MonitorCursor | null;
  /** Persist the monitor (next run, last run/success stamps, enabled toggle). */
  updateMonitor(monitor: Monitor): Promise<void> | void;
}

export interface SearchResult {
  images: NormalizedImage[];
  pageCount: number;
}

/** Runs one search for a monitor. Implemented by the search engine, faked in tests. */
export type SearchFn = (monitor: Monitor) => Promise<SearchResult>;

export interface DownloadCounts {
  downloaded: number;
  errors: number;
}

/** Downloads the admitted images. Optional: only called when the monitor auto-downloads. */
export type DownloadFn = (monitor: Monitor, images: NormalizedImage[]) => Promise<DownloadCounts>;

export interface Clock {
  now(): Date;
}
