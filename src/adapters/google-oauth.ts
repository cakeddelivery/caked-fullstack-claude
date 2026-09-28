/** Google OAuth 2.0 / OpenID Connect, hand-rolled fetch calls (no SDK) to match the style of messaging.ts / otp-provider.ts. */

export type GoogleOauthConfig = { clientId: string; clientSecret: string; redirectUri: string };

export class GoogleAuthError extends Error {
  constructor(readonly code: 'PROVIDER_ERROR' | 'TIMEOUT' | 'INVALID_GRANT' | 'EMAIL_NOT_VERIFIED', message: string) { super(message); }
}

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const USERINFO_URL = 'https://openidconnect.googleapis.com/v1/userinfo';

/** `state` is an opaque, caller-signed string (HMAC) — this module never inspects it. */
export function buildAuthorizationUrl(config: GoogleOauthConfig, state: string, options: { reauth?: boolean } = {}): string {
  const params = new URLSearchParams({
    client_id: config.clientId, redirect_uri: config.redirectUri, response_type: 'code',
    scope: 'openid email', state, prompt: options.reauth ? 'login' : 'select_account', access_type: 'online',
    ...(options.reauth ? { max_age: '0' } : {}),
  });
  return AUTH_URL + '?' + params.toString();
}

export type GoogleUserinfo = { sub: string; email: string; emailVerified: boolean };

async function timedFetch(fetcher: typeof fetch, url: string, init: RequestInit): Promise<Response> {
  try { return await fetcher(url, { ...init, signal: AbortSignal.timeout(15_000) }); }
  catch (error) { throw new GoogleAuthError(error instanceof DOMException && error.name === 'TimeoutError' ? 'TIMEOUT' : 'PROVIDER_ERROR', 'Google tidak dapat dihubungi.'); }
}

/** Exchanges an authorization code for an access token, then fetches the account's userinfo in one step. Never returns Google's tokens to the caller — only the identity fields needed to link/authenticate. */
export async function exchangeCodeForIdentity(config: GoogleOauthConfig, code: string, options: { fetcher?: typeof fetch } = {}): Promise<GoogleUserinfo> {
  const fetcher = options.fetcher ?? fetch;
  const tokenResponse = await timedFetch(fetcher, TOKEN_URL, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code, client_id: config.clientId, client_secret: config.clientSecret, redirect_uri: config.redirectUri, grant_type: 'authorization_code' }).toString(),
  });
  if (!tokenResponse.ok) throw new GoogleAuthError(tokenResponse.status === 400 ? 'INVALID_GRANT' : 'PROVIDER_ERROR', 'Google menolak kode otorisasi.');
  const tokenBody = (await tokenResponse.json().catch(() => null)) as { access_token?: unknown } | null;
  if (!tokenBody || typeof tokenBody.access_token !== 'string') throw new GoogleAuthError('PROVIDER_ERROR', 'Google tidak mengembalikan access token.');

  const infoResponse = await timedFetch(fetcher, USERINFO_URL, { headers: { authorization: `Bearer ${tokenBody.access_token}` } });
  if (!infoResponse.ok) throw new GoogleAuthError('PROVIDER_ERROR', 'Google menolak permintaan userinfo.');
  const info = (await infoResponse.json().catch(() => null)) as { sub?: unknown; email?: unknown; email_verified?: unknown } | null;
  if (!info || typeof info.sub !== 'string' || typeof info.email !== 'string') throw new GoogleAuthError('PROVIDER_ERROR', 'Respons userinfo Google tidak lengkap.');
  if (info.email_verified !== true) throw new GoogleAuthError('EMAIL_NOT_VERIFIED', 'Email Google belum terverifikasi.');
  return { sub: info.sub, email: info.email, emailVerified: true };
}
