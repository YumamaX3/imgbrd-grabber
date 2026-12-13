import fs from 'node:fs';
import path from 'node:path';
import type { FsPort } from './ports.js';
import type { DuplicateAction, DuplicateDecision, DuplicatePolicy, DuplicateResult, ExistingTarget } from './types.js';

export interface ApplyDuplicateOptions {
  incomingPath: string;
  targetPath: string;
  existing: ExistingTarget;
  policy: DuplicatePolicy;
  confirm?: boolean;
  fsPort?: FsPort;
}

const nodeFs: FsPort = {
  async copyFile(src, dest) { await fs.promises.copyFile(src, dest); },
  async rename(src, dest) { await fs.promises.rename(src, dest); },
  async remove(p) { await fs.promises.rm(p, { force: true }); },
  async mkdir(dir, opts) { await fs.promises.mkdir(dir, opts); },
  async symlink(target, p) { await fs.promises.symlink(target, p); },
  async link(existing, p) { await fs.promises.link(existing, p); },
  async exists(p) { try { await fs.promises.access(p); return true; } catch { return false; } },
  async stat(p) {
    try {
      const s = await fs.promises.stat(p);
      return { size: s.size, mtimeMs: s.mtimeMs, isDirectory: s.isDirectory() };
    } catch { return null; }
  },
  createReadStream(p) { return fs.createReadStream(p) as unknown as FsPort['createReadStream'] extends infer _T ? never : never; },
};

export function decideDuplicate(decision: DuplicateDecision): DuplicateAction {
  const { policy, existing } = decision;
  if (existing === 'none') return 'kept-inflowing';
  if (existing === 'identical') {
    if (policy === 'skip' || policy === 'copy' || policy === 'symlink' || policy === 'hardlink') return 'skipped-equal';
    if (policy === 'move') return 'moved';
    if (policy === 'redownload') return 'skipped-equal';
    return 'skipped-equal';
  }
  if (existing === 'different') {
    if (policy === 'skip') return 'skipped-existing';
    if (policy === 'redownload') return 'removed';
    if (policy === 'move') return 'moved';
    if (policy === 'copy') return 'copied';
    if (policy === 'symlink') return 'symlinked';
    if (policy === 'hardlink') return 'hardlinked';
  }
  return 'skipped-existing';
}

export async function applyDuplicatePolicy(opts: ApplyDuplicateOptions): Promise<DuplicateResult> {
  const fsp = opts.fsPort ?? nodeFs;
  const { incomingPath, targetPath, existing, policy } = opts;
  const action = decideDuplicate({ policy, existing });
  const base: DuplicateResult = { action, target: targetPath, source: incomingPath, policy };

  if (existing === 'none') {
    return { ...base, action: 'kept-inflowing' };
  }

  if (action === 'skipped-equal' || action === 'skipped-existing') {
    return base;
  }

  if (action === 'removed') {
    if (policy !== 'move') {
      return { ...base, action: 'kept-inflowing', detail: 'removal requires explicit move policy' };
    }
    if (opts.confirm !== true) {
      return { ...base, action: 'kept-inflowing', detail: 'delete requires confirm=true' };
    }
    await fsp.remove(incomingPath);
    return { ...base, detail: 'incoming removed' };
  }

  if (action === 'moved') {
    if (opts.confirm !== true) {
      return { ...base, action: 'kept-inflowing', detail: 'move requires confirm=true' };
    }
    await fsp.mkdir(path.dirname(targetPath), { recursive: true });
    await fsp.rename(incomingPath, targetPath);
    return { ...base, detail: 'incoming moved to target' };
  }

  if (action === 'copied') {
    await fsp.mkdir(path.dirname(targetPath), { recursive: true });
    await fsp.copyFile(incomingPath, targetPath);
    return base;
  }

  if (action === 'symlinked') {
    await fsp.mkdir(path.dirname(targetPath), { recursive: true });
    try {
      await fsp.symlink(incomingPath, targetPath);
      return base;
    } catch (err) {
      await fsp.copyFile(incomingPath, targetPath);
      return { ...base, action: 'copied-fallback', detail: `symlink failed: ${err instanceof Error ? err.message : String(err)}` };
    }
  }

  if (action === 'hardlinked') {
    await fsp.mkdir(path.dirname(targetPath), { recursive: true });
    try {
      await fsp.link(incomingPath, targetPath);
      return base;
    } catch (err) {
      await fsp.copyFile(incomingPath, targetPath);
      return { ...base, action: 'copied-fallback', detail: `hardlink failed: ${err instanceof Error ? err.message : String(err)}` };
    }
  }

  return { ...base, action: 'skipped-existing' };
}
