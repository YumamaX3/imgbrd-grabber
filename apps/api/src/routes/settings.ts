/** Settings routes: registry-validated key-value JSON. */
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { eq } from 'drizzle-orm';
import { AppError } from '@grabber/shared';
import { settings as settingsTable, type AppDb } from '@grabber/storage';
import type { AppConfig } from '../config.js';
import { SETTINGS_REGISTRY, describeSetting, isSettingKey, type SettingKey } from '../settings-registry.js';
import { requireAuth } from '../middleware/auth.js';

function parseStored(raw: string): unknown {
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return raw;
  }
}

export function settingsRouter(db: AppDb, cfg: AppConfig): Router {
  const router = Router();
  router.use(requireAuth(db, cfg));

  router.get('/', (_req: Request, res: Response) => {
    const rows = db.select().from(settingsTable).all();
    const stored = new Map(rows.map((r) => [r.key, r]));
    const out = Object.keys(SETTINGS_REGISTRY).map((key) => {
      const def = SETTINGS_REGISTRY[key as SettingKey];
      const row = stored.get(key);
      return describeSetting(key, row ? parseStored(row.value) : def.defaultValue, row?.updatedAt ?? null);
    });
    res.json({ settings: out });
  });

  router.get('/:key', (req: Request, res: Response, next) => {
    try {
      const rawKey = Array.isArray(req.params.key) ? req.params.key[0]! : req.params.key!;
      if (!isSettingKey(rawKey)) throw new AppError('NOT_FOUND', `Unknown setting: ${rawKey}`);
      const key: SettingKey = rawKey;
      const def = SETTINGS_REGISTRY[key];
      const rows = db.select().from(settingsTable).where(eq(settingsTable.key, key)).limit(1).all();
      const row = rows[0];
      res.json(describeSetting(key, row ? parseStored(row.value) : def.defaultValue, row?.updatedAt ?? null));
    } catch (err) {
      next(err);
    }
  });

  const patchSchema = z
    .object({})
    .passthrough()
    .refine((v) => Object.keys(v).length > 0, 'Provide at least one setting value');

  router.patch('/', (req: Request, res: Response, next) => {
    try {
      const body = patchSchema.parse(req.body ?? {}) as Record<string, unknown>;
      const validated: Array<{ key: SettingKey; value: unknown }> = [];
      const errors: Record<string, string[]> = {};
      for (const [key, value] of Object.entries(body)) {
        if (!isSettingKey(key)) {
          (errors[key] ??= []).push('unknown setting key');
          continue;
        }
        const def = SETTINGS_REGISTRY[key];
        const result = def.schema.safeParse(value);
        if (!result.success) {
          (errors[key] ??= []).push(...result.error.issues.map((i) => i.message));
          continue;
        }
        validated.push({ key, value: result.data });
      }
      if (Object.keys(errors).length > 0) {
        throw new AppError('VALIDATION', 'Settings validation failed', 422, errors);
      }
      const now = new Date().toISOString();
      for (const { key, value } of validated) {
        db.insert(settingsTable)
          .values({ key, value: JSON.stringify(value), updatedAt: now })
          .onConflictDoUpdate({ target: settingsTable.key, set: { value: JSON.stringify(value), updatedAt: now } })
          .run();
      }
      const rows = db.select().from(settingsTable).all();
      const stored = new Map(rows.map((r) => [r.key, r]));
      res.json({
        settings: validated.map(({ key }) => describeSetting(key, parseStored(stored.get(key)!.value), stored.get(key)!.updatedAt)),
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
