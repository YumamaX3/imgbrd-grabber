/** In-memory JobStore honouring the domain state machine, for engine tests. */
import { JOB_TRANSITIONS, type JobState, type JobView } from '@grabber/domain';
import type { AttemptOutcome, ClaimOptions, JobFilter, JobStore } from '../../src/ports.js';
import { assertTransition } from '../../src/state-machine.js';

let nextId = 1000;

export function makeJob(overrides: Partial<JobView> & Pick<JobView, 'sourceId'>): JobView {
  const id = nextId++;
  return {
    id,
    state: 'pending',
    sourceId: overrides.sourceId,
    imageKey: null,
    fileUrl: null,
    targetPath: null,
    bytesTotal: null,
    bytesDone: 0,
    speedBps: null,
    attempt: 0,
    maxAttempts: 3,
    priority: 0,
    error: null,
    createdAt: new Date(0).toISOString(),
    startedAt: null,
    finishedAt: null,
    ...overrides,
  };
}

export interface MemoryStoreOptions {
  /** Reject a transition the domain forbids (default true); false records it as a fault. */
  enforce?: boolean;
}

export class MemoryJobStore implements JobStore {
  readonly jobs = new Map<number, JobView>();
  readonly attempts: { id: number; outcome: AttemptOutcome }[] = [];
  readonly faults: string[] = [];
  readonly leases = new Map<number, number>();
  private readonly enforce: boolean;

  constructor(options: MemoryStoreOptions = {}) {
    this.enforce = options.enforce ?? true;
  }

  seed(job: JobView): JobView {
    this.jobs.set(job.id, job);
    return job;
  }

  async claimDue(limit: number, options: ClaimOptions = {}): Promise<JobView[]> {
    const due = [...this.jobs.values()]
      .filter((j) => (j.state === 'queued' || j.state === 'pending' || j.state === 'retrying') && !this.leases.has(j.id))
      .filter((j) => j.priority >= (options.minPriority ?? Number.NEGATIVE_INFINITY))
      .sort((a, b) => b.priority - a.priority || a.id - b.id)
      .slice(0, limit);
    return due.map((j) => {
      this.leases.set(j.id, Date.now() + (options.leaseMs ?? 30_000));
      const claimed = { ...j, attempt: j.attempt + 1, state: 'resolving' as JobState };
      this.jobs.set(j.id, claimed);
      return claimed;
    });
  }

  async renewLease(id: number, ms: number): Promise<boolean> {
    if (!this.leases.has(id)) return false;
    this.leases.set(id, Date.now() + ms);
    return true;
  }

  async transition(id: number, to: JobState, patch: Partial<JobView> = {}): Promise<JobView> {
    const job = this.jobs.get(id);
    if (job === undefined) throw new Error(`no job ${id}`);
    if (this.enforce) assertTransition(job.state, to);
    else if (!JOB_TRANSITIONS[job.state].includes(to)) this.faults.push(`${job.state}->${to}`);
    const next = { ...job, ...patch, state: to };
    if (to === 'queued' || to === 'completed' || to === 'failed' || to === 'cancelled') this.leases.delete(id);
    this.jobs.set(id, next);
    return next;
  }

  async recordAttempt(id: number, outcome: AttemptOutcome): Promise<void> {
    this.attempts.push({ id, outcome });
  }

  async get(id: number): Promise<JobView | null> {
    return this.jobs.get(id) ?? null;
  }

  async list(filter: JobFilter = {}): Promise<JobView[]> {
    const states = filter.state === undefined ? null : Array.isArray(filter.state) ? filter.state : [filter.state];
    return [...this.jobs.values()]
      .filter((j) => states === null || states.includes(j.state))
      .filter((j) => filter.sourceId === undefined || j.sourceId === filter.sourceId)
      .slice(0, filter.limit ?? Number.POSITIVE_INFINITY);
  }
}
