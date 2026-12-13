/**
 * Read and write file metadata through exiftool.
 *
 * Reads stay in the file: `readMetadata` parses the JSON exiftool returns
 * for `-json`. Writes go through exiftool's own in-place editing; with
 * `preserveOriginal: false` exiftool re-encodes the file, which is the
 * explicit opt-in to changing the original. Tags are applied to a copy
 * first and swapped in atomically by default (the target-copy-first
 * discipline), and values are passed as plain argv entries — never a
 * shell — so a tag value can never inject a command.
 */
import { copyFile, mkdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { AppError } from '@grabber/shared';
import { spawnRunner } from './media.js';

export interface CommandRunResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

export interface RunOptions {
  readonly timeoutMs: number;
}

/**
 * Runs one external command to completion. A write job always passes the
 * target file as the last argument.
 */
export type CommandRunner = (
  command: string,
  args: readonly string[],
  options: RunOptions,
) => Promise<CommandRunResult>;

export type MetadataTags = Record<string, string | number | boolean>;

export interface ReadOptions {
  readonly exiftoolPath?: string;
  readonly timeoutMs?: number;
  readonly run?: CommandRunner;
}

export interface WriteOptions {
  readonly exiftoolPath?: string;
  readonly timeoutMs?: number;
  readonly run?: CommandRunner;
  /**
   * Edit a staged copy and swap it over the target (default, `true`).
   * Pass `false` only for an explicit convert job that intends exiftool
   * to rewrite the file in place.
   */
  readonly preserveOriginal?: boolean;
}

function assertUsableFile(file: string): string {
  // exiftool/ffmpeg options start with '-'; a leading dash would let a
  // relative path pose as a flag.
  if (file.trim().length === 0) throw new AppError('VALIDATION', 'File path is empty');
  if (path.basename(file).startsWith('-')) {
    throw new AppError('VALIDATION', `File name may not start with '-': ${file}`);
  }
  return path.resolve(file);
}

function isIntegerKey(key: string): boolean {
  if (key === '') return false;
  const value = Number(key);
  return Number.isInteger(value) && String(value) === key;
}

function flatten(value: unknown, path: string, out: Map<string, unknown>): void {
  if (value !== null && typeof value === 'object') {
    if (!Array.isArray(value)) {
      for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
        flatten(nested, path === '' ? key : `${path}.${key}`, out);
      }
      return;
    }
    if (value.every((item) => item === null || typeof item !== 'object')) {
      out.set(path, value);
      return;
    }
    for (const [position, item] of value.entries()) flatten(item, `${path}.${position}`, out);
    return;
  }
  if (path === '' || path === null) {
    out.set('(root)', value);
    return;
  }
  out.set(path, value);
}

export function normalizeExif(value: unknown): Record<string, unknown> {
  const out = new Map<string, unknown>();
  flatten(value, '', out);
  return Object.fromEntries(out);
}

function exifFailure(command: string, src: string, result: CommandRunResult): AppError {
  const detail = result.stderr.trim().slice(0, 500) || `exit ${result.exitCode}`;
  return new AppError('UPSTREAM', `${command} failed for ${src}: ${detail}`);
}

type ExifToolShape = Record<string, unknown>;

/**
 * Read the full metadata record exiftool sees for `file`, flattened to
 * dotted string keys. Requires exiftool.
 */
export async function readMetadata(
  file: string,
  options: ReadOptions = {},
): Promise<Record<string, unknown>> {
  const src = assertUsableFile(file);
  const probe = await stat(src).catch(() => null);
  if (!probe?.isFile()) throw new AppError('NOT_FOUND', `Media file not found: ${src}`);

  const runner = options.run ?? spawnRunner;
  let result: CommandRunResult;
  try {
    result = await runner(
      options.exiftoolPath ?? 'exiftool',
      ['-json', src],
      { timeoutMs: options.timeoutMs ?? 60_000 },
    );
  } catch (error) {
    if (asError(error) instanceof AppError) throw error;
    throw new AppError('UNSUPPORTED', `exiftool could not be run for ${src}: ${errorMessage(error)}`);
  }
  if (result.exitCode !== 0) throw exifFailure('exiftool', src, result);

  const rows = parseJsonArray(result.stdout, src);
  const first = Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
  const record = asRecord(first);
  if (!record) throw new AppError('INTERNAL', `exiftool returned no record for ${src}`);
  return normalizeExif(record);
}

function asRecord(value: unknown): ExifToolShape | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as ExifToolShape)
    : null;
}

function asError(value: unknown): AppError | null {
  return value instanceof AppError ? value : null;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function parseJsonArray(stdout: string, src: string): unknown[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    throw new AppError('INTERNAL', `exiftool returned invalid JSON for ${src}`);
  }
  if (!Array.isArray(parsed)) {
    throw new AppError('INTERNAL', `exiftool returned an unexpected shape for ${src}`);
  }
  return parsed;
}

/**
 * Write `tags` onto `file` through exiftool.
 *
 * By default the file is copied aside, tags are applied to the copy with
 * `-overwrite_original` (no backup left next to the original), and the
 * copy is renamed over the target only on success — a failed write leaves
 * the original intact. `preserveOriginal: false` skips the copy and asks
 * exiftool to re-encode in place: the explicit-convert path, which drops
 * the `_original` backup and rewrites the file through exiftool.
 */
export async function writeMetadata(
  file: string,
  tags: MetadataTags,
  options: WriteOptions = {},
): Promise<void> {
  const src = assertUsableFile(file);
  const probe = await stat(src).catch(() => null);
  if (!probe?.isFile()) throw new AppError('NOT_FOUND', `Media file not found: ${src}`);

  const entries = Object.entries(tags).filter(([key]) => {
    if (key.startsWith('-') || key.includes('=') || key.trim() === '') {
      throw new AppError('VALIDATION', `Unsafe metadata tag name: ${key}`);
    }
    return true;
  });
  if (entries.length === 0) throw new AppError('VALIDATION', 'No metadata tags to write');

  const assignments = entries.map(
    ([key, value]) => `-${key}=${String(value)}`,
  );

  const runner = options.run ?? spawnRunner;
  const preserveOriginal = options.preserveOriginal ?? true;

  if (!preserveOriginal) {
    let result: CommandRunResult;
    try {
      result = await runner(
        options.exiftoolPath ?? 'exiftool',
        [...assignments, src],
        { timeoutMs: options.timeoutMs ?? 60_000 },
      );
    } catch (error) {
      if (asError(error) instanceof AppError) throw error;
      throw new AppError('UNSUPPORTED', `exiftool could not be run for ${src}: ${errorMessage(error)}`);
    }
    if (result.exitCode !== 0) throw exifFailure('exiftool', src, result);
    return;
  }

  const directory = path.dirname(src);
  await mkdir(directory, { recursive: true });
  const extension = path.extname(src);
  const stem = path.basename(src, extension);
  const work = path.join(directory, `.${stem}.${process.pid}.write${extension}`);

  await copyFile(src, work);
  try {
    let result: CommandRunResult;
    try {
      result = await runner(
        options.exiftoolPath ?? 'exiftool',
        [...assignments, '-overwrite_original', work],
        { timeoutMs: options.timeoutMs ?? 60_000 },
      );
    } catch (error) {
      if (asError(error) instanceof AppError) throw error;
      throw new AppError('UNSUPPORTED', `exiftool could not be run for ${src}: ${errorMessage(error)}`);
    }
    if (result.exitCode !== 0) throw exifFailure('exiftool', src, result);
    await rename(work, src);
  } catch (error) {
    await rm(work, { force: true });
    throw error;
  }
}
