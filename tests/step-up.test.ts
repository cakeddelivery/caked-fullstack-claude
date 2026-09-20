import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { randomBytes, randomUUID } from 'node:crypto';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { eq } from 'drizzle-orm';
import { createDatabase } from '../src/db/client.js';
import { buildApp } from '../src/app.js';
import { auditLogs, devices, permissions, rolePermissions, roles, sessions, stepUpChallenges, userRoles, users } from '../src/db/schema.js';
import { createStepUpService } from '../src/modules/auth/step-up.js';
import { createAuthService, type Principal } from '../src/modules/auth/service.js';
import { hashToken } from '../src/shared/security.js';
import type { Config } from '../src/config/env.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
describe.skipIf(!databaseUrl)('Owner step-up PostgreSQL integration', () => {
  const admin = createDatabase(databaseUrl!);
  const isolatedName = `step_up_test_${randomBytes(8).toString('hex')}`;
  const isolatedUrl = new URL(databaseUrl!); isolatedUrl.pathname = `/${isolatedName}`;
  const store = createDatabase(isolatedUrl.href);
  const config: Config = { databaseUrl: isolatedUrl.href, nodeEnv: 'test', host: '127.0.0.1', port: 3000, allowedOrigin: 'http://localhost:3000', tokenSecret: 'step-up-isolated-test-secret-longer-than-32', otpTtlSeconds: 300, sessionTtlSeconds: 3600, otpProviderToken: 'local-test-only' };
  const delivered = new Map<string, string>();
  let failProvider = false;
  const provider = createServer(async (req, res) => {
    let body = ''; for await (const part of req) body += part;
    const payload = JSON.parse(body) as { to: string; code: string };
    if (failProvider) { res.writeHead(503).end(); return; }
    delivered.set(payload.to, payload.code); res.writeHead(200).end('{}');
  });
  let service: ReturnType<typeof createStepUpService>;
  let ownerRoleId: string;
  beforeAll(async () => {
    if (!new URL(databaseUrl!).pathname.endsWith('_test')) throw new Error('Dedicated TEST_DATABASE_URL required');
    await admin.client.unsafe(`CREATE DATABASE ${isolatedName}`);
    await migrate(store.db, { migrationsFolder: './migrations' });
    const [role] = await store.db.insert(roles).values({ code: 'OWNER', name: 'Owner' }).returning(); ownerRoleId = role!.id;
    const [permission] = await store.db.insert(permissions).values({ code: 'owner.access.approve', resource: 'owner', action: 'access.approve', scope: 'GLOBAL' }).returning();
    await store.db.insert(rolePermissions).values({ roleId: ownerRoleId, permissionId: permission!.id });
    provider.listen(0, '127.0.0.1'); await once(provider, 'listening');
    config.otpProviderUrl = `http://127.0.0.1:${(provider.address() as AddressInfo).port}`;
    service = createStepUpService(store.db, config);
  });
  afterAll(async () => {
    if (provider.listening) await new Promise<void>((resolve, reject) => provider.close(e => e ? reject(e) : resolve()));
    await store.client.end(); await admin.client.unsafe(`DROP DATABASE IF EXISTS ${isolatedName}`); await admin.client.end();
  });
  async function identity(owner = true) {
    const id = randomUUID(), deviceId = randomUUID(), sessionId = randomUUID();
    const phone = `+628${BigInt(`0x${randomBytes(6).toString('hex')}`).toString().padStart(15, '0')}`;
    await store.db.insert(users).values({ id, userType: owner ? 'INTERNAL' : 'CUSTOMER', displayName: 'Step-up test', whatsappNumber: phone });
    if (owner) await store.db.insert(userRoles).values({ userId: id, roleId: ownerRoleId, scopeType: 'GLOBAL' });
    await store.db.insert(devices).values({ id: deviceId, userId: id, name: 'Isolated test', platform: 'test', lastSeenAt: new Date() });
    await store.db.insert(sessions).values({ id: sessionId, userId: id, deviceId, tokenHash: hashToken(randomUUID(), config.tokenSecret), kind: 'ACCOUNT', verificationLevel: 'VERIFIED', expiresAt: new Date(Date.now() + 3_600_000) });
    return { p: { userId: id, deviceId, sessionId, customerId: null, guest: false } satisfies Principal, phone };
  }
  async function challenge() {
    const value = await identity(); const requested = await service.request(value.p, randomUUID());
    return { ...value, id: requested.challenge_id, code: delivered.get(value.phone)! };
  }
  it('issues hashed session-bound OTP, elevates for five minutes and exposes /me metadata without secrets', async () => {
    const c = await challenge(); const before = Date.now();
    const result = await service.verify(c.p, c.id, c.code, 'test-success');
    expect(result.verification_level).toBe('ELEVATED'); expect(result.elevated_until.getTime()).toBeGreaterThanOrEqual(before + 299_000); expect(result.elevated_until.getTime()).toBeLessThanOrEqual(Date.now() + 300_000);
    const [row] = await store.db.select().from(stepUpChallenges).where(eq(stepUpChallenges.id, c.id));
    expect(row!.codeHash).not.toContain(c.code); expect(row!.sessionId).toBe(c.p.sessionId); expect(row!.consumedAt).not.toBeNull(); expect(row!.attempts).toBe(1);
    const me = await createAuthService(store.db, config).me(c.p); expect(me.elevated_until).toEqual(result.elevated_until);
    const logs = await store.db.select().from(auditLogs).where(eq(auditLogs.actorId, c.p.userId));
    const encoded = JSON.stringify(logs); expect(encoded).not.toContain(c.code); expect(encoded).not.toContain(c.phone); expect(encoded).not.toContain(row!.codeHash);
    expect(logs.some(l => l.action === 'auth.step_up.verified')).toBe(true);
  });
  it('bounds elevation to session expiry', async () => {
    const c = await challenge(); const expiresAt = new Date(Date.now() + 30_000);
    await store.db.update(sessions).set({ expiresAt }).where(eq(sessions.id, c.p.sessionId));
    expect((await service.verify(c.p, c.id, c.code, randomUUID())).elevated_until).toEqual(expiresAt);
  });
  it('rejects non-Owner, guest, BASIC, and stale principal access', async () => {
    const c = await identity(false); await expect(service.request(c.p, randomUUID())).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const owner = await identity(); await expect(service.request({ ...owner.p, guest: true }, randomUUID())).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await store.db.update(sessions).set({ verificationLevel: 'BASIC' }).where(eq(sessions.id, owner.p.sessionId));
    await expect(service.request(owner.p, randomUUID())).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
  it('authorizes live GLOBAL assignment and permission on both actions', async () => {
    const c = await challenge(); await store.db.update(userRoles).set({ scopeType: 'SELF', scopeId: c.p.userId }).where(eq(userRoles.userId, c.p.userId));
    await expect(service.verify(c.p, c.id, c.code, randomUUID())).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(service.request(c.p, randomUUID())).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
  it('rejects a different session/device/user without consuming the challenge', async () => {
    const c = await challenge(); const other = await identity();
    await expect(service.verify(other.p, c.id, c.code, randomUUID())).rejects.toMatchObject({ code: 'OTP_INVALID' });
    await expect(service.verify({ ...c.p, deviceId: other.p.deviceId }, c.id, c.code, randomUUID())).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await service.verify(c.p, c.id, c.code, randomUUID());
  });
  it('rejects revoked sessions, revoked devices, expired sessions and inactive users', async () => {
    for (const kind of ['session', 'device', 'expired', 'user']) {
      const c = await challenge();
      if (kind === 'session') await store.db.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.id, c.p.sessionId));
      if (kind === 'device') await store.db.update(devices).set({ revokedAt: new Date() }).where(eq(devices.id, c.p.deviceId));
      if (kind === 'expired') await store.db.update(sessions).set({ expiresAt: new Date(0) }).where(eq(sessions.id, c.p.sessionId));
      if (kind === 'user') await store.db.update(users).set({ status: 'INACTIVE' }).where(eq(users.id, c.p.userId));
      await expect(service.verify(c.p, c.id, c.code, randomUUID())).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
      await expect(service.request(c.p, randomUUID())).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    }
  });
  it('consumes at five failed attempts and audits every failure', async () => {
    const c = await challenge(); const wrong = c.code === '111111' ? '222222' : '111111';
    for (let i = 0; i < 5; i++) await expect(service.verify(c.p, c.id, wrong, randomUUID())).rejects.toMatchObject({ code: 'OTP_INVALID' });
    await expect(service.verify(c.p, c.id, c.code, randomUUID())).rejects.toMatchObject({ code: 'OTP_INVALID' });
    const [row] = await store.db.select().from(stepUpChallenges).where(eq(stepUpChallenges.id, c.id)); expect(row!.attempts).toBe(5); expect(row!.consumedAt).not.toBeNull();
    const logs = await store.db.select().from(auditLogs).where(eq(auditLogs.actorId, c.p.userId)); expect(logs.filter(l => l.action === 'auth.step_up.verify_failed')).toHaveLength(6);
  });
  it('rejects expiry and never permits OTP login crossover', async () => {
    const c = await challenge();
    await expect(createAuthService(store.db, config).verifyOtp(c.id, c.code, { name: 'test', platform: 'test' }, randomUUID())).rejects.toMatchObject({ code: 'OTP_INVALID' });
    await store.db.update(stepUpChallenges).set({ expiresAt: new Date(0) }).where(eq(stepUpChallenges.id, c.id));
    await expect(service.verify(c.p, c.id, c.code, randomUUID())).rejects.toMatchObject({ code: 'OTP_INVALID' });
  });
  it('serializes concurrent request and verify, allowing exactly one success', async () => {
    const c = await identity(); const requested = await Promise.allSettled([service.request(c.p, randomUUID()), service.request(c.p, randomUUID())]);
    expect(requested.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    const success = requested.find(r => r.status === 'fulfilled')!; if (success.status !== 'fulfilled') throw new Error('Missing request');
    const verified = await Promise.allSettled([service.verify(c.p, success.value.challenge_id, delivered.get(c.phone)!, randomUUID()), service.verify(c.p, success.value.challenge_id, delivered.get(c.phone)!, randomUUID())]);
    expect(verified.filter(r => r.status === 'fulfilled')).toHaveLength(1);
  });
  it('rate-limits by account even after a phone change and supersedes old challenges after cooldown', async () => {
    const c = await challenge();
    await store.db.update(users).set({ whatsappNumber: `${c.phone}1` }).where(eq(users.id, c.p.userId));
    await expect(service.request(c.p, randomUUID())).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    await store.db.update(stepUpChallenges).set({ issuedAt: new Date(Date.now() - 61_000) }).where(eq(stepUpChallenges.id, c.id));
    await service.request(c.p, randomUUID());
    const [old] = await store.db.select().from(stepUpChallenges).where(eq(stepUpChallenges.id, c.id)); expect(old!.consumedAt).not.toBeNull();
  });
  it('enforces API authentication and strict payloads, then returns elevated /me metadata', async () => {
    const app = await buildApp(config);
    try {
      const c = await identity(); const token = randomBytes(32).toString('base64url');
      await store.db.update(sessions).set({ tokenHash: hashToken(token, config.tokenSecret) }).where(eq(sessions.id, c.p.sessionId));
      const headers = { authorization: `Bearer ${token}` };
      expect((await app.inject({ method: 'POST', url: '/api/v1/auth/step-up/request', payload: {} })).statusCode).toBe(401);
      expect((await app.inject({ method: 'POST', url: '/api/v1/auth/step-up/request', headers, payload: { whatsapp_number: c.phone } })).statusCode).toBe(400);
      const requested = await app.inject({ method: 'POST', url: '/api/v1/auth/step-up/request', headers, payload: {} });
      expect(requested.statusCode).toBe(202); const id = requested.json().data.challenge_id as string;
      expect((await app.inject({ method: 'POST', url: '/api/v1/auth/step-up/verify', headers, payload: { challenge_id: id, code: delivered.get(c.phone), user_id: c.p.userId } })).statusCode).toBe(400);
      const verified = await app.inject({ method: 'POST', url: '/api/v1/auth/step-up/verify', headers, payload: { challenge_id: id, code: delivered.get(c.phone) } });
      expect(verified.statusCode).toBe(200); expect(verified.json().data.verification_level).toBe('ELEVATED');
      const me = await app.inject({ url: '/api/v1/auth/me', headers });
      expect(me.json().data.elevated_until).toBe(verified.json().data.elevated_until);
    } finally { await app.close(); }
  });
  it('fails closed for missing provider, production HTTP and provider failure, without elevation', async () => {
    const c = await identity();
    const missingProvider = { ...config }; delete missingProvider.otpProviderUrl;
    await expect(createStepUpService(store.db, missingProvider).request(c.p, randomUUID())).rejects.toMatchObject({ code: 'PROVIDER_ERROR' });
    await expect(createStepUpService(store.db, { ...config, nodeEnv: 'production' }).request(c.p, randomUUID())).rejects.toMatchObject({ code: 'PROVIDER_ERROR' });
    failProvider = true;
    try { await expect(service.request(c.p, randomUUID())).rejects.toMatchObject({ code: 'PROVIDER_ERROR' }); } finally { failProvider = false; }
    const [row] = await store.db.select().from(stepUpChallenges).where(eq(stepUpChallenges.userId, c.p.userId)); expect(row!.deliveryStatus).toBe('FAILED'); expect(row!.consumedAt).not.toBeNull();
    const [session] = await store.db.select().from(sessions).where(eq(sessions.id, c.p.sessionId)); expect(session!.verificationLevel).toBe('VERIFIED');
  });
});
