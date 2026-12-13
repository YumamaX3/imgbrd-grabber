import { describe, expect, it } from 'vitest';
import { evaluateCondition, isTokenEmpty } from '../src/conditional.js';
import { parseCondition, parseTemplate } from '../src/parser.js';
import { buildTokenMap, executeFilename } from '../src/tokens.js';

function evalCond(condition: string, tokens: Record<string, unknown>): boolean {
  return evaluateCondition(parseCondition(condition), { tokens });
}

function render(template: string, tokens: Record<string, unknown>): string {
  return executeFilename(parseTemplate(template), tokens);
}

const base = {
  allos: ['solo'],
  artist: ['namu'],
  md5: 'abc',
};

describe('isTokenEmpty', () => {
  it('treats 0, empty string, [] and {} as empty (upstream isVariantEmpty)', () => {
    expect(isTokenEmpty(0)).toBe(true);
    expect(isTokenEmpty('')).toBe(true);
    expect(isTokenEmpty([])).toBe(true);
    expect(isTokenEmpty({})).toBe(true);
    expect(isTokenEmpty(false)).toBe(false);
    expect(isTokenEmpty(new Date())).toBe(false);
  });
});

describe('evaluateCondition', () => {
  it('tag presence via allos', () => {
    expect(evalCond('"solo"', base)).toBe(true);
    expect(evalCond('"group"', base)).toBe(false);
    expect(evalCond('group', base)).toBe(false);
  });

  it('token presence; empty token hides the block', () => {
    expect(evalCond('%artist%', base)).toBe(true);
    expect(evalCond('%missing%', base)).toBe(false);
    expect(evalCond('%artist%', { artist: [] })).toBe(false);
    expect(evalCond('%count%', { count: 0 })).toBe(false);
  });

  it('invert negates', () => {
    expect(evalCond('!%artist%', base)).toBe(false);
    expect(evalCond('!%missing%', base)).toBe(true);
  });

  it('meta filters: rating prefix, source prefix, numeric ranges', () => {
    expect(evalCond('"rating:safe"', { rating: 'safe' })).toBe(true);
    expect(evalCond('"rating:g"', { rating: 'general' })).toBe(true);
    expect(evalCond('"source:https://"', { source: 'https://example.com/a.jpg' })).toBe(true);
    expect(evalCond('"width:>100"', { width: 800 })).toBe(true);
    expect(evalCond('"width:>1000"', { width: 800 })).toBe(false);
    expect(evalCond('"width:100..900"', { width: 800 })).toBe(true);
  });

  it('javascript: conditions decide the block', () => {
    expect(evalCond('javascript:width > height', { width: 800, height: 600 })).toBe(true);
    expect(evalCond('javascript:width > 900', { width: 800 })).toBe(false);
  });

  it('and/or combine with and binding tighter', () => {
    expect(evalCond('"solo" & "group"', base)).toBe(false);
    expect(evalCond('"solo" | "group"', base)).toBe(true);
    expect(evalCond('"group" | "solo" & "group2"', base)).toBe(false);
    expect(evalCond('("group" | "solo") & "group"', base)).toBe(false);
  });
});

describe('legacy conditionals', () => {
  it('shows text only when every named token is present', () => {
    expect(render('<%artist% is here> tail', base)).toBe('namu is here tail');
    expect(render('<%artist% is here> tail', { artist: [] })).toBe(' tail');
  });

  it('supports quoted tag conditions and ! inversion', () => {
    expect(render('<image contains the tag "solo">', base)).toBe('image contains the tag solo');
    expect(render('<%artist% -<!%artist% no artist> end>', base)).toBe('namu -end>');
    expect(render('<%md5% -<!%artist% no artist>.%ext%', { md5: 'abc', ext: 'jpg' })).toBe(
      'abc - no artistjpg',
    );
  });

  it('legacy nesting closes at the inner >, as upstream', () => {
    expect(render('<%artist% art <%nothing% x> test> %md5%', base)).toBe('namu art test> abc');
  });
});

describe('if-then-else conditionals', () => {
  it('picks the then part when the condition holds', () => {
    expect(render('<"solo"?yes:no>', base)).toBe('yes');
    expect(render('<"group"?yes:no>', base)).toBe('no');
  });

  it('omits else when absent', () => {
    expect(render('<"solo"?yes>', base)).toBe('yes');
    expect(render('<"group"?yes>', base)).toBe('');
  });

  it('supports & | ! and parens in conditions', () => {
    expect(render('<"solo" | !%artist%?tag or no artist:other>', base)).toBe('tag or no artist');
    expect(render('<("solo" & %artist%)?both:one>', base)).toBe('both');
    expect(render('<("group" | "solo") & "group"?both:one>', base)).toBe('one');
  });

  it('token conditions use presence', () => {
    expect(render('<%artist%?present:missing>', base)).toBe('present');
    expect(render('<%character%?present:missing>', base)).toBe('missing');
  });
});
