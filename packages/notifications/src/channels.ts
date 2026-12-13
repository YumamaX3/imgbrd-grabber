/**
 * Delivery channels. Each channel is a small object that turns one
 * notification event into one HTTP request through an injected
 * `fetchFn`. Channels never throw for a delivery failure in a way the
 * dispatcher cannot isolate — but they DO throw `ChannelError` for any
 * non-2xx answer or malformed response, and the dispatcher owns the
 * retry-once policy.
 *
 * Credentials live only in the channel config (a bot token, a webhook
 * URL, an API key). They are used to address the request and are never
 * placed in the payload body or the title/message text.
 */

import { clearTimeout, setTimeout } from 'node:timers';

export interface FetchResponse {
  readonly ok: boolean;
  readonly status: number;
  readonly statusText?: string;
  readonly text: () => Promise<string>;
}

export interface FetchInitLike {
  readonly method?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string;
  readonly signal?: unknown;
}

export type FetchFn = (
  url: string,
  init: FetchInitLike,
) => Promise<FetchResponse>;

export interface ChannelDelivery {
  readonly channel: string;
  readonly ok: boolean;
  readonly status?: number;
  readonly error?: string;
}

export interface NotificationChannel {
  readonly id: string;
  readonly kind: string;
  readonly enabled: boolean;
  send(event: RenderedEvent): Promise<ChannelDelivery>;
}

/** The event shape channels render payloads from. */
export interface RenderedEvent {
  readonly type: string;
  readonly title: string;
  readonly message: string;
  readonly text: string;
  readonly at: string;
  readonly detail?: Readonly<Record<string, unknown>>;
}

export class ChannelError extends Error {
  readonly status?: number;
  readonly retryable: boolean;

  constructor(message: string, status?: number) {
    super(message);
    this.name = 'ChannelError';
    if (status !== undefined) this.status = status;
    this.retryable = status === undefined || status >= 500;
  }
}

function ensureOk(channel: string, response: FetchResponse): void {
  if (response.ok) return;
  throw new ChannelError(`${channel} answered ${response.status} ${response.statusText ?? ''}`.trim(), response.status);
}

function toChannelError(channel: string, error: unknown): ChannelError {
  if (error instanceof ChannelError) return error;
  const message = error instanceof Error ? error.message : String(error);
  return new ChannelError(`${channel}: ${message}`);
}

function failure(channel: string, error: unknown): ChannelDelivery {
  const wrapped = toChannelError(channel, error);
  return { channel: wrapped.message, ok: false, status: wrapped.status, error: wrapped.message };
}

/** A generic JSON webhook: one POST of `{event, title, message, text, at}`. */
export interface WebhookChannelConfig {
  readonly url: string;
  readonly fetchFn: FetchFn;
  readonly headers?: Readonly<Record<string, string>>;
  readonly timeoutMs?: number;
}

export function createWebhookChannel(config: WebhookChannelConfig): NotificationChannel {
  return {
    id: 'webhook',
    kind: 'webhook',
    enabled: true,
    async send(event: RenderedEvent): Promise<ChannelDelivery> {
      try {
        const init: FetchInitLike = {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...(config.headers ?? {}) },
          body: JSON.stringify({
            event: event.type,
            title: event.title,
            message: event.message,
            text: event.text,
            at: event.at,
          }),
        };
        const response = await withTimeout(config.fetchFn(config.url, init), config.timeoutMs);
        ensureOk('webhook', response);
        return { channel: 'webhook', ok: true, status: response.status };
      } catch (error) {
        return failure('webhook', error);
      }
    },
  };
}

/** Telegram Bot API `sendMessage`. */
export interface TelegramChannelConfig {
  readonly botToken: string;
  readonly chatId: string;
  readonly fetchFn: FetchFn;
  readonly apiBaseUrl?: string;
  readonly timeoutMs?: number;
}

export function createTelegramChannel(config: TelegramChannelConfig): NotificationChannel {
  const base = (config.apiBaseUrl ?? 'https://api.telegram.org').replace(/\/+$/, '');
  return {
    id: 'telegram',
    kind: 'telegram',
    enabled: true,
    async send(event: RenderedEvent): Promise<ChannelDelivery> {
      try {
        const url = `${base}/bot${config.botToken}/sendMessage`;
        const init: FetchInitLike = {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            chat_id: config.chatId,
            text: event.text,
            disable_web_page_preview: true,
          }),
        };
        const response = await withTimeout(config.fetchFn(url, init), config.timeoutMs);
        ensureOk('telegram', response);
        return { channel: 'telegram', ok: true, status: response.status };
      } catch (error) {
        return failure('telegram', error);
      }
    },
  };
}

/** Discord incoming webhook (the webhook URL is the credential). */
export interface DiscordChannelConfig {
  readonly webhookUrl: string;
  readonly username?: string;
  readonly fetchFn: FetchFn;
  readonly timeoutMs?: number;
}

export function createDiscordChannel(config: DiscordChannelConfig): NotificationChannel {
  return {
    id: 'discord',
    kind: 'discord',
    enabled: true,
    async send(event: RenderedEvent): Promise<ChannelDelivery> {
      try {
        const payload: Record<string, unknown> = { content: event.text };
        if (config.username !== undefined) payload.username = config.username;
        const init: FetchInitLike = {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload),
        };
        const response = await withTimeout(config.fetchFn(config.webhookUrl, init), config.timeoutMs);
        ensureOk('discord', response);
        return { channel: 'discord', ok: true, status: response.status };
      } catch (error) {
        return failure('discord', error);
      }
    },
  };
}

/** ntfy.sh (or a self-hosted ntfy) JSON publishing. */
export interface NtfyChannelConfig {
  readonly baseUrl?: string;
  readonly topic: string;
  readonly title?: string;
  readonly tags?: readonly string[];
  readonly priority?: number;
  readonly fetchFn: FetchFn;
  readonly timeoutMs?: number;
}

export function createNtfyChannel(config: NtfyChannelConfig): NotificationChannel {
  const base = (config.baseUrl ?? 'https://ntfy.sh').replace(/\/+$/, '');
  return {
    id: 'ntfy',
    kind: 'ntfy',
    enabled: true,
    async send(event: RenderedEvent): Promise<ChannelDelivery> {
      try {
        const payload: Record<string, unknown> = {
          topic: config.topic,
          title: config.title ?? event.title,
          message: event.message,
          tags: [...(config.tags ?? [])],
        };
        if (config.priority !== undefined) payload.priority = config.priority;
        const init: FetchInitLike = {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload),
        };
        const response = await withTimeout(config.fetchFn(`${base}/`, init), config.timeoutMs);
        ensureOk('ntfy', response);
        return { channel: 'ntfy', ok: true, status: response.status };
      } catch (error) {
        return failure('ntfy', error);
      }
    },
  };
}

/** Gotify `POST /message` with an `X-Gotify-Key` header. */
export interface GotifyChannelConfig {
  readonly baseUrl: string;
  readonly token: string;
  readonly title?: string;
  readonly priority?: number;
  readonly fetchFn: FetchFn;
  readonly timeoutMs?: number;
}

export function createGotifyChannel(config: GotifyChannelConfig): NotificationChannel {
  const base = config.baseUrl.replace(/\/+$/, '');
  return {
    id: 'gotify',
    kind: 'gotify',
    enabled: true,
    async send(event: RenderedEvent): Promise<ChannelDelivery> {
      try {
        const payload: Record<string, unknown> = {
          title: config.title ?? event.title,
          message: event.message,
          priority: config.priority ?? 5,
        };
        const init: FetchInitLike = {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-gotify-key': config.token,
          },
          body: JSON.stringify(payload),
        };
        const response = await withTimeout(config.fetchFn(`${base}/message`, init), config.timeoutMs);
        ensureOk('gotify', response);
        return { channel: 'gotify', ok: true, status: response.status };
      } catch (error) {
        return failure('gotify', error);
      }
    },
  };
}

function withTimeout<T>(
  work: Promise<T>,
  timeoutMs: number | undefined,
): Promise<T> {
  if (timeoutMs === undefined || timeoutMs <= 0) return work;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new ChannelError(`timed out after ${timeoutMs} ms`)), timeoutMs);
  });
  return Promise.race([work, deadline]).finally(() => {
    clearTimeout(timer);
  });
}
