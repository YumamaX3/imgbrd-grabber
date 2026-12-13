import { describe, expect, it, beforeEach } from 'vitest';
import { detectTool, detectTools, clearToolCache } from '../src/probe.js';

describe('tool probe', () => {
  beforeEach(() => {
    clearToolCache();
  });

  it('reports every tool unavailable when PATH is empty', async () => {
    const saved = process.env.PATH;
    process.env.PATH = '';
    try {
      const status = await detectTool('ffmpeg', { timeoutMs: 2000 });
      expect(status).toEqual({ tool: 'ffmpeg', available: false, command: null, version: null });
      expect(status.available).toBe(false);
    } finally {
      process.env.PATH = saved;
    }
  });

  it('detectTools never rejects and marks all tools unavailable with empty PATH', async () => {
    const saved = process.env.PATH;
    process.env.PATH = '';
    try {
      const all = await detectTools({ timeoutMs: 2000 });
      expect(all.exiftool.available).toBe(false);
      expect(all.ffmpeg.available).toBe(false);
      expect(all.imagemagick.available).toBe(false);
      expect(all.imagemagick.command).toBeNull();
    } finally {
      process.env.PATH = saved;
    }
  });
});
