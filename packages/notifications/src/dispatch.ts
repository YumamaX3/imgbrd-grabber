/**
 * The dispatcher. It takes one event, redacts credentials out of it,
 * renders it once, and hands it to every enabled channel — isolating
 * each channel's failure so one bad channel never stops the others,
 * and retrying exactly once when the failure is a 5xx or a timeout.
 *
 * Redaction: any `detail` key that looks credential-shaped (password,
 * token, secret, api key, authorization, cookie …) has its value
 * replaced with `[redacted]` before rendering, and the same scrub runs
 * over every log line this module emits. Channel configs are never
 * logged or echoed into payloads.
 */
import type { NotificationChannel, RenderedEvent, ChannelDelivery } from './channels.js';
import { childLogger } from '@grabber/shared';
import { eventText, eventTitle, eventMessage } from './types.js';
import type { NotificationEvent } from './types.js';

const log = childLogger({ component: 'notifications' });

export interface DispatchResult {
  readonly eventType: string;
  readonly at: string;
  readonly deliveries: readonly ChannelDelivery[];
}

export interface DispatchLogEntry {
  readonly channel: string;
  readonly ok: boolean;
  readonly status?: number;
  readonly error?: string;
}

export type DispatchLogger = (entry: DispatchLogEntry) => void;

const CREDENTIAL_KEYS: Record<string, true> = {
  password: true,
  pass: true,
  secret: true,
  token: true,
  api_key: true,
  apikey: true,
  authorization: true,
  cookie: true,
  access_token: true,
  refresh_token: true,
  session_secret: true,
  client_secret: true,
  auth_token: true,
};

const CREDENTIAL_PATTERNS: readonly RegExp[] = [
  /password/i,
  /token/i,
  /secret/i,
  /api[_-]?key/i,
  /authorization/i,
  /cookie/i,
  /credential/i,
];

function isCredentialKey(key: string): boolean {
  const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (CREDENTIAL_KEYS[normalized] === true) return true;
  return CREDENTIAL_PATTERNS.some((pattern) => pattern.test(key));
}

/** Deep-redact credential-shaped keys in a `detail` record. */
export function redactDetail(
  detail: Readonly<Record<string, unknown>> | undefined,
): Readonly<Record<string, unknown>> | undefined {
  if (detail === undefined) return undefined;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(detail)) {
    if (isCredentialKey(key)) {
      out[key] = '[redacted]';
    } else if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      out[key] = redactDetail(value as Record<string, unknown>);
    } else if (Array.isArray(value)) {
      out[key] = value.map((item) =>
        item !== null && typeof item === 'object' && !Array.isArray(item)
          ? redactDetail(item as Record<string, unknown>)
          : item,
      );
    } else {
      out[key] = value;
    }
  }
  return out;
}

function scrub(text: string): string {
  return text
    .replace(/(password|token|secret|api[_-]?key|authorization|cookie)\s*[:=]\s*\S+/gi, '$1=[redacted]')
    .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]');
}

/** Build the render a channel receives from a (redacted) event. */
export function renderEvent(event: NotificationEvent): RenderedEvent {
  const at = event.at ?? new Date().toISOString();
  const detail = redactDetail(event.detail);
  const redacted: NotificationEvent = { ...event, detail: detail as NotificationEvent['detail'] };
  return {
    type: redacted.type,
    title: eventTitle(redacted),
    message: eventMessage(redacted),
    text: eventText(redacted),
    at,
    detail,
  };
}

function shouldRetry(delivery: ChannelDelivery): boolean {
  if (delivery.ok) return false;
  if (delivery.status !== undefined) return delivery.status >= 500;
  const message = delivery.error ?? '';
  return /timed out|timeout|timedout/i.test(message);
}

async function sendToChannel(
  channel: NotificationChannel,
  rendered: RenderedEvent,
  logger: DispatchLogger | undefined,
): Promise<ChannelDelivery> {
  let first: ChannelDelivery;
  try {
    first = await channel.send(rendered);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    first = { channel: channel.id, ok: false, error: scrub(message) };
    logger?.({ channel: channel.id, ok: false, error: first.error });
    return first;
  }
  if (!first.ok && shouldRetry(first)) {
    logger?.({ channel: channel.id, ok: false, status: first.status, error: first.error ? scrub(first.error) : undefined });
    try {
      const second = await channel.send(rendered);
      if (!second.ok) logger?.({ channel: channel.id, ok: false, status: second.status, error: second.error ? scrub(second.error) : undefined });
      return second;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const delivery: ChannelDelivery = { channel: channel.id, ok: false, error: scrub(message) };
      logger?.({ channel: channel.id, ok: false, error: delivery.error });
      return delivery;
    }
  }
  if (!first.ok) {
    const entry: DispatchLogEntry = { channel: channel.id, ok: false, status: first.status, error: first.error ? scrub(first.error) : undefined };
    logger?.(entry);
    log.warn({ channel: channel.id, status: first.status, error: entry.error }, 'notification delivery failed');
  }
  return first;
}

/**
 * Dispatch one event through every channel. Never throws: channel
 * failures are captured in the result instead.
 */
export async function dispatch(
  event: NotificationEvent,
  channels: readonly NotificationChannel[],
  logger?: DispatchLogger,
): Promise<DispatchResult> {
  const rendered = renderEvent(event);
  const enabled = channels.filter((channel) => channel.enabled);
  const deliveries: ChannelDelivery[] = [];
  for (const channel of enabled) {
    deliveries.push(await sendToChannel(channel, rendered, logger));
  }
  return { eventType: rendered.type, at: rendered.at, deliveries };
}

export class NotificationDispatcher {
  readonly #channels: readonly NotificationChannel[];
  readonly #logger: DispatchLogger | undefined;

  constructor(channels: readonly NotificationChannel[], logger?: DispatchLogger) {
    this.#channels = channels;
    this.#logger = logger;
  }

  async dispatch(event: NotificationEvent): Promise<DispatchResult> {
    return dispatch(event, this.#channels, this.#logger);
  }

  /** Convenience: dispatch and return only the failed channel ids. */
  async dispatchQuiet(event: NotificationEvent): Promise<readonly string[]> {
    const result = await this.dispatch(event);
    return result.deliveries.filter((d) => !d.ok).map((d) => d.channel);
  }
}

export function channelLabel(channel: NotificationChannel): string {
  return `${channel.kind}:${channel.id}`;
}

