import fs from 'node:fs';
import path from 'node:path';
import { IMAGE_EXTENSIONS } from './hash.js';
import type { FsPort, HasherPort, LibraryStore } from './ports.js';
import type { BrokenFile, LibraryFile, ScanBatch, ScanOptions, ScanSummary } from './types.js';

export const DEFAULT_PRUNE_DIRS: Record<string, true> = {
  '.git': true,
  '.grabber-cache': true,
  '.idea': true,
  '.svn': true,
  '.thumbs': true,
  '.trash': true,
  '.vscode': true,
  '$recycle.bin': true,
  '@eadir': true,
  'recycler': true,
  'system volume information': true,
  'thumbs.db': true,
  '#recycle': true,
};

export function isPrunedDirName(name: string): boolean {
  const lower = name.toLowerCase();
  if (lower.startsWith('.') && name !== '.' && name !== '..') return true;
  if (DEFAULT_PRUNE_DIRS[lower] === true) return true;
  if (lower === 'thumbs.db') return true;
  return false;
}

export function normalizeExtension(ext: string): string {
  const e = ext.toLowerCase();
  return e.startsWith('.') ? e : `.${e}`;
}

export function extensionAllowed(filePath: string, extensions: string[] | undefined): boolean {
  if (!extensions || extensions.length === 0) return true;
  const ext = path.extname(filePath).toLowerCase();
  return extensions.some((candidate) => normalizeExtension(candidate) === ext);
}

function toBatch(files: LibraryFile[], broken: BrokenFile[], batchSize: number): ScanBatch[] {
  const batches: ScanBatch[] = [];
  if (files.length === 0 && broken.length === 0) return batches;
  const size = Math.max(1, batchSize);
  for (let i = 0; i < files.length; i += size) {
    batches.push({ files: files.slice(i, i + size), broken: [] });
  }
  if (broken.length > 0) batches.push({ files: [], broken });
  return batches;
}

export class LibraryScanner {
  constructor(
    private readonly store: LibraryStore,
    private readonly hasher: HasherPort,
    private readonly fsPort?: FsPort,
  ) {}

  async *scan(options: ScanOptions): AsyncGenerator<ScanBatch, ScanSummary, void> {
    const batchSize = options.batchSize ?? 100;
    const prune = new Set([...Object.keys(DEFAULT_PRUNE_DIRS), ...(options.pruneDirs ?? [])].map((s) => s.toLowerCase()));
    const seenPaths = new Set<string>();
    const files: LibraryFile[] = [];
    const broken: BrokenFile[] = [];
    let scanned = 0;
    let indexed = 0;
    let unchanged = 0;
    let batches = 0;

    const walk = async (dir: string, signal: AbortSignal): Promise<void> => {
      if (signal.aborted) return;
      let entries: fs.Dirent[];
      try {
        entries = await fs.promises.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) {
        if (signal.aborted) return;
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (options.includeHidden !== true && entry.name.startsWith('.')) continue;
          if (prune.has(entry.name.toLowerCase())) continue;
          if (isPrunedDirName(entry.name) && options.includeHidden !== true) continue;
          await walk(fullPath, signal);
          continue;
        }
        if (entry.isSymbolicLink()) {
          if (options.followSymlinks === true) {
            let st: fs.Stats;
            try {
              st = await fs.promises.stat(fullPath);
            } catch {
              continue;
            }
            if (st.isDirectory()) {
              await walk(fullPath, signal);
              continue;
            }
            if (!st.isFile()) continue;
            await this.processFile(fullPath, st, options, seenPaths, files, broken);
            continue;
          }
          continue;
        }
        if (!entry.isFile()) continue;
        if (!extensionAllowed(fullPath, options.extensions)) continue;
        let st: fs.Stats;
        try {
          st = await fs.promises.stat(fullPath);
        } catch {
          continue;
        }
        await this.processFile(fullPath, st, options, seenPaths, files, broken);
      }
    };

    const signal = new AbortController().signal;
    for (const root of options.roots) {
      await walk(path.resolve(root), signal);
    }

    const known = this.store.listAll ? await this.store.listAll() : [];
    const knownByKey = new Map<string, LibraryFile>();
    for (const file of known) knownByKey.set(file.path, file);
    const missing: string[] = [];
    for (const file of known) {
      if (!seenPaths.has(file.path) && (file.deletedAt === undefined || file.deletedAt === null)) missing.push(file.path);
    }
    if (options.markMissingDeleted !== false && missing.length > 0) {
      await this.store.markDeleted(missing);
    }

    for (const batch of toBatch(files, broken, batchSize)) {
      batches += 1;
      if (batch.files.length > 0) {
        indexed += batch.files.length;
        await this.store.bulkUpsert(batch.files);
      }
      scanned += batch.files.length + batch.broken.length;
      yield batch;
    }

    return {
      scanned: files.length + broken.length,
      indexed: files.filter((f) => {
        const prev = knownByKey.get(f.path);
        return prev === undefined || prev.size !== f.size || prev.mtime !== f.mtime;
      }).length,
      unchanged: files.filter((f) => {
        const prev = knownByKey.get(f.path);
        return prev !== undefined && prev.size === f.size && prev.mtime === f.mtime;
      }).length,
      broken,
      markedDeleted: options.markMissingDeleted === false ? 0 : missing.length,
      batches,
    };
  }

  private async processFile(
    filePath: string,
    stat: fs.Stats,
    options: ScanOptions,
    seenPaths: Set<string>,
    files: LibraryFile[],
    broken: BrokenFile[],
  ): Promise<void> {
    seenPaths.add(filePath);
    const maxBytes = options.maxFileBytes;
    if (maxBytes !== undefined && maxBytes !== null && stat.size > maxBytes) return;
    const ext = path.extname(filePath).toLowerCase();
    const existing = this.store.findByPath ? await this.store.findByPath(filePath) : null;
    if (existing && existing.size === stat.size && existing.mtime === stat.mtimeMs) {
      const row: LibraryFile = { ...existing };
      if (options.sourceId !== undefined && row.sourceId === undefined) row.sourceId = options.sourceId;
      files.push(row);
      return;
    }
    const hashes = options.hashAlgorithms;
    const wantMd5 = hashes ? hashes.has('md5') : true;
    const wantSha256 = hashes ? hashes.has('sha256') : true;
    const wantPhash = hashes ? hashes.has('phash') : true;
    let result: Awaited<ReturnType<HasherPort['hashFile']>>;
    try {
      result = await this.hasher.hashFile(filePath);
    } catch (err) {
      if (options.detectBroken !== false && IMAGE_EXTENSIONS[ext] === true) {
        broken.push({ path: filePath, ext, error: err instanceof Error ? err.message : String(err) });
      }
      return;
    }
    let phash: string | undefined;
    if (wantPhash) {
      phash = result.phash ?? (await this.hasher.dhash(filePath).catch(() => null)) ?? undefined;
    }
    const row: LibraryFile = {
      path: filePath,
      size: stat.size,
      mtime: stat.mtimeMs,
      ext,
    };
    if (wantMd5 && result.md5 !== undefined) row.md5 = result.md5;
    if (wantSha256 && result.sha256 !== undefined) row.sha256 = result.sha256;
    if (wantPhash && phash !== undefined) row.phash = phash;
    if (result.width !== undefined) row.width = result.width;
    if (result.height !== undefined) row.height = result.height;
    if (options.sourceId !== undefined) row.sourceId = options.sourceId;
    if (existing?.tags !== undefined) row.tags = existing.tags;
    files.push(row);
  }
}
