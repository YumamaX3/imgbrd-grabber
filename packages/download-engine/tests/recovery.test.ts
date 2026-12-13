import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { JobState, JobView } from '@grabber/domain';
import { canTransition } from '@grabber/domain';
import type { AttemptOutcome, FileHandle, FileReader, JobFilter } from '../src/ports.js';
import {
  INTERRUPTED_ERROR,
  recoverInterruptedJobs,
  type RecoverableJob,
  type RecoveryFileEntry,
  type RecoveryJobPatch,
  type RecoveryJobStore,
} from '../src/recovery.js';

const NOW = Date.parse('2026-12-13T12:00:00.000Z');
const ISO = (ms: number): string => new Date(ms).toISOString();

let seq = 0;
function job(overrides: Partial<RecoverableJob> & Pick<RecoverableJob, 'state'>): RecoverableJob {
  seq += 1;
  return {
    id: seq,
    sourceId: 'src1',
    imageKey: null,
    fileUrl: null,
    targetPath: null,
    bytesTotal: null,
    bytesDone: 0,
    speedBps: null,
    attempt: 1,
    maxAttempts: 5,
    priority: 0,
    error: null,
    createdAt: ISO(NOW - 3_600_000),
    startedAt: ISO(NOW - 3_600_000),
    finishedAt: null,
    leaseOwner: 'dead-worker',
    leaseExpiresAt: ISO(NOW - 10_000),
    partPath: null,
    ...overrides,
  };
}

class MemoryRecoveryStore implements RecoveryJobStore {
  readonly jobs = new Map<number, RecoverableJob>();
  readonly attempts: Array<{ id: number; outcome: AttemptOutcome }> = [];
  readonly transitions: Array<{ id: number; to: JobState; patch: RecoveryJobPatch | undefined }> = [];

  seed(j: RecoverableJob): RecoverableJob {
    this.jobs.set(j.id, j);
    return j;
  }

  async list(filter: JobFilter = {}): Promise<RecoverableJob[]> {
    const states = filter.state === undefined ? null : Array.isArray(filter.state) ? filter.state : [filter.state];
    return [...this.jobs.values()].filter((j) => states === null || states.includes(j.state));
  }

  async get(id: number): Promise<RecoverableJob | null> {
    return this.jobs.get(id) ?? null;
  }

  async transition(id: number, to: JobState, patch: RecoveryJobPatch = {}): Promise<RecoverableJob> {
    const current = this.jobs.get(id);
    if (current === undefined) throw new Error(`no job ${id}`);
    // The durable adapter enforces the domain machine; so does this fake.
    if (!canTransition(current.state, to)) throw new Error(`illegal ${current.state} -> ${to}`);
    this.transitions.push({ id, to, patch });
    const next: RecoverableJob = { ...current, ...patch, state: to };
    this.jobs.set(id, next);
    return next;
  }

  async recordAttempt(id: number, outcome: AttemptOutcome): Promise<void> {
    this.attempts.push({ id, outcome });
  }
}

/** FileSystemPort fake over an in-memory file table (no real disk). */
class MemoryFs {
  readonly files = new Map<string, { content: Uint8Array; mtimeMs: number }>();
  readonly deleted: string[] = [];
  private readonly handle: FileHandle = {
    write: async () => undefined,
    sync: async () => undefined,
    close: async () => undefined,
  };
  private readonly reader: FileReader = {
    chunks: async function* () {
      // not exercised by recovery
    },
    close: async () => undefined,
  };

  put(filePath: string, content: Uint8Array | string, mtimeMs: number): void {
    const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : content;
    this.files.set(filePath, { content: bytes, mtimeMs });
  }

  openWrite(): Promise<FileHandle> {
    return Promise.resolve(this.handle);
  }

  openRead(): Promise<FileReader> {
    return Promise.resolve(this.reader);
  }

  async stat(filePath: string): Promise<{ size: number; isFile: boolean } | null> {
    const f = this.files.get(filePath);
    return f === undefined ? null : { size: f.content.byteLength, isFile: true };
  }

  rename(): Promise<void> {
    return Promise.resolve();
  }

  async delete(filePath: string): Promise<void> {
    this.deleted.push(filePath);
    this.files.delete(filePath);
  }

  freeSpace(): Promise<number> {
    return Promise.resolve(0);
  }

  async list(dir: string): Promise<RecoveryFileEntry[]> {
    const prefix = dir.endsWith('/') || dir.endsWith('\\') ? dir : `${dir}/`;
    const entries: RecoveryFileEntry[] = [];
    for (const [p, f] of this.files) {
      if (!p.startsWith(prefix)) continue;
      const rest = p.slice(prefix.length);
      if (rest.includes('/') || rest.includes('\\')) continue;
      entries.push({ path: p, size: f.content.byteLength, mtimeMs: f.mtimeMs, isFile: true });
    }
    return entries;
  }
}

const opts = { leaseTimeoutMs: 30_000, now: () => NOW };

describe('recoverInterruptedJobs', () => {
  it('requeues an expired-lease downloading job with its lease cleared', async () => {
    const store = new MemoryRecoveryStore();
    const fsPort = new MemoryFs();
    const j = store.seed(job({ state: 'downloading' }));

    const report = await recoverInterruptedJobs(store, fsPort, opts);

    expect(report).toEqual({ requeued: 1, cleanedParts: 0, completed: 0, failed: 0 });
    const after = store.jobs.get(j.id);
    expect(after?.state).toBe('queued');
    expect(after?.leaseOwner).toBeNull();
    expect(after?.leaseExpiresAt).toBeNull();
    expect(after?.error).toBe(INTERRUPTED_ERROR);
    expect(after?.startedAt).toBeNull();
    expect(after?.attempt).toBe(1); // claim counted it; recovery does not double-count
    expect(store.attempts).toEqual([
      { id: j.id, outcome: { ok: false, at: ISO(NOW), error: INTERRUPTED_ERROR, bytesDone: 0 } },
    ]);
  });

  it('leaves a job with a fresh lease alone', async () => {
    const store = new MemoryRecoveryStore();
    const fsPort = new MemoryFs();
    const j = store.seed(job({ state: 'resolving', leaseExpiresAt: ISO(NOW + 60_000) }));

    const report = await recoverInterruptedJobs(store, fsPort, opts);

    expect(report).toEqual({ requeued: 0, cleanedParts: 0, completed: 0, failed: 0 });
    expect(store.jobs.get(j.id)?.state).toBe('resolving');
    expect(store.attempts).toHaveLength(0);
    expect(store.transitions).toHaveLength(0);
  });

  it('requeues every working state through only legal transitions', async () => {
    const store = new MemoryRecoveryStore();
    const fsPort = new MemoryFs();
    const states: JobState[] = ['resolving', 'downloading', 'verifying', 'processing'];
    // processing without a matching target requeues rather than completing.
    for (const state of states) store.seed(job({ state }));

    const report = await recoverInterruptedJobs(store, fsPort, opts);

    expect(report.requeued).toBe(4);
    for (const row of store.jobs.values()) expect(row.state).toBe('queued');
    // Every hop the fake accepted was legal; assert the path shape explicitly.
    const hops = store.transitions.map((t) => t.to);
    expect(hops).toEqual(states.flatMap(() => ['failed', 'queued']));
  });

  it('fails a job whose attempt budget is exhausted instead of requeueing', async () => {
    const store = new MemoryRecoveryStore();
    const fsPort = new MemoryFs();
    const j = store.seed(job({ state: 'verifying', attempt: 5, maxAttempts: 5 }));

    const report = await recoverInterruptedJobs(store, fsPort, opts);

    expect(report).toEqual({ requeued: 0, cleanedParts: 0, completed: 0, failed: 1 });
    const after = store.jobs.get(j.id);
    expect(after?.state).toBe('failed');
    expect(after?.finishedAt).toBe(ISO(NOW));
    expect(after?.leaseOwner).toBeNull();
    expect(after?.leaseExpiresAt).toBeNull();
  });

  it('reconciles a processing job whose verified target is present to completed', async () => {
    const store = new MemoryRecoveryStore();
    const fsPort = new MemoryFs();
    const target = 'C:/lib/pic.jpg';
    fsPort.put(target, '12345', NOW - 5_000);
    const j = store.seed(
      job({ state: 'processing', targetPath: target, bytesTotal: 5, bytesDone: 5 }),
    );

    const report = await recoverInterruptedJobs(store, fsPort, opts);

    expect(report).toEqual({ requeued: 0, cleanedParts: 0, completed: 1, failed: 0 });
    const after = store.jobs.get(j.id);
    expect(after?.state).toBe('completed');
    expect(after?.finishedAt).toBe(ISO(NOW));
    expect(after?.leaseOwner).toBeNull();
    expect(after?.leaseExpiresAt).toBeNull();
    expect(store.attempts[0]?.outcome.ok).toBe(true);
  });

  it('requeues a processing job whose target size does not match bytesTotal', async () => {
    const store = new MemoryRecoveryStore();
    const fsPort = new MemoryFs();
    const target = 'C:/lib/truncated.jpg';
    fsPort.put(target, '123', NOW - 5_000);
    const j = store.seed(
      job({ state: 'processing', targetPath: target, bytesTotal: 999, bytesDone: 999 }),
    );

    const report = await recoverInterruptedJobs(store, fsPort, opts);

    expect(report.requeued).toBe(1);
    expect(report.completed).toBe(0);
    expect(store.jobs.get(j.id)?.state).toBe('queued');
  });

  it('does not complete-record a verifying job merely because its target exists', async () => {
    const store = new MemoryRecoveryStore();
    const fsPort = new MemoryFs();
    const target = 'C:/lib/early.jpg';
    fsPort.put(target, '12345', NOW - 5_000);
    const j = store.seed(job({ state: 'verifying', targetPath: target, bytesTotal: 5 }));

    const report = await recoverInterruptedJobs(store, fsPort, opts);

    expect(report.completed).toBe(0);
    expect(report.requeued).toBe(1);
    expect(store.jobs.get(j.id)?.state).toBe('queued');
  });

  it('cleans stale .part files but keeps fresh ones', async () => {
    const store = new MemoryRecoveryStore();
    const fsPort = new MemoryFs();
    const dir = 'C:/lib';
    fsPort.put(`${dir}/old.jpg.part`, 'partial', NOW - 120_000);
    fsPort.put(`${dir}/fresh.jpg.part`, 'partial', NOW - 1_000);
    fsPort.put(`${dir}/keep.jpg`, 'done', NOW - 120_000);
    store.seed(job({ state: 'downloading', targetPath: `${dir}/old.jpg` }));

    const report = await recoverInterruptedJobs(store, fsPort, opts);

    expect(report.cleanedParts).toBe(1);
    expect(fsPort.files.has(`${dir}/old.jpg.part`)).toBe(false);
    expect(fsPort.files.has(`${dir}/fresh.jpg.part`)).toBe(true);
    expect(fsPort.files.has(`${dir}/keep.jpg`)).toBe(true);
    expect(fsPort.deleted).toEqual([`${dir}/old.jpg.part`]);
  });

  it('sweeps orphan part dirs passed via options', async () => {
    const store = new MemoryRecoveryStore();
    const fsPort = new MemoryFs();
    fsPort.put('D:/orphans/lost.part', 'x', NOW - 999_999);

    const report = await recoverInterruptedJobs(store, fsPort, { ...opts, partDirs: ['D:/orphans'] });

    expect(report.cleanedParts).toBe(1);
    expect(fsPort.files.has('D:/orphans/lost.part')).toBe(false);
  });

  it('treats a null lease on a working job as stale', async () => {
    const store = new MemoryRecoveryStore();
    const fsPort = new MemoryFs();
    const j = store.seed(job({ state: 'resolving', leaseOwner: null, leaseExpiresAt: null }));

    const report = await recoverInterruptedJobs(store, fsPort, opts);

    expect(report.requeued).toBe(1);
    expect(store.jobs.get(j.id)?.state).toBe('queued');
  });

  it('ignores terminal and queued jobs entirely', async () => {
    const store = new MemoryRecoveryStore();
    const fsPort = new MemoryFs();
    store.seed(job({ state: 'completed' }));
    store.seed(job({ state: 'queued' }));
    store.seed(job({ state: 'paused' }));

    const report = await recoverInterruptedJobs(store, fsPort, opts);

    expect(report).toEqual({ requeued: 0, cleanedParts: 0, completed: 0, failed: 0 });
    expect(store.attempts).toHaveLength(0);
  });
});

describe('recoverInterruptedJobs on the real disk', () => {
  const dirs: string[] = [];

  afterEach(async () => {
    for (const d of dirs.splice(0)) await fs.rm(d, { recursive: true, force: true });
  });

  it('removes a stale .part from a temp dir and keeps a fresh one', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'grabber-recovery-'));
    dirs.push(dir);
    const stale = path.join(dir, 'stale.jpg.part');
    const fresh = path.join(dir, 'fresh.jpg.part');
    await fs.writeFile(stale, 'partial');
    await fs.writeFile(fresh, 'partial');
    const longAgo = new Date(NOW - 600_000);
    await fs.utimes(stale, longAgo, longAgo);
    const soonAgo = new Date(NOW - 1_000);
    await fs.utimes(fresh, soonAgo, soonAgo);

    const store = new MemoryRecoveryStore();
    store.seed(job({ state: 'downloading', targetPath: path.join(dir, 'stale.jpg') }));

    const diskFs = new DiskRecoveryFs();
    const report = await recoverInterruptedJobs(store, diskFs, opts);

    expect(report.cleanedParts).toBe(1);
    await expect(fs.stat(stale)).rejects.toThrow();
    await expect(fs.stat(fresh)).resolves.toBeTruthy();
  });
});

/** Minimal real-disk RecoveryFileSystemPort for the temp-dir test. */
class DiskRecoveryFs {
  async openWrite(): Promise<FileHandle> {
    throw new Error('not used by recovery');
  }
  async openRead(): Promise<FileReader> {
    throw new Error('not used by recovery');
  }
  async stat(filePath: string): Promise<{ size: number; isFile: boolean } | null> {
    try {
      const s = await fs.stat(filePath);
      return { size: s.size, isFile: s.isFile() };
    } catch {
      return null;
    }
  }
  rename(): Promise<void> {
    return Promise.resolve();
  }
  async delete(filePath: string): Promise<void> {
    await fs.rm(filePath, { force: true });
  }
  freeSpace(): Promise<number> {
    return Promise.resolve(0);
  }
  async list(dir: string): Promise<RecoveryFileEntry[]> {
    const names = await fs.readdir(dir);
    const entries: RecoveryFileEntry[] = [];
    for (const name of names) {
      const full = path.join(dir, name);
      const s = await fs.stat(full);
      entries.push({ path: full, size: s.size, mtimeMs: s.mtimeMs, isFile: s.isFile() });
    }
    return entries;
  }
}

// JobView import is re-exported through the factory type only; keep linters quiet.
export type { JobView };
