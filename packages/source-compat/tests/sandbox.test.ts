import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { evaluateModel, transpileToJs } from '../src/index.js';

const SITES = path.resolve(__dirname, '../../../sources/bundled');

function loadSiteModel(siteName: string): ISource {
  const dir = path.join(SITES, siteName);
  const file = fs.existsSync(path.join(dir, 'model.ts')) ? 'model.ts' : 'model.js';
  const code = transpileToJs(fs.readFileSync(path.join(dir, file), 'utf8'), file);
  return evaluateModel(code, { siteName, timeoutMs: 5000 });
}

describe('site sandbox', () => {
  it('evaluates the Danbooru model and exposes its source contract', () => {
    const source = loadSiteModel('Danbooru');
    expect(source.name).toBe('Danbooru');
    expect(Object.keys(source.apis).length).toBeGreaterThan(0);
    expect(source.searchFormat?.precedence ?? source.apis['xml']?.search).toBeTruthy();
  });

  it('builds a search URL from a model without any network access', () => {
    const source = loadSiteModel('Danbooru');
    const api = Object.values(source.apis)[0]!;
    const url = api.search.url(
      { search: 'cat_ears', page: 1, meta: {} },
      { limit: 20, baseUrl: 'https://danbooru.donmai.us', loggedIn: false, page: 1 },
      undefined,
    );
    expect(typeof url === 'string' || (url as { url?: string }).url).toBeTruthy();
  });

  it('evaluates every bundled model without throwing', () => {
    const failures: string[] = [];
    for (const entry of fs.readdirSync(SITES, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const dir = path.join(SITES, entry.name);
      if (!fs.existsSync(path.join(dir, 'model.ts')) && !fs.existsSync(path.join(dir, 'model.js'))) continue;
      try {
        const source = loadSiteModel(entry.name);
        if (typeof source.name !== 'string') failures.push(`${entry.name}: no name`);
      } catch (e) {
        failures.push(`${entry.name}: ${(e as Error).message}`);
      }
    }
    expect(failures).toEqual([]);
  });

  it('gives the model no process, require or fetch', () => {
    const model = `export const source = { name: "probe", apis: { x: { name: "JSON", auth: [], search: {
      url: () => (typeof process === "undefined" && typeof require === "undefined" && typeof fetch === "undefined") ? "/ok" : "/leak",
      parse: () => ({ images: [] }) } } } };`;
    const src = evaluateModel(transpileToJs(model, 'probe.ts'), { siteName: 'probe' });
    const url = Object.values(src.apis)[0]!.search.url({ search: '', page: 1 }, { limit: 1, baseUrl: 'https://x.test', loggedIn: false }, undefined);
    expect(url).toBe('/ok');
  });

  it('cuts off an infinite loop at the timeout', () => {
    const model = `export const source = (() => { while (true) {} })();`;
    expect(() => evaluateModel(transpileToJs(model, 'loop.ts'), { siteName: 'loop', timeoutMs: 200 })).toThrow();
  });
});
