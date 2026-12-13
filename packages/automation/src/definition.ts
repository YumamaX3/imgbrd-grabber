/**
 * Workflow definitions: pure data, validated by zod, never code.
 *
 * A workflow is an ordered list of steps over an in-memory image list. There
 * is deliberately no step kind that runs a shell command, evaluates a script,
 * or reads from the network directly — every outward effect goes through a
 * port (search, download, notify, filesystem) implemented by the host app.
 * The schema is strict: unknown keys are rejected, and free-text fields
 * (queries, tags, conditions) are screened for shell metacharacters so a
 * definition can never smuggle a command into a later, less careful consumer.
 */

import { z } from 'zod';

/**
 * Shell metacharacters that must never appear in a definition's text fields.
 * A query/tag containing one of these is either a mistake or an attempt to
 * turn data into a command somewhere downstream; both are refused at the gate.
 * Note this rejects `;`, `&`, `|`, `` ` ``, `$`, `<`, `>` — ordinary search
 * text for this platform never needs them.
 */
export const SHELL_META_PATTERN = /[;|&`$<>\n\r]/;

/** True when `value` contains a shell metacharacter (see {@link SHELL_META_PATTERN}). */
export function containsShellMeta(value: string): boolean {
  return SHELL_META_PATTERN.test(value);
}

/** A text field screened against shell metacharacters. */
const safeText = z
  .string()
  .refine((v) => !SHELL_META_PATTERN.test(v), 'contains shell metacharacters');

/** An identifier (ids, channel ids): short, word-ish, no metacharacters at all. */
const safeId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, 'invalid identifier');

// ---------------------------------------------------------------- conditions

export const CONDITION_OPERATORS = ['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'in', 'contains', 'exists'] as const;

export type ConditionOperator = (typeof CONDITION_OPERATORS)[number];

/**
 * One comparison, evaluated against a context object (per-image fields for a
 * per-step gate, run totals for a whole-step gate). `value` is plain data —
 * string, number, boolean, null, or a list for `in`/`contains`. There is no
 * expression language beyond this single comparison: no code, no calls.
 * String values are screened for shell metacharacters like every other
 * free-text field in the definition.
 */
const conditionValue = z.union([
  safeText,
  z.number(),
  z.boolean(),
  z.null(),
  z.array(z.union([safeText, z.number(), z.boolean()])),
]);

export const conditionSchema = z
  .object({
    /** Field name in the evaluation context, e.g. `score`, `rating`, `count`. */
    field: z.string().min(1),
    op: z.enum(CONDITION_OPERATORS),
    /** Omitted only for `exists`, which tests presence/truthiness of the field. */
    value: conditionValue.optional(),
  })
  .strict();

export type Condition = z.infer<typeof conditionSchema>;

// ---------------------------------------------------------------- steps

const stepBase = {
  /** Unique within the workflow; appears in the execution record. */
  id: safeId,
  /** When set (and false), the step is recorded as skipped and never runs. */
  when: conditionSchema.optional(),
};

export const savedSearchStepSchema = z
  .object({
    ...stepBase,
    kind: z.literal('saved-search'),
    /** A saved search to run. Mutually exclusive with `query`. */
    searchId: safeId.optional(),
    /** A raw query to run instead of a saved search. */
    query: safeText.optional(),
    /** Restrict to these sources; empty/absent means every known source. */
    sourceIds: z.array(safeId).optional(),
    /** Cap the number of images admitted; absent means unlimited. */
    limit: z.number().int().positive().optional(),
  })
  .strict()
  .refine((s) => (s.searchId === undefined) !== (s.query === undefined), {
    message: 'saved-search needs exactly one of searchId or query',
  });

export type SavedSearchStep = z.infer<typeof savedSearchStepSchema>;

export const filterStepSchema = z
  .object({
    ...stepBase,
    kind: z.literal('filter'),
    /** Tag names to exclude (exact match, case-insensitive). */
    blacklist: z.array(safeText).optional(),
    /** Required rating class. */
    rating: z.enum(['safe', 'questionable', 'explicit']).optional(),
    /** Drop images scoring below this. */
    minScore: z.number().optional(),
    /** True: drop images already downloaded. False: keep only already-downloaded ones. */
    existingDownloaded: z.boolean().optional(),
  })
  .strict();

export type FilterStep = z.infer<typeof filterStepSchema>;

export const DEDUPE_BY = ['md5', 'sha256', 'perceptual'] as const;
export type DedupeBy = (typeof DEDUPE_BY)[number];

export const DEDUPE_POLICIES = ['skip', 'download', 'copy', 'move', 'symlink', 'hardlink'] as const;
export type DedupePolicy = (typeof DEDUPE_POLICIES)[number];

export const dedupeStepSchema = z
  .object({
    ...stepBase,
    kind: z.literal('dedupe'),
    /** Which fingerprint identity defines a duplicate. */
    by: z.enum(DEDUPE_BY),
    /**
     * What to do with an image whose fingerprint is already known:
     * `skip` drops it from the list; every other policy keeps it flowing and
     * records the intended disposition for the port that performs it.
     */
    policy: z.enum(DEDUPE_POLICIES),
  })
  .strict();

export type DedupeStep = z.infer<typeof dedupeStepSchema>;

export const enqueueStepSchema = z
  .object({
    ...stepBase,
    kind: z.literal('enqueue'),
    /** Download profile to enqueue under; the port's default applies when absent. */
    profileId: safeId.optional(),
    priority: z.number().int().optional(),
    /** At most this many images handed to the download port. */
    limit: z.number().int().positive().optional(),
  })
  .strict();

export type EnqueueStep = z.infer<typeof enqueueStepSchema>;

export const metadataStepSchema = z
  .object({
    ...stepBase,
    kind: z.literal('metadata'),
    /** Tags to write onto each surviving image (merged into its tag list). */
    writeTags: z.array(safeText).optional(),
    /** Write/update a sidecar per image. */
    sidecar: z.boolean().optional(),
  })
  .strict();

export type MetadataStep = z.infer<typeof metadataStepSchema>;

export const notifyStepSchema = z
  .object({
    ...stepBase,
    kind: z.literal('notify'),
    /** Restrict delivery to these channels; absent means all configured channels. */
    channelIds: z.array(safeId).optional(),
    /** The event name handed to the notify port, e.g. `workflow.completed`. */
    event: safeText.min(1),
  })
  .strict();

export type NotifyStep = z.infer<typeof notifyStepSchema>;

/** Every step kind the engine knows. Anything else is rejected at validation. */
export const workflowStepSchema = z.discriminatedUnion('kind', [
  savedSearchStepSchema,
  filterStepSchema,
  dedupeStepSchema,
  enqueueStepSchema,
  metadataStepSchema,
  notifyStepSchema,
]);

export type WorkflowStep = z.infer<typeof workflowStepSchema>;

export type StepKind = WorkflowStep['kind'];

// ---------------------------------------------------------------- workflow

export const workflowDefinitionSchema = z
  .object({
    /** Stable workflow id, e.g. `nightly-wallpapers`. */
    id: safeId,
    name: z.string().min(1),
    /** Fail the run on the first step error (default true). */
    continueOnError: z.boolean().optional(),
    steps: z.array(workflowStepSchema).min(1),
  })
  .strict()
  .superRefine((wf, ctx) => {
    const seen = new Set<string>();
    wf.steps.forEach((step, i) => {
      if (seen.has(step.id)) {
        ctx.addIssue({
          code: 'custom',
          message: `duplicate step id "${step.id}"`,
          path: ['steps', i, 'id'],
        });
      }
      seen.add(step.id);
    });
  });

export type WorkflowDefinition = z.infer<typeof workflowDefinitionSchema>;

/**
 * Validate an unknown value as a workflow definition.
 * Throws a zod `ZodError` naming every offending path — callers that want a
 * run record instead of an exception should use {@link parseWorkflowDefinition}.
 */
export function validateWorkflowDefinition(input: unknown): WorkflowDefinition {
  return workflowDefinitionSchema.parse(input);
}

/**
 * Non-throwing validation. On failure the issue messages are returned so the
 * caller can record them against a run (the executor does exactly this).
 */
export function parseWorkflowDefinition(
  input: unknown,
): { ok: true; definition: WorkflowDefinition } | { ok: false; errors: string[] } {
  const result = workflowDefinitionSchema.safeParse(input);
  if (result.success) return { ok: true, definition: result.data };
  return {
    ok: false,
    errors: result.error.issues.map(
      (issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`,
    ),
  };
}
