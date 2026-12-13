/**
 * Detection of the external media tools the pipeline can lean on:
 * exiftool, ffmpeg and ImageMagick. Detection spawns the tool's own
 * version flag, caches the answer for the life of the process, and
 * never throws: a missing or broken tool is simply `available: false`.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

export type ExternalTool = 'exiftool' | 'ffmpeg' | 'imagemagick';

export const EXTERNAL_TOOLS: readonly ExternalTool[] = ['exiftool', 'ffmpeg', 'imagemagick'];

export interface ToolStatus {
  readonly tool: ExternalTool;
  readonly available: boolean;
  /** The executable that answered, when available. */
  readonly command: string | null;
  /** The version token parsed from the tool's banner, when available. */
  readonly version: string | null;
}

export interface DetectOptions {
  /** Per-spawn deadline. Default 5000 ms. */
  readonly timeoutMs?: number;
}

interface ToolProbe {
  readonly commands: readonly string[];
  readonly versionArgs: readonly string[];
}

// ImageMagick 6 ships `convert`, but on Windows System32\convert.exe is the
// volume-conversion utility, so that fallback is only trusted off Windows.
const IMAGEMAGICK_COMMANDS: readonly string[] =
  process.platform === 'win32' ? ['magick'] : ['magick', 'convert'];

const PROBES: Record<ExternalTool, ToolProbe> = {
  exiftool: { commands: ['exiftool'], versionArgs: ['-ver'] },
  ffmpeg: { commands: ['ffmpeg'], versionArgs: ['-version'] },
  imagemagick: { commands: IMAGEMAGICK_COMMANDS, versionArgs: ['-version'] },
};

const VERSION_PATTERNS: Record<ExternalTool, RegExp> = {
  exiftool: /^(\S+)/m,
  ffmpeg: /ffmpeg version\s+(\S+)/i,
  imagemagick: /ImageMagick\s+(\S+)/i,
};

const execFileAsync = promisify(execFile);

async function runVersion(command: string, args: readonly string[], timeoutMs: number): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync(command, [...args], {
      timeout: timeoutMs,
      windowsHide: true,
      encoding: 'utf8',
      maxBuffer: 1024 * 1024,
    });
    return String(stdout);
  } catch {
    return null;
  }
}

function parseVersion(tool: ExternalTool, output: string): string | null {
  const match = VERSION_PATTERNS[tool].exec(output);
  if (match?.[1]) return match[1];
  const first = output.split(/\r?\n/, 1)[0]?.trim();
  return first ? first : null;
}

async function detectOne(tool: ExternalTool, options: DetectOptions): Promise<ToolStatus> {
  const timeoutMs = options.timeoutMs ?? 5000;
  const probe = PROBES[tool];
  for (const command of probe.commands) {
    const output = await runVersion(command, probe.versionArgs, timeoutMs);
    if (output !== null) return { tool, available: true, command, version: parseVersion(tool, output) };
  }
  return { tool, available: false, command: null, version: null };
}

const cache = new Map<ExternalTool, Promise<ToolStatus>>();

/** Detect one tool, sharing one cached probe across the process. */
export function detectTool(tool: ExternalTool, options: DetectOptions = {}): Promise<ToolStatus> {
  const cached = cache.get(tool);
  if (cached) return cached;
  const pending = detectOne(tool, options).catch((): ToolStatus => ({ tool, available: false, command: null, version: null }));
  cache.set(tool, pending);
  return pending;
}

/** Detect every known tool. Never rejects. */
export async function detectTools(options: DetectOptions = {}): Promise<Record<ExternalTool, ToolStatus>> {
  const entries = await Promise.all(
    EXTERNAL_TOOLS.map(async (tool) => [tool, await detectTool(tool, options)] as const),
  );
  return Object.fromEntries(entries) as Record<ExternalTool, ToolStatus>;
}

/** Drop cached results (used when PATH or the environment changes). */
export function clearToolCache(): void {
  cache.clear();
}
