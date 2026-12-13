/** Durable job state machine shared by the download engine, scheduler and API. */

export const JOB_STATES = [
  'pending', 'queued', 'resolving', 'downloading', 'verifying', 'processing',
  'completed', 'failed', 'retrying', 'paused', 'cancelled', 'skipped', 'duplicate',
] as const;

export type JobState = (typeof JOB_STATES)[number];

/** Legal transitions. Anything else is a bug and is refused at the engine boundary. */
export const JOB_TRANSITIONS: Record<JobState, JobState[]> = {
  pending: ['queued', 'cancelled', 'paused'],
  queued: ['resolving', 'cancelled', 'paused', 'skipped'],
  resolving: ['downloading', 'failed', 'retrying', 'cancelled', 'duplicate', 'skipped'],
  downloading: ['verifying', 'failed', 'retrying', 'cancelled', 'paused'],
  verifying: ['processing', 'completed', 'failed', 'duplicate', 'cancelled'],
  processing: ['completed', 'failed', 'cancelled'],
  completed: [],
  failed: ['retrying', 'queued', 'cancelled'],
  retrying: ['queued', 'failed', 'cancelled'],
  paused: ['queued', 'cancelled'],
  cancelled: [],
  skipped: [],
  duplicate: [],
};

export function canTransition(from: JobState, to: JobState): boolean {
  return JOB_TRANSITIONS[from].includes(to);
}

export const TERMINAL_JOB_STATES: readonly JobState[] = ['completed', 'failed', 'cancelled', 'skipped', 'duplicate'];

export interface JobView {
  id: number;
  state: JobState;
  sourceId: string | null;
  imageKey: string | null;
  fileUrl: string | null;
  targetPath: string | null;
  bytesTotal: number | null;
  bytesDone: number;
  speedBps: number | null;
  attempt: number;
  maxAttempts: number;
  priority: number;
  error: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}
