/** FileSystemPort over the real disk (node:fs) plus an event sink, for engine tests. */
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { EventSink, FileHandle, FileReader, FileSystemPort } from '../../src/ports.js';

export class DiskFileSystem implements FileSystemPort {
  readonly synced: string[] = [];

  async openWrite(file: string, options: { append?: boolean } = {}): Promise<FileHandle> {
    await fs.mkdir(path.dirname(file), { recursive: true });
    const handle = await fs.open(file, options.append === true ? 'a' : 'w');
    return {
      write: async (chunk) => {
        await handle.write(chunk);
      },
      sync: async () => {
        await handle.sync();
        this.synced.push(file);
      },
      close: async () => {
        await handle.close();
      },
    };
  }

  async openRead(file: string): Promise<FileReader> {
    const stream = createReadStream(file);
    return {
      chunks: () => stream,
      close: async () => {
        stream.destroy();
      },
    };
  }

  async stat(file: string): Promise<{ size: number; isFile: boolean } | null> {
    try {
      const s = await fs.stat(file);
      return { size: s.size, isFile: s.isFile() };
    } catch {
      return null;
    }
  }

  async rename(from: string, to: string): Promise<void> {
    await fs.rename(from, to);
  }

  async delete(file: string): Promise<void> {
    await fs.rm(file, { force: true });
  }

  async freeSpace(dir: string): Promise<number> {
    const s = await fs.statfs(dir);
    return s.bavail * s.bsize;
  }
}

export class RecordingSink implements EventSink {
  readonly events: { name: string; data: unknown }[] = [];
  private readonly countWaiters: { name: string; count: number; resolve: () => void }[] = [];

  emit(name: string, data: unknown): void {
    this.events.push({ name, data });
    for (const waiter of [...this.countWaiters]) {
      if (waiter.name !== name) continue;
      if (this.named(name).length < waiter.count) continue;
      this.countWaiters.splice(this.countWaiters.indexOf(waiter), 1);
      waiter.resolve();
    }
  }

  named(name: string): unknown[] {
    return this.events.filter((e) => e.name === name).map((e) => e.data);
  }

  /** Resolves once `count` events with this name have been emitted (never a guessed duration). */
  waitForCount(name: string, count = 1): Promise<void> {
    if (this.named(name).length >= count) return Promise.resolve();
    const { promise, resolve } = Promise.withResolvers<void>();
    this.countWaiters.push({ name, count, resolve });
    return promise;
  }
}
