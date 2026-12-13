/** SSE stream fed by the shared EventBus. Heartbeats every 20s; Last-Event-ID replay. */
import { Router, type Request, type Response } from 'express';
import { EventBus } from '@grabber/shared';
import type { AppConfig } from './config.js';
import type { AppDb } from '@grabber/storage';
import { requireAuth } from './middleware/auth.js';

export const HEARTBEAT_MS = 20_000;

export function eventsRouter(bus: EventBus, db: AppDb, cfg: AppConfig): Router {
  const router = Router();
  router.use(requireAuth(db, cfg));

  router.get('/', (req: Request, res: Response) => {
    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    res.flushHeaders?.();

    const lastIdHeader = req.header('last-event-id');
    const lastId = lastIdHeader ? Number(lastIdHeader) : Number.NaN;
    if (Number.isFinite(lastId) && lastId > 0) {
      for (const e of bus.since(lastId)) {
        res.write(`id: ${e.id}\nevent: ${e.name}\ndata: ${JSON.stringify(e.data)}\n\n`);
      }
    } else {
      res.write(`id: ${bus.lastId}\n\n`);
    }

    const unsubscribe = bus.subscribe((e) => {
      res.write(`id: ${e.id}\nevent: ${e.name}\ndata: ${JSON.stringify(e.data)}\n\n`);
    });

    const heartbeat = setInterval(() => {
      res.write(': ping\n\n');
    }, HEARTBEAT_MS);
    heartbeat.unref?.();

    const cleanup = () => {
      clearInterval(heartbeat);
      unsubscribe();
    };
    req.on('close', cleanup);
    res.on('close', cleanup);
  });

  return router;
}
