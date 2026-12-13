/**
 * Boot-time recovery for interrupted downloads.
 *
 * Intended to run once at startup, before the queue starts claiming work:
 * any job still sitting in a working state (resolving / downloading /
 * verifying / processing) belongs to a previous process. When its lease is
 * expired (or was never recorded), the job is reset to `queued` with the
 * lease cleared so a fresh claim can pick it up. A job whose lease is still
 * fresh is left alone — on a single-process deployment that means another
 * worker may legitimately hold it, and on a crashed one the heartbeat simply
 * has not lapsed yet.
 *
 * Attempt bookkeeping mirrors the queue: the attempt was already counted at
 * claim time, so recovery records its outcome (`recordAttempt` with
 * `ok: false`) and fails the job instead of requeueing it once the attempt
 * budget is exhausted.
 *
 * The domain state machine has no direct edge from a working state back to
 * `queued`, so the reset runs through `failed` — the same hand-back path
 * `DownloadQueue` uses when it cannot admit a claimed job.
 *
 * A `processing` job crashed after its verified rename: when the target file
 * exists with exactly `bytesTotal` bytes, the download actually finished and
 * the job is reconciled straight to `completed`. Anything else is requeued.
 *
 * Stale `.part` temp files (modified longer ago than the lease timeout) in
 * the directories holding requeued jobs' parts are deleted; fresher parts
 * survive so a resumed transfer can keep hashing/appending them.
 */
import type { JobState, JobView } from '@grabber/domain';
import type { AttemptOutcome, FileSystemPort, JobFilter } from './ports.js';

/** Error recorded on jobs/runs that a restart interrupted. */
export const INTERRUPTED_ERROR = 'interrupted by restart';

/** Working states a crashed process can leave behind. */
const RECOVERABLE_STATES: readonly JobState[] = ['resolving', 'downloading', 'verifying', 'processing'];

const DEFAULT_LEASE_TIMEOUT_MS = 30_000;

/**
 * A job row as recovery needs to see it. `JobView` (the domain projection)
 * carries no lease or part columns, so adapters that bridge to the durable
 * schema expose them here; every field beyond `JobView` is optional, which
 * keeps a plain `JobStore` structurally usable (its jobs simply read as
 * lease-less, hence stale, in working states).
 */
export interface RecoverableJob extends JobView {
  leaseOwner?: string | null;
  leaseExpiresAt?: string | null;
  partPath?: string | null;
}

/** Transition patch that may also clear the lease / part columns. */
export interface RecoveryJobPatch extends Partial<JobView> {
  leaseOwner?: string | null;
  leaseExpiresAt?: string | null;
  partPath?: string | null;
}

/**
 * Narrow store surface recovery needs. `JobStore` has no lease-reset verb,
 * so the durable adapter implements this extended shape (its `transition`
 * honours the lease columns in the patch) instead of widening `ports.ts`.
 */
export interface RecoveryJobStore {
  list(filter?: JobFilter): Promise<RecoverableJob[]>;
  get(id: number): Promise<RecoverableJob | null>;
  transition(id: number, to: JobState, patch?: RecoveryJobPatch): Promise<RecoverableJob>;
  recordAttempt(id: number, outcome: AttemptOutcome): Promise<void>;
}

/** One directory entry as reported by {@link RecoveryFileSystemPort.list}. */
export interface RecoveryFileEntry {
  path: string;
  size: number;
  mtimeMs: number;
  isFile: boolean;
}

/**
 * `FileSystemPort` plus directory listing. The base port cannot enumerate a
 * directory or report mtimes, both of which stale-part cleanup needs.
 */
export interface RecoveryFileSystemPort extends FileSystemPort {
  list(dir: string): Promise<RecoveryFileEntry[]>;
}

export interface RecoverInterruptedJobsOptions {
  /**
   * How long a `.part` file may sit untouched before it counts as stale.
   * (Lease expiry itself is judged by each job's own `leaseExpiresAt`.)
   * Default 30 000 ms.
   */
  leaseTimeoutMs?: number;
  /** Clock, in epoch milliseconds. Default `Date.now`. Injectable for tests. */
  now?: () => number;
  /** Extra directories to sweep for stale `.part` files (orphans included). */
  partDirs?: string[];
}

export interface InterruptedJobRecoveryReport {
  /** Jobs reset to `queued` for a fresh claim. */
  requeued: number;
  /** Stale `.part` files deleted. */
  cleanedParts: number;
  /** `processing` jobs reconciled to `completed` (verified target present). */
  completed: number;
  /** Jobs failed for good (attempt budget exhausted, or recovery errored). */
  failed: number;
}

/** True when the job holds no live lease at `nowMs` (missing/unparsable counts as stale). */
function isLeaseStale(job: RecoverableJob, nowMs: number): boolean {
  const raw = job.leaseExpiresAt;
  if (raw === null || raw === undefined) return true;
  const expires = Date.parse(raw);
  if (Number.isNaN(expires)) return true;
  return expires <= nowMs;
}

/** The `.part` path a job was writing to, when either column records it. */
function partPathOf(job: RecoverableJob): string | null {
  if (job.partPath !== null && job.partPath !== undefined) return job.partPath;
  return job.targetPath !== null ? `${job.targetPath}.part` : null;
}

/** Directory portion of a host path, accepting either separator. */
function dirOf(path: string): string {
  const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  if (cut < 0) return '.';
  if (cut === 0) return path.slice(0, 1);
  if (cut === 2 && path.charAt(1) === ':') return path.slice(0, 3);
  return path.slice(0, cut);
}

async function recoverOne(
  store: RecoveryJobStore,
  fsPort: RecoveryFileSystemPort,
  job: RecoverableJob,
  nowIso: string,
  report: InterruptedJobRecoveryReport,
): Promise<void> {
  // Crashed after the verified rename: the file on disk is the verdict.
  // (Only `processing` reconciles this way — earlier states had not renamed
  // yet, so their target, if any, proves nothing.)
  if (job.state === 'processing' && job.targetPath !== null && job.bytesTotal !== null) {
    let stat: { size: number; isFile: boolean } | null = null;
    try {
      stat = await fsPort.stat(job.targetPath);
    } catch {
      stat = null;
    }
    if (stat !== null && stat.isFile && stat.size === job.bytesTotal) {
      await store.recordAttempt(job.id, { ok: true, at: nowIso, bytesDone: job.bytesTotal });
      await store.transition(job.id, 'completed', {
        bytesDone: job.bytesTotal,
        finishedAt: nowIso,
        error: null,
        leaseOwner: null,
        leaseExpiresAt: null,
      });
      report.completed += 1;
      return;
    }
  }

  await store.recordAttempt(job.id, {
    ok: false,
    at: nowIso,
    error: INTERRUPTED_ERROR,
    bytesDone: job.bytesDone,
  });

  if (job.attempt >= job.maxAttempts) {
    await store.transition(job.id, 'failed', {
      error: INTERRUPTED_ERROR,
      finishedAt: nowIso,
      leaseOwner: null,
      leaseExpiresAt: null,
    });
    report.failed += 1;
    return;
  }

  // No working-state -> queued edge exists; run through `failed` (legal from
  // every recoverable state, and `failed` -> `queued` is legal) exactly like
  // the queue's own hand-back path.
  await store.transition(job.id, 'failed', { error: INTERRUPTED_ERROR });
  await store.transition(job.id, 'queued', {
    error: INTERRUPTED_ERROR,
    finishedAt: null,
    startedAt: null,
    leaseOwner: null,
    leaseExpiresAt: null,
  });
  report.requeued += 1;
}

/**
 * Requeue (or reconcile/fail) every job a previous process left mid-flight
 * with a dead lease, then delete stale `.part` files from the affected
 * directories. Call before starting the queue; per-job failures are counted
 * in the report and never abort the sweep.
 */
export async function recoverInterruptedJobs(
  store: RecoveryJobStore,
  fsPort: RecoveryFileSystemPort,
  options: RecoverInterruptedJobsOptions = {},
): Promise<InterruptedJobRecoveryReport> {
  const nowMs = options.now?.() ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const leaseTimeoutMs = options.leaseTimeoutMs ?? DEFAULT_LEASE_TIMEOUT_MS;
  const partCutoffMs = nowMs - leaseTimeoutMs;
  const report: InterruptedJobRecoveryReport = { requeued: 0, cleanedParts: 0, completed: 0, failed: 0 };

  const jobs = await store.list({ state: [...RECOVERABLE_STATES] });

  const partDirs = new Set<string>(options.partDirs ?? []);
  for (const job of jobs) {
    const part = partPathOf(job);
    if (part !== null) partDirs.add(dirOf(part));
  }

  for (const job of jobs) {
    if (!RECOVERABLE_STATES.includes(job.state)) continue;
    if (!isLeaseStale(job, nowMs)) continue;
    try {
      await recoverOne(store, fsPort, job, nowIso, report);
    } catch {
      report.failed += 1;
    }
  }

  for (const dir of partDirs) {
    let entries: RecoveryFileEntry[];
    try {
      entries = await fsPort.list(dir);
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isFile || !entry.path.endsWith('.part')) continue;
      if (entry.mtimeMs >= partCutoffMs) continue;
      try {
        await fsPort.delete(entry.path);
        report.cleanedParts += 1;
      } catch {
        // A part that refuses to die stays debris for the next boot; the
        // sweep itself must not.
      }
    }
  }

  return report;
}
