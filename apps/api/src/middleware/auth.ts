/**
 * Authentication gate. A session cookie or an Authorization: Bearer token
 * both resolve to req.user. When AUTH_REQUIRED=false the gate passes through
 * (req.user stays undefined unless a valid credential was offered).
 */
import type { NextFunction, Request, Response } from 'express';
import { eq } from 'drizzle-orm';
import { AppError } from '@grabber/shared';
import { users } from '@grabber/storage';
import type { AppConfig } from '../config.js';
import type { AppDb } from '@grabber/storage';
import { SESSION_COOKIE, validateSession, type SessionUser } from '../auth/sessions.js';
import { validateApiToken } from '../auth/api-tokens.js';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: SessionUser;
    }
  }
}

function readCookie(req: Request, name: string): string | null {
  const header = req.header('cookie');
  if (!header) return null;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    if (part.slice(0, idx).trim() === name) return decodeURIComponent(part.slice(idx + 1).trim());
  }
  return null;
}

export function resolveUser(db: AppDb, req: Request): SessionUser | null {
  const auth = req.header('authorization');
  if (auth?.toLowerCase().startsWith('bearer ')) {
    const token = auth.slice(7).trim();
    const hit = validateApiToken(db, token);
    if (hit) {
      const rows = db
        .select({ id: users.id, username: users.username, role: users.role })
        .from(users)
        .where(eq(users.id, hit.userId))
        .limit(1)
        .all();
      if (rows[0]) return rows[0];
    }
  }
  const cookie = readCookie(req, SESSION_COOKIE);
  if (cookie) return validateSession(db, cookie);
  return null;
}

export function requireAuth(db: AppDb, cfg: AppConfig) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const user = resolveUser(db, req);
    if (user) {
      req.user = user;
      return next();
    }
    if (!cfg.authRequired) return next();
    next(new AppError('UNAUTHORIZED', 'Authentication required'));
  };
}

export function requireRole(...roles: string[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) return next(new AppError('UNAUTHORIZED', 'Authentication required'));
    if (!roles.includes(req.user.role)) return next(new AppError('FORBIDDEN', 'Insufficient role'));
    next();
  };
}
