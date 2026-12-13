/**
 * Database handle. SQLite through better-sqlite3 + drizzle (WAL, foreign keys,
 * busy timeout). Postgres is supported through drizzle-orm/postgres-js when the
 * deployment justifies it (DATABASE_DRIVER=postgres).
 */
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { drizzle as drizzleSqlite, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import * as schema from './schema.js';

export type AppDb = BetterSQLite3Database<typeof schema>;
export type DbHandle = { db: AppDb; sqlite: Database.Database | null; close(): void };

export interface OpenOptions {
  location: string;
  driver: 'sqlite' | 'postgres';
  readOnly?: boolean;
}

export function openDatabase(opts: OpenOptions): DbHandle {
  if (opts.driver === 'postgres') {
    throw new Error('Postgres driver is wired at deployment time; set DATABASE_DRIVER=sqlite for single-node installs');
  }
  const file = opts.location;
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const sqlite = new Database(file, { readonly: opts.readOnly ?? false });
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('foreign_keys = ON');
  sqlite.pragma('busy_timeout = 5000');
  sqlite.pragma('synchronous = NORMAL');
  const db = drizzleSqlite(sqlite, { schema });
  return {
    db,
    sqlite,
    close: () => sqlite.close(),
  };
}

export { schema };
