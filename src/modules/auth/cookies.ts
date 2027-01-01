export const REFRESH_COOKIE = 'ce_rt';
/** The cookie is only ever sent to the auth endpoints, never to the rest of the API. */
const COOKIE_PATH = '/api/v1/auth';

export function readCookie(header: string | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index > 0 && part.slice(0, index).trim() === name) return decodeURIComponent(part.slice(index + 1).trim());
  }
  return null;
}

const attributes = (secure: boolean) => 'Path=' + COOKIE_PATH + '; HttpOnly; SameSite=Strict' + (secure ? '; Secure' : '');

export const refreshCookie = (value: string, maxAgeSeconds: number, secure: boolean): string => REFRESH_COOKIE + '=' + encodeURIComponent(value) + '; Max-Age=' + maxAgeSeconds + '; ' + attributes(secure);
export const clearRefreshCookie = (secure: boolean): string => REFRESH_COOKIE + '=; Max-Age=0; ' + attributes(secure);

/**
 * A readable companion flag ("a refresh cookie probably exists") so the page only calls /auth/refresh when it can succeed.
 * It carries no secret: without the httpOnly cookie it grants nothing.
 */
export const HINT_COOKIE = 'ce_s';
const hintAttributes = (secure: boolean) => 'Path=/; SameSite=Strict' + (secure ? '; Secure' : '');
export const hintCookie = (maxAgeSeconds: number, secure: boolean): string => HINT_COOKIE + '=1; Max-Age=' + maxAgeSeconds + '; ' + hintAttributes(secure);
export const clearHintCookie = (secure: boolean): string => HINT_COOKIE + '=; Max-Age=0; ' + hintAttributes(secure);

/** Ties a reversed WhatsApp sign-in (wa-login.ts) to the browser that asked for the code. Out of reach of scripts, like the refresh cookie. */
export const WA_LOGIN_COOKIE = 'ce_wl';
export const waLoginCookie = (value: string, secure: boolean): string => WA_LOGIN_COOKIE + '=' + value + '; Max-Age=900; ' + attributes(secure);
