import { randomBytes, randomUUID } from 'node:crypto';
import { and, eq, gt, isNull, lte, or, sql } from 'drizzle-orm';
import type { Config } from '../../config/env.js';
import type { Database, Transaction } from '../../db/client.js';
import { auditLogs, customers, devices, otpChallenges, roles, sessions, userRoles, users } from '../../db/schema.js';
import { accessContext, authorize } from '../rbac/policy.js';
import { PERMISSION_KEYS, type PermissionKey } from '../rbac/registry.js';
import { createOtpProvider, ProviderError } from '../../adapters/otp-provider.js';
import { AppError } from '../../shared/errors.js';
import { hashSecret, hashToken, otpCode, verifySecret } from '../../shared/security.js';

export type Principal = { sessionId: string; deviceId: string; userId: string | null; customerId: string | null; guest: boolean };
export const audit = (tx: Transaction, requestId: string, action: string, entityType: string, entityId: string | null, actorId: string | null, afterData: unknown = null, beforeData: unknown = null) => tx.insert(auditLogs).values({ actorType: actorId ? 'USER' : 'ANONYMOUS', actorId, source: 'human', action, entityType, entityId, correlationId: requestId, afterData, beforeData });
const unauthorized = () => new AppError(401, 'UNAUTHENTICATED', 'Sesi tidak valid atau telah berakhir.');
const invalidOtp = () => new AppError(422, 'OTP_INVALID', 'Kode verifikasi tidak valid atau telah berakhir.');

export function createAuthService(db: Database, config: Config) {
  const provider = createOtpProvider(config);
  const lockPhone = (tx: Transaction, phone: string) => tx.execute(sql`select pg_advisory_xact_lock(hashtext(${phone}))`);
  async function createSession(tx: Transaction, identity: { userId: string | null; customerId: string | null }, device: { name: string; platform: string }, requestId: string) {
    const accessToken = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + config.sessionTtlSeconds * 1000);
    const [createdDevice] = await tx.insert(devices).values({ ...identity, name: device.name, platform: device.platform }).returning();
    const [session] = await tx.insert(sessions).values({ ...identity, deviceId: createdDevice!.id, tokenHash: hashToken(accessToken, config.tokenSecret), kind: identity.userId ? 'ACCOUNT' : 'GUEST', verificationLevel: identity.userId ? 'VERIFIED' : 'BASIC', expiresAt }).returning();
    await audit(tx, requestId, 'session.created', 'session', session!.id, identity.userId, { device_id: createdDevice!.id, kind: session!.kind, expires_at: expiresAt });
    return { access_token: accessToken, expires_at: expiresAt, session_id: session!.id };
  }
  async function grants(userId: string) {
    const now = new Date();
    return db.select({ role: roles.code, scope: userRoles.scopeType, scope_id: userRoles.scopeId }).from(userRoles).innerJoin(roles, eq(roles.id, userRoles.roleId)).where(and(eq(userRoles.userId, userId), eq(userRoles.status, 'ACTIVE'), isNull(userRoles.revokedAt), lte(userRoles.effectiveFrom, now), or(isNull(userRoles.effectiveUntil), gt(userRoles.effectiveUntil, now)), isNull(userRoles.deletedAt), eq(roles.status, 'ACTIVE'), isNull(roles.deletedAt)));
  }
  return {
    async requestOtp(phone: string, requestId: string) {
      if (!config.otpProviderUrl || !config.otpProviderToken) throw new ProviderError();
      const id = randomUUID(); const code = otpCode(); const codeHash = await hashSecret(`${id}:${code}:${config.tokenSecret}`);
      const expiresAt = new Date(Date.now() + config.otpTtlSeconds * 1000);
      await db.transaction(async tx => {
        await lockPhone(tx, phone);
        const recent = await tx.select({ id: otpChallenges.id }).from(otpChallenges).where(and(eq(otpChallenges.whatsappNumber, phone), gt(otpChallenges.issuedAt, new Date(Date.now() - 60_000)))).limit(1);
        if (recent.length) throw new AppError(429, 'RATE_LIMITED', 'Tunggu sebelum meminta kode baru.');
        await tx.update(otpChallenges).set({ consumedAt: new Date() }).where(and(eq(otpChallenges.whatsappNumber, phone), isNull(otpChallenges.consumedAt)));
        await tx.insert(otpChallenges).values({ id, whatsappNumber: phone, purpose: 'LOGIN', codeHash, expiresAt });
        await audit(tx, requestId, 'otp.requested', 'otp_challenge', id, null, { status: 'PENDING' });
      });
      try { await provider.sendCode(phone, code, requestId); }
      catch {
        await db.transaction(async tx => { await tx.update(otpChallenges).set({ deliveryStatus: 'FAILED', consumedAt: new Date() }).where(eq(otpChallenges.id, id)); await audit(tx, requestId, 'otp.delivery_failed', 'otp_challenge', id, null, { status: 'FAILED' }); });
        throw new ProviderError();
      }
      await db.transaction(async tx => { await tx.update(otpChallenges).set({ deliveryStatus: 'SENT' }).where(eq(otpChallenges.id, id)); await audit(tx, requestId, 'otp.sent', 'otp_challenge', id, null, { status: 'SENT' }); });
      return { challenge_id: id, expires_at: expiresAt };
    },
    async verifyOtp(id: string, code: string, device: { name: string; platform: string }, requestId: string, guestCustomerId?: string) {
      const result = await db.transaction(async tx => {
        const [challenge] = await tx.select().from(otpChallenges).where(eq(otpChallenges.id, id)).for('update');
        if (!challenge || challenge.deliveryStatus !== 'SENT' || challenge.consumedAt || challenge.expiresAt <= new Date() || challenge.attempts >= challenge.maxAttempts) return { error: invalidOtp() };
        const attempts = challenge.attempts + 1;
        const valid = await verifySecret(`${id}:${code}:${config.tokenSecret}`, challenge.codeHash);
        await tx.update(otpChallenges).set({ attempts, ...(valid || attempts >= challenge.maxAttempts ? { consumedAt: new Date() } : {}) }).where(eq(otpChallenges.id, id));
        if (!valid) { await audit(tx, requestId, 'otp.rejected', 'otp_challenge', id, null, { attempts }); return { error: invalidOtp() }; }
        await lockPhone(tx, challenge.whatsappNumber);
        let [user] = await tx.select().from(users).where(and(eq(users.whatsappNumber, challenge.whatsappNumber), isNull(users.deletedAt))).for('update');
        let [customer] = await tx.select().from(customers).where(and(eq(customers.whatsappNumber, challenge.whatsappNumber), isNull(customers.deletedAt))).for('update');
        if (guestCustomerId && customer?.id !== guestCustomerId) return { error: new AppError(403, 'FORBIDDEN', 'Verifikasi harus menggunakan identitas Guest yang sama.') };
        if (customer && customer.status !== 'ACTIVE') return { error: unauthorized() };
        if (user && user.status !== 'ACTIVE') { await audit(tx, requestId, 'auth.disabled_account', 'user', user.id, user.id); return { error: unauthorized() }; }
        if (!user) {
          [user] = await tx.insert(users).values({ userType: 'CUSTOMER', displayName: 'Customer', whatsappNumber: challenge.whatsappNumber }).returning();
          if (customer) {
            const guestId = customer.id;
            [customer] = await tx.update(customers).set({ userId: user!.id, accountConvertedAt: new Date(), updatedAt: new Date() }).where(eq(customers.id, guestId)).returning();
            await tx.update(sessions).set({ revokedAt: new Date() }).where(and(eq(sessions.customerId, guestId), eq(sessions.kind, 'GUEST'), isNull(sessions.revokedAt)));
            await tx.update(devices).set({ revokedAt: new Date() }).where(and(eq(devices.customerId, guestId), isNull(devices.userId), isNull(devices.revokedAt)));
            await audit(tx, requestId, 'guest.converted', 'customer', guestId, user!.id, { user_id: user!.id }, { user_id: null });
          } else {
            [customer] = await tx.insert(customers).values({ userId: user!.id, whatsappNumber: challenge.whatsappNumber, name: 'Customer', accountConvertedAt: new Date() }).returning();
            await audit(tx, requestId, 'customer.created', 'customer', customer!.id, user!.id);
          }
          const [role] = await tx.select().from(roles).where(and(eq(roles.code, 'CUSTOMER'), isNull(roles.deletedAt)));
          if (!role) throw new AppError(503, 'SERVICE_NOT_READY', 'Konfigurasi akses belum tersedia.');
          await tx.insert(userRoles).values({ userId: user!.id, roleId: role.id, scopeType: 'SELF', scopeId: customer!.id });
          await audit(tx, requestId, 'user.created', 'user', user!.id, user!.id, { user_type: 'CUSTOMER' });
          await audit(tx, requestId, 'role.assigned', 'user', user!.id, user!.id, { role: 'CUSTOMER', scope: 'SELF', scope_id: customer!.id });
        }
        await tx.update(users).set({ lastLoginAt: new Date(), updatedAt: new Date() }).where(eq(users.id, user!.id));
        const session = await createSession(tx, { userId: user!.id, customerId: customer?.id ?? null }, device, requestId);
        await audit(tx, requestId, 'otp.verified', 'otp_challenge', id, user!.id);
        return { data: { user_id: user!.id, customer_id: customer?.id ?? null, guest: false, session } };
      });
      if (result.error) throw result.error;
      return { ...result.data!, roles: await grants(result.data!.user_id) };
    },
    async guest(phone: string, name: string, requestId: string) {
      return db.transaction(async tx => {
        await lockPhone(tx, phone);
        const [existingCustomer] = await tx.select({ id: customers.id }).from(customers).where(and(eq(customers.whatsappNumber, phone), isNull(customers.deletedAt)));
        const [existingUser] = await tx.select({ id: users.id }).from(users).where(and(eq(users.whatsappNumber, phone), isNull(users.deletedAt)));
        if (existingCustomer || existingUser) throw new AppError(409, 'IDENTITY_VERIFICATION_REQUIRED', 'Lanjutkan melalui verifikasi identitas; nomor saja tidak memberikan akses riwayat.');
        const [customer] = await tx.insert(customers).values({ whatsappNumber: phone, name, guestSince: new Date() }).returning();
        const session = await createSession(tx, { userId: null, customerId: customer!.id }, { name: 'Guest browser', platform: 'web' }, requestId);
        await audit(tx, requestId, 'guest.created', 'customer', customer!.id, null, { guest: true });
        return { customer_id: customer!.id, guest: true, session };
      });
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
      return { id: context.user.id, display_name: context.user.displayName, user_type: context.user.userType, status: context.user.status, customer_id: p.customerId, guest: false, roles: context.assignments.map(({ role, assignment }) => ({ role: role.code, scope: assignment.scopeType, scope_id: assignment.scopeId })), permissions: context.permissionKeys, permissions_version: context.user.permissionsVersion, verification_level: context.verificationLevel, elevated_until: context.verificationLevel === 'ELEVATED' ? context.session.elevatedUntil : null };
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
        ? await db.select({ id: sessions.id, device_id: sessions.deviceId, issued_at: sessions.issuedAt, expires_at: sessions.expiresAt, last_seen_at: sessions.lastSeenAt, revoked_at: sessions.revokedAt }).from(sessions).where(predicate).orderBy(sessions.id).limit(paging.limit + 1)
        : await db.select({ id: devices.id, name: devices.name, platform: devices.platform, issued_at: devices.issuedAt, last_seen_at: devices.lastSeenAt, revoked_at: devices.revokedAt }).from(devices).where(predicate).orderBy(devices.id).limit(paging.limit + 1);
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
