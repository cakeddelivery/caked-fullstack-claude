import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { and, eq, isNull } from 'drizzle-orm';
import type { InjectOptions } from 'fastify';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { customers, otpChallenges, users } from '../src/db/schema.js';
import { idem, prepareDatabase, requireTestDatabase, testConfig, uniquePhone } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Customer sign-in with a WhatsApp code only (PostgreSQL integration)', () => {
  const resources = createDatabase(databaseUrl!);
  // Stand-in for the WhatsApp gateway: remembers the last code sent to each number.
  const codes = new Map<string, string>();
  const gateway = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += String(chunk);
    const input = JSON.parse(body) as { to: string; code: string };
    codes.set(input.to, input.code);
    response.writeHead(200).end('{}');
  });
  let app: Awaited<ReturnType<typeof buildApp>>;
  let clientNumber = 0;
  beforeAll(async () => {
    await prepareDatabase(resources.db);
    gateway.listen(0, '127.0.0.1');
    await once(gateway, 'listening');
    app = await buildApp({ ...testConfig(databaseUrl!, '/tmp/customer-wa-test', 3099), otpProviderUrl: `http://127.0.0.1:${(gateway.address() as AddressInfo).port}`, otpProviderToken: 'test-only' });
  });
  afterAll(async () => { await app.close(); await resources.client.end(); gateway.close(); });

  const post = (url: string, payload: unknown, extra: InjectOptions = {}) =>
    app.inject({ method: 'POST', url: '/api/v1' + url, headers: { 'content-type': 'application/json', ...idem() }, payload: JSON.stringify(payload), remoteAddress: `127.0.6.${++clientNumber % 250}`, ...extra });
  const device = { name: 'Pelanggan web', platform: 'web' };
  const profile = (phone: string) => ({ whatsapp_number: phone, name: 'Bu Sari Dewi', address: 'Jl. Panglima Sudirman 21 RT 02 RW 03', region_name: 'Lamongan Kota' });

  it('does not send a code to an unknown number and asks it to register instead', async () => {
    const phone = uniquePhone();
    const response = await post('/auth/customer/otp/request', { whatsapp_number: phone });
    expect(response.statusCode).toBe(200);
    expect(response.json().data).toEqual({ registered: false });
    expect(codes.has(phone)).toBe(false);
  });

  it('creates the customer with the typed profile and lets that number sign in with a code afterwards', async () => {
    const phone = uniquePhone();
    const sent = await post('/auth/customer/register/otp', profile(phone));
    expect(sent.statusCode).toBe(202);
    const wrong = await post('/auth/customer/register/complete', { ...profile(phone), challenge_id: sent.json().data.challenge_id, otp: codes.get(phone) === '000000' ? '111111' : '000000', device });
    expect(wrong.statusCode).toBe(422);
    const done = await post('/auth/customer/register/complete', { ...profile(phone), challenge_id: sent.json().data.challenge_id, otp: codes.get(phone)!, device });
    expect(done.statusCode).toBe(200);
    expect(done.json().data).toMatchObject({ guest: false, customer_id: expect.any(String), session: { access_token: expect.any(String) } });
    const [customer] = await resources.db.select().from(customers).where(and(eq(customers.whatsappNumber, phone), isNull(customers.deletedAt)));
    expect(customer).toMatchObject({ name: 'Bu Sari Dewi', address: 'Jl. Panglima Sudirman 21 RT 02 RW 03', regionName: 'Lamongan Kota' });
    const [user] = await resources.db.select().from(users).where(eq(users.id, customer!.userId!));
    expect(user).toMatchObject({ userType: 'CUSTOMER', displayName: 'Bu Sari Dewi' });

    // Now registered: the same number is sent a login code, and cannot register again.
    expect((await post('/auth/customer/register/otp', profile(phone))).statusCode).toBe(409);
    await resources.db.delete(otpChallenges).where(eq(otpChallenges.whatsappNumber, phone)); // skip the per-number resend cooldown
    const login = await post('/auth/customer/otp/request', { whatsapp_number: phone });
    expect(login.statusCode).toBe(202);
    expect(login.json().data).toMatchObject({ registered: true, challenge_id: expect.any(String) });
    const verified = await post('/auth/otp/verify', { challenge_id: login.json().data.challenge_id, otp: codes.get(phone)!, device });
    expect(verified.statusCode).toBe(200);
    expect(verified.json().data.customer_id).toBe(customer!.id);
  });
});
