/**
 * Ports the workflow engine speaks through. The engine owns no I/O of its
 * own: search, download, notification and persistence are host-implemented
 * adapters. Every port may be async; the executor never assumes otherwise.
 */

import type { NormalizedImage } from '@grabber/domain';
import type { DedupeBy, DedupePolicy } from './definition.js';
// ------------------------------------------------------------------- search

export interface SearchRequest {
  /** Present when the step named a saved search. */
  searchId?: string;
  /** Present when the step carried a raw query instead. */
  query?: string;
  /** Sources to restrict to; absent means every known source. */
  sourceIds?: string[];
  /** Cap on admitted images; absent means unlimited. */
  limit?: number;
}

/** Runs a saved search or a raw query and returns the normalized images found. */
export interface SearchPort {
  run(request: SearchRequest): Promise<NormalizedImage[]> | NormalizedImage[];
}

// ----------------------------------------------------------------- download

export interface EnqueueRequest {
  images: NormalizedImage[];
  profileId?: string;
  priority?: number;
}

/** What the download port did with a batch of images. */
export interface EnqueueResult {
  /** Newly queued jobs. */
  queued: number;
  /** Already known to the queue (same identity), not queued again. */
  duplicate: number;
  /** Deliberately not queued (e.g. no file URL, policy skip). */
  skipped: number;
}

/** Enqueues images for download. Implemented by the download engine adapter. */
export interface DownloadPort {
  enqueue(request: EnqueueRequest): Promise<EnqueueResult> | EnqueueResult;
}

// ------------------------------------------------------------------- notify

export interface NotifyPayload {
  /** Workflow that produced the event. */
  workflowId: string;
  /** Run this event belongs to. */
  runId: string;
  /** The event name from the notify step, e.g. `workflow.completed`. */
  event: string;
  /** Restrict delivery to these channels; absent means all configured channels. */
  channelIds?: string[];
  /** Images still in flight when the step ran. */
  imageCount: number;
  /** Per-step counts so far this run. */
  stepCounts: Record<string, Record<string, number>>;
}

/** Delivers one notification event. Delivery failures are non-fatal to a run. */
export interface NotifyPort {
  notify(event: string, payload: NotifyPayload): Promise<void> | void;
}

// --------------------------------------------------------------- filesystem

/** One duplicate disposition the filesystem port is asked to perform. */
export interface DedupeAction {
  image: NormalizedImage;
  /** Fingerprint value that matched a known duplicate, when known. */
  fingerprint?: string;
  policy: DedupePolicy;
  by: DedupeBy;
}

/**
 * Performs duplicate dispositions (`copy`, `move`, `symlink`, `hardlink`).
 * Optional: when absent, non-`skip` policies are recorded but not performed.
 */
export interface FileSystemPort {
  apply(actions: DedupeAction[]): Promise<void> | void;
}

/** Writes tags/sidecars for metadata steps. Optional port. */
export interface MetadataPort {
  apply(
    images: NormalizedImage[],
    options: { writeTags?: string[]; sidecar?: boolean },
  ): Promise<void> | void;
}

// ------------------------------------------------------------- execution store

export const RUN_STATUSES = ['running', 'succeeded', 'failed'] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

export const STEP_STATUSES = ['succeeded', 'failed', 'skipped'] as const;
export type StepStatus = (typeof STEP_STATUSES)[number];

/** Why a step was invoked: the Star clicked, or the scheduler arrived. */
export type TriggerKind = 'manual' | 'scheduled';

/** What started a run. Both kinds enter `runWorkflow` the same way. */
export interface RunTrigger {
  kind: TriggerKind;
  /** Who/what started it: a user id, `scheduler`, a webhook name, … */
  actor?: string;
  at?: string;
}

/** One step's audited outcome inside a run. */
export interface StepRecord {
  stepId: string;
  kind: string;
  status: StepStatus;
  startedAt: string;
  finishedAt: string;
  /** Free-form tallies, e.g. `{ admitted: 4, dropped: 1 }`. */
  counts: Record<string, number>;
  error?: string;
}

/** The full audited record of one workflow run. */
export interface ExecutionRecord {
  runId: string;
  workflowId: string;
  workflowName: string;
  status: RunStatus;
  trigger: RunTrigger;
  startedAt: string;
  finishedAt: string | null;
  steps: StepRecord[];
  error?: string;
}

/** The snapshot handed to the store when a run is opened. */
export interface NewRun {
  workflowId: string;
  workflowName: string;
  trigger: RunTrigger;
  startedAt: string;
}

/**
 * Durable side of the engine: an append-only audit ledger of runs.
 * `createRun` returns the new run id; `finishRun` closes it with its status.
 */
export interface ExecutionStore {
  createRun(run: NewRun): Promise<string> | string;
  appendStep(runId: string, step: StepRecord): Promise<void> | void;
  finishRun(runId: string, status: RunStatus, finishedAt: string, error?: string): Promise<void> | void;
  listRuns(workflowId?: string, limit?: number): Promise<ExecutionRecord[]> | ExecutionRecord[];
}

/** The bundle of ports a run needs. Search/download/notify are required; the rest optional. */
export interface WorkflowPorts {
  search: SearchPort;
  download: DownloadPort;
  notify?: NotifyPort;
  fileSystem?: FileSystemPort;
  metadata?: MetadataPort;
  store: ExecutionStore;
}

/** Clock seam so tests can pin timestamps. Defaults to the wall clock. */
export interface Clock {
  now(): Date;
}

export const SYSTEM_CLOCK: Clock = { now: () => new Date() };

/**
 * In-memory execution store: the default audit ledger for tests, embeds and
 * dry runs. Host apps that need durability implement {@link ExecutionStore}
 * over their real database instead.
 */
export class InMemoryExecutionStore implements ExecutionStore {
  private readonly runs = new Map<string, ExecutionRecord>();

  createRun(run: NewRun): string {
    const runId = `run_${this.runs.size + 1}_${run.startedAt.replace(/[^0-9]/g, '').slice(0, 14)}`;
    this.runs.set(runId, {
      runId,
      workflowId: run.workflowId,
      workflowName: run.workflowName,
      status: 'running',
      trigger: { ...run.trigger },
      startedAt: run.startedAt,
      finishedAt: null,
      steps: [],
    });
    return runId;
  }

  appendStep(runId: string, step: StepRecord): void {
    const rec = this.runs.get(runId);
    if (rec) rec.steps.push({ ...step, counts: { ...step.counts } });
  }

  finishRun(runId: string, status: RunStatus, finishedAt: string, error?: string): void {
    const rec = this.runs.get(runId);
    if (!rec) return;
    rec.status = status;
    rec.finishedAt = finishedAt;
    if (error !== undefined) rec.error = error;
  }

  listRuns(workflowId?: string, limit?: number): ExecutionRecord[] {
    const all = [...this.runs.values()]
      .filter((r) => workflowId === undefined || r.workflowId === workflowId)
      .sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1))
      .map((r) => ({ ...r, steps: r.steps.map((s) => ({ ...s, counts: { ...s.counts } })) }));
    return limit === undefined ? all : all.slice(0, limit);
  }
}

