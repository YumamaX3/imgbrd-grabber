/**
 * ffmpeg/ffprobe helpers: probe a media file, pull a thumbnail frame,
 * remux without re-encoding, and convert.
 *
 * Every job that produces a file follows the same discipline: the output
 * is written to a temporary file beside the target and renamed into place
 * only after ffmpeg succeeded, and an in-place job reads from a staged
 * copy. A failed job therefore never corrupts the original.
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { copyFile, mkdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { AppError } from '@grabber/shared';

export interface CommandRunResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

export interface RunOptions {
  readonly timeoutMs: number;
}

/**
 * Runs one external command to completion. Jobs that produce a file always
 * pass the output path as the last argument.
 */
export type CommandRunner = (
  command: string,
  args: readonly string[],
  options: RunOptions,
) => Promise<CommandRunResult>;

/** The real runner: spawns a process, collects its streams, kills it on timeout. */
export const spawnRunner: CommandRunner = async (command, args, { timeoutMs }) => {
  const child = spawn(command, [...args], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '';
  let stderr = '';
  let timedOut = false;
  child.stdout?.setEncoding('utf8');
  child.stderr?.setEncoding('utf8');
  child.stdout?.on('data', (chunk: string) => {
    stdout += chunk;
  });
  child.stderr?.on('data', (chunk: string) => {
    stderr += chunk;
  });
  const timer = setTimeout(() => {
    timedOut = true;
    child.kill('SIGKILL');
  }, timeoutMs);
  const closed = once(child, 'close').then(
    ([code]) => ({ code: code as number | null, error: null as NodeJS.ErrnoException | null }),
    (error: NodeJS.ErrnoException) => ({ code: null, error }),
  );
  const outcome = await closed;
  clearTimeout(timer);
  if (outcome.error) {
    throw new AppError(
      outcome.error.code === 'ENOENT' ? 'UNSUPPORTED' : 'INTERNAL',
      `${command}: ${outcome.error.message}`,
    );
  }
  return {
    exitCode: outcome.code ?? (timedOut ? 124 : 1),
    stdout,
    stderr: timedOut ? `${stderr}\ntimed out after ${timeoutMs} ms` : stderr,
  };
};

export interface MediaStreamInfo {
  readonly index: number;
  readonly kind: string;
  readonly codec?: string;
  readonly width?: number;
  readonly height?: number;
  readonly bitRate?: number;
}

export interface MediaInfo {
  readonly format?: string;
  readonly durationSeconds?: number;
  readonly sizeBytes?: number;
  readonly bitRate?: number;
  readonly streams: readonly MediaStreamInfo[];
}

export interface MediaOptions {
  readonly ffmpegPath?: string;
  readonly ffprobePath?: string;
  readonly timeoutMs?: number;
  readonly run?: CommandRunner;
}

export interface ThumbnailOptions extends MediaOptions {
  /** Seek position in seconds. Default 0. */
  readonly atSeconds?: number;
  /** Target width in pixels; height follows the aspect ratio. */
  readonly width?: number;
  /** JPEG-ish encoder quality (2 best .. 31 worst), passed as -q:v. */
  readonly quality?: number;
}

export interface RemuxOptions extends MediaOptions {
  readonly extraArgs?: readonly string[];
}

export interface ConvertOptions extends MediaOptions {
  readonly videoCodec?: string;
  readonly audioCodec?: string;
  readonly extraArgs?: readonly string[];
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

function asNumber(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function normalizeProbe(value: unknown): MediaInfo {
  const root = asRecord(value) ?? {};
  const format = asRecord(root.format);
  const rawStreams = Array.isArray(root.streams) ? root.streams : [];
  const streams: MediaStreamInfo[] = [];
  for (const [position, raw] of rawStreams.entries()) {
    const stream = asRecord(raw);
    if (!stream) continue;
    streams.push({
      index: asNumber(stream.index) ?? position,
      kind: asString(stream.codec_type) ?? 'unknown',
      codec: asString(stream.codec_name),
      width: asNumber(stream.width),
      height: asNumber(stream.height),
      bitRate: asNumber(stream.bit_rate),
    });
  }
  return {
    format: asString(format?.format_name),
    durationSeconds: asNumber(format?.duration),
    sizeBytes: asNumber(format?.size),
    bitRate: asNumber(format?.bit_rate),
    streams,
  };
}

/** Read container and stream information through ffprobe's JSON output. */
export async function probeMedia(file: string, options: MediaOptions = {}): Promise<MediaInfo> {
  const source = path.resolve(file);
  const runner = options.run ?? spawnRunner;
  const result = await runner(
    options.ffprobePath ?? 'ffprobe',
    ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', source],
    { timeoutMs: options.timeoutMs ?? 60_000 },
  );
  if (result.exitCode !== 0) {
    throw new AppError(
      'BAD_REQUEST',
      `ffprobe could not read ${source}: ${result.stderr.trim().slice(0, 300) || `exit ${result.exitCode}`}`,
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(result.stdout);
  } catch {
    throw new AppError('INTERNAL', `ffprobe returned invalid JSON for ${source}`);
  }
  return normalizeProbe(parsed);
}

interface FileJob {
  readonly src: string;
  readonly dest: string;
  readonly command: string;
  readonly runner: CommandRunner;
  readonly timeoutMs: number;
  readonly buildArgs: (input: string, output: string) => string[];
}

async function runFileJob(job: FileJob): Promise<void> {
  const src = path.resolve(job.src);
  const dest = path.resolve(job.dest);
  const sourceStat = await stat(src).catch(() => null);
  if (!sourceStat?.isFile()) throw new AppError('NOT_FOUND', `Media file not found: ${src}`);

  const directory = path.dirname(dest);
  await mkdir(directory, { recursive: true });
  const extension = path.extname(dest);
  const stem = path.basename(dest, extension);
  const suffix = `${process.pid}.${randomBytes(6).toString('hex')}`;
  const output = path.join(directory, `.${stem}.${suffix}.tmp${extension}`);
  const inPlace = src === dest;
  const input = inPlace ? path.join(directory, `.${stem}.${suffix}.input${path.extname(src)}`) : src;

  try {
    if (inPlace) await copyFile(src, input);
    const result = await job.runner(job.command, job.buildArgs(input, output), {
      timeoutMs: job.timeoutMs,
    });
    if (result.exitCode !== 0) {
      throw new AppError(
        'UPSTREAM',
        `${job.command} exited ${result.exitCode}: ${result.stderr.trim().slice(0, 500) || 'no output'}`,
      );
    }
    const produced = await stat(output).catch(() => null);
    if (!produced?.isFile() || produced.size === 0) {
      throw new AppError('INTERNAL', `${job.command} produced no output for ${dest}`);
    }
    await rename(output, dest);
  } finally {
    await rm(output, { force: true });
    if (inPlace) await rm(input, { force: true });
  }
}

/** Extract a single frame as a thumbnail image. */
export async function extractThumbnail(
  src: string,
  dest: string,
  options: ThumbnailOptions = {},
): Promise<void> {
  const atSeconds = options.atSeconds ?? 0;
  const filters: string[] = [];
  if (options.width !== undefined) filters.push(`scale=${options.width}:-2`);
  await runFileJob({
    src,
    dest,
    command: options.ffmpegPath ?? 'ffmpeg',
    runner: options.run ?? spawnRunner,
    timeoutMs: options.timeoutMs ?? 60_000,
    buildArgs: (input, output) => [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      ...(atSeconds > 0 ? ['-ss', String(atSeconds)] : []),
      '-i',
      input,
      '-frames:v',
      '1',
      ...(filters.length > 0 ? ['-vf', filters.join(',')] : []),
      ...(options.quality !== undefined ? ['-q:v', String(options.quality)] : []),
      output,
    ],
  });
}

/** Change container (or strip streams) without re-encoding. */
export async function remuxMedia(src: string, dest: string, options: RemuxOptions = {}): Promise<void> {
  await runFileJob({
    src,
    dest,
    command: options.ffmpegPath ?? 'ffmpeg',
    runner: options.run ?? spawnRunner,
    timeoutMs: options.timeoutMs ?? 120_000,
    buildArgs: (input, output) => [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-i',
      input,
      '-c',
      'copy',
      ...(options.extraArgs ?? []),
      output,
    ],
  });
}

/** Re-encode into another format or codec set. */
export async function convertMedia(
  src: string,
  dest: string,
  options: ConvertOptions = {},
): Promise<void> {
  await runFileJob({
    src,
    dest,
    command: options.ffmpegPath ?? 'ffmpeg',
    runner: options.run ?? spawnRunner,
    timeoutMs: options.timeoutMs ?? 300_000,
    buildArgs: (input, output) => [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-i',
      input,
      ...(options.videoCodec ? ['-c:v', options.videoCodec] : []),
      ...(options.audioCodec ? ['-c:a', options.audioCodec] : []),
      ...(options.extraArgs ?? []),
      output,
    ],
  });
}
