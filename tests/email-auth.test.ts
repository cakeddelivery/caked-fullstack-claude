import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { InjectOptions } from 'fastify';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { emailOtpChallenges, users } from '../src/db/schema.js';
import { createActor, prepareDatabase, requireTestDatabase, testConfig } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Email OTP login (mandatory for Admin/Driver, PostgreSQL integration)', () => {
  const resources = createDatabase(databaseUrl!);
  const config = { ...testConfig(databaseUrl!, '/tmp/email-auth-test', 3098), email: { provider: 'resend' as const, resendApiKey: 'test-key', from: 'test@example.com' } };

  // Stands in for Resend — no real network call is ever made.
  const delivered = new Map<string, string>();
  const emailFetcher: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (!url.startsWith('https://api.resend.com/emails')) throw new Error('unexpected fetch in test: ' + url);
    const body = JSON.parse(String(init?.body)) as { to: string[]; text: string };
    const match = /Kode OTP Cak Ed Anda: (\d{6})/.exec(body.text);
    if (match) delivered.set(body.to[0]!, match[1]!);
    return new Response('{}', { status: 200 });
  };

  let app: Awaited<ReturnType<typeof buildApp>>;
  let clientNumber = 0;
  beforeAll(async () => {
    await prepareDatabase(resources.db);
    app = await buildApp(config, { emailFetcher });
  });
  afterAll(async () => { await app.close(); await resources.client.end(); });

  // Each call gets its own source IP so the per-route rate limiter never trips between unrelated tests.
  const inject = (options: InjectOptions) => app.inject({ ...options, remoteAddress: `127.0.3.${++clientNumber % 250}` });
  const device = { name: 'Test device', platform: 'test' };

  async function actorWithEmail(role: string, email: string) {
    const actor = await createActor(resources.db, role, role + ' uji');
    await resources.db.update(users).set({ email }).where(eq(users.id, actor.userId));
    return actor;
  }

  it('logs in an existing Owner account by email, without ever touching WhatsApp', async () => {
    const email = 'owner-' + randomUUID() + '@example.com';
    const actor = await actorWithEmail('OWNER', email);
    const request = await inject({ method: 'POST', url: '/api/v1/auth/email-otp/request', payload: { email } });
    expect(request.statusCode).toBe(202);
    const code = delivered.get(email);
    expect(code).toMatch(/^\d{6}$/);
    const verify = await inject({ method: 'POST', url: '/api/v1/auth/email-otp/verify', payload: { challenge_id: request.json().data.challenge_id, otp: code, device } });
    expect(verify.statusCode).toBe(200);
    expect(verify.json().data.user_id).toBe(actor.userId);
    expect(verify.json().data.session.access_token).toBeTruthy();
    expect(verify.json().data.roles.some((r: { role: string }) => r.role === 'OWNER')).toBe(true);
  });

  it('logs in an existing Driver account by email the same way', async () => {
    const email = 'driver-' + randomUUID() + '@example.com';
    await actorWithEmail('DRIVER', email);
    const request = await inject({ method: 'POST', url: '/api/v1/auth/email-otp/request', payload: { email } });
    const code = delivered.get(email);
    const verify = await inject({ method: 'POST', url: '/api/v1/auth/email-otp/verify', payload: { challenge_id: request.json().data.challenge_id, otp: code, device } });
    expect(verify.statusCode).toBe(200);
    expect(verify.json().data.roles.some((r: { role: string }) => r.role === 'DRIVER')).toBe(true);
  });

  it('never creates an account for an unregistered email, and gives an identical response shape', async () => {
    const unknown = 'unknown-' + randomUUID() + '@example.com';
    const [before] = await resources.db.select({ id: users.id }).from(users).where(eq(users.email, unknown));
    expect(before).toBeUndefined();
    const request = await inject({ method: 'POST', url: '/api/v1/auth/email-otp/request', payload: { email: unknown } });
    expect(request.statusCode).toBe(202);
    expect(typeof request.json().data.challenge_id).toBe('string');
    expect(delivered.has(unknown)).toBe(false);
    const [after] = await resources.db.select({ id: users.id }).from(users).where(eq(users.email, unknown));
    expect(after).toBeUndefined();
    const verify = await inject({ method: 'POST', url: '/api/v1/auth/email-otp/verify', payload: { challenge_id: request.json().data.challenge_id, otp: '000000', device } });
    expect(verify.statusCode).toBe(422);
    expect(verify.json().error.code).toBe('OTP_INVALID');
  });

  it('rejects a customer-only account (no Admin/Driver role) the same generic way as an unknown email', async () => {
    const email = 'customer-' + randomUUID() + '@example.com';
    // A CUSTOMER role is not eligible for Email OTP login at all, whether or not it has an email on file.
    const actor = await createActor(resources.db, 'CUSTOMER', 'Customer uji');
    await resources.db.update(users).set({ email }).where(eq(users.id, actor.userId));
    const request = await inject({ method: 'POST', url: '/api/v1/auth/email-otp/request', payload: { email } });
    expect(request.statusCode).toBe(202);
    expect(delivered.has(email)).toBe(false);
  });

  it('leaves the WhatsApp OTP endpoints untouched (customer guest-conversion still works)', async () => {
    const phone = '+62812' + Math.floor(Math.random() * 90000000 + 10000000);
    const request = await inject({ method: 'POST', url: '/api/v1/auth/otp/request', payload: { whatsapp_number: phone, purpose: 'LOGIN' } });
    // No WhatsApp provider is configured in this test's config, so delivery fails — the point is the route still
    // exists and behaves as before (PROVIDER_ERROR), not EMAIL_REQUIRED or 404, proving email login was additive.
    expect(request.statusCode).toBe(502);
    expect(request.json().error.code).toBe('PROVIDER_ERROR');
  });

  it('escalates the cooldown after repeated requests for the same email', async () => {
    const email = 'repeat-' + randomUUID() + '@example.com';
    const actor = await actorWithEmail('OWNER', email);
    void actor;
    const now = new Date();
    for (let i = 0; i < 3; i++) {
      await resources.db.insert(emailOtpChallenges).values({ id: randomUUID(), email, purpose: 'LOGIN', codeHash: 'x', deliveryStatus: 'SENT', issuedAt: now, expiresAt: new Date(now.getTime() + 300_000), consumedAt: now });
    }
    const blocked = await inject({ method: 'POST', url: '/api/v1/auth/email-otp/request', payload: { email } });
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json().error.message).toContain('menit');
  });

  it('reports email_login: true in capabilities once EMAIL_* is configured', async () => {
    const caps = await inject({ url: '/api/v1/auth/capabilities' });
    expect(caps.json().data.email_login).toBe(true);
  });
});
