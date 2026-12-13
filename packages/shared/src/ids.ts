import { randomBytes, randomUUID } from 'node:crypto';

/** URL-safe random id with a prefix, e.g. `job_3f9a...`. */
export function newId(prefix: string, bytes = 12): string {
  return `${prefix}_${randomBytes(bytes).toString('base64url')}`;
}

export function newUuid(): string {
  return randomUUID();
}

/** Short human-friendly token for API keys / invites. */
export function newToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

const ALTSEP = /[\\/]+/g;

/** Normalize a path for comparison on any platform. */
export function normalizePathKey(p: string): string {
  return p.replace(ALTSEP, '/').replace(/\/+$/, '').toLowerCase();
}
