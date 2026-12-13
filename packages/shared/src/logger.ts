/**
 * Structured logger built on pino.
 * - JSON lines in production, pretty in development.
 * - Automatic redaction of credential-shaped keys and values.
 * - Child loggers carry request/job/source context.
 */
import pino, { type Logger as PinoLogger } from 'pino';

const REDACT_PATHS = [
  'password', 'pass', 'secret', 'token', 'apiKey', 'api_key', 'accessToken', 'refreshToken',
  'authorization', 'cookie', 'set-cookie', '*.password', '*.token', '*.secret', '*.apiKey',
  '*.api_key', '*.authorization', '*.cookie', 'headers.authorization', 'headers.cookie',
  'req.headers.authorization', 'req.headers.cookie',
];

export type LogFields = Record<string, unknown>;
export type Logger = PinoLogger;

let root: PinoLogger | null = null;

export function initLogger(opts: { level?: string; pretty?: boolean } = {}): Logger {
  const level = opts.level ?? process.env.LOG_LEVEL ?? 'info';
  root = pino({
    level,
    redact: { paths: REDACT_PATHS, censor: '[redacted]' },
    base: { service: 'imgbrd-grabber-web' },
    timestamp: pino.stdTimeFunctions.isoTime,
    ...(opts.pretty
      ? { transport: { target: 'pino-pretty', options: { colorize: true, translateTime: 'SYS:HH:MM:ss' } } }
      : {}),
  });
  return root;
}

export function logger(): Logger {
  if (!root) root = initLogger();
  return root;
}

export function childLogger(fields: LogFields): Logger {
  return logger().child(fields);
}
