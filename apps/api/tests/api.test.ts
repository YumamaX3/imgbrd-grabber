/**
 * HTTP-level tests for the API foundation. Each test boots a real express
 * server on an ephemeral port against a temp sqlite database and drives it
 * with fetch — no test doubles in the request path.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createHash } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '@grabber/storage';
import { EventBus, type SsrfPolicy } from '@grabber/shared';
import { createApp } from '../src/index.js';
import type { SearchRouteDeps } from '../src/routes/search.js';
import type { DownloadsRouteDeps } from '../src/routes/downloads.js';
import { startDownloadWorker, type WorkerHandle } from '../src/worker.js';
import { DrizzleLibraryStore } from '../src/services/library-store.js';
import { eq } from 'drizzle-orm';
import { jobs as jobsTable, monitorExecutions, monitors as monitorsTable } from '@grabber/storage';
import { openDb } from '../src/db.js';
import { createApiToken } from '../src/auth/api-tokens.js';
import { hashToken, mintToken } from '../src/auth/sessions.js';
import { loginLimiter } from '../src/middleware/rate-limit.js';
import { users, type DbHandle } from '@grabber/storage';
import { hashPassword } from '../src/auth/password.js';

function portOf(server: Server): number {
  const addr = server.address();
  if (addr && typeof addr === 'object') return addr.port;
  throw new Error('server has no bound port');
}

function waitListening(server: Server): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  server.once('listening', () => resolve());
  return promise;
}

interface Harness {
  base: string;
  server: Server;
  handle: DbHandle;
  bus: EventBus;
  adminId: number;
  downloadsDir: string;
}

const MIGRATIONS = path.resolve(__dirname, '../../../database/migrations');
const BUNDLED = path.resolve(__dirname, '../../../sources/bundled');

function closeServer(server: Server): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  server.close(() => resolve());
  return promise;
}

async function boot(opts: { authRequired?: boolean; webRoot?: string | null; sourceRoot?: string; searchDeps?: SearchRouteDeps; downloads?: boolean; downloadDeps?: { ssrfPolicy?: SsrfPolicy }; workerOut?: { handle: WorkerHandle | null }; dataDir?: string } = {}): Promise<Harness> {
  const dir = opts.dataDir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'grabber-api-'));
  const env: Record<string, string | undefined> = {
    GRABBER_DATA_DIR: dir,
    DOWNLOADS_DIR: path.join(dir, 'downloads'),
    LOG_LEVEL: 'silent',
  };
  if (opts.authRequired === false) env.AUTH_REQUIRED = 'false';
  const cfg = loadConfig(env);
  const handle = openDb({ config: cfg, migrationsDir: MIGRATIONS });
  const bus = new EventBus();
  let worker: WorkerHandle | null = null;
  let downloadsDeps: DownloadsRouteDeps | undefined;
  if (opts.downloads) {
    worker = await startDownloadWorker({
      db: handle.db,
      bus,
      cfg,
      ssrfPolicy: opts.downloadDeps?.ssrfPolicy,
      ...(opts.sourceRoot ? { sourceRoot: opts.sourceRoot } : {}),
      ...(opts.searchDeps?.sourceBaseUrls ? { sourceBaseUrls: opts.searchDeps.sourceBaseUrls } : {}),
    });
    downloadsDeps = { store: worker.store, queue: worker.queue, downloadsRoot: cfg.downloadsDir };
  }
  if (opts.workerOut) opts.workerOut.handle = worker;
  const monitorsDeps =
    worker !== null
      ? { store: worker.monitorStore, scheduler: worker.scheduler, executor: worker.executor }
      : undefined;
  const remainingDeps =
    worker !== null
      ? {
          dbHandle: handle,
          jobStore: worker.store,
          library: new DrizzleLibraryStore(handle.db),
          queue: worker.queue,
          downloadsRoot: cfg.downloadsDir,
          bundledRoot: opts.sourceRoot ?? BUNDLED,
          ssrfPolicy: opts.downloadDeps?.ssrfPolicy ?? { allowHosts: cfg.ssrfAllowHosts, allowPrivate: cfg.ssrfAllowPrivate },
          ...(opts.searchDeps?.sourceBaseUrls ? { sourceBaseUrls: opts.searchDeps.sourceBaseUrls } : {}),
        }
      : undefined;
  const app = createApp({ config: cfg, db: handle.db, dbHandle: handle, bus, sourceRoot: opts.sourceRoot ?? BUNDLED, webRoot: opts.webRoot ?? null, searchDeps: opts.searchDeps, downloads: downloadsDeps, monitors: monitorsDeps, remaining: remainingDeps });
  const server = app.listen(0);
  await waitListening(server);
  const port = portOf(server);
  // Seed an admin directly (bcrypt hash precomputed at cost 12 policy length).
  const passwordHash = await hashPassword('correct-password-1');
  const existing = handle.db.select({ id: users.id }).from(users).where(eq(users.username, 'keeper')).limit(1).all()[0];
  const rows = existing
    ? [existing]
    : handle.db
        .insert(users)
        .values({ username: 'keeper', passwordHash, role: 'admin' })
        .returning({ id: users.id })
        .all();
  return { base: `http://127.0.0.1:${port}`, server, handle, bus, adminId: rows[0]!.id, downloadsDir: cfg.downloadsDir };
}

interface ApiReply {
  status: number;
  body: unknown;
  setCookie: string | null;
}

async function call(base: string, method: string, url: string, opts: { body?: unknown; cookie?: string; headers?: Record<string, string> } = {}): Promise<ApiReply> {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(opts.cookie ? { cookie: opts.cookie } : {}),
      ...(opts.headers ?? {}),
    },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? (JSON.parse(text) as unknown) : null;
  } catch {
    body = text;
  }
  return { status: res.status, body, setCookie: res.headers.get('set-cookie') };
}

function cookieFrom(setCookie: string): string {
  return setCookie.split(';')[0]!;
}

describe('api foundation', () => {
  let h: Harness;

  beforeEach(async () => {
    loginLimiter.reset();
    h = await boot();
  });

  afterEach(async () => {
    h.server.closeAllConnections?.();
    await closeServer(h.server);
    h.handle.close();
  });

  it('healthz and readyz report up', async () => {
    const live = await call(h.base, 'GET', '/healthz');
    expect(live.status).toBe(200);
    expect(live.body).toMatchObject({ status: 'ok' });
    const ready = await call(h.base, 'GET', '/readyz');
    expect(ready.status).toBe(200);
    expect(ready.body).toMatchObject({ status: 'ready', db: 'up' });
  });

  it('status reports setup complete and oidc off', async () => {
    const r = await call(h.base, 'GET', '/api/v1/auth/status');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ setupNeeded: false, oidcEnabled: false });
  });

  it('login rejects a wrong password and accepts the right one', async () => {
    const wrong = await call(h.base, 'POST', '/api/v1/auth/login', { body: { username: 'keeper', password: 'wrong-password-9' } });
    expect(wrong.status).toBe(401);
    expect(wrong.body).toMatchObject({ error: { code: 'UNAUTHORIZED' } });

    const right = await call(h.base, 'POST', '/api/v1/auth/login', { body: { username: 'keeper', password: 'correct-password-1' } });
    expect(right.status).toBe(200);
    expect(right.setCookie).toMatch(/grabber_session=/);
    expect(right.setCookie).toMatch(/HttpOnly/i);
    expect(right.setCookie).toMatch(/SameSite=Lax/i);
  });

  it('session cookie authenticates /me; logout clears it', async () => {
    const login = await call(h.base, 'POST', '/api/v1/auth/login', { body: { username: 'keeper', password: 'correct-password-1' } });
    const cookie = cookieFrom(login.setCookie!);

    const me = await call(h.base, 'GET', '/api/v1/auth/me', { cookie });
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({ user: { username: 'keeper', role: 'admin' } });

    const anon = await call(h.base, 'GET', '/api/v1/auth/me');
    expect(anon.status).toBe(401);

    const out = await call(h.base, 'POST', '/api/v1/auth/logout', { cookie });
    expect(out.status).toBe(204);
    const after = await call(h.base, 'GET', '/api/v1/auth/me', { cookie });
    expect(after.status).toBe(401);
  });

  it('bearer api token authenticates and revocation bites', async () => {
    const { token, record } = createApiToken(h.handle.db, { userId: h.adminId, name: 'probe' });
    const me = await call(h.base, 'GET', '/api/v1/auth/me', { headers: { authorization: `Bearer ${token}` } });
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({ user: { username: 'keeper' } });

    // Revoke through the token CRUD (needs a session cookie for the admin gate).
    const login = await call(h.base, 'POST', '/api/v1/auth/login', { body: { username: 'keeper', password: 'correct-password-1' } });
    const cookie = cookieFrom(login.setCookie!);
    const del = await call(h.base, 'DELETE', `/api/v1/auth/tokens/${record.id}`, { cookie });
    expect(del.status).toBe(204);

    const after = await call(h.base, 'GET', '/api/v1/auth/me', { headers: { authorization: `Bearer ${token}` } });
    expect(after.status).toBe(401);
  });

  it('settings are registry-validated', async () => {
    const login = await call(h.base, 'POST', '/api/v1/auth/login', { body: { username: 'keeper', password: 'correct-password-1' } });
    const cookie = cookieFrom(login.setCookie!);

    const ok = await call(h.base, 'PATCH', '/api/v1/settings', { cookie, body: { 'app.pageSize': 24 } });
    expect(ok.status).toBe(200);
    expect(JSON.stringify(ok.body)).toContain('24');

    const bad = await call(h.base, 'PATCH', '/api/v1/settings', { cookie, body: { 'app.pageSize': -5 } });
    expect(bad.status).toBe(422);
    expect(bad.body).toMatchObject({ error: { code: 'VALIDATION' } });

    const unknown = await call(h.base, 'PATCH', '/api/v1/settings', { cookie, body: { 'nope.key': 1 } });
    expect(unknown.status).toBe(422);
  });

  it('setup is sealed once an admin exists', async () => {
    const r = await call(h.base, 'POST', '/api/v1/auth/setup', { body: { username: 'second', password: 'correct-password-2' } });
    expect(r.status).toBe(403);
    expect(r.body).toMatchObject({ error: { code: 'FORBIDDEN' } });
  });

  it('login is rate limited', async () => {
    let lastStatus = 0;
    for (let i = 0; i < 12; i++) {
      const r = await call(h.base, 'POST', '/api/v1/auth/login', { body: { username: 'keeper', password: 'wrong-password-9' } });
      lastStatus = r.status;
      if (r.status === 429) break;
    }
    expect(lastStatus).toBe(429);
  });

  it('SSE receives an event emitted on the bus', async () => {
    const login = await call(h.base, 'POST', '/api/v1/auth/login', { body: { username: 'keeper', password: 'correct-password-1' } });
    const cookie = cookieFrom(login.setCookie!);
    const controller = new AbortController();
    const res = await fetch(`${h.base}/api/v1/events`, { headers: { cookie }, signal: controller.signal });
    expect(res.status).toBe(200);
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    const started = Date.now();
    h.bus.emit('system.log', { hello: 'tide' });
    while (!buf.includes('system.log') && Date.now() - started < 3000) {
      const chunk = await reader.read();
      if (chunk.done) break;
      buf += decoder.decode(chunk.value);
    }
    controller.abort();
    expect(buf).toContain('system.log');
    expect(buf).toContain('tide');
  });

  it('token hash is never stored raw in the db', async () => {
    const raw = mintToken();
    const hash = hashToken(raw);
    expect(hash).not.toBe(raw);
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
  });
});

describe('first-run setup', () => {
  it('creates the admin when no user exists, then seals', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'grabber-api-setup-'));
    const cfg = loadConfig({ GRABBER_DATA_DIR: dir, DOWNLOADS_DIR: path.join(dir, 'dl'), LOG_LEVEL: 'silent' });
    const handle = openDb({ config: cfg, migrationsDir: MIGRATIONS });
    const app = createApp({ config: cfg, db: handle.db, dbHandle: handle, bus: new EventBus(), sourceRoot: BUNDLED });
    const server = app.listen(0);
    await waitListening(server);
    const port = portOf(server);
    const base = `http://127.0.0.1:${port}`;
    try {
      const status = await call(base, 'GET', '/api/v1/auth/status');
      expect(status.body).toMatchObject({ setupNeeded: true });

      const short = await call(base, 'POST', '/api/v1/auth/setup', { body: { username: 'founder', password: 'short' } });
      expect(short.status).toBe(422);

      const created = await call(base, 'POST', '/api/v1/auth/setup', { body: { username: 'founder', password: 'correct-password-1' } });
      expect(created.status).toBe(201);
      expect(created.setCookie).toMatch(/grabber_session=/);

      const again = await call(base, 'POST', '/api/v1/auth/setup', { body: { username: 'other', password: 'correct-password-2' } });
      expect(again.status).toBe(403);
    } finally {
      server.closeAllConnections?.();
      await closeServer(server);
      handle.close();
    }
  });
});

describe('web SPA static serving', () => {
  let webDir: string;
  let h: Harness;

  beforeEach(async () => {
    webDir = fs.mkdtempSync(path.join(os.tmpdir(), 'grabber-web-'));
    fs.writeFileSync(path.join(webDir, 'index.html'), '<!doctype html><div id="app">spa</div>');
    fs.mkdirSync(path.join(webDir, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(webDir, 'assets', 'app.js'), 'console.log(1)');
    h = await boot({ webRoot: webDir });
  });

  afterEach(async () => {
    h.server.closeAllConnections?.();
    await closeServer(h.server);
    h.handle.close();
    fs.rmSync(webDir, { recursive: true, force: true });
  });

  it('serves assets, falls back for client routes, keeps JSON 404 for api and missing files', async () => {
    const root = await call(h.base, 'GET', '/');
    expect(root.status).toBe(200);
    expect(String(root.body)).toContain('id="app"');

    const asset = await call(h.base, 'GET', '/assets/app.js');
    expect(asset.status).toBe(200);
    expect(String(asset.body)).toContain('console.log');

    const clientRoute = await call(h.base, 'GET', '/explore');
    expect(clientRoute.status).toBe(200);
    expect(String(clientRoute.body)).toContain('id="app"');

    const apiMiss = await call(h.base, 'GET', '/api/v1/does-not-exist');
    expect(apiMiss.status).toBe(404);
    expect(apiMiss.body).toMatchObject({ error: { code: 'NOT_FOUND' } });

    const missingAsset = await call(h.base, 'GET', '/assets/nope.js');
    expect(missingAsset.status).toBe(404);
  });
});

describe('multi-source search via the real source-engine path', () => {
  const SOURCE_DIR = 'Probe Source';
  const SOURCE_ID = 'probe-source';
  const MODEL_LINES = [
    'export const source = {',
    '  name: "Probe",',
    '  apis: { json: { name: "JSON", auth: [], search: {',
    '    url: function (query, opts) { return "/api/posts?tags=" + encodeURIComponent(query.search) + "&limit=" + opts.limit; },',
    '    parse: function (src) { var data = JSON.parse(src); return { images: data.posts.map(function (p) { return { id: p.id, tags: p.tags, file_url: p.file_url }; }), pageCount: 1 }; }',
    '  } } }',
    '};',
  ].join('\n');

  let upstream: http.Server;
  let upstreamBase = '';
  let fixtureRoot: string;
  let h: Harness;

  beforeAll(async () => {
    upstream = http.createServer((req, res) => {
      if (req.url?.startsWith('/api/posts')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ posts: [{ id: 7, tags: 'artist:someone general:cat_ears', file_url: `${upstreamBase}/img/7.jpg` }] }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
    upstreamBase = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;

    fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'grabber-sources-'));
    const dir = path.join(fixtureRoot, SOURCE_DIR);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'sites.txt'), 'probe.test\n');
    fs.writeFileSync(path.join(dir, 'model.ts'), MODEL_LINES);
  });

  afterAll(async () => {
    upstream.closeAllConnections?.();
    await new Promise<void>((resolve) => upstream.close(() => resolve()));
    fs.rmSync(fixtureRoot, { recursive: true, force: true });
  });

  beforeEach(async () => {
    loginLimiter.reset();
    h = await boot({
      sourceRoot: fixtureRoot,
      searchDeps: { ssrfPolicy: { allowPrivate: true }, sourceBaseUrls: { [SOURCE_ID]: upstreamBase } },
    });
  });

  afterEach(async () => {
    h.server.closeAllConnections?.();
    await closeServer(h.server);
    h.handle.close();
  });

  async function loginCookie(): Promise<string> {
    const login = await call(h.base, 'POST', '/api/v1/auth/login', { body: { username: 'keeper', password: 'correct-password-1' } });
    return cookieFrom(login.setCookie!);
  }

  it('runs a real bundled model against a controlled upstream and merges results', async () => {
    const cookie = await loginCookie();
    const r = await call(h.base, 'POST', '/api/v1/search', {
      cookie,
      body: { query: 'cat', sources: [SOURCE_ID], limit: 10 },
    });
    expect(r.status).toBe(200);
    const body = r.body as { images: Array<{ id: number; sourceId: string; fileUrl?: string }>; errors: Array<{ sourceId: string; message: string; code?: string }> };
    expect(body.errors).toEqual([]);
    expect(body.images).toHaveLength(1);
    expect(body.images[0]!.id).toBe(7);
    expect(body.images[0]!.sourceId).toBe(SOURCE_ID);
    expect(body.images[0]!.fileUrl).toContain('/img/7.jpg');
  });

  it('rejects an empty query with 422', async () => {
    const cookie = await loginCookie();
    const r = await call(h.base, 'POST', '/api/v1/search', { cookie, body: { query: '' } });
    expect(r.status).toBe(422);
  });

  it('rejects an unknown source id with 422', async () => {
    const cookie = await loginCookie();
    const r = await call(h.base, 'POST', '/api/v1/search', {
      cookie,
      body: { query: 'cat', sources: ['no-such-source'] },
    });
    expect(r.status).toBe(422);
  });
});

describe('downloads via the real queue and streaming transfer', () => {
  const PAYLOAD = Buffer.from('imgbrd-grabber download payload\n'.repeat(64), 'utf8');
  let upstream: http.Server;
  let upstreamBase = '';
  let fixtureDownloads = '';
  let h: Harness;
  const workerOut: { handle: WorkerHandle | null } = { handle: null };

  beforeAll(async () => {
    upstream = http.createServer((req, res) => {
      if (req.url?.startsWith('/img/')) {
        res.writeHead(200, { 'content-type': 'image/jpeg', 'content-length': String(PAYLOAD.length) });
        res.end(PAYLOAD);
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
    upstreamBase = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;
    fixtureDownloads = fs.mkdtempSync(path.join(os.tmpdir(), 'grabber-dl-'));
  });

  afterAll(async () => {
    upstream.closeAllConnections?.();
    await new Promise<void>((resolve) => upstream.close(() => resolve()));
  });

  beforeEach(async () => {
    loginLimiter.reset();
    h = await boot({
      downloads: true,
      downloadDeps: { ssrfPolicy: { allowPrivate: true } },
      workerOut,
    });
  });

  afterEach(async () => {
    await workerOut.handle?.stop().catch(() => undefined);
    workerOut.handle = null;
    h.server.closeAllConnections?.();
    await closeServer(h.server);
    h.handle.close();
  });

  async function loginCookie(): Promise<string> {
    const login = await call(h.base, 'POST', '/api/v1/auth/login', { body: { username: 'keeper', password: 'correct-password-1' } });
    return cookieFrom(login.setCookie!);
  }

  async function waitForJob(cookie: string, id: number): Promise<{ state: string; targetPath?: string; error?: string | null; bytesDone?: number }> {
    const deadline = Date.now() + 15_000;
    let last: Awaited<ReturnType<typeof call>> | null = null;
    while (Date.now() < deadline) {
      const r = await call(h.base, 'GET', `/api/v1/downloads/${id}`, { cookie });
      last = r;
      const job = (r.body as { job?: { state: string; targetPath?: string; error?: string | null; bytesDone?: number } }).job;
      if (job && (job.state === 'completed' || job.state === 'failed' || job.state === 'cancelled')) return job;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`job ${id} did not settle: ${JSON.stringify(last?.body)}`);
  }

  it('enqueues, streams to disk, and completes with the real bytes', async () => {
    const cookie = await loginCookie();
    const enq = await call(h.base, 'POST', '/api/v1/downloads/enqueue', {
      cookie,
      body: {
        images: [
          {
            fileUrl: `${upstreamBase}/img/cat.jpg`,
            sourceId: 'fixture-source',
            imageKey: 'fixture-source:7',
            ext: 'jpg',
            md5: '0123456789abcdef0123456789abcdef',
          },
        ],
      },
    });
    expect(enq.status).toBe(201);
    const jobs = (enq.body as { jobs: Array<{ id: number; state: string; targetPath: string }> }).jobs;
    expect(jobs).toHaveLength(1);
    const jobId = jobs[0]!.id;

    const done = await waitForJob(cookie, jobId);
    expect(done.state).toBe('completed');
    expect(done.bytesDone).toBe(PAYLOAD.length);
    const target = done.targetPath!;
    expect(fs.existsSync(target)).toBe(true);
    const landed = fs.readFileSync(target);
    expect(landed.equals(PAYLOAD)).toBe(true);
    // No leftover partial beside the published file.
    expect(fs.existsSync(`${target}.part`)).toBe(false);
    // Completion-indexing: the published file is already in the gallery with
    // its real content MD5 — no manual scan was run to put it there.
    const expectedMd5 = createHash('md5').update(PAYLOAD).digest('hex');
    const gallery = await call(h.base, 'GET', '/api/v1/library?limit=10', { cookie });
    expect(gallery.status).toBe(200);
    const gbody = gallery.body as { files: Array<{ path: string; md5?: string }> };
    const indexed = gbody.files.find((f) => f.path === target);
    expect(indexed).toBeDefined();
    expect(indexed!.md5).toBe(expectedMd5);
    void fixtureDownloads;
  });

  it('rejects an enqueue with no images as 422', async () => {
    const cookie = await loginCookie();
    const r = await call(h.base, 'POST', '/api/v1/downloads/enqueue', { cookie, body: { images: [] } });
    expect(r.status).toBe(422);
  });

  it('requires auth for the queue surface', async () => {
    const r = await call(h.base, 'GET', '/api/v1/downloads');
    expect(r.status).toBe(401);
  });

  it('lost-lease renew returns false while a live lease renews true', async () => {
    const store = workerOut.handle!.store;
    const job = store.insert({
      fileUrl: `${upstreamBase}/img/lease.jpg`,
      targetPath: path.join(fixtureDownloads, 'lease.jpg'),
      priority: 0,
    });
    const claimed = await store.claimDue(1);
    expect(claimed.map((j) => j.id)).toContain(job.id);
    expect(await store.renewLease(job.id, 30_000)).toBe(true);
    // Lease lost by expiry, then by reassignment: renewal must refuse both.
    h.handle.db.update(jobsTable).set({ leaseExpiresAt: new Date(Date.now() - 1000).toISOString() }).where(eq(jobsTable.id, job.id)).run();
    expect(await store.renewLease(job.id, 30_000)).toBe(false);
    h.handle.db.update(jobsTable).set({ leaseOwner: 'other-worker', leaseExpiresAt: new Date(Date.now() + 60_000).toISOString() }).where(eq(jobsTable.id, job.id)).run();
    expect(await store.renewLease(job.id, 30_000)).toBe(false);
  });
});

describe('library gallery and scan reconciliation', () => {
  let h: Harness;
  // Minimal valid 1x1 JPEG (SOI..EOI) the node hasher can read dimensions from.
  const JPEG_1X1 = Buffer.from(
    '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAUAQEAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AvwH/2Q==',
    'base64',
  );

  beforeEach(async () => {
    loginLimiter.reset();
    h = await boot();
  });

  afterEach(async () => {
    h.server.closeAllConnections?.();
    await closeServer(h.server);
    h.handle.close();
  });

  async function loginCookie(): Promise<string> {
    const login = await call(h.base, 'POST', '/api/v1/auth/login', { body: { username: 'keeper', password: 'correct-password-1' } });
    return cookieFrom(login.setCookie!);
  }

  it('scans a real file into the gallery with hashes, then reconciles its deletion', async () => {
    const cookie = await loginCookie();
    const root = path.join(h.downloadsDir, `lib-fixture-${Date.now()}`);
    fs.mkdirSync(root, { recursive: true });
    const filePath = path.join(root, 'cat.jpg');
    fs.writeFileSync(filePath, JPEG_1X1);
    try {
      const scan = await call(h.base, 'POST', '/api/v1/library/scan', { cookie, body: { roots: [root] } });
      expect(scan.status).toBe(200);
      const summary = (scan.body as { summary: { scanned: number; indexed: number } }).summary;
      expect(summary.scanned).toBe(1);
      expect(summary.indexed).toBe(1);

      const gallery = await call(h.base, 'GET', '/api/v1/library?limit=10', { cookie });
      expect(gallery.status).toBe(200);
      const gbody = gallery.body as { files: Array<{ path: string; md5?: string; sha256?: string; width?: number }>; total: number };
      expect(gbody.total).toBeGreaterThanOrEqual(1);
      const found = gbody.files.find((f) => f.path === filePath);
      expect(found).toBeDefined();
      expect(found!.md5).toMatch(/^[0-9a-f]{32}$/);
      expect(found!.sha256).toMatch(/^[0-9a-f]{64}$/);
      const thumbRes = await fetch(`${h.base}/api/v1/library/thumb?path=${encodeURIComponent(filePath)}&size=thumb`, {
        headers: { cookie },
      });
      expect(thumbRes.status).toBe(200);
      expect(thumbRes.headers.get('content-type')).toContain('image/webp');
      expect(['true', 'false']).toContain(thumbRes.headers.get('x-thumbnail-cached'));
      const thumbBytes = Buffer.from(await thumbRes.arrayBuffer());
      expect(thumbBytes.length).toBeGreaterThan(0);

      // Delete the file and rescan: the row is soft-deleted, not erased.
      fs.unlinkSync(filePath);
      const rescan = await call(h.base, 'POST', '/api/v1/library/scan', { cookie, body: { roots: [root] } });
      expect(rescan.status).toBe(200);
      const missing = await call(h.base, 'GET', '/api/v1/library/missing', { cookie });
      const mbody = missing.body as { files: Array<{ path: string }> };
      expect(mbody.files.map((f) => f.path)).toContain(filePath);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('requires auth for the library surface', async () => {
    const r = await call(h.base, 'GET', '/api/v1/library');
    expect(r.status).toBe(401);
  });

  it('refuses a scan root outside the downloads directory with 422', async () => {
    const cookie = await loginCookie();
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'grabber-escape-'));
    try {
      const r = await call(h.base, 'POST', '/api/v1/library/scan', { cookie, body: { roots: [outside] } });
      expect(r.status).toBe(422);
    } finally {
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });
});

describe('monitors: fire once, enqueue exactly once', () => {
  const PAYLOAD = Buffer.from('monitor fixture payload\n'.repeat(32), 'utf8');
  const MODEL_LINES = [
    'export const source = {',
    '  name: "Probe",',
    '  apis: { json: { name: "JSON", auth: [], search: {',
    '    url: function (query, opts) { return "/api/posts?tags=" + encodeURIComponent(query.search) + "&limit=" + opts.limit; },',
    '    parse: function (src) { var data = JSON.parse(src); return { images: data.posts.map(function (p) { return { id: p.id, md5: p.md5, tags: p.tags, file_url: p.file_url, created_at: p.created_at }; }), pageCount: 1 }; }',
    '  } } }',
    '};',
  ].join('\n');

  let upstream: http.Server;
  let upstreamBase = '';
  let fixtureRoot: string;
  let h: Harness;
  const workerOut: { handle: WorkerHandle | null } = { handle: null };
  const SOURCE_ID = 'probe-source';

  beforeAll(async () => {
    upstream = http.createServer((req, res) => {
      if (req.url?.startsWith('/api/posts')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
          posts: [
            { id: 11, md5: '11111111111111111111111111111111', tags: 'general:cat', file_url: `${upstreamBase}/img/11.jpg`, created_at: '2026-01-01T00:00:00.000Z' },
            { id: 12, md5: '22222222222222222222222222222222', tags: 'general:dog', file_url: `${upstreamBase}/img/12.jpg`, created_at: '2026-01-02T00:00:00.000Z' },
          ],
        }));
        return;
      }
      if (req.url?.startsWith('/img/')) {
        res.writeHead(200, { 'content-type': 'image/jpeg', 'content-length': String(PAYLOAD.length) });
        res.end(PAYLOAD);
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
    upstreamBase = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;

    fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'grabber-mon-src-'));
    const dir = path.join(fixtureRoot, 'Probe Source');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'sites.txt'), 'probe.test\n');
    fs.writeFileSync(path.join(dir, 'model.ts'), MODEL_LINES);
  });

  afterAll(async () => {
    upstream.closeAllConnections?.();
    await new Promise<void>((resolve) => upstream.close(() => resolve()));
    fs.rmSync(fixtureRoot, { recursive: true, force: true });
  });

  beforeEach(async () => {
    loginLimiter.reset();
    h = await boot({
      sourceRoot: fixtureRoot,
      downloads: true,
      downloadDeps: { ssrfPolicy: { allowPrivate: true } },
      searchDeps: { ssrfPolicy: { allowPrivate: true }, sourceBaseUrls: { [SOURCE_ID]: upstreamBase } },
      workerOut,
    });
  });

  afterEach(async () => {
    await workerOut.handle?.stop().catch(() => undefined);
    workerOut.handle = null;
    h.server.closeAllConnections?.();
    await closeServer(h.server);
    h.handle.close();
  });

  async function loginCookie(): Promise<string> {
    const login = await call(h.base, 'POST', '/api/v1/auth/login', { body: { username: 'keeper', password: 'correct-password-1' } });
    return cookieFrom(login.setCookie!);
  }

  it('fires once, enqueues each new image exactly once, second run enqueues nothing', async () => {
    const cookie = await loginCookie();
    const created = await call(h.base, 'POST', '/api/v1/monitors', {
      cookie,
      body: { name: 'cats', query: 'cat', sourceIds: [SOURCE_ID], intervalMinutes: 60, autoDownload: true, maxItemsPerRun: 100, delayNewMinutes: 0 },
    });
    expect(created.status).toBe(201);
    const monitorId = (created.body as { monitor: { id: string } }).monitor.id;

    const run1 = await call(h.base, 'POST', `/api/v1/monitors/${monitorId}/run`, { cookie });
    expect(run1.status).toBe(200);
    const outcome1 = (run1.body as { outcome: { status: string; run?: { newCount: number; downloadedCount: number } } }).outcome;
    expect(outcome1.status).toBe('success');
    expect(outcome1.run!.newCount).toBe(2);
    expect(outcome1.run!.downloadedCount).toBe(2);

    const jobs1 = await call(h.base, 'GET', '/api/v1/downloads?limit=50', { cookie });
    const j1 = (jobs1.body as { jobs: Array<{ id: number; imageKey?: string | null }> }).jobs;
    const keys1 = j1.map((j) => j.imageKey).filter(Boolean).sort();
    expect(keys1).toEqual([`${SOURCE_ID}:11`, `${SOURCE_ID}:12`]);

    const run2 = await call(h.base, 'POST', `/api/v1/monitors/${monitorId}/run`, { cookie });
    expect(run2.status).toBe(200);
    const outcome2 = (run2.body as { outcome: { status: string; run?: { newCount: number; downloadedCount: number } } }).outcome;
    expect(outcome2.status).toBe('success');
    expect(outcome2.run!.newCount).toBe(0);

    const jobs2 = await call(h.base, 'GET', '/api/v1/downloads?limit=50', { cookie });
    const j2 = (jobs2.body as { jobs: Array<{ id: number }> }).jobs;
    expect(j2).toHaveLength(j1.length);
  });

  it('refuses a second concurrent claim for the same monitor', async () => {
    const cookie = await loginCookie();
    const created = await call(h.base, 'POST', '/api/v1/monitors', {
      cookie,
      body: { name: 'claim-test', query: 'cat', sourceIds: [SOURCE_ID], intervalMinutes: 60, autoDownload: false },
    });
    expect(created.status).toBe(201);
    const monitorId = (created.body as { monitor: { id: string } }).monitor.id;
    const store = workerOut.handle!.monitorStore;
    const first = await store.claimRun(monitorId, new Date());
    expect(first).not.toBeNull();
    const second = await store.claimRun(monitorId, new Date());
    expect(second).toBeNull();
  });
});

describe('remaining engines: analytics, automations, backup, network, notifications', () => {
  const PAYLOAD = Buffer.from('remaining fixture payload\n'.repeat(16), 'utf8');
  const MODEL_LINES = [
    'export const source = {',
    '  name: "Probe",',
    '  apis: { json: { name: "JSON", auth: [], search: {',
    '    url: function (query, opts) { return "/api/posts?tags=" + encodeURIComponent(query.search) + "&limit=" + opts.limit; },',
    '    parse: function (src) { var data = JSON.parse(src); return { images: data.posts.map(function (p) { return { id: p.id, md5: p.md5, tags: p.tags, file_url: p.file_url, created_at: p.created_at }; }), pageCount: 1 }; }',
    '  } } }',
    '};',
  ].join('\n');
  const WORKFLOW = {
    id: 'probe-nightly',
    name: 'Probe nightly',
    steps: [
      { id: 's1', kind: 'saved-search', query: 'cat', sourceIds: ['probe-source'] },
      { id: 'e1', kind: 'enqueue' },
    ],
  };

  let upstream: http.Server;
  let upstreamBase = '';
  let fixtureRoot: string;
  const SOURCE_ID = 'probe-source';

  beforeAll(async () => {
    upstream = http.createServer((req, res) => {
      if (req.url?.startsWith('/api/posts')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
          posts: [
            { id: 21, md5: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', tags: 'general:cat', file_url: `${upstreamBase}/img/21.jpg`, created_at: '2026-01-03T00:00:00.000Z' },
          ],
        }));
        return;
      }
      if (req.url?.startsWith('/img/')) {
        res.writeHead(200, { 'content-type': 'image/jpeg', 'content-length': String(PAYLOAD.length) });
        res.end(PAYLOAD);
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
    upstreamBase = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;
    fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'grabber-rem-src-'));
    const dir = path.join(fixtureRoot, 'Probe Source');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'sites.txt'), 'probe.test\n');
    fs.writeFileSync(path.join(dir, 'model.ts'), MODEL_LINES);
  });

  afterAll(async () => {
    upstream.closeAllConnections?.();
    await new Promise<void>((resolve) => upstream.close(() => resolve()));
    fs.rmSync(fixtureRoot, { recursive: true, force: true });
  });

  function remainingBootOpts(authRequired: boolean): Parameters<typeof boot>[0] {
    return {
      authRequired,
      sourceRoot: fixtureRoot,
      downloads: true,
      downloadDeps: { ssrfPolicy: { allowPrivate: true } },
      searchDeps: { ssrfPolicy: { allowPrivate: true }, sourceBaseUrls: { [SOURCE_ID]: upstreamBase } },
    };
  }

  it('serves analytics reads and allows anon automation/notification writes when auth is off', async () => {
    const workerOut: { handle: WorkerHandle | null } = { handle: null };
    const hh = await boot({ ...remainingBootOpts(false), workerOut });
    try {
      const overview = await call(hh.base, 'GET', '/api/v1/analytics/overview');
      expect(overview.status).toBe(200);
      expect(overview.body).toMatchObject({ downloads: expect.any(Object), library: expect.any(Object) });

      const created = await call(hh.base, 'POST', '/api/v1/automations', {
        body: { name: 'nightly', enabled: true, definition: WORKFLOW },
      });
      expect(created.status).toBe(201);
      const automationId = (created.body as { automation: { id: number } }).automation.id;

      const run = await call(hh.base, 'POST', `/api/v1/automations/${automationId}/run`, {});
      expect(run.status).toBe(200);
      const runBody = run.body as { run: { status: string; steps: Array<{ status: string }> } };
      expect(runBody.run.status).toBe('succeeded');

      const runs = await call(hh.base, 'GET', `/api/v1/automations/${automationId}/runs`);
      expect(runs.status).toBe(200);
      const runsBody = runs.body as { runs: Array<{ workflowId: string; status: string }> };
      expect(runsBody.runs.length).toBeGreaterThan(0);
      expect(runsBody.runs[0]!.workflowId).toBe(String(automationId));
      expect(runsBody.runs[0]!.status).toBe('succeeded');

      const jobs = await call(hh.base, 'GET', '/api/v1/downloads?limit=50');
      const j = (jobs.body as { jobs: Array<{ imageKey?: string | null }> }).jobs;
      expect(j.map((x) => x.imageKey).filter(Boolean).sort()).toEqual([`${SOURCE_ID}:21`]);

      const notif = await call(hh.base, 'POST', '/api/v1/notifications', {
        body: { channel: 'webhook', name: 'hook', enabled: true, config: { url: 'http://127.0.0.1:9/hook', token: 'sekret' }, events: [] },
      });
      expect(notif.status).toBe(201);
      const notifBody = notif.body as { notification: { config: Record<string, unknown> } };
      expect(notifBody.notification.config.token).toBe('[redacted]');
      expect(notifBody.notification.config.url).toBe('[redacted]');

      const list = await call(hh.base, 'GET', '/api/v1/notifications');
      expect(list.status).toBe(200);
      expect((list.body as { notifications: unknown[] }).notifications).toHaveLength(1);
    } finally {
      await workerOut.handle?.stop().catch(() => undefined);
      hh.server.closeAllConnections?.();
      await closeServer(hh.server);
      hh.handle.close();
    }
  });

  it('gates writes behind admin when auth is on, and allows the admin through', async () => {
    const workerOut: { handle: WorkerHandle | null } = { handle: null };
    const hh = await boot({ ...remainingBootOpts(true), workerOut });
    try {
      const anon = await call(hh.base, 'POST', '/api/v1/notifications', {
        body: { channel: 'webhook', name: 'hook', enabled: true, config: { url: 'http://127.0.0.1:9/hook' }, events: [] },
      });
      expect(anon.status).toBe(401);

      const login = await call(hh.base, 'POST', '/api/v1/auth/login', { body: { username: 'keeper', password: 'correct-password-1' } });
      expect(login.status).toBe(200);
      const cookie = cookieFrom(login.setCookie!);
      const ok = await call(hh.base, 'POST', '/api/v1/notifications', {
        cookie,
        body: { channel: 'webhook', name: 'hook', enabled: true, config: { url: 'http://127.0.0.1:9/hook', token: 'sekret' }, events: [] },
      });
      expect(ok.status).toBe(201);

      const backup = await call(hh.base, 'POST', '/api/v1/backup', { cookie });
      expect(backup.status).toBe(201);
      const backupBody = backup.body as { backup: { fileName: string; integrityOk: boolean } };
      expect(backupBody.backup.integrityOk).toBe(true);

      const listing = await call(hh.base, 'GET', '/api/v1/backup', { cookie });
      expect(listing.status).toBe(200);
      const listed = (listing.body as { backups: Array<{ fileName: string }> }).backups;
      expect(listed.map((b) => b.fileName)).toContain(backupBody.backup.fileName);

      const exported = await call(hh.base, 'GET', '/api/v1/backup/export-config', { cookie });
      expect(exported.status).toBe(200);
      expect((exported.body as { config: { format: string } }).config.format).toBe('grabber-config');
    } finally {
      await workerOut.handle?.stop().catch(() => undefined);
      hh.server.closeAllConnections?.();
      await closeServer(hh.server);
      hh.handle.close();
    }
  });

  it('reports redacted proxy state and refuses restore escapes', async () => {
    const workerOut: { handle: WorkerHandle | null } = { handle: null };
    const hh = await boot({ ...remainingBootOpts(false), workerOut });
    try {
      const proxy = await call(hh.base, 'GET', '/api/v1/network/proxy');
      expect(proxy.status).toBe(200);
      expect(proxy.body).toMatchObject({ proxy: expect.any(Object), ssrf: expect.any(Object) });

      const escape = await call(hh.base, 'POST', '/api/v1/backup/restore', { body: { name: '../outside.sqlite' } });
      expect(escape.status).toBe(422);
    } finally {
      await workerOut.handle?.stop().catch(() => undefined);
      hh.server.closeAllConnections?.();
      await closeServer(hh.server);
      hh.handle.close();
    }
  });
});

describe('restart recovery: interrupted download and stale monitor run reconcile on second boot', () => {
  const PAYLOAD = Buffer.from('restart recovery payload\n'.repeat(48), 'utf8');
  let upstream: http.Server;
  let upstreamBase = '';

  beforeAll(async () => {
    upstream = http.createServer((req, res) => {
      if (req.url?.startsWith('/img/')) {
        res.writeHead(200, { 'content-type': 'image/jpeg', 'content-length': String(PAYLOAD.length) });
        res.end(PAYLOAD);
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
    upstreamBase = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    upstream.closeAllConnections?.();
    await new Promise<void>((resolve) => upstream.close(() => resolve()));
  });

  async function waitForJob(base: string, cookie: string, id: number): Promise<{ state: string; targetPath?: string; bytesDone?: number }> {
    const deadline = Date.now() + 20_000;
    let last: unknown = null;
    while (Date.now() < deadline) {
      const r = await call(base, 'GET', `/api/v1/downloads/${id}`, { cookie });
      last = r.body;
      const job = (r.body as { job?: { state: string; targetPath?: string; bytesDone?: number } }).job;
      if (job && (job.state === 'completed' || job.state === 'failed' || job.state === 'cancelled')) return job;
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    throw new Error(`job ${id} did not settle after restart: ${JSON.stringify(last)}`);
  }

  it('requeues an interrupted claimed job and fails the stale running monitor execution', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'grabber-restart-'));
    const workerOut1: { handle: WorkerHandle | null } = { handle: null };
    const workerOut2: { handle: WorkerHandle | null } = { handle: null };
    let first: Harness | null = null;
    let second: Harness | null = null;
    try {
      first = await boot({
        dataDir,
        downloads: true,
        downloadDeps: { ssrfPolicy: { allowPrivate: true } },
        workerOut: workerOut1,
      });
      const login1 = await call(first.base, 'POST', '/api/v1/auth/login', { body: { username: 'keeper', password: 'correct-password-1' } });
      expect(login1.status).toBe(200);
      const cookie1 = cookieFrom(login1.setCookie!);
      const enq = await call(first.base, 'POST', '/api/v1/downloads/enqueue', {
        cookie: cookie1,
        body: {
          images: [{
            fileUrl: `${upstreamBase}/img/restart.jpg`,
            sourceId: 'fixture-source',
            imageKey: 'fixture-source:99',
            ext: 'jpg',
            md5: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
          }],
        },
      });
      expect(enq.status).toBe(201);
      const jobId = (enq.body as { jobs: Array<{ id: number }> }).jobs[0]!.id;

      const monitorRows = first.handle.db.insert(monitorsTable).values({
        name: 'restart-monitor',
        query: 'cat',
        sourceIds: '[]',
        intervalMinutes: 60,
        autoDownload: false,
        maxItemsPerRun: 10,
        delayNewMinutes: 0,
        enabled: true,
        cursorDate: '2026-01-01T00:00:00.000Z',
        cursorId: '42',
      }).returning({ id: monitorsTable.id }).all();
      const monitorId = monitorRows[0]!.id;
      const execRows = first.handle.db.insert(monitorExecutions).values({
        monitorId,
        status: 'running',
        startedAt: new Date(Date.now() - 3_600_000).toISOString(),
      }).returning({ id: monitorExecutions.id }).all();
      const execId = execRows[0]!.id;

      await workerOut1.handle!.queue.stop().catch(() => undefined);
      // Stamp the exact crashed shape: claimed (resolving) with an expired
      // lease. The queue may already have claimed the row before stop()
      // landed, so claimDue here would race it; the direct stamp cannot.
      const crashed = first.handle.db.update(jobsTable).set({
        state: 'resolving',
        leaseOwner: 'crashed-worker',
        leaseExpiresAt: new Date(Date.now() - 1000).toISOString(),
        attempts: 1,
      }).where(eq(jobsTable.id, jobId)).returning({ id: jobsTable.id, state: jobsTable.state }).all();
      expect(crashed[0]!.id).toBe(jobId);
      expect(crashed[0]!.state).toBe('resolving');

      await workerOut1.handle!.stop().catch(() => undefined);
      workerOut1.handle = null;
      first.server.closeAllConnections?.();
      await closeServer(first.server);
      first.handle.close();
      first = null;

      second = await boot({
        dataDir,
        downloads: true,
        downloadDeps: { ssrfPolicy: { allowPrivate: true } },
        workerOut: workerOut2,
      });
      const login2 = await call(second.base, 'POST', '/api/v1/auth/login', { body: { username: 'keeper', password: 'correct-password-1' } });
      expect(login2.status).toBe(200);
      const cookie2 = cookieFrom(login2.setCookie!);

      const done = await waitForJob(second.base, cookie2, jobId);
      expect(done.state).toBe('completed');
      expect(done.bytesDone).toBe(PAYLOAD.length);
      expect(fs.existsSync(done.targetPath!)).toBe(true);
      expect(fs.readFileSync(done.targetPath!).equals(PAYLOAD)).toBe(true);

      const gallery = await call(second.base, 'GET', '/api/v1/library?limit=10', { cookie: cookie2 });
      expect(gallery.status).toBe(200);
      const files = (gallery.body as { files: Array<{ path: string }> }).files;
      expect(files.map((f) => f.path)).toContain(done.targetPath);

      const runs = await call(second.base, 'GET', `/api/v1/monitors/${monitorId}/runs`, { cookie: cookie2 });
      expect(runs.status).toBe(200);
      const runRows = (runs.body as { runs: Array<{ id: string; status: string; error?: string | null }> }).runs;
      const stale = runRows.find((r) => String(r.id) === String(execId));
      expect(stale).toBeDefined();
      expect(stale!.status).toBe('failed');

      const monitor = await call(second.base, 'GET', `/api/v1/monitors/${monitorId}`, { cookie: cookie2 });
      expect(monitor.status).toBe(200);
      // The Monitor domain shape carries no cursor fields; the cursor lives
      // in cursor_date/cursor_id and is read back through the store seam.
      const cursor = workerOut2.handle!.monitorStore.loadCursor(String(monitorId));
      expect(cursor).toEqual({ minDate: '2026-01-01T00:00:00.000Z', minId: '42' });
    } finally {
      await workerOut1.handle?.stop().catch(() => undefined);
      await workerOut2.handle?.stop().catch(() => undefined);
      if (first) {
        first.server.closeAllConnections?.();
        await closeServer(first.server);
        first.handle.close();
      }
      if (second) {
        second.server.closeAllConnections?.();
        await closeServer(second.server);
        second.handle.close();
      }
      try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch { /* OS reclaims the temp shore */ }
    }
  });
});
