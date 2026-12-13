/**
 * Typed search-query AST.
 *
 * A faithful port of the upstream query shapes in `src/lib/src/search/ast`
 * (SearchNodeOp / SearchNodeTag), the booru post-filter grammar documented in
 * `docs/docs/search.md`, and the parsed-search tree Graber hands JS sources
 * (`IParsedSearchQuery` in source-compat `types.d.ts`). One tree serves both:
 * a tag leaf carries the word list a SearchNodeTag carried, and every leaf —
 * not only tags — can be negated, as post-filter `-tag` / `-rating:safe` do.
 *
 * `quoted` marks a `"..."` phrase: the words keep their spaces (the filename
 * condition parser's quoted-tag form), and formatting puts the phrase back in
 * quotes instead of joining its words with the tag word separator.
 */

export type BinaryOp = 'and' | 'or';

export type TagCaseFormat = 'lower' | 'upper' | 'upperFirst' | 'caps';

export interface TagNameFormatDecl {
  case?: TagCaseFormat;
  wordSeparator?: string;
}

/**
 * A single tag: its words (split on the normalized `_` separator, exactly as
 * the upstream SearchNodeTag stores them), the optional `namespace:` prefix
 * (as in `artist:bob`), and identity fields when the tags came from a source
 * tag database (`IParsedSearchQuery` leaves).
 */
export interface TagNode {
  kind: 'tag';
  words: string[];
  namespace?: string;
  /** Set when the tag resolved against a tag database (parseInput trees). */
  id?: number;
  /** Tag type (`artist`, `general`, ...) when carried by the source tree. */
  type?: string;
  quoted?: boolean;
  negated?: boolean;
}

export type MetaComparison = 'eq' | 'gt' | 'gte' | 'lt' | 'lte' | 'between';

export interface MetaNode {
  kind: 'meta';
  field: string;
  comparison: MetaComparison;
  value: string;
  /** Upper bound when `comparison` is `between` (`field:from..to`). */
  valueTo?: string;
  negated?: boolean;
}

/** A `$token$` leaf: the meta filter matches when the image has that token. */
export interface TokenNode {
  kind: 'token';
  token: string;
  negated?: boolean;
}

export type SearchNode = TagNode | MetaNode | TokenNode | OpNode;

export interface OpNode {
  kind: 'op';
  operator: BinaryOp;
  left: SearchNode;
  right: SearchNode;
  /** Set by a leading `-` over a parenthesized group (`-(a b)`), mirroring the upstream FilenameNodeConditionInvert wrapper. */
  negated?: boolean;
}

export function tagNode(words: string[], options: Partial<Omit<TagNode, 'kind' | 'words'>> = {}): TagNode {
  const node: TagNode = { kind: 'tag', words };
  if (options.namespace !== undefined) node.namespace = options.namespace;
  if (options.id !== undefined) node.id = options.id;
  if (options.type !== undefined) node.type = options.type;
  if (options.quoted !== undefined) node.quoted = options.quoted;
  if (options.negated !== undefined) node.negated = options.negated;
  return node;
}

export function metaNode(
  field: string,
  comparison: MetaComparison,
  value: string,
  options: { valueTo?: string; negated?: boolean } = {},
): MetaNode {
  const node: MetaNode = { kind: 'meta', field, comparison, value };
  if (options.valueTo !== undefined) node.valueTo = options.valueTo;
  if (options.negated !== undefined) node.negated = options.negated;
  return node;
}

export function tokenNode(token: string, options: { negated?: boolean } = {}): TokenNode {
  const node: TokenNode = { kind: 'token', token };
  if (options.negated !== undefined) node.negated = options.negated;
  return node;
}

export function opNode(operator: BinaryOp, left: SearchNode, right: SearchNode): OpNode {
  return { kind: 'op', operator, left, right };
}

export function negateNode(node: SearchNode): SearchNode {
  return { ...node, negated: true };
}

export type QueryOperator = BinaryOp | 'not';

export interface QueryToken {
  type: 'tag' | 'negatedTag' | 'meta' | 'token' | 'operator' | 'lparen' | 'rparen' | 'eof';
  value: string;
  position: number;
}

/** Deep structural equality of two query trees, leaf flags included. */
export function searchNodesEqual(a: SearchNode, b: SearchNode): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'op' && b.kind === 'op') {
    return a.operator === b.operator && a.negated === b.negated && searchNodesEqual(a.left, b.left) && searchNodesEqual(a.right, b.right);
  }
  if (a.kind === 'tag' && b.kind === 'tag') {
    return (
      a.namespace === b.namespace &&
      a.id === b.id &&
      a.type === b.type &&
      a.quoted === b.quoted &&
      a.negated === b.negated &&
      a.words.length === b.words.length &&
      a.words.every((word, i) => word === b.words[i])
    );
  }
  if (a.kind === 'meta' && b.kind === 'meta') {
    return (
      a.field === b.field &&
      a.comparison === b.comparison &&
      a.value === b.value &&
      a.valueTo === b.valueTo &&
      a.negated === b.negated
    );
  }
  if (a.kind === 'token' && b.kind === 'token') {
    return a.token === b.token && a.negated === b.negated;
  }
  return false;
}

export interface ParsedSearchLike {
  /** Raw tag text, e.g. `some_tag` or `artist:bob`. */
  name?: string;
  id?: number;
  type?: string;
  operator?: string;
  left?: ParsedSearchLike;
  right?: ParsedSearchLike;
}

function convertParsedLike(node: ParsedSearchLike): SearchNode | null {
  if (node.operator === 'and' || node.operator === 'or') {
    if (node.left === undefined || node.right === undefined) return null;
    const left = convertParsedLike(node.left);
    const right = convertParsedLike(node.right);
    return left === null || right === null ? null : opNode(node.operator, left, right);
  }
  if (node.name === undefined || node.name === '') return null;
  const { namespace, rest } = splitNamespace(node.name);
  const leaf = tagNode(rest.split('_'), {
    ...(namespace !== undefined ? { namespace } : {}),
    ...(node.id !== undefined ? { id: node.id } : {}),
    ...(node.type !== undefined ? { type: node.type } : {}),
  });
  return leaf;
}

/**
 * Converts an `IParsedSearchQuery`-shaped tree (the object `Grabber.visitSearch`
 * consumes) into a SearchNode, and returns null for unrecognized shapes.
 */
export function fromParsedLike(node: ParsedSearchLike): SearchNode | null {
  return convertParsedLike(node);
}

export function splitNamespace(raw: string): { namespace?: string; rest: string } {
  const colon = raw.indexOf(':');
  if (colon <= 0 || colon === raw.length - 1) return { rest: raw };
  const head = raw.slice(0, colon);
  const tail = raw.slice(colon + 1);
  if (tail.startsWith(':') || isComparison(tail)) return { rest: raw };
  if (!/^[a-zA-Z][\w-]*$/.test(head)) return { rest: raw };
  return { namespace: head, rest: tail };
}

export function isComparison(raw: string): boolean {
  return raw.startsWith('>=') || raw.startsWith('<=') || raw.startsWith('>') || raw.startsWith('<');
}

/** Splits a raw tag name into words on the normalized `_` separator. */
export function parseTagWords(name: string): string[] {
  return name.split('_');
}
