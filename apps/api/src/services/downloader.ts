/**
 * Real streaming Downloader for the download queue.
 *
 * The queue drives `queued -> resolving -> downloading`, calls this, then does
 * `verifying -> completed` itself and records the attempt. So here I only owe
 * it the finalized file's outcome: stream via the engine's transfer() into
 * `<target>.part` (resumable, fsync'd, hashed), let transfer() atomically
 * rename into the profile-rendered final path, then return bytesTotal plus the
 * content md5/sha256 it computed. MD5 dedupe is a post-transfer recording: the
 * row remembers the hash so later identical content is detectable; the policy
 * decision (skip/duplicate/redownload) stays with the profile at enqueue time
 * where the template is rendered, not hidden inside the worker.
 */
import { eq } from 'drizzle-orm';
import { AppError, type Logger, type SsrfPolicy } from '@grabber/shared';
import {
  transfer,
  TransferError,
  type DownloadContext,
  type DownloadOutcome,
  type Downloader,
  type FileSystemPort,
} from '@grabber/download-engine';
import { jobs, type AppDb } from '@grabber/storage';
import type { DrizzleJobStore } from './job-store.js';
import type { DrizzleLibraryStore } from './library-store.js';

export interface CreateDownloaderOptions {
  db: AppDb;
  store: DrizzleJobStore;
  fsPort: FileSystemPort;
  ssrfPolicy: SsrfPolicy;
  userAgent?: string | null;
  maxBytes?: number;
  log?: Logger;
  /** When present, completed downloads are indexed into the library at once. */
  library?: DrizzleLibraryStore;
}

export function createDownloader(opts: CreateDownloaderOptions): Downloader {
  const downloader: Downloader = async (ctx: DownloadContext): Promise<DownloadOutcome> => {
    const { job, signal, onProgress } = ctx;
    if (!job.fileUrl) {
      throw new AppError('VALIDATION', `job ${job.id} has no fileUrl`);
    }
    if (!job.targetPath) {
      throw new AppError('VALIDATION', `job ${job.id} has no targetPath`);
    }

    let result;
    try {
      result = await transfer(
        opts.fsPort,
        {
          url: job.fileUrl,
          targetPath: job.targetPath,
          signal,
          resume: true,
          onProgress: (p) => onProgress(p.bytesDone, p.bytesTotal),
        },
        {
          ssrf: opts.ssrfPolicy,
          maxBytes: opts.maxBytes ?? Number.POSITIVE_INFINITY,
          ...(opts.userAgent ? { userAgent: opts.userAgent } : {}),
          onFailure: 'keep',
        },
      );
    } catch (err) {
      if (err instanceof TransferError) {
        // Preserve the server's retry hint for the queue's backoff policy.
        const wrapped = new Error(err.message) as Error & { retryAfterMs?: number; status?: number | null };
        if (err.retryAfterMs !== undefined) wrapped.retryAfterMs = err.retryAfterMs;
        wrapped.status = err.status;
        throw wrapped;
      }
      throw err;
    }

    // Record the content hash on the row (the queue completes it next, but the
    // hash is a property of the published file, known now).
    try {
      opts.db.update(jobs).set({ md5: result.md5 }).where(eq(jobs.id, job.id)).run();
    } catch (err) {
      opts.log?.warn({ err, id: job.id }, 'failed to record download md5');
    }

    // Index the published file immediately (a later rescan reconciles drift).
    if (opts.library) {
      try {
        let width: number | undefined;
        let height: number | undefined;
        try {
          // Dimensions live in the durable row payload (JobView hides it);
          // read through the store's recovery surface rather than the view.
          const row = opts.store.getRecoverable(job.id);
          const payload = JSON.parse(row?.payload ?? '{}') as { width?: unknown; height?: unknown };
          if (typeof payload.width === 'number') width = payload.width;
          if (typeof payload.height === 'number') height = payload.height;
        } catch {
          /* payload is opaque metadata; absence is fine */
        }
        const dot = job.targetPath.lastIndexOf('.');
        const ext = dot >= 0 ? job.targetPath.slice(dot).toLowerCase() : '';
        opts.library.upsertFile({
          path: job.targetPath,
          size: result.bytesTotal,
          mtime: Date.now(),
          ext,
          md5: result.md5,
          sha256: result.sha256,
          ...(width !== undefined ? { width } : {}),
          ...(height !== undefined ? { height } : {}),
          ...(job.sourceId ? { sourceId: job.sourceId } : {}),
          ...(job.imageKey ? { imageKey: job.imageKey } : {}),
          deletedAt: null,
        });
      } catch (err) {
        opts.log?.warn({ err, id: job.id, path: job.targetPath }, 'library index on complete failed');
      }
    }

    return {
      bytesTotal: result.bytesTotal,
      md5: result.md5,
      sha256: result.sha256,
      resumedFrom: result.resumedFrom,
    };
  };
  return downloader;
}
