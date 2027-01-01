import type { FastifyInstance, FastifyRequest } from 'fastify';
import { randomUUID } from 'node:crypto';
import { and, eq, ilike, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { buildAuthorizationUrl, exchangeCodeForIdentity, GoogleAuthError } from '../../adapters/google-oauth.js';
import { staffOtpAllowed, whatsappOtpAllowed, type Config } from '../../config/env.js';
import type { Database } from '../../db/client.js';
import { accountGoogleIdentities, driverApplications, merchantApplications, users } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { normalizeWhatsapp, openValue, sealValue } from '../../shared/security.js';
import { accessContext } from '../rbac/policy.js';
import { originForPortal, PORTAL_ROLE_CODES, portalKindOf, signInRoles } from '../../shared/portal-host.js';
import { passwordEnabled } from './password.js';
import { clearHintCookie, clearRefreshCookie, hintCookie, refreshCookie } from './cookies.js';
import { requireRecentVerification } from './elevation.js';
import type { createAuthService, Principal } from './service.js';

const STATE_PURPOSE = 'google-oauth-state';
const CALLBACK_PATH = '/api/v1/auth/google/callback';
const STATE_TTL_MS = 10 * 60 * 1000;
const STEP_UP_TTL_MS = 5 * 60 * 1000;
const RETURN_TO = /^#\/[A-Za-z0-9/_\-?=&.%]{0,200}$/;
/** Short-lived ticket carrying a verified-but-not-yet-linked Google identity across to the phone-number step
 * (Owner decision, 4 Okt 2026: Customer sign-in uses Google, but the Customer identity model is phone-first and
 * Google never supplies one). Same TTL and sealing mechanism as the OAuth state itself. */
const CUSTOMER_PENDING_PURPOSE = 'google-customer-pending';

type StatePayload =
  | { purpose: 'link'; userId: string; nonce: string; iat: number }
  | { purpose: 'login'; nonce: string; iat: number }
  | { purpose: 'customer-login'; nonce: string; iat: number }
  | { purpose: 'stepup'; userId: string; sessionId: string; returnTo: string; forgotPin: boolean; nonce: string; iat: number };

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

/** Any authenticated non-guest account that verified itself in the last minutes (self step-up). No RBAC permission is checked — linking a Google identity is a capability of owning the account, not a resource permission. */
async function requireVerifiedSelf(db: Database, p: Principal): Promise<string> {
  if (p.guest || !p.userId) throw new AppError(403, 'FORBIDDEN', 'Akun dengan sesi aktif diperlukan.');
  const context = await accessContext(db, p.userId, p.sessionId);
  requireRecentVerification(context);
  return p.userId;
}

type AuthService = ReturnType<typeof createAuthService>;

/**
 * Google sign-in for Driver and Admin. It never creates an account: a Google identity signs in either because it was
 * linked before, or because its verified email is the registered email of exactly one Owner/Ops/Finance/Driver account
 * (the first such login links it). The same Google login, forced to re-authenticate, also replaces the emailed step-up code.
 */
export function createGoogleAuthService(db: Database, config: Config, authService: AuthService, options: { fetcher?: typeof fetch } = {}) {
  const requireEnabled = (origin?: string) => {
    if (!config.google) throw new AppError(503, 'GOOGLE_DISABLED', 'Login Google belum diaktifkan di server ini.');
    // The cookie a sign-in sets is host-only, so Google must send the person back to the same portal host they started on.
    return origin ? { ...config.google, redirectUri: origin + CALLBACK_PATH } : config.google;
  };

  /** Stores the Google identity for an account resolved by its registered email; a different earlier Google account on the same account is replaced. */
  async function linkByEmail(userId: string, identity: { sub: string; email: string }, requestId: string): Promise<void> {
    await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'google-link:' + userId}))`);
      const [current] = await tx.select().from(accountGoogleIdentities).where(and(eq(accountGoogleIdentities.userId, userId), isNull(accountGoogleIdentities.revokedAt)));
      if (current?.googleSub === identity.sub) return;
      if (current) await tx.update(accountGoogleIdentities).set({ revokedAt: new Date() }).where(eq(accountGoogleIdentities.id, current.id));
      await tx.insert(accountGoogleIdentities).values({ userId, googleSub: identity.sub, email: identity.email });
      await writeAudit(tx, { correlationId: requestId, actorId: userId, action: 'auth.google.auto_linked', entityType: 'user', entityId: userId, before: current ? { email: current.email } : null, after: { email: identity.email }, metadata: { matched_by: 'registered_email' } });
    });
  }

  return {
    enabled: Boolean(config.google),
    staffOtpAllowed: staffOtpAllowed(config),

    /** The page a step-up came from, or null when the state is unreadable or belongs to another flow, so the route can send a failure back there without throwing. */
    stepUpPage(rawState: string): string | null {
      try { const state = readState(config, rawState); return state.purpose === 'stepup' ? state.returnTo : null; } catch { return null; }
    },

    /** Authenticated: starts a forced Google re-login that elevates the caller's own session when it succeeds. `forgotPin` travels along so the page can offer a new PIN on return. */
    async stepUpStart(p: Principal, input: { returnTo?: string | undefined; forgotPin: boolean }, origin?: string) {
      const cfg = requireEnabled(origin);
      if (p.guest || !p.userId) throw new AppError(403, 'FORBIDDEN', 'Akun dengan sesi aktif diperlukan.');
      await accessContext(db, p.userId, p.sessionId);
      const returnTo = input.returnTo && RETURN_TO.test(input.returnTo) ? input.returnTo : '';
      return { url: buildAuthorizationUrl(cfg, signState(config, { purpose: 'stepup', userId: p.userId, sessionId: p.sessionId, returnTo, forgotPin: input.forgotPin, nonce: randomUUID(), iat: Date.now() }), { reauth: true }) };
    },

    async status(p: Principal) {
      if (p.guest || !p.userId) throw new AppError(403, 'FORBIDDEN', 'Akun dengan sesi aktif diperlukan.');
      const [row] = await db.select().from(accountGoogleIdentities).where(and(eq(accountGoogleIdentities.userId, p.userId), isNull(accountGoogleIdentities.revokedAt)));
      return { linked: Boolean(row), email: row?.email ?? null };
    },

    /** Public: starts the "sign in with Google" flow from the login screen. */
    loginStart(origin?: string) {
      const cfg = requireEnabled(origin);
      return { url: buildAuthorizationUrl(cfg, signState(config, { purpose: 'login', nonce: randomUUID(), iat: Date.now() })) };
    },

    /** Public: starts Customer sign-in from the Marketplace Profil tab — a different purpose from staff `loginStart`
     * so the callback can auto-create a Customer identity instead of requiring a pre-existing, pre-approved account. */
    customerLoginStart(origin?: string) {
      const cfg = requireEnabled(origin);
      return { url: buildAuthorizationUrl(cfg, signState(config, { purpose: 'customer-login', nonce: randomUUID(), iat: Date.now() })) };
    },

    /** Opens the phone-step ticket `callback()` issued; throws a clear error when it is forged, malformed or too old. */
    openCustomerTicket(ticket: string): { sub: string; email: string } {
      const opened = openValue(ticket, config.tokenSecret, CUSTOMER_PENDING_PURPOSE);
      if (!opened) throw new AppError(400, 'INVALID_STATE', 'Tautan pendaftaran sudah tidak valid. Masuk dengan Google lagi.');
      let parsed: { sub: string; email: string; iat: number };
      try { parsed = JSON.parse(opened) as { sub: string; email: string; iat: number }; } catch { throw new AppError(400, 'INVALID_STATE', 'Tautan pendaftaran tidak valid.'); }
      if (Date.now() - parsed.iat > STATE_TTL_MS) throw new AppError(400, 'STATE_EXPIRED', 'Tautan pendaftaran sudah kedaluwarsa. Masuk dengan Google lagi.');
      return { sub: parsed.sub, email: parsed.email };
    },

    /** Sends the WhatsApp ownership code for the number typed in the phone step. Needs a valid ticket so the endpoint cannot be used as an open code sender. */
    async requestCustomerOtp(ticket: string, phone: string, requestId: string) {
      this.openCustomerTicket(ticket);
      if (await authService.phoneHasAccount(phone)) throw new AppError(409, 'IDENTITY_VERIFICATION_REQUIRED', 'Nomor WhatsApp ini sudah terdaftar. Masuk dengan kode WhatsApp ke nomor itu, bukan Google.');
      return authService.requestOtp(phone, requestId);
    },

    /** Verifies the ticket and the WhatsApp code, then finishes creating/linking the Customer identity. */
    async completeCustomerSignup(ticket: string, phone: string, name: string, otp: { challengeId: string; code: string }, requestId: string) {
      const identity = this.openCustomerTicket(ticket);
      return authService.completeCustomerSignup(identity, phone, name, otp, { name: 'Google sign-in', platform: 'web' }, requestId);
    },

    /** Requires a verification from the last minutes (self step-up): starts the "link my Google account" flow from Profil. */
    async linkStart(p: Principal, origin?: string) {
      const cfg = requireEnabled(origin);
      const userId = await requireVerifiedSelf(db, p);
      return { url: buildAuthorizationUrl(cfg, signState(config, { purpose: 'link', userId, nonce: randomUUID(), iat: Date.now() })) };
    },

    /** Handles Google's redirect back. `link` upserts the identity; `login` issues a session for an already-linked account, or fails clearly without creating one. */
    async callback(code: string, rawState: string, requestId: string, origin?: string, allowedRoles?: readonly string[] | null) {
      const cfg = requireEnabled(origin);
      const state = readState(config, rawState);
      let identity;
      try { identity = await exchangeCodeForIdentity(cfg, code, options.fetcher ? { fetcher: options.fetcher } : {}); }
      catch (error) { throw new AppError(502, 'PROVIDER_ERROR', error instanceof GoogleAuthError ? error.message : 'Google tidak dapat dihubungi.'); }

      if (state.purpose === 'stepup') {
        if (Date.now() - state.iat > STEP_UP_TTL_MS) throw new AppError(400, 'STATE_EXPIRED', 'Konfirmasi Google sudah kedaluwarsa. Coba lagi.');
        const [linked] = await db.select().from(accountGoogleIdentities).where(and(eq(accountGoogleIdentities.userId, state.userId), isNull(accountGoogleIdentities.revokedAt)));
        if (linked) {
          if (linked.googleSub !== identity.sub) throw new AppError(403, 'GOOGLE_MISMATCH', 'Akun Google ini berbeda dari akun yang tertaut ke akun Cak Ed Anda.');
        } else {
          const [owner] = await db.select({ email: users.email }).from(users).where(and(eq(users.id, state.userId), isNull(users.deletedAt)));
          if (!owner?.email || owner.email.toLowerCase() !== identity.email.toLowerCase()) throw new AppError(403, 'GOOGLE_MISMATCH', 'Akun Google ini berbeda dari email terdaftar akun Cak Ed Anda.');
          await linkByEmail(state.userId, identity, requestId);
        }
        await authService.elevateSession(state.userId, state.sessionId, requestId, 'GOOGLE');
        return { outcome: 'stepup' as const, returnTo: state.returnTo, forgotPin: state.forgotPin };
      }

      if (state.purpose === 'link') {
        const [existing] = await db.select().from(accountGoogleIdentities).where(and(eq(accountGoogleIdentities.googleSub, identity.sub), isNull(accountGoogleIdentities.revokedAt)));
        if (existing && existing.userId !== state.userId) throw new AppError(409, 'GOOGLE_ALREADY_LINKED', 'Akun Google ini sudah tertaut ke akun Cak Ed lain.');
        if (existing) await db.update(accountGoogleIdentities).set({ email: identity.email }).where(eq(accountGoogleIdentities.id, existing.id));
        else await db.insert(accountGoogleIdentities).values({ userId: state.userId, googleSub: identity.sub, email: identity.email });
        await writeAudit(db, { correlationId: requestId, actorId: state.userId, action: 'auth.google.linked', entityType: 'user', entityId: state.userId, after: { email: identity.email } });
        return { outcome: 'linked' as const };
      }

      if (state.purpose === 'customer-login') {
        const [row] = await db.select().from(accountGoogleIdentities).where(and(eq(accountGoogleIdentities.googleSub, identity.sub), isNull(accountGoogleIdentities.revokedAt)));
        if (row) {
          const result = await authService.loginAsCustomer(row.userId, { name: 'Google sign-in', platform: 'web' }, requestId);
          return { outcome: 'login' as const, result };
        }
        const found = await authService.findCustomerAccountByEmail(identity.email);
        if (found) {
          await linkByEmail(found.userId, identity, requestId);
          const result = await authService.loginAsCustomer(found.userId, { name: 'Google sign-in', platform: 'web' }, requestId);
          return { outcome: 'login' as const, result };
        }
        // Genuinely new, or an existing (e.g. Driver) account that has never completed a Customer phone step —
        // either way, the Customer identity model needs a WhatsApp number Google cannot supply.
        const ticket = sealValue(JSON.stringify({ sub: identity.sub, email: identity.email, iat: Date.now() }), config.tokenSecret, CUSTOMER_PENDING_PURPOSE);
        return { outcome: 'customer-needs-phone' as const, ticket };
      }

      const [row] = await db.select().from(accountGoogleIdentities).where(and(eq(accountGoogleIdentities.googleSub, identity.sub), isNull(accountGoogleIdentities.revokedAt)));
      let userId = row?.userId;
      if (!userId) {
        const registered = await authService.findRegisteredUserByEmail(identity.email);
        if (!registered) {
          // A common first login attempt: the applicant tries Google before Admin has approved them. Telling them
          // their application is still pending (instead of the generic "not registered") matches what they expect
          // to see, without querying anything they could not already infer from having applied with this email.
          const [pendingDriver] = await db.select({ id: driverApplications.id }).from(driverApplications).where(and(ilike(driverApplications.email, identity.email), inArray(driverApplications.status, ['PENDING', 'INTERVIEW'])));
          if (pendingDriver) throw new AppError(403, 'APPLICATION_PENDING', 'Pendaftaran Anda sebagai Driver sedang diverifikasi Admin. Anda dapat masuk setelah disetujui.');
          const [pendingMerchant] = await db.select({ id: merchantApplications.id }).from(merchantApplications).where(and(ilike(merchantApplications.email, identity.email), eq(merchantApplications.status, 'PENDING')));
          if (pendingMerchant) throw new AppError(403, 'APPLICATION_PENDING', 'Pendaftaran Merchant Anda sedang diverifikasi Admin. Anda dapat masuk setelah disetujui.');
          throw new AppError(403, 'GOOGLE_NOT_REGISTERED', 'Akun Google ini belum terdaftar di Cak Ed. Gunakan akun Google dengan email yang didaftarkan ke Admin.');
        }
        await linkByEmail(registered, identity, requestId);
        userId = registered;
      }
      const result = await authService.loginAsUser(userId, { name: 'Google sign-in', platform: 'web' }, requestId, allowedRoles);
      return { outcome: 'login' as const, result };
    },

    /** Requires a verification from the last minutes. Soft-revokes the link so a login attempt with the same Google account is rejected again afterwards. */
    async unlink(p: Principal, requestId: string) {
      const userId = await requireVerifiedSelf(db, p);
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

/** How WhatsApp can be used to sign in right now: a code we send (`code*`), or a message the person sends us (`inbound*`, see wa-login.ts). */
export type WhatsappWays = { codeOn(): Promise<boolean>; codeDelivers(): Promise<boolean>; inboundOn(): Promise<boolean>; inboundShown(): Promise<boolean> };

export function registerGoogleAuthRoutes(app: FastifyInstance, service: GoogleAuthService, config: Config, authenticate: Authenticate, whatsapp: WhatsappWays = { codeOn: async () => whatsappOtpAllowed(config), codeDelivers: async () => true, inboundOn: async () => false, inboundShown: async () => false }): void {
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  const limit = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } };
  const secureCookie = config.nodeEnv === 'production';
  const portalOrigins = (config.corsOrigins?.length ? config.corsOrigins : [config.allowedOrigin]).map((origin) => origin.replace(/\/+$/, ''));
  /** The configured portal origin this request came in on, or undefined (falls back to GOOGLE_REDIRECT_URI). Host only, never a client-supplied URL. */
  const originOf = (request: FastifyRequest): string | undefined => {
    const host = (request.headers.host ?? '').toLowerCase();
    return portalOrigins.find((origin) => new URL(origin).host.toLowerCase() === host);
  };
  const portalInfo = (request: FastifyRequest) => {
    const kind = portalKindOf(config, request.headers.host);
    return {
      kind, sign_in_roles: signInRoles(config, kind) ?? PORTAL_ROLE_CODES,
      app_origin: originForPortal(config, 'app') ?? null, admin_origin: originForPortal(config, 'admin') ?? null,
      driver_origin: originForPortal(config, 'driver') ?? null, merchant_origin: originForPortal(config, 'merchant') ?? null,
    };
  };
  const callbackQuery = z.object({ code: z.string().min(1).optional(), state: z.string().min(1), error: z.string().optional() });
  // Mirrors app.ts's own `phone` schema (not imported from there to avoid a circular app.ts <-> google.ts dependency).
  const phone = z.string().min(8).max(30).transform(normalizeWhatsapp).pipe(z.string().regex(/^\+[1-9]\d{7,14}$/));
  const customerCompleteSchema = z.object({ ticket: z.string().min(10), whatsapp_number: phone, name: z.string().trim().min(1).max(120), challenge_id: z.string().uuid(), otp: z.string().regex(/^\d{6}$/) }).strict();
  const customerOtpRequestSchema = z.object({ ticket: z.string().min(10), whatsapp_number: phone }).strict();

  // A way in that would fail is not offered: the page hides what is false here (Cak Ed, 1 Jan 2027).
  app.get('/api/v1/auth/capabilities', async (request) => {
    const portal = portalInfo(request);
    const inbound = await whatsapp.inboundOn();
    const staffPortal = portal.kind === 'admin' || portal.kind === 'driver';
    return envelope(request, {
      google_login: service.enabled, email_login: Boolean(config.email), staff_otp_login: service.staffOtpAllowed, password_login: passwordEnabled(config),
      whatsapp_otp: !inbound && (await whatsapp.codeOn()) && (await whatsapp.codeDelivers()),
      whatsapp_login: { on: inbound, shown: inbound && !staffPortal && (await whatsapp.inboundShown()) },
      portal,
    });
  });

  app.get('/api/v1/auth/google/login/start', limit, async (request, reply) => reply.redirect(service.loginStart(originOf(request)).url));
  app.get('/api/v1/auth/google/customer/login/start', limit, async (request, reply) => reply.redirect(service.customerLoginStart(originOf(request)).url));

  app.post('/api/v1/auth/google/customer/otp/request', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (request, reply) => {
    if (!(await whatsapp.codeOn())) throw new AppError(503, 'WHATSAPP_OTP_FROZEN', 'Verifikasi kode WhatsApp sedang dinonaktifkan sementara.');
    const input = customerOtpRequestSchema.parse(request.body);
    return reply.code(202).send(envelope(request, await service.requestCustomerOtp(input.ticket, input.whatsapp_number, request.id)));
  });

  app.post('/api/v1/auth/google/customer/complete', limit, async (request, reply) => {
    const input = customerCompleteSchema.parse(request.body);
    const outcome = await service.completeCustomerSignup(input.ticket, input.whatsapp_number, input.name, { challengeId: input.challenge_id, code: input.otp }, request.id);
    if (outcome.refresh) reply.header('set-cookie', [refreshCookie(outcome.refresh.token, outcome.refresh.max_age_seconds, secureCookie), hintCookie(outcome.refresh.max_age_seconds, secureCookie)]);
    return envelope(request, outcome);
  });

  // A plain link click cannot carry the Bearer access token, so linking (unlike the public login/start) is a normal
  // authenticated JSON call: the page fetches the URL first, then navigates itself to Google with window.location.
  app.get('/api/v1/auth/google/link/start', limit, async (request) => envelope(request, await service.linkStart(await authenticate(request), originOf(request))));

  app.get('/api/v1/auth/google/step-up/start', limit, async (request) => {
    const q = z.object({ return_to: z.string().max(220).optional(), forgot_pin: z.literal('1').optional() }).parse(request.query);
    return envelope(request, await service.stepUpStart(await authenticate(request), { returnTo: q.return_to, forgotPin: q.forgot_pin === '1' }, originOf(request)));
  });

  app.get('/api/v1/auth/google/callback', limit, async (request, reply) => {
    const q = callbackQuery.parse(request.query);
    // A failed step-up must not sign the person out: they are still logged in, so the page they came from just reports it.
    const stepUpPage = service.stepUpPage(q.state);
    if (q.error || !q.code) return reply.redirect(stepUpPage === null ? '/?error=google_denied' : '/?stepup_error=google_denied' + stepUpPage);
    try {
      const outcome = await service.callback(q.code, q.state, request.id, originOf(request), signInRoles(config, portalKindOf(config, request.headers.host)));
      if (outcome.outcome === 'stepup') return reply.redirect('/?stepup=ok' + (outcome.forgotPin ? '&forgot_pin=1' : '') + outcome.returnTo);
      if (outcome.outcome === 'linked') return reply.redirect('/');
      if (outcome.outcome === 'customer-needs-phone') return reply.redirect('/?customer_signup=' + encodeURIComponent(outcome.ticket));
      const { refresh } = outcome.result;
      // The access token itself never rides the redirect: the refresh cookie set here is exchanged for one by the
      // page's normal bootstrap (restoreSession -> POST /auth/refresh), the same path a reloaded tab already uses.
      if (refresh) reply.header('set-cookie', [refreshCookie(refresh.token, refresh.max_age_seconds, secureCookie), hintCookie(refresh.max_age_seconds, secureCookie)]);
      return reply.redirect('/');
    } catch (error) {
      const code = error instanceof AppError ? error.code : 'GOOGLE_ERROR';
      if (stepUpPage !== null) return reply.redirect('/?stepup_error=' + encodeURIComponent(code) + stepUpPage);
      reply.header('set-cookie', [clearRefreshCookie(secureCookie), clearHintCookie(secureCookie)]);
      return reply.redirect('/?error=' + encodeURIComponent(code));
    }
  });

  app.get('/api/v1/auth/google/status', async (request) => envelope(request, await service.status(await authenticate(request))));
  app.delete('/api/v1/auth/google', limit, async (request) => envelope(request, await service.unlink(await authenticate(request), request.id)));
}
