import { randomUUID } from 'node:crypto';
import { and, eq, gt, isNull, or, sql } from 'drizzle-orm';
import { staffOtpAllowed, type Config } from '../../config/env.js';
import type { Database, Transaction } from '../../db/client.js';
import { devices, sessions, stepUpChallenges } from '../../db/schema.js';
import { ProviderError, type LiveOtpConfig } from '../../adapters/otp-provider.js';
import { createResendSender, disabledEmailSender, otpEmailText } from '../../adapters/email.js';
import { AppError } from '../../shared/errors.js';
import { hashSecret, otpCode, verifySecret } from '../../shared/security.js';
import { accessContext, authorize } from '../rbac/policy.js';
import { audit, type Principal } from './service.js';

const TTL_MS = 300_000;
const COOLDOWN_MS = 60_000;
const invalidOtp = () => new AppError(422, 'OTP_INVALID', 'Kode verifikasi tidak valid atau kedaluwarsa.');
const useGoogle = () => new AppError(403, 'STEP_UP_USE_GOOGLE', 'Verifikasi tambahan dilakukan dengan login ulang Google.');

// Match governance's lock order; table locks also serialize auth revocations and
// permission changes. No network I/O is performed while these locks are held.
async function lockIdentity(tx: Transaction) {
  await tx.execute(sql`select pg_advisory_xact_lock(723104211)`);
  await tx.execute(sql`lock table users, customers, roles, permissions, role_permissions, user_roles, sessions, devices in share row exclusive mode`);
  await tx.execute(sql`lock table step_up_challenges in share row exclusive mode`);
}
async function currentOwner(tx: Transaction, p: Principal) {
  const context = await authorize(tx, p.userId, p.sessionId, 'owner.access.approve', false);
  const [device] = await tx.select().from(devices).where(eq(devices.id, p.deviceId));
  if (p.guest || context.session.kind !== 'ACCOUNT' || context.session.deviceId !== p.deviceId || device?.userId !== p.userId || device.revokedAt || !['VERIFIED', 'ELEVATED'].includes(context.session.verificationLevel)) {
    throw new AppError(403, 'FORBIDDEN', 'Sesi Owner terverifikasi diperlukan.');
  }
  return context;
}

/**
 * Same session/device ownership checks as `currentOwner`, but without the Owner-only `owner.access.approve`
 * permission — any authenticated non-guest account (Owner, Ops, Finance, Driver) may step up its own session.
 * Used for account-level actions like linking a Google identity, never for approving someone else's request.
 */
async function currentSelf(tx: Transaction, p: Principal) {
  if (p.guest || !p.userId) throw new AppError(403, 'FORBIDDEN', 'Akun dengan sesi aktif diperlukan.');
  const context = await accessContext(tx, p.userId, p.sessionId);
  const [device] = await tx.select().from(devices).where(eq(devices.id, p.deviceId));
  if (context.session.kind !== 'ACCOUNT' || context.session.deviceId !== p.deviceId || device?.userId !== p.userId || device.revokedAt) {
    throw new AppError(403, 'FORBIDDEN', 'Sesi akun terverifikasi diperlukan.');
  }
  return context;
}

type IdentityContext = Awaited<ReturnType<typeof currentOwner>>;

function buildStepUpService(db: Database, config: Config, _live: LiveOtpConfig | undefined, currentIdentity: (tx: Transaction, p: Principal) => Promise<IdentityContext>, options: { fetcher?: typeof fetch } = {}) {
  async function transaction<T>(p: Principal, requestId: string, action: string, work: (tx: Transaction) => Promise<T>): Promise<T> {
    const result = await db.transaction(async tx => {
      await lockIdentity(tx);
      try { return { data: await work(tx) }; }
      catch (error) {
        if (!(error instanceof AppError) && !(error instanceof ProviderError)) throw error;
        await audit(tx, requestId, `auth.step_up.${action}_failed`, 'session', p.sessionId, p.userId, { code: error.code });
        return { error };
      }
    });
    if (result.error) throw result.error;
    return result.data!;
  }
  const emailSenderFor = (cfg: Config) => (cfg.email ? createResendSender({ apiKey: cfg.email.resendApiKey, from: cfg.email.from, ...(options.fetcher ? { fetcher: options.fetcher } : {}) }) : disabledEmailSender);
  return {
    async request(p: Principal, requestId: string) {
      if (!staffOtpAllowed(config)) throw useGoogle();
      const pending = await transaction(p, requestId, 'request', async tx => {
        const context = await currentIdentity(tx, p);
        if (!context.user.email) throw new AppError(422, 'EMAIL_REQUIRED', 'Isi email di Profil dulu sebelum verifikasi tambahan.');
        if (!config.email) throw new ProviderError();
        const now = new Date();
        const phone = context.user.whatsappNumber;
        const email = context.user.email;
        const [recent] = await tx.select({ id: stepUpChallenges.id }).from(stepUpChallenges).where(and(or(eq(stepUpChallenges.userId, context.user.id), eq(stepUpChallenges.whatsappNumber, phone)), gt(stepUpChallenges.issuedAt, new Date(now.getTime() - COOLDOWN_MS)))).limit(1);
        if (recent) throw new AppError(429, 'RATE_LIMITED', 'Tunggu sebelum meminta kode baru.');
        const id = randomUUID(); const code = otpCode();
        const expiresAt = new Date(Math.min(now.getTime() + TTL_MS, context.session.expiresAt.getTime()));
        const codeHash = await hashSecret(`STEP_UP:${id}:${code}:${config.tokenSecret}`);
        await tx.update(stepUpChallenges).set({ consumedAt: now }).where(and(or(eq(stepUpChallenges.userId, context.user.id), eq(stepUpChallenges.whatsappNumber, phone)), isNull(stepUpChallenges.consumedAt)));
        await tx.insert(stepUpChallenges).values({ id, userId: context.user.id, sessionId: p.sessionId, deviceId: p.deviceId, whatsappNumber: phone, codeHash, issuedAt: now, expiresAt });
        await audit(tx, requestId, 'auth.step_up.requested', 'step_up_challenge', id, p.userId, { status: 'PENDING' });
        return { id, code, email, expiresAt };
      });
      try { await emailSenderFor(config).sendEmail(pending.email, 'Kode verifikasi tambahan Cak Ed', otpEmailText(pending.code)); }
      catch {
        await transaction(p, requestId, 'delivery', async tx => {
          await tx.update(stepUpChallenges).set({ deliveryStatus: 'FAILED', consumedAt: new Date() }).where(eq(stepUpChallenges.id, pending.id));
          throw new ProviderError();
        });
      }
      await transaction(p, requestId, 'delivery', async tx => {
        const [challenge] = await tx.select().from(stepUpChallenges).where(eq(stepUpChallenges.id, pending.id));
        // A revoked/expired identity or a superseded challenge cannot become usable.
        try {
          await currentIdentity(tx, p);
          if (!challenge || challenge.consumedAt || challenge.expiresAt <= new Date()) throw invalidOtp();
        } catch (error) {
          await tx.update(stepUpChallenges).set({ deliveryStatus: 'FAILED', consumedAt: new Date() }).where(eq(stepUpChallenges.id, pending.id));
          throw error;
        }
        await tx.update(stepUpChallenges).set({ deliveryStatus: 'SENT' }).where(eq(stepUpChallenges.id, pending.id));
        await audit(tx, requestId, 'auth.step_up.sent', 'step_up_challenge', pending.id, p.userId, { status: 'SENT' });
      });
      return { challenge_id: pending.id, expires_at: pending.expiresAt, expires_in: Math.max(0, Math.floor((pending.expiresAt.getTime() - Date.now()) / 1000)), resend_after: 60 };
    },
    async verify(p: Principal, challengeId: string, code: string, requestId: string) {
      if (!staffOtpAllowed(config)) throw useGoogle();
      return transaction(p, requestId, 'verify', async tx => {
        const context = await currentIdentity(tx, p);
        const [challenge] = await tx.select().from(stepUpChallenges).where(eq(stepUpChallenges.id, challengeId)).for('update');
        if (!challenge || challenge.userId !== p.userId || challenge.sessionId !== p.sessionId || challenge.deviceId !== p.deviceId || challenge.whatsappNumber !== context.user.whatsappNumber || challenge.deliveryStatus !== 'SENT' || challenge.consumedAt || challenge.expiresAt <= new Date() || challenge.attempts >= challenge.maxAttempts) throw invalidOtp();
        const attempts = challenge.attempts + 1;
        const valid = /^\d{6}$/.test(code) && await verifySecret(`STEP_UP:${challengeId}:${code}:${config.tokenSecret}`, challenge.codeHash);
        const now = new Date();
        await tx.update(stepUpChallenges).set({ attempts, ...(valid || attempts >= challenge.maxAttempts ? { consumedAt: now } : {}) }).where(eq(stepUpChallenges.id, challengeId));
        if (!valid || challenge.expiresAt <= now || context.session.expiresAt <= now) throw invalidOtp();
        // Validity windows may elapse during the deliberately expensive hash check.
        await currentIdentity(tx, p);
        // Per Owner decision: verification tambahan berlaku untuk sisa sesi, bukan diminta ulang setiap beberapa menit.
        const elevatedUntil = context.session.expiresAt;
        await tx.update(sessions).set({ verificationLevel: 'ELEVATED', elevatedUntil }).where(eq(sessions.id, p.sessionId));
        await audit(tx, requestId, 'auth.step_up.verified', 'session', p.sessionId, p.userId, { verification_level: 'ELEVATED', elevated_until: elevatedUntil }, { verification_level: context.verificationLevel, elevated_until: context.session.elevatedUntil });
        return { verification_level: 'ELEVATED' as const, elevated_until: elevatedUntil };
      });
    },
  };
}

/** Owner-only elevation, e.g. approving access changes or saving connection secrets in Pengaturan. Unchanged behaviour. */
export function createStepUpService(db: Database, config: Config, live?: LiveOtpConfig, options?: { fetcher?: typeof fetch }) {
  return buildStepUpService(db, config, live, currentOwner, options);
}

/** Elevation for any authenticated non-guest account over its own session — used to link/unlink a Google identity or change the login email. */
export function createSelfStepUpService(db: Database, config: Config, live?: LiveOtpConfig, options?: { fetcher?: typeof fetch }) {
  return buildStepUpService(db, config, live, currentSelf, options);
}
