import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import type { HashResult, HasherPort } from './ports.js';

export const IMAGE_EXTENSIONS: Record<string, true> = {
  '.avif': true,
  '.bmp': true,
  '.gif': true,
  '.jpeg': true,
  '.jpg': true,
  '.png': true,
  '.tif': true,
  '.tiff': true,
  '.webp': true,
};

export class NodeHasher implements HasherPort {
  async hashFile(filePath: string): Promise<HashResult> {
    const stream = fs.createReadStream(filePath);
    const md5 = crypto.createHash('md5');
    const sha256 = crypto.createHash('sha256');
    const chunks: Buffer[] = [];
    let bytesRead = 0;
    await new Promise<void>((resolve, reject) => {
      stream.on('data', (chunk: Buffer | string) => {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        bytesRead += buf.length;
        md5.update(buf);
        sha256.update(buf);
        chunks.push(buf);
      });
      stream.on('error', reject);
      stream.on('end', resolve);
    });
    const result: HashResult = {
      md5: md5.digest('hex'),
      sha256: sha256.digest('hex'),
      bytesRead,
    };
    if (IMAGE_EXTENSIONS[path.extname(filePath).toLowerCase()] === true) {
      const bytes = Buffer.concat(chunks);
      const meta = await sharp(bytes).metadata();
      if (meta.width !== undefined) result.width = meta.width;
      if (meta.height !== undefined) result.height = meta.height;
      const ph = await dhashFromBytes(bytes);
      if (ph !== null) result.phash = ph;
    }
    return result;
  }

  async dhash(filePath: string, _signal?: AbortSignal | undefined): Promise<string | null> {
    if (IMAGE_EXTENSIONS[path.extname(filePath).toLowerCase()] !== true) return null;
    let bytes: Buffer;
    try {
      bytes = await fs.promises.readFile(filePath);
    } catch {
      return null;
    }
    try {
      return await dhashFromBytes(bytes);
    } catch {
      return null;
    }
  }
}

export async function dhashFromBytes(bytes: Buffer): Promise<string | null> {
  const { data } = await sharp(bytes).resize(9, 8, { fit: 'fill' }).greyscale().raw().toBuffer({ resolveWithObject: true });
  return dhashFromPixels(data);
}

export function dhashFromPixels(pixels: Uint8Array): string {
  const bits: number[] = [];
  for (let y = 0; y < 8; y += 1) {
    const row = y * 9;
    for (let x = 0; x < 8; x += 1) {
      bits.push(pixels[row + x]! > pixels[row + x + 1]! ? 1 : 0);
    }
  }
  let hex = '';
  for (let i = 0; i < bits.length; i += 4) {
    const n = ((bits[i] ?? 0) << 3) | ((bits[i + 1] ?? 0) << 2) | ((bits[i + 2] ?? 0) << 1) | (bits[i + 3] ?? 0);
    hex += n.toString(16);
  }
  return hex;
}

export function hammingDistance(a: string, b: string): number {
  let distance = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i += 1) {
    let x = parseInt(a[i]!, 16) ^ parseInt(b[i]!, 16);
    while (x !== 0) {
      distance += x & 1;
      x >>= 1;
    }
  }
  return distance + Math.abs(a.length - b.length) * 4;
}
