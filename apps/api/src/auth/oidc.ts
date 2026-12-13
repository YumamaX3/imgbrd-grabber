/**
 * Optional OIDC: only when OIDC_ISSUER + OIDC_CLIENT_ID are set does the
 * provider exist at all. Discovery reads the issuer's well-known document;
 * the PKCE authorization-code flow is implemented in startLogin/completeLogin.
 * When unconfigured every entry point answers UNSUPPORTED honestly.
 */
import { createHash, randomBytes } from 'node:crypto';
import { AppError } from '@grabber/shared';
import type { AppConfig } from '../config.js';

export interface OidcConfig {
  issuer: string;
  clientId: string;
  clientSecret: string | null;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  userinfoEndpoint: string | null;
  jwksUri: string | null;
}

export function oidcEnabled(cfg: AppConfig): boolean {
  return Boolean(cfg.oidcIssuer && cfg.oidcClientId);
}

async function discover(issuer: string): Promise<OidcConfig> {
  const res = await fetch(`${issuer.replace(/\/+$/, '')}/.well-known/openid-configuration`);
  if (!res.ok) throw new AppError('UPSTREAM', `OIDC discovery failed (${res.status})`);
  const doc = (await res.json()) as Record<string, unknown>;
  const str = (k: string): string => {
    const v = doc[k];
    if (typeof v !== 'string' || !v) throw new AppError('UPSTREAM', `OIDC discovery missing ${k}`);
    return v;
  };
  return {
    issuer,
    clientId: '',
    clientSecret: null,
    authorizationEndpoint: str('authorization_endpoint'),
    tokenEndpoint: str('token_endpoint'),
    userinfoEndpoint: typeof doc.userinfo_endpoint === 'string' ? doc.userinfo_endpoint : null,
    jwksUri: typeof doc.jwks_uri === 'string' ? doc.jwks_uri : null,
  };
}

function base64urlSha256(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('base64url');
}

/** Build the authorize redirect URL (PKCE S256). Throws UNSUPPORTED when unset. */
export async function startLogin(
  cfg: AppConfig,
  opts: { redirectUri: string; scopes?: string[] },
): Promise<{ url: string; codeVerifier: string; state: string }> {
  if (!oidcEnabled(cfg)) throw new AppError('UNSUPPORTED', 'OIDC is not configured');
  const discovered = await discover(cfg.oidcIssuer!);
  const codeVerifier = randomBytes(32).toString('base64url');
  const state = randomBytes(16).toString('base64url');
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: cfg.oidcClientId!,
    redirect_uri: opts.redirectUri,
    scope: (opts.scopes ?? ['openid', 'profile', 'email']).join(' '),
    state,
    code_challenge: base64urlSha256(codeVerifier),
    code_challenge_method: 'S256',
  });
  return { url: `${discovered.authorizationEndpoint}?${params.toString()}`, codeVerifier, state };
}

/** Exchange the code for tokens (PKCE). Returns the raw token response. */
export async function completeLogin(
  cfg: AppConfig,
  opts: { code: string; codeVerifier: string; redirectUri: string },
): Promise<Record<string, unknown>> {
  if (!oidcEnabled(cfg)) throw new AppError('UNSUPPORTED', 'OIDC is not configured');
  const discovered = await discover(cfg.oidcIssuer!);
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code: opts.code,
    redirect_uri: opts.redirectUri,
    code_verifier: opts.codeVerifier,
    client_id: cfg.oidcClientId!,
  });
  if (cfg.oidcClientSecret) body.set('client_secret', cfg.oidcClientSecret);
  const res = await fetch(discovered.tokenEndpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  if (!res.ok) throw new AppError('UPSTREAM', `OIDC token exchange failed (${res.status})`);
  return (await res.json()) as Record<string, unknown>;
}
