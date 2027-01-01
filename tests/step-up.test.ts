import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
  // skipIf only skips test execution, not this describe body's own collection-time statements — without this
  // guard, new URL(databaseUrl!) below still runs (and throws) even when TEST_DATABASE_URL is unset.
  if (!databaseUrl) return;
  const admin = createDatabase(databaseUrl!);
  const isolatedName = `step_up_test_${randomBytes(8).toString('hex')}`;
  const isolatedUrl = new URL(databaseUrl!); isolatedUrl.pathname = `/${isolatedName}`;
  const store = createDatabase(isolatedUrl.href);
  const config: Config = { databaseUrl: isolatedUrl.href, nodeEnv: 'test', host: '127.0.0.1', port: 3000, allowedOrigin: 'http://localhost:3000', tokenSecret: 'step-up-isolated-test-secret-longer-than-32', otpTtlSeconds: 300, sessionTtlSeconds: 3600, email: { provider: 'resend', resendApiKey: 'test-key', from: 'test@example.com' } };
  // Step-up (Owner and self) sends its code by email — stands in for Resend, no real network call is ever made.
  const delivered = new Map<string, string>();
  let failProvider = false;
  const hoursLeft = (until: Date) => (until.getTime() - Date.now()) / 3_600_000;
  const emailFetcher: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (!url.startsWith('https://api.resend.com/emails')) throw new Error('unexpected fetch in test: ' + url);
    if (failProvider) return new Response(null, { status: 503 });
    const body = JSON.parse(String(init?.body)) as { to: string[]; text: string };
    const match = /Kode OTP Cak Ed Anda: (\d{6})/.exec(body.text);
    if (match) delivered.set(body.to[0]!, match[1]!);
    return new Response('{}', { status: 200 });
  };
  let service: ReturnType<typeof createStepUpService>;
  let ownerRoleId: string;
  beforeAll(async () => {
    if (!new URL(databaseUrl!).pathname.endsWith('_test')) throw new Error('Dedicated TEST_DATABASE_URL required');
    await admin.client.unsafe(`CREATE DATABASE ${isolatedName}`);
    await migrate(store.db, { migrationsFolder: './migrations' });
    const [role] = await store.db.insert(roles).values({ code: 'OWNER', name: 'Owner' }).returning(); ownerRoleId = role!.id;
    const [permission] = await store.db.insert(permissions).values({ code: 'owner.access.approve', resource: 'owner', action: 'access.approve', scope: 'GLOBAL' }).returning();
    await store.db.insert(rolePermissions).values({ roleId: ownerRoleId, permissionId: permission!.id });
    service = createStepUpService(store.db, config, undefined, { fetcher: emailFetcher });
  });
  afterAll(async () => {
    await store.client.end(); await admin.client.unsafe(`DROP DATABASE IF EXISTS ${isolatedName}`); await admin.client.end();
  });
  async function identity(owner = true, withEmail = true) {
    const id = randomUUID(), deviceId = randomUUID(), sessionId = randomUUID();
    const phone = `+628${BigInt(`0x${randomBytes(6).toString('hex')}`).toString().padStart(15, '0')}`;
    const email = withEmail ? `step-up-${id}@example.com` : null;
    await store.db.insert(users).values({ id, userType: owner ? 'INTERNAL' : 'CUSTOMER', displayName: 'Step-up test', whatsappNumber: phone, ...(email ? { email } : {}) });
    if (owner) await store.db.insert(userRoles).values({ userId: id, roleId: ownerRoleId, scopeType: 'GLOBAL' });
    await store.db.insert(devices).values({ id: deviceId, userId: id, name: 'Isolated test', platform: 'test', lastSeenAt: new Date() });
    await store.db.insert(sessions).values({ id: sessionId, userId: id, deviceId, tokenHash: hashToken(randomUUID(), config.tokenSecret), kind: 'ACCOUNT', verificationLevel: 'VERIFIED', expiresAt: new Date(Date.now() + 3_600_000) });
    return { p: { userId: id, deviceId, sessionId, customerId: null, guest: false } satisfies Principal, phone, email };
  }
  async function challenge() {
    const value = await identity(); const requested = await service.request(value.p, randomUUID());
    return { ...value, id: requested.challenge_id, code: delivered.get(value.email!)! };
  }
  it('issues hashed session-bound OTP, elevates for 12 hours and exposes /me metadata without secrets', async () => {
    const c = await challenge();
    const result = await service.verify(c.p, c.id, c.code, 'test-success');
    expect(result.verification_level).toBe('ELEVATED'); expect(hoursLeft(result.elevated_until)).toBeCloseTo(12, 1);
    const [row] = await store.db.select().from(stepUpChallenges).where(eq(stepUpChallenges.id, c.id));
    expect(row!.codeHash).not.toContain(c.code); expect(row!.sessionId).toBe(c.p.sessionId); expect(row!.consumedAt).not.toBeNull(); expect(row!.attempts).toBe(1);
    const me = await createAuthService(store.db, config).me(c.p); expect(me.elevated_until).toEqual(result.elevated_until);
    const logs = await store.db.select().from(auditLogs).where(eq(auditLogs.actorId, c.p.userId));
    const encoded = JSON.stringify(logs); expect(encoded).not.toContain(c.code); expect(encoded).not.toContain(c.phone); expect(encoded).not.toContain(row!.codeHash);
    expect(logs.some(l => l.action === 'auth.step_up.verified')).toBe(true);
  });
  // Cak Ed, 22 Des 2026: 12 hours from the check. The access token that is about to end is renewed by the portal, so it must not cut the verification short.
  it('is not cut short by an access token that is about to end', async () => {
    const c = await challenge();
    await store.db.update(sessions).set({ expiresAt: new Date(Date.now() + 30_000) }).where(eq(sessions.id, c.p.sessionId));
    expect(hoursLeft((await service.verify(c.p, c.id, c.code, randomUUID())).elevated_until)).toBeCloseTo(12, 1);
  });
  it('sends a code that works for its full 5 minutes, also when the access token is about to end', async () => {
    const c = await identity();
    await store.db.update(sessions).set({ expiresAt: new Date(Date.now() + 30_000) }).where(eq(sessions.id, c.p.sessionId));
    expect((await service.request(c.p, randomUUID())).expires_in).toBeGreaterThan(290);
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
  it('rejects expiry and never permits WhatsApp OTP login crossover', async () => {
    const c = await challenge();
    await expect(createAuthService(store.db, config).verifyOtp({ challengeId: c.id, code: c.code }, { name: 'test', platform: 'test' }, randomUUID())).rejects.toMatchObject({ code: 'OTP_INVALID' });
    await store.db.update(stepUpChallenges).set({ expiresAt: new Date(0) }).where(eq(stepUpChallenges.id, c.id));
    await expect(service.verify(c.p, c.id, c.code, randomUUID())).rejects.toMatchObject({ code: 'OTP_INVALID' });
  });
  it('serializes concurrent request and verify, allowing exactly one success', async () => {
    const c = await identity(); const requested = await Promise.allSettled([service.request(c.p, randomUUID()), service.request(c.p, randomUUID())]);
    expect(requested.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    const success = requested.find(r => r.status === 'fulfilled')!; if (success.status !== 'fulfilled') throw new Error('Missing request');
    const verified = await Promise.allSettled([service.verify(c.p, success.value.challenge_id, delivered.get(c.email!)!, randomUUID()), service.verify(c.p, success.value.challenge_id, delivered.get(c.email!)!, randomUUID())]);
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
    const app = await buildApp(config, { emailFetcher });
    try {
      const c = await identity(); const token = randomBytes(32).toString('base64url');
      await store.db.update(sessions).set({ tokenHash: hashToken(token, config.tokenSecret) }).where(eq(sessions.id, c.p.sessionId));
      const headers = { authorization: `Bearer ${token}` };
      expect((await app.inject({ method: 'POST', url: '/api/v1/auth/step-up/request', payload: {} })).statusCode).toBe(401);
      expect((await app.inject({ method: 'POST', url: '/api/v1/auth/step-up/request', headers, payload: { whatsapp_number: c.phone } })).statusCode).toBe(400);
      const requested = await app.inject({ method: 'POST', url: '/api/v1/auth/step-up/request', headers, payload: {} });
      expect(requested.statusCode).toBe(202); const id = requested.json().data.challenge_id as string;
      expect((await app.inject({ method: 'POST', url: '/api/v1/auth/step-up/verify', headers, payload: { challenge_id: id, code: delivered.get(c.email!), user_id: c.p.userId } })).statusCode).toBe(400);
      const verified = await app.inject({ method: 'POST', url: '/api/v1/auth/step-up/verify', headers, payload: { challenge_id: id, code: delivered.get(c.email!) } });
      expect(verified.statusCode).toBe(200); expect(verified.json().data.verification_level).toBe('ELEVATED');
      const me = await app.inject({ url: '/api/v1/auth/me', headers });
      expect(me.json().data.elevated_until).toBe(verified.json().data.elevated_until);
    } finally { await app.close(); }
  });
  it('requires an email on file before a code can be sent', async () => {
    const c = await identity(true, false);
    await expect(service.request(c.p, randomUUID())).rejects.toMatchObject({ code: 'EMAIL_REQUIRED' });
  });
  it('fails closed for missing email configuration and provider failure, without elevation', async () => {
    const c = await identity();
    const { email: unusedEmail, ...withoutEmail } = config;
    void unusedEmail;
    await expect(createStepUpService(store.db, withoutEmail, undefined, { fetcher: emailFetcher }).request(c.p, randomUUID())).rejects.toMatchObject({ code: 'PROVIDER_ERROR' });
    failProvider = true;
    try { await expect(service.request(c.p, randomUUID())).rejects.toMatchObject({ code: 'PROVIDER_ERROR' }); } finally { failProvider = false; }
    const [row] = await store.db.select().from(stepUpChallenges).where(eq(stepUpChallenges.userId, c.p.userId)); expect(row!.deliveryStatus).toBe('FAILED'); expect(row!.consumedAt).not.toBeNull();
    const [session] = await store.db.select().from(sessions).where(eq(sessions.id, c.p.sessionId)); expect(session!.verificationLevel).toBe('VERIFIED');
  });
});
