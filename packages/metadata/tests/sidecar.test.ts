import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { writeSidecars, writeJsonSidecar, sidecarPathFor, renderTemplate } from '../src/sidecar.js';

describe('sidecars', () => {
  let dir = '';

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'grabber-sidecar-'));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('writes a txt sidecar with rendered placeholders beside the media', async () => {
    const media = path.join(dir, 'photo.jpg');
    await writeFile(media, 'JPEG');
    const [written] = await writeSidecars(
      media,
      { key: 'danbooru:123', title: 'Sunset', width: 800 },
      [
        {
          format: 'txt',
          suffix: 'meta',
          template: 'Title: {title}\nKey: {key}\nWidth: {width}',
        },
      ],
    );
    expect(written).toBe(path.join(dir, 'photo.meta.txt'));
    const content = await readFile(written as string, 'utf8');
    expect(content).toContain('Title: Sunset');
    expect(content).toContain('Key: danbooru:123');
    expect(content).toContain('Width: 800');
  });

  it('leaves unknown placeholders untouched', () => {
    expect(renderTemplate('A {known} B {missing}', { known: 'yes' })).toBe('A yes B {missing}');
  });

  it('writes a valid JSON sidecar', async () => {
    const media = path.join(dir, 'clip.mp4');
    await writeFile(media, 'MP4');
    const values = { key: 'gelbooru:9', rating: 'safe', tags: ['a', 'b'] };
    const [written] = await writeSidecars(media, values, [
      { format: 'json', suffix: 'info', template: '{"key":"{key}","rating":"{rating}"}' },
    ]);
    const content = await readFile(written as string, 'utf8');
    const parsed = JSON.parse(content) as Record<string, unknown>;
    expect(parsed.key).toBe('gelbooru:9');
    expect(parsed.rating).toBe('safe');
  });

  it('writeJsonSidecar names the file from the first identifying value', async () => {
    const media = path.join(dir, 'image.png');
    await writeFile(media, 'PNG');
    const pathOut = await writeJsonSidecar(media, { key: 'sankaku:42', width: 100 });
    expect(pathOut).toBe(path.join(dir, 'sankaku_42.json'));
    const parsed = JSON.parse(await readFile(pathOut, 'utf8')) as Record<string, unknown>;
    expect(parsed.key).toBe('sankaku:42');
  });

  it('derives sidecar paths without escaping the media directory', () => {
    const p = sidecarPathFor('/tmp/outer/nested/photo.jpg', {
      format: 'txt',
      suffix: 'meta',
      template: 'x',
    });
    expect(path.basename(p)).toBe('photo.meta.txt');
    expect(sidecarPathFor('/a/b/c.jpg', { format: 'json', template: '{}' })).toBe(path.join(path.dirname('/a/b/c.jpg'), 'c.json'));
  });
});
