import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { mkdtemp, readFile, writeFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { convertMedia, remuxMedia, extractThumbnail, type CommandRunner } from '../src/media.js';

const ORIGINAL = 'ORIGINAL-BYTES';

const failingRunner: CommandRunner = async () => ({
  exitCode: 1,
  stdout: '',
  stderr: 'fake ffmpeg failure',
});

const succeedingRunner: CommandRunner = async (_command, args) => {
  const out = args[args.length - 1];
  if (out === undefined) return { exitCode: 1, stdout: '', stderr: 'no output' };
  return { exitCode: 0, stdout: '', stderr: '' };
};

async function exists(p: string): Promise<boolean> {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
}

describe('media jobs', () => {
  let dir = '';

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'grabber-media-'));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('convert failure leaves the original intact', async () => {
    const src = path.join(dir, 'in.mp4');
    const dest = path.join(dir, 'out.webm');
    await writeFile(src, ORIGINAL);

    await expect(
      convertMedia(src, dest, { run: failingRunner }),
    ).rejects.toThrow(/exited 1/);
    expect(await readFile(src, 'utf8')).toBe(ORIGINAL);
    expect(await exists(dest)).toBe(false);
  });

  it('convert in place: failure leaves the original bytes untouched', async () => {
    const src = path.join(dir, 'clip.mp4');
    await writeFile(src, ORIGINAL);

    await expect(remuxMedia(src, src, { run: failingRunner })).rejects.toThrow(/exited 1/);
    expect(await readFile(src, 'utf8')).toBe(ORIGINAL);
  });

  it('thumbnail failure leaves the original intact', async () => {
    const src = path.join(dir, 'clip.mp4');
    await writeFile(src, ORIGINAL);

    await expect(
      extractThumbnail(src, path.join(dir, 'thumb.jpg'), { run: failingRunner }),
    ).rejects.toThrow(/exited 1/);
    expect(await readFile(src, 'utf8')).toBe(ORIGINAL);
  });

  it('missing source is reported, never created', async () => {
    const missing = path.join(dir, 'absent.mp4');
    await expect(
      convertMedia(missing, path.join(dir, 'out.webm'), { run: succeedingRunner }),
    ).rejects.toThrow(/not found/);
    expect(await exists(path.join(dir, 'out.webm'))).toBe(false);
  });
});
