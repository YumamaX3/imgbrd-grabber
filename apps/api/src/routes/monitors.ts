/**
 * Monitors, favorites, and saved-searches routes.
 *
 * Monitors are durable rows the scheduler claims: create stores nextRunAt =
 * now (first run due immediately), pause is enabled=false (the executor
 * refuses disabled monitors at claim), run-now delegates to the scheduler's
 * tick for that monitor through the executor directly. Favorites and saved
 * searches are plain durable records with group/name views.
 */
import { Router, type Request, type Response } from 'express';
import { asc, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { AppError, type Logger } from '@grabber/shared';
import type { AppDb } from '@grabber/storage';
import { favorites, monitors, savedSearches } from '@grabber/storage';
import type { Monitor } from '@grabber/scheduler';
import type { AppConfig } from '../config.js';
import { requireAuth } from '../middleware/auth.js';
import type { DrizzleMonitorStore } from '../services/monitor-store.js';
import type { Scheduler } from '@grabber/scheduler';
import type { MonitorExecutor } from '@grabber/scheduler';

export interface MonitorsRouteDeps {
  store: DrizzleMonitorStore;
  scheduler?: Scheduler;
  executor?: MonitorExecutor;
  log?: Logger;
}

const monitorCreate = z.object({
  name: z.string().min(1).max(200),
  query: z.string().min(1).max(2000),
  sourceIds: z.array(z.string().min(1)).max(100).default([]),
  intervalMinutes: z.number().int().min(1).max(43_200).default(60),
  profileId: z.number().int().positive().nullable().optional(),
  autoDownload: z.boolean().default(false),
  maxItemsPerRun: z.number().int().min(0).nullable().optional(),
  delayNewMinutes: z.number().int().min(0).default(0),
  notificationPolicy: z.enum(['none', 'errors', 'new', 'always']).default('errors'),
});

const monitorPatch = monitorCreate.partial().extend({
  enabled: z.boolean().optional(),
});

const favoriteCreate = z.object({
  name: z.string().max(200).optional(),
  tags: z.string().min(1).max(4000),
  group: z.string().max(200).optional(),
  thumbnail: z.string().max(2048).optional(),
  profileId: z.number().int().positive().nullable().optional(),
});

const favoritePatch = favoriteCreate.partial();

const savedCreate = z.object({
  name: z.string().min(1).max(200),
  query: z.string().min(1).max(2000),
  sourceIds: z.array(z.string().min(1)).max(100).default([]),
  filters: z.record(z.string(), z.unknown()).default({}),
  group: z.string().max(200).optional(),
  schedule: z.string().max(200).optional(),
});

function numericId(req: Request): number {
  const raw = req.params.id;
  const id = Array.isArray(raw) ? raw[0] : raw;
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0) throw new AppError('VALIDATION', `invalid id: ${id}`);
  return n;
}

export function monitorsRouter(db: AppDb, cfg: AppConfig, deps: MonitorsRouteDeps): Router {
  const router = Router();
  router.use(requireAuth(db, cfg));
  const { store } = deps;

  // ---- Monitors -------------------------------------------------------------
  router.get('/monitors', async (_req: Request, res: Response) => {
    res.json({ monitors: store.listAll() });
  });

  router.post('/monitors', async (req: Request, res: Response, next) => {
    try {
      const body = monitorCreate.parse(req.body ?? {});
      const monitor = store.insert({
        name: body.name,
        query: body.query,
        sourceIds: body.sourceIds,
        intervalMinutes: body.intervalMinutes,
        profileId: body.profileId ?? null,
        autoDownload: body.autoDownload,
        maxItemsPerRun: body.maxItemsPerRun === undefined ? 100 : body.maxItemsPerRun,
        delayNewMinutes: body.delayNewMinutes,
        notificationPolicy: body.notificationPolicy,
        enabled: true,
      });
      res.status(201).json({ monitor });
    } catch (err) {
      next(err);
    }
  });

  router.get('/monitors/:id', async (req: Request, res: Response, next) => {
    try {
      const monitor = store.getById(String(numericId(req)));
      if (!monitor) throw new AppError('NOT_FOUND', 'monitor not found');
      res.json({ monitor });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/monitors/:id', async (req: Request, res: Response, next) => {
    try {
      const id = numericId(req);
      const existing = store.getById(String(id));
      if (!existing) throw new AppError('NOT_FOUND', 'monitor not found');
      const body = monitorPatch.parse(req.body ?? {});
      const updated: Monitor = {
        ...existing,
        ...(body.name !== undefined ? { name: body.name } : {}),
        ...(body.query !== undefined ? { query: body.query } : {}),
        ...(body.sourceIds !== undefined ? { sourceIds: body.sourceIds } : {}),
        ...(body.intervalMinutes !== undefined ? { intervalMinutes: body.intervalMinutes } : {}),
        ...(body.profileId !== undefined ? { downloadProfileId: body.profileId === null ? '' : String(body.profileId) } : {}),
        ...(body.autoDownload !== undefined ? { autoDownload: body.autoDownload } : {}),
        ...(body.maxItemsPerRun !== undefined ? { maxItemsPerRun: body.maxItemsPerRun } : {}),
        ...(body.delayNewMinutes !== undefined ? { delayNewMinutes: body.delayNewMinutes } : {}),
        ...(body.notificationPolicy !== undefined ? { notificationPolicy: body.notificationPolicy } : {}),
        ...(body.enabled !== undefined ? { enabled: body.enabled } : {}),
      };
      store.updateMonitor(updated);
      res.json({ monitor: store.getById(String(id)) });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/monitors/:id', async (req: Request, res: Response, next) => {
    try {
      const id = numericId(req);
      const deleted = db.delete(monitors).where(eq(monitors.id, id)).returning({ id: monitors.id }).all();
      if (deleted.length === 0) throw new AppError('NOT_FOUND', 'monitor not found');
      res.json({ deleted: true });
    } catch (err) {
      next(err);
    }
  });

  router.post('/monitors/:id/run', async (req: Request, res: Response, next) => {
    try {
      const id = numericId(req);
      const monitor = store.getById(String(id));
      if (!monitor) throw new AppError('NOT_FOUND', 'monitor not found');
      if (!deps.executor) throw new AppError('UNSUPPORTED', 'scheduler is not running in this process');
      const outcome = await deps.executor.execute(monitor);
      res.json({ outcome });
    } catch (err) {
      next(err);
    }
  });

  router.get('/monitors/:id/runs', async (req: Request, res: Response, next) => {
    try {
      const id = numericId(req);
      const runs = store.listRuns(100).filter((r) => r.monitorId === String(id));
      res.json({ runs });
    } catch (err) {
      next(err);
    }
  });

  router.get('/runs', async (_req: Request, res: Response) => {
    res.json({ runs: store.listRuns(100) });
  });

  // ---- Favorites ------------------------------------------------------------
  router.get('/favorites', async (_req: Request, res: Response) => {
    const rows = db.select().from(favorites).orderBy(asc(favorites.id)).all();
    res.json({ favorites: rows });
  });

  router.post('/favorites', async (req: Request, res: Response, next) => {
    try {
      const body = favoriteCreate.parse(req.body ?? {});
      const rows = db
        .insert(favorites)
        .values({
          name: body.name ?? null,
          tags: body.tags,
          group: body.group ?? null,
          thumbnail: body.thumbnail ?? null,
          profileId: body.profileId ?? null,
        })
        .returning()
        .all();
      res.status(201).json({ favorite: rows[0] });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/favorites/:id', async (req: Request, res: Response, next) => {
    try {
      const id = numericId(req);
      const body = favoritePatch.parse(req.body ?? {});
      const existing = db.select().from(favorites).where(eq(favorites.id, id)).limit(1).all()[0];
      if (!existing) throw new AppError('NOT_FOUND', 'favorite not found');
      const rows = db
        .update(favorites)
        .set({
          ...(body.name !== undefined ? { name: body.name } : {}),
          ...(body.tags !== undefined ? { tags: body.tags } : {}),
          ...(body.group !== undefined ? { group: body.group } : {}),
          ...(body.thumbnail !== undefined ? { thumbnail: body.thumbnail } : {}),
          ...(body.profileId !== undefined ? { profileId: body.profileId } : {}),
        })
        .where(eq(favorites.id, id))
        .returning()
        .all();
      res.json({ favorite: rows[0] });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/favorites/:id', async (req: Request, res: Response, next) => {
    try {
      const id = numericId(req);
      const deleted = db.delete(favorites).where(eq(favorites.id, id)).returning({ id: favorites.id }).all();
      if (deleted.length === 0) throw new AppError('NOT_FOUND', 'favorite not found');
      res.json({ deleted: true });
    } catch (err) {
      next(err);
    }
  });

  // ---- Saved searches -------------------------------------------------------
  router.get('/saved-searches', async (_req: Request, res: Response) => {
    const rows = db.select().from(savedSearches).orderBy(desc(savedSearches.createdAt)).all();
    res.json({ savedSearches: rows });
  });

  router.post('/saved-searches', async (req: Request, res: Response, next) => {
    try {
      const body = savedCreate.parse(req.body ?? {});
      const rows = db
        .insert(savedSearches)
        .values({
          name: body.name,
          query: body.query,
          sourceIds: JSON.stringify(body.sourceIds),
          filters: JSON.stringify(body.filters),
          group: body.group ?? null,
          schedule: body.schedule ?? null,
        })
        .returning()
        .all();
      res.status(201).json({ savedSearch: rows[0] });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/saved-searches/:id', async (req: Request, res: Response, next) => {
    try {
      const id = numericId(req);
      const deleted = db.delete(savedSearches).where(eq(savedSearches.id, id)).returning({ id: savedSearches.id }).all();
      if (deleted.length === 0) throw new AppError('NOT_FOUND', 'saved search not found');
      res.json({ deleted: true });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
