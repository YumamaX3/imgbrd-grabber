/**
 * Browser sessions. The cookie carries a 32-byte random token (base64url);
 * only its sha256 is stored, so a leaked database reveals no live session.
 */
import { createHash, randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { sessions, users, type AppDb } from '@grabber/storage';

export const SESSION_COOKIE = 'grabber_session';
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

export interface SessionUser {
  id: number;
  username: string;
  role: string;
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function mintToken(): string {
  return randomBytes(32).toString('base64url');
}

export interface CreateSessionInput {
  userId: number;
  ip?: string;
  userAgent?: string;
  now?: Date;
}

export function createSession(db: AppDb, input: CreateSessionInput): { token: string; sessionId: string; expiresAt: string } {
  const now = input.now ?? new Date();
  const token = mintToken();
  const sessionId = mintToken();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS).toISOString();
  db.insert(sessions)
    .values({
      id: sessionId,
      userId: input.userId,
      tokenHash: hashToken(token),
      expiresAt,
      createdAt: now.toISOString(),
      lastSeenAt: now.toISOString(),
      userAgent: input.userAgent ?? null,
      ip: input.ip ?? null,
    })
    .run();
  return { token, sessionId, expiresAt };
}

/** Resolve a raw cookie token to its user; null when unknown or expired. */
export function validateSession(db: AppDb, token: string): SessionUser | null {
  if (!token) return null;
  const rows = db
    .select({ userId: sessions.userId, expiresAt: sessions.expiresAt })
    .from(sessions)
    .where(eq(sessions.tokenHash, hashToken(token)))
    .limit(1)
    .all();
  const row = rows[0];
  if (!row) return null;
  if (new Date(row.expiresAt).getTime() <= Date.now()) return null;
  const userRows = db
    .select({ id: users.id, username: users.username, role: users.role })
    .from(users)
    .where(eq(users.id, row.userId))
    .limit(1)
    .all();
  return userRows[0] ?? null;
}

export function revokeSession(db: AppDb, token: string): void {
  db.delete(sessions).where(eq(sessions.tokenHash, hashToken(token))).run();
}

export function revokeAllSessions(db: AppDb, userId: number): void {
  db.delete(sessions).where(eq(sessions.userId, userId)).run();
}
