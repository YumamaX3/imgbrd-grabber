/**
 * Drizzle-backed LibraryStore for the library service.
 *
 * Rows live in `library_files`, keyed by a normalized `path_key` (absolute,
 * separator-canonical path) with soft-delete via `deleted_at`: a missing file
 * is marked deleted, never erased, so a later rescan can resurrect it and the
 * audit trail survives. Timestamps are TEXT ISO-8601, matching the schema.
 */
import { and, asc, desc, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import type { AppDb } from '@grabber/storage';
import { libraryFiles } from '@grabber/storage';
import type { LibraryStore } from '@grabber/library';
import type { DuplicateGroup, LibraryFile } from '@grabber/library';

type Row = typeof libraryFiles.$inferSelect;

/** Canonical identity for a library path: absolute, OS separators folded. */
export function libraryPathKey(p: string): string {
  return p.replace(/\\/g, '/');
}

function toFile(row: Row): LibraryFile {
  return {
    path: row.path,
    size: row.size,
    mtime: row.mtimeMs,
    ext: row.ext ?? '',
    md5: row.md5 ?? undefined,
    sha256: row.sha256 ?? undefined,
    width: row.width ?? undefined,
    height: row.height ?? undefined,
    sourceId: row.sourceId ?? undefined,
    imageKey: row.imageKey ?? undefined,
    phash: row.phash ?? undefined,
    deletedAt: row.deletedAt ? Date.parse(row.deletedAt) : null,
  };
}

export class DrizzleLibraryStore implements LibraryStore {
  constructor(private readonly db: AppDb) {}

  upsertFile(file: LibraryFile): void {
    this.bulkUpsert([file]);
  }

  bulkUpsert(files: LibraryFile[]): void {
    if (files.length === 0) return;
    const nowIso = new Date().toISOString();
    this.db.transaction((tx) => {
      for (const file of files) {
        const key = libraryPathKey(file.path);
        const existing = tx.select().from(libraryFiles).where(eq(libraryFiles.pathKey, key)).limit(1).all()[0];
        const values = {
          path: file.path,
          pathKey: key,
          size: file.size,
          mtimeMs: file.mtime,
          ext: file.ext || null,
          md5: file.md5 ?? null,
          sha256: file.sha256 ?? null,
          phash: file.phash ?? null,
          width: file.width ?? null,
          height: file.height ?? null,
          sourceId: file.sourceId ?? null,
          imageKey: file.imageKey ?? null,
          deletedAt: null,
          indexedAt: nowIso,
        };
        if (existing) {
          tx.update(libraryFiles).set(values).where(eq(libraryFiles.id, existing.id)).run();
        } else {
          tx.insert(libraryFiles).values(values).run();
        }
      }
    });
  }

  findByMd5(md5: string): LibraryFile[] {
    return this.db.select().from(libraryFiles).where(eq(libraryFiles.md5, md5)).all().map(toFile);
  }

  findBySha256(sha256: string): LibraryFile[] {
    return this.db.select().from(libraryFiles).where(eq(libraryFiles.sha256, sha256)).all().map(toFile);
  }

  findByPath(p: string): LibraryFile | null {
    const row = this.db.select().from(libraryFiles).where(eq(libraryFiles.pathKey, libraryPathKey(p))).limit(1).all()[0];
    return row ? toFile(row) : null;
  }

  listMissing(): LibraryFile[] {
    return this.db.select().from(libraryFiles).where(isNotNull(libraryFiles.deletedAt)).all().map(toFile);
  }

  markDeleted(paths: string[], deletedAt?: number): number {
    if (paths.length === 0) return 0;
    const keys = paths.map(libraryPathKey);
    const atIso = new Date(deletedAt ?? Date.now()).toISOString();
    const rows = this.db
      .update(libraryFiles)
      .set({ deletedAt: atIso })
      .where(and(isNull(libraryFiles.deletedAt), inArray(libraryFiles.pathKey, keys)))
      .returning({ id: libraryFiles.id })
      .all();
    return rows.length;
  }

  listDuplicates(): DuplicateGroup[] {
    const rows = this.db
      .select()
      .from(libraryFiles)
      .where(isNull(libraryFiles.deletedAt))
      .orderBy(asc(libraryFiles.md5), asc(libraryFiles.path))
      .all();
    const byMd5 = new Map<string, Row[]>();
    for (const row of rows) {
      if (!row.md5) continue;
      const bucket = byMd5.get(row.md5) ?? [];
      bucket.push(row);
      byMd5.set(row.md5, bucket);
    }
    const groups: DuplicateGroup[] = [];
    for (const [md5, bucket] of byMd5) {
      if (bucket.length < 2) continue;
      const files = bucket.map(toFile);
      const size = bucket[0]!.size;
      groups.push({
        md5,
        files,
        size,
        count: files.length,
        wastedBytes: size * (files.length - 1),
      });
    }
    groups.sort((a, b) => b.wastedBytes - a.wastedBytes);
    return groups;
  }

  listAll(): LibraryFile[] {
    return this.db.select().from(libraryFiles).orderBy(asc(libraryFiles.path)).all().map(toFile);
  }

  /** Paged, filterable listing for the gallery route (live rows only). */
  listGallery(opts: {
    limit: number;
    offset: number;
    sourceId?: string;
    ext?: string;
    minWidth?: number;
    minHeight?: number;
    order: 'path' | 'mtime' | 'size';
  }): { files: LibraryFile[]; total: number } {
    const conds = [isNull(libraryFiles.deletedAt)];
    if (opts.sourceId) conds.push(eq(libraryFiles.sourceId, opts.sourceId));
    if (opts.ext) conds.push(eq(libraryFiles.ext, opts.ext.toLowerCase().startsWith('.') ? opts.ext.toLowerCase() : `.${opts.ext.toLowerCase()}`));
    const query = this.db.select().from(libraryFiles).where(and(...conds));
    const all = query.all().map(toFile);
    let filtered = all;
    if (opts.minWidth !== undefined) filtered = filtered.filter((f) => (f.width ?? 0) >= opts.minWidth!);
    if (opts.minHeight !== undefined) filtered = filtered.filter((f) => (f.height ?? 0) >= opts.minHeight!);
    const orderFn =
      opts.order === 'mtime'
        ? (a: LibraryFile, b: LibraryFile) => b.mtime - a.mtime
        : opts.order === 'size'
          ? (a: LibraryFile, b: LibraryFile) => b.size - a.size
          : (a: LibraryFile, b: LibraryFile) => a.path.localeCompare(b.path);
    filtered.sort(orderFn);
    return { files: filtered.slice(opts.offset, opts.offset + opts.limit), total: filtered.length };
  }

  stats(): { total: number; live: number; deleted: number; bytes: number; duplicates: number } {
    const all = this.db.select().from(libraryFiles).all();
    const live = all.filter((r) => r.deletedAt === null);
    const bytes = live.reduce((sum, r) => sum + r.size, 0);
    const dupGroups = this.listDuplicates().length;
    return { total: all.length, live: live.length, deleted: all.length - live.length, bytes, duplicates: dupGroups };
  }

  /** Newest-first ordering helper kept for route symmetry. */
  recentDesc() {
    return desc(libraryFiles.mtimeMs);
  }
}
