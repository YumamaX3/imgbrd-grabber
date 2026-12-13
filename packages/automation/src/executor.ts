/**
 * The workflow executor: validates a definition, threads an image list
 * through its steps in order, and writes an auditable record as it goes.
 *
 * Contract:
 * - `runWorkflow` never throws. A validation failure, a port failure, or a
 *   store failure becomes a `failed` run record with the error attached.
 * - A failed step stops the run (status `failed`) unless the definition sets
 *   `continueOnError`. Later steps are recorded as `skipped`; the run still
 *   fails overall, because a step did fail.
 * - A step whose `when` condition is false is recorded as `skipped` and the
 *   image list flows past it untouched.
 * - Notify delivery failures and dedupe filesystem failures are step
 *   failures like any other, but a missing optional port (notify, metadata,
 *   file system) turns its step into a recorded no-op instead of an error.
 */

import type { NormalizedImage } from '@grabber/domain';
import { imageRatingClass } from '@grabber/domain';
import { newId } from '@grabber/shared';
import {
  parseWorkflowDefinition,
  type Condition,
  type DedupeStep,
  type EnqueueStep,
  type FilterStep,
  type MetadataStep,
  type NotifyStep,
  type SavedSearchStep,
  type WorkflowDefinition,
  type WorkflowStep,
} from './definition.js';
import {
  SYSTEM_CLOCK,
  type Clock,
  type DedupeAction,
  type ExecutionRecord,
  type NotifyPayload,
  type RunTrigger,
  type StepRecord,
  type WorkflowPorts,
} from './ports.js';

export interface RunWorkflowOptions {
  /** Injectable clock for deterministic timestamps (tests). */
  clock?: Clock;
  /** Predicate over the image list: is this image already downloaded? */
  isDownloaded?: (image: NormalizedImage) => boolean | Promise<boolean>;
  /** Predicate: does the host already know this fingerprint (dedupe)? */
  isKnownFingerprint?: (by: DedupeStep['by'], value: string, image: NormalizedImage) => boolean | Promise<boolean>;
}

type ConditionContext = Record<string, unknown>;

/**
 * Evaluate one condition against a context object. Comparisons are plain
 * data — no code is ever built or run. Ordering operators only compare when
 * both sides are numbers or both are strings; anything else is false. `in`
 * tests membership of the field's value in the condition's list; `contains`
 * tests list membership or substring. `exists` tests presence: defined, not
 * null, not empty string, not false, not zero.
 */
export function evaluateCondition(condition: Condition, context: ConditionContext): boolean {
  const actual = context[condition.field];
  switch (condition.op) {
    case 'exists':
      return actual !== undefined && actual !== null && actual !== false && actual !== '' && actual !== 0;
    case 'eq':
      return actual !== undefined && actual === condition.value;
    case 'ne':
      return actual !== condition.value;
    case 'gt':
    case 'gte':
    case 'lt':
    case 'lte': {
      let cmp: number;
      if (typeof actual === 'number' && typeof condition.value === 'number') {
        cmp = actual < condition.value ? -1 : actual > condition.value ? 1 : 0;
      } else if (typeof actual === 'string' && typeof condition.value === 'string') {
        cmp = actual < condition.value ? -1 : actual > condition.value ? 1 : 0;
      } else {
        return false;
      }
      if (condition.op === 'gt') return cmp > 0;
      if (condition.op === 'gte') return cmp >= 0;
      if (condition.op === 'lt') return cmp < 0;
      return cmp <= 0;
    }
    case 'in': {
      if (!Array.isArray(condition.value)) return false;
      return condition.value.some((v) => v === actual);
    }
    case 'contains': {
      if (Array.isArray(actual)) return actual.some((v) => v === condition.value);
      if (typeof actual === 'string' && typeof condition.value === 'string') {
        return actual.includes(condition.value);
      }
      return false;
    }
    default:
      return false;
  }
}

/** Field bag a `when` condition is evaluated against for a whole step. */
function stepContext(images: NormalizedImage[], totals: Record<string, number>): ConditionContext {
  let tagged = 0;
  for (const img of images) if (img.tags.length > 0) tagged += 1;
  return {
    count: images.length,
    tagged,
    sources: new Set(images.map((i) => i.sourceId)).size,
    ...totals,
  };
}

// --------------------------------------------------------------------- steps

interface StepOutcome {
  images: NormalizedImage[];
  counts: Record<string, number>;
}

async function runSavedSearch(step: SavedSearchStep, ports: WorkflowPorts): Promise<StepOutcome> {
  const found = await ports.search.run({
    ...(step.searchId !== undefined ? { searchId: step.searchId } : {}),
    ...(step.query !== undefined ? { query: step.query } : {}),
    ...(step.sourceIds !== undefined ? { sourceIds: [...step.sourceIds] } : {}),
    ...(step.limit !== undefined ? { limit: step.limit } : {}),
  });
  let images = found;
  if (step.sourceIds !== undefined && step.sourceIds.length > 0) {
    const allowed = new Set(step.sourceIds);
    images = images.filter((img) => allowed.has(img.sourceId));
  }
  if (step.limit !== undefined) images = images.slice(0, step.limit);
  return { images, counts: { found: found.length, admitted: images.length } };
}

async function runFilter(
  step: FilterStep,
  images: NormalizedImage[],
  options: RunWorkflowOptions,
): Promise<StepOutcome> {
  const kept: NormalizedImage[] = [];
  let dropped = 0;
  const blacklist = (step.blacklist ?? []).map((t) => t.toLowerCase());
  for (const image of images) {
    let drop = false;
    if (!drop && blacklist.length > 0) {
      const names = new Set(image.tags.map((t) => t.name.toLowerCase()));
      drop = blacklist.some((tag) => names.has(tag));
    }
    if (!drop && step.rating !== undefined) {
      drop = imageRatingClass(image.rating) !== step.rating;
    }
    if (!drop && step.minScore !== undefined) {
      drop = (image.score ?? 0) < step.minScore;
    }
    if (!drop && step.existingDownloaded !== undefined && options.isDownloaded) {
      const downloaded = await options.isDownloaded(image);
      // true: drop already-downloaded. false: keep only already-downloaded.
      drop = step.existingDownloaded ? downloaded : !downloaded;
    }
    if (drop) dropped += 1;
    else kept.push(image);
  }
  return { images: kept, counts: { in: images.length, kept: kept.length, dropped } };
}

function fingerprintOf(step: DedupeStep, image: NormalizedImage): string | undefined {
  if (step.by === 'md5') return image.md5;
  if (step.by === 'sha256') {
    const v = image.tokens['sha256'];
    return typeof v === 'string' && v.length > 0 ? v : undefined;
  }
  const v = image.tokens['perceptualHash'] ?? image.tokens['phash'];
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

async function runDedupe(
  step: DedupeStep,
  images: NormalizedImage[],
  ports: WorkflowPorts,
  options: RunWorkflowOptions,
): Promise<StepOutcome> {
  const seen = new Set<string>();
  const kept: NormalizedImage[] = [];
  const actions: DedupeAction[] = [];
  let duplicates = 0;
  let skipped = 0;
  for (const image of images) {
    const fp = fingerprintOf(step, image);
    const knownElsewhere =
      fp !== undefined && options.isKnownFingerprint
        ? await options.isKnownFingerprint(step.by, fp, image)
        : false;
    const isDuplicate = (fp !== undefined && seen.has(fp)) || knownElsewhere;
    if (!isDuplicate) {
      if (fp !== undefined) seen.add(fp);
      kept.push(image);
      continue;
    }
    duplicates += 1;
    if (step.policy === 'skip') {
      skipped += 1;
      continue;
    }
    const action: DedupeAction = { image, policy: step.policy, by: step.by };
    if (fp !== undefined) action.fingerprint = fp;
    actions.push(action);
    kept.push(image);
  }
  if (actions.length > 0 && ports.fileSystem) {
    await ports.fileSystem.apply(actions);
  }
  return {
    images: kept,
    counts: { in: images.length, kept: kept.length, duplicates, skipped, actions: actions.length },
  };
}

async function runEnqueue(step: EnqueueStep, images: NormalizedImage[], ports: WorkflowPorts): Promise<StepOutcome> {
  const batch = step.limit !== undefined ? images.slice(0, step.limit) : images;
  const result = await ports.download.enqueue({
    images: batch,
    ...(step.profileId !== undefined ? { profileId: step.profileId } : {}),
    ...(step.priority !== undefined ? { priority: step.priority } : {}),
  });
  return {
    images,
    counts: {
      in: images.length,
      submitted: batch.length,
      queued: result.queued,
      duplicate: result.duplicate,
      skipped: result.skipped,
    },
  };
}

function applyWriteTags(images: NormalizedImage[], writeTags: string[] | undefined): NormalizedImage[] {
  if (!writeTags || writeTags.length === 0) return images;
  const fresh = writeTags.map((name) => ({ name }));
  return images.map((image) => {
    const known = new Set(image.tags.map((t) => t.name.toLowerCase()));
    const added = fresh.filter((t) => !known.has(t.name.toLowerCase()));
    if (added.length === 0) return image;
    return { ...image, tags: [...image.tags, ...added] };
  });
}

async function runMetadata(step: MetadataStep, images: NormalizedImage[], ports: WorkflowPorts): Promise<StepOutcome> {
  const tagged = applyWriteTags(images, step.writeTags);
  if (ports.metadata) {
    await ports.metadata.apply(tagged, {
      ...(step.writeTags !== undefined ? { writeTags: [...step.writeTags] } : {}),
      ...(step.sidecar !== undefined ? { sidecar: step.sidecar } : {}),
    });
  }
  return {
    images: tagged,
    counts: { in: images.length, tagged: tagged.length, sidecar: step.sidecar ? tagged.length : 0 },
  };
}

async function runNotify(
  step: NotifyStep,
  images: NormalizedImage[],
  ports: WorkflowPorts,
  runId: string,
  workflowId: string,
  stepCounts: Record<string, Record<string, number>>,
): Promise<StepOutcome> {
  if (!ports.notify) {
    return { images, counts: { delivered: 0, skipped: 1 } };
  }
  const payload: NotifyPayload = {
    workflowId,
    runId,
    event: step.event,
    ...(step.channelIds !== undefined ? { channelIds: [...step.channelIds] } : {}),
    imageCount: images.length,
    stepCounts: { ...stepCounts },
  };
  await ports.notify.notify(step.event, payload);
  return { images, counts: { delivered: 1, images: images.length } };
}

async function executeStep(
  step: WorkflowStep,
  images: NormalizedImage[],
  ports: WorkflowPorts,
  options: RunWorkflowOptions,
  runId: string,
  workflowId: string,
  stepCounts: Record<string, Record<string, number>>,
): Promise<StepOutcome> {
  switch (step.kind) {
    case 'saved-search':
      return runSavedSearch(step, ports);
    case 'filter':
      return runFilter(step, images, options);
    case 'dedupe':
      return runDedupe(step, images, ports, options);
    case 'enqueue':
      return runEnqueue(step, images, ports);
    case 'metadata':
      return runMetadata(step, images, ports);
    case 'notify':
      return runNotify(step, images, ports, runId, workflowId, stepCounts);
  }
}

// ------------------------------------------------------------------- runner

/**
 * Run one workflow to completion (or first failure) and return its audited
 * execution record. Never throws: validation errors, port errors and store
 * errors are all folded into the returned record.
 *
 * Manual and scheduled triggers are identical here — the scheduler calls
 * this function exactly as a click handler would.
 */
export async function runWorkflow(
  definitionInput: unknown,
  ports: WorkflowPorts,
  trigger: RunTrigger,
  options: RunWorkflowOptions = {},
): Promise<ExecutionRecord> {
  const clock = options.clock ?? SYSTEM_CLOCK;
  const startedAt = clock.now().toISOString();

  const parsed = parseWorkflowDefinition(definitionInput);
  const fallbackRunId = newId('auto');

  if (!parsed.ok) {
    const error = `workflow definition is invalid: ${parsed.errors.join('; ')}`;
    const finishedAt = clock.now().toISOString();
    let storeRunId = fallbackRunId;
    try {
      storeRunId = await ports.store.createRun({
        workflowId: 'invalid',
        workflowName: 'invalid workflow',
        trigger: { ...trigger },
        startedAt,
      });
      await ports.store.finishRun(storeRunId, 'failed', finishedAt, error);
    } catch {
      // The store itself failed; the record is still returned to the caller.
    }
    return {
      runId: storeRunId,
      workflowId: 'invalid',
      workflowName: 'invalid workflow',
      status: 'failed',
      trigger: { ...trigger },
      startedAt,
      finishedAt,
      steps: [],
      error,
    };
  }

  const definition: WorkflowDefinition = parsed.definition;
  const continueOnError = definition.continueOnError ?? false;

  let storeRunId = fallbackRunId;
  try {
    storeRunId = await ports.store.createRun({
      workflowId: definition.id,
      workflowName: definition.name,
      trigger: { ...trigger },
      startedAt,
    });
  } catch {
    // A store that cannot open a run cannot audit one; proceed unpersisted
    // and still return the in-memory record rather than throwing.
  }

  let images: NormalizedImage[] = [];
  const steps: StepRecord[] = [];
  const stepCounts: Record<string, Record<string, number>> = {};
  let failed = false;
  let failureError: string | undefined;

  // Accumulate run totals so later `when` conditions can read earlier results.
  const totals: Record<string, number> = {};

  for (const step of definition.steps) {
    const stepStartedAt = clock.now().toISOString();

    if (failed && !continueOnError) {
      const skipped: StepRecord = {
        stepId: step.id,
        kind: step.kind,
        status: 'skipped',
        startedAt: stepStartedAt,
        finishedAt: clock.now().toISOString(),
        counts: { skipped: 1 },
      };
      steps.push(skipped);
      try {
        await ports.store.appendStep(storeRunId, skipped);
      } catch {
        /* audit failure must not derail the run record */
      }
      continue;
    }

    if (step.when && !evaluateCondition(step.when, stepContext(images, totals))) {
      const skipped: StepRecord = {
        stepId: step.id,
        kind: step.kind,
        status: 'skipped',
        startedAt: stepStartedAt,
        finishedAt: clock.now().toISOString(),
        counts: { skipped: 1 },
      };
      steps.push(skipped);
      try {
        await ports.store.appendStep(storeRunId, skipped);
      } catch {
        /* audit failure must not derail the run record */
      }
      continue;
    }

    try {
      const outcome = await executeStep(step, images, ports, options, storeRunId, definition.id, stepCounts);
      images = outcome.images;
      stepCounts[step.id] = { ...outcome.counts };
      for (const [k, v] of Object.entries(outcome.counts)) {
        totals[`${step.id}.${k}`] = v;
      }
      const record: StepRecord = {
        stepId: step.id,
        kind: step.kind,
        status: 'succeeded',
        startedAt: stepStartedAt,
        finishedAt: clock.now().toISOString(),
        counts: { ...outcome.counts },
      };
      steps.push(record);
      try {
        await ports.store.appendStep(storeRunId, record);
      } catch {
        /* audit failure must not derail the run record */
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      const record: StepRecord = {
        stepId: step.id,
        kind: step.kind,
        status: 'failed',
        startedAt: stepStartedAt,
        finishedAt: clock.now().toISOString(),
        counts: { in: images.length },
        error: message,
      };
      steps.push(record);
      stepCounts[step.id] = { ...record.counts };
      try {
        await ports.store.appendStep(storeRunId, record);
      } catch {
        /* audit failure must not derail the run record */
      }
      if (!continueOnError) {
        failed = true;
        failureError = message;
      }
    }
  }

  // With continueOnError, a failed step still fails the run overall.
  if (continueOnError && !failed) {
    const firstFailed = steps.find((s) => s.status === 'failed');
    if (firstFailed) {
      failed = true;
      failureError = firstFailed.error ?? 'step failed';
    }
  }

  const finishedAt = clock.now().toISOString();
  const status = failed ? 'failed' : 'succeeded';
  const record: ExecutionRecord = {
    runId: storeRunId,
    workflowId: definition.id,
    workflowName: definition.name,
    status,
    trigger: { ...trigger },
    startedAt,
    finishedAt,
    steps,
    ...(failureError !== undefined ? { error: failureError } : {}),
  };
  try {
    await ports.store.finishRun(storeRunId, status, finishedAt, failureError);
  } catch {
    /* the in-memory record is the contract; persistence is best-effort here */
  }
  return record;
}
