/** Database bootstrap: open the store and apply migrations at boot. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { databaseLocation, migrate, openDatabase, type AppConfig, type DbHandle } from '@grabber/storage';

function moduleDir(): string {
  const metaUrl = (import.meta as { url?: string }).url;
  return metaUrl ? path.dirname(fileURLToPath(metaUrl)) : path.dirname(process.argv[1] ?? '.');
}

export function defaultMigrationsDir(): string {
  const here = moduleDir();
  const candidates = [
    process.env.GRABBER_MIGRATIONS_DIR,
    path.resolve(here, '../../../database/migrations'), // tsx src
    path.resolve(here, '../../../../database/migrations'),
    path.resolve(here, '../../database/migrations'), // bundled apps/api/dist
    '/app/database/migrations', // container
  ].filter((d): d is string => Boolean(d));
  const found = candidates.find((d) => fs.existsSync(path.join(d, '0000_clammy_gunslinger.sql')));
  return found ?? candidates[1]!;
}

export interface OpenDbOptions {
  config: AppConfig;
  migrationsDir?: string;
}

/** Open the database and run all pending migrations. */
export function openDb(opts: OpenDbOptions): DbHandle {
  const handle = openDatabase({ location: databaseLocation(opts.config), driver: opts.config.databaseDriver });
  if (!handle.sqlite) throw new Error('SQLite handle required for migrations');
  migrate(handle.sqlite, opts.migrationsDir ?? defaultMigrationsDir());
  return handle;
}
