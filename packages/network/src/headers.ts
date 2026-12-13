/**
 * Default request headers: user-agent, custom headers, cookie.
 * TLS verification stays ON unless explicitly opted out here (surfaced as
 * a warning); the actual TLS knob lives on the HTTP agent options the
 * engine builds from `tls` on the returned object.
 */
import { logger } from '@grabber/shared';

export const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export interface HeaderLayer {
  userAgent?: string;
  headers?: Record<string, string>;
  cookie?: string;
  /** Explicit opt-in only. Never set by default. */
  insecureTls?: boolean;
}

export interface BuiltHeaders {
  headers: Record<string, string>;
  userAgent: string;
  /** True only when some layer explicitly opted in. Caller MUST warn/audit. */
  insecureTls: boolean;
  warnings: string[];
}

const lc = (k: string): string => k.toLowerCase();

function mergeInto(target: Record<string, string>, layer: HeaderLayer | undefined | null): void {
  if (!layer) return;
  if (layer.headers) {
    for (const [k, v] of Object.entries(layer.headers)) {
      if (v === undefined || v === null) continue;
      // Header names are case-insensitive: drop any earlier casing.
      for (const existing of Object.keys(target)) {
        if (lc(existing) === lc(k)) delete target[existing];
      }
      target[k] = v;
    }
  }
  if (layer.cookie) {
    for (const existing of Object.keys(target)) {
      if (lc(existing) === 'cookie') delete target[existing];
    }
    target.cookie = layer.cookie;
  }
}

/**
 * Merge layers in order: global < per-source < per-profile < per-request.
 * A later `userAgent` replaces earlier ones; custom headers merge by name
 * (case-insensitive); a later cookie replaces earlier ones.
 */
export function buildHeaders(input: {
  global?: HeaderLayer | null;
  perSource?: HeaderLayer | null;
  perProfile?: HeaderLayer | null;
  perRequest?: HeaderLayer | null;
}): BuiltHeaders {
  const headers: Record<string, string> = {};
  let userAgent = DEFAULT_USER_AGENT;
  let insecureTls = false;
  const warnings: string[] = [];

  for (const layer of [input.global, input.perSource, input.perProfile, input.perRequest]) {
    if (!layer) continue;
    if (layer.userAgent) userAgent = layer.userAgent;
    mergeInto(headers, layer);
    if (layer.insecureTls) insecureTls = true;
  }
  if (!('user-agent' in headers) && !Object.keys(headers).some((k) => lc(k) === 'user-agent')) {
    headers['user-agent'] = userAgent;
  } else {
    const uaKey = Object.keys(headers).find((k) => lc(k) === 'user-agent');
    if (uaKey) userAgent = headers[uaKey] ?? userAgent;
  }
  if (insecureTls) {
    const msg = 'TLS certificate verification disabled by explicit opt-in (insecureTls)';
    warnings.push(msg);
    logger().warn({ insecureTls: true }, msg);
  }
  return { headers, userAgent, insecureTls, warnings };
}

/** Log-safe copy: cookie/authorization values redacted. */
export function redactHeaders(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    const lk = lc(k);
    out[k] = lk === 'cookie' || lk === 'authorization' || lk === 'set-cookie' ? '[redacted]' : v;
  }
  return out;
}
