/** In-memory sliding-window limiter, keyed per IP + route class. */
import type { NextFunction, Request, Response } from 'express';
import { AppError } from '@grabber/shared';
import { flattenZod } from './errors.js';

export interface RateLimitOptions {
  windowMs: number;
  max: number;
  /** Route-class label folded into the bucket key. */
  routeClass: string;
}

export class RateLimiter {
  private buckets = new Map<string, number[]>();

  constructor(private readonly opts: RateLimitOptions) {}

  /** Returns true when the request is allowed (and records it). */
  check(key: string, now = Date.now()): boolean {
    const cutoff = now - this.opts.windowMs;
    const hits = (this.buckets.get(key) ?? []).filter((t) => t > cutoff);
    if (hits.length >= this.opts.max) {
      this.buckets.set(key, hits);
      return false;
    }
    hits.push(now);
    this.buckets.set(key, hits);
    return true;
  }

  /** Seconds until the oldest hit leaves the window (Retry-After). */
  retryAfterSeconds(key: string, now = Date.now()): number {
    const hits = this.buckets.get(key) ?? [];
    if (hits.length === 0) return this.opts.windowMs / 1000;
    return Math.max(1, Math.ceil((hits[0]! + this.opts.windowMs - now) / 1000));
  }

  reset(): void {
    this.buckets.clear();
  }
}

export const loginLimiter = new RateLimiter({ windowMs: 15 * 60 * 1000, max: 10, routeClass: 'login' });
export const generalLimiter = new RateLimiter({ windowMs: 60 * 1000, max: 300, routeClass: 'general' });

function guard(limiter: RateLimiter, routeClass: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    const key = `${routeClass}:${req.ip ?? 'unknown'}`;
    if (limiter.check(key)) return next();
    res.setHeader('Retry-After', String(limiter.retryAfterSeconds(key)));
    next(new AppError('RATE_LIMITED', 'Too many requests, please retry later'));
  };
}

/** Strict limiter for credential endpoints (login, setup). */
export function loginRateLimit(req: Request, res: Response, next: NextFunction): void {
  guard(loginLimiter, 'login')(req, res, next);
}

/** Generous limiter for everything else. */
export function generalRateLimit(req: Request, res: Response, next: NextFunction): void {
  guard(generalLimiter, 'general')(req, res, next);
}
