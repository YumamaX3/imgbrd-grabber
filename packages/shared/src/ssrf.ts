/**
 * SSRF guard for every user/source-controlled URL the platform fetches.
 *
 * Strategy (defense in depth):
 *  1. Scheme allowlist: http/https only.
 *  2. Hostname literal checks (reject localhost aliases, metadata hostnames).
 *  3. DNS resolve every name and reject any address in a forbidden range.
 *  4. The HTTP client connects to the *pinned validated address* (resolve then
 *     connect to that IP with the Host header preserved) so DNS rebinding
 *     between check and connect cannot win.
 *  5. Every redirect hop is re-validated with the same pipeline.
 */
import dns from 'node:dns/promises';
import net from 'node:net';

export interface SsrfPolicy {
  /** Hostnames explicitly allowed even if private (operator opt-in). */
  allowHosts?: string[];
  /** Whether private ranges are allowed at all (off by default). */
  allowPrivate?: boolean;
}

export class SsrfError extends Error {
  readonly url: string;
  constructor(url: string, reason: string) {
    super(`SSRF blocked for ${url}: ${reason}`);
    this.name = 'SsrfError';
    this.url = url;
  }
}

const BLOCKED_HOSTNAMES: Record<string, true> = {
  'localhost': true, 'localhost.localdomain': true, 'metadata': true,
  'metadata.google.internal': true, 'instance-data': true, '169.254.169.254.nip.io': true,
};

function ipv4ToInt(ip: string): number {
  return ip.split('.').reduce((acc, o) => ((acc << 8) | (parseInt(o, 10) & 0xff)) >>> 0, 0) >>> 0;
}

function inRange(ip: number, cidr: string): boolean {
  const [base, bits] = cidr.split('/');
  const b = ipv4ToInt(base!);
  const mask = bits === '0' ? 0 : (~0 << (32 - Number(bits))) >>> 0;
  return (ip & mask) === (b & mask);
}

const FORBIDDEN_V4 = [
  '0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16',
  '172.16.0.0/12', '192.0.0.0/24', '192.0.2.0/24', '192.168.0.0/16',
  '198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/4', '240.0.0.0/4',
];

/** Returns a reason string if forbidden, or null if the address is public. */
export function classifyAddress(address: string, family: 4 | 6): string | null {
  if (family === 4) {
    const ip = ipv4ToInt(address);
    for (const cidr of FORBIDDEN_V4) if (inRange(ip, cidr)) return `private/reserved IPv4 ${address} (${cidr})`;
    return null;
  }
  const lower = address.toLowerCase();
  const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return classifyAddress(mapped[1]!, 4);
  if (lower === '::' || lower === '::1') return `loopback IPv6 ${address}`;
  if (/^f[cd]/.test(lower)) return `unique-local IPv6 ${address}`;
  if (/^fe[89ab]/.test(lower)) return `link-local IPv6 ${address}`;
  if (/^ff/.test(lower)) return `multicast IPv6 ${address}`;
  return null;
}

export interface ValidatedTarget {
  url: URL;
  hostname: string;
  addresses: { address: string; family: 4 | 6 }[];
}

/** Validate a URL (no network inside except DNS). Throws SsrfError. */
export async function validateUrl(raw: string | URL, policy: SsrfPolicy = {}): Promise<ValidatedTarget> {
  let url: URL;
  try {
    url = typeof raw === 'string' ? new URL(raw) : raw;
  } catch {
    throw new SsrfError(String(raw), 'invalid URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new SsrfError(url.toString(), `scheme ${url.protocol} not allowed`);
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (policy.allowHosts?.some((h) => h.toLowerCase() === host)) {
    return { url, hostname: host, addresses: await resolveHost(host) };
  }
  if (BLOCKED_HOSTNAMES[host]) throw new SsrfError(url.toString(), `blocked hostname ${host}`);
  if (net.isIP(host)) {
    const family = net.isIPv4(host) ? 4 : 6;
    const reason = classifyAddress(host, family);
    if (reason && !policy.allowPrivate) throw new SsrfError(url.toString(), reason);
    return { url, hostname: host, addresses: [{ address: host, family }] };
  }
  const addresses = await resolveHost(host);
  if (addresses.length === 0) throw new SsrfError(url.toString(), `cannot resolve ${host}`);
  if (!policy.allowPrivate) {
    for (const a of addresses) {
      const reason = classifyAddress(a.address, a.family);
      if (reason) throw new SsrfError(url.toString(), reason);
    }
  }
  return { url, hostname: host, addresses };
}

async function resolveHost(host: string): Promise<{ address: string; family: 4 | 6 }[]> {
  if (net.isIP(host)) return [{ address: host, family: net.isIPv4(host) ? 4 : 6 }];
  try {
    const all = await dns.lookup(host, { all: true });
    return all.map((a) => ({ address: a.address, family: a.family as 4 | 6 }));
  } catch {
    return [];
  }
}

export function ssrfPolicyFromEnv(env: Record<string, string | undefined> = process.env): SsrfPolicy {
  const allowHosts = (env.SSRF_ALLOW_HOSTS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  return { allowHosts, allowPrivate: env.SSRF_ALLOW_PRIVATE === 'true' };
}
