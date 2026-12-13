/**
 * Path safety: every filesystem name derived from external data passes here.
 * Prevents path traversal, Windows reserved names, control characters and
 * over-long components, on top of the configured download root.
 */
import path from 'node:path';

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/g;
const ILLEGAL = /[<>:"|?*]/g;

export interface SanitizeOptions {
  /** Max length of one path component (bytes are the real limit; this is conservative). */
  maxComponentLength?: number;
  /** Replacement for illegal characters. */
  replacement?: string;
}

/** Sanitize one path component (a file or directory name). Never returns empty or dot names. */
export function sanitizeComponent(name: string, opts: SanitizeOptions = {}): string {
  const max = opts.maxComponentLength ?? 200;
  const repl = opts.replacement ?? '_';
  let out = name
    .replace(CONTROL_CHARS, '')
    .replace(ILLEGAL, repl)
    // eslint-disable-next-line no-useless-escape
    .replace(/[\/\\]/g, repl)
    .trim()
    .replace(/[. ]+$/g, '');
  if (out === '' || out === '.' || out === '..') out = '_';
  if (WINDOWS_RESERVED.test(out)) out = `_${out}`;
  if (Buffer.byteLength(out, 'utf8') > max) {
    // Truncate by code points while keeping the extension when present.
    const ext = path.extname(out).slice(0, 16);
    let base = ext ? out.slice(0, -ext.length) : out;
    while (Buffer.byteLength(base + ext, 'utf8') > max && base.length > 0) base = base.slice(0, -1);
    out = base + ext;
  }
  return out;
}

/**
 * Resolve a relative path inside `root`, refusing anything that escapes it.
 * Each segment is sanitized. Throws on escape.
 */
export function resolveInside(root: string, relative: string): string {
  const segments = relative.split(/[\\/]+/).filter((s) => s.length > 0 && s !== '.');
  if (segments.some((s) => s === '..')) throw new Error(`Path traversal refused: ${relative}`);
  const safe = segments.map((s) => sanitizeComponent(s));
  const resolvedRoot = path.resolve(root);
  const target = path.resolve(resolvedRoot, ...safe);
  const rel = path.relative(resolvedRoot, target);
  if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error(`Path escapes root: ${relative}`);
  return target;
}

/** True when `child` is inside (or equal to) `parent`. */
export function isInside(parent: string, child: string): boolean {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}
