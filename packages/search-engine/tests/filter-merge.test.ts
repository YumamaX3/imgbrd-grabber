import { describe, expect, it } from 'vitest';
import type { NormalizedImage } from '@grabber/domain';
import { applyFilters, Blacklist, FilterSet, mergeResults } from '../src/index.js';

function img(overrides: Partial<NormalizedImage> = {}): NormalizedImage {
  return {
    key: 'src:1',
    sourceId: 'src',
    sourceName: 'Src',
    id: 1,
    tags: [{ name: 'tag1' }, { name: 'tag2' }],
    tagsByType: {},
    tokens: {},
    ...overrides,
  };
}

describe('blacklist', () => {
  it('blacklists by single tag, tag pair, and meta combination', async () => {
    const blacklist = new Blacklist(['tag1', 'tag2 tag3', 'tag4 rating:safe']);
    expect(await blacklist.isBlacklisted(img({ tags: [{ name: 'tag1' }] }))).toBe(true);
    expect(await blacklist.isBlacklisted(img({ tags: [{ name: 'tag2' }, { name: 'tag3' }] }))).toBe(true);
    expect(await blacklist.isBlacklisted(img({ tags: [{ name: 'tag4' }], rating: 'safe' }))).toBe(true);
    expect(await blacklist.isBlacklisted(img({ tags: [{ name: 'tag4' }], rating: 'explicit' }))).toBe(false);
    expect(await blacklist.isBlacklisted(img({ tags: [{ name: 'other' }] }))).toBe(false);
  });

  it('supports wildcards and negation', async () => {
    const blacklist = new Blacklist(['tag*']);
    expect(await blacklist.isBlacklisted(img({ tags: [{ name: 'tagXYZ' }] }))).toBe(true);
    expect(await blacklist.isBlacklisted(img({ tags: [{ name: 'other' }] }))).toBe(false);
    const neg = new Blacklist(['-tag1']);
    expect(await neg.isBlacklisted(img({ tags: [{ name: 'tag2' }] }))).toBe(true);
  });

  it('reports the lines that hit', async () => {
    const blacklist = new Blacklist(['tag1', 'rating:explicit']);
    await expect(blacklist.hits(img({ tags: [], rating: 'explicit' }))).resolves.toEqual(['rating:explicit']);
  });

  it('evaluates numeric meta comparisons and ranges', async () => {
    const set = FilterSet.fromSpec('score:>=10 width:1000..2000');
    expect(await set.matches(img({ score: 12, width: 1500 }))).toBe(true);
    expect(await set.matches(img({ score: 5, width: 1500 }))).toBe(false);
    expect(await set.matches(img({ score: 12, width: 2500 }))).toBe(false);
  });
});

describe('applyFilters post-filter and numeric bounds', () => {
  it('applies whitelist, post-filter, score and resolution bounds', async () => {
    const low = img({ key: 'src:1', score: 1, tags: [{ name: 'a' }] });
    const good = img({ key: 'src:2', score: 50, width: 1920, height: 1080, tags: [{ name: 'a' }] });
    const result = await applyFilters([low, good], {
      postFilter: 'a',
      numeric: { minScore: 10, minWidth: 1280, minHeight: 720 },
    });
    expect(result.kept).toEqual([good]);
    expect(result.rejected.map((r) => r.reasons)).toEqual([['min-score', 'min-width', 'min-height']]);
  });

  it('honors grabber: callbacks for downloaded and favorited', async () => {
    const image = img({ md5: 'abc123', tags: [{ name: 'a' }] });
    const result = await applyFilters([image], {
      postFilter: 'grabber:downloaded',
      context: { inMd5List: (md5) => md5 === 'abc123' },
    });
    expect(result.kept).toEqual([image]);

    const fav = await applyFilters([image], {
      postFilter: 'grabber:favorited',
      context: { isFavorited: () => true },
    });
    expect(fav.kept).toEqual([image]);

    const denied = await applyFilters([image], { postFilter: 'grabber:alreadyExists' });
    expect(denied.kept).toEqual([]);
  });
});

describe('mergeResults', () => {
  it('dedupes by md5 and keeps both sources on the kept image', () => {
    const first = img({ key: 'a:1', sourceId: 'a', sourceName: 'A', md5: 'deadbeef', score: 5 });
    const second = img({ key: 'b:9', sourceId: 'b', sourceName: 'B', md5: 'deadbeef', score: 9 });
    const merged = mergeResults([
      { sourceId: 'a', images: [first], pageCount: 3 },
      { sourceId: 'b', images: [second], pageCount: 7 },
    ]);
    expect(merged.images).toHaveLength(1);
    expect(merged.images[0]?.sources).toEqual(['a', 'b']);
    expect(merged.images[0]?.perSource['b']?.key).toBe('b:9');
    expect(merged.images[0]?.key).toBe('a:1');
    expect(merged.pageCount).toBe(7);
  });

  it('never merges images without md5 even when ids collide', () => {
    const a = img({ key: 'a:1', sourceId: 'a', sourceName: 'A', id: 1 });
    const b = img({ key: 'b:1', sourceId: 'b', sourceName: 'B', id: 1 });
    const merged = mergeResults([
      { sourceId: 'a', images: [a], pageCount: 1 },
      { sourceId: 'b', images: [b], pageCount: 1 },
    ]);
    expect(merged.images).toHaveLength(2);
  });

  it('sorts by date, score, resolution, and source order stably', () => {
    const older = img({ key: 'a:1', sourceId: 'a', sourceName: 'A', createdAt: '2020-01-01T00:00:00Z', score: 1, width: 100, height: 100 });
    const newer = img({ key: 'a:2', sourceId: 'a', sourceName: 'A', createdAt: '2024-01-01T00:00:00Z', score: 9, width: 4000, height: 3000 });
    const pages = [{ sourceId: 'a', images: [older, newer], pageCount: 1 }];
    expect(mergeResults(pages, { sort: 'date' }).images.map((i) => i.key)).toEqual(['a:2', 'a:1']);
    expect(mergeResults(pages, { sort: 'score' }).images.map((i) => i.key)).toEqual(['a:2', 'a:1']);
    expect(mergeResults(pages, { sort: 'resolution' }).images.map((i) => i.key)).toEqual(['a:2', 'a:1']);
    expect(mergeResults(pages, { sort: 'source' }).images.map((i) => i.key)).toEqual(['a:1', 'a:2']);
  });

  it('shuffles deterministically with a seed', () => {
    const images = [1, 2, 3, 4, 5].map((n) => img({ key: `a:${n}`, sourceId: 'a', sourceName: 'A', id: n }));
    const pages = [{ sourceId: 'a', images, pageCount: 1 }];
    const first = mergeResults(pages, { sort: 'random', randomSeed: 42 }).images.map((i) => i.key);
    const second = mergeResults(pages, { sort: 'random', randomSeed: 42 }).images.map((i) => i.key);
    expect(first).toEqual(second);
    expect(new Set(first).size).toBe(5);
  });
});
