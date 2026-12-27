import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, eq, isNull, lte, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Config } from '../../config/env.js';
import type { Database } from '../../db/client.js';
import { drivers, userPasswords } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { hashSecret, verifySecret } from '../../shared/security.js';
import { accessContext } from '../rbac/policy.js';
import { portalKindOf, signInRoles } from '../../shared/portal-host.js';
import { clearRefreshCookie, hintCookie, refreshCookie } from './cookies.js';
import { requireRecentVerification } from './elevation.js';
import type { createAuthService, Principal } from './service.js';

const MAX_FAILED_ATTEMPTS = 5;
const LOCK_MS = 15 * 60_000;
const MIN_LENGTH = 8;
const PORTAL_ROLES = ['OWNER', 'OPS_ADMIN', 'HRD', 'FINANCE_ADMIN', 'DRIVER', 'MERCHANT'];

type AuthService = ReturnType<typeof createAuthService>;
const invalidCredentials = () => new AppError(401, 'INVALID_CREDENTIALS', 'Email, username, atau kata sandi salah.');
/** The same mistake by someone already signed in. Not a 401: the portals read that as an ended session, repeat the request (a second try gone) and sign the person out. */
const wrongPassword = () => new AppError(422, 'INVALID_CREDENTIALS', 'Kata sandi salah.');
const locked = () => new AppError(429, 'RATE_LIMITED', 'Terlalu banyak percobaan. Coba lagi dalam 15 menit atau masuk dengan Google.');
// A fixed, valid-format hash so an unknown email costs the same as a wrong password.
const DECOY = 'aa'.repeat(16) + ':' + 'bb'.repeat(64);

export const passwordEnabled = (config: Config): boolean => config.passwordLoginEnabled !== false;

/**
 * Username-and-password sign-in, the fallback for when Google is unavailable. The username is the account's registered
 * email; the person sets their own password from Profil after a Google (or password) re-verification. Five wrong
 * attempts lock the account for 15 minutes, and unknown emails answer exactly like wrong passwords.
 */
export function createPasswordAuthService(db: Database, config: Config, authService: AuthService) {
  const requireEnabled = () => { if (!passwordEnabled(config)) throw new AppError(503, 'PASSWORD_LOGIN_DISABLED', 'Masuk dengan kata sandi tidak diaktifkan di server ini.'); };

  /** Checks a password for an account with lockout bookkeeping; throws `wrong` or the shared locked error. */
  async function check(userId: string, password: string, requestId: string, wrong = wrongPassword): Promise<void> {
    const now = new Date();
    const until = new Date(now.getTime() + LOCK_MS);
    const fifth = sql`${userPasswords.failedAttempts} + 1 >= ${MAX_FAILED_ATTEMPTS}`;
    // The try is counted BEFORE the password is looked at, in one statement: guesses sent at the same moment each use up one of the five
    // (audit 27 Des 2026, N35). A right password gives the count back.
    const [counted] = await db.update(userPasswords).set({
      failedAttempts: sql`case when ${fifth} then 0 else ${userPasswords.failedAttempts} + 1 end`,
      lockedUntil: sql`case when ${fifth} then ${until.toISOString()}::timestamptz else null end`,
    }).where(and(eq(userPasswords.userId, userId), or(isNull(userPasswords.lockedUntil), lte(userPasswords.lockedUntil, now)))).returning();
    const [row] = counted ? [counted] : await db.select().from(userPasswords).where(eq(userPasswords.userId, userId));
    if (row && !counted) throw locked();
    const valid = await verifySecret(password, row?.passwordHash ?? DECOY);
    if (row && valid) {
      await db.update(userPasswords).set({ failedAttempts: 0, lockedUntil: null }).where(eq(userPasswords.userId, userId));
      return;
    }
    if (row) await writeAudit(db, { correlationId: requestId, actorId: userId, action: row.lockedUntil ? 'auth.password.locked' : 'auth.password.failed', entityType: 'user', entityId: userId });
    throw wrong();
  }

  async function requirePortalAccount(p: Principal) {
    if (p.guest || !p.userId) throw new AppError(403, 'FORBIDDEN', 'Akun dengan sesi aktif diperlukan.');
    const context = await accessContext(db, p.userId, p.sessionId);
    if (!context.assignments.some(({ role }) => PORTAL_ROLES.includes(role.code))) throw new AppError(403, 'FORBIDDEN', 'Kata sandi hanya untuk akun portal mitra.');
    return context;
  }

  return {
    enabled: passwordEnabled(config),

    async status(p: Principal) {
      const context = await requirePortalAccount(p);
      const [row] = await db.select({ userId: userPasswords.userId }).from(userPasswords).where(eq(userPasswords.userId, context.user.id));
      const [driver] = await db.select({ username: drivers.username }).from(drivers).where(and(eq(drivers.userId, context.user.id), isNull(drivers.deletedAt)));
      return { has_password: Boolean(row), username: context.user.email, nama_stay: driver?.username ?? null, whatsapp_number: context.user.whatsappNumber };
    },

    async login(identifier: string, password: string, device: { name: string; platform: string }, requestId: string, allowedRoles?: readonly string[] | null) {
      requireEnabled();
      const userId = await authService.findRegisteredUserByIdentifier(identifier);
      if (!userId) { await verifySecret(password, DECOY); throw invalidCredentials(); }
      await check(userId, password, requestId, invalidCredentials);
      const result = await authService.loginAsUser(userId, device, requestId, allowedRoles);
      await writeAudit(db, { correlationId: requestId, actorId: userId, action: 'auth.password.login', entityType: 'user', entityId: userId });
      return result;
    },

    /** Sets or replaces the caller's password. Needs a verification from the last minutes, and the current password when one exists. */
    async set(p: Principal, input: { new_password: string; current_password?: string | undefined }, requestId: string) {
      requireEnabled();
      const context = await requirePortalAccount(p);
      requireRecentVerification(context);
      const username = context.user.email;
      if (!username) throw new AppError(422, 'EMAIL_REQUIRED', 'Akun ini belum punya email terdaftar sebagai nama pengguna.');
      const lowered = input.new_password.toLowerCase();
      if (lowered === username.toLowerCase() || lowered === context.user.whatsappNumber || input.new_password.replace(/\D/g, '') === context.user.whatsappNumber.replace(/\D/g, '')) throw new AppError(422, 'PASSWORD_TOO_WEAK', 'Kata sandi tidak boleh sama dengan email atau nomor WhatsApp.');
      const [existing] = await db.select({ userId: userPasswords.userId }).from(userPasswords).where(eq(userPasswords.userId, context.user.id));
      if (existing) {
        if (!input.current_password) throw new AppError(422, 'CURRENT_PASSWORD_REQUIRED', 'Isi kata sandi saat ini, atau hapus kata sandi lebih dulu bila lupa.');
        await check(context.user.id, input.current_password, requestId);
      }
      const passwordHash = await hashSecret(input.new_password);
      const now = new Date();
      await db.insert(userPasswords).values({ userId: context.user.id, passwordHash, updatedAt: now }).onConflictDoUpdate({ target: userPasswords.userId, set: { passwordHash, mustChange: false, failedAttempts: 0, lockedUntil: null, updatedAt: now } });
      await writeAudit(db, { correlationId: requestId, actorId: context.user.id, action: existing ? 'auth.password.changed' : 'auth.password.set', entityType: 'user', entityId: context.user.id });
      return { has_password: true };
    },

    /**
     * Forced change of the shared starting password (Owner, 8 Nov 2026). No elevated session needed: the caller proves they know the
     * current password, which is checked with the normal lockout bookkeeping. Only works while the account is flagged must_change.
     */
    async firstChange(p: Principal, input: { current_password: string; new_password: string }, requestId: string) {
      requireEnabled();
      const context = await requirePortalAccount(p);
      const [row] = await db.select({ mustChange: userPasswords.mustChange }).from(userPasswords).where(eq(userPasswords.userId, context.user.id));
      if (!row?.mustChange) throw new AppError(409, 'PASSWORD_CHANGE_NOT_REQUIRED', 'Kata sandi akun ini tidak perlu diganti paksa.');
      await check(context.user.id, input.current_password, requestId);
      if (input.new_password === input.current_password) throw new AppError(422, 'PASSWORD_TOO_WEAK', 'Kata sandi baru harus berbeda dari kata sandi awal.');
      const lowered = input.new_password.toLowerCase();
      if (lowered === (context.user.email ?? '').toLowerCase() || input.new_password.replace(/\D/g, '') === context.user.whatsappNumber.replace(/\D/g, '')) throw new AppError(422, 'PASSWORD_TOO_WEAK', 'Kata sandi tidak boleh sama dengan email atau nomor WhatsApp.');
      const now = new Date();
      await db.update(userPasswords).set({ passwordHash: await hashSecret(input.new_password), mustChange: false, failedAttempts: 0, lockedUntil: null, updatedAt: now }).where(eq(userPasswords.userId, context.user.id));
      await writeAudit(db, { correlationId: requestId, actorId: context.user.id, action: 'auth.password.first_changed', entityType: 'user', entityId: context.user.id });
      return { must_change_password: false };
    },

    /** For someone who forgot the password: needs a verification from the last minutes, then they can set a new one. */
    async remove(p: Principal, requestId: string) {
      const context = await requirePortalAccount(p);
      requireRecentVerification(context);
      await db.delete(userPasswords).where(eq(userPasswords.userId, context.user.id));
      await writeAudit(db, { correlationId: requestId, actorId: context.user.id, action: 'auth.password.removed', entityType: 'user', entityId: context.user.id });
      return { has_password: false };
    },

    /** Elevates the caller's own session by re-entering their password (used when Google is down). */
    async stepUp(p: Principal, password: string, requestId: string) {
      requireEnabled();
      const context = await requirePortalAccount(p);
      await check(context.user.id, password, requestId);
      return authService.elevateSession(context.user.id, p.sessionId, requestId, 'PASSWORD');
    },
  };
}

export function registerPasswordRoutes(app: FastifyInstance, service: ReturnType<typeof createPasswordAuthService>, config: Config, authenticate: (request: FastifyRequest) => Promise<Principal>): void {
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  const limit = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } };
  const secureCookie = config.nodeEnv === 'production';
  const password = z.string().min(1).max(128);
  const device = z.object({ name: z.string().trim().min(1).max(100), platform: z.string().trim().min(1).max(50) }).strict();

  app.post('/api/v1/auth/password/login', limit, async (request, reply) => {
    // `email` is the pre-20-Okt field name, still accepted so an already-open page keeps working.
    const parsed = z.object({ identifier: z.string().trim().min(3).max(200).optional(), email: z.string().trim().min(3).max(200).optional(), password, device }).strict().refine((value) => value.identifier || value.email, { message: 'Isi email, username, atau nomor WhatsApp.', path: ['identifier'] }).parse(request.body);
    const input = { identifier: (parsed.identifier ?? parsed.email)!, password: parsed.password, device: parsed.device };
    try {
      const { refresh, ...data } = await service.login(input.identifier, input.password, input.device, request.id, signInRoles(config, portalKindOf(config, request.headers.host)));
      if (refresh) reply.header('set-cookie', [refreshCookie(refresh.token, refresh.max_age_seconds, secureCookie), hintCookie(refresh.max_age_seconds, secureCookie)]);
      return envelope(request, data);
    } catch (error) {
      reply.header('set-cookie', [clearRefreshCookie(secureCookie)]);
      throw error;
    }
  });
  app.get('/api/v1/auth/password', async (request) => envelope(request, await service.status(await authenticate(request))));
  app.put('/api/v1/auth/password', limit, async (request) => {
    const principal = await authenticate(request);
    const input = z.object({ new_password: z.string().min(MIN_LENGTH, 'Kata sandi minimal ' + MIN_LENGTH + ' karakter.').max(128).regex(/[A-Za-z]/, 'Kata sandi harus memuat huruf dan angka.').regex(/\d/, 'Kata sandi harus memuat huruf dan angka.'), current_password: password.optional() }).strict().parse(request.body);
    return envelope(request, await service.set(principal, input, request.id));
  });
  app.post('/api/v1/auth/password/first-change', limit, async (request) => {
    const principal = await authenticate(request);
    const input = z.object({ current_password: password, new_password: z.string().min(MIN_LENGTH, 'Kata sandi minimal ' + MIN_LENGTH + ' karakter.').max(128).regex(/[A-Za-z]/, 'Kata sandi harus memuat huruf dan angka.').regex(/\d/, 'Kata sandi harus memuat huruf dan angka.') }).strict().parse(request.body);
    return envelope(request, await service.firstChange(principal, input, request.id));
  });
  app.delete('/api/v1/auth/password', limit, async (request) => envelope(request, await service.remove(await authenticate(request), request.id)));
  app.post('/api/v1/auth/password/step-up', limit, async (request) => {
    const principal = await authenticate(request);
    const input = z.object({ password }).strict().parse(request.body);
    return envelope(request, await service.stepUp(principal, input.password, request.id));
  });
}
