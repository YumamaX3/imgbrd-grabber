/** Liveness and readiness probes. */
import { Router } from 'express';
import { sql } from 'drizzle-orm';
import type { AppDb } from '@grabber/storage';

export function healthRouter(db: AppDb): Router {
  const router = Router();

  router.get('/healthz', (_req, res) => {
    res.json({ status: 'ok' });
  });

  router.get('/readyz', (_req, res) => {
    try {
      db.run(sql`SELECT 1`);
      res.json({ status: 'ready', db: 'up' });
    } catch {
      res.status(503).json({ status: 'not-ready', db: 'down' });
    }
  });

  return router;
}
