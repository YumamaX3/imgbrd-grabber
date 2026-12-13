import type {
  FilenameNode,
  RootNode,
} from './parser.js';
import {
  evaluateCondition,
  isTokenEmpty,
  resolveContextPath,
  type ConditionContext,
  type TokenMap,
} from './conditional.js';
import {
  buildJavaScriptFields,
  evaluateJavaScript,
  toJavaScriptString,
  type JavaScriptSettings,
} from './javascript.js';

export interface FilenameSettings extends JavaScriptSettings {
  /** Custom tokens: name -> tags searched in the image's tag list. */
  customTokens?: Record<string, string[]>;
  /** Escaper applied for the `escape` option (defaults to SQL-quoting). */
  escape?: (value: string) => string;
  /** Keep unknown tokens literal in the output (upstream keepInvalidTokens). */
  keepInvalidTokens?: boolean;
}

/** A normalized image, as the filename engine needs it. */
export interface ImageContext {
  /** Tag lists by namespace, e.g. { artist: ['namu'], general: ['solo'] }. */
  tags?: Record<string, string[]>;
  /** Extra tokens, merged over the built-ins (nested objects become contexts). */
  tokens?: Record<string, unknown>;
  md5?: string;
  id?: string | number;
  ext?: string;
  source?: string;
  /** Direct file URL; also exposed as `url` and `url_file`. */
  url?: string;
  /** Details page URL; also exposed as `pageUrl` and `url_page`. */
  pageUrl?: string;
  date?: Date | string | number;
  filename?: string;
  width?: number;
  height?: number;
  score?: number;
  rating?: string;
  [key: string]: unknown;
}

export interface RenderWarning {
  type: 'unknown-token' | 'javascript-error' | 'timezone' | 'unsafe';
  message: string;
  token?: string;
}

export interface RenderOptions extends FilenameSettings {
  now?: Date;
  onWarning?: (warning: RenderWarning) => void;
}

export type { TokenMap };

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Date);
}

function toImageDate(value: Date | string | number): Date {
  if (value instanceof Date) return value;
  if (typeof value === 'number') return new Date(value);
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? new Date(value) : parsed;
}

/**
 * Flatten an image into the token map the engine resolves against:
 * per-namespace tag lists, `all`/`allos`/`all_namespaces`, scalar fields,
 * `mpixels`, then custom tokens (which, upstream, are inserted last and
 * therefore win over built-ins of the same name).
 */
export function buildTokenMap(image: ImageContext, settings: FilenameSettings = {}): TokenMap {
  const tokens: TokenMap = {};
  const all: string[] = [];
  const namespaces: string[] = [];
  for (const [namespace, list] of Object.entries(image.tags ?? {})) {
    const values = [...list];
    tokens[namespace] = values;
    for (const tag of values) {
      all.push(tag);
      namespaces.push(namespace);
    }
  }
  tokens.all = all;
  tokens.allos = [...all];
  tokens.all_namespaces = namespaces;

  const set = (key: string, value: unknown): void => {
    if (value !== undefined) tokens[key] = value;
  };
  set('md5', image.md5);
  set('id', image.id);
  set('ext', image.ext);
  set('source', image.source);
  set('url', image.url);
  set('url_file', image.url);
  set('pageUrl', image.pageUrl);
  set('url_page', image.pageUrl);
  set('filename', image.filename);
  set('width', image.width);
  set('height', image.height);
  set('score', image.score);
  set('rating', image.rating);
  if (image.date !== undefined) tokens.date = toImageDate(image.date);
  if (typeof image.width === 'number' && typeof image.height === 'number') {
    tokens.mpixels = (image.width * image.height) / 1_000_000;
  }

  if (image.tokens) Object.assign(tokens, image.tokens);

  if (settings.customTokens) {
    for (const [name, wanted] of Object.entries(settings.customTokens)) {
      const lower = new Set(wanted.map((w) => w.toLowerCase()));
      tokens[name] = all.filter((tag) => lower.has(tag.toLowerCase()));
    }
  }
  return tokens;
}

/**
 * Upstream cleanVariable (filename-execution-visitor.cpp): forbidden
 * characters become underscores (then `__` collapses), unless `unsafe` or
 * `raw`; underscores become spaces unless `raw`/`underscores`, honouring
 * the global replaceBlanks setting and the per-token `spaces` override.
 */
export function cleanVariable(
  value: string,
  options: Record<string, string> = {},
  settings: FilenameSettings = {},
): string {
  let res = value;
  if (!('unsafe' in options) && !('raw' in options)) {
    res = res
      .replace(/[\\%/:|*?"<>]/g, '_')
      .replace(/__/g, '_')
      .replace(/__/g, '_')
      .replace(/__/g, '_')
      .trim();
  }
  if (!('raw' in options) && !('underscores' in options) && (!settings.replaceBlanks || 'spaces' in options)) {
    res = res.replace(/_/g, ' ');
  }
  return res;
}

/** SQL-quote a string for the default `escape` option: single quotes, escaped backslashes. */
export function sqlEscape(value: string): string {
  return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "''")}'`;
}

/** Qt QString::toHtmlEscaped: & < > " only. */
export function htmlEscape(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function parseIntOption(options: Record<string, string>, key: string, fallback: number): number {
  const raw = options[key];
  if (raw === undefined) return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : fallback;
}

/** Zero-pad a decimal string to `length` characters (sign-aware). */
function padLeftZeros(value: string, length: number): string {
  if (length <= value.length) return value;
  const sign = value.startsWith('-') ? '-' : '';
  const digits = sign ? value.slice(1) : value;
  const want = length - sign.length;
  if (want <= digits.length) return value;
  return sign + digits.padStart(want, '0');
}

function formatInt(value: number, options: Record<string, string>): string {
  const text = String(Math.trunc(value));
  if (!('length' in options)) return text;
  return padLeftZeros(text, parseIntOption(options, 'length', 0));
}

function formatDouble(value: number, options: Record<string, string>): string {
  const precision = parseIntOption(options, 'precision', 6);
  const text = value.toFixed(Math.max(0, precision));
  if (!('length' in options)) return text;
  return padLeftZeros(text, parseIntOption(options, 'length', 0));
}

/** Score-as-string with `length` right-justified using zeros (upstream string overload). */
function formatScoreString(value: string, options: Record<string, string>): string {
  if (!('length' in options)) return value;
  return padLeftZeros(value, parseIntOption(options, 'length', 0));
}

/** Upstream TagNameFormat cases over underscore-split words. */
function formatTagName(value: string, caseFormat: 'lower' | 'upper_first' | 'upper' | 'caps'): string {
  const words = value.split('_');
  const formatted = words.map((word, i) => {
    const lower = word.toLowerCase();
    if (caseFormat === 'caps') return word.toUpperCase();
    if (caseFormat === 'lower') return lower;
    if ((i === 0 || caseFormat === 'upper') && lower.length > 0) return lower.charAt(0).toUpperCase() + lower.slice(1);
    return lower;
  });
  return formatted.join('_');
}

function formatList(
  name: string,
  list: unknown[],
  options: Record<string, string>,
  tokens: TokenMap,
  settings: FilenameSettings,
): string {
  const isStringList = list.every((v) => typeof v === 'string');
  const values = list.map((v) => String(v));

  if ('count' in options) return formatInt(values.length, options);

  let namespaces = isStringList && name === 'all' ? stringList(tokens.all_namespaces) : undefined;
  let current = values;

  if ('ignorenamespace' in options || 'includenamespace' in options) {
    const nsOf = (i: number): string => (name === 'all' ? (namespaces?.[i] ?? '') : name);
    if ('ignorenamespace' in options) {
      const ignored = (options.ignorenamespace ?? '').split(' ');
      const filtered: string[] = [];
      const filteredNs: string[] = [];
      for (let i = 0; i < current.length; i++) {
        if (!ignored.includes(nsOf(i))) {
          filtered.push(current[i]!);
          filteredNs.push(namespaces?.[i] ?? '');
        }
      }
      current = filtered;
      namespaces = filteredNs;
    }
    if ('includenamespace' in options) {
      const excluded = 'excludenamespace' in options ? (options.excludenamespace ?? '').split(' ') : [];
      const namespaced: string[] = [];
      for (let i = 0; i < current.length; i++) {
        const space = nsOf(i);
        namespaced.push((excluded.includes(space) ? '' : `${space}:`) + current[i]!);
      }
      current = namespaced;
    }
  }

  if ('sort' in options) current.sort();
  if ('case' in options) {
    const c = options.case;
    if (c === 'lower' || c === 'upper_first' || c === 'upper' || c === 'caps') {
      current = current.map((v) => formatTagName(v, c));
    }
  }

  if (!name.startsWith('source')) {
    current = current.map((v) => cleanVariable(v, options, settings));
  }

  let separator = options.separator ?? settings.separators?.[name] ?? settings.separator ?? ' ';
  separator = separator.replace(/\\n/g, '\n').replace(/\\r/g, '\r');
  return current.join(separator);
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is string => typeof v === 'string');
}

interface DateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  ms: number;
  weekday: number;
}

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const WEEKDAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WEEKDAYS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function localParts(date: Date): DateParts {
  return {
    year: date.getFullYear(),
    month: date.getMonth() + 1,
    day: date.getDate(),
    hour: date.getHours(),
    minute: date.getMinutes(),
    second: date.getSeconds(),
    ms: date.getMilliseconds(),
    weekday: date.getDay(),
  };
}

function zonedParts(date: Date, timeZone: string): DateParts | null {
  let fmt: Intl.DateTimeFormat;
  try {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
  } catch {
    return null;
  }
  const parts = fmt.formatToParts(date);
  const get = (type: string): number => {
    const found = parts.find((p) => p.type === type);
    return found ? Number(found.value) : 0;
  };
  const year = get('year');
  const month = get('month');
  const day = get('day');
  const hour = get('hour') % 24;
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return {
    year,
    month,
    day,
    hour,
    minute: get('minute'),
    second: get('second'),
    ms: date.getMilliseconds(),
    weekday,
  };
}

/** Qt toString(format) date tokens (docs/docs/filename.md): d dd ddd dddd M MM MMM MMMM yy yyyy h hh m mm s ss z zzz AP ap, single-quoted literals. */
function formatQtDate(parts: DateParts, format: string): string {
  const usesAmpm = /(?:AP|ap)/.test(format);
  const hour12 = parts.hour % 12 === 0 ? 12 : parts.hour % 12;
  let out = '';
  let i = 0;
  while (i < format.length) {
    const c = format[i]!;
    if (c === "'") {
      let j = i + 1;
      let literal = '';
      while (j < format.length) {
        if (format[j] === "'") {
          if (format[j + 1] === "'") {
            literal += "'";
            j += 2;
            continue;
          }
          j++;
          break;
        }
        literal += format[j];
        j++;
      }
      out += literal;
      i = j;
      continue;
    }
    if (c === 'A' && format[i + 1] === 'P') {
      out += parts.hour >= 12 ? 'PM' : 'AM';
      i += 2;
      continue;
    }
    if (c === 'a' && format[i + 1] === 'p') {
      out += parts.hour >= 12 ? 'pm' : 'am';
      i += 2;
      continue;
    }
    let n = 1;
    while (format[i + n] === c) n++;
    switch (c) {
      case 'd':
        out += n >= 4 ? WEEKDAYS_LONG[parts.weekday]! : n === 3 ? WEEKDAYS_SHORT[parts.weekday]! : n === 2 ? String(parts.day).padStart(2, '0') : String(parts.day);
        break;
      case 'M':
        out += n >= 4 ? MONTHS_LONG[parts.month - 1]! : n === 3 ? MONTHS_SHORT[parts.month - 1]! : n === 2 ? String(parts.month).padStart(2, '0') : String(parts.month);
        break;
      case 'y':
        out += n === 2 ? String(((parts.year % 100) + 100) % 100).padStart(2, '0') : n >= 4 ? String(parts.year).padStart(4, '0') : String(parts.year);
        break;
      case 'h': {
        const h = usesAmpm ? hour12 : parts.hour;
        out += n >= 2 ? String(h).padStart(2, '0') : String(h);
        break;
      }
      case 'H':
        out += n >= 2 ? String(parts.hour).padStart(2, '0') : String(parts.hour);
        break;
      case 'm':
        out += n >= 2 ? String(parts.minute).padStart(2, '0') : String(parts.minute);
        break;
      case 's':
        out += n >= 2 ? String(parts.second).padStart(2, '0') : String(parts.second);
        break;
      case 'z':
        out += n >= 2 ? String(parts.ms).padStart(3, '0') : String(parts.ms);
        break;
      default:
        out += c.repeat(n);
        break;
    }
    i += n;
  }
  return out;
}

function formatDate(value: Date, options: Record<string, string>, onWarning?: (w: RenderWarning) => void): string {
  const timeZone = options.timezone ?? '';
  let parts: DateParts;
  if (!timeZone || timeZone === 'server' || timeZone === 'local') {
    parts = localParts(value);
  } else {
    const zoned = zonedParts(value, timeZone);
    if (zoned) {
      parts = zoned;
    } else {
      onWarning?.({ type: 'timezone', message: `Unknown timeZone '${timeZone}'` });
      parts = localParts(value);
    }
  }
  return formatQtDate(parts, options.format ?? 'MM-dd-yyyy HH.mm');
}

function keptToken(name: string, options: Record<string, string>): string {
  let strOpts = '';
  for (const key of Object.keys(options).sort()) {
    strOpts += key;
    const val = options[key];
    if (val) strOpts += `=${val}`;
  }
  return `%${name}${strOpts ? `:${strOpts}` : ''}%`;
}

/**
 * Resolve one `%name:options%` variable against a token map, applying the
 * upstream ExecutionVisitor option semantics.
 */
export function resolveVariable(
  fullName: string,
  options: Record<string, string>,
  tokens: TokenMap,
  settings: FilenameSettings = {},
  onWarning?: (warning: RenderWarning) => void,
): string {
  const { context, name, found } = resolveContextPath(tokens, fullName);

  if (!found || !Object.hasOwn(context, name)) {
    onWarning?.({ type: 'unknown-token', message: `Unknown token '%${fullName}%'`, token: name });
    if (settings.keepInvalidTokens || name === 'path' || name === 'num') return keptToken(name, options);
    return '';
  }

  const value = context[name];
  let result: string;
  let clean = false;

  if (value instanceof Date) {
    result = formatDate(value, options, onWarning);
  } else if (typeof value === 'number') {
    result = Number.isInteger(value) ? formatInt(value, options) : formatDouble(value, options);
  } else if (Array.isArray(value)) {
    result = formatList(name, value, options, tokens, settings);
    clean = true;
  } else if (name === 'score') {
    result = formatScoreString(String(value), options);
  } else if (isTokenEmpty(value) && value === null) {
    result = '';
  } else {
    result = String(value);
  }

  if ('maxlength' in options) result = result.slice(0, parseIntOption(options, 'maxlength', 0));
  if ('htmlescape' in options) result = htmlEscape(result);

  const skipClean =
    name === 'allo' ||
    name.startsWith('url_') ||
    name === 'filename' ||
    name === 'directory' ||
    name === 'old_filename' ||
    name === 'old_directory' ||
    clean;
  if (!skipClean) result = cleanVariable(result, options, settings);

  if ('escape' in options) result = (settings.escape ?? sqlEscape)(result);

  return result;
}

function buildConditionContext(
  tokens: TokenMap,
  options: RenderOptions,
): ConditionContext {
  return {
    tokens,
    settings: options,
    javascriptTimeout: undefined,
    onWarning: (message) => options.onWarning?.({ type: 'javascript-error', message }),
    evaluateVariable: (name, opts) => resolveVariable(name, opts, tokens, options, options.onWarning),
  };
}

/**
 * Execute a parsed filename AST against a token map. Condition nodes in
 * output position behave as upstream's base visitor: tags and tokens
 * render their value, ignore/invert/op recurse, javascript: conditions
 * contribute nothing (they only decide their conditional).
 */
export function executeFilename(root: RootNode, tokens: TokenMap, options: RenderOptions = {}): string {
  const conditionCtx = buildConditionContext(tokens, options);
  let out = '';

  const visit = (node: FilenameNode): void => {
    switch (node.type) {
      case 'root':
        for (const expr of node.exprs) visit(expr);
        return;
      case 'text':
        out += node.text;
        return;
      case 'variable':
        out += resolveVariable(node.name, node.options, tokens, options, options.onWarning);
        return;
      case 'javascript': {
        const result = evaluateJavaScript(node.script, buildJavaScriptFields(tokens, options), {});
        if (result.ok) out += toJavaScriptString(result.value);
        else options.onWarning?.({ type: 'javascript-error', message: result.error });
        return;
      }
      case 'conditional': {
        if (evaluateCondition(node.condition, conditionCtx)) {
          if (node.ifTrue) visit(node.ifTrue);
        } else if (node.ifFalse) {
          visit(node.ifFalse);
        }
        return;
      }
      case 'condition-ignore':
        return;
      case 'condition-tag':
        out += cleanVariable(node.tag, {}, options);
        return;
      case 'condition-token':
        out += resolveVariable(node.name, node.options, tokens, options, options.onWarning);
        return;
      case 'condition-invert':
        visit(node.node);
        return;
      case 'condition-op':
        visit(node.left);
        visit(node.right);
        return;
      case 'condition-javascript':
        return;
    }
  };

  visit(root);
  return out;
}
