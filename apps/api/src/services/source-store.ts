/**
 * On-disk source manifest loader. Bundled sources live one directory per
 * source under sources/bundled (model.ts + sites.txt); the loader lists them
 * without executing any model code.
 */
import fs from 'node:fs';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { sources as sourcesTable, type AppDb } from '@grabber/storage';

export interface SourceManifestEntry {
  id: string;
  name: string;
  directory: string;
  hasModel: boolean;
  sites: string[];
  hasIcon: boolean;
}

export interface SourceView {
  id: string;
  name: string;
  origin: string;
  version: string | null;
  enabled: boolean;
  codePath: string | null;
  sites: string[];
  icon: string | null;
  inDb: boolean;
  onDisk: boolean;
}

export function slugifySourceName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function readSites(dir: string): string[] {
  try {
    const raw = fs.readFileSync(path.join(dir, 'sites.txt'), 'utf8');
    return raw.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  } catch {
    return [];
  }
}

/** List bundled source directories under `root` (skips files like helper.ts). */
export function listSourceManifest(root: string): SourceManifestEntry[] {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: SourceManifestEntry[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const dir = path.join(root, entry.name);
    out.push({
      id: slugifySourceName(entry.name),
      name: entry.name,
      directory: dir,
      hasModel: fs.existsSync(path.join(dir, 'model.ts')) || fs.existsSync(path.join(dir, 'model.js')),
      sites: readSites(dir),
      hasIcon: fs.existsSync(path.join(dir, 'icon.png')),
    });
  }
  out.sort((a, b) => a.name.localeCompare(b.name));
  return out;
}

function parseStringArray(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((s): s is string => typeof s === 'string') : [];
  } catch {
    return [];
  }
}

/** DB rows joined with the on-disk manifest; disk-only sources surface too. */
export function listSources(db: AppDb, bundledRoot: string): SourceView[] {
  const manifest = new Map(listSourceManifest(bundledRoot).map((m) => [m.id, m]));
  const rows = db.select().from(sourcesTable).all();
  const seen = new Set<string>();
  const views: SourceView[] = [];
  for (const row of rows) {
    seen.add(row.id);
    const disk = manifest.get(row.id);
    views.push({
      id: row.id,
      name: row.name,
      origin: row.origin,
      version: row.version,
      enabled: row.enabled,
      codePath: row.codePath,
      sites: parseStringArray(row.sites).length > 0 ? parseStringArray(row.sites) : (disk?.sites ?? []),
      icon: row.icon,
      inDb: true,
      onDisk: Boolean(disk),
    });
  }
  for (const m of manifest.values()) {
    if (seen.has(m.id)) continue;
    views.push({
      id: m.id,
      name: m.name,
      origin: 'bundled',
      version: null,
      enabled: true,
      codePath: m.hasModel ? path.join(m.directory, 'model.ts') : null,
      sites: m.sites,
      icon: m.hasIcon ? path.join(m.directory, 'icon.png') : null,
      inDb: false,
      onDisk: true,
    });
  }
  views.sort((a, b) => a.name.localeCompare(b.name));
  return views;
}

export function getSource(db: AppDb, bundledRoot: string, id: string): SourceView | null {
  return listSources(db, bundledRoot).find((s) => s.id === id) ?? null;
}

/** Persist enable/disable. Disk-only sources materialize a DB row on first PATCH. */
export function setSourceEnabled(db: AppDb, bundledRoot: string, id: string, enabled: boolean): SourceView | null {
  const existing = db.select().from(sourcesTable).where(eq(sourcesTable.id, id)).limit(1).all()[0];
  if (existing) {
    db.update(sourcesTable)
      .set({ enabled, updatedAt: new Date().toISOString() })
      .where(eq(sourcesTable.id, id))
      .run();
    return getSource(db, bundledRoot, id);
  }
  const disk = listSourceManifest(bundledRoot).find((m) => m.id === id);
  if (!disk) return null;
  db.insert(sourcesTable)
    .values({
      id: disk.id,
      name: disk.name,
      origin: 'bundled',
      enabled,
      codePath: disk.hasModel ? path.join(disk.directory, 'model.ts') : null,
      sites: JSON.stringify(disk.sites),
      icon: disk.hasIcon ? path.join(disk.directory, 'icon.png') : null,
    })
    .run();
  return getSource(db, bundledRoot, id);
}
