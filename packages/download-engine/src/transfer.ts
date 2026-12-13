/**
 * Streaming HTTP transfer over undici.
 *
 * Security spine: every request AND every redirect hop is validated by
 * @grabber/shared's validateUrl, then the socket is pinned to the first
 * validated address through an undici connect.lookup while Host/SNI stay the
 * original hostname. Nothing reaches the network that was not validated first.
 *
 * Durability spine: bytes stream into `<target>.part` with periodic fsync; a
 * resume continues that file with a Range request (only when the server answers
 * 206); the finished file is verified (Content-Length, md5, sha256) and renamed
 * atomically into place. The final path never holds a partial.
 */
import { createHash, type Hash } from 'node:crypto';
import type { LookupFunction } from 'node:net';
import { Agent, request } from 'undici';
import { validateUrl, type SsrfPolicy, type ValidatedTarget } from '@grabber/shared';
import type { FileHandle, FileSystemPort } from './ports.js';

export interface TransferPolicy {
  ssrf: SsrfPolicy;
  maxRedirects?: number;
  maxBytes?: number;
  connectTimeoutMs?: number;
  /** Max time to wait for response headers. */
  headersTimeoutMs?: number;
  /** Max quiet time between body chunks. */
  bodyTimeoutMs?: number;
  fsyncEveryBytes?: number;
  /** What to do with the .part file when the transfer fails. */
  onFailure?: 'keep' | 'delete';
  userAgent?: string;
}

export interface TransferRequest {
  url: string;
  targetPath: string;
  signal?: AbortSignal;
  headers?: Record<string, string>;
  /** Allow resuming from an existing .part (default true). */
  resume?: boolean;
  onProgress?: (progress: { bytesDone: number; bytesTotal: number | null }) => void;
}

export interface TransferResult {
  bytesTotal: number;
  md5: string;
  sha256: string;
  resumedFrom: number;
  finalUrl: string;
}

export class TransferError extends Error {
  readonly status: number | null;
  readonly retryAfterMs: number | undefined;
  readonly partialPath: string | undefined;

  constructor(
    message: string,
    options: { status?: number | null; retryAfterMs?: number; partialPath?: string; cause?: unknown } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'TransferError';
    this.status = options.status ?? null;
    this.retryAfterMs = options.retryAfterMs;
    this.partialPath = options.partialPath;
  }
}

const REDIRECT_STATUSES: Record<number, true> = { 301: true, 302: true, 303: true, 307: true, 308: true };

function parseRetryAfter(value: string | string[] | undefined, now = Date.now()): number | undefined {
  if (typeof value !== 'string' || value.trim() === '') return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const at = Date.parse(value);
  return Number.isFinite(at) ? Math.max(0, at - now) : undefined;
}

function header(headers: Record<string, string | string[] | undefined>, name: string): string | undefined {
  const value = headers[name];
  return Array.isArray(value) ? value[0] : value;
}

/** An agent whose socket resolution is pinned to the validated address; Host/SNI are left to undici. */
function pinnedDispatcher(target: ValidatedTarget, policy: TransferPolicy): Agent {
  const pinned = target.addresses[0];
  const lookup: LookupFunction = (_hostname, options, callback): void => {
    if (pinned === undefined) {
      callback(Object.assign(new Error(`No validated address for ${target.hostname}`), { code: 'ENOTFOUND' }), '', 0);
      return;
    }
    if (options.all === true) callback(null, [{ address: pinned.address, family: pinned.family }]);
    else callback(null, pinned.address, pinned.family);
  };
  return new Agent({
    connect: { lookup, timeout: policy.connectTimeoutMs ?? 10_000 },
    headersTimeout: policy.headersTimeoutMs ?? 20_000,
    bodyTimeout: policy.bodyTimeoutMs ?? 30_000,
  });
}

interface Hop {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: AsyncIterable<Uint8Array> | null;
  dispatcher: Agent;
  url: string;
}

async function openHop(
  url: string,
  policy: TransferPolicy,
  headers: Record<string, string>,
  signal: AbortSignal | undefined,
): Promise<Hop> {
  const target = await validateUrl(url, policy.ssrf);
  const dispatcher = pinnedDispatcher(target, policy);
  try {
    const res = await request(target.url, { method: 'GET', headers, dispatcher, signal });
    return {
      status: res.statusCode,
      headers: res.headers as Record<string, string | string[] | undefined>,
      body: res.body as AsyncIterable<Uint8Array> | null,
      dispatcher,
      url: target.url.toString(),
    };
  } catch (error) {
    await dispatcher.close();
    if (signal?.aborted === true) throw new TransferError('Aborted', { cause: signal.reason });
    throw error;
  }
}

async function drain(body: AsyncIterable<Uint8Array> | null): Promise<void> {
  if (body === null) return;
  for await (const chunk of body) void chunk;
}

/** Feed an existing .part into the hashes before appending to it. */
async function hashExisting(fs: FileSystemPort, path: string, md5: Hash, sha256: Hash): Promise<void> {
  const reader = await fs.openRead(path);
  try {
    for await (const chunk of reader.chunks()) {
      md5.update(chunk);
      sha256.update(chunk);
    }
  } finally {
    await reader.close();
  }
}

export async function transfer(fs: FileSystemPort, req: TransferRequest, policy: TransferPolicy): Promise<TransferResult> {
  const partialPath = `${req.targetPath}.part`;
  const maxRedirects = policy.maxRedirects ?? 5;
  const maxBytes = policy.maxBytes ?? Number.POSITIVE_INFINITY;
  const onFailure = policy.onFailure ?? 'keep';
  const baseHeaders = (): Record<string, string> => ({
    ...(policy.userAgent ? { 'user-agent': policy.userAgent } : {}),
    ...req.headers,
  });

  const existing = req.resume === false ? null : await fs.stat(partialPath);
  const existingSize = existing !== null && existing.isFile ? existing.size : 0;

  let hop = await openHop(
    req.url,
    policy,
    existingSize > 0 ? { ...baseHeaders(), range: `bytes=${existingSize}-` } : baseHeaders(),
    req.signal,
  );
  try {
    let redirects = 0;
    while (REDIRECT_STATUSES[hop.status] === true) {
      const raw = header(hop.headers, 'location');
      if (redirects >= maxRedirects) {
        throw new TransferError(`Too many redirects (max ${maxRedirects}) from ${req.url}`, { status: hop.status, partialPath });
      }
      if (typeof raw !== 'string' || raw === '') {
        throw new TransferError(`Redirect ${hop.status} without Location from ${hop.url}`, { status: hop.status, partialPath });
      }
      redirects += 1;
      const nextUrl = new URL(raw, hop.url).toString();
      const next = await openHop(nextUrl, policy, baseHeaders(), req.signal);
      await drain(hop.body);
      await hop.dispatcher.close();
      hop = next;
    }

    let resumeFrom = 0;
    if (hop.status === 206 && existingSize > 0) {
      const contentRange = header(hop.headers, 'content-range');
      const start = contentRange?.match(/^bytes\s+(\d+)-\d+\/\d+$/)?.[1];
      if (start === String(existingSize)) resumeFrom = existingSize;
    }
    if (resumeFrom === 0 && existing !== null) {
      await fs.delete(partialPath);
      if (hop.status === 206) {
        // The server's 206 did not continue our file: ask again for the whole body.
        await drain(hop.body);
        await hop.dispatcher.close();
        hop = await openHop(hop.url, policy, baseHeaders(), req.signal);
      }
    }

    if (hop.status !== 200 && hop.status !== 206) {
      const retryAfterMs = parseRetryAfter(hop.headers['retry-after']);
      await drain(hop.body);
      throw new TransferError(`HTTP ${hop.status} from ${hop.url}`, { status: hop.status, retryAfterMs, partialPath });
    }

    const lengthHeader = header(hop.headers, 'content-length');
    const contentLength = lengthHeader === undefined ? NaN : Number(lengthHeader);
    const bytesTotal = Number.isFinite(contentLength) ? resumeFrom + contentLength : null;
    if (bytesTotal !== null && bytesTotal > maxBytes) {
      await drain(hop.body);
      throw new TransferError(`Body of ${bytesTotal} bytes exceeds maxBytes ${maxBytes}`, { status: hop.status, partialPath });
    }

    const md5 = createHash('md5');
    const sha256 = createHash('sha256');
    if (resumeFrom > 0) await hashExisting(fs, partialPath, md5, sha256);

    const handle: FileHandle = await fs.openWrite(partialPath, { append: resumeFrom > 0 });
    const fsyncEvery = policy.fsyncEveryBytes ?? 4 * 1024 * 1024;
    let bytesDone = resumeFrom;
    let sinceSync = 0;
    let lastProgressAt = 0;
    try {
      if (hop.body !== null) {
        for await (const chunk of hop.body) {
          if (req.signal?.aborted === true) throw new TransferError('Aborted', { partialPath, cause: req.signal.reason });
          bytesDone += chunk.byteLength;
          if (bytesDone > maxBytes) throw new TransferError(`Download exceeds maxBytes ${maxBytes}`, { partialPath });
          md5.update(chunk);
          sha256.update(chunk);
          await handle.write(chunk);
          sinceSync += chunk.byteLength;
          if (sinceSync >= fsyncEvery) {
            await handle.sync();
            sinceSync = 0;
          }
          const now = Date.now();
          if (now - lastProgressAt >= 100) {
            lastProgressAt = now;
            req.onProgress?.({ bytesDone, bytesTotal });
          }
        }
      }
      await handle.sync();
    } finally {
      await handle.close();
    }
    req.onProgress?.({ bytesDone, bytesTotal });

    if (bytesTotal !== null && bytesDone !== bytesTotal) {
      throw new TransferError(`Length mismatch: expected ${bytesTotal}, got ${bytesDone}`, { status: hop.status, partialPath });
    }

    await fs.rename(partialPath, req.targetPath);
    return { bytesTotal: bytesDone, md5: md5.digest('hex'), sha256: sha256.digest('hex'), resumedFrom: resumeFrom, finalUrl: hop.url };
  } catch (error) {
    if (onFailure === 'delete') await fs.delete(partialPath).catch(() => undefined);
    if (req.signal?.aborted === true && !(error instanceof TransferError)) {
      throw new TransferError('Aborted', { partialPath, cause: req.signal.reason });
    }
    throw error;
  } finally {
    await hop.dispatcher.close();
  }
}
