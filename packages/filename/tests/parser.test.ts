import { describe, expect, it } from 'vitest';
import { FilenameSyntaxError, lineColumn, parseCondition, parseTemplate } from '../src/parser.js';

describe('lineColumn', () => {
  it('reports 1-based line and column', () => {
    expect(lineColumn('abc\ndef', 5)).toEqual({ line: 2, column: 2 });
    expect(lineColumn('abc\r\ndef', 6)).toEqual({ line: 2, column: 2 });
    expect(lineColumn('abc', 0)).toEqual({ line: 1, column: 1 });
  });
});

describe('parseTemplate', () => {
  it('parses text and tokens', () => {
    const root = parseTemplate('%artist%/%md5%.%ext%');
    expect(root.exprs.map((n) => n.type)).toEqual(['variable', 'text', 'variable', 'text', 'variable']);
    expect(parseTemplate('plain').exprs).toEqual([{ type: 'text', text: 'plain' }]);
  });

  it('parses options with values and boolean flags, last duplicate wins', () => {
    const root = parseTemplate('%tags:separator=--,sort,sort=nope%');
    expect(root.exprs[0]).toMatchObject({
      type: 'variable',
      name: 'tags',
      options: { separator: '--', sort: 'nope' },
    });
  });

  it('handles the ^ escape for commas', () => {
    const root = parseTemplate('%tags:separator=^,%');
    expect(root.exprs[0]).toMatchObject({ options: { separator: ',' } });
  });

  it('unescapes doubled < and > in text', () => {
    expect(parseTemplate('a <<b>> c').exprs).toEqual([{ type: 'text', text: 'a <b> c' }]);
  });

  it('parses a javascript: expression to the end of the string', () => {
    const root = parseTemplate('javascript:md5 + "." + ext');
    expect(root.exprs).toEqual([{ type: 'javascript', script: 'md5 + "." + ext' }]);
  });

  it('throws a line-accurate error for an unterminated variable', () => {
    expect(() => parseTemplate('%md5')).toThrow(FilenameSyntaxError);
    try {
      parseTemplate('ok\n%md5');
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(FilenameSyntaxError);
      const err = e as FilenameSyntaxError;
      expect(err.line).toBe(2);
      expect(err.message).toContain('line 2');
    }
  });

  it('throws for an unterminated conditional', () => {
    expect(() => parseTemplate('<"solo"?yes')).toThrow(/Expected '>'/);
    expect(() => parseTemplate('<%artist%')).toThrow(/Expected '>'/);
  });

  it('throws for a missing parenthesis close', () => {
    expect(() => parseTemplate('<("a"?yes>')).toThrow(/Expected '\)'/);
  });

  it('throws when a quoted tag is unterminated', () => {
    expect(() => parseTemplate('<"solo?yes:no>')).toThrow(/Unexpected EOF/);
  });
});

describe('parseCondition', () => {
  it('parses tag, token, invert, and ops', () => {
    expect(parseCondition('"solo"')).toMatchObject({ type: 'condition-tag', tag: 'solo' });
    expect(parseCondition('%artist%')).toMatchObject({ type: 'condition-token', name: 'artist' });
    expect(parseCondition('!%artist%')).toMatchObject({ type: 'condition-invert' });
    expect(parseCondition('"a" | !"b"')).toMatchObject({ type: 'condition-op', op: 'or' });
    expect(parseCondition('("a" & "b")')).toMatchObject({ type: 'condition-op', op: 'and' });
  });

  it('parses a javascript: condition to the end of the string', () => {
    expect(parseCondition('javascript:width > height')).toMatchObject({
      type: 'condition-javascript',
      script: 'width > height',
    });
  });
});
