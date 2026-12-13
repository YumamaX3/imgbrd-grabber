import { describe, expect, it } from 'vitest';
import { preview } from '../src/preview.js';

const images = [
  { md5: 'f7de', ext: 'png', tags: { copyright: ['fate_stay_night'] } },
  { md5: 'a75b', ext: 'gif', tags: { copyright: ['touhou'] } },
];

describe('preview', () => {
  it('returns per-image segments and the first path with no warnings', () => {
    const result = preview('%copyright%/%md5%.%ext%', images);
    expect(result.path).toBe('fate stay night/f7de.png');
    expect(result.segments).toEqual([['fate stay night', 'f7de.png'], ['touhou', 'a75b.gif']]);
    expect(result.warnings).toEqual([]);
  });

  it('flags unknown tokens', () => {
    const result = preview('%bogus%/%md5%.%ext%', images);
    expect(result.warnings.some((w) => w.type === 'unknown-token' && w.token === 'bogus')).toBe(true);
  });

  it('flags invalid templates instead of throwing', () => {
    const result = preview('%md5', images);
    expect(result.path).toBe('');
    expect(result.warnings[0]?.type).toBe('invalid-template');
    expect(result.warnings[0]?.message).toContain('line 1');
  });

  it('flags collisions between images', () => {
    const result = preview('%copyright%.jpg', [
      { tags: { copyright: ['same'] } },
      { tags: { copyright: ['same'] } },
    ]);
    expect(result.warnings.some((w) => w.type === 'collision')).toBe(true);
  });

  it('flags unsafe outcomes from sanitizing segments', () => {
    const result = preview('%artist%/%md5%.%ext%', [{ md5: 'x', ext: 'jpg', tags: { artist: ['CON'] } }]);
    expect(result.path).toBe('_CON/x.jpg');
    expect(result.warnings.some((w) => w.type === 'unsafe')).toBe(true);
  });

  it('previews with an empty image set by rendering an empty context', () => {
    const result = preview('%artist%/%md5%.%ext%', []);
    expect(result.path).toBe('empty-result '.trim() ? '' : '');
    expect(result.warnings.some((w) => w.type === 'empty' || w.type === 'unknown-token')).toBe(true);
  });

  it('does not warn unknown tokens for custom tokens or namespaces', () => {
    const result = preview('%test%/%myspace%.%ext%', [{ tags: { myspace: ['x'] } }], {
      customTokens: { test: ['a'] },
    });
    expect(result.warnings.filter((w) => w.type === 'unknown-token')).toEqual([]);
  });
});
