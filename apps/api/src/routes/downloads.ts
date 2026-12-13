/**
 * Downloads routes: durable enqueue + job control over the real queue.
 *
 * Enqueue is the security-critical seam. The profile's filename template is
 * rendered by the filename engine (which sanitizes each segment and refuses
 * `..`), then the result is **confined** under the profile directory (or the
 * downloads root) with a containment assertion — a hostile template or tag
 * can never escape the library root. Only then is the row persisted and the
 * queue notified; the store, not memory, is the source of truth.
 */
import path from 'node:path';
import { Router, type Request, type Response } from 'express';
import { desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { AppError, type Logger } from '@grabber/shared';
import type { AppDb } from '@grabber/storage';
import { downloadProfiles, jobs } from '@grabber/storage';
import { renderPath, type ImageContext } from '@grabber/filename';
import type { JobState, JobView } from '@grabber/domain';
import type { DownloadQueue } from '@grabber/download-engine';
import type { AppConfig } from '../config.js';
import { requireAuth } from '../middleware/auth.js';
import type { DrizzleJobStore } from '../services/job-store.js';

export interface DownloadsRouteDeps {
  store: DrizzleJobStore;
  queue: DownloadQueue;
  downloadsRoot: string;
  log?: Logger;
}

const enqueueImageSchema = z.object({
  fileUrl: z.string().min(1).max(8192),
  sourceId: z.string().min(1).max(128).optional(),
  imageKey: z.string().min(1).max(512).optional(),
  md5: z.string().max(64).optional(),
  ext: z.string().max(16).optional(),
  pageUrl: z.string().max(8192).optional(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  score: z.number().optional(),
  rating: z.string().max(16).optional(),
  tags: z.record(z.string(), z.array(z.string())).optional(),
  tokens: z.record(z.string(), z.unknown()).optional(),
});

const enqueueBody = z.object({
  profileId: z.number().int().positive().optional(),
  priority: z.number().int().default(0),
  images: z.array(enqueueImageSchema).min(1).max(500),
});

const listQuery = z.object({
  state: z
    .string()
    .transform((v) => v.split(',').map((s) => s.trim()).filter(Boolean))
    .optional(),
  sourceId: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});

const priorityBody = z.object({ priority: z.number().int() });
const reorderBody = z.object({ ids: z.array(z.number().int().positive()).min(1).max(500) });

function jobParam(req: Request): number {
  const raw = req.params.id;
  const id = Array.isArray(raw) ? raw[0] : raw;
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0) throw new AppError('VALIDATION', `invalid job id: ${id}`);
  return n;
}

function resolveProfile(db: AppDb, profileId?: number) {
  if (profileId !== undefined) {
    const row = db.select().from(downloadProfiles).where(eq(downloadProfiles.id, profileId)).limit(1).all()[0];
    if (!row) throw new AppError('NOT_FOUND', `download profile ${profileId} not found`);
    return row;
  }
  const flagged = db.select().from(downloadProfiles).where(eq(downloadProfiles.isDefault, true)).limit(1).all()[0];
  if (flagged) return flagged;
  const any = db.select().from(downloadProfiles).orderBy(desc(downloadProfiles.id)).limit(1).all()[0];
  return any ?? null;
}

/**
 * Render the final target path for one image under `rootDir`, confined.
 * The filename engine sanitizes segments and refuses `..`; the containment
 * check here is defense-in-depth (a rendered segment must never escape root).
 */
function confinedTarget(rootDir: string, renderedPath: string, jobSeed: string): string {
  const rootAbs = path.resolve(rootDir);
  const joined = path.resolve(rootAbs, ...renderedPath.split(/[\\/]+/).filter(Boolean));
  const rel = path.relative(rootAbs, joined);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new AppError('VALIDATION', `rendered path escapes download root for ${jobSeed}`);
  }
  return joined;
}

export function downloadsRouter(db: AppDb, cfg: AppConfig, deps: DownloadsRouteDeps): Router {
  void cfg;
  const router = Router();
  router.use(requireAuth(db, cfg));
  const { store, queue } = deps;

  router.post('/enqueue', async (req: Request, res: Response, next) => {
    try {
      const body = enqueueBody.parse(req.body ?? {});
      const profile = resolveProfile(db, body.profileId);
      const template = profile?.filenameTemplate ?? '%md5%.%ext%';
      const profileDir = profile?.directory
        ? path.resolve(deps.downloadsRoot, profile.directory)
        : deps.downloadsRoot;
      const profileId = profile?.id ?? null;

      const inserted: JobView[] = [];
      for (const [index, image] of body.images.entries()) {
        const ext = image.ext ?? extFromUrl(image.fileUrl);
        const ctx: ImageContext = {
          md5: image.md5,
          ext,
          source: image.sourceId,
          url: image.fileUrl,
          pageUrl: image.pageUrl,
          width: image.width,
          height: image.height,
          score: image.score,
          rating: image.rating,
          tags: image.tags,
          tokens: image.tokens,
        };
        let rendered: string;
        try {
          rendered = renderPath(template, ctx, { position: index + 1, count: index, total: body.images.length }).path;
        } catch (err) {
          throw new AppError('VALIDATION', `filename render failed for ${image.fileUrl}: ${(err as Error).message}`);
        }
        const targetPath = confinedTarget(profileDir, rendered, image.fileUrl);
        const view = store.insert({
          sourceId: image.sourceId ?? null,
          imageKey: image.imageKey ?? null,
          fileUrl: image.fileUrl,
          targetPath,
          md5: image.md5 ?? null,
          priority: body.priority,
          profileId,
          payload: JSON.stringify({
            ...(image.pageUrl ? { pageUrl: image.pageUrl } : {}),
            ...(image.width !== undefined ? { width: image.width } : {}),
            ...(image.height !== undefined ? { height: image.height } : {}),
            ...(image.rating ? { rating: image.rating } : {}),
            ...(image.score !== undefined ? { score: image.score } : {}),
            ...(image.tags ? { tags: image.tags } : {}),
          }),
        });
        inserted.push(view);
      }

      queue.enqueue({ jobIds: inserted.map((v) => v.id), priority: body.priority });
      res.status(201).json({ jobs: inserted });
    } catch (err) {
      next(err);
    }
  });

  router.get('/', async (req: Request, res: Response, next) => {
    try {
      const q = listQuery.parse(req.query);
      const rows = await store.list({
        ...(q.state && q.state.length > 0 ? { state: q.state as JobState[] } : {}),
        ...(q.sourceId ? { sourceId: q.sourceId } : {}),
        limit: q.limit,
      });
      res.json({ jobs: rows });
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id', async (req: Request, res: Response, next) => {
    try {
      const job = await store.get(jobParam(req));
      if (!job) throw new AppError('NOT_FOUND', 'job not found');
      res.json({ job });
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/cancel', async (req: Request, res: Response, next) => {
    try {
      const id = jobParam(req);
      await queue.cancel(id);
      const job = await store.get(id);
      res.json({ job });
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/retry', async (req: Request, res: Response, next) => {
    try {
      const id = jobParam(req);
      const job = await store.get(id);
      if (!job) throw new AppError('NOT_FOUND', 'job not found');
      await store.transition(id, 'retrying');
      await store.transition(id, 'queued');
      queue.enqueue({ jobIds: [id], priority: job.priority });
      res.json({ job: await store.get(id) });
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/priority', async (req: Request, res: Response, next) => {
    try {
      const id = jobParam(req);
      const { priority } = priorityBody.parse(req.body ?? {});
      const job = store.setPriority(id, priority);
      if (!job) throw new AppError('NOT_FOUND', 'job not found');
      queue.setPriority(id, priority);
      res.json({ job });
    } catch (err) {
      next(err);
    }
  });

  router.post('/retry-failed', async (_req: Request, res: Response, next) => {
    try {
      const count = await queue.retryFailed();
      res.json({ retried: count });
    } catch (err) {
      next(err);
    }
  });

  router.post('/reorder', async (req: Request, res: Response, next) => {
    try {
      const { ids } = reorderBody.parse(req.body ?? {});
      queue.reorder(ids);
      res.json({ reordered: ids.length });
    } catch (err) {
      next(err);
    }
  });

  router.post('/pause', async (_req: Request, res: Response, next) => {
    try {
      queue.pause();
      res.json({ paused: true });
    } catch (err) {
      next(err);
    }
  });

  router.post('/resume', async (_req: Request, res: Response, next) => {
    try {
      queue.resume();
      res.json({ paused: false });
    } catch (err) {
      next(err);
    }
  });

  // Keep the jobs import referenced for tree-shaken type completeness.
  void jobs;
  return router;
}

function extFromUrl(url: string): string | undefined {
  const m = /\.([a-z0-9]{1,8})(?:[?#]|$)/i.exec(url);
  return m ? m[1]!.toLowerCase() : undefined;
}
