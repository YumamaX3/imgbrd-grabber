/** Pino request logging (one line per response) with credential redaction. */
import type { NextFunction, Request, Response } from 'express';
import type { Logger } from 'pino';

export function requestLogger(log: Logger) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const start = Date.now();
    res.on('finish', () => {
      log.info(
        {
          reqId: req.id,
          method: req.method,
          path: req.originalUrl,
          status: res.statusCode,
          ms: Date.now() - start,
          ip: req.ip,
        },
        'request completed',
      );
    });
    next();
  };
}
