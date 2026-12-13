import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SsrfError } from '@grabber/shared';
import { transfer, TransferError, type TransferPolicy } from '../src/transfer.js';
import { DiskFileSystem } from './helpers/disk.js';
import { md5, payload, sha256, startServer, type FixtureServer } from './helpers/server.js';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';

const BODY = payload(256 * 1024);

describe('transfer', () => {
  let fs: DiskFileSystem;
  let dir: string;
  let server: FixtureServer;

  const policy = (overrides: Partial<TransferPolicy> = {}): TransferPolicy => ({
    ssrf: { allowHosts: ['localhost'] },
    ...overrides,
  });

  beforeEach(async () => {
    fs = new DiskFileSystem();
    dir = await mkdtemp(path.join(tmpdir(), 'grabber-dl-'));
    server = await startServer(BODY, { slowChunkMs: 25 });
  });

  afterEach(async () => {
    await server.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('streams to .part and renames atomically, hashing while it goes', async () => {
    const target = path.join(dir, 'final.bin');
    const result = await transfer(fs, { url: `${server.url}/file`, targetPath: target }, policy());

    expect(result.bytesTotal).toBe(BODY.length);
    expect(result.md5).toBe(md5(BODY));
    expect(result.sha256).toBe(sha256(BODY));
    expect(await fs.stat(`${target}.part`)).toBeNull();
    expect(await readFile(target)).toEqual(BODY);
    expect(fs.synced).toContain(`${target}.part`);
  });

  it('resumes from an existing .part via Range and yields the whole file', async () => {
    const target = path.join(dir, 'resume.bin');
    const half = Math.floor(BODY.length / 2);
    await writeFile(`${target}.part`, BODY.subarray(0, half));

    const result = await transfer(fs, { url: `${server.url}/file`, targetPath: target }, policy());

    expect(result.resumedFrom).toBe(half);
    expect(server.requests.at(-1)?.range).toBe(`bytes=${half}-`);
    const data = await readFile(target);
    expect(data).toEqual(BODY);
    // A resumed file is hashed over both halves, prefix included.
    expect(result.sha256).toBe(sha256(BODY));
  });

  it('follows redirects and re-validates each hop', async () => {
    const target = path.join(dir, 'redirect.bin');
    const result = await transfer(fs, { url: `${server.url}/redirect/2`, targetPath: target }, policy());
    expect(result.finalUrl).toBe(`${server.url}/file`);
    expect(await readFile(target)).toEqual(BODY);
  });

  it('refuses a redirect that lands on 127.0.0.1', async () => {
    const target = path.join(dir, 'blocked.bin');
    const destination = `http://127.0.0.1:${server.port}/file`;
    const attempt = transfer(fs, { url: `${server.url}/redirect-to?url=${encodeURIComponent(destination)}`, targetPath: target }, policy());
    await expect(attempt).rejects.toBeInstanceOf(SsrfError);
    expect(await fs.stat(target)).toBeNull();
  });

  it('enforces maxBytes and leaves nothing at the final path', async () => {
    const target = path.join(dir, 'big.bin');
    await expect(
      transfer(fs, { url: `${server.url}/file`, targetPath: target }, policy({ maxBytes: 1024 })),
    ).rejects.toBeInstanceOf(TransferError);
    expect(await fs.stat(target)).toBeNull();
  });

  it('caps redirects', async () => {
    const target = path.join(dir, 'loop.bin');
    await expect(
      transfer(fs, { url: `${server.url}/redirect/9`, targetPath: target }, policy({ maxRedirects: 2 })),
    ).rejects.toThrow(/Too many redirects/);
  });

  it('surfaces Retry-After on a failed status', async () => {
    const target = path.join(dir, 'busy.bin');
    const busy = new URL('/flaky/100', server.url);
    await expect(transfer(fs, { url: busy.toString(), targetPath: target }, policy())).rejects.toMatchObject({
      status: 503,
      retryAfterMs: 0,
    });
  });

  it('aborts mid-transfer, keeps no final file, and honours delete-on-failure', async () => {
    const target = path.join(dir, 'abort.bin');
    const controller = new AbortController();
    const attempt = transfer(
      fs,
      {
        url: `${server.url}/slow`,
        targetPath: target,
        signal: controller.signal,
        onProgress: ({ bytesDone }) => {
          if (bytesDone > BODY.length / 4) controller.abort(new Error('stop'));
        },
      },
      policy({ onFailure: 'delete' }),
    );
    await expect(attempt).rejects.toBeInstanceOf(TransferError);
    expect(await fs.stat(target)).toBeNull();
    expect(await fs.stat(`${target}.part`)).toBeNull();
  });

  it('keeps the .part on failure by default, so the next attempt resumes', async () => {
    const target = path.join(dir, 'keep.bin');
    const controller = new AbortController();
    await transfer(
      fs,
      {
        url: `${server.url}/slow`,
        targetPath: target,
        signal: controller.signal,
        onProgress: ({ bytesDone }) => {
          if (bytesDone > BODY.length / 4) controller.abort(new Error('stop'));
        },
      },
      policy(),
    ).catch(() => undefined);
    expect(await fs.stat(target)).toBeNull();
    const part = await fs.stat(`${target}.part`);
    expect(part?.isFile).toBe(true);
    expect(part?.size).toBeGreaterThan(0);
  });
});
