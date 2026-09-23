import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createServer } from 'node:http';
import { randomInt, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import { createDatabase } from '../src/db/client.js';
import { roles, otpChallenges, sessions, customers, auditLogs } from '../src/db/schema.js';
import { hashToken, normalizeWhatsapp, hashSecret, verifySecret } from '../src/shared/security.js';

it('normalizes phones and hashes secrets without plaintext', async () => {
  expect(normalizeWhatsapp('0812-3456-7890')).toBe('+6281234567890');
  const hash = await hashSecret('safe-unit-test');
  expect(await verifySecret('safe-unit-test', hash)).toBe(true);
  expect(await verifySecret('wrong', hash)).toBe(false);
  expect(hashToken('one', 'secret')).not.toBe(hashToken('two', 'secret'));
});
it('rejects missing configuration without leaking supplied secrets', () => {
  expect(() => loadConfig({ TOKEN_SECRET: 'do-not-echo' })).toThrow('environment variables');
});

const databaseUrl = process.env.TEST_DATABASE_URL;
describe.skipIf(!databaseUrl)('PostgreSQL Auth integration', () => {
  const codes = new Map<string, string>();
  const provider = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += String(chunk);
    const input = JSON.parse(body) as { to: string; code: string };
    codes.set(input.to, input.code);
    response.writeHead(200).end('{}');
  });
  const config = { databaseUrl: databaseUrl!, nodeEnv: 'test' as const, host: '127.0.0.1', port: 3001, allowedOrigin: 'http://localhost:3001', tokenSecret: 'test-only-secret-longer-than-thirty-two-characters', otpTtlSeconds: 300, sessionTtlSeconds: 3600 };
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  const phone = () => `+628${randomInt(100000000, 999999999)}`;
  const device = { name: 'Test device', platform: 'test' };
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  let clientNumber = 0;
  beforeEach(() => { clientNumber++; });
  const post = (url: string, payload: unknown, token?: string) => app.inject({ method: 'POST', remoteAddress: `127.0.1.${clientNumber}`, url: `/api/v1/auth/${url}`, payload: JSON.stringify(payload), headers: { 'content-type': 'application/json', ...(token ? auth(token) : {}) } });
  async function challenge(number: string) {
    const response = await post('otp/request', { whatsapp_number: number, purpose: 'LOGIN' });
    expect(response.statusCode).toBe(202);
    expect(response.body).not.toContain(codes.get(number));
    return { challenge_id: response.json().data.challenge_id as string, otp: codes.get(number)!, device };
  }
  async function login(number = phone()) {
    const input = await challenge(number);
    const response = await post('otp/verify', input);
    expect(response.statusCode).toBe(200);
    return { ...response.json().data, input, number } as { session: { access_token: string; session_id: string }; customer_id: string; input: typeof input; number: string };
  }
  beforeAll(async () => {
    if (!databaseUrl?.includes('auth_test')) throw new Error('Integration tests require a dedicated auth_test database');
    await migrate(resources.db, { migrationsFolder: './migrations' });
    await migrate(resources.db, { migrationsFolder: './migrations' });
    await resources.db.insert(roles).values({ code: 'CUSTOMER', name: 'Customer' }).onConflictDoNothing();
    provider.listen(0, '127.0.0.1');
    await once(provider, 'listening');
    app = await buildApp({ ...config, otpProviderUrl: `http://127.0.0.1:${(provider.address() as AddressInfo).port}`, otpProviderToken: 'test-only' });
    // Independent test cases should not exhaust the shared HTTP client limit.
    // Challenge-level throttling is still backed by PostgreSQL in every case.
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    provider.close();
  });
  it('validates input and blocks unauthenticated requests', async () => {
    expect((await post('otp/request', { whatsapp_number: 'x', purpose: 'LOGIN' })).statusCode).toBe(400);
    expect((await app.inject('/api/v1/auth/me')).statusCode).toBe(401);
    // Only the database wiring is this test's concern; other checks (outbox backlog, etc.) are covered in health.test.ts
    // and can carry leftover state from other test files sharing this database.
    expect((await app.inject('/api/v1/health/ready')).json().checks.db.status).toBe('ok');
  });
  it('logs in, exposes SELF context only, and rejects OTP replay', async () => {
    const user = await login();
    const token = user.session.access_token;
    const me = await app.inject({ url: '/api/v1/auth/me', headers: auth(token) });
    expect(me.statusCode).toBe(200);
    expect(me.json().data.roles[0].scope).toBe('SELF');
    expect(me.body).not.toMatch(/token_hash|code_hash/);
    expect((await post('otp/verify', user.input)).statusCode).toBe(422);
    const [saved] = await resources.db.select().from(sessions).where(eq(sessions.id, user.session.session_id));
    expect(saved!.tokenHash).not.toBe(token);
    expect(saved!.tokenHash).toBe(hashToken(token, config.tokenSecret));
    expect((await post('logout', {}, token)).statusCode).toBe(200);
    expect((await app.inject({ url: '/api/v1/auth/me', headers: auth(token) })).statusCode).toBe(401);
  });
  it('counts wrong OTP attempts, expires and never accepts exhausted challenges', async () => {
    const input = await challenge(phone());
    for (let i = 0; i < 5; i++) expect((await post('otp/verify', { ...input, otp: '000000' })).statusCode).toBe(422);
    expect((await post('otp/verify', input)).statusCode).toBe(422);
    const [saved] = await resources.db.select().from(otpChallenges).where(eq(otpChallenges.id, input.challenge_id));
    expect(saved!.attempts).toBe(5);
    expect(saved!.consumedAt).not.toBeNull();
    const expired = await challenge(phone());
    await resources.db.update(otpChallenges).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(otpChallenges.id, expired.challenge_id));
    expect((await post('otp/verify', expired)).statusCode).toBe(422);
  });
  it('isolates session ownership and revokes devices', async () => {
    const first = await login(); const second = await login();
    const response = await post(`sessions/${first.session.session_id}/revoke`, {}, second.session.access_token);
    expect([403, 404]).toContain(response.statusCode);
    const devices = await app.inject({ url: '/api/v1/auth/devices', headers: auth(first.session.access_token) });
    const deviceId = devices.json().data[0].id as string;
    expect((await post(`devices/${deviceId}/revoke`, {}, first.session.access_token)).statusCode).toBe(200);
    expect((await app.inject({ url: '/api/v1/auth/me', headers: auth(first.session.access_token) })).statusCode).toBe(401);
  });
  it('converts Guest in place with verified OTP and revokes Guest sessions', async () => {
    const number = phone();
    const guest = await post('guest', { whatsapp_number: number, name: 'Test Guest' });
    expect(guest.statusCode).toBe(201);
    const old = guest.json().data;
    const input = await challenge(number);
    const converted = await post('guest/convert', input, old.session.access_token);
    expect(converted.statusCode).toBe(200);
    expect(converted.json().data.customer_id).toBe(old.customer_id);
    expect((await app.inject({ url: '/api/v1/auth/me', headers: auth(old.session.access_token) })).statusCode).toBe(401);
    const rows = await resources.db.select().from(customers).where(eq(customers.whatsappNumber, number));
    expect(rows).toHaveLength(1); expect(rows[0]!.userId).not.toBeNull();
    expect((await post('guest', { whatsapp_number: number, name: 'Impostor' })).statusCode).toBe(409);
    const logs = await resources.db.select().from(auditLogs).where(eq(auditLogs.entityId, old.customer_id));
    expect(logs.some(log => log.action === 'guest.converted')).toBe(true);
    expect(JSON.stringify(logs)).not.toContain(input.otp);
  });
  it('escalates the OTP request cooldown after repeated requests for the same number', async () => {
    const number = phone();
    const now = new Date();
    // Simulate 3 prior requests within the last hour without waiting for real cooldowns.
    for (let i = 0; i < 3; i++) {
      await resources.db.insert(otpChallenges).values({ id: randomUUID(), whatsappNumber: number, purpose: 'LOGIN', codeHash: 'x', deliveryStatus: 'SENT', issuedAt: now, expiresAt: new Date(now.getTime() + 300_000), consumedAt: now });
    }
    const blocked = await post('otp/request', { whatsapp_number: number, purpose: 'LOGIN' });
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json().error.message).toContain('menit');
  });
  it('returns a safe provider error without configured OTP provider', async () => {
    const blocked = await buildApp(config);
    try {
      const response = await blocked.inject({ method: 'POST', url: '/api/v1/auth/otp/request', payload: { whatsapp_number: phone(), purpose: 'LOGIN' } });
      expect(response.statusCode).toBe(502);
      expect(response.json().error.code).toBe('PROVIDER_ERROR');
    } finally { await blocked.close(); }
  });
});
