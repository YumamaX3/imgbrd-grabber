/** Express app factory: pure and testable. Callers supply config + db handle. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Express } from 'express';
import { EventBus, initLogger, type Logger } from '@grabber/shared';
import type { AppDb, DbHandle } from '@grabber/storage';
import type { AppConfig } from './config.js';
import { requestId } from './middleware/request-id.js';
import { requestLogger } from './middleware/logger.js';
import { securityHeaders } from './middleware/security.js';
import { errorHandler, notFound } from './middleware/errors.js';
import { generalRateLimit } from './middleware/rate-limit.js';
import { authRouter } from './routes/auth.js';
import { healthRouter } from './routes/health.js';
import { settingsRouter } from './routes/settings.js';
import { sourcesRouter } from './routes/sources.js';
import { eventsRouter } from './events.js';
import { defaultWebRoot, mountWeb } from './web-static.js';
import { searchRouter, type SearchRouteDeps } from './routes/search.js';
import { downloadsRouter, type DownloadsRouteDeps } from './routes/downloads.js';
import { libraryRouter, type LibraryRouteDeps } from './routes/library.js';
import { DrizzleLibraryStore } from './services/library-store.js';
import { monitorsRouter, type MonitorsRouteDeps } from './routes/monitors.js';
import { remainingRouter, type RemainingDeps } from './routes/remaining.js';

export interface AppDeps {
  config: AppConfig;
  db: AppDb;
  dbHandle?: DbHandle;
  bus?: EventBus;
  logger?: Logger;
  sourceRoot?: string;
  webRoot?: string | null;
  searchDeps?: SearchRouteDeps;
  /** Present when the download worker is composed (production / integration tests). */
  downloads?: DownloadsRouteDeps;
  /** Library composition; defaults to a store over the app DB when omitted. */
  library?: LibraryRouteDeps;
  /** Monitors composition; present when the scheduler worker is composed. */
  monitors?: MonitorsRouteDeps;
  /** Remaining engines (analytics/automations/backup/network/notifications); present when composed. */
  remaining?: RemainingDeps;
}

function moduleDir(): string {
  const metaUrl = (import.meta as { url?: string }).url;
  return metaUrl ? path.dirname(fileURLToPath(metaUrl)) : path.dirname(process.argv[1] ?? '.');
}

export function defaultSourceRoot(): string {
  const here = moduleDir();
  const candidates = [
    process.env.GRABBER_SOURCES_DIR,
    path.resolve(here, '../../../sources/bundled'), // tsx src
    path.resolve(here, '../../../../sources/bundled'),
    path.resolve(here, '../../sources/bundled'), // bundled apps/api/dist
    '/app/sources/bundled', // container
  ].filter((d): d is string => Boolean(d));
  return candidates.find((d) => fs.existsSync(d)) ?? candidates[1]!;
}

function jsonBodyLimit(): string {
  return process.env.GRABBER_JSON_LIMIT ?? '1mb';
}

export function createApp(deps: AppDeps): Express {
  const cfg = deps.config;
  const log = deps.logger ?? initLogger({ level: cfg.logLevel, pretty: cfg.logPretty && cfg.logLevel !== 'silent' });
  const app = express();
  app.disable('x-powered-by');
  if (cfg.publicUrl || process.env.TRUST_PROXY === '1') app.set('trust proxy', true);

  app.locals.config = cfg;
  app.locals.db = deps.db;
  app.locals.dbHandle = deps.dbHandle ?? null;
  app.locals.bus = deps.bus ?? new EventBus();
  app.locals.logger = log;
  app.locals.sourceRoot = deps.sourceRoot ?? defaultSourceRoot();

  app.use(requestId);
  app.use(requestLogger(log));
  app.use(securityHeaders);
  app.use(generalRateLimit);
  app.use(express.json({ limit: jsonBodyLimit() }));

  app.use(healthRouter(deps.db));

  const api = express.Router();
  api.use('/auth', authRouter(deps.db, cfg));
  api.use('/settings', settingsRouter(deps.db, cfg));
  api.use('/sources', sourcesRouter(deps.db, cfg, app.locals.sourceRoot as string));
  api.use('/search', searchRouter(deps.db, cfg, app.locals.sourceRoot as string, deps.searchDeps ?? {}));
  if (deps.downloads) {
    api.use('/downloads', downloadsRouter(deps.db, cfg, deps.downloads));
  }
  const libraryDeps: LibraryRouteDeps = deps.library ?? {
    store: new DrizzleLibraryStore(deps.db),
    downloadsRoot: cfg.downloadsDir,
    cacheDir: cfg.cacheDir,
    bus: app.locals.bus as EventBus,
    log,
  };
  if (deps.monitors) {
    api.use('/', monitorsRouter(deps.db, cfg, deps.monitors));
  }
  if (deps.remaining) {
    api.use('/', remainingRouter(deps.db, cfg, deps.remaining));
  }
  api.use('/library', libraryRouter(deps.db, cfg, libraryDeps));
  api.use('/events', eventsRouter(app.locals.bus as EventBus, deps.db, cfg));
  app.use('/api/v1', api);

  const webRoot = deps.webRoot === undefined ? defaultWebRoot() : deps.webRoot;
  if (webRoot) mountWeb(app, webRoot);

  app.use(notFound);
  app.use(errorHandler(log));
  return app;
}
