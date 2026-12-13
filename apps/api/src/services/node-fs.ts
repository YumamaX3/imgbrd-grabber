/**
 * Node-backed FileSystemPort for the download engine.
 *
 * Streams to `<target>.part` and fsyncs through FileHandle.sync(); the
 * engine's transfer() owns the HTTP/resume/hash/rename logic, this adapter
 * only owns the disk. Paths are made absolute and confined by the caller
 * (profile directory + rendered filename), never by user input beyond the
 * sanitized template output.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import type { FileHandle, FileReader, FileSystemPort } from '@grabber/download-engine';

export class NodeFileSystem implements FileSystemPort {
  async openWrite(p: string, options?: { append?: boolean }): Promise<FileHandle> {
    const abs = path.resolve(p);
    await fs.mkdir(path.dirname(abs), { recursive: true });
    const flags = options?.append ? 'a' : 'w';
    const handle = await fs.open(abs, flags);
    return {
      write: async (chunk) => {
        await handle.write(chunk);
      },
      sync: async () => {
        await handle.sync();
      },
      close: async () => {
        await handle.close();
      },
    };
  }

  async openRead(p: string): Promise<FileReader> {
    const abs = path.resolve(p);
    const stream = (await fs.open(abs, 'r')).createReadStream();
    return {
      chunks: async function* () {
        for await (const chunk of stream) {
          yield chunk as Buffer;
        }
      },
      close: async () => {
        stream.destroy();
      },
    };
  }

  async stat(p: string): Promise<{ size: number; isFile: boolean } | null> {
    try {
      const st = await fs.stat(path.resolve(p));
      return { size: st.size, isFile: st.isFile() };
    } catch {
      return null;
    }
  }

  async rename(from: string, to: string): Promise<void> {
    const absTo = path.resolve(to);
    await fs.mkdir(path.dirname(absTo), { recursive: true });
    await fs.rename(path.resolve(from), absTo);
  }

  async delete(p: string): Promise<void> {
    await fs.rm(path.resolve(p), { force: true });
  }

  async freeSpace(dir: string): Promise<number> {
    const st = await fs.statfs(path.resolve(dir));
    return st.bavail * st.bsize;
  }
}
