import { describe, expect, it } from 'vitest';
import { parseTemplate } from '../src/parser.js';
import { executeFilename, type RenderWarning } from '../src/tokens.js';
import { buildTokenMap } from '../src/tokens.js';
import type { ImageContext } from '../src/tokens.js';

function render(template: string, image: ImageContext, onWarning?: (w: RenderWarning) => void): string {
  return executeFilename(parseTemplate(template), buildTokenMap(image), { onWarning });
}

describe('basic tokens', () => {
  it('resolves scalar tokens', () => {
    expect(render('%md5%.%ext%', { md5: 'f7de', ext: 'png' })).toBe('f7de.png');
    expect(render('%width%x%height%', { width: 800, height: 600 })).toBe('800x600');
  });

  it('keeps %all%, %allo% and dotted contexts apart', () => {
    const image: ImageContext = {
      tags: { artist: ['namu'], general: ['solo'] },
      tokens: { gallery: { id: 42, name: 'trip' } },
    };
    expect(render('%all%', image)).toBe('namu solo');
    expect(render('%gallery.id%/%gallery.name%', image)).toBe('42/trip');
  });

  it('joins namespace lists with spaces, underscores become spaces', () => {
    expect(render('%copyright%', { tags: { copyright: ['fate_stay_night'] } })).toBe('fate stay night');
    expect(render('%copyright:underscores%', { tags: { copyright: ['fate_stay_night'] } })).toBe('fate_stay_night');
  });

  it('resolves custom tokens from tags (name -> tags), last, wins over names', () => {
    const image: ImageContext = {
      tags: { general: ['a', 'b', 'c', 'd'] },
      tokens: { test: 'shadowed' },
    };
    const tokens = buildTokenMap(image, { customTokens: { test: ['a', 'c', 'e'] } });
    expect(executeFilename(parseTemplate('%test%'), tokens)).toBe('a c');
  });

  it('honours %num%/%count%/%position%/%total% from context', () => {
    const image: ImageContext = {
      tokens: { position: 3, count: 2, total: 9, num: 5 },
    };
    expect(render('%position%-%count%/%total%-%num%', image)).toBe('3-2/9-5');
  });

  it('keeps %num% literal when unknown, drops other unknown tokens with a warning', () => {
    const warnings: RenderWarning[] = [];
    expect(render('%missing%-%num%', {}, (w) => warnings.push(w))).toBe('-%num%');
    expect(warnings.some((w) => w.type === 'unknown-token' && w.token === 'missing')).toBe(true);
  });
});

describe('options', () => {
  it('maxlength truncates', () => {
    expect(render('%md5:maxlength=8%', { md5: '37d49104a49a3c27d3fabfd7e8c24f97' })).toBe('37d49104');
  });

  it('unsafe keeps forbidden characters; default replaces them', () => {
    const image: ImageContext = { tokens: { copyright: 'fate/stay_night' } };
    expect(render('%copyright%', image)).toBe('fate stay night');
    expect(render('%copyright:unsafe%', image)).toBe('fate/stay night');
  });

  it('htmlescape escapes &, <, > and " before cleaning', () => {
    expect(render('%all:htmlescape%', { tags: { general: ['a<b>"c'] } })).toBe('a b c');
    expect(render('%copyright:htmlescape,unsafe%', { tokens: { copyright: 'a<b' } })).toBe('a&lt;b');
  });

  it('escape SQL-quotes by default and honours a custom escaper', () => {
    expect(render("%all:escape%", { tags: { general: ["let's"] } })).toBe("'let''s'");
    const out = executeFilename(
      parseTemplate('%all:escape%'),
      buildTokenMap({ tags: { general: ['x'] } }),
      { escape: (v) => `<<${v}>>` },
    );
    expect(out).toBe('<<x>>');
  });

  it('separator joins lists; count counts; sort sorts', () => {
    const image: ImageContext = { tags: { character: ['tag2', 'character1', 'tag1'] } };
    expect(render('%character:separator=---%', image)).toBe('tag2---character1---tag1');
    expect(render('%character%', image)).toBe('tag2 character1 tag1');
    expect(render('%character:sort%', image)).toBe('character1 tag1 tag2');
    expect(render('%character:count%', image)).toBe('3');
  });

  it('case: lower / upper_first / upper / caps across underscore words', () => {
    const image: ImageContext = { tags: { character: ['test_TAG1'] } };
    expect(render('%character:case=lower%'.replace('%character', '%character'), image)).toBe('test tag1');
    expect(render('%character:case=upper_first%', image)).toBe('Test tag1');
    expect(render('%character:case=upper%', image)).toBe('Test Tag1');
    expect(render('%character:case=caps%', image)).toBe('TEST TAG1');
  });

  it('includenamespace prefixes ns:, excludenamespace drops, ignorenamespace filters', () => {
    const image: ImageContext = {
      tags: { artist: ['artist1'], character: ['character1'], general: ['tag1'] },
    };
    expect(render('%all:includenamespace%', image)).toBe('artist artist1 character character1 general tag1');
    expect(render('%all:includenamespace,unsafe,separator=|%', image)).toBe('artist:artist1|character:character1|general:tag1');
    expect(render('%all:includenamespace,excludenamespace=general,unsafe%', image)).toBe('artist:artist1 character:character1 tag1');
    expect(render('%all:ignorenamespace=character%', image)).toBe('artist1 tag1');
  });

  it('length zero-pads numbers', () => {
    const image: ImageContext = { tokens: { count: 7, score: '7' } };
    expect(render('%count%', image)).toBe('7');
    expect(render('%count:length=3%', image)).toBe('007');
    expect(render('%score:length=3%', image)).toBe('007');
  });

  it('precision formats doubles, default six', () => {
    const image: ImageContext = { tokens: { ratio: 1.333333 } };
    expect(render('%ratio%', image)).toBe('1.333333');
    expect(render('%ratio:precision=1%', image)).toBe('1.3');
    expect(render('%ratio:precision=2,length=8%', image)).toBe('00001.33');
  });

  it('spaces forces spaces even when replaceBlanks is on globally', () => {
    const image: ImageContext = { tags: { copyright: ['fate_stay_night'] } };
    const tokens = buildTokenMap(image);
    expect(executeFilename(parseTemplate('%copyright%'), tokens, { replaceBlanks: true })).toBe('fate_stay_night');
    expect(executeFilename(parseTemplate('%copyright:spaces%'), tokens, { replaceBlanks: true })).toBe('fate stay night');
  });

  it('raw disables cleaning but keeps joins', () => {
    const image: ImageContext = { tags: { general: ['a_b', 'c:d'] } };
    expect(render('%general:raw%', image)).toBe('a_b c:d');
  });
});

describe('dates', () => {
  const may21 = new Date(2001, 4, 21, 14, 13, 9, 42); // local time

  it('default format is MM-dd-yyyy HH.mm', () => {
    expect(render('%date%', { date: may21 })).toBe('05-21-2001 14.13');
  });

  it('supports Qt format tokens', () => {
    const image: ImageContext = { date: may21 };
    expect(render('%date:format=yyyy-MM-dd%', image)).toBe('2001-05-21');
    expect(render('%date:format=dd.MM.yyyy%', image)).toBe('21.05.2001');
    expect(render('%date:format=ddd MMMM d yy%', image)).toBe('Mon May 21 01');
    expect(render('%date:format=hh:mm:ss.zzz%', image)).toBe('14 13 09.042');
    expect(render('%date:format=h:m:s ap%', image)).toBe('2 13 9 pm');
    expect(render("%date:format='Year' yyyy%", image)).toBe('Year 2001');
  });

  it('timezone: local/server use local parts, IANA converts, unknown warns', () => {
    const image: ImageContext = { date: may21 };
    expect(render('%date:timezone=local%', image)).toBe('05-21-2001 14.13');
    expect(render('%date:timezone=UTC,format=HH%', image)).toBe(String(may21.getUTCHours()).padStart(2, '0'));
    const warnings: RenderWarning[] = [];
    render('%date:timezone=Mars/Olympus%', image, (w) => warnings.push(w));
    expect(warnings.some((w) => w.type === 'timezone')).toBe(true);
  });
});

describe('javascript', () => {
  it('evaluates top-level javascript: expressions', () => {
    const image: ImageContext = {
      md5: 'abc123',
      ext: 'png',
      width: 800,
      height: 600,
      tags: { copyright: ['touhou'] },
    };
    expect(render('javascript:md5 + "." + ext', image)).toBe('abc123.png');
    expect(render('javascript:((width>=height)?"landscape":"portrait")+"/"+copyright+"/"+md5+"."+ext', image)).toBe(
      'landscape/touhou/abc123.png',
    );
  });

  it('exposes raw arrays under <name>s and cleaned strings under the name', () => {
    const image: ImageContext = { tags: { artist: ['a_b', 'c/d'] } };
    expect(render('javascript:artists.length', image)).toBe('2');
    expect(render('javascript:artist', image)).toBe('a b c d');
  });

  it('blocks require/process/fetch/console and times out synchronously', () => {
    const image: ImageContext = { md5: 'x' };
    expect(render('javascript:typeof process', image)).toBe('undefined');
    expect(render('javascript:typeof require', image)).toBe('undefined');
    expect(render('javascript:typeof fetch', image)).toBe('undefined');
    expect(render('javascript:(() => { while (true) {} })()', image)).toBe('');
  });
});
