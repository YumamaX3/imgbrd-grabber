import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import type { NormalizedImage } from '@grabber/domain';
import {
  containsShellMeta,
  evaluateCondition,
  InMemoryExecutionStore,
  parseWorkflowDefinition,
  runWorkflow,
  validateWorkflowDefinition,
  type Condition,
  type DedupeAction,
  type DownloadPort,
  type EnqueueRequest,
  type NotifyPayload,
  type SearchPort,
  type WorkflowPorts,
} from '../src/index.js';

// ---------------------------------------------------------------- fixtures

function image(overrides: Partial<NormalizedImage> = {}): NormalizedImage {
  return {
    key: 'src1:1',
    sourceId: 'src1',
    sourceName: 'Source One',
    id: 1,
    md5: 'md5-1',
    rating: 's',
    score: 50,
    tags: [{ name: 'landscape' }],
    tagsByType: { general: ['landscape'] },
    tokens: {},
    ...overrides,
  };
}

const FIXTURE_IMAGES: NormalizedImage[] = [
  image({ key: 'src1:1', id: 1, md5: 'md5-a', score: 90, rating: 's', tags: [{ name: 'landscape' }] }),
  image({ key: 'src1:2', id: 2, md5: 'md5-a', score: 80, rating: 's', tags: [{ name: 'landscape' }] }), // duplicate md5 of 1
  image({ key: 'src1:3', id: 3, md5: 'md5-b', score: 10, rating: 'e', tags: [{ name: 'nsfw' }] }), // filtered out
  image({ key: 'src1:4', id: 4, md5: 'md5-c', score: 70, rating: 's', tags: [{ name: 'wallpaper' }] }),
];

function fakeSearch(images: NormalizedImage[]): SearchPort {
  return { run: vi.fn(async () => images) };
}

function fakeDownload(result: { queued: number; duplicate: number; skipped: number }): DownloadPort & { calls: EnqueueRequest[] } {
  const calls: EnqueueRequest[] = [];
  return {
    calls,
    async enqueue(request: EnqueueRequest) {
      calls.push(request);
      return result;
    },
  };
}

function fakeNotify() {
  const sent: Array<{ event: string; payload: NotifyPayload }> = [];
  return {
    sent,
    notify(event: string, payload: NotifyPayload) {
      sent.push({ event, payload });
    },
  };
}

class FakeFs {
  actions: DedupeAction[] = [];
  apply(actions: DedupeAction[]): void {
    this.actions.push(...actions);
  }
}

function ports(overrides: Partial<WorkflowPorts> = {}): WorkflowPorts {
  return {
    search: fakeSearch(FIXTURE_IMAGES),
    download: fakeDownload({ queued: 2, duplicate: 0, skipped: 0 }),
    notify: fakeNotify(),
    store: new InMemoryExecutionStore(),
    ...overrides,
  };
}

const MANUAL = { kind: 'manual' as const, actor: 'tester' };

// ---------------------------------------------------------------- happy path

describe('happy path: search -> filter -> dedupe -> enqueue -> notify', () => {
  it('threads images through every step and audits each one', async () => {
    const download = fakeDownload({ queued: 2, duplicate: 0, skipped: 0 });
    const notify = fakeNotify();
    const store = new InMemoryExecutionStore();
    const wf = ports({ download, notify: notify as never, store });

    const record = await runWorkflow(
      {
        id: 'nightly-landscapes',
        name: 'Nightly landscapes',
        steps: [
          { id: 'find', kind: 'saved-search', query: 'landscape' },
          { id: 'clean', kind: 'filter', rating: 'safe', minScore: 40, blacklist: ['nsfw'] },
          { id: 'dedupe', kind: 'dedupe', by: 'md5', policy: 'skip' },
          { id: 'queue', kind: 'enqueue', profileId: 'default', priority: 5 },
          { id: 'tell', kind: 'notify', event: 'workflow.completed' },
        ],
      },
      wf,
      MANUAL,
    );

    expect(record.status).toBe('succeeded');
    expect(record.workflowId).toBe('nightly-landscapes');
    expect(record.steps.map((s) => s.stepId)).toEqual(['find', 'clean', 'dedupe', 'queue', 'tell']);
    expect(record.steps.every((s) => s.status === 'succeeded')).toBe(true);

    // search admitted all 4; filter dropped #3 (explicit, score 10, nsfw);
    // dedupe dropped #2 (same md5 as #1); enqueue received #1 and #4.
    expect(download.calls).toHaveLength(1);
    expect(download.calls[0]?.images.map((i) => i.key)).toEqual(['src1:1', 'src1:4']);
    expect(download.calls[0]?.profileId).toBe('default');
    expect(download.calls[0]?.priority).toBe(5);

    expect(notify.sent).toHaveLength(1);
    expect(notify.sent[0]?.event).toBe('workflow.completed');
    expect(notify.sent[0]?.payload.workflowId).toBe('nightly-landscapes');
    expect(notify.sent[0]?.payload.imageCount).toBe(2);

    // The store ledger carries the same audit.
    const runs = await store.listRuns('nightly-landscapes');
    expect(runs).toHaveLength(1);
    expect(runs[0]?.status).toBe('succeeded');
    expect(runs[0]?.steps).toHaveLength(5);
    expect(runs[0]?.finishedAt).not.toBeNull();
  });

  it('treats a scheduled trigger exactly like a manual one', async () => {
    const record = await runWorkflow(
      {
        id: 'scheduled-one',
        name: 'Scheduled one',
        steps: [{ id: 'find', kind: 'saved-search', searchId: 'saved-1' }],
      },
      ports(),
      { kind: 'scheduled', actor: 'scheduler' },
    );
    expect(record.status).toBe('succeeded');
    expect(record.trigger.kind).toBe('scheduled');
    expect(record.trigger.actor).toBe('scheduler');
  });

  it('applies sourceIds and limit at the search step', async () => {
    const mixed = [
      image({ key: 'a:1', sourceId: 'a', id: 1 }),
      image({ key: 'b:1', sourceId: 'b', id: 1 }),
      image({ key: 'a:2', sourceId: 'a', id: 2 }),
    ];
    const record = await runWorkflow(
      {
        id: 'scoped',
        name: 'Scoped',
        steps: [
          { id: 'find', kind: 'saved-search', query: 'x', sourceIds: ['a'], limit: 1 },
          { id: 'queue', kind: 'enqueue' },
        ],
      },
      ports({ search: fakeSearch(mixed), download: fakeDownload({ queued: 1, duplicate: 0, skipped: 0 }) }),
      MANUAL,
    );
    expect(record.status).toBe('succeeded');
    const find = record.steps.find((s) => s.stepId === 'find');
    expect(find?.counts.found).toBe(3);
    expect(find?.counts.admitted).toBe(1);
  });
});

// ------------------------------------------------------------- failure path

describe('failure handling', () => {
  it('marks the run failed and stops when the download port throws', async () => {
    const notify = fakeNotify();
    const record = await runWorkflow(
      {
        id: 'will-fail',
        name: 'Will fail',
        steps: [
          { id: 'find', kind: 'saved-search', query: 'x' },
          { id: 'queue', kind: 'enqueue' },
          { id: 'tell', kind: 'notify', event: 'workflow.completed' },
        ],
      },
      ports({
        download: {
          enqueue: async () => {
            throw new Error('queue exploded');
          },
        },
        notify: notify as never,
      }),
      MANUAL,
    );

    expect(record.status).toBe('failed');
    expect(record.error).toContain('queue exploded');
    expect(record.steps.map((s) => [s.stepId, s.status])).toEqual([
      ['find', 'succeeded'],
      ['queue', 'failed'],
      ['tell', 'skipped'],
    ]);
    const failedStep = record.steps.find((s) => s.stepId === 'queue');
    expect(failedStep?.error).toContain('queue exploded');
    expect(notify.sent).toHaveLength(0);
  });

  it('continueOnError runs later steps but still fails the run overall', async () => {
    const record = await runWorkflow(
      {
        id: 'lenient',
        name: 'Lenient',
        continueOnError: true,
        steps: [
          { id: 'find', kind: 'saved-search', query: 'x' },
          { id: 'queue', kind: 'enqueue' },
          { id: 'tell', kind: 'notify', event: 'workflow.completed' },
        ],
      },
      ports({
        download: {
          enqueue: async () => {
            throw new Error('queue exploded');
          },
        },
      }),
      MANUAL,
    );
    expect(record.status).toBe('failed');
    expect(record.steps.map((s) => s.status)).toEqual(['succeeded', 'failed', 'succeeded']);
  });

  it('never throws, even when the store itself throws', async () => {
    const brokenStore = {
      createRun: () => {
        throw new Error('store down');
      },
      appendStep: () => {
        throw new Error('store down');
      },
      finishRun: () => {
        throw new Error('store down');
      },
      listRuns: () => [],
    };
    const record = await runWorkflow(
      {
        id: 'durable-record',
        name: 'Durable record',
        steps: [{ id: 'find', kind: 'saved-search', query: 'x' }],
      },
      ports({ store: brokenStore }),
      MANUAL,
    );
    expect(record.status).toBe('succeeded');
    expect(record.steps).toHaveLength(1);
  });

  it('folds an invalid definition into a failed record instead of throwing', async () => {
    const record = await runWorkflow(
      { id: 'broken', name: 'Broken', steps: [{ id: 'x', kind: 'shell', command: 'rm -rf /' }] },
      ports(),
      MANUAL,
    );
    expect(record.status).toBe('failed');
    expect(record.steps).toHaveLength(0);
    expect(record.error).toContain('invalid');
  });
});

// --------------------------------------------------------------------- dedupe

describe('dedupe policies', () => {
  const dupes = [
    image({ key: 'src1:1', id: 1, md5: 'same' }),
    image({ key: 'src1:2', id: 2, md5: 'same' }),
    image({ key: 'src1:3', id: 3, md5: 'other' }),
  ];

  it('skip drops later duplicates and keeps the first', async () => {
    const download = fakeDownload({ queued: 2, duplicate: 0, skipped: 0 });
    const record = await runWorkflow(
      {
        id: 'dedupe-skip',
        name: 'Dedupe skip',
        steps: [
          { id: 'find', kind: 'saved-search', query: 'x' },
          { id: 'dd', kind: 'dedupe', by: 'md5', policy: 'skip' },
          { id: 'q', kind: 'enqueue' },
        ],
      },
      ports({ search: fakeSearch(dupes), download }),
      MANUAL,
    );
    expect(record.status).toBe('succeeded');
    expect(download.calls[0]?.images.map((i) => i.key)).toEqual(['src1:1', 'src1:3']);
    const dd = record.steps.find((s) => s.stepId === 'dd');
    expect(dd?.counts.duplicates).toBe(1);
    expect(dd?.counts.skipped).toBe(1);
  });

  it('non-skip policies keep duplicates flowing and hand actions to the fs port', async () => {
    const fs = new FakeFs();
    const download = fakeDownload({ queued: 3, duplicate: 0, skipped: 0 });
    const record = await runWorkflow(
      {
        id: 'dedupe-hardlink',
        name: 'Dedupe hardlink',
        steps: [
          { id: 'find', kind: 'saved-search', query: 'x' },
          { id: 'dd', kind: 'dedupe', by: 'md5', policy: 'hardlink' },
          { id: 'q', kind: 'enqueue' },
        ],
      },
      ports({ search: fakeSearch(dupes), download, fileSystem: fs }),
      MANUAL,
    );
    expect(record.status).toBe('succeeded');
    expect(download.calls[0]?.images).toHaveLength(3);
    expect(fs.actions).toHaveLength(1);
    expect(fs.actions[0]?.image.key).toBe('src1:2');
    expect(fs.actions[0]?.policy).toBe('hardlink');
    expect(fs.actions[0]?.fingerprint).toBe('same');
    const dd = record.steps.find((s) => s.stepId === 'dd');
    expect(dd?.counts.actions).toBe(1);
    expect(dd?.counts.skipped).toBe(0);
  });

  it('matches sha256 and perceptual fingerprints from tokens', async () => {
    const tokenDupes = [
      image({ key: 'src1:1', id: 1, tokens: { sha256: 'abc', perceptualHash: 'ph-1' } }),
      image({ key: 'src1:2', id: 2, tokens: { sha256: 'abc', perceptualHash: 'ph-1' } }),
    ];
    for (const by of ['sha256', 'perceptual'] as const) {
      const record = await runWorkflow(
        {
          id: `dedupe-${by}`,
          name: `Dedupe ${by}`,
          steps: [
            { id: 'find', kind: 'saved-search', query: 'x' },
            { id: 'dd', kind: 'dedupe', by, policy: 'skip' },
          ],
        },
        ports({ search: fakeSearch(tokenDupes) }),
        MANUAL,
      );
      const dd = record.steps.find((s) => s.stepId === 'dd');
      expect(dd?.counts.duplicates).toBe(1);
    }
  });

  it('consult isKnownFingerprint for host-known duplicates', async () => {
    const download = fakeDownload({ queued: 0, duplicate: 0, skipped: 0 });
    const record = await runWorkflow(
      {
        id: 'dedupe-known',
        name: 'Dedupe known',
        steps: [
          { id: 'find', kind: 'saved-search', query: 'x' },
          { id: 'dd', kind: 'dedupe', by: 'md5', policy: 'skip' },
          { id: 'q', kind: 'enqueue' },
        ],
      },
      ports({ search: fakeSearch(dupes), download }),
      MANUAL,
      { isKnownFingerprint: async (_by, value) => value === 'other' },
    );
    expect(record.status).toBe('succeeded');
    // src1:3 (md5 'other') is host-known and skipped; src1:1 kept, src1:2 in-list dup.
    expect(download.calls[0]?.images.map((i) => i.key)).toEqual(['src1:1']);
  });
});

// ------------------------------------------------------------------ conditions

describe('condition evaluation', () => {
  const ctx = { count: 3, rating: 'safe', score: 42, tags: ['a', 'b'] };

  it('compares numbers, strings, membership and presence', () => {
    expect(evaluateCondition({ field: 'count', op: 'gte', value: 3 }, ctx)).toBe(true);
    expect(evaluateCondition({ field: 'count', op: 'gt', value: 3 }, ctx)).toBe(false);
    expect(evaluateCondition({ field: 'rating', op: 'eq', value: 'safe' }, ctx)).toBe(true);
    expect(evaluateCondition({ field: 'rating', op: 'ne', value: 'safe' }, ctx)).toBe(false);
    expect(evaluateCondition({ field: 'score', op: 'in', value: [1, 42, 9] }, ctx)).toBe(true);
    expect(evaluateCondition({ field: 'tags', op: 'contains', value: 'b' }, ctx)).toBe(true);
    expect(evaluateCondition({ field: 'rating', op: 'contains', value: 'af' }, ctx)).toBe(true);
    expect(evaluateCondition({ field: 'count', op: 'exists' }, ctx)).toBe(true);
    expect(evaluateCondition({ field: 'missing', op: 'exists' }, ctx)).toBe(false);
    expect(evaluateCondition({ field: 'missing', op: 'eq', value: 1 }, ctx)).toBe(false);
  });

  it('skips a step whose when-condition is false and runs it when true', async () => {
    const download = fakeDownload({ queued: 4, duplicate: 0, skipped: 0 });
    const record = await runWorkflow(
      {
        id: 'conditional',
        name: 'Conditional',
        steps: [
          { id: 'find', kind: 'saved-search', query: 'x' },
          {
            id: 'only-many',
            kind: 'enqueue',
            when: { field: 'count', op: 'gt', value: 100 },
          },
          {
            id: 'always',
            kind: 'enqueue',
            when: { field: 'count', op: 'gte', value: 1 },
          },
        ],
      },
      ports({ download }),
      MANUAL,
    );
    expect(record.status).toBe('succeeded');
    expect(record.steps.map((s) => [s.stepId, s.status])).toEqual([
      ['find', 'succeeded'],
      ['only-many', 'skipped'],
      ['always', 'succeeded'],
    ]);
    expect(download.calls).toHaveLength(1);
  });

  it('reads earlier step totals in later conditions', async () => {
    const record = await runWorkflow(
      {
        id: 'totals',
        name: 'Totals',
        steps: [
          { id: 'find', kind: 'saved-search', query: 'x' },
          { id: 'clean', kind: 'filter', rating: 'safe' },
          {
            id: 'tell',
            kind: 'notify',
            event: 'workflow.completed',
            when: { field: 'clean.kept', op: 'gte', value: 1 },
          },
        ],
      },
      ports(),
      MANUAL,
    );
    expect(record.status).toBe('succeeded');
    const tell = record.steps.find((s) => s.stepId === 'tell');
    expect(tell?.status).toBe('succeeded');
  });
});

// ------------------------------------------------------------------ validation

describe('definition validation', () => {
  it('rejects an unknown step kind', () => {
    const result = parseWorkflowDefinition({
      id: 'bad-kind',
      name: 'Bad kind',
      steps: [{ id: 'x', kind: 'shell', command: 'rm -rf /' }],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.join(' ')).toContain('kind');
    }
    expect(() =>
      validateWorkflowDefinition({
        id: 'bad-kind',
        name: 'Bad kind',
        steps: [{ id: 'x', kind: 'shell', command: 'rm -rf /' }],
      }),
    ).toThrow();
  });

  it('rejects shell-like strings in queries, tags and events', () => {
    const shellQueries = ['landscape; rm -rf /', 'a && b', 'x | cat /etc/passwd', '$(whoami)', 'x`id`'];
    for (const query of shellQueries) {
      expect(containsShellMeta(query)).toBe(true);
      const result = parseWorkflowDefinition({
        id: 'shellish',
        name: 'Shellish',
        steps: [{ id: 'find', kind: 'saved-search', query }],
      });
      expect(result.ok).toBe(false);
    }
    expect(containsShellMeta('plain landscape wallpaper')).toBe(false);

    const badTag = parseWorkflowDefinition({
      id: 'bad-tag',
      name: 'Bad tag',
      steps: [{ id: 'f', kind: 'filter', blacklist: ['x; rm -rf /'] }],
    });
    expect(badTag.ok).toBe(false);

    const badEvent = parseWorkflowDefinition({
      id: 'bad-event',
      name: 'Bad event',
      steps: [{ id: 'n', kind: 'notify', event: 'done; rm -rf /' }],
    });
    expect(badEvent.ok).toBe(false);
  });

  it('rejects unknown keys, both-or-neither search targets, and duplicate step ids', () => {
    const strict = parseWorkflowDefinition({
      id: 'strict-keys',
      name: 'Strict keys',
      steps: [{ id: 'q', kind: 'enqueue', command: 'ls' }],
    });
    expect(strict.ok).toBe(false);

    const both = parseWorkflowDefinition({
      id: 'both',
      name: 'Both',
      steps: [{ id: 'find', kind: 'saved-search', searchId: 's1', query: 'x' }],
    });
    expect(both.ok).toBe(false);

    const neither = parseWorkflowDefinition({
      id: 'neither',
      name: 'Neither',
      steps: [{ id: 'find', kind: 'saved-search' }],
    });
    expect(neither.ok).toBe(false);

    const dup = parseWorkflowDefinition({
      id: 'dup-steps',
      name: 'Dup steps',
      steps: [
        { id: 'same', kind: 'enqueue' },
        { id: 'same', kind: 'notify', event: 'x' },
      ],
    });
    expect(dup.ok).toBe(false);
    if (!dup.ok) expect(dup.errors.join(' ')).toContain('duplicate step id');
  });

  it('accepts a complete valid definition', () => {
    const result = parseWorkflowDefinition({
      id: 'valid',
      name: 'Valid',
      steps: [
        { id: 'find', kind: 'saved-search', searchId: 'saved-1', sourceIds: ['src1'] },
        { id: 'f', kind: 'filter', blacklist: ['nsfw'], rating: 'safe', minScore: 10, existingDownloaded: true },
        { id: 'd', kind: 'dedupe', by: 'md5', policy: 'skip' },
        { id: 'q', kind: 'enqueue', profileId: 'p1', priority: 3, limit: 50 },
        { id: 'm', kind: 'metadata', writeTags: ['auto'], sidecar: true },
        { id: 'n', kind: 'notify', channelIds: ['c1'], event: 'workflow.completed' },
      ],
    });
    expect(result.ok).toBe(true);
  });
});

// ------------------------------------------------------------------------ meta

describe('source hygiene', () => {
  const srcDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');

  it('imports no shell or eval machinery in package sources', () => {
    for (const file of ['definition.ts', 'ports.ts', 'executor.ts', 'index.ts']) {
      const source = readFileSync(join(srcDir, file), 'utf8');
      expect(source).not.toContain('child_process');
      expect(source).not.toContain('node:child_process');
      expect(source).not.toContain('eval(');
      expect(source).not.toContain('new Function');
      expect(source).not.toContain('Function(');
    }
  });
});
