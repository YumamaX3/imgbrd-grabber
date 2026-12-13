/** Application error taxonomy. Every thrown error carries a stable code the API exposes. */
export type ErrorCode =
  | 'BAD_REQUEST'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'VALIDATION'
  | 'RATE_LIMITED'
  | 'UPSTREAM'
  | 'NETWORK'
  | 'SSRF_BLOCKED'
  | 'TIMEOUT'
  | 'DISK_FULL'
  | 'UNSUPPORTED'
  | 'INTERNAL';

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details?: unknown;

  constructor(code: ErrorCode, message: string, status?: number, details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = status ?? DEFAULT_STATUS[code];
    if (details !== undefined) this.details = details;
  }
}

const DEFAULT_STATUS: Record<ErrorCode, number> = {
  BAD_REQUEST: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  VALIDATION: 422,
  RATE_LIMITED: 429,
  UPSTREAM: 502,
  NETWORK: 502,
  SSRF_BLOCKED: 400,
  TIMEOUT: 504,
  DISK_FULL: 507,
  UNSUPPORTED: 501,
  INTERNAL: 500,
};

export function isAppError(e: unknown): e is AppError {
  return e instanceof AppError;
}

export function toAppError(e: unknown): AppError {
  if (isAppError(e)) return e;
  if (e instanceof Error) return new AppError('INTERNAL', e.message);
  return new AppError('INTERNAL', String(e));
}

/** Serialize any error into the API's single error envelope. */
export function errorEnvelope(e: unknown): { error: { code: string; message: string; details?: unknown } } {
  const err = toAppError(e);
  const body: { error: { code: string; message: string; details?: unknown } } = {
    error: { code: err.code, message: err.message },
  };
  if (err.details !== undefined) body.error.details = err.details;
  return body;
}
