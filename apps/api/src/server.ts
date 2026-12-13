/** Bootstrap: config → db+migrations → listen → graceful shutdown. */
import { pathToFileURL } from 'node:url';
import { loadConfig } from './config.js';
import { openDb } from './db.js';
import { createApp } from './app.js';
import { initLogger } from '@grabber/shared';

export async function main(): Promise<void> {
  const cfg = loadConfig();
  const log = initLogger({ level: cfg.logLevel, pretty: cfg.logPretty });
  const handle = openDb({ config: cfg });
  const app = createApp({ config: cfg, db: handle.db, dbHandle: handle, logger: log });
  const server = app.listen(cfg.port, cfg.host, () => {
    log.info({ port: cfg.port, host: cfg.host }, 'api listening');
  });

  const shutdown = (signal: string) => {
    log.info({ signal }, 'shutting down');
    // SSE clients live on keep-alive sockets; close the server first so new
    // connections stop, then force-close stragglers after the drain window.
    server.closeAllConnections?.();
    server.close(() => {
      try {
        handle.close();
      } catch {
        // already closed
      }
      process.exit(0);
    });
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
