/**
 * Ports the download engine speaks through. The engine owns no I/O of its own:
 * persistence is a JobStore, the disk is a FileSystemPort, and every observable
 * step is an EventSink. Adapters live in the app that composes them.
 */
import type { JobState, JobView } from '@grabber/domain';

export interface JobFilter {
  state?: JobState | JobState[];
  sourceId?: string;
  limit?: number;
}

export interface ClaimOptions {
  /** Lease length granted on claim and on every renewal. */
  leaseMs?: number;
  /** Only claim jobs whose priority is at least this value. */
  minPriority?: number;
}

export interface JobStore {
  /** Atomically claim up to `limit` due jobs (lease granted, attempt counted). */
  claimDue(limit: number, options?: ClaimOptions): Promise<JobView[]>;
  /** Extend the lease of a claimed job; false when the lease was already lost. */
  renewLease(id: number, ms: number): Promise<boolean>;
  /** Move a job to `to` (must be legal per JOB_TRANSITIONS) and merge `patch`. */
  transition(id: number, to: JobState, patch?: Partial<JobView>): Promise<JobView>;
  /** Record one attempt's outcome for backoff bookkeeping. */
  recordAttempt(id: number, outcome: AttemptOutcome): Promise<void>;
  get(id: number): Promise<JobView | null>;
  list(filter?: JobFilter): Promise<JobView[]>;
}

export interface AttemptOutcome {
  ok: boolean;
  at: string;
  error?: string;
  /** Server hint (Retry-After) in milliseconds, when the failure carried one. */
  retryAfterMs?: number;
  bytesDone?: number;
}

export interface FileHandle {
  write(chunk: Uint8Array): Promise<void>;
  sync(): Promise<void>;
  close(): Promise<void>;
}

export interface FileReader {
  chunks(): AsyncIterable<Uint8Array>;
  close(): Promise<void>;
}

export interface FileSystemPort {
  /** Open (creating or appending) a file for writing; `append` keeps existing bytes. */
  openWrite(path: string, options?: { append?: boolean }): Promise<FileHandle>;
  /** Open a file for streaming reads (a resumed .part is hashed through this). */
  openRead(path: string): Promise<FileReader>;
  stat(path: string): Promise<{ size: number; isFile: boolean } | null>;
  rename(from: string, to: string): Promise<void>;
  delete(path: string): Promise<void>;
  /** Bytes available to unprivileged writers on the volume holding `dir`. */
  freeSpace(dir: string): Promise<number>;
}

export interface EventSink {
  emit(name: string, data: unknown): void;
}
