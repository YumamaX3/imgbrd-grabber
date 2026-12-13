/**
 * Formats a SearchNode tree into the wire string a source expects.
 *
 * Port of `src/lib/src/search/search-format-visitor.cpp`: an operator node
 * writes `<prefix><left><separator><prefix><right>` for its operator's
 * SearchFormatType. A child whose operator is not the format's precedent
 * operator is parenthesized (`m_inPrecedent`), and when the format allows no
 * parenthesis the whole render fails with the upstream error text, exactly as
 * the C++ visitor returned an empty string plus that error.
 *
 * `visitSearch` is the `Grabber.visitSearch` equivalent from
 * `packages/source-compat/src/helper.ts` (used by E-Shuushuu's
 * `buildQuery`): fold the tree with caller-supplied leaf/and/or functions.
 */
import type { MetaNode, SearchNode, TagNameFormatDecl } from './ast.js';
import { splitNamespace } from './ast.js';

export interface SearchFormatTypeDecl {
  separator?: string;
  prefix?: string;
}

export interface SearchFormatDecl {
  and: SearchFormatTypeDecl | string;
  or: SearchFormatTypeDecl | string;
  parenthesis?: boolean;
  precedence?: 'and' | 'or';
}

export interface TagFormatDecl {
  case?: 'lower' | 'upper' | 'upper_first' | 'upperFirst' | 'caps' | 'keep';
  wordSeparator?: string;
}

export interface ResolvedSearchFormat {
  and: Required<SearchFormatTypeDecl>;
  or: Required<SearchFormatTypeDecl>;
  parenthesis: boolean;
  precedence: 'and' | 'or';
}

export interface ResolvedTagFormat {
  case: 'lower' | 'upper' | 'upperFirst' | 'caps' | 'keep';
  wordSeparator: string;
}

function resolveOp(op: SearchFormatTypeDecl | string | undefined): Required<SearchFormatTypeDecl> {
  if (typeof op === 'string') return { separator: op, prefix: '' };
  if (op === undefined) return { separator: ' ', prefix: '' };
  return { separator: op.separator ?? ' ', prefix: op.prefix ?? '' };
}

/**
 * Decodes a source `searchFormat` declaration the way upstream does
 * (`javascript-source-engine.cpp`): a missing `or` degenerates to the empty
 * separator/prefix pair the C++ reads for an undefined property, and
 * parenthesis defaults to false. Only when a source declares
 * `precedence: 'and'` is AND the precedent operator; otherwise the global
 * default here is OR.
 */
export function resolveSearchFormat(decl: SearchFormatDecl | undefined): ResolvedSearchFormat {
  if (decl === undefined) {
    return { and: { separator: ' ', prefix: '' }, or: { separator: '', prefix: '' }, parenthesis: false, precedence: 'or' };
  }
  const orDecl = decl.or;
  return {
    and: resolveOp(decl.and),
    or: orDecl === undefined ? { separator: '', prefix: '' } : resolveOp(orDecl),
    parenthesis: decl.parenthesis ?? false,
    precedence: decl.precedence === 'and' ? 'and' : 'or',
  };
}

export function resolveTagFormat(decl: TagFormatDecl | TagNameFormatDecl | undefined): ResolvedTagFormat {
  if (decl === undefined) return { case: 'lower', wordSeparator: '_' };
  const rawCase = (decl as TagFormatDecl).case ?? 'lower';
  const caseFormat = rawCase === 'upper_first' ? 'upperFirst' : rawCase;
  return { case: caseFormat as ResolvedTagFormat['case'], wordSeparator: decl.wordSeparator ?? '_' };
}

function caseWord(word: string, index: number, caseFormat: ResolvedTagFormat['case']): string {
  switch (caseFormat) {
    case 'lower':
      return word.toLowerCase();
    case 'caps':
      return word.toUpperCase();
    case 'keep':
      return word;
    case 'upperFirst':
    case 'upper': {
      const lower = word.toLowerCase();
      if (lower.length === 0) return lower;
      return (index === 0 || caseFormat === 'upper') ? lower.charAt(0).toUpperCase() + lower.slice(1) : lower;
    }
  }
}

export function formatTagWords(words: readonly string[], format: ResolvedTagFormat): string {
  return words.map((word, i) => caseWord(word, i, format.case)).join(format.wordSeparator);
}

function formatMetaValue(node: MetaNode): string {
  switch (node.comparison) {
    case 'eq': return node.value;
    case 'gt': return `>${node.value}`;
    case 'gte': return `>=${node.value}`;
    case 'lt': return `<${node.value}`;
    case 'lte': return `<=${node.value}`;
    case 'between': return `${node.value}..${node.valueTo ?? ''}`;
  }
}

function formatLeaf(node: Exclude<SearchNode, { kind: 'op' }>, format: ResolvedTagFormat): string {
  const body = node.kind === 'tag'
    ? (node.quoted === true
        ? `"${node.words.join(' ')}"`
        : `${node.namespace !== undefined ? `${node.namespace}:` : ''}${formatTagWords(node.words, format)}`)
    : node.kind === 'meta'
      ? `${node.field}:${formatMetaValue(node)}`
      : `$${node.token}$`;
  return `${node.negated === true ? '-' : ''}${body}`;
}

export class SearchFormatVisitor {
  private readonly format: ResolvedSearchFormat;
  private readonly tagFormat: ResolvedTagFormat;
  private errorMessage = '';

  constructor(format: ResolvedSearchFormat, tagFormat: ResolvedTagFormat) {
    this.format = format;
    this.tagFormat = tagFormat;
  }

  get error(): string {
    return this.errorMessage;
  }

  run(node: SearchNode): string {
    this.errorMessage = '';
    return this.visit(node, false);
  }

  private visit(node: SearchNode, inPrecedent: boolean): string {
    if (node.kind !== 'op') return formatLeaf(node, this.tagFormat);
    const isPrecedent = node.operator === this.format.precedence;
    const needParen = inPrecedent && !isPrecedent;
    if (needParen && !this.format.parenthesis) {
      this.errorMessage = 'A parenthesis is required but the format does not support it';
      return '';
    }
    const type = node.operator === 'and' ? this.format.and : this.format.or;
    // The upstream visitor's flag is a one-way sticky member: once a
    // precedent operator is seen, a later non-precedent child needs parens,
    // even in a sibling subtree. The reset below mirrors its `run` clearing
    // the flag only at the root; within one run it never clears.
    const left = this.visit(node.left, inPrecedent || isPrecedent);
    if (this.errorMessage !== '') return '';
    const right = this.visit(node.right, inPrecedent || isPrecedent);
    if (this.errorMessage !== '') return '';
    const core = `${wrapPrefix(type.prefix, left)}${type.separator}${wrapPrefix(type.prefix, right)}`;
    const signed = needParen ? `(${core})` : core;
    return node.negated === true ? `-${signed}` : signed;
  }
}

function wrapPrefix(prefix: string, text: string): string {
  if (prefix === '' || text === '') return text;
  const negated = text.startsWith('-');
  const body = negated ? text.slice(1) : text;
  return `${negated ? '-' : ''}${prefix}${body}`;
}

/**
 * Formats a query tree for one source: applies its and/or separators,
 * `~`-style operand prefixes, parenthesis support, precedence, and its tag
 * case/word-separator rules. Throws when a required parenthesis is unsupported
 * (the C++ visitor's error, surfaced as a throw in this port).
 *
 * The optional `modifiers` list bounds which meta fields may reach the wire:
 * meta and explicitly namespaced nodes outside it are dropped, mirroring how
 * a source's declared `modifiers` (Danbooru `rating:`, `score:` ...) gate the
 * tokens it accepts.
 */
export function formatQuery(
  ast: SearchNode | null,
  sourceSearchFormat: SearchFormatDecl | undefined,
  tagFormatDecl?: TagFormatDecl | TagNameFormatDecl,
  options: { modifiers?: readonly string[] } = {},
): string {
  if (ast === null) return '';
  const format = resolveSearchFormat(sourceSearchFormat);
  const tagFormat = resolveTagFormat(tagFormatDecl);
  const shaped = options.modifiers !== undefined ? pruneForFormat(ast, options.modifiers) : ast;
  if (shaped === null) return '';
  const visitor = new SearchFormatVisitor(format, tagFormat);
  const result = visitor.run(shaped);
  if (visitor.error !== '') throw new Error(visitor.error);
  return result;
}

function pruneForFormat(node: SearchNode, modifiers: readonly string[]): SearchNode | null {
  if (node.kind === 'op') {
    const left = pruneForFormat(node.left, modifiers);
    const right = pruneForFormat(node.right, modifiers);
    if (left === null) return right;
    if (right === null) return left;
    return { ...node, left, right };
  }
  if (node.kind === 'meta') {
    return modifiers.includes(`${node.field}:`) ? node : null;
  }
  if (node.kind === 'tag' && node.namespace !== undefined) {
    return modifiers.includes(`${node.namespace}:`) ? node : null;
  }
  return node;
}

/**
 * Folds a tree with caller-supplied functions — the `Grabber.visitSearch`
 * contract: `tag` renders a leaf's tag text, `and`/`or` join rendered sides.
 * Leaves the E-Shuushuu buildQuery uses receive their tag node so they can
 * read `id`/`name` exactly as the bundled helper does.
 */
export function visitSearch(
  node: SearchNode,
  tag: (tag: Extract<SearchNode, { kind: 'tag' }>) => string,
  and: (left: string, right: string) => string,
  or: (left: string, right: string) => string,
): string {
  if (node.kind === 'op') {
    const left = visitSearch(node.left, tag, and, or);
    const right = visitSearch(node.right, tag, and, or);
    return node.operator === 'and' ? and(left, right) : or(left, right);
  }
  if (node.kind === 'tag') return tag(node);
  if (node.kind === 'meta') return `${node.field}:${formatMetaValue(node)}`;
  return `$${node.token}$`;
}

export function formatNormalized(node: SearchNode | null): string {
  if (node === null) return '';
  const visitor = new SearchFormatVisitor(
    resolveSearchFormat({ and: ' ', or: ' ', parenthesis: true, precedence: 'or' }),
    resolveTagFormat(undefined),
  );
  return visitor.run(node);
}

export { splitNamespace };
