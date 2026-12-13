/**
 * Built web dashboard serving: static assets from apps/web/dist plus an SPA
 * fallback for client-side routes. Mounted AFTER the API router so /api and
 * health misses keep their JSON 404; only extensionless HTML navigations are
 * answered with index.html. Missing hashed assets (paths with an extension)
 * fall through to the real 404 instead of being masked as HTML.
 */
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function moduleDir(): string {
  const metaUrl = (import.meta as { url?: string }).url;
  return metaUrl ? path.dirname(fileURLToPath(metaUrl)) : path.dirname(process.argv[1] ?? '.');
}

/** Resolve the built SPA root, or null when no web build is present. */
export function defaultWebRoot(): string | null {
  const here = moduleDir();
  const candidates = [
    process.env.GRABBER_WEB_DIST,
    // apps/api/src (tsx) and apps/api/dist (bundle) both resolve ../../web/dist.
    path.resolve(here, '../../web/dist'),
    '/app/apps/web/dist', // container runtime
  ].filter((d): d is string => Boolean(d));
  return candidates.find((d) => fs.existsSync(path.join(d, 'index.html'))) ?? null;
}

/** Mount static assets and the SPA fallback. No-op when index.html is absent. */
export function mountWeb(app: Express, root: string): void {
  const indexHtml = path.join(root, 'index.html');
  if (!fs.existsSync(indexHtml)) return;

  app.use(express.static(root, { fallthrough: true, index: 'index.html', redirect: false }));

  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const urlPath = req.path || '/';
    if (urlPath.startsWith('/api/') || urlPath === '/healthz' || urlPath === '/readyz') return next();
    // A path with a file extension that missed static is a missing asset/file,
    // not a client route — let it reach the JSON 404 handler.
    if (path.extname(urlPath)) return next();
    if (!req.accepts('html')) return next();
    return res.sendFile(indexHtml);
  });
}
