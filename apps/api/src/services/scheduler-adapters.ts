/**
 * Scheduler adapters: real search and durable download enqueue for monitors.
 *
 * SearchFn runs the SAME multi-source orchestrator the Explore route uses
 * (one merged page; the executor admits by cursor/delay/cap, so page 1 is
 * the newest window and the cursor discards everything already consumed).
 *
 * DownloadFn enqueues admitted images through the durable job store — but
 * ONLY images not already known: any image whose MD5 is already in the
 * library, or whose imageKey already has a live job, is skipped. That makes
 * a re-tick (or a restart-replayed run) enqueue each image at most once.
 */
import path from 'node:path';
import type { Logger, SsrfPolicy } from '@grabber/shared';
import { runSearch, type SearchExecutor } from '@grabber/search-engine';
import type { DownloadFn, SearchFn } from '@grabber/scheduler';
import type { NormalizedImage } from '@grabber/domain';
import type { AppDb } from '@grabber/storage';
import { downloadProfiles, jobs as jobsTable } from '@grabber/storage';
import { eq } from 'drizzle-orm';
import { renderPath, type ImageContext } from '@grabber/filename';
import { buildSearchWiring } from './source-runtime.js';
import type { DrizzleJobStore } from './job-store.js';
import type { DrizzleLibraryStore } from './library-store.js';
import type { AppConfig } from '../config.js';

export interface SchedulerAdapterDeps {
  db: AppDb;
  bundledRoot: string;
  cfg: AppConfig;
  jobStore: DrizzleJobStore;
  library: DrizzleLibraryStore;
  downloadsRoot: string;
  notifyJobs: (jobIds: number[]) => void;
  log?: Logger;
  sourceBaseUrls?: Record<string, string>;
  /** SSRF policy for monitor searches (loopback fixtures in tests). */
  ssrfPolicy?: SsrfPolicy;
}

const PAGE_LIMIT = 100;

export function createMonitorSearchFn(deps: SchedulerAdapterDeps): SearchFn {
  const searchFn: SearchFn = async (monitor) => {
    const wiring = buildSearchWiring({
      db: deps.db,
      bundledRoot: deps.bundledRoot,
      requestedSources: monitor.sourceIds.length > 0 ? monitor.sourceIds : undefined,
      baseUrlOverrides: deps.sourceBaseUrls,
      ...(deps.ssrfPolicy ? { policy: deps.ssrfPolicy } : {}),
    });
    if (wiring.descriptors.length === 0) {
      return { images: [], pageCount: 0 };
    }
    const result = await runSearch({
      sources: wiring.descriptors,
      query: monitor.query,
      page: 1,
      limit: PAGE_LIMIT,
      executor: wiring.executor as SearchExecutor,
    });
    return { images: result.images, pageCount: result.pageCount };
  };
  return searchFn;
}

function extOf(fileUrl: string): string {
  const m = /\.([a-z0-9]{1,8})(?:[?#]|$)/i.exec(fileUrl);
  return m ? m[1]!.toLowerCase() : '';
}

export function createMonitorDownloadFn(deps: SchedulerAdapterDeps): DownloadFn {
  const downloadFn: DownloadFn = async (monitor, images: NormalizedImage[]) => {
    let downloaded = 0;
    let errors = 0;
    const profileIdNum = monitor.downloadProfileId ? Number(monitor.downloadProfileId) : NaN;
    const profile = Number.isInteger(profileIdNum)
      ? deps.db.select().from(downloadProfiles).where(eq(downloadProfiles.id, profileIdNum)).limit(1).all()[0]
      : undefined;
    const template = profile?.filenameTemplate ?? '%md5%.%ext%';
    const profileDir = profile?.directory ? path.resolve(deps.downloadsRoot, profile.directory) : deps.downloadsRoot;
    const rootAbs = path.resolve(profileDir);

    const fresh: NormalizedImage[] = [];
    for (const image of images) {
      try {
        const fileUrl = image.fileUrl;
        if (!fileUrl) {
          errors += 1;
          continue;
        }
        // Library dedupe: identical content already indexed -> never re-download.
        if (image.md5 && deps.library.findByMd5(image.md5).length > 0) {
          continue;
        }
        // Live-job dedupe: an existing non-terminal job for this imageKey
        // means it is already queued/downloading — do not enqueue twice.
        // Terminal rows (completed/failed/cancelled) do not block a retry.
        if (image.key) {
          const rows = deps.db
            .select({ id: jobsTable.id, state: jobsTable.state })
            .from(jobsTable)
            .where(eq(jobsTable.imageKey, image.key))
            .all();
          const live = rows.some(
            (r) => r.state !== 'completed' && r.state !== 'failed' && r.state !== 'cancelled',
          );
          if (live) continue;
        }
        fresh.push(image);
      } catch (err) {
        errors += 1;
        deps.log?.warn({ err, sourceId: image.sourceId }, 'monitor dedupe check failed');
      }
    }

    const insertedIds: number[] = [];
    for (const [index, image] of fresh.entries()) {
      try {
        const ctx: ImageContext = {
          md5: image.md5,
          id: image.id,
          ext: image.ext ?? extOf(image.fileUrl ?? ''),
          source: image.sourceId,
          url: image.fileUrl,
          pageUrl: image.pageUrl,
          width: image.width,
          height: image.height,
          score: image.score,
          rating: image.rating,
          tags: image.tagsByType,
        };
        const rendered = renderPath(template, ctx, { position: index + 1, count: index, total: fresh.length }).path;
        const joined = path.resolve(rootAbs, ...rendered.split(/[\\/]+/).filter(Boolean));
        const rel = path.relative(rootAbs, joined);
        if (rel.startsWith('..') || path.isAbsolute(rel)) {
          errors += 1;
          continue;
        }
        const view = deps.jobStore.insert({
          sourceId: image.sourceId,
          imageKey: image.key,
          fileUrl: image.fileUrl!,
          targetPath: joined,
          md5: image.md5 ?? null,
          profileId: Number.isInteger(profileIdNum) ? profileIdNum : null,
          payload: JSON.stringify({
            ...(image.pageUrl ? { pageUrl: image.pageUrl } : {}),
            ...(image.width !== undefined ? { width: image.width } : {}),
            ...(image.height !== undefined ? { height: image.height } : {}),
            ...(image.rating ? { rating: image.rating } : {}),
            ...(image.score !== undefined ? { score: image.score } : {}),
          }),
        });
        insertedIds.push(view.id);
        downloaded += 1;
      } catch (err) {
        errors += 1;
        deps.log?.warn({ err }, 'monitor enqueue failed for one image');
      }
    }

    if (insertedIds.length > 0) deps.notifyJobs(insertedIds);
    return { downloaded, errors };
  };
  return downloadFn;
}
