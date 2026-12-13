/**
 * Builds the real source-backed search executor for the API layer.
 *
 * Path: on-disk bundled model -> source-compat sandbox (transpile + evaluate)
 * -> SSRF-guarded SourceRuntime -> source-engine searchSource -> the search
 * orchestrator's injected SearchExecutor. Model code runs in a node:vm sandbox
 * with no process/require/fetch and never performs HTTP itself (the host
 * mediates every request through the SSRF guard). node:vm is NOT a hard
 * security boundary against malicious code (see docs/SECURITY-REVIEW.md), so
 * only bundled/trusted sources load here until out-of-process isolation lands.
 *
 * Authenticated sources (cookies/credentials) are not wired yet: the
 * source_credentials secrets are encrypted at rest but no decryption port is
 * implemented, so runtimes are anonymous. That is an explicit remaining wave,
 * not a silent fake — credentialed sources will simply return upstream auth
 * errors, which the orchestrator records per source.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  AppError,
  ssrfPolicyFromEnv,
  type SsrfPolicy,
} from '@grabber/shared';
import { evaluateModel, transpileToJs, type SourceModel } from '@grabber/source-compat';
import {
  MemoryCookieJar,
  searchSource,
  type SourceRuntime,
} from '@grabber/source-engine';
import type {
  SearchExecutor,
  SourceDescriptor,
} from '@grabber/search-engine';
import type { AppDb } from '@grabber/storage';
import {
  listSourceManifest,
  listSources,
  type SourceView,
} from './source-store.js';

export interface BuildSearchWiringOptions {
  db: AppDb;
  bundledRoot: string;
  /** Restrict to these source ids; omitted/empty means every enabled source. */
  requestedSources?: string[];
  /** Test/operator override for the SSRF policy; defaults to env-derived. */
  policy?: SsrfPolicy;
  /** Map source id -> absolute base URL (tests point a fixture at loopback). */
  baseUrlOverrides?: Record<string, string>;
  proxyUrl?: string | null;
  userAgent?: string;
  timeoutMs?: number;
}

export interface SearchWiring {
  executor: SearchExecutor;
  descriptors: SourceDescriptor[];
  enabled: SourceView[];
}

type EvaluatedSource = SourceModel;

interface CachedModel {
  mtimeMs: number;
  source: EvaluatedSource;
  sites: string[];
}

/** Evaluated source models are pure url/parse objects; reuse per source. */
const modelCache = new Map<string, CachedModel>();

function loadModel(
  bundledRoot: string,
  id: string,
): { source: EvaluatedSource; sites: string[] } {
  const manifest = listSourceManifest(bundledRoot).find((m) => m.id === id);
  if (!manifest) throw new AppError('NOT_FOUND', `Unknown source: ${id}`);

  const tsPath = path.join(manifest.directory, 'model.ts');
  const jsPath = path.join(manifest.directory, 'model.js');
  const isTs = fs.existsSync(tsPath);
  const file = isTs ? tsPath : fs.existsSync(jsPath) ? jsPath : null;
  if (!file) throw new AppError('UNSUPPORTED', `Source ${id} has no model file`);

  const key = `${bundledRoot}::${id}`;
  const mtimeMs = fs.statSync(file).mtimeMs;
  const cached = modelCache.get(key);
  if (cached && cached.mtimeMs === mtimeMs) {
    return { source: cached.source, sites: cached.sites };
  }

  const raw = fs.readFileSync(file, 'utf8');
  const code = isTs ? transpileToJs(raw, file) : raw;
  const source = evaluateModel(code, { siteName: manifest.name });
  modelCache.set(key, { mtimeMs, source, sites: manifest.sites });
  return { source, sites: manifest.sites };
}

function baseUrlFor(
  id: string,
  sites: string[],
  overrides?: Record<string, string>,
): string {
  const override = overrides?.[id];
  if (override) return override.replace(/\/+$/, '');

  const site = sites[0];
  if (!site) throw new AppError('UNSUPPORTED', `Source ${id} declares no sites`);
  if (/^https?:\/\//i.test(site)) return site.replace(/\/+$/, '');
  return `https://${site}`;
}

/** Enabled sources, optionally intersected with an explicit request list. */
export function resolveEnabledSources(
  db: AppDb,
  bundledRoot: string,
  requested?: string[],
): SourceView[] {
  const all = listSources(db, bundledRoot);
  const enabled = all.filter((s) => s.enabled);
  if (!requested || requested.length === 0) return enabled;

  const known = new Set(all.map((s) => s.id));
  for (const id of requested) {
    if (!known.has(id)) throw new AppError('VALIDATION', `Unknown source: ${id}`);
  }
  const wanted = new Set(requested);
  return enabled.filter((s) => wanted.has(s.id));
}

/** Build the orchestrator executor + source descriptors for one search. */
export function buildSearchWiring(opts: BuildSearchWiringOptions): SearchWiring {
  const enabled = resolveEnabledSources(
    opts.db,
    opts.bundledRoot,
    opts.requestedSources,
  );
  const policy = opts.policy ?? ssrfPolicyFromEnv();
  const descriptors: SourceDescriptor[] = enabled.map((s) => ({
    id: s.id,
    name: s.name,
  }));

  const executor: SearchExecutor = async (req) => {
    const view = enabled.find((s) => s.id === req.sourceId);
    if (!view) throw new AppError('NOT_FOUND', `Source not enabled: ${req.sourceId}`);

    const { source, sites } = loadModel(opts.bundledRoot, req.sourceId);
    const baseUrl = baseUrlFor(req.sourceId, sites, opts.baseUrlOverrides);

    const runtime: SourceRuntime = {
      sourceId: req.sourceId,
      source,
      baseUrl,
      policy,
      jar: new MemoryCookieJar(),
      ...(opts.proxyUrl ? { proxyUrl: opts.proxyUrl } : {}),
      ...(opts.userAgent ? { userAgent: opts.userAgent } : {}),
      ...(opts.timeoutMs ? { timeoutMs: opts.timeoutMs } : {}),
    };

    // NOTE: the orchestrator signal stops further fan-out and merging; an
    // already in-flight upstream HTTP call is bounded by the runtime timeout
    // rather than hard-aborted, because source-engine's request surface does
    // not yet accept an AbortSignal. True socket cancellation is a later wave.
    const page = await searchSource(runtime, {
      query: req.query,
      page: req.page,
      limit: req.limit,
    });
    return { images: page.images, pageCount: page.pageCount ?? 0 };
  };

  return { executor, descriptors, enabled };
}
