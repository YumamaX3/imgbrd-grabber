/**
 * Multi-source search route. Fans a query out across enabled bundled sources
 * through the real source-engine/orchestrator path, merges and post-filters
 * results, and returns per-source errors without failing the whole request.
 */
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  runSearch,
  SearchCache,
  type FilterEngineOptions,
} from '@grabber/search-engine';
import { AppError, type SsrfPolicy } from '@grabber/shared';
import type { AppDb } from '@grabber/storage';
import type { AppConfig } from '../config.js';
import { requireAuth } from '../middleware/auth.js';
import { buildSearchWiring } from '../services/source-runtime.js';

const sortModes = ['source', 'date', 'score', 'resolution', 'random'] as const;

const searchBody = z.object({
  query: z.string().min(1).max(2000),
  sources: z.array(z.string().min(1)).max(100).optional(),
  page: z.number().int().min(1).default(1),
  limit: z.number().int().min(1).max(100).default(24),
  perSourceLimit: z.number().int().min(1).max(100).optional(),
  sort: z.enum(sortModes).default('source'),
  blacklist: z.array(z.string().min(1)).optional(),
  whitelist: z.string().min(1).optional(),
  cache: z.boolean().optional(),
});

export interface SearchRouteDeps {
  /** Test/operator SSRF override; production leaves this undefined. */
  ssrfPolicy?: SsrfPolicy;
  /** Map source id -> absolute base URL (loopback fixture injection). */
  sourceBaseUrls?: Record<string, string>;
}

export function searchRouter(
  db: AppDb,
  cfg: AppConfig,
  bundledRoot: string,
  deps: SearchRouteDeps = {},
): Router {
  const router = Router();
  router.use(requireAuth(db, cfg));

  // Bounded repeat-query cache; per router instance so tests stay isolated.
  const cache = new SearchCache({ maxEntries: 200, ttlMs: 60_000 });

  router.post('/', async (req: Request, res: Response, next) => {
    const ac = new AbortController();
    // The response 'close' fires on a premature disconnect; after a normal
    // finish writableFinished is true, so a completed run is never aborted.
    const onClose = (): void => {
      if (!res.writableFinished) ac.abort();
    };
    res.on('close', onClose);

    try {
      const body = searchBody.parse(req.body ?? {});

      const wiring = buildSearchWiring({
        db,
        bundledRoot,
        requestedSources: body.sources,
        policy: deps.ssrfPolicy,
        baseUrlOverrides: deps.sourceBaseUrls,
      });

      if (wiring.descriptors.length === 0) {
        throw new AppError('VALIDATION', 'No enabled sources to search');
      }

      const filter: FilterEngineOptions | undefined =
        body.blacklist || body.whitelist
          ? {
              ...(body.blacklist ? { blacklist: body.blacklist } : {}),
              ...(body.whitelist ? { whitelist: body.whitelist } : {}),
            }
          : undefined;

      const result = await runSearch({
        sources: wiring.descriptors,
        query: body.query,
        page: body.page,
        limit: body.limit,
        ...(body.perSourceLimit !== undefined
          ? { perSourceLimit: body.perSourceLimit }
          : {}),
        sort: body.sort,
        signal: ac.signal,
        executor: wiring.executor,
        concurrency: 4,
        ...(filter ? { filter } : {}),
        ...(body.cache === false ? {} : { cache }),
      });

      // Client disconnected mid-run; the socket is gone, do not write.
      if (ac.signal.aborted || res.writableEnded || res.destroyed) return;

      res.json({ ...result, sources: wiring.descriptors });
    } catch (err) {
      next(err);
    } finally {
      res.off('close', onClose);
    }
  });

  return router;
}
