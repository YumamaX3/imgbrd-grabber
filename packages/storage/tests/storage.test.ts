import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { loadConfig, databaseLocation, migrate, openDatabase, sources } from '../src/index.js';

const MIGRATIONS = path.resolve(__dirname, '../../../database/migrations');

describe('storage', () => {
  it('loads config with safe defaults and env overrides', () => {
    const cfg = loadConfig({ GRABBER_DATA_DIR: os.tmpdir(), DOWNLOADS_DIR: os.tmpdir(), PORT: '9999' });
    expect(cfg.port).toBe(9999);
    expect(cfg.workerConcurrency).toBeGreaterThan(0);
    expect(() => loadConfig({ WORKER_CONCURRENCY: '999' })).toThrow(/capped/);
  });

  it('opens, migrates and queries the database', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'grabber-db-'));
    const cfg = loadConfig({ GRABBER_DATA_DIR: dir, DOWNLOADS_DIR: path.join(dir, 'dl') });
    const handle = openDatabase({ location: databaseLocation(cfg), driver: 'sqlite' });
    const { applied } = migrate(handle.sqlite!, MIGRATIONS);
    expect(applied.length).toBeGreaterThan(0);
    // second run applies nothing
    expect(migrate(handle.sqlite!, MIGRATIONS).applied).toEqual([]);
    handle.db.insert(sources).values({ id: 'danbooru', name: 'Danbooru' }).run();
    const rows = handle.db.select().from(sources).where(eq(sources.id, 'danbooru')).all();
    expect(rows[0]?.name).toBe('Danbooru');
    handle.close();
  });

  it('enforces foreign keys', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'grabber-db-'));
    const handle = openDatabase({ location: path.join(dir, 'x.sqlite'), driver: 'sqlite' });
    migrate(handle.sqlite!, MIGRATIONS);
    expect(() =>
      handle.sqlite!.prepare("INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at) VALUES ('s', 999, 'h', 'x', 'x')").run(),
    ).toThrow(/FOREIGN KEY/);
    handle.close();
  });
});
