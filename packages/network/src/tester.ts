/**
 * Connectivity diagnostics. Every probe goes through httpRequest, so the
 * SSRF policy (scheme/host/DNS/redirect checks, pinned addresses) applies
 * unchanged; failures are reported, never thrown.
 */
import { httpRequest, type SourceRuntime } from '@grabber/source-engine';
import type { SsrfPolicy } from '@grabber/shared';
import { redactProxyUrl } from './proxy.js';

export interface ConnectivityResult {
  ok: boolean;
  status?: number;
  latencyMs: number;
  error?: string;
  finalUrl?: string;
}

export interface TestProxyOptions {
  policy: SsrfPolicy;
  timeoutMs?: number;
  /** Safe probe URL to fetch through the proxy. Defaults to a public probe. */
  probeUrl?: string;
  userAgent?: string;
  headers?: Record<string, string>;
}

const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_PROBE_URL = 'https://example.com/';

/**
 * Probe a proxy by fetching `probeUrl` through it. A proxy that rejects
 * the connection surfaces as { ok: false, error } rather than a throw.
 */
export async function testProxy(
  proxyUrl: string | null | undefined,
  opts: TestProxyOptions,
): Promise<ConnectivityResult> {
  const started = Date.now();
  const probeUrl = opts.probeUrl ?? DEFAULT_PROBE_URL;
  try {
    const res = await httpRequest(probeUrl, {
      policy: opts.policy,
      timeoutMs: opts.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      proxyUrl: proxyUrl ?? null,
      userAgent: opts.userAgent,
      headers: opts.headers,
    });
    return { ok: res.status < 400, status: res.status, latencyMs: Date.now() - started, finalUrl: res.finalUrl };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return { ok: false, latencyMs: Date.now() - started, error: redactProxyUrl(proxyUrl) ? `${message} (via ${redactProxyUrl(proxyUrl)})` : message };
  }
}

export interface TestSourceConnectivityParams {
  baseUrl: string;
  policy: SsrfPolicy;
  proxyUrl?: string | null;
  timeoutMs?: number;
  userAgent?: string;
  headers?: Record<string, string>;
  /** Probe path appended to baseUrl. Default '/'. */
  probePath?: string;
}

/**
 * Probe a source's base URL directly (scheme/host taken from baseUrl so a
 * SourceRuntime-ish shape works without a loaded model).
 */
export async function testSourceConnectivity(
  params: TestSourceConnectivityParams,
): Promise<ConnectivityResult> {
  const started = Date.now();
  const base = params.baseUrl.endsWith('/') ? params.baseUrl : `${params.baseUrl}/`;
  const url = new URL(params.probePath ?? '', base).toString();
  try {
    const res = await httpRequest(url, {
      policy: params.policy,
      timeoutMs: params.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      proxyUrl: params.proxyUrl ?? null,
      userAgent: params.userAgent,
      headers: params.headers,
    });
    return { ok: res.status < 400, status: res.status, latencyMs: Date.now() - started, finalUrl: res.finalUrl };
  } catch (e) {
    return { ok: false, latencyMs: Date.now() - started, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Convenience: probe using a SourceRuntime's connection fields directly. */
export async function testSourceRuntime(
  rt: Pick<SourceRuntime, 'baseUrl' | 'policy' | 'proxyUrl' | 'userAgent' | 'timeoutMs' | 'headers'>,
  opts: { probePath?: string } = {},
): Promise<ConnectivityResult> {
  return testSourceConnectivity({
    baseUrl: rt.baseUrl,
    policy: rt.policy,
    proxyUrl: rt.proxyUrl,
    timeoutMs: rt.timeoutMs,
    userAgent: rt.userAgent,
    headers: rt.headers,
    probePath: opts.probePath,
  });
}
