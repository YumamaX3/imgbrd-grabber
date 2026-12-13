/**
 * Merges per-source result pages into one de-duplicated list.
 *
 * Upstream keeps one gallery per source and merges in the loader; here the
 * merge is a pure function: identical images across sources collapse by md5
 * (the content hash the library already trusts — see download-engine's
 * `ExistsByMd5`), stamping every source that carried the image onto the kept
 * entry. Sorting is stable, and page counts aggregate as the max page count
 * over the sources that answered (a downstream page must exist in at least
 * one source to be reachable).
 *
 * Identity that collides without md5 (per-source `key`/`id`) never merges:
 * two different pictures can share a numeric id on different sources.
 */
import type { NormalizedImage } from '@grabber/domain';

export type SortMode = 'source' | 'date' | 'score' | 'resolution' | 'random';

export interface MergedImage extends NormalizedImage {
  /** Every source that returned this image, in source order. */
  sources: string[];
  /** Per-source identity of this image, keyed by sourceId. */
  perSource: Record<string, { key: string; id?: number | string; pageUrl?: string; fileUrl?: string }>;
  /** Position of the image in the merged list before sorting (stability pin). */
  mergedIndex: number;
}

export interface SourcePage {
  sourceId: string;
  images: NormalizedImage[];
  pageCount: number;
  /** Rank of this source in the caller's source list. */
  sourceOrder?: number;
}

export interface MergeOptions {
  sort?: SortMode;
  /** Seed for `random`; deterministic for a given seed so tests can pin it. */
  randomSeed?: number;
  /** Multiplier injected per-sort by tests; defaults to Math.random. */
  random?: () => number;
}

function dateValue(image: NormalizedImage): number {
  const parsed = image.createdAt === undefined ? Number.NaN : Date.parse(image.createdAt);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function resolutionOf(image: NormalizedImage): number {
  return (image.width ?? 0) * (image.height ?? 0);
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Dedupes by md5 across sources, keeping the first source's copy as the
 * merged identity and recording every carrier on it. Images without an md5
 * always survive (they cannot be proven identical).
 */
export function mergeResults(pages: readonly SourcePage[], options: MergeOptions = {}): { images: MergedImage[]; pageCount: number } {
  const byMd5 = new Map<string, MergedImage>();
  const ordered: MergedImage[] = [];
  let index = 0;
  let pageCount = 0;

  const sortedPages = [...pages].sort((a, b) => (a.sourceOrder ?? 0) - (b.sourceOrder ?? 0));
  for (const page of sortedPages) {
    pageCount = Math.max(pageCount, page.pageCount);
    for (const image of page.images) {
      const identity = (): { key: string; id?: number | string; pageUrl?: string; fileUrl?: string } => {
        const record: { key: string; id?: number | string; pageUrl?: string; fileUrl?: string } = { key: image.key };
        if (image.id !== undefined) record.id = image.id;
        if (image.pageUrl !== undefined) record.pageUrl = image.pageUrl;
        if (image.fileUrl !== undefined) record.fileUrl = image.fileUrl;
        return record;
      };
      if (image.md5 !== undefined && image.md5 !== '') {
        const existing = byMd5.get(image.md5);
        if (existing !== undefined) {
          if (!existing.sources.includes(page.sourceId)) existing.sources.push(page.sourceId);
          existing.perSource[page.sourceId] = identity();
          continue;
        }
        const merged: MergedImage = {
          ...image,
          sources: [page.sourceId],
          perSource: { [page.sourceId]: identity() },
          mergedIndex: index++,
        };
        byMd5.set(image.md5, merged);
        ordered.push(merged);
      } else {
        ordered.push({
          ...image,
          sources: [page.sourceId],
          perSource: { [page.sourceId]: identity() },
          mergedIndex: index++,
        });
      }
    }
  }

  const sort = options.sort ?? 'source';
  const decorated = ordered.map((image, position) => ({ image, position }));
  const compare = (a: MergedImage, b: MergedImage): number => {
    switch (sort) {
      case 'date': return dateValue(b) - dateValue(a);
      case 'score': return (b.score ?? 0) - (a.score ?? 0);
      case 'resolution': return resolutionOf(b) - resolutionOf(a);
      default: return 0;
    }
  };
  if (sort === 'random') {
    const rand = options.random ?? mulberry32(options.randomSeed ?? 1);
    for (const entry of decorated) entry.position = rand();
    decorated.sort((x, y) => x.position - y.position);
  } else if (sort !== 'source') {
    decorated.sort((x, y) => {
      const delta = compare(x.image, y.image);
      return delta !== 0 ? delta : x.image.mergedIndex - y.image.mergedIndex;
    });
  }
  return { images: decorated.map((entry) => entry.image), pageCount };
}
