import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

export interface ThumbnailSize {
  name: string;
  width: number;
  height?: number;
  quality?: number;
}

export const THUMBNAIL_PRESETS: Record<string, ThumbnailSize> = {
  small: { name: 'small', width: 160, quality: 75 },
  medium: { name: 'medium', width: 320, quality: 80 },
  large: { name: 'large', width: 640, quality: 85 },
  thumb: { name: 'thumb', width: 200, quality: 80 },
};

export function thumbnailCachePath(cacheDir: string, sha256: string, size: string): string {
  const prefix = sha256.slice(0, 2);
  const rest = sha256.slice(2, 6);
  const stem = sha256.slice(0, 6);
  return path.join(cacheDir, size, prefix, rest, `${stem}.webp`);
}

export interface ThumbnailResult {
  path: string;
  cached: boolean;
  bytes: number;
  format: string;
  width?: number | undefined;
  height?: number | undefined;
}

export class ThumbnailCache {
  constructor(private readonly cacheDir: string) {}

  async get(sourcePath: string, sizeName: string, sha256: string): Promise<ThumbnailResult> {
    const preset = THUMBNAIL_PRESETS[sizeName] ?? { name: sizeName, width: 320, quality: 80 };
    const target = thumbnailCachePath(this.cacheDir, sha256, preset.name);
    try {
      await fs.promises.access(target);
      const stat = await fs.promises.stat(target);
      const meta = await sharp(target).metadata();
      return { path: target, cached: true, bytes: stat.size, format: meta.format ?? 'webp', width: meta.width, height: meta.height };
    } catch {
      // cache miss: build below
    }
    await fs.promises.mkdir(path.dirname(target), { recursive: true });
    await sharp(sourcePath)
      .rotate()
      .resize(preset.width, preset.height, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: preset.quality ?? 80 })
      .toFile(target);
    const stat = await fs.promises.stat(target);
    const meta = await sharp(target).metadata();
    return { path: target, cached: false, bytes: stat.size, format: meta.format ?? 'webp', width: meta.width, height: meta.height };
  }

  async has(sha256: string, size: string): Promise<boolean> {
    const target = thumbnailCachePath(this.cacheDir, sha256, size);
    try {
      await fs.promises.access(target);
      return true;
    } catch {
      return false;
    }
  }
}
