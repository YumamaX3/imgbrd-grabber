/**
 * Runtime configuration from environment variables, validated once at boot.
 * Every path defaults under /config or /downloads for the container, but the
 * defaults also work on a dev host through GRABBER_DATA_DIR.
 */
import path from 'node:path';
import { AppError } from '@grabber/shared';

export interface AppConfig {
  port: number;
  host: string;
  tz: string;
  dataDir: string;
  configDir: string;
  downloadsDir: string;
  cacheDir: string;
  tmpDir: string;
  databaseUrl: string | null;
  databaseDriver: 'sqlite' | 'postgres';
  logLevel: string;
  logPretty: boolean;
  workerConcurrency: number;
  perSourceConcurrency: number;
  workerMode: 'inline' | 'separate';
  httpProxy: string | null;
  httpsProxy: string | null;
  socksProxy: string | null;
  userAgent: string | null;
  authRequired: boolean;
  sessionSecret: string | null;
  ssrfAllowHosts: string[];
  ssrfAllowPrivate: boolean;
  maxDownloadBytes: number;
  requestTimeoutMs: number;
  sourceSandboxTimeoutMs: number;
  oidcIssuer: string | null;
  oidcClientId: string | null;
  oidcClientSecret: string | null;
  publicUrl: string | null;
  cookieSecure: 'auto' | 'always' | 'never';
  contentVisibility: 'all' | 'hide-explicit' | 'safe-only';
}

function num(v: string | undefined, def: number): number {
  if (v === undefined || v === '') return def;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new AppError('VALIDATION', `Invalid number in environment: ${v}`);
  return n;
}

function bool(v: string | undefined, def = false): boolean {
  if (v === undefined || v === '') return def;
  return v === '1' || v.toLowerCase() === 'true' || v.toLowerCase() === 'yes';
}

export function loadConfig(env: Record<string, string | undefined> = process.env): AppConfig {
  const dataDir = env.GRABBER_DATA_DIR ? path.resolve(env.GRABBER_DATA_DIR) : path.resolve('/config');
  const configDir = env.CONFIG_DIR ? path.resolve(env.CONFIG_DIR) : dataDir;
  const downloadsDir = env.DOWNLOADS_DIR ? path.resolve(env.DOWNLOADS_DIR) : path.resolve('/downloads');
  const cacheDir = env.CACHE_DIR ? path.resolve(env.CACHE_DIR) : path.resolve(dataDir, 'cache');
  const tmpDir = env.TMP_DIR ? path.resolve(env.TMP_DIR) : path.resolve('/tmp');

  const databaseUrl = env.DATABASE_URL ?? null;
  const databaseDriver = (env.DATABASE_DRIVER ?? (databaseUrl?.startsWith('postgres') ? 'postgres' : 'sqlite')) as
    | 'sqlite'
    | 'postgres';

  const cfg: AppConfig = {
    port: num(env.PORT, 8787),
    host: env.HOST ?? '0.0.0.0',
    tz: env.TZ ?? 'UTC',
    dataDir,
    configDir,
    downloadsDir,
    cacheDir,
    tmpDir,
    databaseUrl,
    databaseDriver,
    logLevel: env.LOG_LEVEL ?? 'info',
    logPretty: bool(env.LOG_PRETTY, env.NODE_ENV !== 'production'),
    workerConcurrency: Math.max(1, num(env.WORKER_CONCURRENCY, 3)),
    perSourceConcurrency: Math.max(1, num(env.PER_SOURCE_CONCURRENCY, 2)),
    workerMode: (env.WORKER_MODE === 'separate' ? 'separate' : 'inline'),
    httpProxy: env.HTTP_PROXY ?? null,
    httpsProxy: env.HTTPS_PROXY ?? null,
    socksProxy: env.SOCKS_PROXY ?? null,
    userAgent: env.USER_AGENT ?? null,
    authRequired: bool(env.AUTH_REQUIRED, true),
    sessionSecret: env.SESSION_SECRET ?? null,
    ssrfAllowHosts: (env.SSRF_ALLOW_HOSTS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
    ssrfAllowPrivate: bool(env.SSRF_ALLOW_PRIVATE),
    maxDownloadBytes: num(env.MAX_DOWNLOAD_BYTES, 2 * 1024 * 1024 * 1024),
    requestTimeoutMs: num(env.REQUEST_TIMEOUT_MS, 120_000),
    sourceSandboxTimeoutMs: num(env.SOURCE_SANDBOX_TIMEOUT_MS, 10_000),
    oidcIssuer: env.OIDC_ISSUER ?? null,
    oidcClientId: env.OIDC_CLIENT_ID ?? null,
    oidcClientSecret: env.OIDC_CLIENT_SECRET ?? null,
    publicUrl: env.PUBLIC_URL ?? null,
    cookieSecure: (env.COOKIE_SECURE as AppConfig['cookieSecure']) ?? 'auto',
    contentVisibility: (env.CONTENT_VISIBILITY as AppConfig['contentVisibility']) ?? 'all',
  };

  if (cfg.databaseDriver === 'postgres' && !databaseUrl) {
    throw new AppError('VALIDATION', 'DATABASE_DRIVER=postgres requires DATABASE_URL');
  }
  if (cfg.workerConcurrency > 32) throw new AppError('VALIDATION', 'WORKER_CONCURRENCY is capped at 32');
  return cfg;
}

/** SQLite file location (or the postgres URL). */
export function databaseLocation(cfg: AppConfig): string {
  if (cfg.databaseDriver === 'postgres') return cfg.databaseUrl!;
  if (cfg.databaseUrl?.startsWith('file:')) return cfg.databaseUrl.slice(5);
  return path.join(cfg.configDir, 'db', 'grabber.sqlite');
}
