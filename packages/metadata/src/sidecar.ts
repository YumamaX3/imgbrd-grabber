/**
 * Sidecar files: small text or JSON companions written beside the media
 * they describe.
 *
 * Templates may reference the image's fields with `{dotted.path}`
 * placeholders; unknown placeholders stay untouched so a template mistake
 * is visible in the output rather than silently dropped. A `json`
 * sidecar is rendered from a template too, but only committed when the
 * rendered text is valid JSON. Writes are atomic (temp file, then
 * rename) and sit next to the media file by default.
 */
import { randomBytes } from 'node:crypto';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { sanitizeComponent } from '@grabber/shared';

export type SidecarFormat = 'json' | 'txt';

export interface SidecarFile {
  readonly format: SidecarFormat;
  /** File name within the media directory (no separators). */
  readonly fileName: string;
  /** Template text; see the module doc for placeholders. */
  readonly template: string;
}

export interface SidecarTemplate {
  readonly format: SidecarFormat;
  /** Optional suffix before the extension, e.g. `meta`. Defaults to no suffix. */
  readonly suffix?: string;
  /** Explicit file name; when omitted the name derives from the media file. */
  readonly fileName?: string;
  /** Template text. For `json`, must be a JSON text once rendered. */
  readonly template: string;
}

export interface SidecarOptions {
  /** Directory the sidecar lands in. Defaults to the media file's directory. */
  readonly directory?: string;
}

const PLACEHOLDER = /\{([^{}]+)\}/g;

/** Render one template against a record, leaving unknown keys untouched. */
export function renderTemplate(template: string, values: Record<string, unknown>): string {
  return template.replace(PLACEHOLDER, (match, key: string) => {
    const found = lookupPath(values, key);
    return found === undefined ? match : String(found);
  });
}

function lookupPath(source: Record<string, unknown>, dotted: string): unknown {
  let current: unknown = source;
  for (const part of dotted.split('.')) {
    if (current === null || typeof current !== 'object') return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

function discover(values: Record<string, unknown>): string {
  const parts = [
    values.key,
    values.filename,
    values.fileName,
    values.name,
    values.title,
    values.id,
    values.md5,
  ]
    .map((value) => (typeof value === 'string' || typeof value === 'number' ? String(value) : ''))
    .filter((value) => value.trim() !== '');
  return parts.find((value) => value.trim() !== '') ?? 'sidecar';
}

/** The canonical sidecar file name for a media file and template. */
export function sidecarPathFor(
  mediaPath: string,
  template: SidecarTemplate,
  options: SidecarOptions = {},
): string {
  const directory = options.directory ?? path.dirname(mediaPath);
  let fileName: string;
  if (template.fileName !== undefined) {
    fileName = template.fileName;
  } else {
    const extension = path.extname(mediaPath);
    const stem = path.basename(mediaPath, extension);
    const suffix = template.suffix ? `.${template.suffix}` : '';
    fileName = `${stem}${suffix}.${template.format}`;
  }
  // Strip any separators so a derived name can never leave `directory`.
  const safe = fileName.split(/[\\/]+/).filter(Boolean).join('_');
  return path.join(directory, safe);
}

/** Write the sidecar files for one media item and return their paths. */
export async function writeSidecars(
  mediaPath: string,
  values: Record<string, unknown>,
  templates: readonly SidecarTemplate[],
  options: SidecarOptions = {},
): Promise<readonly string[]> {
  const directory = options.directory ?? path.dirname(mediaPath);
  await mkdir(directory, { recursive: true });
  const written: string[] = [];
  const suffix = `${process.pid}.${randomBytes(6).toString('hex')}`;

  for (const template of templates) {
    const target = sidecarPathFor(mediaPath, template, options);
    const rendered = renderTemplate(template.template, values);
    let content = rendered;
    if (template.format === 'json') {
      try {
        JSON.parse(content);
      } catch (error) {
        throw new Error(
          `Rendered sidecar for ${mediaPath} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      if (!content.endsWith('\n')) content = `${content}\n`;
    }
    const temp = path.join(directory, `.${path.basename(target)}.${suffix}.tmp`);
    try {
      await writeFile(temp, content, 'utf8');
      await rename(temp, target);
    } catch (error) {
      await rm(temp, { force: true });
      throw error;
    }
    written.push(target);
  }
  return written;
}

/** One-shot helper: a single JSON sidecar next to the media. */
export async function writeJsonSidecar(
  mediaPath: string,
  values: Record<string, unknown>,
  options: SidecarOptions = {},
): Promise<string> {
  const stem = discover(values);
  const safeStem = sanitizeComponent(stem);
  const template: SidecarTemplate = {
    format: 'json',
    fileName: `${safeStem}.json`,
    template: JSON.stringify(values, null, 2),
  };
  const [written] = await writeSidecars(mediaPath, values, [template], options);
  if (!written) throw new Error('Sidecar was not written');
  return written;
}
