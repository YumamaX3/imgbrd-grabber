/** Bootstrap: config → db+migrations → listen → graceful shutdown. */
import { pathToFileURL } from 'node:url';
import { loadConfig } from './config.js';
import { openDb } from './db.js';
import { createApp } from './app.js';
import { EventBus, initLogger } from '@grabber/shared';
import { startDownloadWorker, type WorkerHandle } from './worker.js';
import { defaultSourceRoot } from './app.js';
import { DrizzleLibraryStore } from './services/library-store.js';

export async function main(): Promise<void> {
  const cfg = loadConfig();
  const log = initLogger({ level: cfg.logLevel, pretty: cfg.logPretty });
  const handle = openDb({ config: cfg });
  const bus = new EventBus();
  // Inline mode: recover + start the download worker in-process before any
  // claim can happen. Separate mode leaves claiming to another process.
  let worker: WorkerHandle | null = null;
  let downloadDeps: Parameters<typeof createApp>[0]['downloads'];
  if (cfg.workerMode === 'inline') {
    worker = await startDownloadWorker({ db: handle.db, bus, cfg, log });
    downloadDeps = { store: worker.store, queue: worker.queue, downloadsRoot: cfg.downloadsDir, log };
  }
  const monitorsDeps = worker
    ? { store: worker.monitorStore, scheduler: worker.scheduler, executor: worker.executor, log }
    : undefined;
  const remainingDeps = worker
    ? {
        dbHandle: handle,
        jobStore: worker.store,
        library: new DrizzleLibraryStore(handle.db),
        queue: worker.queue,
        downloadsRoot: cfg.downloadsDir,
        bundledRoot: defaultSourceRoot(),
        ssrfPolicy: { allowHosts: cfg.ssrfAllowHosts, allowPrivate: cfg.ssrfAllowPrivate },
        log,
      }
    : undefined;
  const app = createApp({ config: cfg, db: handle.db, dbHandle: handle, bus, logger: log, downloads: downloadDeps, monitors: monitorsDeps, remaining: remainingDeps });
  const server = app.listen(cfg.port, cfg.host, () => {
    log.info({ port: cfg.port, host: cfg.host }, 'api listening');
  });

  const shutdown = (signal: string) => {
    log.info({ signal }, 'shutting down');
    // Stop claiming and drain in-flight downloads against the live store
    // BEFORE closing the HTTP server and DB, so no job is stranded mid-write.
    void (async () => {
      if (worker) {
        try {
          await worker.stop();
        } catch (err) {
          log.warn({ err }, 'download worker stop failed');
        }
      }
      server.closeAllConnections?.();
      server.close(() => {
        try {
          handle.close();
        } catch {
          // already closed
        }
        process.exit(0);
      });
    })();
    setTimeout(() => process.exit(0), 10_000).unref?.();
  };
  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));
}

// Under tsx (ESM) we only auto-run when this file is the entry. In the esbuild
// CJS bundle import.meta.url is undefined and server.cjs is always the entry,
// so the absence of a meta URL means "run".
const metaUrl = (import.meta as { url?: string }).url;
const isEsmEntry = Boolean(metaUrl && process.argv[1] && metaUrl === pathToFileURL(process.argv[1]).href);

if (isEsmEntry || !metaUrl) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
