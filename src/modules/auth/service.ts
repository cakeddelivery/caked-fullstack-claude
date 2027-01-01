import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { and, desc, eq, gt, isNull, lte, or, sql } from 'drizzle-orm';
import { staffOtpAllowed, type Config } from '../../config/env.js';
import type { Database, Transaction } from '../../db/client.js';
import { accountGoogleIdentities, auditLogs, customers, devices, drivers, emailOtpChallenges, otpChallenges, roles, sessions, userPasswords, userRoles, userStepUpPins, users, waLoginChallenges } from '../../db/schema.js';
import { accessContext, authorize } from '../rbac/policy.js';
import { PERMISSION_KEYS, type PermissionKey } from '../rbac/registry.js';
import { createOtpProvider, otpProviderReady, ProviderError, type LiveOtpConfig } from '../../adapters/otp-provider.js';
import { createResendSender, disabledEmailSender, otpEmailText } from '../../adapters/email.js';
import { DUTY_ROLE, DUTY_USERNAME } from '../../shared/duty-phone.js';
import { AppError } from '../../shared/errors.js';
import { hashSecret, hashToken, normalizeWhatsapp, otpCode, verifySecret } from '../../shared/security.js';
import { accountChangeUntil, markElevated, requireRecentVerification } from './elevation.js';
import { pageOffset } from '../../shared/pagination.js';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Staff sessions are shorter-lived than drivers': an unattended office PC should not stay signed in for a month. */
const STAFF_ROLES = ['OWNER', 'OPS_ADMIN', 'HRD', 'FINANCE_ADMIN', 'DUTY_PHONE'];
/** Accounts that sign in through the partner portal (Google, or password as fallback); Customers never do. */
const PORTAL_ROLES = [...STAFF_ROLES, 'DRIVER', 'MERCHANT'];
const REFRESH_POLICY = { staff: { idleMs: 7 * DAY_MS, absoluteMs: 30 * DAY_MS }, member: { idleMs: 30 * DAY_MS, absoluteMs: 90 * DAY_MS } } as const;
/** Requests with the same cookie this close together are one browser asking twice (two tabs, a quick retry): they all get the same successor. */
const REFRESH_GRACE_MS = 30_000;
export type RefreshIssue = { token: string; max_age_seconds: number };
export type RefreshPolicy = { idleMs: number; absoluteMs: number };
const hashRefresh = (secret: string, tokenSecret: string) => hashToken('refresh:' + secret, tokenSecret);
/** The secret that follows `secret` when it is rotated at `rotatedAt`. Derived, not random, so the same answer can be given again when the first one got lost. */
const nextRefreshSecret = (secret: string, rotatedAt: Date, tokenSecret: string) => createHmac('sha256', tokenSecret).update('refresh-next:' + secret + ':' + rotatedAt.getTime()).digest('base64url');

export type Principal = { sessionId: string; deviceId: string; userId: string | null; customerId: string | null; guest: boolean };
export const audit = (tx: Transaction, requestId: string, action: string, entityType: string, entityId: string | null, actorId: string | null, afterData: unknown = null, beforeData: unknown = null) => tx.insert(auditLogs).values({ actorType: actorId ? 'USER' : 'ANONYMOUS', actorId, source: 'human', action, entityType, entityId, correlationId: requestId, afterData, beforeData });
const unauthorized = () => new AppError(401, 'UNAUTHENTICATED', 'Sesi tidak valid atau telah berakhir.');
const invalidOtp = () => new AppError(422, 'OTP_INVALID', 'Kode verifikasi tidak valid atau telah berakhir.');
/** A portal host only accepts its own roles. Customers (no portal role) are never affected; `allowed` null means no restriction. */
function assertPortalAccess(roles: readonly { role: string }[], allowed: readonly string[] | null | undefined): void {
  if (!allowed) return;
  const own = roles.filter((grant) => PORTAL_ROLES.includes(grant.role));
  if (own.length && !own.some((grant) => allowed.includes(grant.role))) throw new AppError(403, 'PORTAL_NOT_ALLOWED', 'Akun ini tidak dapat masuk di portal ini. Gunakan portal yang sesuai dengan peran Anda.');
}
const staffOtpDisabled = () => new AppError(403, 'STAFF_OTP_DISABLED', 'Driver dan Admin masuk memakai akun Google.');
/** Escalating lockout: repeated OTP requests for the same phone/email within an hour wait longer each tier, so a slow multi-IP brute force still gets throttled per identity (per-IP limit alone cannot catch that). */
const OTP_COOLDOWN_TIERS: [minCount: number, ms: number][] = [[6, 30 * 60_000], [3, 5 * 60_000], [0, 60_000]];
const otpCooldownMs = (recentCount: number) => OTP_COOLDOWN_TIERS.find(([minCount]) => recentCount >= minCount)![1];
const rateLimited = (waitMs: number) => new AppError(429, 'RATE_LIMITED', waitMs > 60_000 ? `Terlalu banyak percobaan. Coba lagi setelah ${Math.ceil(waitMs / 60_000)} menit.` : 'Tunggu sebelum meminta kode baru.');

/** What someone shows to prove a number is theirs: the code we sent to it, or a message that came from it (wa-login.ts, already checked by the webhook). */
export type PhoneProof = { challengeId: string; code: string } | { waLogin: string; browserHash: string };

export function createAuthService(db: Database, config: Config, live?: LiveOtpConfig, options: { fetcher?: typeof fetch } = {}) {
  const currentOtpConfig = () => (live ? live.otpConfig() : Promise.resolve(config));
  const lockPhone = (tx: Transaction, phone: string) => tx.execute(sql`select pg_advisory_xact_lock(hashtext(${phone}))`);
  async function createSession(tx: Transaction, identity: { userId: string | null; customerId: string | null; roleScope?: 'CUSTOMER' | null }, device: { name: string; platform: string }, requestId: string, persistence?: RefreshPolicy) {
    const accessToken = randomBytes(32).toString('base64url');
    const now = Date.now();
    // Persistent sessions carry a short access token that the refresh cookie renews; guests keep the plain session lifetime.
    const lifetimeMs = persistence ? (config.accessTtlSeconds ?? config.sessionTtlSeconds) * 1000 : config.sessionTtlSeconds * 1000;
    const expiresAt = new Date(now + lifetimeMs);
    const refreshSecret = persistence ? randomBytes(32).toString('base64url') : null;
    const [createdDevice] = await tx.insert(devices).values({ ...identity, name: device.name, platform: device.platform }).returning();
    const [session] = await tx.insert(sessions).values({
      userId: identity.userId, customerId: identity.customerId, ...(identity.roleScope ? { roleScope: identity.roleScope } : {}), deviceId: createdDevice!.id, tokenHash: hashToken(accessToken, config.tokenSecret), kind: identity.userId ? 'ACCOUNT' : 'GUEST', verificationLevel: identity.userId ? 'VERIFIED' : 'BASIC', expiresAt,
      ...(refreshSecret && persistence ? { refreshHash: hashRefresh(refreshSecret, config.tokenSecret), refreshExpiresAt: new Date(now + persistence.idleMs), refreshAbsoluteExpiresAt: new Date(now + persistence.absoluteMs) } : {}),
    }).returning();
    await audit(tx, requestId, 'session.created', 'session', session!.id, identity.userId, { device_id: createdDevice!.id, kind: session!.kind, expires_at: expiresAt, persistent: Boolean(persistence) });
    const refresh: RefreshIssue | null = refreshSecret && persistence ? { token: session!.id + '.' + refreshSecret, max_age_seconds: Math.floor(persistence.idleMs / 1000) } : null;
    return { session: { access_token: accessToken, expires_at: expiresAt, session_id: session!.id }, refresh };
  }
  /** `store` is the open transaction whenever there is one: asking the pool for a second connection there leaves everyone waiting for everyone once the pool is full. */
  async function grants(store: Database | Transaction, userId: string) {
    const now = new Date();
    return store.select({ role: roles.code, scope: userRoles.scopeType, scope_id: userRoles.scopeId }).from(userRoles).innerJoin(roles, eq(roles.id, userRoles.roleId)).where(and(eq(userRoles.userId, userId), eq(userRoles.status, 'ACTIVE'), isNull(userRoles.revokedAt), lte(userRoles.effectiveFrom, now), or(isNull(userRoles.effectiveUntil), gt(userRoles.effectiveUntil, now)), isNull(userRoles.deletedAt), eq(roles.status, 'ACTIVE'), isNull(roles.deletedAt)));
  }
  /** The ACTIVE account on this number holding one of the portal's roles; a Driver must also be ACTIVE or in TRAINING. */
  async function portalAccountFor(phone: string, allowedRoles: readonly string[]): Promise<string | null> {
    const [user] = await db.select({ id: users.id }).from(users).where(and(eq(users.whatsappNumber, phone), isNull(users.deletedAt), eq(users.status, 'ACTIVE')));
    if (!user) return null;
    const held = (await grants(db, user.id)).filter((grant) => allowedRoles.includes(grant.role));
    if (!held.length) return null;
    if (held.every((grant) => grant.role === 'DRIVER')) {
      const [driver] = await db.select({ status: drivers.status }).from(drivers).where(and(eq(drivers.userId, user.id), isNull(drivers.deletedAt)));
      if (!driver || !['ACTIVE', 'TRAINING'].includes(driver.status)) return null;
    }
    return user.id;
  }
  /** Uses up the proof inside the caller's transaction and says which number it proves; null when it is wrong, old, used or someone else's. */
  async function takeProof(tx: Transaction, proof: PhoneProof, requestId: string): Promise<string | null> {
    if ('waLogin' in proof) {
      const [row] = await tx.select().from(waLoginChallenges).where(eq(waLoginChallenges.id, proof.waLogin)).for('update');
      if (!row?.verifiedAt || row.consumedAt || row.expiresAt <= new Date() || row.browserHash !== proof.browserHash) return null;
      await tx.update(waLoginChallenges).set({ consumedAt: new Date(), signup: null }).where(eq(waLoginChallenges.id, row.id));
      return row.whatsappNumber;
    }
    const id = proof.challengeId;
    const [challenge] = await tx.select().from(otpChallenges).where(eq(otpChallenges.id, id)).for('update');
    if (!challenge || challenge.deliveryStatus !== 'SENT' || challenge.consumedAt || challenge.expiresAt <= new Date() || challenge.attempts >= challenge.maxAttempts) return null;
    const attempts = challenge.attempts + 1;
    const valid = await verifySecret(`${id}:${proof.code}:${config.tokenSecret}`, challenge.codeHash);
    await tx.update(otpChallenges).set({ attempts, ...(valid || attempts >= challenge.maxAttempts ? { consumedAt: new Date() } : {}) }).where(eq(otpChallenges.id, id));
    if (!valid) { await audit(tx, requestId, 'otp.rejected', 'otp_challenge', id, null, { attempts }); return null; }
    return challenge.whatsappNumber;
  }
  const proven = (tx: Transaction, requestId: string, proof: PhoneProof, userId: string) => 'waLogin' in proof
    ? audit(tx, requestId, 'wa_login.used', 'wa_login_challenge', proof.waLogin, userId)
    : audit(tx, requestId, 'otp.verified', 'otp_challenge', proof.challengeId, userId);
  return {
    /**
     * Sends a WhatsApp login code. On a dedicated portal host (`portalOnlyRoles` non-empty) only a registered, active account of that
     * portal can receive one — admins, active/training drivers, merchants — never a stranger's number. Anyone else gets an
     * identical-looking response without a message being sent, so the endpoint cannot enumerate accounts or spam numbers.
     */
    async requestOtp(phone: string, requestId: string, portalOnlyRoles?: readonly string[] | null) {
      const otp = await currentOtpConfig();
      const testCode = config.otpTestCode && config.otpTestNumbers?.includes(phone) ? config.otpTestCode : undefined;
      if (!testCode && !otpProviderReady(otp)) throw new ProviderError();
      const id = randomUUID(); const code = testCode ?? otpCode(); const codeHash = await hashSecret(`${id}:${code}:${config.tokenSecret}`);
      const expiresAt = new Date(Date.now() + config.otpTtlSeconds * 1000);
      if (portalOnlyRoles?.length && !(await portalAccountFor(phone, portalOnlyRoles))) { await hashSecret('decoy:' + phone); return { challenge_id: randomUUID(), expires_at: expiresAt }; }
      await db.transaction(async tx => {
        await lockPhone(tx, phone);
        const recent = await tx.select({ issuedAt: otpChallenges.issuedAt }).from(otpChallenges).where(and(eq(otpChallenges.whatsappNumber, phone), gt(otpChallenges.issuedAt, new Date(Date.now() - 60 * 60_000)))).orderBy(desc(otpChallenges.issuedAt));
        const cooldownMs = otpCooldownMs(recent.length);
        const elapsedMs = recent[0] ? Date.now() - recent[0].issuedAt.getTime() : Infinity;
        if (elapsedMs < cooldownMs) throw rateLimited(cooldownMs - elapsedMs);
        await tx.update(otpChallenges).set({ consumedAt: new Date() }).where(and(eq(otpChallenges.whatsappNumber, phone), isNull(otpChallenges.consumedAt)));
        await tx.insert(otpChallenges).values({ id, whatsappNumber: phone, purpose: 'LOGIN', codeHash, expiresAt });
        await audit(tx, requestId, 'otp.requested', 'otp_challenge', id, null, { status: 'PENDING' });
      });
      try { if (!testCode) await createOtpProvider(otp).sendCode(phone, code, requestId); }
      catch {
        await db.transaction(async tx => { await tx.update(otpChallenges).set({ deliveryStatus: 'FAILED', consumedAt: new Date() }).where(eq(otpChallenges.id, id)); await audit(tx, requestId, 'otp.delivery_failed', 'otp_challenge', id, null, { status: 'FAILED' }); });
        throw new ProviderError();
      }
      await db.transaction(async tx => { await tx.update(otpChallenges).set({ deliveryStatus: 'SENT' }).where(eq(otpChallenges.id, id)); await audit(tx, requestId, 'otp.sent', 'otp_challenge', id, null, { status: 'SENT' }); });
      return { challenge_id: id, expires_at: expiresAt };
    },
    /**
     * Mandatory login path for Admin/Driver (Owner/Ops/Finance/Driver), independent of WhatsApp — built after the
     * Fonnte number became unreachable and locked Owner out. Never auto-creates a user (unlike phone OTP for
     * customers): only an email already on an existing Admin/Driver account can receive a code. The response shape
     * is identical whether the email is unknown or ineligible, so this endpoint cannot be used to enumerate accounts.
     */
    async requestEmailOtp(email: string, requestId: string) {
      if (!staffOtpAllowed(config)) throw staffOtpDisabled();
      const normalized = email.trim().toLowerCase();
      const expiresAt = new Date(Date.now() + config.otpTtlSeconds * 1000);
      const [user] = await db.select().from(users).where(and(eq(users.email, normalized), isNull(users.deletedAt), eq(users.status, 'ACTIVE')));
      const eligible = user ? (await grants(db, user.id)).some((grant) => PORTAL_ROLES.includes(grant.role)) : false;
      if (!user || !eligible) { await hashSecret('decoy:' + normalized); return { challenge_id: randomUUID(), expires_at: expiresAt }; }
      const id = randomUUID(); const code = otpCode(); const codeHash = await hashSecret(`${id}:${code}:${config.tokenSecret}`);
      await db.transaction(async tx => {
        const recent = await tx.select({ issuedAt: emailOtpChallenges.issuedAt }).from(emailOtpChallenges).where(and(eq(emailOtpChallenges.email, normalized), gt(emailOtpChallenges.issuedAt, new Date(Date.now() - 60 * 60_000)))).orderBy(desc(emailOtpChallenges.issuedAt));
        const cooldownMs = otpCooldownMs(recent.length);
        const elapsedMs = recent[0] ? Date.now() - recent[0].issuedAt.getTime() : Infinity;
        if (elapsedMs < cooldownMs) throw rateLimited(cooldownMs - elapsedMs);
        await tx.update(emailOtpChallenges).set({ consumedAt: new Date() }).where(and(eq(emailOtpChallenges.email, normalized), isNull(emailOtpChallenges.consumedAt)));
        await tx.insert(emailOtpChallenges).values({ id, email: normalized, purpose: 'LOGIN', codeHash, expiresAt });
        await audit(tx, requestId, 'email_otp.requested', 'email_otp_challenge', id, user.id, { status: 'PENDING' });
      });
      const sender = config.email ? createResendSender({ apiKey: config.email.resendApiKey, from: config.email.from, ...(options.fetcher ? { fetcher: options.fetcher } : {}) }) : disabledEmailSender;
      try { await sender.sendEmail(normalized, 'Kode OTP Cak Ed', otpEmailText(code)); }
      catch {
        await db.transaction(async tx => { await tx.update(emailOtpChallenges).set({ deliveryStatus: 'FAILED', consumedAt: new Date() }).where(eq(emailOtpChallenges.id, id)); await audit(tx, requestId, 'email_otp.delivery_failed', 'email_otp_challenge', id, user.id, { status: 'FAILED' }); });
        throw new ProviderError();
      }
      await db.transaction(async tx => { await tx.update(emailOtpChallenges).set({ deliveryStatus: 'SENT' }).where(eq(emailOtpChallenges.id, id)); await audit(tx, requestId, 'email_otp.sent', 'email_otp_challenge', id, user.id, { status: 'SENT' }); });
      return { challenge_id: id, expires_at: expiresAt };
    },
    async verifyEmailOtp(id: string, code: string, device: { name: string; platform: string }, requestId: string, allowedRoles?: readonly string[] | null) {
      if (!staffOtpAllowed(config)) throw staffOtpDisabled();
      const result = await db.transaction(async tx => {
        const [challenge] = await tx.select().from(emailOtpChallenges).where(eq(emailOtpChallenges.id, id)).for('update');
        if (!challenge || challenge.deliveryStatus !== 'SENT' || challenge.consumedAt || challenge.expiresAt <= new Date() || challenge.attempts >= challenge.maxAttempts) return { error: invalidOtp() };
        const attempts = challenge.attempts + 1;
        const valid = await verifySecret(`${id}:${code}:${config.tokenSecret}`, challenge.codeHash);
        await tx.update(emailOtpChallenges).set({ attempts, ...(valid || attempts >= challenge.maxAttempts ? { consumedAt: new Date() } : {}) }).where(eq(emailOtpChallenges.id, id));
        if (!valid) { await audit(tx, requestId, 'email_otp.rejected', 'email_otp_challenge', id, null, { attempts }); return { error: invalidOtp() }; }
        const [user] = await tx.select().from(users).where(and(eq(users.email, challenge.email), isNull(users.deletedAt))).for('update');
        if (!user || user.status !== 'ACTIVE') { if (user) await audit(tx, requestId, 'auth.disabled_account', 'user', user.id, user.id); return { error: unauthorized() }; }
        const userGrants = await grants(tx, user.id);
        assertPortalAccess(userGrants, allowedRoles);
        await tx.update(users).set({ lastLoginAt: new Date(), updatedAt: new Date() }).where(eq(users.id, user.id));
        const staff = userGrants.some((grant) => STAFF_ROLES.includes(grant.role));
        const { session, refresh } = await createSession(tx, { userId: user.id, customerId: null }, device, requestId, staff ? REFRESH_POLICY.staff : REFRESH_POLICY.member);
        await audit(tx, requestId, 'email_otp.verified', 'email_otp_challenge', id, user.id);
        return { data: { user_id: user.id, customer_id: null, guest: false as const, session }, refresh };
      });
      if (result.error) throw result.error;
      return { ...result.data!, roles: await grants(db, result.data!.user_id), refresh: result.refresh ?? null };
    },
    async verifyOtp(proof: PhoneProof, device: { name: string; platform: string }, requestId: string, guestCustomerId?: string, allowedRoles?: readonly string[] | null, portalOnlyRoles?: readonly string[] | null, customerFace = false) {
      const result = await db.transaction(async tx => {
        const phone = await takeProof(tx, proof, requestId);
        if (!phone) return { error: invalidOtp() };
        await lockPhone(tx, phone);
        let [user] = await tx.select().from(users).where(and(eq(users.whatsappNumber, phone), isNull(users.deletedAt))).for('update');
        let [customer] = await tx.select().from(customers).where(and(eq(customers.whatsappNumber, phone), isNull(customers.deletedAt))).for('update');
        if (guestCustomerId && customer?.id !== guestCustomerId) return { error: new AppError(403, 'FORBIDDEN', 'Verifikasi harus menggunakan identitas Guest yang sama.') };
        if (customer && customer.status !== 'ACTIVE') return { error: unauthorized() };
        if (user && user.status !== 'ACTIVE') { await audit(tx, requestId, 'auth.disabled_account', 'user', user.id, user.id); return { error: unauthorized() }; }
        // WhatsApp code is an extra sign-in option for registered portal accounts. On a portal host it never creates an account and only admits that portal's own roles.
        // Customer host: someone who also holds partner-portal roles (driver, admin, merchant) may sign in here with the same WhatsApp number,
        // but only as a customer. Their session is scoped to the CUSTOMER role, so the code never reaches their partner permissions.
        let customerScoped = false;
        if (user) {
          const held = await grants(tx, user.id);
          const partner = held.filter((grant) => PORTAL_ROLES.includes(grant.role));
          const unrestricted = !allowedRoles || partner.some((grant) => allowedRoles.includes(grant.role));
          if (customerFace && partner.length && !unrestricted) customerScoped = true;
          else assertPortalAccess(held, allowedRoles);
        }
        if ('waLogin' in proof && portalOnlyRoles?.length) {
          const partner = user ? (await grants(tx, user.id)).filter((grant) => PORTAL_ROLES.includes(grant.role)) : [];
          if (!partner.some((grant) => portalOnlyRoles.includes(grant.role))) return { error: new AppError(403, 'ACCOUNT_NOT_FOUND', 'Nomor WhatsApp ini belum terdaftar di portal ini.') };
          // A session carries every role of its account. Admins and drivers sign in with Google or a password only, so a shop account that is also one of them does too.
          if (partner.some((grant) => !portalOnlyRoles.includes(grant.role))) return { error: new AppError(403, 'USE_GOOGLE', 'Akun ini juga punya akses lain di Cak Ed. Masuk dengan Google.') };
        }
        if (portalOnlyRoles?.length && (!user || !(await grants(tx, user.id)).some((grant) => portalOnlyRoles.includes(grant.role)))) return { error: unauthorized() };
        if (customerScoped && user) {
          const hasRole = (await grants(tx, user.id)).some((grant) => grant.role === 'CUSTOMER');
          // First customer sign-in of a partner: reuse the customer profile already linked to this account (it may carry another number) or adopt the guest on this number, else create one; then add the CUSTOMER role beside the existing ones.
          const [linked] = await tx.select().from(customers).where(and(eq(customers.userId, user.id), isNull(customers.deletedAt))).for('update');
          if (customer && customer.userId && customer.userId !== user.id) return { error: new AppError(409, 'CUSTOMER_NUMBER_CONFLICT', 'Nomor ini sudah terhubung ke akun pelanggan lain. Hubungi admin.') };
          if (linked && customer && linked.id !== customer.id) return { error: new AppError(409, 'CUSTOMER_NUMBER_CONFLICT', 'Nomor ini sudah terhubung ke akun pelanggan lain. Hubungi admin.') };
          if (linked) {
            customer = linked;
            if (customer.status !== 'ACTIVE') return { error: unauthorized() };
          } else if (customer) {
            [customer] = await tx.update(customers).set({ userId: user.id, accountConvertedAt: new Date(), updatedAt: new Date() }).where(eq(customers.id, customer.id)).returning();
          } else {
            [customer] = await tx.insert(customers).values({ userId: user.id, whatsappNumber: phone, name: user.displayName, accountConvertedAt: new Date() }).returning();
            await audit(tx, requestId, 'customer.created', 'customer', customer!.id, user.id);
          }
          const [role] = await tx.select().from(roles).where(and(eq(roles.code, 'CUSTOMER'), isNull(roles.deletedAt)));
          if (!role) throw new AppError(503, 'SERVICE_NOT_READY', 'Konfigurasi akses belum tersedia.');
          // An earlier CUSTOMER grant (revoked or expired) still occupies the unique slot: reactivate it instead of inserting a duplicate.
          const [earlier] = await tx.select({ id: userRoles.id }).from(userRoles).where(and(eq(userRoles.userId, user.id), eq(userRoles.roleId, role.id), eq(userRoles.scopeType, 'SELF'), eq(userRoles.scopeId, customer!.id), isNull(userRoles.deletedAt)));
          if (hasRole) { /* already active */ } else if (earlier) await tx.update(userRoles).set({ status: 'ACTIVE', revokedAt: null, effectiveFrom: new Date(), effectiveUntil: null, updatedAt: new Date() }).where(eq(userRoles.id, earlier.id));
          else await tx.insert(userRoles).values({ userId: user.id, roleId: role.id, scopeType: 'SELF', scopeId: customer!.id });
          if (!hasRole) {
            await audit(tx, requestId, 'role.assigned', 'user', user.id, user.id, { role: 'CUSTOMER', scope: 'SELF', scope_id: customer!.id });
            await tx.update(users).set({ permissionsVersion: randomUUID() }).where(eq(users.id, user.id));
          }
        }
        if (!user) {
          [user] = await tx.insert(users).values({ userType: 'CUSTOMER', displayName: 'Customer', whatsappNumber: phone }).returning();
          if (customer) {
            const guestId = customer.id;
            [customer] = await tx.update(customers).set({ userId: user!.id, accountConvertedAt: new Date(), updatedAt: new Date() }).where(eq(customers.id, guestId)).returning();
            await tx.update(sessions).set({ revokedAt: new Date() }).where(and(eq(sessions.customerId, guestId), eq(sessions.kind, 'GUEST'), isNull(sessions.revokedAt)));
            await tx.update(devices).set({ revokedAt: new Date() }).where(and(eq(devices.customerId, guestId), isNull(devices.userId), isNull(devices.revokedAt)));
            await audit(tx, requestId, 'guest.converted', 'customer', guestId, user!.id, { user_id: user!.id }, { user_id: null });
          } else {
            [customer] = await tx.insert(customers).values({ userId: user!.id, whatsappNumber: phone, name: 'Customer', accountConvertedAt: new Date() }).returning();
            await audit(tx, requestId, 'customer.created', 'customer', customer!.id, user!.id);
          }
          const [role] = await tx.select().from(roles).where(and(eq(roles.code, 'CUSTOMER'), isNull(roles.deletedAt)));
          if (!role) throw new AppError(503, 'SERVICE_NOT_READY', 'Konfigurasi akses belum tersedia.');
          await tx.insert(userRoles).values({ userId: user!.id, roleId: role.id, scopeType: 'SELF', scopeId: customer!.id });
          await audit(tx, requestId, 'user.created', 'user', user!.id, user!.id, { user_type: 'CUSTOMER' });
          await audit(tx, requestId, 'role.assigned', 'user', user!.id, user!.id, { role: 'CUSTOMER', scope: 'SELF', scope_id: customer!.id });
        }
        await tx.update(users).set({ lastLoginAt: new Date(), updatedAt: new Date() }).where(eq(users.id, user!.id));
        const staff = (await grants(tx, user!.id)).some((grant) => STAFF_ROLES.includes(grant.role));
        const { session, refresh } = await createSession(tx, { userId: user!.id, customerId: customer?.id ?? null, roleScope: customerScoped ? 'CUSTOMER' : null }, device, requestId, staff && !customerScoped ? REFRESH_POLICY.staff : REFRESH_POLICY.member);
        await proven(tx, requestId, proof, user!.id);
        return { data: { user_id: user!.id, customer_id: customer?.id ?? null, guest: false, session }, refresh, customerScoped };
      });
      if (result.error) throw result.error;
      const scoped = (result as { customerScoped?: boolean }).customerScoped;
      const held = await grants(db, result.data!.user_id);
      return { ...result.data!, roles: scoped ? held.filter((grant) => grant.role === 'CUSTOMER') : held, refresh: result.refresh ?? null };
    },
    /**
     * Issues a session for an account that already authenticated some other way (Google login) and was resolved to
     * this `userId` by the caller. Never creates an account — the caller is responsible for confirming the identity
     * is already linked. Customers/guests are out of scope: only `users` rows (Owner/Ops/Finance/Driver) sign in here.
     */
    async loginAsUser(userId: string, device: { name: string; platform: string }, requestId: string, allowedRoles?: readonly string[] | null) {
      const result = await db.transaction(async tx => {
        const [user] = await tx.select().from(users).where(and(eq(users.id, userId), isNull(users.deletedAt))).for('update');
        if (!user || user.status !== 'ACTIVE') { await audit(tx, requestId, 'auth.disabled_account', 'user', userId, userId); return { error: unauthorized() }; }
        const userGrants = await grants(tx, user.id);
        assertPortalAccess(userGrants, allowedRoles);
        await tx.update(users).set({ lastLoginAt: new Date(), updatedAt: new Date() }).where(eq(users.id, user.id));
        const staff = userGrants.some((grant) => STAFF_ROLES.includes(grant.role));
        const { session, refresh } = await createSession(tx, { userId: user.id, customerId: null }, device, requestId, staff ? REFRESH_POLICY.staff : REFRESH_POLICY.member);
        return { data: { user_id: user.id, customer_id: null, guest: false as const, session }, refresh };
      });
      if (result.error) throw result.error;
      return { ...result.data!, roles: await grants(db, result.data!.user_id), refresh: result.refresh ?? null };
    },
    /** Google sign-in: the one active Owner/Ops/Finance/Driver account whose registered email matches; null when there is none or the match is ambiguous. */
    async findRegisteredUserByEmail(email: string): Promise<string | null> {
      const normalized = email.trim().toLowerCase();
      const matches = await db.select({ id: users.id }).from(users).where(and(sql`lower(${users.email}) = ${normalized}`, isNull(users.deletedAt), eq(users.status, 'ACTIVE')));
      if (matches.length !== 1) return null;
      const eligible = (await grants(db, matches[0]!.id)).some((grant) => PORTAL_ROLES.includes(grant.role));
      return eligible ? matches[0]!.id : null;
    },
    /** Password sign-in identifier (Owner, 20 Okt 2026): the registered email, a driver's Nama Stay (username), or the registered WhatsApp number.
     * Null when nothing matches or the match is ambiguous, so every miss answers like a wrong password. */
    /**
     * Uji Staging: a session for the configured test account of one app (see staging-login.ts). Refuses unless the config carries the
     * staging test accounts, which only load on a staging host. The customer app signs in as the account on that WhatsApp number.
     */
    async createStagingSession(identifier: string, role: 'customer' | 'merchant' | 'driver' | 'admin', requestId: string): Promise<{ refresh: RefreshIssue | null } | null> {
      if (!config.stagingLogin || !Object.keys(config.stagingLogin.accounts).length) throw new AppError(404, 'NOT_FOUND', 'Tidak tersedia.');
      let userId: string | null = null;
      if (role === 'customer') {
        const [hit] = await db.select({ id: users.id }).from(users).where(and(eq(users.whatsappNumber, normalizeWhatsapp(identifier)), isNull(users.deletedAt), eq(users.status, 'ACTIVE')));
        userId = hit?.id ?? null;
      } else userId = await this.findRegisteredUserByIdentifier(identifier);
      if (!userId) return null;
      return db.transaction(async tx => {
        const [user] = await tx.select().from(users).where(eq(users.id, userId!)).for('update');
        if (!user || user.status !== 'ACTIVE') return null;
        const held = await grants(tx, user.id);
        let customerId: string | null = null;
        let scoped = false;
        if (role === 'customer') {
          const [customer] = await tx.select().from(customers).where(and(eq(customers.whatsappNumber, user.whatsappNumber), isNull(customers.deletedAt)));
          if (!customer || customer.status !== 'ACTIVE') return null;
          customerId = customer.id;
          scoped = held.some((grant) => grant.role !== 'CUSTOMER');
        }
        const staff = held.some((grant) => STAFF_ROLES.includes(grant.role));
        await tx.update(users).set({ lastLoginAt: new Date(), updatedAt: new Date() }).where(eq(users.id, user.id));
        const { refresh } = await createSession(tx, { userId: user.id, customerId, roleScope: scoped ? 'CUSTOMER' : null }, { name: 'Uji Staging', platform: 'web' }, requestId, staff && !scoped ? REFRESH_POLICY.staff : REFRESH_POLICY.member);
        await audit(tx, requestId, 'auth.staging_login', 'user', user.id, user.id, { app: role });
        return { refresh };
      });
    },
    async findRegisteredUserByIdentifier(identifier: string): Promise<string | null> {
      const value = identifier.trim();
      if (value.includes('@')) return this.findRegisteredUserByEmail(value);
      if (value.toLowerCase() === DUTY_USERNAME) {
        const [phone] = await db.select({ id: users.id }).from(users).where(and(eq(users.whatsappNumber, DUTY_USERNAME), eq(users.userType, DUTY_ROLE), isNull(users.deletedAt), eq(users.status, 'ACTIVE')));
        return phone?.id ?? null;
      }
      const eligible = async (id: string) => (await grants(db, id)).some((grant) => PORTAL_ROLES.includes(grant.role));
      if (/^[+0-9][0-9\s()-]{6,}$/.test(value)) {
        const phone = normalizeWhatsapp(value);
        const [hit] = await db.select({ id: users.id }).from(users).where(and(eq(users.whatsappNumber, phone), isNull(users.deletedAt), eq(users.status, 'ACTIVE')));
        if (hit && await eligible(hit.id)) return hit.id;
      }
      const named = await db.select({ userId: drivers.userId }).from(drivers).innerJoin(users, eq(users.id, drivers.userId))
        .where(and(sql`lower(${drivers.username}) = lower(${value})`, isNull(drivers.deletedAt), isNull(users.deletedAt), eq(users.status, 'ACTIVE')));
      if (named.length !== 1) return null;
      return (await eligible(named[0]!.userId)) ? named[0]!.userId : null;
    },
    /** Customer Google sign-in (Owner decision, 4 Okt 2026): the one active account with this email that already has
     * a linked Customer profile; null when there is none, the match is ambiguous, or the account exists but has
     * never completed the phone-number step (see `completeCustomerSignup`). */
    async findCustomerAccountByEmail(email: string): Promise<{ userId: string; customerId: string } | null> {
      const normalized = email.trim().toLowerCase();
      const matches = await db.select({ id: users.id }).from(users).where(and(sql`lower(${users.email}) = ${normalized}`, isNull(users.deletedAt), eq(users.status, 'ACTIVE')));
      if (matches.length !== 1) return null;
      const [customer] = await db.select({ id: customers.id }).from(customers).where(and(eq(customers.userId, matches[0]!.id), isNull(customers.deletedAt)));
      return customer ? { userId: matches[0]!.id, customerId: customer.id } : null;
    },
    /** Issues a session for a Customer already resolved by the caller (an existing Google link, or a fresh email
     * match) — mirrors `loginAsUser` but attaches `customerId` and never applies the staff/driver/merchant portal
     * restriction (Customers hold neither). */
    async loginAsCustomer(userId: string, device: { name: string; platform: string }, requestId: string) {
      const result = await db.transaction(async tx => {
        const [user] = await tx.select().from(users).where(and(eq(users.id, userId), isNull(users.deletedAt))).for('update');
        if (!user || user.status !== 'ACTIVE') { await audit(tx, requestId, 'auth.disabled_account', 'user', userId, userId); return { error: unauthorized() }; }
        const [customer] = await tx.select().from(customers).where(and(eq(customers.userId, userId), isNull(customers.deletedAt))).for('update');
        if (!customer || customer.status !== 'ACTIVE') return { error: unauthorized() };
        await tx.update(users).set({ lastLoginAt: new Date(), updatedAt: new Date() }).where(eq(users.id, user.id));
        const { session, refresh } = await createSession(tx, { userId: user.id, customerId: customer.id }, device, requestId, REFRESH_POLICY.member);
        return { data: { user_id: user.id, customer_id: customer.id, guest: false as const, session }, refresh };
      });
      if (result.error) throw result.error;
      return { ...result.data!, roles: await grants(db, result.data!.user_id), refresh: result.refresh ?? null };
    },
    /** True when this number already belongs to a full account (a user, or a Customer linked to one) — Google sign-up must not take it over. */
    async phoneHasAccount(phone: string): Promise<boolean> {
      const [user] = await db.select({ id: users.id }).from(users).where(and(eq(users.whatsappNumber, phone), isNull(users.deletedAt)));
      if (user) return true;
      const [customer] = await db.select({ userId: customers.userId }).from(customers).where(and(eq(customers.whatsappNumber, phone), isNull(customers.deletedAt)));
      return Boolean(customer?.userId);
    },
    /**
     * Completes a first-time Customer Google sign-in once the person proves they own the WhatsApp number Google itself
     * never provides (the whole Customer identity model is phone-first — `customers.whatsappNumber` is required
     * and unique). The proof is a WhatsApp code sent to that exact number (`requestOtp`), so typing someone else's
     * number cannot expose their invoice history. A Guest customer created by earlier checkouts on this number is
     * linked to the Google account (history kept); a number already tied to a full account is refused. Reuses an
     * existing `users` row with this email (e.g. the same person already has a Driver account).
     */
    async completeCustomerSignup(identity: { sub: string; email: string } | null, phone: string, name: string, proof: PhoneProof, device: { name: string; platform: string }, requestId: string, profile?: { address: string; regionName: string }) {
      const result = await db.transaction(async tx => {
        if (await takeProof(tx, proof, requestId) !== phone) return { error: invalidOtp() };
        await lockPhone(tx, phone);
        const [existingCustomer] = await tx.select().from(customers).where(and(eq(customers.whatsappNumber, phone), isNull(customers.deletedAt))).for('update');
        const [existingUserByPhone] = await tx.select({ id: users.id }).from(users).where(and(eq(users.whatsappNumber, phone), isNull(users.deletedAt)));
        if (existingUserByPhone || existingCustomer?.userId) return { error: new AppError(409, 'IDENTITY_VERIFICATION_REQUIRED', 'Nomor WhatsApp ini sudah terdaftar. Masuk dengan kode WhatsApp ke nomor itu, bukan Google.') };
        if (existingCustomer && existingCustomer.status !== 'ACTIVE') return { error: unauthorized() };
        const normalizedEmail = identity?.email.trim().toLowerCase() ?? null;
        let [user] = normalizedEmail ? await tx.select().from(users).where(and(sql`lower(${users.email}) = ${normalizedEmail}`, isNull(users.deletedAt))).for('update') : [];
        if (user) {
          if (user.status !== 'ACTIVE') { await audit(tx, requestId, 'auth.disabled_account', 'user', user.id, user.id); return { error: unauthorized() }; }
        } else {
          [user] = await tx.insert(users).values({ userType: 'CUSTOMER', displayName: name, whatsappNumber: phone, ...(normalizedEmail ? { email: normalizedEmail } : {}) }).returning();
          await audit(tx, requestId, 'user.created', 'user', user!.id, user!.id, { user_type: 'CUSTOMER', via: identity ? 'google' : 'whatsapp' });
        }
        let customer;
        if (existingCustomer) {
          // Guest checkouts on this number now belong to the verified owner: keep the history, retire the Guest sessions.
          const guestId = existingCustomer.id;
          [customer] = await tx.update(customers).set({ userId: user!.id, accountConvertedAt: new Date(), updatedAt: new Date(), ...(profile ? { name, address: profile.address, regionName: profile.regionName } : {}) }).where(eq(customers.id, guestId)).returning();
          await tx.update(sessions).set({ revokedAt: new Date() }).where(and(eq(sessions.customerId, guestId), eq(sessions.kind, 'GUEST'), isNull(sessions.revokedAt)));
          await tx.update(devices).set({ revokedAt: new Date() }).where(and(eq(devices.customerId, guestId), isNull(devices.userId), isNull(devices.revokedAt)));
          await audit(tx, requestId, 'guest.converted', 'customer', guestId, user!.id, { user_id: user!.id, via: identity ? 'google_otp' : 'whatsapp_otp' }, { user_id: null });
        } else {
          [customer] = await tx.insert(customers).values({ userId: user!.id, whatsappNumber: phone, name, accountConvertedAt: new Date(), ...(profile ? { address: profile.address, regionName: profile.regionName } : {}) }).returning();
          await audit(tx, requestId, 'customer.created', 'customer', customer!.id, user!.id, { via: identity ? 'google' : 'whatsapp' });
        }
        await proven(tx, requestId, proof, user!.id);
        const existingGrants = await grants(tx, user!.id);
        if (!existingGrants.some((grant) => grant.role === 'CUSTOMER')) {
          const [role] = await tx.select().from(roles).where(and(eq(roles.code, 'CUSTOMER'), isNull(roles.deletedAt)));
          if (!role) throw new AppError(503, 'SERVICE_NOT_READY', 'Konfigurasi akses belum tersedia.');
          await tx.insert(userRoles).values({ userId: user!.id, roleId: role.id, scopeType: 'SELF', scopeId: customer!.id });
          await audit(tx, requestId, 'role.assigned', 'user', user!.id, user!.id, { role: 'CUSTOMER', scope: 'SELF', scope_id: customer!.id });
        }
        const [currentGoogle] = identity ? await tx.select().from(accountGoogleIdentities).where(and(eq(accountGoogleIdentities.userId, user!.id), isNull(accountGoogleIdentities.revokedAt))) : [];
        if (identity && currentGoogle?.googleSub !== identity.sub) {
          if (currentGoogle) await tx.update(accountGoogleIdentities).set({ revokedAt: new Date() }).where(eq(accountGoogleIdentities.id, currentGoogle.id));
          await tx.insert(accountGoogleIdentities).values({ userId: user!.id, googleSub: identity.sub, email: identity.email });
          await audit(tx, requestId, 'auth.google.linked', 'user', user!.id, user!.id, { email: identity.email });
        }
        await tx.update(users).set({ lastLoginAt: new Date(), updatedAt: new Date() }).where(eq(users.id, user!.id));
        const { session, refresh } = await createSession(tx, { userId: user!.id, customerId: customer!.id }, device, requestId, REFRESH_POLICY.member);
        return { data: { user_id: user!.id, customer_id: customer!.id, guest: false as const, session }, refresh };
      });
      if (result.error) throw result.error;
      return { ...result.data!, roles: await grants(db, result.data!.user_id), refresh: result.refresh ?? null };
    },
    /** Marks the caller's own live session ELEVATED after a PIN, a password or a fresh Google re-login. How long it counts is decided in elevation.ts. */
    async elevateSession(userId: string, sessionId: string, requestId: string, method: 'GOOGLE' | 'PIN' | 'PASSWORD') {
      return db.transaction(async (tx) => {
        const [session] = await tx.select().from(sessions).where(eq(sessions.id, sessionId)).for('update');
        if (!session || session.userId !== userId || session.kind !== 'ACCOUNT' || session.revokedAt || session.expiresAt <= new Date()) throw unauthorized();
        return markElevated(tx, session, requestId, method);
      });
    },
    async guest(phone: string, name: string, requestId: string) {
      return db.transaction(async tx => {
        await lockPhone(tx, phone);
        const [existingCustomer] = await tx.select({ id: customers.id }).from(customers).where(and(eq(customers.whatsappNumber, phone), isNull(customers.deletedAt)));
        const [existingUser] = await tx.select({ id: users.id }).from(users).where(and(eq(users.whatsappNumber, phone), isNull(users.deletedAt)));
        if (existingCustomer || existingUser) throw new AppError(409, 'IDENTITY_VERIFICATION_REQUIRED', 'Lanjutkan melalui verifikasi identitas; nomor saja tidak memberikan akses riwayat.');
        const [customer] = await tx.insert(customers).values({ whatsappNumber: phone, name, guestSince: new Date() }).returning();
        const { session } = await createSession(tx, { userId: null, customerId: customer!.id }, { name: 'Guest browser', platform: 'web' }, requestId);
        await audit(tx, requestId, 'guest.created', 'customer', customer!.id, null, { guest: true });
        return { customer_id: customer!.id, guest: true, session };
      });
    },
    /**
     * Trades the refresh cookie for a fresh access token and rotates the cookie. A phone that lost the answer (weak signal, app
     * closed) still holds the previous secret, so that one keeps working until its successor is used. Any older secret, or a
     * successor that was replaced meanwhile, means the cookie was copied: the whole session is revoked.
     */
    async refresh(rawCookie: string, requestId: string): Promise<{ session: { access_token: string; expires_at: Date; session_id: string }; refresh: RefreshIssue | null }> {
      const [sessionId, secret] = rawCookie.split('.');
      if (!sessionId || !secret || !/^[0-9a-f-]{36}$/.test(sessionId) || !/^[A-Za-z0-9_-]{43}$/.test(secret)) throw unauthorized();
      const outcome = await db.transaction(async (tx) => {
        const [row] = await tx.select({ session: sessions, deviceRevoked: devices.revokedAt, userStatus: users.status, userDeleted: users.deletedAt }).from(sessions)
          .innerJoin(devices, eq(devices.id, sessions.deviceId)).leftJoin(users, eq(users.id, sessions.userId)).where(eq(sessions.id, sessionId)).for('update', { of: sessions });
        const now = new Date();
        const current = row?.session;
        if (!row || !current || current.revokedAt || !current.refreshHash || !current.userId) return { error: unauthorized() };
        if (row.deviceRevoked || row.userStatus !== 'ACTIVE' || row.userDeleted) return { error: unauthorized() };
        if ((current.refreshExpiresAt && current.refreshExpiresAt <= now) || (current.refreshAbsoluteExpiresAt && current.refreshAbsoluteExpiresAt <= now)) {
          await tx.update(sessions).set({ revokedAt: now }).where(eq(sessions.id, current.id));
          return { error: unauthorized() };
        }
        const presented = hashRefresh(secret, config.tokenSecret);
        const accessToken = randomBytes(32).toString('base64url');
        const expiresAt = new Date(now.getTime() + (config.accessTtlSeconds ?? config.sessionTtlSeconds) * 1000);
        const issued = (nextSecret: string, idleEnd: Date): RefreshIssue => ({ token: current.id + '.' + nextSecret, max_age_seconds: Math.max(60, Math.floor((idleEnd.getTime() - now.getTime()) / 1000)) });
        const session = { access_token: accessToken, expires_at: expiresAt, session_id: current.id };
        const previous = current.prevRefreshHash !== null && presented === current.prevRefreshHash;
        if (previous && current.refreshRotatedAt && now.getTime() - current.refreshRotatedAt.getTime() <= REFRESH_GRACE_MS) {
          // Asked twice within moments: repeat the cookie of the first answer, so it does not matter which answer arrives, or arrives last.
          await tx.update(sessions).set({ tokenHash: hashToken(accessToken, config.tokenSecret), expiresAt, lastSeenAt: now }).where(eq(sessions.id, current.id));
          const nextSecret = nextRefreshSecret(secret, current.refreshRotatedAt, config.tokenSecret);
          // A cookie rotated by an older version of the app had a random successor that cannot be repeated.
          const repeatable = hashRefresh(nextSecret, config.tokenSecret) === current.refreshHash && current.refreshExpiresAt;
          return { data: { session, refresh: repeatable ? issued(nextSecret, repeatable) : null } };
        }
        if (previous || presented === current.refreshHash) {
          const nextSecret = nextRefreshSecret(secret, now, config.tokenSecret);
          // The idle window keeps its original length: it always ends idle-length after the moment of the latest rotation.
          const idleMs = current.refreshExpiresAt ? Math.max(60_000, current.refreshExpiresAt.getTime() - (current.refreshRotatedAt ?? current.issuedAt).getTime()) : 30 * DAY_MS;
          const idleEnd = new Date(Math.min(now.getTime() + idleMs, (current.refreshAbsoluteExpiresAt ?? new Date(now.getTime() + idleMs)).getTime()));
          await tx.update(sessions).set({ tokenHash: hashToken(accessToken, config.tokenSecret), expiresAt, prevRefreshHash: presented, refreshHash: hashRefresh(nextSecret, config.tokenSecret), refreshRotatedAt: now, refreshExpiresAt: idleEnd, lastSeenAt: now }).where(eq(sessions.id, current.id));
          await audit(tx, requestId, previous ? 'session.refresh_recovered' : 'session.refreshed', 'session', current.id, current.userId);
          return { data: { session, refresh: issued(nextSecret, idleEnd) } };
        }
        await tx.update(sessions).set({ revokedAt: now }).where(eq(sessions.id, current.id));
        await audit(tx, requestId, 'session.refresh_reuse_detected', 'session', current.id, current.userId);
        return { error: unauthorized() };
      });
      if ('error' in outcome && outcome.error) throw outcome.error;
      return outcome.data!;
    },

    async authenticate(token: string): Promise<Principal> {
      const [row] = await db.select({ session: sessions, deviceRevoked: devices.revokedAt, userStatus: users.status, userDeleted: users.deletedAt, customerDeleted: customers.deletedAt, customerStatus: customers.status }).from(sessions)
        .innerJoin(devices, eq(devices.id, sessions.deviceId)).leftJoin(users, eq(users.id, sessions.userId)).leftJoin(customers, eq(customers.id, sessions.customerId))
        .where(and(eq(sessions.tokenHash, hashToken(token, config.tokenSecret)), isNull(sessions.revokedAt), gt(sessions.expiresAt, new Date()))).limit(1);
      if (!row || row.deviceRevoked || (row.session.userId && (row.userStatus !== 'ACTIVE' || row.userDeleted)) || (row.session.customerId && (row.customerDeleted || row.customerStatus !== 'ACTIVE'))) throw unauthorized();
      return { sessionId: row.session.id, deviceId: row.session.deviceId, userId: row.session.userId, customerId: row.session.customerId, guest: row.session.kind === 'GUEST' };
    },
    async me(p: Principal) {
      if (p.guest) return { customer_id: p.customerId, guest: true, roles: [], permissions: [], permissions_version: null, verification_level: 'BASIC', capabilities: ['auth.me', 'auth.logout'] };
      const context = await accessContext(db, p.userId!, p.sessionId);
      const [[pw], [pin]] = await Promise.all([
        db.select({ mustChange: userPasswords.mustChange }).from(userPasswords).where(eq(userPasswords.userId, p.userId!)),
        db.select({ userId: userStepUpPins.userId }).from(userStepUpPins).where(eq(userStepUpPins.userId, p.userId!)),
      ]);
      return { must_change_password: Boolean(pw?.mustChange), has_pin: Boolean(pin), id: context.user.id, display_name: context.user.displayName, user_type: context.user.userType, status: context.user.status, email: context.user.email, whatsapp_number: context.user.whatsappNumber, customer_id: p.customerId, guest: false, roles: context.assignments.map(({ role, assignment }) => ({ role: role.code, scope: assignment.scopeType, scope_id: assignment.scopeId })), permissions: context.permissionKeys, permissions_version: context.user.permissionsVersion, verification_level: context.verificationLevel, elevated_until: context.verificationLevel === 'ELEVATED' ? context.session.elevatedUntil : null, account_change_until: context.verificationLevel === 'ELEVATED' ? accountChangeUntil(context.session) : null };
    },
    /** Sets the account's login email (Admin/Driver mandatory channel). Requires a verification from the last minutes — same gate as linking Google. */
    async updateEmail(p: Principal, email: string, requestId: string) {
      if (p.guest || !p.userId) throw new AppError(403, 'FORBIDDEN', 'Akun dengan sesi aktif diperlukan.');
      const context = await accessContext(db, p.userId, p.sessionId);
      requireRecentVerification(context);
      const normalized = email.trim().toLowerCase();
      const [existing] = await db.select({ id: users.id }).from(users).where(and(eq(users.email, normalized), isNull(users.deletedAt)));
      if (existing && existing.id !== p.userId) throw new AppError(409, 'EMAIL_TAKEN', 'Email ini sudah dipakai akun lain.');
      const before = context.user.email;
      await db.update(users).set({ email: normalized, updatedAt: new Date() }).where(eq(users.id, p.userId));
      await db.transaction((tx) => audit(tx, requestId, 'user.email_updated', 'user', p.userId!, p.userId, { email: normalized }, { email: before }));
      return { email: normalized };
    },
    async requireOwner(p: Principal, permission: string) {
      if (!PERMISSION_KEYS.includes(permission as PermissionKey)) throw new AppError(403, 'FORBIDDEN', 'Permission tidak didukung.');
      await authorize(db, p.userId, p.sessionId, permission as PermissionKey);
    },
    async blockConversion(p: Principal, requestId: string): Promise<never> {
      if (!p.guest) throw new AppError(403, 'FORBIDDEN', 'Hanya konteks Guest yang dapat meminta konversi.');
      await db.transaction(tx => audit(tx, requestId, 'guest.conversion_blocked', 'customer', p.customerId, null));
      throw new AppError(409, 'GUEST_CONVERSION_REQUIRES_POLICY', 'Konversi riwayat Guest ditahan sampai kebijakan resolusi identitas disetujui.');
    },
    async list(p: Principal, target: 'session' | 'device', paging: { limit: number; cursor?: string | undefined }) {
      const table = target === 'session' ? sessions : devices;
      const scope = p.guest ? eq(table.id, target === 'session' ? p.sessionId : p.deviceId) : eq(table.userId, p.userId!);
      const predicate = paging.cursor ? and(scope, gt(table.id, paging.cursor)) : scope;
      const rows = target === 'session'
        ? await db.select({ id: sessions.id, device_id: sessions.deviceId, issued_at: sessions.issuedAt, expires_at: sessions.expiresAt, last_seen_at: sessions.lastSeenAt, revoked_at: sessions.revokedAt }).from(sessions).where(predicate).orderBy(sessions.id).limit(paging.limit + 1).offset(pageOffset(paging))
        : await db.select({ id: devices.id, name: devices.name, platform: devices.platform, issued_at: devices.issuedAt, last_seen_at: devices.lastSeenAt, revoked_at: devices.revokedAt }).from(devices).where(predicate).orderBy(devices.id).limit(paging.limit + 1).offset(pageOffset(paging));
      const hasMore = rows.length > paging.limit;
      const data = rows.slice(0, paging.limit).map(row => ({ ...row, current: row.id === (target === 'session' ? p.sessionId : p.deviceId) }));
      return { data, page: { limit: paging.limit, next_cursor: hasMore ? data.at(-1)!.id : null, has_more: hasMore } };
    },
    async revoke(p: Principal, target: 'session' | 'device', id: string, requestId: string) {
      if (p.guest && (target !== 'session' || id !== p.sessionId)) throw new AppError(403, 'FORBIDDEN', 'Guest hanya dapat mengakhiri sesi aktif.');
      await db.transaction(async tx => {
        const table = target === 'session' ? sessions : devices;
        const scope = p.guest ? eq(table.id, p.sessionId) : eq(table.userId, p.userId!);
        const [record] = await tx.select({ id: table.id, revokedAt: table.revokedAt }).from(table).where(and(eq(table.id, id), scope)).for('update');
        if (!record) throw new AppError(404, 'NOT_FOUND', 'Data tidak ditemukan.');
        if (record.revokedAt) return;
        const now = new Date();
        await tx.update(table).set({ revokedAt: now }).where(eq(table.id, id));
        if (target === 'device') await tx.update(sessions).set({ revokedAt: now }).where(and(eq(sessions.deviceId, id), isNull(sessions.revokedAt)));
        await audit(tx, requestId, `${target}.revoked`, target, id, p.userId, { revoked_at: now }, { revoked_at: null });
      });
      return { revoked: true };
    },
  };
}
