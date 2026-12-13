import { describe, expect, it } from 'vitest';
import { generatePaths, renderPath, sanitizeRenderedPath } from '../src/sanitize.js';

describe('sanitizeRenderedPath', () => {
  it('splits on / and \\ and sanitizes each segment', () => {
    const { segments } = sanitizeRenderedPath('a/b\\c:d*e?f');
    expect(segments).toEqual(['a', 'b', 'c_d_e_f']);
  });

  it('refuses path traversal (..) segments instead of rewriting them', () => {
    const { segments, warnings } = sanitizeRenderedPath('../etc/passwd');
    expect(segments).toEqual(['etc', 'passwd']);
    expect(warnings.some((w) => w.type === 'unsafe')).toBe(true);
  });

  it('prefixes Windows reserved device names', () => {
    expect(sanitizeRenderedPath('CON.jpg').segments).toEqual(['_CON.jpg']);
    expect(sanitizeRenderedPath('NUL').segments).toEqual(['_NUL']);
    expect(sanitizeRenderedPath('COM1.txt').segments).toEqual(['_COM1.txt']);
    const { warnings } = sanitizeRenderedPath('con');
    expect(warnings[0]?.message).toContain('sanitized');
  });

  it('keeps the extension when truncating to maxLength', () => {
    const long = `${'x'.repeat(300)}.png`;
    const { segments } = sanitizeRenderedPath(long, { maxLength: 20 });
    expect(segments[0]).toHaveLength(20);
    expect(segments[0]?.endsWith('.png')).toBe(true);
  });

  it('throws on an empty result', () => {
    expect(() => sanitizeRenderedPath('')).toThrow(/empty path/);
    expect(() => sanitizeRenderedPath('///')).toThrow(/empty path/);
    expect(() => sanitizeRenderedPath('../..')).toThrow(/empty path/);
  });

  it('a literal ../.. does not escape into a parent directory', () => {
    const { segments } = sanitizeRenderedPath('../../etc/cron.d/x');
    expect(segments).toEqual(['etc', 'cron.d', 'x']);
  });
});

describe('renderPath / generatePaths', () => {
  it('renders a full path for one image and refuses empty renders', () => {
    const image = { md5: 'f7de', ext: 'png', tags: { copyright: ['fate_stay_night'] } };
    expect(renderPath('%copyright%/%md5%.%ext%', image).path).toBe('fate stay night/f7de.png');
    expect(() => renderPath('%missing%', {})).toThrow(/empty path/);
  });

  it('fills %position%, %count% and %total% from the batch', () => {
    const images = [{ md5: 'aaa', ext: 'jpg' }, { md5: 'bbb', ext: 'jpg' }, { md5: 'ccc', ext: 'jpg' }];
    const { paths } = generatePaths('%position%-%count%-%total%-%md5%.%ext%', images);
    expect(paths).toEqual(['1-0-3-aaa.jpg', '2-1-3-bbb.jpg', '3-2-3-ccc.jpg']);
  });

  it('reports collisions when two images land on the same path', () => {
    const images = [{ tags: { general: ['solo'] } }, { tags: { general: ['solo'] } }];
    const { paths, collisions } = generatePaths('%general%.jpg', images);
    expect(paths).toEqual(['solo.jpg', 'solo.jpg']);
    expect(collisions).toEqual(['solo.jpg']);
  });

  it('a traversal attempt via %artist% cannot climb out of the root', () => {
    const images = [{ tags: { artist: ['../../etc'] } }];
    const { paths } = generatePaths('%artist%/%md5%.png', images);
    expect(paths[0]?.split('/')).not.toContain('..');
    expect(paths[0]?.startsWith('../')).toBe(false);
    expect(paths[0]).toBe('.. .. etc/.png');
  });

  it('applies maxLength keeping the extension end-to-end', () => {
    const image = { md5: 'a'.repeat(40), ext: 'png' };
    const result = renderPath('%md5%.%ext%', image, { maxLength: 12 });
    expect(result.path).toHaveLength(12);
    expect(result.path.endsWith('.png')).toBe(true);
  });
});
