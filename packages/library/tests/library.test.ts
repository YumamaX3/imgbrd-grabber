import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';
import { NodeHasher, LibraryScanner, groupDuplicates, totalWastedBytes, applyDuplicatePolicy, decideDuplicate, ThumbnailCache, thumbnailCachePath } from '../src/index.js';
import type { LibraryFile, DuplicateGroup, HasherPort, LibraryStore, FsPort } from '../src/index.js';

const tempDirs: string[] = [];

function makeTemp(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `grabber-${prefix}-`));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
});

class MemoryStore implements LibraryStore {
  files = new Map<string, LibraryFile>();
  deleted = new Map<string, number>();

  async upsertFile(file: LibraryFile): Promise<void> {
    this.files.set(file.path, structuredClone(file));
    this.deleted.delete(file.path);
  }
  async bulkUpsert(files: LibraryFile[]): Promise<void> {
    for (const f of files) await this.upsertFile(f);
  }
  async findByMd5(md5: string): Promise<LibraryFile[]> {
    return [...this.files.values()].filter((f) => f.md5 === md5 && !this.deleted.has(f.path));
  }
  async findBySha256(sha256: string): Promise<LibraryFile[]> {
    return [...this.files.values()].filter((f) => f.sha256 === sha256 && !this.deleted.has(f.path));
  }
  async findByPath(p: string): Promise<LibraryFile | null> {
    const f = this.files.get(p);
    return f ? structuredClone(f) : null;
  }
  async listMissing(): Promise<LibraryFile[]> {
    return [...this.files.values()].filter((f) => !this.deleted.has(f.path) && !fs.existsSync(f.path));
  }
  async markDeleted(paths: string[], deletedAt = Date.now()): Promise<number> {
    let n = 0;
    for (const p of paths) {
      if (!this.deleted.has(p)) { this.deleted.set(p, deletedAt); n += 1; }
    }
    return n;
  }
  async listDuplicates(): Promise<DuplicateGroup[]> {
    return groupDuplicates([...this.files.values()].filter((f) => !this.deleted.has(f.path)));
  }
  async listAll(): Promise<LibraryFile[]> {
    return [...this.files.values()].map((f) => structuredClone(f));
  }
}

async function writeSolidImage(filePath: string, color: string, w = 40, h = 30): Promise<void> {
  await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
  await sharp({ create: { width: w, height: h, channels: 3, background: color } }).png().toFile(filePath);
}

function alwaysFailFs(): FsPort {
  const fail = async (): Promise<never> => { throw new Error('symlink/hardlink refused'); };
  return {
    copyFile: async (src, dest) => { await fs.promises.copyFile(src, dest); },
    rename: async (src, dest) => { await fs.promises.rename(src, dest); },
    remove: async (p) => { await fs.promises.rm(p, { force: true }); },
    mkdir: async (dir, opts) => { await fs.promises.mkdir(dir, opts); },
    symlink: fail,
    link: fail,
    exists: async (p) => fs.existsSync(p),
    stat: async (p) => {
      try { const s = await fs.promises.stat(p); return { size: s.size, mtimeMs: s.mtimeMs, isDirectory: s.isDirectory() }; }
      catch { return null; }
    },
    createReadStream: (p) => fs.createReadStream(p) as unknown as FsPort['createReadStream'] extends never ? never : never,
  };
}

describe('LibraryScanner scan', () => {
  it('indexes files, detects duplicates and reports totals', async () => {
    const root = makeTemp('lib');
    await writeSolidImage(path.join(root, 'a.png'), '#336699');
    await fs.promises.mkdir(path.join(root, 'sub'), { recursive: true });
    await fs.promises.copyFile(path.join(root, 'a.png'), path.join(root, 'sub', 'copy.png'));
    await writeSolidImage(path.join(root, 'other.png'), '#aa3322');

    const store = new MemoryStore();
    const scanner = new LibraryScanner(store, new NodeHasher());
    const gen = scanner.scan({ roots: [root], extensions: ['.png'] });
    let step = await gen.next();
    while (!step.done) step = await gen.next();
    const summary = step.value;

    expect(summary.scanned).toBe(3);
    expect(summary.indexed).toBe(3);
    expect(summary.broken).toEqual([]);
    expect([...store.files.keys()].length).toBe(3);
  });

  it('reports broken image files and does not index them', async () => {
    const root = makeTemp('broken');
    await writeSolidImage(path.join(root, 'good.png'), '#112233');
    await fs.promises.mkdir(root, { recursive: true });
    fs.writeFileSync(path.join(root, 'corrupt.jpg'), Buffer.from('not an image at all'));
    const store = new MemoryStore();
    const scanner = new LibraryScanner(store, new NodeHasher());
    let summary: Awaited<ReturnType<typeof scanner.scan>>;
    const gen = scanner.scan({ roots: [root], extensions: ['.jpg', '.png'] });
    let step = await gen.next();
    while (!step.done) step = await gen.next();
    summary = step.value;
    expect(summary.broken.map((b) => path.basename(b.path))).toEqual(['corrupt.jpg']);
    expect(summary.broken[0]?.error).toContain('unsupported');
    expect([...store.files.keys()].some((p) => p.endsWith('corrupt.jpg'))).toBe(false);
    expect([...store.files.keys()].some((p) => p.endsWith('good.png'))).toBe(true);
  });

  it('incremental rescan skips hashing unchanged files', async () => {
    const root = makeTemp('incremental');
    const file = path.join(root, 'pic.png');
    await writeSolidImage(file, '#224466');
    let hashCalls = 0;
    const countingHasher: HasherPort = {
      async hashFile(p) { hashCalls += 1; return new NodeHasher().hashFile(p); },
      async dhash(p) { return new NodeHasher().dhash(p); },
    };
    const store = new MemoryStore();
    const scanner = new LibraryScanner(store, countingHasher);
    const run = async () => {
      const gen = scanner.scan({ roots: [root], extensions: ['.png'] });
      let step = await gen.next();
      while (!step.done) step = await gen.next();
      return step.value;
    };
    const first = await run();
    expect(hashCalls).toBe(1);
    expect(first.indexed).toBe(1);
    const second = await run();
    expect(hashCalls).toBe(1);
    expect(second.unchanged).toBe(1);
    expect(second.indexed).toBe(0);
  });

  it('skips hidden directories and thumb-named clutter by default', async () => {
    const root = makeTemp('hidden');
    await writeSolidImage(path.join(root, 'visible.png'), '#101010');
    await writeSolidImage(path.join(root, '.secret', 'hidden.png'), '#202020');
    await writeSolidImage(path.join(root, 'Thumbs.db', 'x.png'), '#303030');
    const store = new MemoryStore();
    const scanner = new LibraryScanner(store, new NodeHasher());
    const gen = scanner.scan({ roots: [root], extensions: ['.png'] });
    let step = await gen.next();
    while (!step.done) step = await gen.next();
    expect(step.value.scanned).toBe(1);
    expect([...store.files.keys()].map((p) => path.basename(p))).toEqual(['visible.png']);
  });

  it('records files deleted from disk on rescan', async () => {
    const root = makeTemp('deleted');
    const file = path.join(root, 'gone.png');
    await writeSolidImage(file, '#445566');
    const store = new MemoryStore();
    const scanner = new LibraryScanner(store, new NodeHasher());
    const run = async () => {
      const gen = scanner.scan({ roots: [root], extensions: ['.png'] });
      let step = await gen.next();
      while (!step.done) step = await gen.next();
      return step.value;
    };
    await run();
    await fs.promises.rm(file);
    const second = await run();
    expect(second.markedDeleted).toBe(1);
    expect(store.deleted.has(file)).toBe(true);
  });

  it('respects the extension allowlist', async () => {
    const root = makeTemp('allowlist');
    await writeSolidImage(path.join(root, 'pic.png'), '#667788');
    fs.writeFileSync(path.join(root, 'notes.txt'), 'hello');
    const store = new MemoryStore();
    const scanner = new LibraryScanner(store, new NodeHasher());
    const gen = scanner.scan({ roots: [root], extensions: ['.png'] });
    let step = await gen.next();
    while (!step.done) step = await gen.next();
    expect(step.value.scanned).toBe(1);
    expect([...store.files.keys()][0]?.endsWith('pic.png')).toBe(true);
  });

  it('honours hashAlgorithms selection', async () => {
    const root = makeTemp('hashsel');
    const file = path.join(root, 'onlymd5.png');
    await writeSolidImage(file, '#778899');
    const store = new MemoryStore();
    const scanner = new LibraryScanner(store, new NodeHasher());
    const gen = scanner.scan({ roots: [root], extensions: ['.png'], hashAlgorithms: new Set(['md5']) });
    let step = await gen.next();
    while (!step.done) step = await gen.next();
    const row = [...store.files.values()][0]!;
    expect(row.md5).toBeTruthy();
    expect(row.sha256).toBeUndefined();
    expect(row.phash).toBeUndefined();
  });
});

describe('duplicates', () => {
  it('groups by md5 with wasted bytes', () => {
    const files: LibraryFile[] = [
      { path: '/x/a.jpg', size: 100, mtime: 0, ext: '.jpg', md5: 'aaa' },
      { path: '/y/b.jpg', size: 100, mtime: 0, ext: '.jpg', md5: 'aaa' },
      { path: '/z/c.jpg', size: 100, mtime: 0, ext: '.jpg', md5: 'aaa' },
      { path: '/w/d.jpg', size: 50, mtime: 0, ext: '.jpg', md5: 'unique' },
    ];
    const groups = groupDuplicates(files);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.count).toBe(3);
    expect(groups[0]?.wastedBytes).toBe(200);
    expect(totalWastedBytes(groups)).toBe(200);
  });
});

describe('duplicate policies', () => {
  it('decideDuplicate maps policy and existing shape', () => {
    expect(decideDuplicate({ policy: 'skip', existing: 'identical' })).toBe('skipped-equal');
    expect(decideDuplicate({ policy: 'skip', existing: 'different' })).toBe('skipped-existing');
    expect(decideDuplicate({ policy: 'redownload', existing: 'identical' })).toBe('skipped-equal');
    expect(decideDuplicate({ policy: 'redownload', existing: 'different' })).toBe('removed');
    expect(decideDuplicate({ policy: 'copy', existing: 'different' })).toBe('copied');
    expect(decideDuplicate({ policy: 'move', existing: 'different' })).toBe('moved');
    expect(decideDuplicate({ policy: 'symlink', existing: 'different' })).toBe('symlinked');
    expect(decideDuplicate({ policy: 'hardlink', existing: 'different' })).toBe('hardlinked');
    expect(decideDuplicate({ policy: 'skip', existing: 'none' })).toBe('kept-inflowing');
  });

  it('skip keeps both files untouched', async () => {
    const dir = makeTemp('skip');
    const incoming = path.join(dir, 'in.png');
    const target = path.join(dir, 'target.png');
    await writeSolidImage(incoming, '#111111');
    await writeSolidImage(target, '#222222');
    const result = await applyDuplicatePolicy({ incomingPath: incoming, targetPath: target, existing: 'different', policy: 'skip' });
    expect(result.action).toBe('skipped-existing');
    expect(fs.existsSync(incoming)).toBe(true);
    expect(fs.existsSync(target)).toBe(true);
  });

  it('NEVER deletes on redownload without explicit move confirm', async () => {
    const dir = makeTemp('nodelete');
    const incoming = path.join(dir, 'in.png');
    const target = path.join(dir, 'target.png');
    await writeSolidImage(incoming, '#111111');
    await writeSolidImage(target, '#222222');
    const result = await applyDuplicatePolicy({ incomingPath: incoming, targetPath: target, existing: 'different', policy: 'redownload' });
    expect(result.action).toBe('kept-inflowing');
    expect(fs.existsSync(incoming)).toBe(true);
  });

  it('move requires confirm=true and relocates the file', async () => {
    const dir = makeTemp('move');
    const incoming = path.join(dir, 'in.png');
    const target = path.join(dir, 'nested', 'target.png');
    await writeSolidImage(incoming, '#111111');
    const refused = await applyDuplicatePolicy({ incomingPath: incoming, targetPath: target, existing: 'different', policy: 'move' });
    expect(refused.action).toBe('kept-inflowing');
    expect(fs.existsSync(incoming)).toBe(true);
    const moved = await applyDuplicatePolicy({ incomingPath: incoming, targetPath: target, existing: 'different', policy: 'move', confirm: true });
    expect(moved.action).toBe('moved');
    expect(fs.existsSync(target)).toBe(true);
    expect(fs.existsSync(incoming)).toBe(false);
  });

  it('copy duplicates the incoming file to the target', async () => {
    const dir = makeTemp('copy');
    const incoming = path.join(dir, 'in.png');
    const target = path.join(dir, 'target.png');
    await writeSolidImage(incoming, '#333333');
    await writeSolidImage(target, '#444444');
    const result = await applyDuplicatePolicy({ incomingPath: incoming, targetPath: target, existing: 'different', policy: 'copy' });
    expect(result.action).toBe('copied');
    expect(fs.existsSync(target)).toBe(true);
    expect((await fs.promises.readFile(target)).equals(await fs.promises.readFile(incoming))).toBe(true);
  });

  it('symlink and hardlink fall back to copy and report it', async () => {
    const dir = makeTemp('fallback');
    const incoming = path.join(dir, 'in.png');
    const targetSym = path.join(dir, 'sym.png');
    const targetHard = path.join(dir, 'hard.png');
    await writeSolidImage(incoming, '#555555');
    const fsPort = alwaysFailFs();
    const sym = await applyDuplicatePolicy({ incomingPath: incoming, targetPath: targetSym, existing: 'different', policy: 'symlink', fsPort });
    expect(sym.action).toBe('copied-fallback');
    expect(fs.existsSync(targetSym)).toBe(true);
    const hard = await applyDuplicatePolicy({ incomingPath: incoming, targetPath: targetHard, existing: 'different', policy: 'hardlink', fsPort });
    expect(hard.action).toBe('copied-fallback');
    expect(fs.existsSync(targetHard)).toBe(true);
  });
});

describe('thumbnails', () => {
  it('builds a webp thumbnail and serves the cache on the second call', async () => {
    const dir = makeTemp('thumb');
    const cacheDir = path.join(dir, 'cache');
    const source = path.join(dir, 'photo.png');
    await writeSolidImage(source, '#336699', 400, 200);
    const sha = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
    const cache = new ThumbnailCache(cacheDir);
    const first = await cache.get(source, 'medium', sha);
    expect(first.cached).toBe(false);
    expect(fs.existsSync(first.path)).toBe(true);
    expect(first.path).toBe(thumbnailCachePath(cacheDir, sha, 'medium'));
    expect(first.format).toBe('webp');
    const second = await cache.get(source, 'medium', sha);
    expect(second.cached).toBe(true);
    expect(second.path).toBe(first.path);
    expect(await cache.has(sha, 'medium')).toBe(true);
    expect(await cache.has(sha, 'large')).toBe(false);
  });
});
