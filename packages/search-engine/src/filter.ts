/**
 * Post-filter engine: the port of upstream `src/lib/src/models/filtering`
 * (PostFilter, FilterFactory, TagFilter, MetaFilter, TokenFilter, Blacklist)
 * plus the `grabber:` special tokens the Gallery writes in downloadable.cpp
 * (`alreadyExists`, `inMd5List`, `downloaded`, `favorited`, `monitored`).
 *
 * A `FilterSpec` is the normalized query grammar parsed as post-filters:
 * space-separated terms AND together; `-` inverts one term; `a | b`, `a & b`
 * and parentheses switch to the filename condition grammar. Blacklist lines
 * follow the upstream shape exactly: a line blacklists an image when EVERY
 * term on it matches.
 *
 * Image predicates upstream read from a token map are injected here as
 * callbacks (existing file, md5 known, favorite-tagged, monitored-tagged).
 */
import type { NormalizedImage } from '@grabber/domain';
import type { SearchNode } from './ast.js';
import { parseQuery, SearchParseError } from './parser.js';

export interface FilterImageView {
  tags: string[];
  rating?: string;
  score?: number;
  width?: number;
  height?: number;
  fileSize?: number;
  createdAt?: string;
  sourceId: string;
  sourceName: string;
  md5?: string;
  id?: number | string;
  author?: string;
  tokens: Record<string, unknown>;
}

export interface FilterContext {
  existsOnDisk?: (image: NormalizedImage) => boolean | Promise<boolean>;
  inMd5List?: (md5: string) => boolean | Promise<boolean>;
  isFavorited?: (image: NormalizedImage) => boolean | Promise<boolean>;
  isMonitored?: (image: NormalizedImage) => boolean | Promise<boolean>;
}

export interface FilterOptions {
  minScore?: number;
  maxScore?: number;
  minWidth?: number;
  maxWidth?: number;
  minHeight?: number;
  maxHeight?: number;
  ratings?: readonly string[];
  requireTokens?: readonly string[];
}

type Predicate = (image: FilterImageView, source: NormalizedImage, ctx: FilterContext) => boolean | Promise<boolean>;

interface CompiledTerm {
  predicate: Predicate;
  negated: boolean;
  label: string;
}

function wildcardToRegExp(pattern: string): RegExp {
  const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, (ch) => `\\${ch}`).replace(/\\\*/g, '.*');
  return new RegExp(`^${escaped}$`, 'i');
}

const RATING_ALIAS: Record<string, string> = { g: 'general', s: 'safe', q: 'questionable', e: 'explicit' };

function ratingMatches(imageRating: string | undefined, wanted: string): boolean {
  if (imageRating === undefined || imageRating === '') return false;
  const canonical = RATING_ALIAS[wanted.toLowerCase()] ?? wanted.toLowerCase();
  return imageRating.toLowerCase().startsWith(canonical.charAt(0));
}

function numericValue(image: FilterImageView, field: string): number | undefined {
  switch (field) {
    case 'score': return image.score;
    case 'width': return image.width;
    case 'height': return image.height;
    case 'filesize': return image.fileSize;
    case 'id': return typeof image.id === 'number' ? image.id : undefined;
    case 'mpixels': return image.width !== undefined && image.height !== undefined ? (image.width * image.height) / 1_000_000 : undefined;
    default: {
      const raw = image.tokens[field];
      return typeof raw === 'number' ? raw : undefined;
    }
  }
}

function dateValue(raw: string): number {
  const parsed = Date.parse(raw);
  return Number.isNaN(parsed) ? Number.NaN : parsed;
}

function compareRange(input: number, comparison: string, value: string, valueTo?: string): boolean {
  if (Number.isNaN(input)) return false;
  const from = Number(value);
  switch (comparison) {
    case 'gt': return input > from;
    case 'gte': return input >= from;
    case 'lt': return input < from;
    case 'lte': return input <= from;
    case 'between': return input >= from && input <= Number(valueTo ?? '');
    default: return input === from;
  }
}

function nodeToPredicate(node: SearchNode): { test: Predicate; negated: boolean } {
  if (node.kind === 'op') {
    const left = nodeToPredicate(node.left);
    const right = nodeToPredicate(node.right);
    const test: Predicate = async (image, source, ctx) => {
      const l = await left.test(image, source, ctx);
      const r = await right.test(image, source, ctx);
      const combined = node.operator === 'and' ? l && r : l || r;
      return combined;
    };
    return { test, negated: node.negated === true };
  }
  if (node.kind === 'tag') {
    const name = node.words.join('_');
    const fullName = node.namespace !== undefined ? `${node.namespace}:${name}` : name;
    const pattern = name.includes('*') ? wildcardToRegExp(fullName) : undefined;
    const test: Predicate = (image) => image.tags.some((tag) => pattern !== undefined ? pattern.test(tag) : tag.toLowerCase() === fullName.toLowerCase());
    return { test, negated: node.negated === true };
  }
  if (node.kind === 'token') {
    const token = node.token;
    const test: Predicate = (image) => {
      const raw = image.tokens[token];
      return raw !== undefined && raw !== null && raw !== '' && raw !== false;
    };
    return { test, negated: node.negated === true };
  }
  const field = node.field;
  const comparison = node.comparison;
  const value = node.value;
  const valueTo = node.valueTo;
  const test: Predicate = async (image, source, ctx) => metaTest(image, source, ctx, field, comparison, value, valueTo);
  return { test, negated: node.negated === true };
}

async function metaTest(
  image: FilterImageView,
  source: NormalizedImage,
  ctx: FilterContext,
  field: string,
  comparison: string,
  value: string,
  valueTo: string | undefined,
): Promise<boolean> {
  if (field === 'grabber') {
    const special = value.toLowerCase();
    switch (special) {
      case 'alreadysists':
      case 'alreadyexists': {
        const cb = ctx.existsOnDisk;
        return cb === undefined ? false : await cb(source);
      }
      case 'inmd5list': {
        const cb = ctx.inMd5List;
        if (cb === undefined || image.md5 === undefined) return false;
        return await cb(image.md5);
      }
      case 'downloaded': {
        const exists = ctx.existsOnDisk === undefined ? false : await ctx.existsOnDisk(source);
        if (exists) return true;
        const cb = ctx.inMd5List;
        return cb !== undefined && image.md5 !== undefined ? await cb(image.md5) : false;
      }
      case 'favorited': {
        const cb = ctx.isFavorited;
        return cb === undefined ? false : await cb(source);
      }
      case 'monitored': {
        const cb = ctx.isMonitored;
        return cb === undefined ? false : await cb(source);
      }
      default:
        return false;
    }
  }
  if (field === 'rating') {
    return comparison === 'eq' ? ratingMatches(image.rating, value) : false;
  }
  if (field === 'source') {
    return comparison === 'eq' ? image.sourceName.toLowerCase().startsWith(value.toLowerCase()) : false;
  }
  if (field === 'author') {
    return comparison === 'eq' ? (image.author ?? '').toLowerCase() === value.toLowerCase() : false;
  }
  if (field === 'date' || field === 'age') {
    if (image.createdAt === undefined) return false;
    const input = dateValue(image.createdAt);
    if (comparison === 'between' && valueTo !== undefined) {
      return input >= dateValue(value) && input <= dateValue(valueTo);
    }
    const target = dateValue(value);
    switch (comparison) {
      case 'gt': return input > target;
      case 'gte': return input >= target;
      case 'lt': return input < target;
      case 'lte': return input <= target;
      default: return input === target;
    }
  }
  const numeric = numericValue(image, field);
  if (numeric === undefined) {
    const fromToken = image.tokens[field];
    if (typeof fromToken === 'string' && comparison === 'eq') return fromToken.toLowerCase() === value.toLowerCase();
    return false;
  }
  return compareRange(numeric, comparison, value, valueTo);
}



function imageViewOf(image: NormalizedImage): FilterImageView {
  const tags: string[] = [];
  const seen = new Set<string>();
  const push = (text: string): void => {
    const key = text.toLowerCase();
    if (!seen.has(key)) { seen.add(key); tags.push(text); }
  };
  for (const tag of image.tags) {
    push(tag.name);
    if (tag.type !== undefined && tag.type !== 'unknown') push(`${tag.type.toLowerCase()}:${tag.name}`);
  }
  for (const [type, names] of Object.entries(image.tagsByType)) {
    for (const name of names) push(`${type.toLowerCase()}:${name}`);
  }
  const view: FilterImageView = {
    tags,
    sourceId: image.sourceId,
    sourceName: image.sourceName,
    tokens: image.tokens,
  };
  if (image.rating !== undefined) view.rating = image.rating;
  if (image.score !== undefined) view.score = image.score;
  if (image.width !== undefined) view.width = image.width;
  if (image.height !== undefined) view.height = image.height;
  if (image.fileSize !== undefined) view.fileSize = image.fileSize;
  if (image.createdAt !== undefined) view.createdAt = image.createdAt;
  if (image.md5 !== undefined) view.md5 = image.md5;
  if (image.id !== undefined) view.id = image.id;
  if (image.author !== undefined) view.author = image.author;
  return view;
}

/**
 * A compiled post-filter set. `matches` mirrors `PostFilter::match`: an empty
 * result means the image passes; otherwise each returned string names why it
 * was rejected. A blacklist line is a set whose terms must ALL trip.
 */
export class FilterSet {
  private readonly terms: CompiledTerm[];

  constructor(terms: CompiledTerm[]) {
    this.terms = terms;
  }

  static fromSpec(spec: string): FilterSet {
    const trimmed = spec.trim();
    if (trimmed === '') return new FilterSet([]);
    const ast = parseQuery(trimmed);
    if (ast === null) return new FilterSet([]);
    const { test, negated } = nodeToPredicate(ast);
    return new FilterSet([{ predicate: test, negated, label: spec }]);
  }

  async rejectedReasons(image: NormalizedImage, ctx: FilterContext = {}): Promise<string[]> {
    const view = imageViewOf(image);
    const reasons: string[] = [];
    for (const term of this.terms) {
      const hit = await term.predicate(view, image, ctx);
      const rejected = term.negated ? hit : !hit;
      if (rejected) reasons.push(term.label);
    }
    return reasons;
  }

  async matches(image: NormalizedImage, ctx: FilterContext = {}): Promise<boolean> {
    return (await this.rejectedReasons(image, ctx)).length === 0;
  }

  get isEmpty(): boolean {
    return this.terms.length === 0;
  }
}

export interface BlacklistEntry {
  /** The exact line, kept for round-tripping a stored blacklist. */
  line: string;
  set: FilterSet;
}

/**
 * The upstream `Blacklist`: one FilterSet-building line per rule. `hits`
 * returns the lines that trip for an image; an image is blacklisted when any
 * line trips (every term on that line matched, with `-` inversions applied).
 */
export class Blacklist {
  private readonly entries: BlacklistEntry[] = [];

  constructor(lines: readonly string[] = []) {
    for (const line of lines) this.add(line);
  }

  add(spec: string): void {
    const trimmed = spec.trim();
    if (trimmed === '') return;
    this.entries.push({ line: spec, set: FilterSet.fromSpec(trimmed) });
  }

  get lines(): string[] {
    return this.entries.map((entry) => entry.line);
  }

  get isEmpty(): boolean {
    return this.entries.length === 0;
  }

  async hits(image: NormalizedImage, ctx: FilterContext = {}): Promise<string[]> {
    const hitLines: string[] = [];
    for (const entry of this.entries) {
      if (await entry.set.matches(image, ctx)) hitLines.push(entry.line);
    }
    return hitLines;
  }

  async isBlacklisted(image: NormalizedImage, ctx: FilterContext = {}): Promise<boolean> {
    return (await this.hits(image, ctx)).length > 0;
  }
}

export interface FilterEngineOptions {
  blacklist?: Blacklist | readonly string[];
  whitelist?: string | FilterSet;
  postFilter?: string;
  context?: FilterContext;
  numeric?: FilterOptions;
}

/** Applies blacklist, whitelist, post-filter and numeric bounds in one pass. */
export async function applyFilters(
  images: readonly NormalizedImage[],
  options: FilterEngineOptions = {},
): Promise<{ kept: NormalizedImage[]; rejected: { image: NormalizedImage; reasons: string[] }[] }> {
  const ctx = options.context ?? {};
  {
    const blacklist = options.blacklist instanceof Blacklist
      ? options.blacklist
      : new Blacklist(options.blacklist ?? []);
    const whitelist = options.whitelist === undefined || options.whitelist === ''
      ? null
      : options.whitelist instanceof FilterSet ? options.whitelist : FilterSet.fromSpec(options.whitelist);
    const postFilter = options.postFilter === undefined || options.postFilter.trim() === ''
      ? null
      : FilterSet.fromSpec(options.postFilter);
    const numeric = options.numeric ?? {};
    const kept: NormalizedImage[] = [];
    const rejected: { image: NormalizedImage; reasons: string[] }[] = [];

    for (const image of images) {
      const reasons: string[] = [];
      const hits = await blacklist.hits(image, ctx);
      for (const line of hits) reasons.push(`blacklisted: ${line}`);
      if (whitelist !== null && !(await whitelist.matches(image, ctx))) reasons.push('whitelist');
      if (postFilter !== null && !(await postFilter.matches(image, ctx))) reasons.push('post-filter');
      const view = imageViewOf(image);
      if (numeric.minScore !== undefined && (image.score === undefined || image.score < numeric.minScore)) reasons.push('min-score');
      if (numeric.maxScore !== undefined && (image.score === undefined || image.score > numeric.maxScore)) reasons.push('max-score');
      if (numeric.minWidth !== undefined && (image.width === undefined || image.width < numeric.minWidth)) reasons.push('min-width');
      if (numeric.maxWidth !== undefined && (image.width === undefined || image.width > numeric.maxWidth)) reasons.push('max-width');
      if (numeric.minHeight !== undefined && (image.height === undefined || image.height < numeric.minHeight)) reasons.push('min-height');
      if (numeric.maxHeight !== undefined && (image.height === undefined || image.height > numeric.maxHeight)) reasons.push('max-height');
      if (numeric.ratings !== undefined && numeric.ratings.length > 0 && !numeric.ratings.some((r) => ratingMatches(view.rating, r))) reasons.push('rating');
      if (numeric.requireTokens !== undefined) {
        for (const token of numeric.requireTokens) {
          const raw = view.tokens[token];
          if (raw === undefined || raw === null || raw === '' || raw === false) reasons.push(`token:${token}`);
        }
      }
      if (reasons.length === 0) kept.push(image);
      else rejected.push({ image, reasons });
    }
    return { kept, rejected };
  }
}

export function filterImagesSync(images: readonly NormalizedImage[], spec: string): NormalizedImage[] {
  const set = FilterSet.fromSpec(spec);
  return images.filter((image) => {
    const view = imageViewOf(image);
    return setTermsPass(set, view, image);
  });
}

function setTermsPass(set: FilterSet, view: FilterImageView, image: NormalizedImage): boolean {
  // Synchronous fast path for callback-free specs; FilterSet instances built
  // from specs without grabber callbacks never touch async predicates.
  for (const term of (set as unknown as { terms: CompiledTerm[] }).terms) {
    const hit = term.predicate(view, image, {});
    if (hit instanceof Promise) throw new Error('Asynchronous filter predicates require applyFilters');
    if (term.negated ? hit : !hit) return false;
  }
  return true;
}

export { SearchParseError };
