import { describe, expect, it, vi } from 'vitest';
import type { NormalizedImage } from '@grabber/domain';
import { runSearch, SearchCache, type SearchExecutor } from '../src/index.js';

function img(sourceId: string, id: number, md5?: string): NormalizedImage {
  const image: NormalizedImage = {
    key: `${sourceId}:${id}`,
    sourceId,
    sourceName: sourceId.toUpperCase(),
    id,
    tags: [],
    tagsByType: {},
    tokens: {},
  };
  if (md5 !== undefined) image.md5 = md5;
  return image;
}

const ok = (pages: Record<string, { images: NormalizedImage[]; pageCount: number }>): SearchExecutor => {
  return async ({ sourceId }) => {
    const found = pages[sourceId];
    if (found === undefined) throw new Error(`no fixture for ${sourceId}`);
    return found;
  };
};

describe('runSearch', () => {
  it('merges deduped results from several sources', async () => {
    const executor = ok({
      a: { images: [img('a', 1, 'm1'), img('a', 2, 'm2')], pageCount: 2 },
      b: { images: [img('b', 5, 'm1')], pageCount: 4 },
    });
    const result = await runSearch({
      sources: [{ id: 'a' }, { id: 'b' }],
      query: 'tag',
      executor,
    });
    expect(result.errors).toEqual([]);
    expect(result.images.map((i) => i.key)).toEqual(['a:1', 'a:2']);
    expect(result.images[0]?.sources).toEqual(['a', 'b']);
    expect(result.pageCount).toBe(4);
    expect(result.fromCache).toBe(false);
  });

  it('tolerates per-source failure and reports partial results', async () => {
    const executor: SearchExecutor = async ({ sourceId }) => {
      if (sourceId === 'bad') throw new Error('upstream exploded');
      return { images: [img(sourceId, 1)], pageCount: 1 };
    };
    const events: string[] = [];
    const result = await runSearch({
      sources: [{ id: 'good' }, { id: 'bad' }, { id: 'also-good' }],
      query: 'q',
      executor,
      onProgress: (event) => { if (event.type === 'source-error') events.push(event.error); },
    });
    expect(result.errors).toEqual([{ sourceId: 'bad', message: 'upstream exploded' }]);
    expect(result.images.map((i) => i.sourceId).sort()).toEqual(['also-good', 'good']);
    expect(result.attempted).toContain('bad');
    expect(events).toEqual(['upstream exploded']);
  });

  it('caps concurrency', async () => {
    let active = 0;
    let peak = 0;
    const executor: SearchExecutor = async ({ sourceId }) => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active--;
      return { images: [img(sourceId, 1)], pageCount: 1 };
    };
    await runSearch({
      sources: [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }, { id: 'e' }],
      query: 'q',
      executor,
      concurrency: 2,
    });
    expect(peak).toBeLessThanOrEqual(2);
  });

  it('returns partial results on cancellation and never starts pending sources', async () => {
    const controller = new AbortController();
    const started: string[] = [];
    const executor: SearchExecutor = async ({ sourceId, signal }) => {
      started.push(sourceId);
      if (sourceId === 'first') {
        controller.abort();
        return { images: [img('first', 1)], pageCount: 1 };
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
      if (signal.aborted) throw new Error('Aborted');
      return { images: [img(sourceId, 1)], pageCount: 1 };
    };
    const result = await runSearch({
      sources: [{ id: 'first' }, { id: 'second' }, { id: 'third' }],
      query: 'q',
      executor,
      signal: controller.signal,
      concurrency: 1,
    });
    expect(result.completed).toEqual(['first']);
    expect(started).not.toContain('second');
  });

  it('applies perSourceLimit and the merged limit', async () => {
    const executor = ok({
      a: { images: [img('a', 1), img('a', 2), img('a', 3)], pageCount: 1 },
      b: { images: [img('b', 1), img('b', 2)], pageCount: 1 },
    });
    const result = await runSearch({
      sources: [{ id: 'a' }, { id: 'b' }],
      query: 'q',
      executor,
      perSourceLimit: 2,
      limit: 3,
    });
    expect(result.images.map((i) => i.key)).toEqual(['a:1', 'a:2', 'b:1']);
  });
});

describe('SearchCache', () => {
  it('hits on the same (sources, query, page, limit) and reports progress', async () => {
    const cache = new SearchCache();
    const executor = vi.fn(ok({ a: { images: [img('a', 1)], pageCount: 1 } }));
    const input = { sources: [{ id: 'a' }], query: 'q', executor, cache };
    const first = await runSearch(input);
    expect(first.fromCache).toBe(false);
    expect(executor).toHaveBeenCalledTimes(1);

    const events: string[] = [];
    const second = await runSearch({ ...input, onProgress: (e) => { if (e.type === 'cache-hit') events.push('hit'); } });
    expect(second.fromCache).toBe(true);
    expect(second.images.map((i) => i.key)).toEqual(['a:1']);
    expect(executor).toHaveBeenCalledTimes(1);
    expect(events).toEqual(['hit']);
  });

  it('misses on a different query and expires by TTL', async () => {
    let now = 0;
    const cache = new SearchCache({ ttlMs: 100, now: () => now });
    const executor = vi.fn(ok({ a: { images: [img('a', 1)], pageCount: 1 } }));
    await runSearch({ sources: [{ id: 'a' }], query: 'one', executor, cache });
    const other = await runSearch({ sources: [{ id: 'a' }], query: 'two', executor, cache });
    expect(other.fromCache).toBe(false);
    now = 1_000;
    const expired = await runSearch({ sources: [{ id: 'a' }], query: 'one', executor, cache });
    expect(expired.fromCache).toBe(false);
    expect(executor).toHaveBeenCalledTimes(3);
  });

  it('evicts the least recently used entry past capacity', async () => {
    const cache = new SearchCache({ maxEntries: 2, ttlMs: 10_000 });
    const executor = vi.fn(ok({ a: { images: [img('a', 1)], pageCount: 1 } }));
    for (const query of ['q1', 'q2', 'q3']) {
      await runSearch({ sources: [{ id: 'a' }], query, executor, cache });
    }
    expect(cache.size).toBe(2);
    const q1 = await runSearch({ sources: [{ id: 'a' }], query: 'q1', executor, cache });
    expect(q1.fromCache).toBe(false);
  });

  it('never caches an all-failure run', async () => {
    const cache = new SearchCache();
    const executor = vi.fn(async () => { throw new Error('down'); });
    const first = await runSearch({ sources: [{ id: 'a' }], query: 'q', executor, cache });
    expect(first.errors).toHaveLength(1);
    const second = await runSearch({ sources: [{ id: 'a' }], query: 'q', executor, cache });
    expect(second.fromCache).toBe(false);
    expect(executor).toHaveBeenCalledTimes(2);
  });
});
