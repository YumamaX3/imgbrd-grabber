/**
 * Proxy resolution for every outbound request.
 *
 * Precedence: profile > source > global. A no_proxy match wins over all of
 * them (the caller sends that host directly). The returned URL carries auth
 * only when the winning config supplied it; `redacted` is the log-safe form.
 */
import { AppError } from '@grabber/shared';

/** One layer's proxy settings. `enabled: false` explicitly disables proxying at that layer. */
export interface ProxyConfig {
  enabled?: boolean;
  /** e.g. "http://proxy.local:8080" or "proxy.local:8080" (scheme optional). */
  url?: string;
  host?: string;
  port?: number;
  protocol?: string;
  username?: string;
  password?: string;
  /** Comma/space separated no_proxy entries; NO_PROXY env semantics. */
  noProxy?: string;
}

export interface ProxyResolutionInput {
  global?: ProxyConfig | null;
  perSource?: Record<string, ProxyConfig>;
  perProfile?: Record<string, ProxyConfig>;
  sourceId?: string;
  profileId?: string;
  /** Target host (or URL) the no_proxy list is checked against. */
  target?: string;
  env?: Record<string, string | undefined>;
}

export interface ProxyResolution {
  /** Full proxy URL with auth, or null when bypassed/disabled/unconfigured. */
  proxyUrl: string | null;
  /** Log-safe form of proxyUrl (password replaced with ***). */
  redacted: string | null;
  /** Which layer won: 'profile' | 'source' | 'global' | null. */
  layer: 'profile' | 'source' | 'global' | null;
  /** True when a no_proxy entry matched and the proxy is bypassed. */
  bypassed: boolean;
}

/** Parse a NO_PROXY value into normalized entries (lowercase, no leading dot). */
export function parseNoProxy(raw: string | undefined | null): string[] {
  if (!raw) return [];
  const out: string[] = [];
  for (const part of raw.split(/[,\s]+/)) {
    const trimmed = part.trim().toLowerCase();
    if (!trimmed) continue;
    // Strip an optional :port suffix and leading dot; keep "*" as-is.
    const entry = trimmed.startsWith('.') ? trimmed.slice(1) : trimmed;
    out.push(entry.replace(/:\d+$/, ''));
  }
  return out;
}

/**
 * Does `host` match any no_proxy entry?
 * - "*" matches everything.
 * - "example.com" matches example.com and any subdomain (suffix semantics).
 * - A leading "*.": same suffix semantics.
 * - IP literals match only exactly.
 */
export function matchesNoProxy(host: string, entries: string[]): boolean {
  const h = host.trim().toLowerCase().replace(/:\d+$/, '');
  if (!h) return false;
  const isIp = /^\d{1,3}(\.\d{1,3}){3}$/.test(h) || h.includes(':');
  for (const raw of entries) {
    const entry = raw.trim().toLowerCase();
    if (!entry) continue;
    if (entry === '*') return true;
    const base = entry.startsWith('*.') ? entry.slice(2) : entry.startsWith('.') ? entry.slice(1) : entry;
    if (isIp) {
      if (h === base) return true;
      continue;
    }
    if (h === base || h.endsWith(`.${base}`)) return true;
  }
  return false;
}

function hostOf(target: string): string {
  try {
    return new URL(target.includes('://') ? target : `http://${target}`).hostname;
  } catch {
    return target;
  }
}

function buildUrl(cfg: ProxyConfig): { url: string; redacted: string } {
  let raw = cfg.url?.trim() ?? '';
  if (!raw && cfg.host) {
    const protocol = cfg.protocol ?? 'http';
    raw = `${protocol}://${cfg.host}${cfg.port ? `:${cfg.port}` : ''}`;
  }
  if (!raw) throw new AppError('VALIDATION', 'Proxy config has no url or host');
  if (!raw.includes('://')) raw = `http://${raw}`;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new AppError('VALIDATION', `Invalid proxy URL: ${raw}`);
  }
  if (!u.hostname) throw new AppError('VALIDATION', `Proxy URL has no host: ${raw}`);
  if (cfg.username) u.username = cfg.username;
  if (cfg.password !== undefined) u.password = cfg.password;
  const red = new URL(u.toString());
  if (red.password) red.password = '***';
  return { url: u.toString(), redacted: red.toString() };
}

/**
 * Resolve the proxy for one request. Profile beats source beats global;
 * an explicit `enabled: false` at the winning layer disables proxying.
 * no_proxy (from the winning layer, else global, else env NO_PROXY/no_proxy)
 * bypasses the proxy for matching hosts.
 */
export function resolveProxy(input: ProxyResolutionInput): ProxyResolution {
  const env = input.env ?? (typeof process !== 'undefined' ? process.env : {});
  const layers: { name: 'profile' | 'source' | 'global'; cfg: ProxyConfig | null | undefined }[] = [
    { name: 'profile', cfg: input.profileId ? input.perProfile?.[input.profileId] : undefined },
    { name: 'source', cfg: input.sourceId ? input.perSource?.[input.sourceId] : undefined },
    { name: 'global', cfg: input.global },
  ];
  const picked = layers.find((l) => l.cfg !== undefined && l.cfg !== null);
  const cfg = picked?.cfg ?? null;
  const layer = picked ? picked.name : null;

  const noProxyRaw =
    cfg?.noProxy ??
    input.global?.noProxy ??
    env.NO_PROXY ??
    env.no_proxy;
  const targetHost = input.target ? hostOf(input.target) : '';
  if (targetHost && noProxyRaw && matchesNoProxy(targetHost, parseNoProxy(noProxyRaw))) {
    return { proxyUrl: null, redacted: null, layer, bypassed: true };
  }
  if (!cfg || cfg.enabled === false) {
    return { proxyUrl: null, redacted: null, layer, bypassed: false };
  }
  const { url, redacted } = buildUrl(cfg);
  return { proxyUrl: url, redacted, layer, bypassed: false };
}

/** Log-safe form of any proxy URL (password -> ***). Non-URLs pass through redacted-less. */
export function redactProxyUrl(proxyUrl: string | null | undefined): string | null {
  if (!proxyUrl) return null;
  try {
    const u = new URL(proxyUrl);
    if (u.password) u.password = '***';
    return u.toString();
  } catch {
    return proxyUrl;
  }
}
