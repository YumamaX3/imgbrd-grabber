/** API bearer tokens: shown once at creation, sha256 stored, revocable. */
import { and, eq } from 'drizzle-orm';
import { apiTokens, type AppDb } from '@grabber/storage';
import { hashToken, mintToken } from './sessions.js';

export interface ApiTokenRecord {
  id: number;
  name: string;
  scopes: string[];
  lastUsedAt: string | null;
  expiresAt: string | null;
  createdAt: string;
}

function parseScopes(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((s): s is string => typeof s === 'string') : [];
  } catch {
    return [];
  }
}

export function createApiToken(
  db: AppDb,
  input: { userId: number; name: string; scopes?: string[]; expiresAt?: string | null },
): { token: string; record: ApiTokenRecord } {
  const token = mintToken();
  const scopes = input.scopes ?? ['*'];
  const rows = db
    .insert(apiTokens)
    .values({
      userId: input.userId,
      name: input.name,
      tokenHash: hashToken(token),
      scopes: JSON.stringify(scopes),
      expiresAt: input.expiresAt ?? null,
    })
    .returning()
    .all();
  const row = rows[0]!;
  return {
    token,
    record: {
      id: row.id,
      name: row.name,
      scopes,
      lastUsedAt: row.lastUsedAt,
      expiresAt: row.expiresAt,
      createdAt: row.createdAt,
    },
  };
}

export function listApiTokens(db: AppDb, userId: number): ApiTokenRecord[] {
  return db
    .select()
    .from(apiTokens)
    .where(eq(apiTokens.userId, userId))
    .all()
    .map((r) => ({
      id: r.id,
      name: r.name,
      scopes: parseScopes(r.scopes),
      lastUsedAt: r.lastUsedAt,
      expiresAt: r.expiresAt,
      createdAt: r.createdAt,
    }));
}

export function revokeApiToken(db: AppDb, userId: number, id: number): boolean {
  const rows = db
    .delete(apiTokens)
    .where(and(eq(apiTokens.id, id), eq(apiTokens.userId, userId)))
    .returning({ id: apiTokens.id })
    .all();
  return rows.length > 0;
}

/** Resolve a bearer token to its owner; touches last_used_at. Null when invalid/expired. */
export function validateApiToken(db: AppDb, token: string): { userId: number } | null {
  if (!token) return null;
  const rows = db
    .select({ userId: apiTokens.userId, expiresAt: apiTokens.expiresAt })
    .from(apiTokens)
    .where(eq(apiTokens.tokenHash, hashToken(token)))
    .limit(1)
    .all();
  const row = rows[0];
  if (!row) return null;
  if (row.expiresAt && new Date(row.expiresAt).getTime() <= Date.now()) return null;
  db.update(apiTokens)
    .set({ lastUsedAt: new Date().toISOString() })
    .where(eq(apiTokens.tokenHash, hashToken(token)))
    .run();
  return { userId: row.userId };
}
