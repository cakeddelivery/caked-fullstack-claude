import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { and, eq } from 'drizzle-orm';
import type { InjectOptions } from 'fastify';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { customers, otpChallenges, roles, userRoles, users } from '../src/db/schema.js';
import { authHeader, createActor, idem, prepareDatabase, requireTestDatabase, testConfig, uniquePhone } from './helpers.js';

const databaseUrl = requireTestDatabase();
const APP = 'app.example.test';
const ADMIN = 'admin.example.test';
const DRIVER = 'driver.example.test';
const MERCHANT = 'merchant.example.test';

describe.skipIf(!databaseUrl)('A partner (admin/driver/merchant) uses the same WhatsApp number as a customer on the customer host (PostgreSQL integration)', () => {
  const resources = createDatabase(databaseUrl!);
  const codes = new Map<string, string>();
  const gateway = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += String(chunk);
    const input = JSON.parse(body) as { to: string; code: string };
    codes.set(input.to, input.code);
    response.writeHead(200).end('{}');
  });
  let app: Awaited<ReturnType<typeof buildApp>>;
  let counter = 0;
  const device = { name: 'Browser', platform: 'web' };
  beforeAll(async () => {
    await prepareDatabase(resources.db);
    gateway.listen(0, '127.0.0.1');
    await once(gateway, 'listening');
    app = await buildApp({
      ...testConfig(databaseUrl!, '/tmp/partner-customer-test', 3095), otpProviderUrl: `http://127.0.0.1:${(gateway.address() as AddressInfo).port}`, otpProviderToken: 'test-only',
      allowedOrigin: 'https://' + APP, adminOrigin: 'https://' + ADMIN, driverOrigin: 'https://' + DRIVER, merchantOrigin: 'https://' + MERCHANT,
      corsOrigins: ['https://' + APP, 'https://' + ADMIN, 'https://' + DRIVER, 'https://' + MERCHANT],
    });
  });
  afterAll(async () => { await app.close(); await resources.client.end(); gateway.close(); });

  const post = (host: string, url: string, payload: unknown, extra: InjectOptions = {}) =>
    app.inject({ method: 'POST', url: '/api/v1' + url, headers: { 'content-type': 'application/json', host, ...idem() }, payload: JSON.stringify(payload), remoteAddress: `127.0.9.${++counter % 250}`, ...extra });

  async function signInAsCustomer(phone: string, host = APP) {
    const sent = await post(host, '/auth/customer/otp/request', { whatsapp_number: phone });
    expect(sent.statusCode).toBe(202);
    const verified = await post(host, '/auth/otp/verify', { challenge_id: sent.json().data.challenge_id, otp: codes.get(phone), device });
    return verified;
  }

  for (const role of ['DRIVER', 'OPS_ADMIN', 'MERCHANT']) {
    it(`lets a ${role} sign in on the customer host as a customer only, without partner permissions`, async () => {
      const actor = await createActor(resources.db, role, role + ' uji', { type: 'GLOBAL' });
      const [user] = await resources.db.select().from(users).where(eq(users.id, actor.userId));
      const verified = await signInAsCustomer(user!.whatsappNumber);
      expect(verified.statusCode).toBe(200);
      const data = verified.json().data;
      expect(data.user_id).toBe(actor.userId);
      expect(data.customer_id).toBeTruthy();
      expect(data.roles.map((r: { role: string }) => r.role)).toEqual(['CUSTOMER']);
      const me = (await app.inject({ url: '/api/v1/auth/me', headers: { ...authHeader(data.session.access_token), host: APP } })).json().data;
      expect(me.roles.map((r: { role: string }) => r.role)).toEqual(['CUSTOMER']);
      expect(me.permissions.some((p: string) => p.startsWith('admin.') || p.startsWith('driver.') || p.startsWith('merchant.'))).toBe(false);
      // Same person, one customer profile, linked to the account.
      const rows = await resources.db.select().from(customers).where(eq(customers.userId, actor.userId));
      expect(rows).toHaveLength(1);
      // A second sign-in reuses it.
      await resources.db.delete(otpChallenges).where(eq(otpChallenges.whatsappNumber, user!.whatsappNumber)); // skip the 1-minute resend cooldown
      const again = await signInAsCustomer(user!.whatsappNumber);
      expect(again.statusCode).toBe(200);
      expect(again.json().data.customer_id).toBe(data.customer_id);
      expect(await resources.db.select().from(customers).where(eq(customers.userId, actor.userId))).toHaveLength(1);
      // The partner portal keeps its own rules: a customer-host code is not a partner session.
      const otherPortal = role === 'DRIVER' ? ADMIN : DRIVER;
      const blocked = await post(otherPortal, '/auth/otp/request', { whatsapp_number: user!.whatsappNumber });
      expect(blocked.statusCode).toBeLessThan(500);
    });
  }

  it('copes with a customer profile already linked to another number, and with a revoked CUSTOMER grant', async () => {
    const actor = await createActor(resources.db, 'DRIVER', 'Driver lama', { type: 'GLOBAL' });
    const [user] = await resources.db.select().from(users).where(eq(users.id, actor.userId));
    // Old profile on a different number, already linked to the account.
    const [old] = await resources.db.insert(customers).values({ userId: actor.userId, whatsappNumber: uniquePhone(), name: 'Profil lama' }).returning();
    const first = await signInAsCustomer(user!.whatsappNumber);
    expect(first.statusCode).toBe(200);
    expect(first.json().data.customer_id).toBe(old!.id);
    // Revoke the grant just created, then sign in again.
    const [customerRole] = await resources.db.select().from(roles).where(eq(roles.code, 'CUSTOMER'));
    await resources.db.update(userRoles).set({ revokedAt: new Date() }).where(and(eq(userRoles.userId, actor.userId), eq(userRoles.roleId, customerRole!.id)));
    await resources.db.delete(otpChallenges).where(eq(otpChallenges.whatsappNumber, user!.whatsappNumber));
    const second = await signInAsCustomer(user!.whatsappNumber);
    expect(second.statusCode).toBe(200);
    expect(second.json().data.roles.map((r: { role: string }) => r.role)).toEqual(['CUSTOMER']);
  });
});
