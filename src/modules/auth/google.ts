import type { FastifyInstance, FastifyRequest } from 'fastify';
import { randomUUID } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { buildAuthorizationUrl, exchangeCodeForIdentity, GoogleAuthError } from '../../adapters/google-oauth.js';
import type { Config } from '../../config/env.js';
import type { Database } from '../../db/client.js';
import { accountGoogleIdentities } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { openValue, sealValue } from '../../shared/security.js';
import { accessContext } from '../rbac/policy.js';
import { clearHintCookie, clearRefreshCookie, hintCookie, refreshCookie } from './cookies.js';
import type { createAuthService, Principal } from './service.js';

const STATE_PURPOSE = 'google-oauth-state';
const STATE_TTL_MS = 10 * 60 * 1000;

type StatePayload = { purpose: 'link'; userId: string; nonce: string; iat: number } | { purpose: 'login'; nonce: string; iat: number };

function signState(config: Config, payload: StatePayload): string {
  return sealValue(JSON.stringify(payload), config.tokenSecret, STATE_PURPOSE);
}
function readState(config: Config, raw: string): StatePayload {
  const opened = openValue(raw, config.tokenSecret, STATE_PURPOSE);
  if (!opened) throw new AppError(400, 'INVALID_STATE', 'Tautan masuk Google tidak valid, sudah dipakai, atau kedaluwarsa. Coba lagi.');
  let parsed: StatePayload;
  try { parsed = JSON.parse(opened) as StatePayload; } catch { throw new AppError(400, 'INVALID_STATE', 'Tautan masuk Google tidak valid.'); }
  if (Date.now() - parsed.iat > STATE_TTL_MS) throw new AppError(400, 'STATE_EXPIRED', 'Tautan masuk Google sudah kedaluwarsa. Coba lagi.');
  return parsed;
}

/** Any authenticated non-guest account, with a currently-elevated session (self step-up). No RBAC permission is checked — linking a Google identity is a capability of owning the account, not a resource permission. */
async function requireElevatedSelf(db: Database, p: Principal): Promise<string> {
  if (p.guest || !p.userId) throw new AppError(403, 'FORBIDDEN', 'Akun dengan sesi aktif diperlukan.');
  const context = await accessContext(db, p.userId, p.sessionId);
  if (context.verificationLevel !== 'ELEVATED') throw new AppError(403, 'ELEVATION_REQUIRED', 'Verifikasi tambahan yang masih berlaku diperlukan.');
  return p.userId;
}

type AuthService = ReturnType<typeof createAuthService>;

/**
 * Google as a backup sign-in path. Phone number stays the primary identity: Google can only authenticate into an
 * account that already linked it from Profil — a callback for an unlinked Google account never creates one.
 */
export function createGoogleAuthService(db: Database, config: Config, authService: AuthService, options: { fetcher?: typeof fetch } = {}) {
  const requireEnabled = () => { if (!config.google) throw new AppError(503, 'GOOGLE_DISABLED', 'Login Google belum diaktifkan di server ini.'); return config.google; };

  return {
    enabled: Boolean(config.google),

    async status(p: Principal) {
      if (p.guest || !p.userId) throw new AppError(403, 'FORBIDDEN', 'Akun dengan sesi aktif diperlukan.');
      const [row] = await db.select().from(accountGoogleIdentities).where(and(eq(accountGoogleIdentities.userId, p.userId), isNull(accountGoogleIdentities.revokedAt)));
      return { linked: Boolean(row), email: row?.email ?? null };
    },

    /** Public: starts the "sign in with Google" flow from the login screen. */
    loginStart() {
      const cfg = requireEnabled();
      return { url: buildAuthorizationUrl(cfg, signState(config, { purpose: 'login', nonce: randomUUID(), iat: Date.now() })) };
    },

    /** Requires an elevated session (self step-up): starts the "link my Google account" flow from Profil. */
    async linkStart(p: Principal) {
      const cfg = requireEnabled();
      const userId = await requireElevatedSelf(db, p);
      return { url: buildAuthorizationUrl(cfg, signState(config, { purpose: 'link', userId, nonce: randomUUID(), iat: Date.now() })) };
    },

    /** Handles Google's redirect back. `link` upserts the identity; `login` issues a session for an already-linked account, or fails clearly without creating one. */
    async callback(code: string, rawState: string, requestId: string) {
      const cfg = requireEnabled();
      const state = readState(config, rawState);
      let identity;
      try { identity = await exchangeCodeForIdentity(cfg, code, options.fetcher ? { fetcher: options.fetcher } : {}); }
      catch (error) { throw new AppError(502, 'PROVIDER_ERROR', error instanceof GoogleAuthError ? error.message : 'Google tidak dapat dihubungi.'); }

      if (state.purpose === 'link') {
        const [existing] = await db.select().from(accountGoogleIdentities).where(and(eq(accountGoogleIdentities.googleSub, identity.sub), isNull(accountGoogleIdentities.revokedAt)));
        if (existing && existing.userId !== state.userId) throw new AppError(409, 'GOOGLE_ALREADY_LINKED', 'Akun Google ini sudah tertaut ke akun Cak Ed lain.');
        if (existing) await db.update(accountGoogleIdentities).set({ email: identity.email }).where(eq(accountGoogleIdentities.id, existing.id));
        else await db.insert(accountGoogleIdentities).values({ userId: state.userId, googleSub: identity.sub, email: identity.email });
        await writeAudit(db, { correlationId: requestId, actorId: state.userId, action: 'auth.google.linked', entityType: 'user', entityId: state.userId, after: { email: identity.email } });
        return { outcome: 'linked' as const };
      }

      const [row] = await db.select().from(accountGoogleIdentities).where(and(eq(accountGoogleIdentities.googleSub, identity.sub), isNull(accountGoogleIdentities.revokedAt)));
      if (!row) throw new AppError(404, 'GOOGLE_NOT_LINKED', 'Akun Google ini belum ditautkan ke Cak Ed. Masuk dengan WhatsApp, lalu hubungkan di Profil.');
      const result = await authService.loginAsUser(row.userId, { name: 'Google sign-in', platform: 'web' }, requestId);
      return { outcome: 'login' as const, result };
    },

    /** Requires an elevated session. Soft-revokes the link so a login attempt with the same Google account is rejected again afterwards. */
    async unlink(p: Principal, requestId: string) {
      const userId = await requireElevatedSelf(db, p);
      const [row] = await db.select().from(accountGoogleIdentities).where(and(eq(accountGoogleIdentities.userId, userId), isNull(accountGoogleIdentities.revokedAt)));
      if (!row) throw new AppError(404, 'NOT_FOUND', 'Akun Google belum tertaut.');
      await db.update(accountGoogleIdentities).set({ revokedAt: new Date() }).where(eq(accountGoogleIdentities.id, row.id));
      await writeAudit(db, { correlationId: requestId, actorId: userId, action: 'auth.google.unlinked', entityType: 'user', entityId: userId, before: { email: row.email } });
      return { linked: false, email: null };
    },
  };
}

export type GoogleAuthService = ReturnType<typeof createGoogleAuthService>;
type Authenticate = (request: FastifyRequest) => Promise<Principal>;

export function registerGoogleAuthRoutes(app: FastifyInstance, service: GoogleAuthService, config: Config, authenticate: Authenticate): void {
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  const limit = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } };
  const secureCookie = config.nodeEnv === 'production';
  const callbackQuery = z.object({ code: z.string().min(1).optional(), state: z.string().min(1), error: z.string().optional() });

  app.get('/api/v1/auth/capabilities', async (request) => envelope(request, { google_login: service.enabled, email_login: Boolean(config.email) }));

  app.get('/api/v1/auth/google/login/start', limit, async (_request, reply) => reply.redirect(service.loginStart().url));

  // A plain link click cannot carry the Bearer access token, so linking (unlike the public login/start) is a normal
  // authenticated JSON call: the page fetches the URL first, then navigates itself to Google with window.location.
  app.get('/api/v1/auth/google/link/start', limit, async (request) => envelope(request, await service.linkStart(await authenticate(request))));

  app.get('/api/v1/auth/google/callback', limit, async (request, reply) => {
    const q = callbackQuery.parse(request.query);
    if (q.error || !q.code) return reply.redirect('/login?error=google_denied');
    try {
      const outcome = await service.callback(q.code, q.state, request.id);
      if (outcome.outcome === 'linked') return reply.redirect('/');
      const { refresh } = outcome.result;
      // The access token itself never rides the redirect: the refresh cookie set here is exchanged for one by the
      // page's normal bootstrap (restoreSession -> POST /auth/refresh), the same path a reloaded tab already uses.
      if (refresh) reply.header('set-cookie', [refreshCookie(refresh.token, refresh.max_age_seconds, secureCookie), hintCookie(refresh.max_age_seconds, secureCookie)]);
      return reply.redirect('/');
    } catch (error) {
      reply.header('set-cookie', [clearRefreshCookie(secureCookie), clearHintCookie(secureCookie)]);
      const code = error instanceof AppError ? error.code : 'GOOGLE_ERROR';
      return reply.redirect('/login?error=' + encodeURIComponent(code));
    }
  });

  app.get('/api/v1/auth/google/status', async (request) => envelope(request, await service.status(await authenticate(request))));
  app.delete('/api/v1/auth/google', limit, async (request) => envelope(request, await service.unlink(await authenticate(request), request.id)));
}
