/**
 * Minimal QSettings INI parser for the upstream `settings.ini`.
 *
 * QSettings writes keys as `key=value` under `[Group]` sections (nested
 * groups use slashes in the key, e.g. `Sources/Types=icon`, or nested
 * sections in some files). Values follow Qt conventions:
 * - booleans are `true`/`false`
 * - string lists are comma-separated with `\,` escaping a literal comma
 *   and `\\` a literal backslash
 * - otherwise values are plain strings (numbers stay strings here; callers
 *   coerce with `asBool`/`asNumber`/`asList`)
 *
 * The parser is total: missing files, malformed lines, and duplicate keys
 * never throw. Problems are collected into `warnings` and parsing continues.
 * This module only reads — it never writes to the input path.
 */
import fs from 'node:fs';
import { AppError } from '@grabber/shared';

export interface ParsedIni {
  /** Flat map of `Group/key` (or bare `key` for the root group) → raw string value. */
  values: Map<string, string>;
  /** Section names in first-seen order (root group is ''). */
  sections: string[];
  warnings: string[];
}

/** Resolve Windows-style and POSIX-style separators for a settings path. */
function normalizePath(p: string): string {
  return p.replace(/\\/g, '/');
}

/**
 * Decode a QSettings value to a JS string.
 * - `\,` → `,`, `\\` → `\` (list escaping also applies to plain values)
 * - `%XX` sequences are percent-decoded for UTF-8 data (QSettings emits
 *   `%40`/`%3D`-style escapes for `@`/`=` inside keys and names)
 * - a leading `@` marks Qt's legacy "invalid/escaped" list form; stripped.
 */
export function decodeIniValue(raw: string): string {
  let value = raw;
  if (value.startsWith('@')) value = value.slice(1);
  value = value.replace(/\\,/g, '\u0001').replace(/\\\\/g, '\u0002');
  try {
    value = decodeURIComponent(value);
  } catch {
    // Leave malformed percent sequences as-is.
  }
  return value.replace(/\u0001/g, ',').replace(/\u0002/g, '\\');
}

/** Decode a QSettings key (percent-escapes such as `%40` for `@`). */
export function decodeIniKey(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/**
 * Split a QSettings string-list value (`a,b\,c,d`) on unescaped commas,
 * then decode each entry.
 */
export function decodeIniList(raw: string): string[] {
  if (raw === '') return [];
  const parts: string[] = [];
  let current = '';
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i] ?? '';
    if (ch === '\\' && raw[i + 1] === ',') {
      current += ',';
      i += 1;
    } else if (ch === '\\' && raw[i + 1] === '\\') {
      current += '\\';
      i += 1;
    } else if (ch === ',') {
      parts.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  parts.push(current);
  return parts.map((part) => {
    try {
      return decodeURIComponent(part);
    } catch {
      return part;
    }
  });
}

export function parseIniText(text: string): ParsedIni {
  const values = new Map<string, string>();
  const sections: string[] = [];
  const seenSections = new Set<string>();
  const warnings: string[] = [];
  let currentSection = '';

  const enterSection = (name: string): void => {
    currentSection = name;
    if (!seenSections.has(name)) {
      seenSections.add(name);
      sections.push(name);
    }
  };

  const lines = text.split(/\r\n|\n|\r/);
  lines.forEach((rawLine, index) => {
    const lineNo = index + 1;
    const line = rawLine.trim();
    if (line === '' || line.startsWith(';') || line.startsWith('#')) return;
    if (line.startsWith('[')) {
      const close = line.indexOf(']');
      if (close === -1) {
        warnings.push(`line ${lineNo}: malformed section header`);
        return;
      }
      enterSection(decodeIniKey(line.slice(1, close).trim()));
      return;
    }
    const eq = line.indexOf('=');
    if (eq === -1) {
      warnings.push(`line ${lineNo}: ignoring line without '='`);
      return;
    }
    const key = decodeIniKey(line.slice(0, eq).trim());
    const value = decodeIniValue(line.slice(eq + 1).trim());
    if (key === '') {
      warnings.push(`line ${lineNo}: ignoring empty key`);
      return;
    }
    const fullKey = currentSection === '' ? key : `${currentSection}/${key}`;
    if (values.has(fullKey)) {
      warnings.push(`line ${lineNo}: duplicate key "${fullKey}" (last value wins)`);
    }
    values.set(fullKey, value);
  });

  return { values, sections, warnings };
}

/**
 * Parse a settings.ini file. A missing file yields an empty result with a
 * warning (never throws); other unreadable files throw `AppError`.
 */
export function parseIniFile(filePath: string): ParsedIni {
  const normalized = normalizePath(filePath);
  if (!fs.existsSync(normalized)) {
    return { values: new Map(), sections: [], warnings: [`settings file not found: ${filePath}`] };
  }
  let text: string;
  try {
    text = fs.readFileSync(normalized, 'utf8');
  } catch (err) {
    throw new AppError('INTERNAL', `Could not read settings file: ${filePath}`, 500, {
      cause: err instanceof Error ? err.message : String(err),
    });
  }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  return parseIniText(text);
}

/** Convenience: typed accessors over a parsed INI. */
export class IniReader {
  readonly #parsed: ParsedIni;

  constructor(parsed: ParsedIni) {
    this.#parsed = parsed;
  }

  get values(): Map<string, string> {
    return this.#parsed.values;
  }

  get sections(): string[] {
    return this.#parsed.sections;
  }

  get warnings(): string[] {
    return this.#parsed.warnings;
  }

  has(key: string): boolean {
    return this.#parsed.values.has(key);
  }

  get(key: string): string | undefined {
    return this.#parsed.values.get(key);
  }

  /** Boolean coercion accepting true/false/1/0/yes/no (case-insensitive). */
  asBool(key: string, fallback = false): boolean {
    const raw = this.#parsed.values.get(key);
    if (raw === undefined) return fallback;
    const v = raw.trim().toLowerCase();
    if (v === 'true' || v === '1' || v === 'yes') return true;
    if (v === 'false' || v === '0' || v === 'no' || v === '') return false;
    return fallback;
  }

  asNumber(key: string, fallback: number): number {
    const raw = this.#parsed.values.get(key);
    if (raw === undefined) return fallback;
    const n = Number(raw);
    return Number.isFinite(n) ? n : fallback;
  }

  /** String-list coercion (comma-split with `\,` escaping). */
  asList(key: string): string[] {
    const raw = this.#parsed.values.get(key);
    if (raw === undefined || raw === '') return [];
    return decodeIniList(raw);
  }

  /** Keys directly under `prefix/` (non-recursive), in file order. */
  childKeys(prefix: string): string[] {
    const head = `${prefix}/`;
    const out: string[] = [];
    for (const key of this.#parsed.values.keys()) {
      if (!key.startsWith(head)) continue;
      const rest = key.slice(head.length);
      if (!rest.includes('/')) out.push(key);
    }
    return out;
  }

  /** All keys under `prefix/` (recursive). */
  keysUnder(prefix: string): string[] {
    const head = prefix === '' ? '' : `${prefix}/`;
    return [...this.#parsed.values.keys()].filter((k) => (prefix === '' ? !k.includes('/') : k.startsWith(head)));
  }
}

export function openIni(filePath: string): IniReader {
  return new IniReader(parseIniFile(filePath));
}
