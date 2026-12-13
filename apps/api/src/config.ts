/** App configuration: delegates to the storage package's env loader. */
import { loadConfig, type AppConfig } from '@grabber/storage';

export { loadConfig };
export type { AppConfig };

/**
 * Cookie transport. COOKIE_SECURE=always forces Secure; never disables it;
 * auto (default) secures whenever the request arrives over https (directly or
 * behind a trusted proxy via x-forwarded-proto).
 */
export function cookieSecureFlag(cfg: AppConfig, req: { protocol: string } | null | undefined): boolean {
  if (cfg.cookieSecure === 'always') return true;
  if (cfg.cookieSecure === 'never') return false;
  return req?.protocol === 'https';
}
