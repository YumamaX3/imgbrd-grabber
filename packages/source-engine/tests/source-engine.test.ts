import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { httpRequest, MemoryCookieJar, pinnedLookup, searchSource } from '../src/index.js';
import { SsrfError } from '@grabber/shared';

let server: http.Server;
let base: string;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    if (req.url === '/redirect-loopback') {
      res.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data/' });
      res.end();
      return;
    }
    if (req.url === '/redirect-local') {
      res.writeHead(301, { location: '/final' });
      res.end();
      return;
    }
    if (req.url === '/final') {
      res.writeHead(200, { 'content-type': 'text/plain', 'set-cookie': 'sid=abc123; Path=/' });
      res.end('arrived');
      return;
    }
    if (req.url === '/echo' && req.method === 'POST') {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => res.end(JSON.stringify({ method: req.method, body, ct: req.headers['content-type'] })));
      return;
    }
    res.end('hello');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => new Promise<void>((r) => server.close(() => r())));

describe('httpRequest', () => {
  it('refuses a loopback URL by default', async () => {
    await expect(httpRequest(`${base}/final`, { policy: {} })).rejects.toBeInstanceOf(SsrfError);
  });

  it('refuses a redirect from an allowed shore onto the metadata isle', async () => {
    await expect(
      httpRequest(`${base}/redirect-loopback`, { policy: { allowHosts: ['127.0.0.1'] } }),
    ).rejects.toThrow(/SSRF blocked/);
  });

  it('follows a same-host redirect and keeps cookies through the jar', async () => {
    const jar = new MemoryCookieJar();
    const res = await httpRequest(`${base}/redirect-local`, { policy: { allowPrivate: true }, jar });
    expect(res.status).toBe(200);
    expect(res.body).toBe('arrived');
    expect(res.finalUrl).toContain('/final');
    expect(jar.get('127.0.0.1')).toContain('sid=abc123');
  });

  it('POSTs JSON with the right content type', async () => {
    const res = await httpRequest(`${base}/echo`, {
      policy: { allowPrivate: true },
      method: 'POST',
      body: JSON.stringify({ a: 1 }),
      headers: { 'content-type': 'application/json' },
    });
    expect(JSON.parse(res.body)).toMatchObject({ method: 'POST', ct: 'application/json' });
  });

  it('times out a slow response', async () => {
    const slow = http.createServer(() => {
      /* never responds */
    });
    await new Promise<void>((r) => slow.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(slow.address() as AddressInfo).port}/x`;
    await expect(httpRequest(url, { policy: { allowPrivate: true }, timeoutMs: 150 })).rejects.toThrow(/timed out/);
    slow.closeAllConnections();
    await new Promise<void>((r) => slow.close(() => r()));
  });
});

describe('searchSource', () => {
  const source: ISource = {
    name: 'Probe',
    apis: {
      json: {
        name: 'JSON',
        auth: [],
        search: {
          url: () => `${base}/api/posts?tags=cat`,
          parse: (src: string) => ({
            images: (JSON.parse(src) as { posts: { id: number; tags: string; file_url: string }[] }).posts.map((p) => ({
              id: p.id,
              tags: p.tags,
              file_url: p.file_url,
            })),
            pageCount: 2,
          }),
        },
      },
    },
  };

  it('runs a model request through the host and normalizes the images', async () => {
    const real = server.listeners('request');
    server.removeAllListeners('request');
    server.on('request', (req, res) => {
      if (req.url?.startsWith('/api/posts')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ posts: [{ id: 7, tags: 'artist:someone general:cat_ears', file_url: `${base}/img/7.jpg` }] }));
        return;
      }
      for (const l of real) (l as (q: http.IncomingMessage, s: http.ServerResponse) => void)(req, res);
    });
    const page = await searchSource(
      { sourceId: 'probe', source, baseUrl: base, policy: { allowPrivate: true } },
      { query: 'cat', page: 1, limit: 10 },
    );
    expect(page.pageCount).toBe(2);
    expect(page.images).toHaveLength(1);
    const img = page.images[0]!;
    expect(img.key).toBe('probe:7');
    expect(img.ext).toBe('jpg');
    expect(img.tagsByType['artist']).toEqual(['someone']);
    expect(img.tags).toContainEqual({ name: 'cat_ears', type: 'general' });
  });
});

describe('pinnedLookup', () => {
  const addresses = [
    { address: '104.26.11.35', family: 4 as const },
    { address: '172.67.74.111', family: 4 as const },
  ];

  it('answers the full array when the caller asks for all addresses', () => {
    const lookup = pinnedLookup(addresses);
    let got: unknown[] = [];
    lookup('wallhaven.cc', { all: true }, ((err: Error | null, list?: unknown[]) => {
      expect(err).toBeNull();
      got = list ?? [];
    }) as never);
    expect(got).toEqual(addresses);
  });

  it('answers scalars when the caller does not ask for all addresses', () => {
    const lookup = pinnedLookup(addresses);
    let got: unknown[] = [];
    lookup('wallhaven.cc', { all: false }, ((err: Error | null, address?: string, family?: number) => {
      expect(err).toBeNull();
      got = [address, family];
    }) as never);
    expect(got).toEqual(['104.26.11.35', 4]);
  });

  const mixed = [
    { address: '104.26.11.35', family: 4 as const },
    { address: '2606:4700::1', family: 6 as const },
  ];

  it('honors the requested family in the scalar branch', () => {
    const lookup = pinnedLookup(mixed);
    let got: unknown[] = [];
    lookup('wallhaven.cc', { all: false, family: 6 }, ((err: Error | null, address?: string, family?: number) => {
      expect(err).toBeNull();
      got = [address, family];
    }) as never);
    expect(got).toEqual(['2606:4700::1', 6]);
  });

  it('falls back to the whole pin when no address matches the requested family', () => {
    const lookup = pinnedLookup(addresses);
    let got: unknown[] = [];
    lookup('wallhaven.cc', { all: false, family: 6 }, ((err: Error | null, address?: string, family?: number) => {
      expect(err).toBeNull();
      got = [address, family];
    }) as never);
    expect(got).toEqual(['104.26.11.35', 4]);
  });

  it('treats family 0 as no preference instead of narrowing to IPv4', () => {
    const lookup = pinnedLookup(mixed);
    let got: unknown[] = [];
    lookup('wallhaven.cc', { all: true, family: 0 }, ((err: Error | null, list?: unknown[]) => {
      expect(err).toBeNull();
      got = list ?? [];
    }) as never);
    expect(got).toEqual(mixed);
  });
});
