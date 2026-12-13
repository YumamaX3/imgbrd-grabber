/** Pure next-run arithmetic. Everything is epoch milliseconds, so no timezone can leak in. */

const MINUTE_MS = 60_000;

export interface NextRunOptions {
  /** Random share of the interval (0..1) added as jitter, so fleets do not stampede. Default 0. */
  jitterRatio?: number;
  /** Injectable randomness in [0, 1) for deterministic tests. Default Math.random. */
  random?: () => number;
  /** Never schedule further out than this many minutes past the interval. */
  maxDelayMinutes?: number;
}

/**
 * The instant a monitor becomes due again: `from` plus the interval (and optional jitter).
 * `from` is the previous run's start (or the monitor's creation stamp for a first run).
 */
export function computeNextRun(from: Date, intervalMinutes: number, opts: NextRunOptions = {}): Date {
  if (!Number.isFinite(intervalMinutes) || intervalMinutes <= 0) {
    throw new RangeError(`intervalMinutes must be a positive number, got ${intervalMinutes}`);
  }
  const base = intervalMinutes * MINUTE_MS;
  const jitterRatio = opts.jitterRatio ?? 0;
  if (jitterRatio < 0 || jitterRatio > 1) throw new RangeError(`jitterRatio must be within [0, 1], got ${jitterRatio}`);
  const random = opts.random ?? Math.random;
  const delay = base + Math.round(base * jitterRatio * random());
  const capped = opts.maxDelayMinutes === undefined ? delay : Math.min(delay, opts.maxDelayMinutes * MINUTE_MS);
  return new Date(from.getTime() + capped);
}

/**
 * Whether a monitor is due at `now`.
 * A monitor that never ran is due immediately; otherwise its stored next run decides.
 * Disabled monitors are never due.
 */
export function isDue(monitor: { enabled: boolean; lastRunAt: string | null; nextRunAt: string | null; intervalMinutes: number }, now: Date): boolean {
  if (!monitor.enabled) return false;
  const next = monitor.nextRunAt !== null ? Date.parse(monitor.nextRunAt) : null;
  if (next !== null && !Number.isNaN(next)) return next <= now.getTime();
  if (monitor.lastRunAt === null) return true;
  const last = Date.parse(monitor.lastRunAt);
  if (Number.isNaN(last)) return true;
  return last + monitor.intervalMinutes * MINUTE_MS <= now.getTime();
}

/** Filter and order a monitor list for dispatch: due first, oldest due first. */
export function selectDue<T extends { enabled: boolean; lastRunAt: string | null; nextRunAt: string | null; intervalMinutes: number }>(monitors: readonly T[], now: Date): T[] {
  return monitors
    .filter((m) => isDue(m, now))
    .sort((a, b) => dueKey(a) - dueKey(b));
}

function dueKey(m: { lastRunAt: string | null; nextRunAt: string | null }): number {
  const raw = m.nextRunAt ?? m.lastRunAt;
  return raw === null ? 0 : Date.parse(raw);
}
