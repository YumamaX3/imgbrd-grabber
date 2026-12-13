import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { readMetadata, writeMetadata, type CommandRunner } from '../src/exif.js';

describe('exif', () => {
  let dir = '';

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'grabber-exif-'));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('reads metadata from exiftool JSON and flattens nested records', async () => {
    const file = path.join(dir, 'photo.jpg');
    await writeFile(file, 'JPEG');
    const runner: CommandRunner = async (command, args) => {
      expect(command).toBe('exiftool');
      expect(args).toEqual(['-json', file]);
      return {
        exitCode: 0,
        stdout: JSON.stringify([{ SourceFile: file, Make: 'Canon', EXIF: { ISO: 400 } }]),
        stderr: '',
      };
    };
    const meta = await readMetadata(file, { run: runner });
    expect(meta.Make).toBe('Canon');
    expect(meta['EXIF.ISO']).toBe(400);
  });

  it('a failed write leaves the original intact', async () => {
    const file = path.join(dir, 'photo.jpg');
    await writeFile(file, 'ORIGINAL');
    const runner: CommandRunner = async () => ({ exitCode: 1, stdout: '', stderr: 'write denied' });
    await expect(writeMetadata(file, { Title: 'x' }, { run: runner })).rejects.toThrow(/write denied/);
    expect(await readFile(file, 'utf8')).toBe('ORIGINAL');
  });

  it('preserveOriginal writes to a copy, then swaps it over the target', async () => {
    const file = path.join(dir, 'photo.jpg');
    await writeFile(file, 'ORIGINAL');
    const seen: string[] = [];
    const runner: CommandRunner = async (_command, args) => {
      seen.push(...args);
      return { exitCode: 0, stdout: '', stderr: '' };
    };
    await writeMetadata(file, { Title: 'New' }, { run: runner });
    expect(seen).toContain('-Title=New');
    expect(seen).toContain('-overwrite_original');
    const copied = seen.find((a) => a.includes('.write.jpg'));
    expect(copied).toBeDefined();
    expect(await readFile(file, 'utf8')).toBe('ORIGINAL');
  });

  it('explicit convert (preserveOriginal false) passes the file directly', async () => {
    const file = path.join(dir, 'photo.jpg');
    await writeFile(file, 'ORIGINAL');
    const seen: string[][] = [];
    const runner: CommandRunner = async (_command, args) => {
      seen.push([...args]);
      return { exitCode: 0, stdout: '', stderr: '' };
    };
    await writeMetadata(file, { Title: 'Direct' }, { run: runner, preserveOriginal: false });
    expect(seen[0]).toEqual(['-Title=Direct', file]);
  });

  it('rejects unsafe tag names', async () => {
    const file = path.join(dir, 'photo.jpg');
    await writeFile(file, 'x');
    await expect(writeMetadata(file, { '-all=': 'x' }, {})).rejects.toThrow(/Unsafe/);
  });
});
