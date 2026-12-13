/**
 * Drizzle-backed JobStore for the download engine (SQLite, WAL).
 *
 * The store is the durability spine: every queue transition lands here first,
 * so restarts resume from rows, not memory. `claimDue` leases due rows into
 * `resolving` inside one synchronous better-sqlite3 transaction, so two
 * claimants can never take the same job. Transitions are asserted against the
 * domain machine via the engine's own assertTransition before they touch a
 * row; illegal moves are refused at the boundary.
 *
 * Timestamp columns are TEXT (ISO-8601), matching the rest of the schema.
 */
import { and, asc, desc, eq, gt, inArray, isNull, lte, or } from 'drizzle-orm';
import { AppError, type Logger } from '@grabber/shared';
import type { JobState, JobView } from '@grabber/domain';
import {
  assertTransition,
  type AttemptOutcome,
  type ClaimOptions,
  type JobFilter,
  type JobStore,
} from '@grabber/download-engine';
import {
  downloadAttempts,
  jobs,
  type AppDb,
} from '@grabber/storage';

type JobRow = typeof jobs.$inferSelect;

function toView(row: JobRow): JobView {
  return {
    id: row.id,
    state: row.state as JobState,
    sourceId: row.sourceId,
    imageKey: row.imageKey,
    fileUrl: row.fileUrl,
    targetPath: row.targetPath,
    bytesTotal: row.bytesTotal,
    bytesDone: row.bytesDone ?? 0,
    speedBps: row.speedBps,
    attempt: row.attempt,
    maxAttempts: row.maxAttempts,
    priority: row.priority,
    error: row.lastError,
    createdAt: row.createdAt,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
  };
}

/** Full row view for recovery (lease/part columns the domain hides). */
type RecoverableRow = JobView & {
  leaseOwner: string | null;
  leaseExpiresAt: string | null;
  partPath: string | null;
  md5: string | null;
  payload: string;
};
function toRecoverable(row: JobRow): RecoverableRow {
  return {
    ...toView(row),
    leaseOwner: row.leaseOwner,
    leaseExpiresAt: row.leaseExpiresAt,
    partPath: row.partPath,
    md5: row.md5,
    payload: row.payload,
  };
}

const CLAIMABLE: JobState[] = ['pending', 'queued', 'retrying'];

export class DrizzleJobStore implements JobStore {
  constructor(
    private readonly db: AppDb,
    private readonly log?: Logger,
  ) {}

  /** Insert one job row and return its view. Used by the enqueue route. */
  insert(values: {
    sourceId?: string | null;
    imageKey?: string | null;
    fileUrl: string;
    targetPath: string;
    md5?: string | null;
    priority?: number;
    maxAttempts?: number;
    payload?: string;
    profileId?: number | null;
  }): JobView {
    const rows = this.db
      .insert(jobs)
      .values({
        kind: 'download',
        state: 'pending',
        sourceId: values.sourceId ?? null,
        imageKey: values.imageKey ?? null,
        fileUrl: values.fileUrl,
        targetPath: values.targetPath,
        partPath: `${values.targetPath}.part`,
        md5: values.md5 ?? null,
        priority: values.priority ?? 0,
        maxAttempts: values.maxAttempts ?? 5,
        payload: values.payload ?? '{}',
        profileId: values.profileId ?? null,
      })
      .returning()
      .all();
    const row = rows[0];
    if (!row) throw new AppError('INTERNAL', 'job insert produced no row');
    return toView(row);
  }

  async claimDue(limit: number, options?: ClaimOptions): Promise<JobView[]> {
    const leaseMs = options?.leaseMs ?? 30_000;
    const minPriority = options?.minPriority;
    const now = new Date();
    const nowIso = now.toISOString();
    const leaseExpiresAt = new Date(now.getTime() + leaseMs).toISOString();
    const want = Math.max(1, limit);

    // Single synchronous transaction: select candidates whose lease has lapsed
    // (or is absent) and whose backoff window has passed, then lease each.
    // better-sqlite3 runs statements atomically, so no concurrent claimant can
    // observe the same row mid-claim. ISO-8601 text compares lexicographically,
    // which is chronological for these UTC stamps.
    return this.db.transaction((tx) => {
      const rows = tx
        .select()
        .from(jobs)
        .where(
          and(
            inArray(jobs.state, CLAIMABLE),
            or(isNull(jobs.leaseExpiresAt), lte(jobs.leaseExpiresAt, nowIso)),
            or(isNull(jobs.nextAttemptAt), lte(jobs.nextAttemptAt, nowIso)),
          ),
        )
        .orderBy(desc(jobs.priority), asc(jobs.createdAt), asc(jobs.id))
        .limit(want * 2)
        .all();

      const candidates = rows
        .filter((row) => minPriority === undefined || row.priority >= minPriority)
        .slice(0, want);

      const claimed: JobView[] = [];
      for (const row of candidates) {
        const updated = tx
          .update(jobs)
          .set({
            state: 'resolving',
            attempt: row.attempt + 1,
            leaseOwner: 'inline-worker',
            leaseExpiresAt,
            startedAt: nowIso,
          })
          .where(eq(jobs.id, row.id))
          .returning()
          .all()[0];
        if (updated) claimed.push(toView(updated));
      }
      return claimed;
    });
  }

  async renewLease(id: number, ms: number): Promise<boolean> {
    // Only the live owner may renew: a lost, expired, or reassigned lease
    // returns false so the queue knows it no longer owns the job (ports.ts).
    const now = new Date();
    const expiresAt = new Date(now.getTime() + ms).toISOString();
    const rows = this.db
      .update(jobs)
      .set({ leaseExpiresAt: expiresAt })
      .where(
        and(
          eq(jobs.id, id),
          eq(jobs.leaseOwner, 'inline-worker'),
          gt(jobs.leaseExpiresAt, now.toISOString()),
        ),
      )
      .returning({ id: jobs.id })
      .all();
    return rows.length > 0;
  }

  async transition(
    id: number,
    to: JobState,
    patch?: Partial<JobView> & {
      leaseOwner?: string | null;
      leaseExpiresAt?: string | null;
      partPath?: string | null;
      md5?: string | null;
      nextAttemptAt?: string | null;
    },
  ): Promise<RecoverableRow> {
    const row = this.db.select().from(jobs).where(eq(jobs.id, id)).limit(1).all()[0];
    if (!row) throw new AppError('NOT_FOUND', `job ${id} not found`);
    assertTransition(row.state as JobState, to);

    const set: Partial<JobRow> = { state: to };
    if (patch?.bytesDone !== undefined) set.bytesDone = patch.bytesDone;
    if (patch?.bytesTotal !== undefined) set.bytesTotal = patch.bytesTotal;
    if (patch?.speedBps !== undefined) set.speedBps = patch.speedBps;
    if (patch?.error !== undefined) set.lastError = patch.error;
    if (patch?.fileUrl !== undefined) set.fileUrl = patch.fileUrl;
    if (patch?.targetPath !== undefined) set.targetPath = patch.targetPath;
    if (patch?.priority !== undefined) set.priority = patch.priority;
    if (patch?.finishedAt !== undefined) set.finishedAt = patch.finishedAt;
    if (patch?.startedAt !== undefined) set.startedAt = patch.startedAt;
    if (patch?.leaseOwner !== undefined) set.leaseOwner = patch.leaseOwner;
    if (patch?.leaseExpiresAt !== undefined) set.leaseExpiresAt = patch.leaseExpiresAt;
    if (patch?.partPath !== undefined) set.partPath = patch.partPath;
    if (patch?.md5 !== undefined) set.md5 = patch.md5;
    if (patch?.nextAttemptAt !== undefined) set.nextAttemptAt = patch.nextAttemptAt;
    if (
      to === 'completed' || to === 'failed' || to === 'cancelled' ||
      to === 'skipped' || to === 'duplicate'
    ) {
      if (patch?.leaseOwner === undefined) set.leaseOwner = null;
      if (patch?.leaseExpiresAt === undefined) set.leaseExpiresAt = null;
      if (set.finishedAt === undefined) set.finishedAt = new Date().toISOString();
    }
    if (to === 'queued') {
      if (patch?.leaseOwner === undefined) set.leaseOwner = null;
      if (patch?.leaseExpiresAt === undefined) set.leaseExpiresAt = null;
    }

    const updated = this.db
      .update(jobs)
      .set(set)
      .where(eq(jobs.id, id))
      .returning()
      .all()[0];
    if (!updated) throw new AppError('NOT_FOUND', `job ${id} not found`);
    return toRecoverable(updated);
  }

  /** Recovery surface: rows with lease/part columns recovery needs to judge. */
  getRecoverable(id: number): RecoverableRow | null {
    const row = this.db.select().from(jobs).where(eq(jobs.id, id)).limit(1).all()[0];
    return row ? toRecoverable(row) : null;
  }

  /** RecoveryJobStore.list — full rows so lease staleness is judged honestly. */
  async listRecoverableAll(filter?: JobFilter): Promise<RecoverableRow[]> {
    return this.listRecoverable(filter);
  }

  listRecoverable(filter?: JobFilter): RecoverableRow[] {
    const conds = [];
    if (filter?.state !== undefined) {
      const states = Array.isArray(filter.state) ? filter.state : [filter.state];
      if (states.length > 0) conds.push(inArray(jobs.state, states));
    }
    if (filter?.sourceId !== undefined) conds.push(eq(jobs.sourceId, filter.sourceId));
    const query = this.db.select().from(jobs);
    const rows = conds.length > 0
      ? query.where(and(...conds)).orderBy(desc(jobs.priority), asc(jobs.createdAt)).all()
      : query.orderBy(desc(jobs.priority), asc(jobs.createdAt)).all();
    const views = rows.map(toRecoverable);
    return filter?.limit !== undefined ? views.slice(0, filter.limit) : views;
  }

  /** Next retry instant (queue retry path stamps its backoff here). */
  setNextAttemptAt(id: number, atIso: string | null): void {
    this.db.update(jobs).set({ nextAttemptAt: atIso }).where(eq(jobs.id, id)).run();
  }

  async recordAttempt(id: number, outcome: AttemptOutcome): Promise<void> {
    const row = this.db.select().from(jobs).where(eq(jobs.id, id)).limit(1).all()[0];
    if (!row) return;
    try {
      this.db
        .insert(downloadAttempts)
        .values({
          jobId: id,
          attempt: row.attempt,
          status: outcome.ok ? 'ok' : 'failed',
          error: outcome.error ?? null,
          bytes: outcome.bytesDone ?? null,
          at: outcome.at,
        })
        .run();
    } catch (err) {
      this.log?.warn({ err, id }, 'recordAttempt failed');
    }
  }

  async get(id: number): Promise<JobView | null> {
    const row = this.db.select().from(jobs).where(eq(jobs.id, id)).limit(1).all()[0];
    return row ? toView(row) : null;
  }

  async list(filter?: JobFilter): Promise<JobView[]> {
    const conds = [];
    if (filter?.state !== undefined) {
      const states = Array.isArray(filter.state) ? filter.state : [filter.state];
      if (states.length > 0) conds.push(inArray(jobs.state, states));
    }
    if (filter?.sourceId !== undefined) conds.push(eq(jobs.sourceId, filter.sourceId));
    const query = this.db.select().from(jobs);
    const rows = conds.length > 0
      ? query.where(and(...conds)).orderBy(desc(jobs.priority), asc(jobs.createdAt)).all()
      : query.orderBy(desc(jobs.priority), asc(jobs.createdAt)).all();
    const views = rows.map(toView);
    return filter?.limit !== undefined ? views.slice(0, filter.limit) : views;
  }

  /** Direct priority write for the route surface (bypasses transition). */
  setPriority(id: number, priority: number): JobView | null {
    const rows = this.db
      .update(jobs)
      .set({ priority })
      .where(eq(jobs.id, id))
      .returning()
      .all();
    return rows[0] ? toView(rows[0]) : null;
  }
}
