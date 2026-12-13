/** Sources routes: DB rows joined with the on-disk bundled manifest. */
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { AppError } from '@grabber/shared';
import type { AppDb } from '@grabber/storage';
import type { AppConfig } from '../config.js';
import { getSource, listSources, setSourceEnabled } from '../services/source-store.js';
import { requireAuth } from '../middleware/auth.js';

const patchSchema = z.object({ enabled: z.boolean() });

function paramId(req: Request): string {
  const raw = req.params.id;
  return Array.isArray(raw) ? raw[0]! : raw!;
}

export function sourcesRouter(db: AppDb, cfg: AppConfig, bundledRoot: string): Router {
  const router = Router();
  router.use(requireAuth(db, cfg));

  router.get('/', (_req: Request, res: Response) => {
    res.json({ sources: listSources(db, bundledRoot) });
  });

  router.get('/:id', (req: Request, res: Response, next) => {
    try {
      const id = paramId(req);
      const source = getSource(db, bundledRoot, id);
      if (!source) throw new AppError('NOT_FOUND', `Unknown source: ${id}`);
      res.json({ source });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/:id', (req: Request, res: Response, next) => {
    try {
      const body = patchSchema.parse(req.body ?? {});
      const id = paramId(req);
      const source = setSourceEnabled(db, bundledRoot, id, body.enabled);
      if (!source) throw new AppError('NOT_FOUND', `Unknown source: ${id}`);
      res.json({ source });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
