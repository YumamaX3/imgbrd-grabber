import type { DuplicateGroup, LibraryFile } from './types.js';

export interface LibraryStore {
  upsertFile(file: LibraryFile): Promise<void> | void;
  bulkUpsert(files: LibraryFile[]): Promise<void> | void;
  findByMd5(md5: string): Promise<LibraryFile[]> | LibraryFile[];
  findBySha256(sha256: string): Promise<LibraryFile[]> | LibraryFile[];
  findByPath(path: string): Promise<LibraryFile | null> | (LibraryFile | null);
  listMissing(): Promise<LibraryFile[]> | LibraryFile[];
  markDeleted(paths: string[], deletedAt?: number): Promise<number> | number;
  listDuplicates(): Promise<DuplicateGroup[]> | DuplicateGroup[];
  listAll?(): Promise<LibraryFile[]> | LibraryFile[];
}

interface Renameable {
  copyFile(src: string, dest: string): Promise<void> | void;
  rename(src: string, dest: string): Promise<void> | void;
  remove(path: string): Promise<void> | void;
  mkdir(dir: string, opts?: { recursive?: boolean }): Promise<void> | void;
  symlink(target: string, path: string): Promise<void> | void;
  link(existing: string, path: string): Promise<void> | void;
  exists(path: string): Promise<boolean> | boolean;
  stat(path: string): Promise<{ size: number; mtimeMs: number; isDirectory: boolean } | null>;
  createReadStream(path: string): AsyncIterable<Uint8Array> & { on(event: 'error', listener: (err: Error) => void): unknown };
  readFileBytes?(path: string, maxBytes?: number): Promise<Uint8Array>;
}

export type FsPort = Renameable;

export interface HashResult {
  md5?: string | undefined;
  sha256?: string | undefined;
  phash?: string | undefined;
  width?: number | undefined;
  height?: number | undefined;
  bytesRead: number;
}

export interface HasherPort {
  hashFile(path: string): Promise<HashResult>;
  dhash(path: string, signal?: AbortSignal | undefined): Promise<string | null>;
}
