/** Auth routes: setup, login/logout, me/status, and API-token CRUD. */
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { AppError } from '@grabber/shared';
import { users, type AppDb } from '@grabber/storage';
import { eq } from 'drizzle-orm';
import type { AppConfig } from '../config.js';
import { cookieSecureFlag } from '../config.js';
import { SESSION_COOKIE, SESSION_TTL_MS, createSession, revokeSession } from '../auth/sessions.js';
import { assertPasswordPolicy, verifyPassword } from '../auth/password.js';
import { createFirstAdmin, findUserByUsername, userCount } from '../auth/setup.js';
import { createApiToken, listApiTokens, revokeApiToken } from '../auth/api-tokens.js';
import { oidcEnabled, startLogin } from '../auth/oidc.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { loginRateLimit } from '../middleware/rate-limit.js';

const setupSchema = z.object({
  username: z.string().trim().min(3).max(64),
  password: z.string(),
  displayName: z.string().trim().max(128).optional(),
  email: z.string().trim().max(256).optional(),
});

const loginSchema = z.object({
  username: z.string().trim().min(1).max(128),
  password: z.string().min(1),
});

const tokenCreateSchema = z.object({
  name: z.string().trim().min(1).max(128),
  scopes: z.array(z.string()).optional(),
  expiresAt: z.string().datetime().optional(),
});

function sessionCookieOpts(cfg: AppConfig, req: Request) {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: cookieSecureFlag(cfg, req),
    path: '/',
    maxAge: SESSION_TTL_MS,
  };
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

export function authRouter(db: AppDb, cfg: AppConfig): Router {
  const router = Router();
  const guard = requireAuth(db, cfg);

  router.get('/status', (_req, res) => {
    res.json({
      setupNeeded: userCount(db) === 0,
      authRequired: cfg.authRequired,
      oidcEnabled: oidcEnabled(cfg),
    });
  });

  router.post('/setup', loginRateLimit, async (req: Request, res: Response, next) => {
    try {
      if (userCount(db) > 0) throw new AppError('FORBIDDEN', 'Setup is complete; an admin already exists');
      const body = setupSchema.parse(req.body ?? {});
      assertPasswordPolicy(body.password);
      if (findUserByUsername(db, body.username)) {
        throw new AppError('CONFLICT', 'Username is already taken');
      }
      const admin = await createFirstAdmin(db, {
        username: body.username,
        password: body.password,
        displayName: body.displayName ?? null,
        email: body.email ?? null,
      });
      const session = createSession(db, { userId: admin.id, ip: req.ip, userAgent: req.header('user-agent') ?? undefined });
      res.cookie(SESSION_COOKIE, session.token, sessionCookieOpts(cfg, req));
      res.status(201).json({ user: admin });
    } catch (err) {
      next(err);
    }
  });

  router.post('/login', loginRateLimit, async (req: Request, res: Response, next) => {
    try {
      const body = loginSchema.parse(req.body ?? {});
      const user = findUserByUsername(db, body.username);
      const ok = user ? await verifyPassword(body.password, user.passwordHash) : false;
      if (!user || !ok) throw new AppError('UNAUTHORIZED', 'Invalid username or password');
      db.update(users).set({ lastLoginAt: new Date().toISOString() }).where(eq(users.id, user.id)).run();
      const session = createSession(db, { userId: user.id, ip: req.ip, userAgent: req.header('user-agent') ?? undefined });
      res.cookie(SESSION_COOKIE, session.token, sessionCookieOpts(cfg, req));
      res.json({ user: { id: user.id, username: user.username, role: user.role, displayName: user.displayName, email: user.email } });
    } catch (err) {
      next(err);
    }
  });

  router.post('/logout', (req: Request, res: Response) => {
    const token = readCookie(req, SESSION_COOKIE);
    if (token) revokeSession(db, token);
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    res.status(204).end();
  });

  router.get('/me', guard, (req: Request, res: Response) => {
    res.json({ user: req.user ?? null });
  });

  router.get('/oidc/login', async (_req, res, next) => {
    try {
      if (!oidcEnabled(cfg)) throw new AppError('UNSUPPORTED', 'OIDC is not configured');
      const redirectUri = `${cfg.publicUrl ?? ''}/api/v1/auth/oidc/callback`;
      const { url } = await startLogin(cfg, { redirectUri });
      res.redirect(url);
    } catch (err) {
      next(err);
    }
  });

  const tokens = Router();
  tokens.use(guard, requireRole('admin'));
  tokens.post('/', (req: Request, res: Response, next) => {
    try {
      if (!req.user) throw new AppError('UNAUTHORIZED', 'Authentication required');
      const body = tokenCreateSchema.parse(req.body ?? {});
      const { token, record } = createApiToken(db, {
        userId: req.user.id,
        name: body.name,
        scopes: body.scopes,
        expiresAt: body.expiresAt ?? null,
      });
      res.status(201).json({ token, apiToken: record });
    } catch (err) {
      next(err);
    }
  });
  tokens.get('/', (req: Request, res: Response) => {
    if (!req.user) throw new AppError('UNAUTHORIZED', 'Authentication required');
    res.json({ tokens: listApiTokens(db, req.user.id) });
  });
  tokens.delete('/:id', (req: Request, res: Response, next) => {
    try {
      if (!req.user) throw new AppError('UNAUTHORIZED', 'Authentication required');
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) throw new AppError('VALIDATION', 'Invalid token id');
      if (!revokeApiToken(db, req.user.id, id)) throw new AppError('NOT_FOUND', 'API token not found');
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  });
  router.use('/tokens', tokens);

  return router;
}
