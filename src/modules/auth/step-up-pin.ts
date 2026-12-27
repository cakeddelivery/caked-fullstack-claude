import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, eq, isNull, lte, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Config } from '../../config/env.js';
import type { Database } from '../../db/client.js';
import { userStepUpPins, users } from '../../db/schema.js';
import { enqueueMessage } from '../notifications/outbox.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { hashSecret, verifySecret } from '../../shared/security.js';
import { accessContext } from '../rbac/policy.js';
import { requireRecentVerification } from './elevation.js';
import type { createAuthService, Principal } from './service.js';

const MAX_FAILED_ATTEMPTS = 5;
const LOCK_MS = 15 * 60_000;
const STAFF_ROLES = ['OWNER', 'OPS_ADMIN', 'HRD', 'FINANCE_ADMIN', 'DRIVER', 'MERCHANT'];
// A fixed, valid-format hash so a missing PIN costs the same as a wrong one.
const DECOY = 'aa'.repeat(16) + ':' + 'bb'.repeat(64);

type AuthService = ReturnType<typeof createAuthService>;
// Not a 401: the portals read that as an ended session, repeat the request (a second try gone) and sign the person out.
const wrongPin = () => new AppError(422, 'PIN_INVALID', 'PIN salah.');
const locked = () => new AppError(429, 'RATE_LIMITED', 'Terlalu banyak PIN salah. Coba lagi dalam 15 menit.');

/** PINs like 000000, 123456 or 654321 are refused: they are the first guesses anyone makes. */
export function isWeakPin(pin: string): boolean {
  if (/^(\d)\1{5}$/.test(pin)) return true;
  const digits = [...pin].map(Number);
  const step = digits[1]! - digits[0]!;
  return Math.abs(step) === 1 && digits.every((digit, index) => index === 0 || digit - digits[index - 1]! === step);
}

/**
 * Owner decision, 2 Nov 2026: "Verifikasi tambahan" for Owner/Admin is a 6-digit PIN instead of a fresh Google login,
 * because a phone or PC that is already signed in to Google lets anyone using it pass the Google check. The PIN is
 * peppered with the server secret so a leaked database alone cannot be brute-forced offline.
 */
export function createStepUpPinService(db: Database, config: Config, authService: AuthService) {
  const secret = (userId: string, pin: string) => 'PIN:' + userId + ':' + pin + ':' + config.tokenSecret;

  async function account(p: Principal) {
    if (p.guest || !p.userId) throw new AppError(403, 'FORBIDDEN', 'Akun dengan sesi aktif diperlukan.');
    const context = await accessContext(db, p.userId, p.sessionId);
    if (!context.assignments.some(({ role }) => STAFF_ROLES.includes(role.code))) throw new AppError(403, 'FORBIDDEN', 'PIN hanya untuk akun portal mitra.');
    return context;
  }

  async function check(userId: string, pin: string, requestId: string): Promise<void> {
    const now = new Date();
    const until = new Date(now.getTime() + LOCK_MS);
    const fifth = sql`${userStepUpPins.failedAttempts} + 1 >= ${MAX_FAILED_ATTEMPTS}`;
    // The try is counted BEFORE the PIN is looked at, in one statement: guesses sent at the same moment each use up one of the five
    // (audit 27 Des 2026, N35). A right PIN gives the count back.
    const [counted] = await db.update(userStepUpPins).set({
      failedAttempts: sql`case when ${fifth} then 0 else ${userStepUpPins.failedAttempts} + 1 end`,
      lockedUntil: sql`case when ${fifth} then ${until.toISOString()}::timestamptz else null end`,
    }).where(and(eq(userStepUpPins.userId, userId), or(isNull(userStepUpPins.lockedUntil), lte(userStepUpPins.lockedUntil, now)))).returning();
    const [row] = counted ? [counted] : await db.select().from(userStepUpPins).where(eq(userStepUpPins.userId, userId));
    if (row && !counted) throw locked();
    const valid = await verifySecret(secret(userId, pin), row?.pinHash ?? DECOY);
    if (row && valid) {
      await db.update(userStepUpPins).set({ failedAttempts: 0, lockedUntil: null }).where(eq(userStepUpPins.userId, userId));
      return;
    }
    if (row) {
      const lock = row.lockedUntil !== null;
      await writeAudit(db, { correlationId: requestId, actorId: userId, action: lock ? 'auth.step_up_pin.locked' : 'auth.step_up_pin.failed', entityType: 'user', entityId: userId });
      if (lock) {
        // Audit 7 Nov 2026 (N6): tell the account owner, so someone else guessing their PIN does not go unnoticed.
        const [owner] = await db.select({ whatsapp: users.whatsappNumber }).from(users).where(eq(users.id, userId));
        if (owner?.whatsapp) await enqueueMessage(db, { kind: 'STEP_UP_PIN_LOCKED', recipient: owner.whatsapp, body: 'Peringatan keamanan: PIN verifikasi tambahan akun Anda salah 5 kali dan dikunci 15 menit. Jika bukan Anda, segera hubungi Owner.', dedupeKey: 'step-up-pin-locked:' + userId + ':' + Date.now(), entityType: 'user', entityId: userId, ttlHours: 6 });
      }
    }
    throw wrongPin();
  }

  return {
    /** Checks someone's PIN away from their own session (HP Cak Ed), with the same lock after five wrong tries. */
    checkPin: check,

    async status(p: Principal) {
      const context = await account(p);
      const [row] = await db.select({ userId: userStepUpPins.userId }).from(userStepUpPins).where(eq(userStepUpPins.userId, context.user.id));
      return { has_pin: Boolean(row) };
    },

    /** Elevates the caller's own session when the PIN is right. */
    async verify(p: Principal, pin: string, requestId: string) {
      const context = await account(p);
      await check(context.user.id, pin, requestId);
      return authService.elevateSession(context.user.id, p.sessionId, requestId, 'PIN');
    },

    /** Creates the PIN (needs a check from the last minutes, e.g. via the old Google/OTP way) or changes it (needs the current PIN). */
    async set(p: Principal, input: { new_pin: string; current_pin?: string | undefined }, requestId: string) {
      const context = await account(p);
      if (isWeakPin(input.new_pin)) throw new AppError(422, 'PIN_TOO_WEAK', 'PIN terlalu mudah ditebak. Hindari angka berulang atau berurutan.');
      const [existing] = await db.select({ userId: userStepUpPins.userId }).from(userStepUpPins).where(eq(userStepUpPins.userId, context.user.id));
      if (existing) {
        if (!input.current_pin) throw new AppError(422, 'CURRENT_PIN_REQUIRED', 'Isi PIN saat ini, atau atur ulang lewat Lupa PIN.');
        await check(context.user.id, input.current_pin, requestId);
      } else requireRecentVerification(context);
      const pinHash = await hashSecret(secret(context.user.id, input.new_pin));
      const now = new Date();
      await db.insert(userStepUpPins).values({ userId: context.user.id, pinHash, updatedAt: now }).onConflictDoUpdate({ target: userStepUpPins.userId, set: { pinHash, failedAttempts: 0, lockedUntil: null, updatedAt: now } });
      await writeAudit(db, { correlationId: requestId, actorId: context.user.id, action: existing ? 'auth.step_up_pin.changed' : 'auth.step_up_pin.set', entityType: 'user', entityId: context.user.id });
      return { has_pin: true };
    },

    /** Forgotten PIN: someone who proved themselves in the last minutes (old Google/OTP way) may delete it and make a new one. */
    async remove(p: Principal, requestId: string) {
      const context = await account(p);
      requireRecentVerification(context);
      await db.delete(userStepUpPins).where(eq(userStepUpPins.userId, context.user.id));
      await writeAudit(db, { correlationId: requestId, actorId: context.user.id, action: 'auth.step_up_pin.removed', entityType: 'user', entityId: context.user.id });
      return { has_pin: false };
    },
  };
}

export function registerStepUpPinRoutes(app: FastifyInstance, service: ReturnType<typeof createStepUpPinService>, authenticate: (request: FastifyRequest) => Promise<Principal>): void {
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  const limit = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } };
  const pin = z.string().regex(/^\d{6}$/, 'PIN terdiri dari 6 digit angka.');
  app.get('/api/v1/auth/step-up-pin', async (request) => envelope(request, await service.status(await authenticate(request))));
  app.post('/api/v1/auth/step-up-pin/verify', limit, async (request) => {
    const principal = await authenticate(request);
    const input = z.object({ pin }).strict().parse(request.body);
    return envelope(request, await service.verify(principal, input.pin, request.id));
  });
  app.put('/api/v1/auth/step-up-pin', limit, async (request) => {
    const principal = await authenticate(request);
    const input = z.object({ new_pin: pin, current_pin: pin.optional() }).strict().parse(request.body);
    return envelope(request, await service.set(principal, input, request.id));
  });
  app.delete('/api/v1/auth/step-up-pin', limit, async (request) => envelope(request, await service.remove(await authenticate(request), request.id)));
}
