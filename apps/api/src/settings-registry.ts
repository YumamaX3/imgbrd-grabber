/**
 * Settings registry: every key a zod schema, a default, and a description.
 * The DB stores JSON values keyed by these names; unknown keys are refused
 * and values failing their schema never land.
 */
import { z } from 'zod';

export interface SettingDef<T> {
  schema: z.ZodType<T>;
  defaultValue: T;
  description: string;
}

export const SETTINGS_REGISTRY = {
  'app.theme': {
    schema: z.enum(['auto', 'light', 'dark']),
    defaultValue: 'auto',
    description: 'UI colour scheme preference.',
  },
  'app.language': {
    schema: z.string().trim().min(2).max(16),
    defaultValue: 'en',
    description: 'Interface language tag.',
  },
  'app.pageSize': {
    schema: z.number().int().min(5).max(200),
    defaultValue: 48,
    description: 'Results per page in grids and lists.',
  },
  'download.pathTemplate': {
    schema: z.string().trim().min(1).max(512),
    defaultValue: '%md5%.%ext%',
    description: 'Filename template for new downloads.',
  },
  'download.concurrency': {
    schema: z.number().int().min(1).max(16),
    defaultValue: 3,
    description: 'Parallel downloads within one job.',
  },
  'download.skipExisting': {
    schema: z.boolean(),
    defaultValue: true,
    description: 'Skip files already present in the library.',
  },
  'network.requestTimeoutMs': {
    schema: z.number().int().min(1000).max(600_000),
    defaultValue: 120_000,
    description: 'Per-request network timeout in milliseconds.',
  },
  'network.userAgent': {
    schema: z.string().max(512),
    defaultValue: '',
    description: 'Optional custom User-Agent; empty uses the built-in default.',
  },
  'ui.showExplicit': {
    schema: z.boolean(),
    defaultValue: true,
    description: 'Show explicit-rated results in search.',
  },
  'ui.compactGrid': {
    schema: z.boolean(),
    defaultValue: false,
    description: 'Compact thumbnail grid density.',
  },
} satisfies Record<string, SettingDef<unknown>>;

export type SettingKey = keyof typeof SETTINGS_REGISTRY;

export function isSettingKey(key: string): key is SettingKey {
  return Object.prototype.hasOwnProperty.call(SETTINGS_REGISTRY, key);
}

export interface SettingEntry {
  key: string;
  value: unknown;
  schemaDefault: unknown;
  description: string;
  updatedAt: string | null;
}

export function describeSetting(key: string, value: unknown, updatedAt: string | null): SettingEntry {
  const def = SETTINGS_REGISTRY[key as SettingKey];
  return {
    key,
    value,
    schemaDefault: def?.defaultValue,
    description: def?.description ?? '',
    updatedAt,
  };
}
