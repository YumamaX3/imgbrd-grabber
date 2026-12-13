import { describe, expect, it } from 'vitest';
import { canTransition } from '@grabber/domain';
import { assertTransition, isTerminal, legalTargets, TransitionError } from '../src/state-machine.js';
import { backoffDelay, canRetry, DEFAULT_RETRY, type RetryPolicy } from '../src/retry.js';
import { decideDedupe } from '../src/dedup.js';

describe('state machine', () => {
  it('agrees with the domain transitions', () => {
    for (const from of legalTargets('pending')) expect(canTransition('pending', from)).toBe(true);
  });

  it('refuses illegal moves with TransitionError', () => {
    expect(() => assertTransition('completed', 'downloading')).toThrow(TransitionError);
    try {
      assertTransition('pending', 'completed');
    } catch (error) {
      expect(error).toBeInstanceOf(TransitionError);
      expect((error as TransitionError).from).toBe('pending');
      expect((error as TransitionError).to).toBe('completed');
    }
  });

  it('knows the terminal states', () => {
    expect(isTerminal('completed')).toBe(true);
    expect(isTerminal('downloading')).toBe(false);
  });
});

describe('retry', () => {
  const policy: RetryPolicy = { maxAttempts: 4, baseDelayMs: 100, maxDelayMs: 1000, random: () => 0.5 };

  it('grows exponentially and stays capped', () => {
    expect(backoffDelay(1, policy)).toBe(50);
    expect(backoffDelay(2, policy)).toBe(100);
    expect(backoffDelay(3, policy)).toBe(200);
    expect(backoffDelay(10, policy)).toBe(500);
  });

  it('applies full jitter across the window', () => {
    const low = backoffDelay(3, { ...policy, random: () => 0 });
    const high = backoffDelay(3, { ...policy, random: () => 0.999 });
    expect(low).toBe(0);
    expect(high).toBeLessThanOrEqual(400);
    expect(high).toBeGreaterThan(390);
  });

  it('honours Retry-After, clamped to the cap', () => {
    expect(backoffDelay(1, policy, 250)).toBe(250);
    expect(backoffDelay(1, policy, 60_000)).toBe(1000);
  });

  it('caps attempts', () => {
    expect(canRetry(3, policy)).toBe(true);
    expect(canRetry(4, policy)).toBe(false);
    expect(DEFAULT_RETRY.maxAttempts).toBeGreaterThan(1);
  });
});

describe('dedup', () => {
  it('downloads when the md5 is unknown', async () => {
    expect(await decideDedupe('abc', 'skip', async () => null)).toEqual({ action: 'download' });
  });

  it('skips on a hit under the skip policy', async () => {
    const decision = await decideDedupe('abc', 'skip', async () => '/lib/a.png');
    expect(decision.action).toBe('skip');
  });

  it('marks duplicate on a hit under the duplicate policy', async () => {
    expect(await decideDedupe('abc', 'duplicate', async () => '/lib/a.png')).toEqual({
      action: 'duplicate',
      existing: '/lib/a.png',
    });
  });

  it('always redownloads under the redownload policy', async () => {
    expect(await decideDedupe('abc', 'redownload', async () => '/lib/a.png')).toEqual({ action: 'download' });
  });

  it('downloads when no hash was computed', async () => {
    expect(await decideDedupe(null, 'skip', async () => '/lib/a.png')).toEqual({ action: 'download' });
  });
});
