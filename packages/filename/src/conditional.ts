import type {
  ConditionNode,
  ConditionOpNode,
  ConditionTagNode,
} from './parser.js';
import {
  buildJavaScriptFields,
  evaluateJavaScript,
  toJavaScriptBoolean,
  type JavaScriptSettings,
} from './javascript.js';

export type TokenMap = Record<string, unknown>;

export interface ConditionContext {
  tokens: Record<string, unknown>;
  settings?: JavaScriptSettings;
  javascriptTimeout?: number;
  /** Executes a variable expression for "%var%:check" meta filters. */
  evaluateVariable?: (name: string, options: Record<string, string>) => string;
  onWarning?: (message: string) => void;
}

/** Upstream isVariantEmpty: 0, "", [] and {} are empty (false, Date and NaN are not). */
export function isTokenEmpty(value: unknown): boolean {
  if (typeof value === 'number') return value === 0;
  if (typeof value === 'string') return value.length === 0;
  if (Array.isArray(value)) return value.length === 0;
  if (value !== null && typeof value === 'object' && !(value instanceof Date)) {
    return Object.keys(value as Record<string, unknown>).length === 0;
  }
  return false;
}

/** Walk a dotted context ("gallery.id"), mirroring the execution/condition visitors. */
export function resolveContextPath(
  tokens: Record<string, unknown>,
  fullName: string,
): { context: Record<string, unknown>; name: string; found: boolean } {
  const parts = fullName.split('.');
  let name = parts[0]!;
  let context: Record<string, unknown> = tokens;
  let found = true;
  const queue = parts.slice(1);
  while (found && queue.length > 0) {
    if (Object.hasOwn(context, name)) {
      const value = context[name];
      if (value !== null && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date)) {
        context = value as Record<string, unknown>;
        name = queue.shift()!;
        continue;
      }
      break;
    }
    found = false;
  }
  return { context, name, found };
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is string => typeof v === 'string');
}

function wildcardRegExp(tag: string): RegExp {
  const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\\*/g, '.*');
  return new RegExp(`^${escaped}$`, 'i');
}

function matchTag(tag: string, tokens: Record<string, unknown>): boolean {
  const tags = stringList(tokens.allos);
  if (tag.includes('*')) {
    const re = wildcardRegExp(tag);
    return tags.some((t) => re.test(t));
  }
  return tags.includes(tag);
}

function rangeCheck<T>(
  convert: (s: string) => T,
  input: T,
  val: string,
  cmp: (a: T, b: T) => number,
): boolean {
  if (val.startsWith('..') || val.startsWith('<=')) return cmp(input, convert(val.slice(2))) <= 0;
  if (val.startsWith('>=')) return cmp(input, convert(val.slice(2))) >= 0;
  if (val.endsWith('..')) return cmp(input, convert(val.slice(0, -2))) >= 0;
  if (val.startsWith('<')) return cmp(input, convert(val.slice(1))) < 0;
  if (val.startsWith('>')) return cmp(input, convert(val.slice(1))) > 0;
  const idx = val.indexOf('..');
  if (idx >= 0) {
    return cmp(input, convert(val.slice(0, idx))) >= 0 && cmp(input, convert(val.slice(idx + 2))) <= 0;
  }
  return cmp(input, convert(val)) === 0;
}

const NUM_CMP = (a: number, b: number): number => a - b;
const DATE_CMP = (a: Date, b: Date): number => a.getTime() - b.getTime();

function toInt(text: string): number {
  const n = Number.parseInt(text, 10);
  return Number.isFinite(n) ? n : 0;
}

/** "1.5 MB" -> bytes (1024-based prefixes). */
function parseFileSize(text: string): number {
  const match = /^([\d.]+)\s*([a-zA-Z]*)$/.exec(text.trim());
  if (!match) return 0;
  const base = Number.parseFloat(match[1]!);
  if (!Number.isFinite(base)) return 0;
  const unit = (match[2] ?? '').toLowerCase();
  const mult: Record<string, number> = { b: 1, kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3, tb: 1024 ** 4 };
  return base * (mult[unit] ?? 1);
}

/** Qt date strings used by meta filters: yyyy-MM-dd, MM/dd/yyyy, then ISO. */
function stringToDate(text: string): Date {
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text);
  if (m) return new Date(Number(m[3]), Number(m[1]) - 1, Number(m[2]));
  const d = new Date(text);
  return Number.isNaN(d.getTime()) ? new Date(Number.NaN) : d;
}

/** Age expressions like "2y", "3mo", "7d" relative to `now`, returning the cutoff date. */
function ageToDate(text: string, now: Date): Date {
  const m = /^(\d+)(\w+)$/.exec(text);
  if (!m) return new Date(Number.NaN);
  const count = Number.parseInt(m[1]!, 10);
  const type = m[2]!;
  const d = new Date(now.getTime());
  if (type.startsWith('y')) d.setFullYear(d.getFullYear() - count);
  else if (type.startsWith('mo')) d.setMonth(d.getMonth() - count);
  else if (type.startsWith('w')) d.setDate(d.getDate() - count * 7);
  else if (type.startsWith('d')) d.setDate(d.getDate() - count);
  else if (type.startsWith('h')) d.setHours(d.getHours() - count);
  else if (type.startsWith('mi')) d.setMinutes(d.getMinutes() - count);
  else if (type.startsWith('s')) d.setSeconds(d.getSeconds() - count);
  else return new Date(Number.NaN);
  return d;
}

/**
 * Upstream MetaFilter::match (meta-filter.cpp): token equality, numeric
 * ranges for numbers/dates, rating/source prefixes, "%var%:check"
 * expressions, grabber specials and age checks.
 */
function matchMeta(
  type: string,
  val: string,
  ctx: ConditionContext,
): boolean {
  const { tokens } = ctx;

  if (type === 'grabber') {
    return stringList(tokens.grabber).some((v) => v.toLowerCase() === val);
  }

  if (type === 'age') {
    const date = tokens.date instanceof Date ? tokens.date : null;
    if (!date) return false;
    const nowRaw = tokens.TESTS_now;
    const now = nowRaw instanceof Date ? nowRaw : new Date();
    return rangeCheck((s) => ageToDate(s, now), date, val, DATE_CMP);
  }

  if (type.startsWith('%') && type.endsWith('%')) {
    const input = ctx.evaluateVariable ? ctx.evaluateVariable(type.slice(1, -1), {}) : '';
    const num = Number(input);
    if (input.trim() !== '' && Number.isFinite(num)) {
      return rangeCheck(toInt, num, val, NUM_CMP);
    }
    return input === val;
  }

  if (!Object.hasOwn(tokens, type)) return false;
  const token = tokens[type];

  if (typeof token === 'number' || token instanceof Date || type === 'score') {
    if (token instanceof Date) {
      return rangeCheck(stringToDate, token, val, DATE_CMP);
    }
    const input = typeof token === 'number' ? token : Number(token);
    if (type === 'filesize') {
      return rangeCheck(parseFileSize, input, val, NUM_CMP);
    }
    return rangeCheck(toInt, input, val, NUM_CMP);
  }

  const text = typeof token === 'string' ? token : String(token ?? '');
  if (type === 'rating') {
    const assoc: Record<string, string> = { g: 'general', s: 'safe', q: 'questionable', e: 'explicit' };
    const expected = assoc[val] ?? val;
    return expected.length > 0 && text.toLowerCase().startsWith(expected.charAt(0));
  }
  if (type === 'source') {
    return text.toLowerCase().startsWith(val.toLowerCase());
  }
  return text === val;
}

/**
 * Upstream FilterFactory::build + ConditionTag (filename-condition-visitor,
 *-tag.cpp): a leading '-' inverts, "%x%" is a token filter, "type:value"
 * is a meta filter, anything else (with "::" un-escaped to ":") is a tag
 * filter; true when the tag is present in `allos` or the filter matches.
 */
function matchTagFilter(node: ConditionTagNode, ctx: ConditionContext): boolean {
  const { tokens } = ctx;
  const allos = stringList(tokens.allos);
  if (allos.includes(node.tag)) return true;

  let filter = node.tag;
  let invert = false;
  if (filter.startsWith('-')) {
    filter = filter.slice(1);
    invert = true;
  }

  let matched: boolean;
  if (filter.startsWith('%') && filter.endsWith('%')) {
    const name = filter.slice(1, -1);
    matched = Object.hasOwn(tokens, name) && !isTokenEmpty(tokens[name]);
  } else {
    const colon = filter.startsWith('%') ? filter.lastIndexOf(':') : filter.indexOf(':');
    if (colon > 0 && colon < filter.length - 1 && filter[colon + 1] !== ':') {
      const type = filter.slice(0, colon).toLowerCase();
      const val = filter.slice(colon + 1).toLowerCase();
      matched = matchMeta(type, val, ctx);
    } else {
      const tag = filter.replace(/::/g, ':').trim();
      matched = tag !== '' && matchTag(tag, tokens);
    }
  }
  return invert ? !matched : matched;
}

function matchToken(name: string, tokens: Record<string, unknown>): boolean {
  const { context, name: last } = resolveContextPath(tokens, name);
  return Object.hasOwn(context, last) && !isTokenEmpty(context[last]);
}

/**
 * Evaluate a condition AST. Mirrors filename-condition-visitor.cpp: the
 * result starts true, Invert negates, and And/Or short-circuit. Ignore is
 * transparent (the legacy conditional keeps its inner condition as the
 * decider). A failing javascript: condition leaves the result set so far.
 */
export function evaluateCondition(node: ConditionNode, ctx: ConditionContext): boolean {
  let result = true;

  const visit = (n: ConditionNode): void => {
    switch (n.type) {
      case 'condition-invert': {
        visit(n.node);
        result = !result;
        return;
      }
      case 'condition-ignore': {
        visit(n.node);
        return;
      }
      case 'condition-javascript': {
        const r = evaluateJavaScript(n.script, buildJavaScriptFields(ctx.tokens, ctx.settings ?? {}), {
          timeout: ctx.javascriptTimeout,
        });
        if (r.ok) result = toJavaScriptBoolean(r.value);
        else ctx.onWarning?.(r.error);
        return;
      }
      case 'condition-op': {
        const op: ConditionOpNode = n;
        visit(op.left);
        if ((!result && op.op === 'and') || (result && op.op === 'or')) return;
        visit(op.right);
        return;
      }
      case 'condition-tag': {
        result = matchTagFilter(n, ctx);
        return;
      }
      case 'condition-token': {
        result = matchToken(n.name, ctx.tokens);
        return;
      }
    }
  };

  visit(node);
  return result;
}
