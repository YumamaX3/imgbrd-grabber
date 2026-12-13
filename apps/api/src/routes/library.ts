/**
 * Library routes: gallery, detail, duplicates, stats, and rescan.
 *
 * Reads go through the Drizzle library store (soft-deleted rows excluded from
 * the gallery; missing files still reportable). The scan trigger runs the
 * engine's real LibraryScanner over the downloads root with the node hasher:
 * it walks, hashes changed files, upserts batches, and marks vanished files
 * deleted — reconciliation, never silent erasure.
 */
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import fs from 'node:fs/promises';
import path from 'node:path';
import { AppError, type Logger } from '@grabber/shared';
import type { AppDb } from '@grabber/storage';
import { LibraryScanner, NodeHasher, THUMBNAIL_PRESETS, ThumbnailCache } from '@grabber/library';
import type { AppConfig } from '../config.js';
import { requireAuth } from '../middleware/auth.js';
import type { DrizzleLibraryStore } from '../services/library-store.js';

export interface LibraryRouteDeps {
  store: DrizzleLibraryStore;
  downloadsRoot: string;
  cacheDir: string;
  bus?: { emit(name: 'library.updated', data: unknown): void };
  log?: Logger;
}

const galleryQuery = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(60),
  offset: z.coerce.number().int().min(0).default(0),
  sourceId: z.string().min(1).optional(),
  ext: z.string().min(1).max(16).optional(),
  minWidth: z.coerce.number().int().min(0).optional(),
  minHeight: z.coerce.number().int().min(0).optional(),
  order: z.enum(['path', 'mtime', 'size']).default('mtime'),
});

const scanBody = z.object({
  roots: z.array(z.string().min(1)).min(1).max(10).optional(),
  markMissingDeleted: z.boolean().default(true),
});

export function libraryRouter(db: AppDb, cfg: AppConfig, deps: LibraryRouteDeps): Router {
  const router = Router();
  router.use(requireAuth(db, cfg));
  const { store } = deps;

  router.get('/', async (req: Request, res: Response, next) => {
    try {
      const q = galleryQuery.parse(req.query);
      const { files, total } = store.listGallery({
        limit: q.limit,
        offset: q.offset,
        ...(q.sourceId ? { sourceId: q.sourceId } : {}),
        ...(q.ext ? { ext: q.ext } : {}),
        ...(q.minWidth !== undefined ? { minWidth: q.minWidth } : {}),
        ...(q.minHeight !== undefined ? { minHeight: q.minHeight } : {}),
        order: q.order,
      });
      res.json({ files, total, limit: q.limit, offset: q.offset });
    } catch (err) {
      next(err);
    }
  });

  router.get('/stats', async (_req: Request, res: Response) => {
    res.json({ stats: store.stats() });
  });

  router.get('/duplicates', async (_req: Request, res: Response) => {
    const groups = store.listDuplicates();
    const wasted = groups.reduce((sum, g) => sum + g.wastedBytes, 0);
    res.json({ groups, wastedBytes: wasted });
  });

  router.get('/missing', async (_req: Request, res: Response) => {
    res.json({ files: store.listMissing() });
  });

  router.get('/file', async (req: Request, res: Response, next) => {
    try {
      const p = typeof req.query.path === 'string' ? req.query.path : '';
      if (!p) throw new AppError('VALIDATION', 'path query parameter is required');
      const file = store.findByPath(p);
      if (!file) throw new AppError('NOT_FOUND', 'library file not found');
      res.json({ file });
    } catch (err) {
      next(err);
    }
  });

  /**
   * Confined thumbnail serving: the source file is resolved through its
   * library row (never a raw client path), the cache key is the row's content
   * SHA-256, and the generated file is asserted inside cacheDir before it is
   * streamed. Unhashed rows are refused — a rescan hashes them.
   */
  const thumbs = new ThumbnailCache(deps.cacheDir);
  router.get('/thumb', async (req: Request, res: Response, next) => {
    try {
      const p = typeof req.query.path === 'string' ? req.query.path : '';
      const size = typeof req.query.size === 'string' && req.query.size ? req.query.size : 'thumb';
      if (!p) throw new AppError('VALIDATION', 'path query parameter is required');
      if (!Object.prototype.hasOwnProperty.call(THUMBNAIL_PRESETS, size)) {
        throw new AppError('VALIDATION', `unknown thumbnail size: ${size}`);
      }
      const file = store.findByPath(p);
      if (!file || file.deletedAt !== null) throw new AppError('NOT_FOUND', 'library file not found');
      if (!file.sha256) throw new AppError('VALIDATION', 'library file has no sha256 yet; run a scan first');
      const result = await thumbs.get(file.path, size, file.sha256);
      const cacheReal = await fs.realpath(deps.cacheDir).catch(() => path.resolve(deps.cacheDir));
      const thumbReal = await fs.realpath(result.path);
      const rel = path.relative(cacheReal, thumbReal);
      if (rel.startsWith('..') || path.isAbsolute(rel)) {
        throw new AppError('INTERNAL', 'thumbnail escaped the cache directory');
      }
      res.setHeader('content-type', 'image/webp');
      res.setHeader('x-thumbnail-cached', result.cached ? 'true' : 'false');
      res.sendFile(thumbReal);
    } catch (err) {
      next(err);
    }
  });

  /** Resolve + confine a client scan root inside the downloads directory. */
  const confineRoot = async (requested: string): Promise<string> => {
    let real: string;
    try {
      real = await fs.realpath(path.resolve(requested));
    } catch {
      throw new AppError('VALIDATION', `scan root does not exist: ${requested}`);
    }
    const rootReal = await fs.realpath(path.resolve(deps.downloadsRoot)).catch(() => path.resolve(deps.downloadsRoot));
    const rel = path.relative(rootReal, real);
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      throw new AppError('VALIDATION', `scan root escapes the downloads directory: ${requested}`);
    }
    return real;
  };

  router.post('/scan', async (req: Request, res: Response, next) => {
    try {
      const body = scanBody.parse(req.body ?? {});
      const requested = body.roots && body.roots.length > 0 ? body.roots : [deps.downloadsRoot];
      const roots: string[] = [];
      for (const r of requested) roots.push(await confineRoot(r));
      const scanner = new LibraryScanner(store, new NodeHasher());
      const gen = scanner.scan({ roots, markMissingDeleted: body.markMissingDeleted, batchSize: 100 });
      // Drain the generator; its return value is the ScanSummary.
      let result = await gen.next();
      while (!result.done) result = await gen.next();
      const summary = result.value;
      deps.bus?.emit('library.updated', { scanned: summary.scanned, indexed: summary.indexed });
      res.json({ summary });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

