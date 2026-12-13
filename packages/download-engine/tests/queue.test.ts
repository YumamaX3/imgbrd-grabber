import { describe, expect, it } from 'vitest';
import type { JobView } from '@grabber/domain';
import { DownloadQueue, type DownloadContext, type DownloadOutcome } from '../src/queue.js';
import { MemoryJobStore, makeJob } from './helpers/memory-store.js';
import { RecordingSink } from './helpers/disk.js';

function fakeDownload(delayMs: number, failFor?: (ctx: DownloadContext) => Error | null) {
  let running = 0;
  let peak = 0;
  const perSource = new Map<string, number>();
  let peakPerSource = 0;
  const started: number[] = [];
  const download = async (ctx: DownloadContext): Promise<DownloadOutcome> => {
    started.push(ctx.job.id);
    running += 1;
    peak = Math.max(peak, running);
    const source = ctx.job.sourceId ?? '_';
    const now = (perSource.get(source) ?? 0) + 1;
    perSource.set(source, now);
    peakPerSource = Math.max(peakPerSource, now);
    ctx.onProgress(50, 100);
    await new Promise<void>((resolve) => setTimeout(resolve, delayMs));
    ctx.onProgress(100, 100);
    running -= 1;
    perSource.set(source, (perSource.get(source) ?? 1) - 1);
    const failure = failFor?.(ctx);
    if (failure) throw failure;
    return { bytesTotal: 100, md5: 'md5', sha256: 'sha256' };
  };
  return {
    download,
    started,
    get peak() {
      return peak;
    },
    get peakPerSource() {
      return peakPerSource;
    },
  };
}

function seedJobs(store: MemoryJobStore, count: number, sourceId = 'src-a'): JobView[] {
  return Array.from({ length: count }, () => store.seed(makeJob({ sourceId, state: 'queued' })));
}

describe('DownloadQueue', () => {
  it('runs jobs to completion within the global cap', async () => {
    const store = new MemoryJobStore();
    const sink = new RecordingSink();
    const fake = fakeDownload(20);
    const queue = new DownloadQueue({ store, events: sink, download: fake.download, globalConcurrency: 2, perSourceConcurrency: 5, pollIntervalMs: 5 });
    const jobs = seedJobs(store, 6);
    queue.enqueue({ jobIds: jobs.map((j) => j.id) });

    const running = queue.start();
    await sink.waitForCount('job.completed', 6);
    await queue.stop();
    await running;

    for (const job of jobs) expect(store.jobs.get(job.id)?.state).toBe('completed');
    expect(fake.peak).toBeLessThanOrEqual(2);
    expect(store.faults).toEqual([]);
    const progress = sink.named('job.progress');
    expect(progress.length).toBeGreaterThan(0);
    for (const payload of progress) {
      expect(payload).toBeTypeOf('object');
      if (payload === null || typeof payload !== 'object' || !('speedBps' in payload)) continue;
      expect(typeof payload.speedBps).toBe('number');
    }
  });

  it('respects the per-source cap', async () => {
    const store = new MemoryJobStore();
    const sink = new RecordingSink();
    const fake = fakeDownload(15);
    const queue = new DownloadQueue({ store, events: sink, download: fake.download, globalConcurrency: 8, perSourceConcurrency: 1, pollIntervalMs: 5 });
    queue.enqueue({ jobIds: seedJobs(store, 4, 'one-source').map((j) => j.id) });

    const running = queue.start();
    await sink.waitForCount('job.completed', 4);
    await queue.stop();
    await running;

    expect(fake.peakPerSource).toBe(1);
    expect(store.faults).toEqual([]);
  });

  it('retries a failed job with backoff, then completes', async () => {
    const store = new MemoryJobStore();
    const sink = new RecordingSink();
    let calls = 0;
    const fake = fakeDownload(5, () => (++calls === 1 ? Object.assign(new Error('flaky'), { retryAfterMs: 0 }) : null));
    const queue = new DownloadQueue({
      store,
      events: sink,
      download: fake.download,
      globalConcurrency: 1,
      perSourceConcurrency: 1,
      pollIntervalMs: 5,
      retry: { maxAttempts: 3, baseDelayMs: 5, maxDelayMs: 20, random: () => 0.5 },
    });
    const [job] = seedJobs(store, 1);
    queue.enqueue({ jobIds: [job!.id] });

    const running = queue.start();
    await sink.waitForCount('job.completed', 1);
    await queue.stop();
    await running;

    expect(store.jobs.get(job!.id)?.state).toBe('completed');
    expect(sink.named('job.retry')).toHaveLength(1);
    expect(store.attempts.filter((a) => !a.outcome.ok)).toHaveLength(1);
    expect(store.faults).toEqual([]);
  });

  it('fails a job once attempts are exhausted', async () => {
    const store = new MemoryJobStore();
    const sink = new RecordingSink();
    const fake = fakeDownload(5, () => new Error('always'));
    const queue = new DownloadQueue({
      store,
      events: sink,
      download: fake.download,
      globalConcurrency: 1,
      perSourceConcurrency: 1,
      pollIntervalMs: 5,
      retry: { maxAttempts: 2, baseDelayMs: 1, maxDelayMs: 2, random: () => 0 },
    });
    const [job] = seedJobs(store, 1, 'doomed');
    queue.enqueue({ jobIds: [job!.id] });

    const running = queue.start();
    await sink.waitForCount('job.failed', 1);
    await queue.stop();
    await running;

    expect(store.jobs.get(job!.id)?.state).toBe('failed');
  });

  it('cancels mid-flight and marks the job cancelled', async () => {
    const store = new MemoryJobStore();
    const sink = new RecordingSink();
    const started = Promise.withResolvers<void>();
    const download = async (ctx: DownloadContext): Promise<DownloadOutcome> => {
      ctx.onProgress(10, 100);
      started.resolve();
      await new Promise<void>((_, reject) => {
        ctx.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
      });
      return { bytesTotal: 100, md5: 'm', sha256: 's' };
    };
    const queue = new DownloadQueue({ store, events: sink, download, globalConcurrency: 1, perSourceConcurrency: 1, pollIntervalMs: 5 });
    const [job] = seedJobs(store, 1);
    queue.enqueue({ jobIds: [job!.id] });

    const running = queue.start();
    await started.promise;
    await queue.cancel(job!.id);
    await sink.waitForCount('job.cancelled', 1);
    await queue.stop();
    await running;

    expect(store.jobs.get(job!.id)?.state).toBe('cancelled');
  });

  it('pauses claiming and resumes', async () => {
    const store = new MemoryJobStore();
    const sink = new RecordingSink();
    const fake = fakeDownload(15);
    const queue = new DownloadQueue({ store, events: sink, download: fake.download, globalConcurrency: 1, perSourceConcurrency: 1, pollIntervalMs: 5 });
    const jobs = seedJobs(store, 3);
    queue.enqueue({ jobIds: jobs.map((j) => j.id) });
    const running = queue.start();
    await sink.waitForCount('job.started', 1);
    queue.pause();
    await sink.waitForCount('job.completed', 1);
    const startedWhilePaused = fake.started.length;
    queue.resume();
    await sink.waitForCount('job.completed', 3);
    await queue.stop();
    await running;

    expect(startedWhilePaused).toBe(1);
    expect(jobs.every((j) => store.jobs.get(j.id)?.state === 'completed')).toBe(true);
  });

  it('requeues failed jobs on retryFailed', async () => {
    const store = new MemoryJobStore();
    const sink = new RecordingSink();
    const queue = new DownloadQueue({ store, events: sink, download: fakeDownload(1).download, pollIntervalMs: 5 });
    const failed = store.seed(makeJob({ sourceId: 's', state: 'failed', attempt: 1 }));

    expect(await queue.retryFailed()).toBe(1);
    expect(store.jobs.get(failed.id)?.state).toBe('queued');
  });
});
