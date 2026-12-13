/**
 * Single error envelope: { error: { code, message, details? } }.
 * AppError keeps its code/status; zod errors become VALIDATION with flattened
 * field issues; anything else is logged and surfaced as INTERNAL 500.
 */
import type { NextFunction, Request, Response } from 'express';
import type { Logger } from 'pino';
import { ZodError } from 'zod';
import { AppError, isAppError } from '@grabber/shared';

export function notFound(req: Request, _res: Response, next: NextFunction): void {
  next(new AppError('NOT_FOUND', `No route for ${req.method} ${req.originalUrl}`));
}

export function flattenZod(err: ZodError): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const issue of err.issues) {
    const key = issue.path.length > 0 ? issue.path.join('.') : '_root';
    (out[key] ??= []).push(issue.message);
  }
  return out;
}

export function errorHandler(log: Logger) {
  return (err: unknown, req: Request, res: Response, _next: NextFunction): void => {
    if (res.headersSent) return;
    if (err instanceof ZodError) {
      res.status(422).json({
        error: { code: 'VALIDATION', message: 'Request validation failed', details: flattenZod(err) },
      });
      return;
    }
    if (isAppError(err)) {
      if (err.status >= 500) log.error({ err, reqId: req.id }, err.message);
      res.status(err.status).json({
        error: {
          code: err.code,
          message: err.message,
          ...(err.details !== undefined ? { details: err.details } : {}),
        },
      });
      return;
    }
    log.error({ err, reqId: req.id }, 'unhandled error');
    res.status(500).json({ error: { code: 'INTERNAL', message: 'Internal server error' } });
  };
}
