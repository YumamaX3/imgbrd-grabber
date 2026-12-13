import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  RateLimiter,
  buildHeaders,
  matchesNoProxy,
  parseNoProxy,
  redactHeaders,
  redactProxyUrl,
  resolveProxy,
  testProxy,
  testSourceConnectivity,
} from '../src/index.js';

const delay = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
// Short real delays are deliberate: the limiter measures wall-clock spacing
// (Date.now + setTimeout) by contract, so fake timers cannot prove the
// interval/concurrency laws without reimplementing the clock under test.
describe('resolveProxy precedence', () => {
  it('profile beats source beats global', () => {
    const input = {
      global: { url: 'http://global.local:1000' },
      perSource: { 'src-1': { url: 'http://source.local:2000' } },
      perProfile: { 'prof-1': { url: 'http://profile.local:3000' } },
    };
    expect(resolveProxy({ ...input, sourceId: 'src-1', profileId: 'prof-1', env: {} }).layer).toBe('profile');
    expect(resolveProxy({ ...input, sourceId: 'src-1', env: {} }).layer).toBe('source');
    expect(resolveProxy({ ...input, env: {} }).layer).toBe('global');
  });

  it('explicit disable at the winning layer turns proxying off', () => {
    const r = resolveProxy({
      global: { url: 'http://global.local:1000' },
      perSource: { a: { enabled: false } },
      sourceId: 'a',
      env: {},
    });
    expect(r.proxyUrl).toBeNull();
    expect(r.layer).toBe('source');
  });

  it('builds host/port and auth, redacted form masks the password', () => {
    const r = resolveProxy({
      global: { protocol: 'http', host: 'proxy.local', port: 8080, username: 'u', password: 's3cret' },
      env: {},
    });
    expect(r.proxyUrl).toContain('u:s3cret@proxy.local:8080');
    expect(r.redacted).toContain('***');
    expect(r.redacted).not.toContain('s3cret');
    expect(redactProxyUrl('http://u:p@h:1')).not.toContain(':p@');
  });

  it('no config yields no proxy', () => {
    expect(resolveProxy({ env: {} }).proxyUrl).toBeNull();
  });
});

describe('no_proxy matching', () => {
  it('parses comma lists and strips leading dots and ports', () => {
    expect(parseNoProxy('.example.com, 10.0.0.1:8080 other.org')).toEqual([
      'example.com',
      '10.0.0.1',
      'other.org',
    ]);
  });

  it('exact and suffix (subdomain) matches', () => {
    const entries = parseNoProxy('example.com');
    expect(matchesNoProxy('example.com', entries)).toBe(true);
    expect(matchesNoProxy('sub.example.com', entries)).toBe(true);
    expect(matchesNoProxy('notexample.com', entries)).toBe(false);
    expect(matchesNoProxy('example.com.evil.org', entries)).toBe(false);
  });

  it('"*" matches everything and "*.domain" behaves like a suffix', () => {
    expect(matchesNoProxy('anything.test', parseNoProxy('*'))).toBe(true);
    expect(matchesNoProxy('a.b.test', parseNoProxy('*.b.test'))).toBe(true);
    expect(matchesNoProxy('b.test', parseNoProxy('*.b.test'))).toBe(true);
  });

  it('IP literals match only exactly', () => {
    expect(matchesNoProxy('10.0.0.1', parseNoProxy('10.0.0.1'))).toBe(true);
    expect(matchesNoProxy('10.0.0.1', parseNoProxy('0.0.1'))).toBe(false);
  });

  it('no_proxy wins over a configured proxy (bypass)', () => {
    const r = resolveProxy({
      global: { url: 'http://proxy.local:8080', noProxy: 'internal.example.com' },
      target: 'https://api.internal.example.com/x',
      env: {},
    });
    expect(r.bypassed).toBe(true);
    expect(r.proxyUrl).toBeNull();
  });

  it('NO_PROXY from env is honoured when no layer names it', () => {
    const r = resolveProxy({
      global: { url: 'http://proxy.local:8080' },
      target: 'direct.local',
      env: { NO_PROXY: 'direct.local' },
    });
    expect(r.bypassed).toBe(true);
  });
});

describe('RateLimiter', () => {
  it('enforces the per-domain concurrency cap', async () => {
    const limiter = new RateLimiter({ perDomainConcurrency: 2, globalConcurrency: 10 });
    let active = 0;
    let peak = 0;
    const work = async (): Promise<void> => {
      active++;
      peak = Math.max(peak, active);
      await delay(60);
      active--;
    };
    await Promise.all([
      limiter.run({ domain: 'a.test' }, work),
      limiter.run({ domain: 'a.test' }, work),
      limiter.run({ domain: 'a.test' }, work),
      limiter.run({ domain: 'a.test' }, work),
      limiter.run({ domain: 'b.test' }, work),
    ]);
    expect(peak).toBeLessThanOrEqual(3); // 2 on a.test + 1 on b.test
    expect(peak).toBeGreaterThan(1);
    limiter.close();
  });

  it('enforces the global concurrency cap', async () => {
    const limiter = new RateLimiter({ perDomainConcurrency: 10, globalConcurrency: 2 });
    let active = 0;
    let peak = 0;
    const work = async (): Promise<void> => {
      active++;
      peak = Math.max(peak, active);
      await delay(50);
      active--;
    };
    await Promise.all(
      ['a.test', 'b.test', 'c.test', 'd.test'].map((d) => limiter.run({ domain: d }, work)),
    );
    expect(peak).toBe(2);
    limiter.close();
  });

  it('enforces the minimum interval between starts on a domain', async () => {
    const limiter = new RateLimiter({ perDomainConcurrency: 10, globalConcurrency: 10, minIntervalMs: 120 });
    const starts: number[] = [];
    await Promise.all(
      [0, 1, 2].map(() =>
        limiter.run({ domain: 'spaced.test' }, async () => {
          starts.push(Date.now());
        }),
      ),
    );
    expect(starts).toHaveLength(3);
    const sorted = [...starts].sort((a, b) => a - b);
    expect((sorted[1] ?? 0) - (sorted[0] ?? 0)).toBeGreaterThanOrEqual(100);
    expect((sorted[2] ?? 0) - (sorted[1] ?? 0)).toBeGreaterThanOrEqual(100);
    limiter.close();
  });

  it('bounds the waiter queue and rejects overflow', async () => {
    const limiter = new RateLimiter({ perDomainConcurrency: 1, globalConcurrency: 1, maxWaiters: 1 });
    const hold = await limiter.acquire({ domain: 'x.test' });
    const queued = limiter.acquire({ domain: 'x.test' });
    await expect(limiter.acquire({ domain: 'x.test' })).rejects.toThrowError(/queue full/);
    hold();
    const release = await queued;
    release();
    limiter.close();
  });

  it('close() rejects pending waiters', async () => {
    const limiter = new RateLimiter({ perDomainConcurrency: 1, globalConcurrency: 5 });
    const hold = await limiter.acquire({ domain: 'y.test' });
    const pending = limiter.acquire({ domain: 'y.test' });
    limiter.close();
    await expect(pending).rejects.toThrowError(/closed/);
    hold();
  });
});

describe('headers', () => {
  it('merges global < source < profile < request, case-insensitively', () => {
    const built = buildHeaders({
      global: { userAgent: 'UA-global', headers: { 'X-One': '1', Accept: 'text/html' } },
      perSource: { headers: { 'x-one': '2' } },
      perProfile: { cookie: 'a=b' },
      perRequest: { headers: { 'X-Two': '3' } },
    });
    expect(built.userAgent).toBe('UA-global');
    expect(built.headers['x-one']).toBe('2');
    expect(built.headers['X-One']).toBeUndefined();
    expect(built.headers.cookie).toBe('a=b');
    expect(built.headers['X-Two']).toBe('3');
  });

  it('defaults the user-agent and keeps TLS verification on', () => {
    const built = buildHeaders({});
    expect(built.headers['user-agent']).toBeTruthy();
    expect(built.insecureTls).toBe(false);
    expect(built.warnings).toEqual([]);
  });

  it('surfaces explicit insecureTls as a warning', () => {
    const built = buildHeaders({ perSource: { insecureTls: true } });
    expect(built.insecureTls).toBe(true);
    expect(built.warnings.join(' ')).toMatch(/TLS/);
  });

  it('redacts cookie and authorization headers for logs', () => {
    const red = redactHeaders({ cookie: 's=1', Authorization: 'Bearer x', 'x-ok': 'v' });
    expect(red.cookie).toBe('[redacted]');
    expect(red.Authorization).toBe('[redacted]');
    expect(red['x-ok']).toBe('v');
  });
});

describe('connectivity tester', () => {
  let server: http.Server;
  let base: string;

  beforeAll(async () => {
    server = http.createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('ok');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  it('reports ok against a local server under allowPrivate', async () => {
    const r = await testSourceConnectivity({ baseUrl: base, policy: { allowPrivate: true }, timeoutMs: 5000 });
    expect(r.ok).toBe(true);
    expect(r.status).toBe(200);
    expect(r.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it('reports a refused port as an error result, not a throw', async () => {
    const r = await testSourceConnectivity({
      baseUrl: 'http://127.0.0.1:1',
      policy: { allowPrivate: true },
      timeoutMs: 3000,
    });
    expect(r.ok).toBe(false);
    expect(r.error).toBeTruthy();
  });

  it('testProxy probes through httpRequest with the same SSRF policy', async () => {
    const ok = await testProxy(null, { policy: { allowPrivate: true }, probeUrl: `${base}/`, timeoutMs: 5000 });
    expect(ok.ok).toBe(true);
    const refused = await testProxy('http://user:pass@127.0.0.1:1', {
      policy: { allowPrivate: true },
      probeUrl: `${base}/`,
      timeoutMs: 3000,
    });
    expect(refused.ok).toBe(false);
    expect(refused.error).toBeTruthy();
    expect(refused.error).not.toContain('pass');
  });

  it('still honours SSRF: loopback refusal is reported, not fetched', async () => {
    const r = await testSourceConnectivity({ baseUrl: base, policy: {}, timeoutMs: 3000 });
    expect(r.ok).toBe(false);
    expect(r.error).toBeTruthy();
  });
});
