import { parseTemplate, type FilenameNode, type RootNode } from './parser.js';
import { isAppError } from '@grabber/shared';
import { generatePaths, renderPath, type GeneratePathsResult, type PathOptions } from './sanitize.js';
import type { ImageContext } from './tokens.js';

export interface PreviewWarning {
  type:
    | 'unknown-token'
    | 'invalid-template'
    | 'collision'
    | 'unsafe'
    | 'javascript-error'
    | 'timezone'
    | 'empty';
  message: string;
  token?: string;
}

export interface PreviewResult {
  /** Sanitized segments per image (one entry per input image). */
  segments: string[][];
  /** The first rendered path, or '' when nothing rendered. */
  path: string;
  warnings: PreviewWarning[];
}

export const KNOWN_TOKENS: readonly string[] = [
  'tags', 'all', 'allos', 'all_namespaces',
  'artist', 'contributor', 'general', 'copyright', 'character', 'model',
  'photo_set', 'species', 'lore', 'meta',
  'filename', 'rating', 'md5', 'website', 'websitename', 'ext', 'id',
  'search', 'date', 'score', 'count', 'width', 'height', 'mpixels',
  'pool', 'url', 'url_file', 'url_original', 'url_sample', 'url_thumbnail',
  'url_page', 'pageUrl', 'num', 'name', 'position', 'total', 'path',
  'current_date', 'author', 'authorid', 'parentid', 'source', 'sources',
  'directory', 'old_filename', 'old_directory', 'filesize', 'ratio',
  'grabber', 'grabber_branch', 'grabber_version', 'gallery',
];

function collectUsedTokens(node: FilenameNode, out: Set<string>): void {
  switch (node.type) {
    case 'root':
      for (const expr of node.exprs) collectUsedTokens(expr, out);
      return;
    case 'variable':
    case 'condition-token':
      out.add(node.name);
      return;
    case 'conditional':
      collectUsedTokens(node.condition, out);
      if (node.ifTrue) collectUsedTokens(node.ifTrue, out);
      if (node.ifFalse) collectUsedTokens(node.ifFalse, out);
      return;
    case 'condition-invert':
    case 'condition-ignore':
      collectUsedTokens(node.node, out);
      return;
    case 'condition-op':
      collectUsedTokens(node.left, out);
      collectUsedTokens(node.right, out);
      return;
    default:
      return;
  }
}

function isKnownToken(name: string, dynamic: Set<string>): boolean {
  if (dynamic.has(name)) return true;
  const first = name.split('.')[0] ?? name;
  if (dynamic.has(first)) return true;
  if (/^search_\d+$/.test(first)) return true;
  return KNOWN_TOKENS.includes(first) || dynamic.has(first);
}

function knownTokenSet(images: readonly ImageContext[], options: PathOptions): Set<string> {
  const dynamic = new Set<string>();
  if (options.customTokens) for (const key of Object.keys(options.customTokens)) dynamic.add(key);
  for (const image of images) {
    if (image.tags) for (const ns of Object.keys(image.tags)) dynamic.add(ns);
    if (image.tokens) for (const key of Object.keys(image.tokens)) dynamic.add(key);
  }
  return dynamic;
}

function unknownTokenWarnings(root: RootNode, known: Set<string>): PreviewWarning[] {
  const used = new Set<string>();
  collectUsedTokens(root, used);
  const warnings: PreviewWarning[] = [];
  for (const name of used) {
    if (!isKnownToken(name, known)) {
      warnings.push({ type: 'unknown-token', message: `Unknown token '%${name}%'`, token: name });
    }
  }
  return warnings;
}

/**
 * Preview a template against sample images without touching disk:
 * sanitized segments per image, the first rendered path, and warnings for
 * invalid templates, unknown tokens, unsafe outcomes, empty renders and
 * path collisions.
 */
export function preview(
  template: string,
  images: readonly ImageContext[] = [],
  options: PathOptions = {},
): PreviewResult {
  let root: RootNode;
  try {
    root = parseTemplate(template);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return { segments: [], path: '', warnings: [{ type: 'invalid-template', message }] };
  }

  const known = knownTokenSet(images, options);
  const warnings: PreviewWarning[] = [...unknownTokenWarnings(root, known)];
  const sample = images.length > 0 ? images : [{} as ImageContext];

  if (images.length === 0) {
    try {
      const result = renderPath(template, sample[0]!, options);
      for (const w of result.warnings) { if (w.type !== 'unknown-token' || !w.token || !isKnownToken(w.token, known)) warnings.push({ type: toPreviewType(w.type), message: w.message, token: w.token }); }
      return { segments: [result.segments], path: result.path, warnings };
    } catch (e) {
      warnings.push({ type: 'empty', message: e instanceof Error ? e.message : String(e) });
      return { segments: [], path: '', warnings };
    }
  }

  let generated: GeneratePathsResult;
  try {
    generated = generatePaths(template, images, options);
  } catch (e) {
    warnings.push({ type: isAppError(e) ? 'empty' : 'invalid-template', message: e instanceof Error ? e.message : String(e) });
    return { segments: [], path: '', warnings };
  }
  for (const w of generated.warnings) { if (w.type !== 'unknown-token' || !w.token || !isKnownToken(w.token, known)) warnings.push({ type: toPreviewType(w.type), message: w.message, token: w.token }); }
  for (const collision of generated.collisions) {
    warnings.push({ type: 'collision', message: `Path collision: "${collision}"` });
  }
  const segments = generated.paths.map((p) => p.split('/'));
  return { segments, path: generated.paths[0] ?? '', warnings };
}

function toPreviewType(type: 'unknown-token' | 'javascript-error' | 'timezone' | 'unsafe'): PreviewWarning['type'] {
  return type;
}
