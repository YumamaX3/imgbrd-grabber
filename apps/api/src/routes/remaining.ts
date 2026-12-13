/**
 * Remaining-engine routes: analytics, automations, backup/restore, network,
 * and notifications — each bound to its built engine's real surface.
 *
 * Honesty rules enforced here:
 *  - Analytics reads are the engine's own SQL queries over the live DB.
 *  - Automations persist a JSON definition + executions ledger; running one
 *    goes through the engine's runWorkflow with search/download/notify ports
 *    backed by this app's real search wiring and durable job store.
 *  - Backup creation uses the open SQLite handle (online backup API);
 *    restore copies a verified file over the target and demands a restart,
 *    because this process owns the live handle and must not swap it hot.
 *  - Proxy resolution is reported through the network engine's redactor;
 *    credentials never echo back.
 *  - Notification configs store secrets server-side; reads return a redacted
 *    summary only, and test dispatch goes through the real channels with the
 *    global fetch the engines were designed around.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { asc, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { AppError, type Logger, type SsrfPolicy } from '@grabber/shared';
import {
  automationExecutions,
  automations,
  createBackup,
  databaseLocation,
  exportConfig,
  importConfig,
  listBackups,
  notifications,
  savedSearches,
  restoreFromBackup,
  type AppDb,
  type DbHandle,
} from '@grabber/storage';
import {
  downloadsByDay,
  downloadsBySource,
  getOverview,
  monitorRuns,
  sourceHealthRows,
  storageByExt,
} from '@grabber/analytics';
import {
  parseWorkflowDefinition,
  runWorkflow,
  type ExecutionRecord,
  type ExecutionStore,
  type NewRun,
  type RunStatus,
  type StepRecord,
} from '@grabber/automation';
import { redactProxyUrl, resolveProxy, testProxy, testSourceConnectivity } from '@grabber/network';
import {
  NotificationDispatcher,
  createDiscordChannel,
  createGotifyChannel,
  createNtfyChannel,
  createTelegramChannel,
  createWebhookChannel,
  type NotificationChannel,
  type NotificationEvent,
} from '@grabber/notifications';
import type { AppConfig } from '../config.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import type { DownloadQueue } from '@grabber/download-engine';
import type { DrizzleJobStore } from '../services/job-store.js';
import type { DrizzleLibraryStore } from '../services/library-store.js';
import { createMonitorDownloadFn, createMonitorSearchFn } from '../services/scheduler-adapters.js';
import type { SchedulerAdapterDeps } from '../services/scheduler-adapters.js';

export interface RemainingDeps {
  dbHandle: DbHandle;
  jobStore: DrizzleJobStore;
  library: DrizzleLibraryStore;
  queue: DownloadQueue;
  downloadsRoot: string;
  bundledRoot: string;
  ssrfPolicy: SsrfPolicy;
  sourceBaseUrls?: Record<string, string>;
  log?: Logger;
}

function numericId(req: Request): number {
  const raw = req.params.id;
  const id = Array.isArray(raw) ? raw[0] : raw;
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0) throw new AppError('VALIDATION', `invalid id: ${id}`);
  return n;
}

function safeJsonArray(raw: string): unknown[] {
  try {
    const v = JSON.parse(raw) as unknown;
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

function safeJsonObject(raw: string): Record<string, unknown> {
  try {
    const v = JSON.parse(raw) as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Durable execution ledger for automations (the engine's ExecutionStore). */
class DbExecutionStore implements ExecutionStore {
  constructor(private readonly db: AppDb) {}
  private resolveAutomationId(workflowId: string): number {
    const direct = parseAutomationRowId(workflowId);
    if (direct > 0) return direct;
    // Workflow definitions carry a slug `id` (e.g. `nightly-wallpapers`); the
    // row that ran is the one whose stored definition declares that slug.
    for (const row of this.db.select({ id: automations.id, definition: automations.definition }).from(automations).all()) {
      const parsed = safeJsonObject(row.definition);
      if (parsed.id === workflowId) return row.id;
    }
    return 0;
  }

  createRun(run: NewRun): string {
    const automationId = this.resolveAutomationId(run.workflowId);
    const rows = this.db
      .insert(automationExecutions)
      .values({ automationId, status: 'running', startedAt: run.startedAt, steps: '[]' })
      .returning({ id: automationExecutions.id })
      .all();
    return String(rows[0]!.id);
  }

  appendStep(runId: string, step: StepRecord): void {
    const numeric = Number(runId);
    if (!Number.isInteger(numeric) || numeric <= 0) return;
    const row = this.db
      .select()
      .from(automationExecutions)
      .where(eq(automationExecutions.id, numeric))
      .limit(1)
      .all()[0];
    if (!row) return;
    const steps = safeJsonArray(row.steps);
    steps.push(step);
    this.db
      .update(automationExecutions)
      .set({ steps: JSON.stringify(steps) })
      .where(eq(automationExecutions.id, numeric))
      .run();
  }

  finishRun(runId: string, status: RunStatus, finishedAt: string, error?: string): void {
    const numeric = Number(runId);
    if (!Number.isInteger(numeric) || numeric <= 0) return;
    this.db
      .update(automationExecutions)
      .set({ status, finishedAt, error: error ?? null })
      .where(eq(automationExecutions.id, numeric))
      .run();
  }

  listRuns(workflowId?: string, limit = 50): ExecutionRecord[] {
    const wanted = workflowId !== undefined && /^\d+$/.test(workflowId) ? Number(workflowId) : undefined;
    const base = this.db.select().from(automationExecutions).orderBy(desc(automationExecutions.startedAt));
    const rows = wanted !== undefined
      ? base.where(eq(automationExecutions.automationId, wanted)).limit(limit).all()
      : base.limit(limit).all();
    return rows.map((row) => ({
      runId: String(row.id),
      workflowId: String(row.automationId),
      workflowName: '',
      status: row.status as RunStatus,
      trigger: { kind: 'manual' as const },
      startedAt: row.startedAt,
      finishedAt: row.finishedAt,
      steps: safeJsonArray(row.steps) as StepRecord[],
      ...(row.error ? { error: row.error } : {}),
    }));
  }
}

function parseAutomationRowId(workflowId: string): number {
  const n = Number(workflowId);
  return Number.isInteger(n) && n > 0 ? n : 0;
}

const globalFetch = globalThis.fetch.bind(globalThis) as never;

function buildChannel(row: { channel: string; config: string }): NotificationChannel | null {
  let config: Record<string, unknown> = {};
  try {
    config = JSON.parse(row.config) as Record<string, unknown>;
  } catch {
    return null;
  }
  const str = (k: string): string => (typeof config[k] === 'string' ? (config[k] as string) : '');
  const num = (k: string): number | undefined =>
    typeof config[k] === 'number' ? (config[k] as number) : undefined;
  switch (row.channel) {
    case 'webhook': {
      if (!str('url')) return null;
      return createWebhookChannel({ url: str('url'), fetchFn: globalFetch });
    }
    case 'telegram': {
      if (!str('botToken') || !str('chatId')) return null;
      return createTelegramChannel({ botToken: str('botToken'), chatId: str('chatId'), fetchFn: globalFetch });
    }
    case 'discord': {
      if (!str('webhookUrl')) return null;
      return createDiscordChannel({
        webhookUrl: str('webhookUrl'),
        fetchFn: globalFetch,
        ...(str('username') ? { username: str('username') } : {}),
      });
    }
    case 'ntfy': {
      if (!str('topic')) return null;
      return createNtfyChannel({
        topic: str('topic'),
        fetchFn: globalFetch,
        ...(str('baseUrl') ? { baseUrl: str('baseUrl') } : {}),
        ...(num('priority') !== undefined ? { priority: num('priority') } : {}),
      });
    }
    case 'gotify': {
      if (!str('baseUrl') || !str('token')) return null;
      return createGotifyChannel({
        baseUrl: str('baseUrl'),
        token: str('token'),
        fetchFn: globalFetch,
        ...(num('priority') !== undefined ? { priority: num('priority') } : {}),
      });
    }
    default:
      return null;
  }
}

const SECRET_KEYS = new Set(['token', 'botToken', 'secret', 'password', 'webhookUrl', 'url', 'apiKey']);

function redactConfig(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(parsed)) {
      out[k] = SECRET_KEYS.has(k) && typeof v === 'string' && v.length > 0 ? '[redacted]' : v;
    }
    return out;
  } catch {
    return {};
  }
}

function presentNotification(row: {
  id: number;
  channel: string;
  name: string;
  enabled: boolean;
  config: string;
  events: string;
  createdAt: string;
}): Record<string, unknown> {
  return {
    id: row.id,
    channel: row.channel,
    name: row.name,
    enabled: row.enabled,
    config: redactConfig(row.config),
    events: safeJsonArray(row.events),
    createdAt: row.createdAt,
  };
}

const automationCreate = z.object({
  name: z.string().min(1).max(200),
  enabled: z.boolean().default(true),
  definition: z.unknown(),
});

const automationPatch = z.object({
  name: z.string().min(1).max(200).optional(),
  enabled: z.boolean().optional(),
  definition: z.unknown().optional(),
});

const notificationCreate = z.object({
  channel: z.enum(['webhook', 'telegram', 'discord', 'ntfy', 'gotify']),
  name: z.string().min(1).max(200),
  enabled: z.boolean().default(true),
  config: z.record(z.string(), z.unknown()).default({}),
  events: z.array(z.string()).default([]),
});

const proxyTestBody = z.object({
  proxyUrl: z.string().min(1).max(2048),
  targetUrl: z.string().url().optional(),
});

const sourceTestBody = z.object({ baseUrl: z.string().url() });

async function confineInside(rootDir: string, requested: string): Promise<string> {
  const rootReal = await fs.realpath(path.resolve(rootDir)).catch(() => path.resolve(rootDir));
  let real: string;
  try {
    real = await fs.realpath(path.resolve(rootReal, requested));
  } catch {
    throw new AppError('VALIDATION', `path does not exist inside data dir: ${requested}`);
  }
  const rel = path.relative(rootReal, real);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new AppError('VALIDATION', `path escapes the data directory: ${requested}`);
  }
  return real;
}

async function dispatchNotification(db: AppDb, event: NotificationEvent): Promise<void> {
  const rows = db.select().from(notifications).where(eq(notifications.enabled, true)).all();
  const channels = rows.map(buildChannel).filter((c): c is NotificationChannel => c !== null);
  if (channels.length === 0) return;
  await new NotificationDispatcher(channels).dispatch(event).catch(() => undefined);
}

export function remainingRouter(db: AppDb, cfg: AppConfig, deps: RemainingDeps): Router {
  const router = Router();
  router.use(requireAuth(db, cfg));
  const adminRole = requireRole('admin');
  const adminOnly = (req: Request, res: Response, next: NextFunction): void => {
    if (!cfg.authRequired) return next();
    adminRole(req, res, next);
  };
  const execStore = new DbExecutionStore(db);
  const { log } = deps;

  const asyncRoute =
    (fn: (req: Request, res: Response) => Promise<void>) =>
    (req: Request, res: Response, next: NextFunction): void => {
      fn(req, res).catch(next);
    };

  const adapterDeps = (): SchedulerAdapterDeps => ({
    db,
    bundledRoot: deps.bundledRoot,
    cfg,
    jobStore: deps.jobStore,
    library: deps.library,
    downloadsRoot: deps.downloadsRoot,
    notifyJobs: (jobIds: number[]) => deps.queue.enqueue({ jobIds }),
    ssrfPolicy: deps.ssrfPolicy,
    ...(deps.sourceBaseUrls ? { sourceBaseUrls: deps.sourceBaseUrls } : {}),
    ...(log ? { log } : {}),
  });

  // ---- Analytics (read-only aggregates over the live DB) --------------------
  router.get('/analytics/overview', asyncRoute(async (_req, res) => {
    res.json(getOverview(db));
  }));

  router.get('/analytics/downloads-by-day', asyncRoute(async (req, res) => {
    const days = Math.min(90, Math.max(1, Number(req.query.days) || 30));
    res.json({ days: downloadsByDay(db, days) });
  }));

  router.get('/analytics/downloads-by-source', asyncRoute(async (_req, res) => {
    res.json({ sources: downloadsBySource(db) });
  }));

  router.get('/analytics/monitor-runs', asyncRoute(async (_req, res) => {
    res.json({ monitors: monitorRuns(db, 100) });
  }));

  router.get('/analytics/source-health', asyncRoute(async (_req, res) => {
    res.json({ sources: sourceHealthRows(db) });
  }));

  router.get('/analytics/storage-by-ext', asyncRoute(async (_req, res) => {
    res.json({ extensions: storageByExt(db) });
  }));

  // ---- Automations -----------------------------------------------------------
  router.get('/automations', asyncRoute(async (_req, res) => {
    const rows = db.select().from(automations).orderBy(asc(automations.id)).all();
    res.json({ automations: rows.map((r) => ({ ...r, definition: safeJsonObject(r.definition) })) });
  }));

  router.post('/automations', adminOnly, asyncRoute(async (req, res) => {
    const body = automationCreate.parse(req.body ?? {});
    const parsed = parseWorkflowDefinition(body.definition);
    if (!parsed.ok) throw new AppError('VALIDATION', `invalid workflow definition: ${parsed.errors.join('; ')}`);
    const rows = db
      .insert(automations)
      .values({ name: body.name, enabled: body.enabled, definition: JSON.stringify(parsed.definition) })
      .returning()
      .all();
    res.status(201).json({ automation: rows[0] });
  }));

  router.get('/automations/:id', asyncRoute(async (req, res) => {
    const row = db.select().from(automations).where(eq(automations.id, numericId(req))).limit(1).all()[0];
    if (!row) throw new AppError('NOT_FOUND', 'automation not found');
    res.json({ automation: { ...row, definition: safeJsonObject(row.definition) } });
  }));

  router.patch('/automations/:id', adminOnly, asyncRoute(async (req, res) => {
    const id = numericId(req);
    const existing = db.select().from(automations).where(eq(automations.id, id)).limit(1).all()[0];
    if (!existing) throw new AppError('NOT_FOUND', 'automation not found');
    const body = automationPatch.parse(req.body ?? {});
    let definition = existing.definition;
    if (body.definition !== undefined) {
      const parsed = parseWorkflowDefinition(body.definition);
      if (!parsed.ok) throw new AppError('VALIDATION', `invalid workflow definition: ${parsed.errors.join('; ')}`);
      definition = JSON.stringify(parsed.definition);
    }
    const rows = db
      .update(automations)
      .set({
        ...(body.name !== undefined ? { name: body.name } : {}),
        ...(body.enabled !== undefined ? { enabled: body.enabled } : {}),
        definition,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(automations.id, id))
      .returning()
      .all();
    res.json({ automation: { ...rows[0]!, definition: safeJsonObject(rows[0]!.definition) } });
  }));

  router.delete('/automations/:id', adminOnly, asyncRoute(async (req, res) => {
    const id = numericId(req);
    const deleted = db.delete(automations).where(eq(automations.id, id)).returning({ id: automations.id }).all();
    if (deleted.length === 0) throw new AppError('NOT_FOUND', 'automation not found');
    res.json({ deleted: true });
  }));

  router.post('/automations/:id/run', adminOnly, asyncRoute(async (req, res) => {
    const row = db.select().from(automations).where(eq(automations.id, numericId(req))).limit(1).all()[0];
    if (!row) throw new AppError('NOT_FOUND', 'automation not found');
    if (!row.enabled) throw new AppError('VALIDATION', 'automation is disabled');
    let definition: unknown;
    try {
      definition = JSON.parse(row.definition) as unknown;
    } catch {
      throw new AppError('INTERNAL', 'stored automation definition is not valid JSON');
    }
    const adapters = adapterDeps();
    const searchFn = createMonitorSearchFn(adapters);
    const downloadFn = createMonitorDownloadFn(adapters);
    const syntheticMonitor = {
      id: String(row.id),
      name: row.name,
      query: '',
      sourceIds: [] as string[],
      intervalMinutes: 60,
      downloadProfileId: '',
      autoDownload: true,
      maxItemsPerRun: null as number | null,
      delayNewMinutes: 0,
      notificationPolicy: 'none' as const,
      enabled: true,
      lastRunAt: null,
      lastSuccessAt: null,
      nextRunAt: null,
    };
    const record = await runWorkflow(
      definition,
      {
        search: {
          run: async (request) => {
            let query = request.query ?? '';
            let sourceIds = request.sourceIds ?? [];
            if (request.searchId !== undefined) {
              const savedId = Number(request.searchId);
              const saved = Number.isInteger(savedId) && savedId > 0
                ? db.select().from(savedSearches).where(eq(savedSearches.id, savedId)).limit(1).all()[0]
                : undefined;
              if (!saved) throw new Error(`saved search not found: ${request.searchId}`);
              query = saved.query;
              if (sourceIds.length === 0) {
                try {
                  const parsed = JSON.parse(saved.sourceIds) as unknown;
                  if (Array.isArray(parsed)) sourceIds = parsed.filter((v): v is string => typeof v === 'string');
                } catch { sourceIds = []; }
              }
            }
            const result = await searchFn({
              ...syntheticMonitor,
              query,
              sourceIds,
              maxItemsPerRun: request.limit ?? null,
            });
            return result.images;
          },
        },
        download: {
          enqueue: async (request) => {
            const counts = await downloadFn(
              { ...syntheticMonitor, downloadProfileId: request.profileId ?? '' },
              request.images,
            );
            return { queued: counts.downloaded, duplicate: 0, skipped: counts.errors };
          },
        },
        notify: {
          notify: async (event, payload) => {
            await dispatchNotification(db, {
              type: 'task.result',
              taskId: payload.runId,
              status: 'succeeded',
              message: event,
              detail: { workflowId: payload.workflowId, imageCount: payload.imageCount },
            });
          },
        },
        store: execStore,
      },
      { kind: 'manual', actor: req.user ? String(req.user.id) : undefined, at: new Date().toISOString() },
      {
        isDownloaded: (image) => Boolean(image.md5 && deps.library.findByMd5(image.md5).length > 0),
        isKnownFingerprint: (by, value) => {
          if (by === 'md5') return deps.library.findByMd5(value).length > 0;
          if (by === 'sha256') return deps.library.findBySha256(value).length > 0;
          return false;
        },
      },
    );
    res.json({ run: record });
  }));

  router.get('/automations/:id/runs', asyncRoute(async (req, res) => {
    res.json({ runs: execStore.listRuns(String(numericId(req)), 50) });
  }));

  // ---- Backup / restore ------------------------------------------------------
  router.get('/backup', adminOnly, asyncRoute(async (_req, res) => {
    const backupsDir = path.join(cfg.dataDir, 'backups');
    res.json({ backups: listBackups(backupsDir, {}) });
  }));

  router.post('/backup', adminOnly, asyncRoute(async (_req, res) => {
    const backupsDir = path.join(cfg.dataDir, 'backups');
    await fs.mkdir(backupsDir, { recursive: true });
    const info = await createBackup(deps.dbHandle, backupsDir, {});
    res.status(201).json({ backup: info });
  }));

  router.get('/backup/export-config', adminOnly, asyncRoute(async (_req, res) => {
    res.json({ config: exportConfig(deps.dbHandle) });
  }));

  router.post('/backup/import-config', adminOnly, asyncRoute(async (req, res) => {
    res.json({ result: importConfig(deps.dbHandle, req.body ?? {}) });
  }));

  router.post('/backup/restore', adminOnly, asyncRoute(async (req, res) => {
    const body = z.object({ name: z.string().min(1).max(255) }).parse(req.body ?? {});
    const backupsDir = path.join(cfg.dataDir, 'backups');
    const real = await confineInside(backupsDir, body.name);
    const target = databaseLocation(cfg);
    if (cfg.databaseDriver !== 'sqlite') {
      throw new AppError('UNSUPPORTED', 'file restore requires the SQLite driver');
    }
    // The live handle owns this file. restoreFromBackup closes nothing; it
    // copies the verified backup over the target (keeping a .pre-restore
    // sibling) and strips stale WAL/SHM sidecars. The running process keeps
    // its handle on the replaced inode, so a restart is REQUIRED and we say
    // so instead of pretending a hot swap happened.
    const outcome = restoreFromBackup(real, target);
    res.json({ restored: true, restartRequired: true, safetyBackupPath: outcome.safetyBackupPath });
  }));

  // ---- Network ---------------------------------------------------------------
  router.get('/network/proxy', asyncRoute(async (_req, res) => {
    res.json({
      proxy: {
        http: redactProxyUrl(cfg.httpProxy),
        https: redactProxyUrl(cfg.httpsProxy),
        socks: redactProxyUrl(cfg.socksProxy),
      },
      userAgent: cfg.userAgent,
      ssrf: { allowPrivate: cfg.ssrfAllowPrivate, allowHosts: cfg.ssrfAllowHosts },
    });
  }));

  router.post('/network/proxy/test', adminOnly, asyncRoute(async (req, res) => {
    const body = proxyTestBody.parse(req.body ?? {});
    const resolution = resolveProxy({
      global: { url: body.proxyUrl },
      target: body.targetUrl ?? 'https://example.com/',
    });
    const result = await testProxy(body.proxyUrl, {
      policy: deps.ssrfPolicy,
      ...(body.targetUrl ? { probeUrl: body.targetUrl } : {}),
      ...(cfg.userAgent ? { userAgent: cfg.userAgent } : {}),
    });
    res.json({
      resolution: { proxyUrl: resolution.redacted, layer: resolution.layer, bypassed: resolution.bypassed },
      result,
    });
  }));

  router.post('/network/source/test', adminOnly, asyncRoute(async (req, res) => {
    const body = sourceTestBody.parse(req.body ?? {});
    const result = await testSourceConnectivity({ baseUrl: body.baseUrl, policy: deps.ssrfPolicy });
    res.json({ result });
  }));

  // ---- Notifications ---------------------------------------------------------
  router.get('/notifications', asyncRoute(async (_req, res) => {
    const rows = db.select().from(notifications).orderBy(asc(notifications.id)).all();
    res.json({ notifications: rows.map(presentNotification) });
  }));

  router.post('/notifications', adminOnly, asyncRoute(async (req, res) => {
    const body = notificationCreate.parse(req.body ?? {});
    const rows = db
      .insert(notifications)
      .values({
        channel: body.channel,
        name: body.name,
        enabled: body.enabled,
        config: JSON.stringify(body.config),
        events: JSON.stringify(body.events),
      })
      .returning()
      .all();
    res.status(201).json({ notification: presentNotification(rows[0]!) });
  }));

  router.delete('/notifications/:id', adminOnly, asyncRoute(async (req, res) => {
    const id = numericId(req);
    const deleted = db.delete(notifications).where(eq(notifications.id, id)).returning({ id: notifications.id }).all();
    if (deleted.length === 0) throw new AppError('NOT_FOUND', 'notification not found');
    res.json({ deleted: true });
  }));

  router.post('/notifications/:id/test', adminOnly, asyncRoute(async (req, res) => {
    const id = numericId(req);
    const row = db.select().from(notifications).where(eq(notifications.id, id)).limit(1).all()[0];
    if (!row) throw new AppError('NOT_FOUND', 'notification not found');
    const channel = buildChannel(row);
    if (!channel) throw new AppError('VALIDATION', 'notification channel is not fully configured');
    const event: NotificationEvent = {
      type: 'task.result',
      taskId: `test-${id}`,
      status: 'succeeded',
      message: 'Notification test from Imgbrd Grabber',
      at: new Date().toISOString(),
    };
    const result = await new NotificationDispatcher([channel], (entry) =>
      log?.warn({ entry }, 'notification test dispatch'),
    ).dispatch(event);
    res.json({ result });
  }));

  return router;
}
