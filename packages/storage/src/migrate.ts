/**
 * Applies pending SQL migrations from database/migrations in filename order,
 * recording each in `_migrations`. Idempotent, transactional per file.
 */
import fs from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';

export function migrate(sqlite: Database.Database, migrationsDir: string): { applied: string[] } {
  sqlite.exec('CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
  const applied = new Set(
    sqlite.prepare('SELECT name FROM _migrations').all().map((r) => (r as { name: string }).name),
  );
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  const done: string[] = [];
  const record = sqlite.prepare('INSERT INTO _migrations (name, applied_at) VALUES (?, ?)');
  for (const f of files) {
    if (applied.has(f)) continue;
    const sql = fs.readFileSync(path.join(migrationsDir, f), 'utf8');
    const statements = sql
      .split('--> statement-breakpoint')
      .map((s) => s.trim())
      .filter(Boolean);
    const run = sqlite.transaction(() => {
      for (const stmt of statements) sqlite.exec(stmt);
      record.run(f, new Date().toISOString());
    });
    run();
    done.push(f);
  }
  return { applied: done };
}
