import { AppError, sanitizeComponent } from '@grabber/shared';
import { parseTemplate } from './parser.js';
import {
  buildTokenMap,
  executeFilename,
  type ImageContext,
  type RenderOptions,
  type RenderWarning,
} from './tokens.js';

export interface PathOptions extends RenderOptions {
  /** Max bytes per path component (upstream `Save/limit`); extension kept on truncation. */
  maxLength?: number;
  /** Replacement for illegal characters (upstream `_`). */
  replacement?: string;
  /** `%position%` (1-based, results-list order). */
  position?: number;
  /** `%count%` (0-based batch counter). */
  count?: number;
  /** `%total%` files in the batch. */
  total?: number;
  /** `%num%` (defaults to 1; callers with an existing-file store bump it). */
  num?: number;
}

export interface RenderedPath {
  segments: string[];
  path: string;
  warnings: RenderWarning[];
}

export interface GeneratePathsResult {
  paths: string[];
  collisions: string[];
  warnings: RenderWarning[];
}

function isAllowedRenderedPath(rendered: string): boolean {
  return rendered.trim().length > 0;
}

/**
 * Split a rendered template into path segments and sanitize each one.
 * `.` segments and whitespace-only segments drop out; `..` traversal
 * segments are refused (and warned about) rather than rewritten, since a
 * segment equal to `..` came from a literal template or hostile token.
 */
export function sanitizeRenderedPath(
  rendered: string,
  options: PathOptions = {},
): { segments: string[]; warnings: RenderWarning[] } {
  const warnings: RenderWarning[] = [];
  const segments: string[] = [];
  for (const raw of rendered.split(/[\\/]+/)) {
    const trimmed = raw.trim();
    if (trimmed === '' || trimmed === '.') continue;
    if (trimmed === '..') {
      warnings.push({ type: 'unsafe', message: 'Path traversal segment ".." removed' });
      continue;
    }
    const sanitized = sanitizeComponent(trimmed, {
      maxComponentLength: options.maxLength,
      replacement: options.replacement,
    });
    if (sanitized !== trimmed) {
      warnings.push({ type: 'unsafe', message: `Segment "${trimmed}" sanitized to "${sanitized}"` });
    }
    segments.push(sanitized);
  }
  if (segments.length === 0) {
    throw new AppError('VALIDATION', 'Filename template produced an empty path');
  }
  return { segments, warnings };
}

/** Render one template for one image into sanitized path segments. Refuses an empty result. */
export function renderPath(template: string, image: ImageContext, options: PathOptions = {}): RenderedPath {
  const ast = parseTemplate(template);
  const tokens = buildTokenMap(image, options);
  const warnings: RenderWarning[] = [];

  if (options.position !== undefined) tokens.position = options.position;
  else if (tokens.position === undefined) tokens.position = 1;
  if (options.count !== undefined) tokens.count = options.count;
  else if (tokens.count === undefined) tokens.count = 0;
  if (options.total !== undefined) tokens.total = options.total;
  else if (tokens.total === undefined) tokens.total = 1;
  if (options.num !== undefined) tokens.num = options.num;
  else if (tokens.num === undefined) tokens.num = 1;
  if (options.now !== undefined) tokens.current_date = options.now;
  else if (tokens.current_date === undefined) tokens.current_date = new Date();

  const rendered = executeFilename(ast, tokens, {
    ...options,
    onWarning: (warning) => {
      warnings.push(warning);
      options.onWarning?.(warning);
    },
  });

  if (!isAllowedRenderedPath(rendered)) {
    throw new AppError('VALIDATION', 'Filename template produced an empty path');
  }

  const { segments, warnings: sanitizeWarnings } = sanitizeRenderedPath(rendered, options);
  warnings.push(...sanitizeWarnings);
  return { segments, path: segments.join('/'), warnings };
}

/** Render one template for many images; position/count/total are filled from the batch. */
export function generatePaths(
  template: string,
  images: readonly ImageContext[],
  options: PathOptions = {},
): GeneratePathsResult {
  const paths: string[] = [];
  const warnings: RenderWarning[] = [];
  const collisions: string[] = [];
  const seen = new Map<string, number>();

  images.forEach((image, index) => {
    const result = renderPath(template, image, {
      ...options,
      position: index + 1,
      count: index,
      total: images.length,
    });
    paths.push(result.path);
    warnings.push(...result.warnings);
    const key = result.path.toLowerCase();
    if (seen.has(key)) collisions.push(result.path);
    else seen.set(key, index);
  });

  return { paths, collisions, warnings };
}
