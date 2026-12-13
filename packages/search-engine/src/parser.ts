/**
 * Tokenizer + recursive-descent parser for the normalized search grammar.
 *
 * Mirrors the upstream engines the node above combines:
 * - `search-parser.cpp`: the query is split on the source AND separator and
 *   each part becomes a tag node whose words are split on the normalized `_`
 *   separator. Our parser is strictly more capable (OR, precedence, negation,
 *   meta conditions, quoted phrases, parentheses — the filename condition
 *   parser's grammar in `filename-parser.cpp` after `parseConditionNode`).
 * - Precedence between AND/OR defaults per-source: the assignment decode of a
 *   declared `searchFormat` honors `precedence: 'and'` only when the source
 *   declares it; otherwise OR binds tighter (the global default this package
 *   was commissioned with). Explicit operators and parentheses always win.
 *
 * Errors carry the offset of the failure: `position` in the input string.
 */
import type { MetaComparison, OpNode, SearchNode } from './ast.js';
import { metaNode, negateNode, opNode, splitNamespace, tagNode, type QueryOperator, type QueryToken } from './ast.js';

export class SearchParseError extends Error {
  readonly position: number;

  constructor(message: string, position: number) {
    super(message);
    this.name = 'SearchParseError';
    this.position = position;
  }
}

export interface ParseOptions {
  /**
   * Which operator binds tighter when the query mixes both without parentheses.
   * Defaults to 'or' (the global default); declare `'and'` for sources that
   * declare `precedence: 'and'`.
   */
  precedence?: 'and' | 'or';
  /** Namespace prefixes that introduce a meta condition (e.g. `rating:`). */
  metaFields?: readonly string[];
}

const DEFAULT_META_FIELDS: readonly string[] = [
  'rating', 'date', 'score', 'width', 'height', 'id', 'filesize', 'source', 'author', 'grabber', 'age',
];

function tokenize(input: string): QueryToken[] {
  const tokens: QueryToken[] = [];
  let i = 0;
  const n = input.length;

  while (i < n) {
    const ch = input[i] as string;
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') { i++; continue; }
    if (ch === '(') { tokens.push({ type: 'lparen', value: '(', position: i }); i++; continue; }
    if (ch === ')') { tokens.push({ type: 'rparen', value: ')', position: i }); i++; continue; }

    if (ch === '"' || ch === '$' || ch === '%') {
      const closer = ch;
      const start = i;
      i++;
      let value = '';
      while (i < n && input[i] !== closer) {
        if (input[i] === '\\' && i + 1 < n) { value += input[i + 1]; i += 2; continue; }
        value += input[i]; i++;
      }
      if (i >= n) throw new SearchParseError(closer === '"' ? 'Unterminated quoted phrase' : 'Unterminated token', start);
      i++; // closer
      if (closer === '"') tokens.push({ type: 'tag', value: `"${value}"`, position: start });
      else tokens.push({ type: 'token', value, position: start });
      continue;
    }

    if (ch === '-' && (i === 0 || /\s/.test(input[i - 1] as string)) && i + 1 < n && input[i + 1] !== ' ') {
      tokens.push({ type: 'negatedTag', value: '-', position: i });
      i++;
      continue;
    }

    if (ch === '&' || ch === '+') {
      tokens.push({ type: 'operator', value: 'and', position: i });
      i++;
      continue;
    }
    if (ch === '|') {
      tokens.push({ type: 'operator', value: 'or', position: i });
      i++;
      continue;
    }

    const start = i;
    while (i < n) {
      const c = input[i] as string;
      if (c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '(' || c === ')' || c === '"' || c === '$' || c === '%') break;
      if (c === '|' || c === '&' || c === '+') break;
      i++;
    }
    tokens.push({ type: 'tag', value: input.slice(start, i), position: start });
  }
  tokens.push({ type: 'eof', value: '', position: n });
  return tokens;
}

interface MetaHit {
  field: string;
  comparison: MetaComparison;
  value: string;
  valueTo?: string;
}

function metaHit(raw: string, metaFields: readonly string[]): MetaHit | null {
  const colon = raw.indexOf(':');
  if (colon <= 0) return null;
  const field = raw.slice(0, colon).toLowerCase();
  if (!metaFields.includes(field)) return null;
  const rest = raw.slice(colon + 1);
  if (rest === '') return null;

  const rangeSep = rest.indexOf('..');
  if (rangeSep > 0 && !rest.startsWith('>=') && !rest.startsWith('<=') && !rest.startsWith('>') && !rest.startsWith('<')) {
    const from = rest.slice(0, rangeSep);
    const to = rest.slice(rangeSep + 2);
    if (from !== '' && to !== '') return { field, comparison: 'between', value: from, valueTo: to };
    if (from === '' && to !== '') return { field, comparison: 'lte', value: to };
    if (from !== '' && to === '') return { field, comparison: 'gte', value: from };
    return null;
  }
  if (rest.startsWith('>=')) return { field, comparison: 'gte', value: rest.slice(2) };
  if (rest.startsWith('<=')) return { field, comparison: 'lte', value: rest.slice(2) };
  if (rest.startsWith('>')) return { field, comparison: 'gt', value: rest.slice(1) };
  if (rest.startsWith('<')) return { field, comparison: 'lt', value: rest.slice(1) };
  return { field, comparison: 'eq', value: rest };
}

function nodeFromWord(raw: string, metaFields: readonly string[]): SearchNode {
  const hit = metaHit(raw, metaFields);
  if (hit !== null) {
    return metaNode(hit.field, hit.comparison, hit.value, hit.valueTo !== undefined ? { valueTo: hit.valueTo } : {});
  }
  const { namespace, rest } = splitNamespace(raw);
  return tagNode(rest.split('_'), namespace !== undefined ? { namespace } : {});
}

/**
 * Parse a normalized query string into a SearchNode tree.
 *
 * Grammar (normalized tongue): space = implicit AND, `&` = AND, `|` = OR,
 * parentheses group, `-` negates the following leaf/group, `"..."` is a quoted
 * phrase, `$name$` is a token leaf, and `field:value` with a known meta field
 * (or a comparison/range suffix) is a meta condition.
 *
 * Returns null for an empty/whitespace-only query, mirroring upstream.
 */
export function parseQuery(input: string, options: ParseOptions = {}): SearchNode | null {
  const tokens = tokenize(input);
  const metaFields = options.metaFields ?? DEFAULT_META_FIELDS;
  const precedence = options.precedence ?? 'or';
  let cursor = 0;

  const peek = (): QueryToken => tokens[cursor] as QueryToken;
  const advance = (): QueryToken => tokens[cursor++] as QueryToken;

  const fail = (message: string, token: QueryToken): never => {
    throw new SearchParseError(message, token.position);
  };

  function parsePrimary(): SearchNode {
    const token = peek();
    if (token.type === 'lparen') {
      advance();
      if (peek().type === 'rparen') fail('Empty parenthesized group', token);
      const inner = parseExpression();
      if (peek().type !== 'rparen') fail("Expected ')'", peek());
      advance();
      return inner;
    }
    if (token.type === 'negatedTag') {
      advance();
      return negateNode(parsePrimary());
    }
    if (token.type === 'token') {
      advance();
      return { kind: 'token', token: token.value };
    }
    if (token.type === 'tag') {
      advance();
      const raw = token.value;
      if (raw.startsWith('"')) {
        const phrase = raw.slice(1, -1);
        return tagNode(phrase.split(' '), { quoted: true });
      }
      return nodeFromWord(raw, metaFields);
    }
    return fail(token.type === 'eof' ? 'Unexpected end of query' : `Unexpected token "${token.value}"`, token);
  }

  function juxtaposed(): boolean {
    const t = peek().type;
    return t === 'tag' || t === 'token' || t === 'lparen' || t === 'negatedTag';
  }

  function parseTight(): SearchNode {
    const tightOp: QueryOperator = precedence;
    let left = parsePrimary();
    for (;;) {
      const token = peek();
      if (token.type === 'operator' && token.value === tightOp) {
        advance();
        left = opNode(tightOp, left, parsePrimary());
        continue;
      }
      if (token.type === 'operator') break;
      if (juxtaposed() && tightOp === 'and') {
        left = opNode('and', left, parsePrimary());
        continue;
      }
      break;
    }
    return left;
  }

  function parseExpression(): SearchNode {
    const looseOp: QueryOperator = precedence === 'and' ? 'or' : 'and';
    let left = parseTight();
    for (;;) {
      const token = peek();
      if (token.type === 'operator' && token.value === looseOp) {
        advance();
        left = opNode(looseOp, left, parseTight());
        continue;
      }
      if (token.type === 'operator') break;
      if (juxtaposed()) {
        left = opNode('and', left, parseTight());
        continue;
      }
      break;
    }
    return left;
  }

  if (peek().type === 'eof') return null;
  const result = parseExpression();
  const trailing = peek();
  if (trailing.type !== 'eof') {
    if (trailing.type === 'rparen') fail('Unexpected closing parenthesis', trailing);
    fail(`Unexpected token "${trailing.value}"`, trailing);
  }
  return result;
}

