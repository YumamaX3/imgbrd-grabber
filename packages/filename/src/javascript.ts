import { createContext, Script } from 'node:vm';

export interface JavaScriptSettings {
  /** Default list separator (upstream `Save/separator`, `\n`/`\r` escapes decoded). */
  separator?: string;
  /** Per-token separators (upstream `Save/<token>_sep`). */
  separators?: Record<string, string>;
  /** Upstream `Save/replaceblanks`: converts spaces to underscores instead. */
  replaceBlanks?: boolean;
}

export interface JavaScriptOptions {
  /** Synchronous wall-clock timeout in ms. Defaults to 100. */
  timeout?: number;
}

export type JavaScriptResult = { ok: true; value: unknown } | { ok: false; error: string };

const BLOCKED_GLOBALS: readonly string[] = [
  'fetch',
  'process',
  'require',
  'setTimeout',
  'setInterval',
  'setImmediate',
  'clearTimeout',
  'clearInterval',
  'queueMicrotask',
  'Buffer',
  'console',
  'module',
  'exports',
  '__dirname',
  '__filename',
  'global',
  'XMLHttpRequest',
  'WebSocket',
];

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Date);
}

/** Upstream JS-visitor separator: per-token override, `\n`/`\r` escapes decoded. */
function javascriptSeparator(name: string, settings: JavaScriptSettings): string {
  const main = settings.separator ?? ' ';
  const separator = settings.separators?.[name] ?? main;
  return separator.replace(/\\n/g, '\n').replace(/\\r/g, '\r');
}

/**
 * Upstream JS-visitor cleaning (filename-visitor-javascript.cpp): identical
 * forbidden-char pass to cleanVariable's first block, then underscores
 * become spaces unless replaceBlanks is set. `allo` is left untouched.
 */
function cleanJavaScriptValue(value: string, name: string, settings: JavaScriptSettings): string {
  if (name === 'allo') return value;
  let res = value
    .replace(/[\\%/:|*?"<>]/g, '_')
    .replace(/__/g, '_')
    .replace(/__/g, '_')
    .replace(/__/g, '_')
    .trim();
  if (!settings.replaceBlanks) res = res.replace(/_/g, ' ');
  return res;
}

/**
 * Build the sandbox fields for a template token map, following
 * filename-visitor-javascript.cpp: string lists are joined with the
 * separator and cleaned under their token name, the raw array is exposed
 * under `<name>s` (except `all` and `tags`, which get no array), nested
 * contexts stay nested objects, and scalars pass through unchanged.
 */
export function buildJavaScriptFields(
  tokens: Record<string, unknown>,
  settings: JavaScriptSettings = {},
): Record<string, unknown> {
  const fields: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(tokens)) {
    if (typeof value === 'string') {
      fields[name] = cleanJavaScriptValue(value, name, settings);
    } else if (Array.isArray(value)) {
      const list = value.filter((v): v is string => typeof v === 'string');
      if (name !== 'all' && name !== 'tags') fields[`${name}s`] = [...list];
      fields[name] = cleanJavaScriptValue(list.join(javascriptSeparator(name, settings)), name, settings);
    } else if (isPlainRecord(value)) {
      fields[name] = buildJavaScriptFields(value, settings);
    } else {
      fields[name] = value;
    }
  }
  return fields;
}

/** Evaluate a `javascript:` script in a vm context with a synchronous timeout. No require/process/fetch/console. */
export function evaluateJavaScript(
  script: string,
  fields: Record<string, unknown>,
  options: JavaScriptOptions = {},
): JavaScriptResult {
  const sandbox: Record<string, unknown> = { ...fields };
  for (const name of BLOCKED_GLOBALS) sandbox[name] = undefined;
  try {
    const context = createContext(sandbox, { name: 'filename-template', microtaskMode: 'afterEvaluate' });
    const compiled = new Script(script, { filename: 'filename.js' });
    const value = compiled.runInContext(context, { timeout: options.timeout ?? 100 });
    return { ok: true, value };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** QJSValue::toBool equivalent (JS truthiness). */
export function toJavaScriptBoolean(value: unknown): boolean {
  return Boolean(value);
}

/** Stringify a JS result for a filename part; null/undefined contribute nothing. */
export function toJavaScriptString(value: unknown): string {
  return value === null || value === undefined ? '' : String(value);
}
