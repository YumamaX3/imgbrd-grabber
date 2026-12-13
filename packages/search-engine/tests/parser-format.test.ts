import { describe, expect, it } from 'vitest';
import {
  formatQuery,
  fromParsedLike,
  opNode,
  parseQuery,
  SearchParseError,
  searchNodesEqual,
  tagNode,
  visitSearch,
  type SearchNode,
} from '../src/index.js';

describe('parser', () => {
  it('parses a single tag with normalized words', () => {
    const ast = parseQuery('hello_world');
    expect(ast).toEqual(tagNode(['hello', 'world']));
  });

  it('returns null for an empty query', () => {
    expect(parseQuery('')).toBeNull();
    expect(parseQuery('   ')).toBeNull();
  });

  it('implicit AND joins juxtaposed tags', () => {
    const ast = parseQuery('first second third');
    expect(ast?.kind).toBe('op');
    if (ast?.kind === 'op') {
      expect(ast.operator).toBe('and');
      expect(ast.right.kind).toBe('tag');
    }
  });

  it('honors explicit and/or operators under the default OR precedence', () => {
    // Default precedence is OR: a & b | c reads as a & (b | c).
    const ast = parseQuery('a & b | c');
    if (ast?.kind !== 'op') throw new Error('expected op');
    expect(ast.operator).toBe('and');
    expect(ast.right.kind).toBe('op');
    if (ast.right.kind === 'op') expect(ast.right.operator).toBe('or');

    const andFirst = parseQuery('a & b | c', { precedence: 'and' });
    if (andFirst?.kind !== 'op') throw new Error('expected op');
    expect(andFirst.operator).toBe('or');
  });

  it('default precedence binds OR tighter than AND', () => {
    const ast = parseQuery('a b | c');
    // (b | c) under the AND root: a AND (b OR c)
    if (ast?.kind !== 'op') throw new Error('expected op');
    expect(ast.operator).toBe('and');
    expect(ast.right.kind).toBe('op');
    if (ast.right.kind === 'op') expect(ast.right.operator).toBe('or');
  });

  it('precedence "and" binds AND tighter', () => {
    const ast = parseQuery('a b | c', { precedence: 'and' });
    if (ast?.kind !== 'op') throw new Error('expected op');
    expect(ast.operator).toBe('or');
    expect(ast.left.kind).toBe('op');
    if (ast.left.kind === 'op') expect(ast.left.operator).toBe('and');
  });

  it('parses negation, meta, quoted phrase, and grouped OR', () => {
    const neg = parseQuery('-tag1');
    if (neg?.kind !== 'tag') throw new Error('expected tag');
    expect(neg.negated).toBe(true);

    const meta = parseQuery('rating:safe score:>=10 date:2020-01-01..2020-12-31');
    expect(meta?.kind).toBe('op');
    expect(formatQuery(meta, { and: ' ', or: ' ', parenthesis: true, precedence: 'or' })).toBe(
      'rating:safe score:>=10 date:2020-01-01..2020-12-31',
    );

    const quoted = parseQuery('"hello world"');
    if (quoted?.kind !== 'tag') throw new Error('expected tag');
    expect(quoted.quoted).toBe(true);
    expect(quoted.words).toEqual(['hello', 'world']);

    const group = parseQuery('(a | b) c');
    expect(group?.kind).toBe('op');
  });

  it('attaches namespaces to tags without consuming meta fields', () => {
    const ast = parseQuery('artist:bob tag');
    if (ast?.kind !== 'op') throw new Error('expected op');
    if (ast.left.kind !== 'tag') throw new Error('expected tag');
    expect(ast.left.namespace).toBe('artist');
    expect(ast.left.words).toEqual(['bob']);
  });

  it('parses %token% (FilterFactory spelling) and $token$ leaves', () => {
    const pct = parseQuery('%score%');
    if (pct?.kind !== 'token') throw new Error('expected token');
    expect(pct.token).toBe('score');
    const dollar = parseQuery('$score$');
    if (dollar?.kind !== 'token') throw new Error('expected token');
    expect(dollar.token).toBe('score');
  });

  it('parses numeric ranges as between', () => {
    const ast = parseQuery('width:1000..2000');
    if (ast?.kind !== 'meta') throw new Error('expected meta');
    expect(ast.field).toBe('width');
    expect(ast.comparison).toBe('between');
    expect(ast.value).toBe('1000');
    expect(ast.valueTo).toBe('2000');
  });

  it('throws SearchParseError with a position on malformed input', () => {
    expect(() => parseQuery('(a')).toThrowError(SearchParseError);
    expect(() => parseQuery('(a')).toThrowError(/Expected '\)'/);
    expect(() => parseQuery('a)')).toThrowError(/Unexpected closing parenthesis/);
    expect(() => parseQuery('"unterminated')).toThrowError(/Unterminated quoted phrase/);
    try {
      parseQuery('(a');
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(SearchParseError);
      expect((error as SearchParseError).position).toBeGreaterThan(0);
    }
  });
});

describe('formatQuery against every bundled searchFormat shape', () => {
  const cases: { name: string; format: Parameters<typeof formatQuery>[1]; expected: string }[] = [
    {
      name: 'space AND only (Booru.io, E621, Gelbooru)',
      format: { and: ' ' },
      expected: 'a bc',
    },
    {
      name: 'Danbooru ~ OR',
      format: { and: ' ', or: { separator: ' ', prefix: '~' }, parenthesis: false, precedence: 'or' },
      expected: 'a ~b ~c',
    },
    {
      name: 'E-Shuushuu plus',
      format: { and: '+' },
      expected: 'a+bc',
    },
    {
      name: 'Zerochan comma',
      format: { and: ', ' },
      expected: 'a, bc',
    },
    {
      name: 'Anime pictures && / || (shared tree needs parens: throws)',
      format: { and: ' && ', or: ' || ', parenthesis: false, precedence: 'and' },
      expected: '__throws__',
    },
    {
      name: 'Philomena AND / OR with parenthesis',
      format: { and: ' AND ', or: ' OR ', parenthesis: true, precedence: 'and' },
      expected: 'a AND (b OR c)',
    },
    {
      name: 'FurAffinity pipe with parenthesis',
      format: { and: ' ', or: ' | ', parenthesis: true, precedence: 'or' },
      expected: 'a b | c',
    },
  ];

  for (const { name, format, expected } of cases) {
    it(name, () => {
      const ast = opNode('and', tagNode(['a']), opNode('or', tagNode(['b']), tagNode(['c'])));
      if (expected === '__throws__') {
        expect(() => formatQuery(ast, format)).toThrowError('A parenthesis is required but the format does not support it');
      } else {
        expect(formatQuery(ast, format)).toBe(expected);
      }
    });
  }

  it('parenthesizes an OR child under AND when precedence is and and parenthesis is supported', () => {
    const ast = opNode('and', tagNode(['a']), opNode('or', tagNode(['b']), tagNode(['c'])));
    expect(formatQuery(ast, { and: ' ', or: ' || ', parenthesis: true, precedence: 'and' })).toBe('a (b || c)');
  });

  it('prefix ~ applies only to OR operands', () => {
    const ast = opNode('and', tagNode(['a']), opNode('or', tagNode(['b']), tagNode(['c'])));
    expect(formatQuery(ast, { and: ' ', or: { separator: ' ', prefix: '~' }, parenthesis: true, precedence: 'and' })).toBe('a (~b ~c)');
  });

  it('throws the upstream parenthesis error when unsupported', () => {
    const ast = opNode('and', tagNode(['a']), opNode('or', tagNode(['b']), tagNode(['c'])));
    expect(() => formatQuery(ast, { and: ' ', or: ' || ', parenthesis: false, precedence: 'and' })).toThrowError(
      'A parenthesis is required but the format does not support it',
    );
  });

  it('reproduces the upstream visitor unit cases', () => {
    const ast = opNode('and', tagNode(['a']), opNode('or', tagNode(['b']), tagNode(['c'])));
    expect(formatQuery(ast, { and: ' ', or: ' || ', parenthesis: false, precedence: 'or' })).toBe('a b || c');
    expect(formatQuery(ast, { and: ' & ', or: ' | ', parenthesis: false, precedence: 'or' })).toBe('a & b | c');
    expect(formatQuery(ast, { and: ' & ', or: ' | ', parenthesis: true, precedence: 'and' })).toBe('a & (b | c)');
    expect(formatQuery(ast, { and: ' ', or: { separator: ' ', prefix: '~' }, parenthesis: false, precedence: 'or' })).toBe('a ~b ~c');
  });

  it('applies tag case and word separator', () => {
    const ast = parseQuery('test_tag');
    expect(formatQuery(ast, { and: ' ' }, { case: 'upper_first', wordSeparator: '-' })).toBe('Test-tag');
    expect(formatQuery(ast, { and: ' ' }, { case: 'lower', wordSeparator: ' ' })).toBe('test tag');
    expect(formatQuery(ast, { and: ' ' }, { case: 'caps', wordSeparator: '_' })).toBe('TEST_TAG');
    expect(formatQuery(ast, { and: ' ' }, { case: 'upper', wordSeparator: '_' })).toBe('Test_Tag');
  });

  it('round-trips normalized queries through parse and format', () => {
    const queries = [
      'hello_world',
      'first second third',
      'rating:safe score:>=10',
      '-tag1 tag2',
      'artist:bob -tag',
      '"quoted phrase" tag',
      'a & (b | c)',
      'width:1000..2000',
    ];
    for (const query of queries) {
      const ast = parseQuery(query, { precedence: 'and' });
      const formatted = formatQuery(ast, { and: ' ', or: ' | ', parenthesis: true, precedence: 'and' });
      const reparsed = parseQuery(formatted, { precedence: 'and' });
      expect(searchNodesEqual(ast as SearchNode, reparsed as SearchNode), query).toBe(true);
    }
  });

  it('prunes meta fields outside a source modifiers list', () => {
    const ast = parseQuery('rating:safe score:10 tag');
    const out = formatQuery(ast, { and: ' ' }, undefined, { modifiers: ['rating:'] });
    expect(out).toBe('rating:safe tag');
  });
});

describe('visitSearch and parsed-like conversion', () => {
  it('folds a tree the way Grabber.visitSearch does', () => {
    const ast: SearchNode = {
      kind: 'op',
      operator: 'and',
      left: { kind: 'tag', words: ['first'], id: 11 },
      right: { kind: 'tag', words: ['second'], id: 22 },
    };
    const out = visitSearch(
      ast,
      (tag) => String(tag.id ?? tag.words.join('_')),
      (left, right) => left + '+' + right,
      () => { throw new Error('OR operand not supported'); },
    );
    expect(out).toBe('11+22');
  });

  it('converts an IParsedSearchQuery-shaped tree', () => {
    const converted = fromParsedLike({
      operator: 'and',
      left: { name: 'first_tag', id: 1 },
      right: { name: 'second_tag', id: 2 },
    });
    expect(converted?.kind).toBe('op');
    if (converted?.kind === 'op') {
      expect(converted.operator).toBe('and');
      if (converted.left.kind === 'tag') expect(converted.left.id).toBe(1);
    }
    expect(fromParsedLike({} as never)).toBeNull();
  });
});
