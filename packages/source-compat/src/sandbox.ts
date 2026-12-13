/**
 * Sandboxed evaluation of Grabber site models.
 *
 * Security model (see docs/SECURITY-REVIEW.md):
 * - Models never get `require`, `process`, `fs`, `fetch`, timers or network access.
 * - The host executes every HTTP request they describe, after SSRF validation.
 * - Evaluation runs in node:vm with a synchronous timeout.
 *
 * Honest limit: node:vm is not a security boundary against determined
 * attackers with arbitrary JS. It removes every accidental capability; the
 * network boundary is enforced by the host, not the sandbox.
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { transformSync } from 'esbuild';
import { AppError } from '@grabber/shared';

const META_URL = (import.meta as { url?: string }).url;
const HERE = META_URL ? path.dirname(fileURLToPath(META_URL)) : path.dirname(process.argv[1] ?? '.');

/** helper.ts is a runtime data file (evaluated inside the vm), not bundled code. */
function helperCandidates(): string[] {
  const names = ['helper.js', 'helper.ts'];
  const dirs = [
    process.env.GRABBER_HELPER_DIR,
    HERE,
    path.resolve(HERE, '../src'), // tsc dist → package src
    path.resolve(HERE, '../../packages/source-compat/src'), // bundled apps/api/dist
    '/app/packages/source-compat/src', // container
  ].filter((d): d is string => Boolean(d));
  return dirs.flatMap((d) => names.map((n) => path.join(d, n)));
}

function resolveHelper(): { js?: string; ts: string } {
  const candidates = helperCandidates();
  const js = candidates.find((p) => p.endsWith('helper.js') && fs.existsSync(p));
  const ts = candidates.find((p) => p.endsWith('helper.ts') && fs.existsSync(p));
  if (!ts && !js) throw new AppError('INTERNAL', `source helper not found; searched: ${candidates.join(', ')}`);
  return { js, ts: ts ?? js! };
}

export interface SandboxLogger {
  log: (msg: string) => void;
}

export interface EvaluateOptions {
  siteName: string;
  timeoutMs?: number;
  logger?: SandboxLogger;
}

/** Transpile one TS file to plain JS (types erased, ESM kept). */
export function transpileToJs(code: string, fileName: string): string {
  return transformSync(code, { loader: 'ts', format: 'esm', target: 'es2022', sourcefile: fileName }).code;
}

function helperSource(): string {
  const { js, ts } = resolveHelper();
  if (js) return fs.readFileSync(js, 'utf8');
  return transpileToJs(fs.readFileSync(ts, 'utf8'), 'helper.ts').replace(
    /\/\/ Fix console calls[\s\S]*$/,
    '',
  );
}

function xmlNodeToJs(node: Node): unknown {
  if (node.nodeType === 3 || node.nodeType === 4) return node.nodeValue ?? '';
  const obj: Record<string, unknown> = {};
  if (node.nodeType === 1) {
    const el = node as Element;
    if (el.attributes.length > 0) {
      const attrs: Record<string, string> = {};
      for (const a of Array.from(el.attributes)) attrs[a.name] = a.value;
      obj['@attributes'] = attrs;
    }
  }
  for (const child of Array.from(node.childNodes)) {
    const name = child.nodeName;
    const value = xmlNodeToJs(child);
    if (!(name in obj)) {
      obj[name] = value;
      continue;
    }
    const prop = obj[name];
    if (Array.isArray(prop)) prop.push(value);
    else obj[name] = [prop, value];
  }
  return obj;
}

function parseXml(txt: string): unknown {
  const dom = new JSDOM(`<root>${txt}</root>`, { contentType: 'application/xml' });
  if (dom.window.document.querySelector('parsererror')) return undefined;
  return xmlNodeToJs(dom.window.document.documentElement);
}

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&apos;': "'" };

function htmlDecode(txt: string): string {
  return txt
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&[a-z]+;/gi, (m) => ENTITIES[m] ?? m);
}

class HtmlWrapper {
  private readonly el: Element;
  constructor(el: Element) {
    this.el = el;
  }
  outerHTML(): string { return this.el.outerHTML; }
  innerHTML(): string { return this.el.innerHTML; }
  innerText(): string { return this.el.textContent ?? ''; }
  tag(): string { return this.el.tagName.toLowerCase(); }
  attr(n: string): string | undefined { return this.el.getAttribute(n) ?? undefined; }
  path(): string[] {
    const out: string[] = [];
    for (let cur: Element | null = this.el; cur; cur = cur.parentElement) out.unshift(cur.tagName.toLowerCase());
    return out;
  }
  pathIds(): string[] {
    const out: string[] = [];
    for (let cur: Element | null = this.el; cur?.parentElement; cur = cur.parentElement) {
      out.unshift(`${cur.tagName.toLowerCase()}-${Array.prototype.indexOf.call(cur.parentElement.children, cur)}`);
    }
    return out;
  }
  parent(): HtmlWrapper | null {
    const p = this.el.parentElement;
    return p ? new HtmlWrapper(p) : null;
  }
  find(css: string): HtmlWrapper[] {
    return Array.from(this.el.querySelectorAll(css)).map((e) => new HtmlWrapper(e));
  }
}

function parseHTML(html: string, fragment = false): HtmlWrapper | undefined {
  const dom = new JSDOM(fragment ? `<html><body>${html}</body></html>` : html);
  const root = fragment ? dom.window.document.body : dom.window.document.documentElement;
  return root ? new HtmlWrapper(root) : undefined;
}

/** Upstream regexMatches: global, dot-matches-newline; named groups (sans _N suffix) and indices. */
function regexMatches(regex: string, txt: string): Record<string, unknown>[] {
  const re = new RegExp(regex, 'gs');
  const out: Record<string, unknown>[] = [];
  for (const m of txt.matchAll(re)) {
    const o: Record<string, unknown> = {};
    for (const [k0, v] of Object.entries(m.groups ?? {})) {
      if (v === undefined || v === '') continue;
      const us = k0.lastIndexOf('_');
      const k = us !== -1 && /^\d+$/.test(k0.slice(us + 1)) ? k0.slice(0, us) : k0;
      o[k] = v;
    }
    m.forEach((v, i) => {
      o[i] = v;
    });
    out.push(o);
  }
  return out;
}

/**
 * Evaluate one site model (TS already compiled to JS by the caller) and return
 * its `source` export. Imports/exports are stripped: the model runs as a script
 * in a fresh realm.
 */
export function evaluateModel(jsCode: string, opts: EvaluateOptions): ISource {
  const timeoutMs = opts.timeoutMs ?? 10_000;
  const logger = opts.logger;
  const logFn = (...a: unknown[]) => logger?.log(a.map(String).join(' '));

  const sandbox: Record<string, unknown> = {
    Grabber: { regexMatches, parseXML: parseXml, parseHTML, htmlDecode },
    console: { log: logFn, debug: logFn, info: logFn, warn: logFn, error: logFn },
  };
  const ctx = vm.createContext(sandbox, {
    name: `source:${opts.siteName}`,
    codeGeneration: { strings: false, wasm: false },
  });

  vm.runInContext(helperSource(), ctx, { filename: 'helper.js', timeout: timeoutMs });

  const modelCode = jsCode;
  const imports = [...modelCode.matchAll(/^import\s+([^;]+);?$/gm)];
  if (imports.length > 0) {
    throw new AppError('UNSUPPORTED', `Site model ${opts.siteName} uses unsupported imports`);
  }
  const script = modelCode.replace(/^export default /gm, '').replace(/^export /gm, '');
  const result: unknown = vm.runInContext(`"use strict";\n${script}\n;source;`, ctx, {
    filename: `${opts.siteName}/model.js`,
    timeout: timeoutMs,
  });
  if (
    !result ||
    typeof result !== 'object' ||
    typeof (result as Partial<ISource>).name !== 'string' ||
    typeof (result as Partial<ISource>).apis !== 'object'
  ) {
    throw new AppError('UNSUPPORTED', `Site model ${opts.siteName} did not export a valid ISource`);
  }
  return result as ISource;
}
