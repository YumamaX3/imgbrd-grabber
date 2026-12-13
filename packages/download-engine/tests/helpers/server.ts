import { createHash } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

export interface FixtureServer {
  url: string;
  origin: string;
  port: number;
  requests: { url: string; range: string | undefined }[];
  close(): Promise<void>;
}

/**
 * Local HTTP fixture. `body` is served at /file with Range support (206),
 * /redirect/<n> chains n hops before landing on /file, /redirect-to?url= redirects
 * anywhere, and /flaky/<fails> fails with 503 + Retry-After before succeeding.
 * A slow body can be streamed at /slow with a chunk interval.
 */
export async function startServer(body: Buffer, options: { slowChunkMs?: number } = {}): Promise<FixtureServer> {
  const requests: FixtureServer['requests'] = [];
  let flakyRemaining = 0;
  const server = http.createServer((req, res) => {
    const url = req.url ?? '/';
    requests.push({ url, range: req.headers.range });
    if (url === '/file') {
      const range = req.headers.range?.match(/^bytes=(\d+)-$/);
      if (range) {
        const start = Number(range[1]);
        if (start < body.length) {
          res.writeHead(206, {
            'content-length': body.length - start,
            'content-range': `bytes ${start}-${body.length - 1}/${body.length}`,
            'accept-ranges': 'bytes',
          });
          res.end(body.subarray(start));
          return;
        }
        res.writeHead(416, { 'content-range': `bytes */${body.length}` });
        res.end();
        return;
      }
      res.writeHead(200, { 'content-length': body.length, 'accept-ranges': 'bytes' });
      res.end(body);
      return;
    }
    const chain = url.match(/^\/redirect\/(\d+)$/);
    if (chain) {
      const n = Number(chain[1]);
      res.writeHead(302, { location: n <= 1 ? '/file' : `/redirect/${n - 1}` });
      res.end();
      return;
    }
    if (url.startsWith('/redirect-to')) {
      const target = new URL(url, 'http://x').searchParams.get('url') ?? '/file';
      res.writeHead(302, { location: target });
      res.end();
      return;
    }
    const flaky = url.match(/^\/flaky\/(\d+)$/);
    if (flaky) {
      if (flakyRemaining === 0) flakyRemaining = Number(flaky[1]);
      if (flakyRemaining > 0) {
        flakyRemaining -= 1;
        res.writeHead(503, { 'retry-after': '0' });
        res.end('busy');
        return;
      }
      res.writeHead(200, { 'content-length': body.length });
      res.end(body);
      return;
    }
    if (url === '/slow') {
      res.writeHead(200, { 'content-length': body.length });
      let offset = 0;
      const chunk = Math.max(1, Math.floor(body.length / 8));
      const timer = setInterval(() => {
        if (offset >= body.length) {
          clearInterval(timer);
          res.end();
          return;
        }
        res.write(body.subarray(offset, offset + chunk));
        offset += chunk;
      }, options.slowChunkMs ?? 20);
      req.on('close', () => clearInterval(timer));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, '::', resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://localhost:${port}`,
    origin: `localhost:${port}`,
    port,
    requests,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

export function md5(data: Buffer): string {
  return createHash('md5').update(data).digest('hex');
}

export function sha256(data: Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

export function payload(size: number): Buffer {
  const buf = Buffer.alloc(size);
  for (let i = 0; i < size; i++) buf[i] = (i * 31 + 7) & 0xff;
  return buf;
}
