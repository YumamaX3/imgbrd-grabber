import { describe, expect, it } from 'vitest';
import { dispatch, redactDetail } from '../src/dispatch.js';
import {
  createWebhookChannel,
  createTelegramChannel,
  createDiscordChannel,
  type FetchFn,
  type NotificationChannel,
  type RenderedEvent,
  type ChannelDelivery,
} from '../src/channels.js';
import type { NotificationEvent } from '../src/types.js';

const EVENT: NotificationEvent = {
  type: 'monitor.newResults',
  sourceId: 'danbooru',
  sourceName: 'Danbooru',
  count: 3,
};

function okFetch(status = 200): FetchFn {
  return async () => ({ ok: true, status, statusText: 'OK', text: async () => '' });
}

describe('dispatch', () => {
  it('delivers to every enabled channel', async () => {
    const calls: string[] = [];
    const mk = (id: string): NotificationChannel => ({
      id,
      kind: id,
      enabled: true,
      async send(_event: RenderedEvent): Promise<ChannelDelivery> {
        calls.push(id);
        return { channel: id, ok: true, status: 200 };
      },
    });
    const result = await dispatch(EVENT, [mk('a'), mk('b')]);
    expect(calls).toEqual(['a', 'b']);
    expect(result.deliveries.every((d) => d.ok)).toBe(true);
  });

  it('one throwing channel does not stop the others', async () => {
    const bad: NotificationChannel = {
      id: 'bad',
      kind: 'bad',
      enabled: true,
      async send(): Promise<ChannelDelivery> {
        throw new Error('boom');
      },
    };
    const good: NotificationChannel = {
      id: 'good',
      kind: 'good',
      enabled: true,
      async send(): Promise<ChannelDelivery> {
        return { channel: 'good', ok: true, status: 200 };
      },
    };
    const result = await dispatch(EVENT, [bad, good]);
    const byId = Object.fromEntries(result.deliveries.map((d) => [d.channel, d]));
    expect(byId.good?.ok).toBe(true);
    expect(byId.bad?.ok).toBe(false);
  });

  it('skips disabled channels', async () => {
    const off: NotificationChannel = {
      id: 'off',
      kind: 'off',
      enabled: false,
      async send(): Promise<ChannelDelivery> {
        throw new Error('must not be called');
      },
    };
    const result = await dispatch(EVENT, [off]);
    expect(result.deliveries).toHaveLength(0);
  });

  it('retries once on a 5xx answer', async () => {
    let attempts = 0;
    const flaky: NotificationChannel = {
      id: 'flaky',
      kind: 'flaky',
      enabled: true,
      async send(): Promise<ChannelDelivery> {
        attempts += 1;
        if (attempts === 1) return { channel: 'flaky', ok: false, status: 500, error: 'server error' };
        return { channel: 'flaky', ok: true, status: 200 };
      },
    };
    const result = await dispatch(EVENT, [flaky]);
    expect(attempts).toBe(2);
    expect(result.deliveries[0]?.ok).toBe(true);
  });

  it('does not retry a 4xx answer', async () => {
    let attempts = 0;
    const strict: NotificationChannel = {
      id: 'strict',
      kind: 'strict',
      enabled: true,
      async send(): Promise<ChannelDelivery> {
        attempts += 1;
        return { channel: 'strict', ok: false, status: 400, error: 'bad request' };
      },
    };
    await dispatch(EVENT, [strict]);
    expect(attempts).toBe(1);
  });

  it('retries once on a timeout-shaped error', async () => {
    let attempts = 0;
    const slow: NotificationChannel = {
      id: 'slow',
      kind: 'slow',
      enabled: true,
      async send(): Promise<ChannelDelivery> {
        attempts += 1;
        if (attempts === 1) return { channel: 'slow', ok: false, error: 'timed out after 5000 ms' };
        return { channel: 'slow', ok: true, status: 200 };
      },
    };
    const result = await dispatch(EVENT, [slow]);
    expect(attempts).toBe(2);
    expect(result.deliveries[0]?.ok).toBe(true);
  });
});

describe('redaction', () => {
  it('redacts credential-shaped detail keys', () => {
    const out = redactDetail({
      token: 'sekret-token',
      password: 'hunter2',
      nested: { api_key: 'k1', safe: 'visible' },
      list: [{ secret: 's3cr3t' }, 'plain'],
    });
    expect(out?.token).toBe('[redacted]');
    expect(out?.password).toBe('[redacted]');
    expect((out?.nested as Record<string, unknown>).api_key).toBe('[redacted]');
    expect((out?.nested as Record<string, unknown>).safe).toBe('visible');
  });

  it('never puts channel credentials in the webhook payload', async () => {
    const seen: { url: string; body: string }[] = [];
    const fetchFn: FetchFn = async (url, init) => {
      seen.push({ url, body: init.body ?? '' });
      return { ok: true, status: 200, statusText: 'OK', text: async () => '' };
    };
    const channel = createWebhookChannel({ url: 'https://example.invalid/hook', fetchFn });
    const enriched: NotificationEvent = {
      ...EVENT,
      detail: { token: 'TOP-SECRET', source: 'danbooru' },
    };
    await dispatch(enriched, [channel]);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.body).not.toContain('TOP-SECRET');
    expect(seen[0]?.body).toContain('[redacted]');
    expect(seen[0]?.body).toContain('danbooru');
  });

  it('telegram keeps the bot token out of the payload body', async () => {
    const seen: { url: string; body: string }[] = [];
    const fetchFn: FetchFn = async (url, init) => {
      seen.push({ url, body: init.body ?? '' });
      return { ok: true, status: 200, statusText: 'OK', text: async () => '' };
    };
    const channel = createTelegramChannel({ botToken: 'BOT-SECRET', chatId: '42', fetchFn });
    await dispatch(EVENT, [channel]);
    expect(seen[0]?.url).toContain('/botBOT-SECRET/sendMessage');
    expect(seen[0]?.body).not.toContain('BOT-SECRET');
  });

  it('a real channel built on a fake fetch delivers', async () => {
    const channel = createDiscordChannel({
      webhookUrl: 'https://discord.invalid/api/webhooks/1/abc',
      fetchFn: okFetch(),
    });
    const result = await dispatch(EVENT, [channel]);
    expect(result.deliveries[0]?.ok).toBe(true);
    expect(result.deliveries[0]?.channel).toBe('discord');
  });
});
