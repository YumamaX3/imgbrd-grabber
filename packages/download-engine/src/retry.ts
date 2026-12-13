/**
 * Retry policy: exponential backoff with full jitter, capped attempts and delay.
 * A server Retry-After hint wins over the computed backoff, clamped to maxDelayMs.
 */

export interface RetryPolicy {
  maxAttempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
  /** Jitter source in [0, 1); injectable for deterministic tests. */
  random?: () => number;
  /** Multiplier per attempt (2 = classic doubling). */
  factor?: number;
}

export const DEFAULT_RETRY: RetryPolicy = { maxAttempts: 5, baseDelayMs: 500, maxDelayMs: 60_000 };

/** Delay before attempt number `attempt` (1-based, the attempt that just failed). */
export function backoffDelay(attempt: number, policy: RetryPolicy, retryAfterMs?: number): number {
  if (retryAfterMs !== undefined && Number.isFinite(retryAfterMs)) {
    return Math.min(Math.max(0, Math.ceil(retryAfterMs)), policy.maxDelayMs);
  }
  const factor = policy.factor ?? 2;
  const ceiling = Math.min(policy.maxDelayMs, policy.baseDelayMs * factor ** Math.max(0, attempt - 1));
  const random = policy.random ?? Math.random;
  return Math.floor(random() * ceiling);
}

export function canRetry(attempt: number, policy: RetryPolicy): boolean {
  return attempt < policy.maxAttempts;
}
