/**
 * Download worker composition: recovery at boot, then the inline queue.
 *
 * Bootstrap order is load-bearing: recover interrupted jobs FIRST (stale
 * leases requeued, verified targets reconciled, stale parts swept), only then
 * start claiming — otherwise a restarted process could double-claim work a
 * survivor still owns. Engine events bridge to the typed shared bus so SSE
 * clients see job lifecycle under the bus's real EventName vocabulary.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Logger } from '@grabber/shared';
import type { EventBus, SsrfPolicy } from '@grabber/shared';
import {
  DownloadQueue,
  recoverInterruptedJobs,
  type QueueOptions,
  type EventSink,
  type RecoveryFileEntry,
  type RecoveryFileSystemPort,
  type RecoveryJobStore,
} from '@grabber/download-engine';
import type { AppConfig } from './config.js';
import type { AppDb } from '@grabber/storage';
import { DrizzleJobStore } from './services/job-store.js';
import { NodeFileSystem } from './services/node-fs.js';
import { createDownloader } from './services/downloader.js';
import { DrizzleLibraryStore } from './services/library-store.js';

export interface WorkerHandle {
  store: DrizzleJobStore;
  queue: DownloadQueue;
  stop(): Promise<void>;
}

class RecoveryFs extends NodeFileSystem implements RecoveryFileSystemPort {
  async list(dir: string): Promise<RecoveryFileEntry[]> {
    const abs = path.resolve(dir);
    let names: string[];
    try {
      names = await fs.readdir(abs);
    } catch {
      return [];
    }
    const out: RecoveryFileEntry[] = [];
    for (const name of names) {
      const p = path.join(abs, name);
      try {
        const st = await fs.stat(p);
        out.push({ path: p, size: st.size, mtimeMs: st.mtimeMs, isFile: st.isFile() });
      } catch {
        /* vanished mid-list; skip */
      }
    }
    return out;
  }
}

function recoveryStore(store: DrizzleJobStore): RecoveryJobStore {
  return {
    list: async (filter) => store.listRecoverable(filter),
    get: async (id) => store.getRecoverable(id),
    transition: async (id, to, patch) => store.transition(id, to, patch),
    recordAttempt: async (id, outcome) => store.recordAttempt(id, outcome),
  };
}

function busSink(bus: EventBus, log?: Logger): EventSink {
  return {
    emit: (name, data) => {
      const mapped =
        name === 'job.progress' || name === 'job.completed' || name === 'job.failed' ||
        name === 'job.cancelled' || name === 'job.retry'
          ? (name === 'job.cancelled' || name === 'job.retry' ? 'job.updated' : name)
          : 'job.updated';
      const eventName = mapped as Parameters<EventBus['emit']>[0];
      try {
        bus.emit(eventName, data);
      } catch (err) {
        log?.warn({ err, name }, 'bus emit failed');
      }
    },
  };
}

export interface StartWorkerOptions {
  db: AppDb;
  bus: EventBus;
  cfg: AppConfig;
  log?: Logger;
  /** Test/operator SSRF override; production leaves undefined (env policy). */
  ssrfPolicy?: SsrfPolicy;
}

export async function startDownloadWorker(opts: StartWorkerOptions): Promise<WorkerHandle> {
  const { db, bus, cfg, log } = opts;
  const store = new DrizzleJobStore(db, log);
  const fsPort = new RecoveryFs();

  // Boot-time recovery before any claiming (see header). Failures here are
  // logged, not fatal: a wedged recovery must not brick the whole server.
  try {
    const report = await recoverInterruptedJobs(recoveryStore(store), fsPort, {
      partDirs: [cfg.downloadsDir, cfg.tmpDir],
    });
    if (report.requeued || report.cleanedParts || report.completed || report.failed) {
      log?.info({ report }, 'download recovery complete');
    }
  } catch (err) {
    log?.error({ err }, 'download recovery failed; continuing with durable rows as-is');
  }

  const library = new DrizzleLibraryStore(db);
  const downloader = createDownloader({
    db,
    store,
    fsPort,
    ssrfPolicy: opts.ssrfPolicy ?? {
      allowHosts: cfg.ssrfAllowHosts,
      allowPrivate: cfg.ssrfAllowPrivate,
    },
    userAgent: cfg.userAgent,
    maxBytes: cfg.maxDownloadBytes > 0 ? cfg.maxDownloadBytes : Number.POSITIVE_INFINITY,
    log,
    library,
  });

  const queueOptions: QueueOptions = {
    store,
    events: busSink(bus, log),
    download: downloader,
    globalConcurrency: cfg.workerConcurrency > 0 ? cfg.workerConcurrency : 4,
    perSourceConcurrency: cfg.perSourceConcurrency > 0 ? cfg.perSourceConcurrency : 2,
  };
  const queue = new DownloadQueue(queueOptions);

  // Intent for rows a previous process persisted: claim order recovery.
  const pending = await store.list({ state: ['pending', 'queued', 'retrying'] });
  if (pending.length > 0) queue.enqueue({ jobIds: pending.map((j) => j.id) });

  void queue.start().catch((err) => log?.error({ err }, 'download queue loop exited'));
  log?.info({ active: queue.activeCount }, 'download worker started');

  return {
    store,
    queue,
    stop: async () => {
      await queue.stop().catch(() => undefined);
    },
  };
}
