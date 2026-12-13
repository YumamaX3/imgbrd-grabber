/**
 * The single HTTP path used by the source engine, the download engine and the
 * library fetcher. Every request goes through SSRF validation; connections are
 * pinned to the validated DNS answer so a rebinding resolver cannot redirect
 * the socket after the check.
 */
import { Agent, ProxyAgent, fetch as undiciFetch, type Dispatcher } from 'undici';
import { AppError, validateUrl, type SsrfPolicy } from '@grabber/shared';

export interface CookieJar {
  get(domain: string): string | undefined;
  set(domain: string, cookie: string): void;
}

export class MemoryCookieJar implements CookieJar {
  private readonly byDomain = new Map<string, Map<string, string>>();
  get(domain: string): string | undefined {
    const cookies = this.byDomain.get(domain.toLowerCase());
    if (!cookies || cookies.size === 0) return undefined;
    return [...cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  }
  set(domain: string, cookie: string): void {
    const d = domain.toLowerCase();
    let cookies = this.byDomain.get(d);
    if (!cookies) {
      cookies = new Map();
      this.byDomain.set(d, cookies);
    }
    for (const part of cookie.split(/,(?=[^;]+?=)/)) {
      const pair = part.split(';')[0]?.trim();
      if (!pair) continue;
      const eq = pair.indexOf('=');
      if (eq <= 0) continue;
      cookies.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
    }
  }
  entries(): [string, [string, string][]][] {
    return [...this.byDomain].map(([d, m]) => [d, [...m]]);
  }
}

export interface HttpClientOptions {
  policy: SsrfPolicy;
  timeoutMs?: number;
  proxyUrl?: string | null;
  userAgent?: string;
  maxRedirects?: number;
  jar?: CookieJar;
  headers?: Record<string, string>;
}

export interface HttpResult {
  status: number;
  headers: Record<string, string>;
  body: string;
  finalUrl: string;
}

type LookupFamily = number | 'IPv4' | 'IPv6';

function familyNumber(family: LookupFamily): 4 | 6 | undefined {
  if (family === 'IPv4') return 4;
  if (family === 'IPv6') return 6;
  if (family === 4 || family === 6) return family;
  return undefined;
}

export function pinnedLookup(
  addresses: { address: string; family: 4 | 6 }[],
): (hostname: string, options: { all?: boolean; family?: LookupFamily } | undefined, cb: (...args: never[]) => void) => void {
  if (addresses.length === 0) throw new AppError('NETWORK', 'No validated address to connect to');
  const pinned = addresses.map((a) => ({ address: a.address, family: a.family }));
  // Dual shape: { all: true } (undici) takes the array, all: false takes scalars.
  // Entries are already SSRF-validated, so answering from them runs no fresh DNS.
  return (_hostname, options, cb) => {
    const done = cb as (...args: unknown[]) => void;
    const wanted = options?.family === undefined ? undefined : familyNumber(options.family);
    const matching = wanted ? pinned.filter((a) => a.family === wanted) : pinned;
    const usable = matching.length > 0 ? matching : pinned;
    if (options?.all) {
      done(null, usable);
      return;
    }
    const first = usable[0]!;
    done(null, first.address, first.family);
  };
}

function pinnedDispatcher(addresses: { address: string; family: 4 | 6 }[], proxyUrl?: string | null): Dispatcher {
  const agentOptions = { connect: { lookup: pinnedLookup(addresses) } };
  return proxyUrl ? new ProxyAgent({ uri: proxyUrl, requestTls: {}, proxyTls: {}, ...agentOptions } as ConstructorParameters<typeof ProxyAgent>[0]) : new Agent(agentOptions);
}

const REDIRECT_CODES = new Set([301, 302, 303, 307, 308]);

/**
 * Perform one logical GET/POST with manual redirect handling.
 * Each hop is re-validated; cookies travel through the jar only for the
 * matching domain.
 */
export async function httpRequest(
  rawUrl: string,
  opts: HttpClientOptions & { method?: 'GET' | 'POST'; body?: string; headers?: Record<string, string> },
): Promise<HttpResult> {
  const maxRedirects = opts.maxRedirects ?? 5;
  const timeoutMs = opts.timeoutMs ?? 60_000;
  let url = rawUrl;
  let method = opts.method ?? 'GET';
  let body = opts.body;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const target = await validateUrl(url, opts.policy);
    const dispatcher = pinnedDispatcher(target.addresses, opts.proxyUrl);
    const headers: Record<string, string> = {
      ...(opts.userAgent ? { 'user-agent': opts.userAgent } : {}),
      ...opts.headers,
      ...(body !== undefined ? { 'content-type': opts.headers?.['content-type'] ?? 'application/x-www-form-urlencoded' } : {}),
    };
    const cookie = opts.jar?.get(target.hostname);
    if (cookie) headers.cookie = cookie;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await undiciFetch(target.url, {
        method,
        headers,
        body,
        redirect: 'manual',
        signal: controller.signal,
        dispatcher,
      });
      const setCookie = res.headers.get('set-cookie');
      if (setCookie) opts.jar?.set(target.hostname, setCookie);

      if (REDIRECT_CODES.has(res.status)) {
        const location = res.headers.get('location');
        await res.body?.cancel();
        if (!location) throw new AppError('UPSTREAM', `Redirect ${res.status} without Location from ${url}`);
        url = new URL(location, target.url).toString();
        if (res.status === 303 || ((res.status === 301 || res.status === 302) && method === 'POST')) {
          method = 'GET';
          body = undefined;
        }
        continue;
      }

      const text = await res.text();
      const resultHeaders: Record<string, string> = {};
      res.headers.forEach((v, k) => {
        resultHeaders[k] = v;
      });
      return { status: res.status, headers: resultHeaders, body: text, finalUrl: target.url.toString() };
    } catch (e) {
      if (e instanceof AppError) throw e;
      if ((e as Error).name === 'AbortError') throw new AppError('TIMEOUT', `Request timed out after ${timeoutMs}ms: ${url}`);
      throw new AppError('NETWORK', `Request failed for ${url}: ${(e as Error).message}`);
    } finally {
      clearTimeout(timer);
    }
  }
  throw new AppError('UPSTREAM', `Too many redirects (>${maxRedirects}) starting at ${rawUrl}`);
}
