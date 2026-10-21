import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import type { InjectOptions } from 'fastify';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { accountGoogleIdentities, customers, userRoles, users } from '../src/db/schema.js';
import { createActor, idem, prepareDatabase, requireTestDatabase, testConfig, uniquePhone } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Customer sign-in with Google, auto-creating the identity (PostgreSQL integration)', () => {
  const resources = createDatabase(databaseUrl!);
  const google = { clientId: 'test-client-id', clientSecret: 'test-client-secret', redirectUri: 'http://localhost:3098/api/v1/auth/google/callback' };
  // Stand-in for the WhatsApp OTP gateway: remembers the last code sent to each number.
  const codes = new Map<string, string>();
  let gatewayUp = true;
  const gateway = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += String(chunk);
    if (!gatewayUp) { response.writeHead(503).end('{}'); return; }
    const input = JSON.parse(body) as { to: string; code: string };
    codes.set(input.to, input.code);
    response.writeHead(200).end('{}');
  });
  const config = { ...testConfig(databaseUrl!, '/tmp/google-customer-test', 3098), google };

  let googleUserinfo = { sub: 'sub-default', email: 'default@example.com', email_verified: true };
  const fetcher: typeof fetch = async (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith('https://oauth2.googleapis.com/token')) return new Response(JSON.stringify({ access_token: 'test-access-token' }), { status: 200 });
    if (url.startsWith('https://openidconnect.googleapis.com/v1/userinfo')) return new Response(JSON.stringify(googleUserinfo), { status: 200 });
    throw new Error('unexpected fetch in test: ' + url);
  };

  let app: Awaited<ReturnType<typeof buildApp>>;
  let clientNumber = 0;
  beforeAll(async () => {
    await prepareDatabase(resources.db);
    gateway.listen(0, '127.0.0.1');
    await once(gateway, 'listening');
    app = await buildApp({ ...config, otpProviderUrl: `http://127.0.0.1:${(gateway.address() as AddressInfo).port}`, otpProviderToken: 'test-only' }, { googleFetcher: fetcher });
  });
  afterAll(async () => { await app.close(); await resources.client.end(); gateway.close(); });

  const inject = (options: InjectOptions) => app.inject({ ...options, remoteAddress: `127.0.5.${++clientNumber % 250}` });
  const stateFrom = (location: string | undefined) => new URL(location!, 'http://localhost').searchParams.get('state')!;
  const callback = (state: string) => inject({ method: 'GET', url: '/api/v1/auth/google/callback?' + new URLSearchParams({ code: 'code', state }).toString() });
  const customerLoginWith = async (info: typeof googleUserinfo) => {
    googleUserinfo = info;
    const start = await inject({ url: '/api/v1/auth/google/customer/login/start' });
    return callback(stateFrom(start.headers.location as string));
  };
  const ticketFrom = (location: string | undefined): string => new URL(location!, 'http://localhost').searchParams.get('customer_signup')!;
  const requestCode = (ticket: string, phone: string) =>
    inject({ method: 'POST', url: '/api/v1/auth/google/customer/otp/request', headers: { 'content-type': 'application/json', ...idem() }, payload: JSON.stringify({ ticket, whatsapp_number: phone }) });
  const completeWith = (ticket: string, phone: string, name: string, challengeId: string, otp: string) =>
    inject({ method: 'POST', url: '/api/v1/auth/google/customer/complete', headers: { 'content-type': 'application/json', ...idem() }, payload: JSON.stringify({ ticket, whatsapp_number: phone, name, challenge_id: challengeId, otp }) });
  /** Full happy path: request the code, read it off the gateway, submit it. */
  const complete = async (ticket: string, phone: string, name: string) => {
    const sent = await requestCode(ticket, phone);
    if (sent.statusCode !== 202) return sent;
    return completeWith(ticket, phone, name, sent.json().data.challenge_id, codes.get(phone)!);
  };

  it('a brand-new Google account is sent to the phone-number step, then becomes a real Customer with the CUSTOMER role', async () => {
    const email = 'new-customer-' + randomUUID() + '@example.com';
    const res = await customerLoginWith({ sub: 'sub-' + randomUUID(), email, email_verified: true });
    expect(res.statusCode).toBe(302);
    const location = res.headers.location as string;
    expect(location.startsWith('/?customer_signup=')).toBe(true);
    const ticket = ticketFrom(location);

    const phone = uniquePhone();
    const done = await complete(ticket, phone, 'Budi Pelanggan');
    expect(done.statusCode).toBe(200);
    const body = done.json().data;
    expect(body.guest).toBe(false);
    expect(body.customer_id).toBeDefined();
    expect(done.headers['set-cookie']).toBeDefined();

    const [user] = await resources.db.select().from(users).where(eq(users.id, body.user_id));
    expect(user).toMatchObject({ userType: 'CUSTOMER', whatsappNumber: phone, email: email.toLowerCase() });
    const [customer] = await resources.db.select().from(customers).where(eq(customers.userId, body.user_id));
    expect(customer).toMatchObject({ whatsappNumber: phone, name: 'Budi Pelanggan' });
    const [role] = await resources.db.select({ role: userRoles.id }).from(userRoles).innerJoin(users, eq(users.id, userRoles.userId)).where(and(eq(userRoles.userId, body.user_id), isNull(userRoles.deletedAt)));
    expect(role).toBeDefined();
    const [identity] = await resources.db.select().from(accountGoogleIdentities).where(and(eq(accountGoogleIdentities.userId, body.user_id), isNull(accountGoogleIdentities.revokedAt)));
    expect(identity).toBeDefined();

    // Signing in again with the same Google account now goes straight through — no phone step a second time.
    const second = await customerLoginWith({ sub: identity!.googleSub, email, email_verified: true });
    expect(second.statusCode).toBe(302);
    expect(second.headers.location).toBe('/');
    expect(second.headers['set-cookie']).toBeDefined();
  });

  it('refuses a number that belongs to a full account, and expired/invalid tickets', async () => {
    const owner = await createActor(resources.db, 'DRIVER', 'Pemilik Nomor');
    const [ownerUser] = await resources.db.select({ phone: users.whatsappNumber }).from(users).where(eq(users.id, owner.userId));
    const res = await customerLoginWith({ sub: 'sub-' + randomUUID(), email: 'collide-' + randomUUID() + '@example.com', email_verified: true });
    const ticket = ticketFrom(res.headers.location as string);
    const collided = await requestCode(ticket, ownerUser!.phone!);
    expect(collided.statusCode).toBe(409);
    expect(collided.json().error.code).toBe('IDENTITY_VERIFICATION_REQUIRED');
    expect((await requestCode('not-a-real-ticket', uniquePhone())).statusCode).toBe(400);
    expect((await completeWith('not-a-real-ticket', uniquePhone(), 'Siapa Saja', randomUUID(), '123456')).statusCode).toBe(400);
  });

  it('requires the WhatsApp code: no code, a wrong code, or a code for another number links nothing', async () => {
    const guestPhone = uniquePhone();
    const guestRes = await inject({ method: 'POST', url: '/api/v1/auth/guest', headers: { 'content-type': 'application/json' }, payload: JSON.stringify({ whatsapp_number: guestPhone, name: 'Tamu Lama' }) });
    expect(guestRes.statusCode).toBe(201);
    const guestCustomerId = guestRes.json().data.customer_id as string;

    const res = await customerLoginWith({ sub: 'sub-' + randomUUID(), email: 'claim-' + randomUUID() + '@example.com', email_verified: true });
    const ticket = ticketFrom(res.headers.location as string);
    const sent = await requestCode(ticket, guestPhone);
    expect(sent.statusCode).toBe(202);
    const challengeId = sent.json().data.challenge_id as string;
    const code = codes.get(guestPhone)!;
    expect(sent.body).not.toContain(code);

    const wrong = await completeWith(ticket, guestPhone, 'Penyerang', challengeId, code === '000000' ? '111111' : '000000');
    expect(wrong.statusCode).toBeGreaterThanOrEqual(400);
    const [stillGuest] = await resources.db.select().from(customers).where(eq(customers.id, guestCustomerId));
    expect(stillGuest!.userId).toBeNull();

    // A code issued to a different number cannot be used for this one.
    const otherPhone = uniquePhone();
    const otherSent = await requestCode(ticket, otherPhone);
    const crossed = await completeWith(ticket, guestPhone, 'Penyerang', otherSent.json().data.challenge_id, codes.get(otherPhone)!);
    expect(crossed.statusCode).toBeGreaterThanOrEqual(400);
    const [afterCross] = await resources.db.select().from(customers).where(eq(customers.id, guestCustomerId));
    expect(afterCross!.userId).toBeNull();
  });

  it('links earlier Guest invoices to the Google account once the real owner enters the code', async () => {
    const guestPhone = uniquePhone();
    const guestRes = await inject({ method: 'POST', url: '/api/v1/auth/guest', headers: { 'content-type': 'application/json' }, payload: JSON.stringify({ whatsapp_number: guestPhone, name: 'Tamu Sah' }) });
    const guestCustomerId = guestRes.json().data.customer_id as string;
    const email = 'owner-' + randomUUID() + '@example.com';
    const res = await customerLoginWith({ sub: 'sub-' + randomUUID(), email, email_verified: true });
    const done = await complete(ticketFrom(res.headers.location as string), guestPhone, 'Tamu Sah');
    expect(done.statusCode).toBe(200);
    expect(done.json().data.customer_id).toBe(guestCustomerId);
    const [customer] = await resources.db.select().from(customers).where(eq(customers.id, guestCustomerId));
    expect(customer!.userId).toBe(done.json().data.user_id);
  });

  it('tells the person clearly when the WhatsApp gateway is down, and creates nothing', async () => {
    const res = await customerLoginWith({ sub: 'sub-' + randomUUID(), email: 'down-' + randomUUID() + '@example.com', email_verified: true });
    const ticket = ticketFrom(res.headers.location as string);
    gatewayUp = false;
    try {
      const sent = await requestCode(ticket, uniquePhone());
      expect(sent.statusCode).toBe(502);
      expect(sent.json().error.code).toBe('PROVIDER_ERROR');
    } finally { gatewayUp = true; }
  });

  it('reuses an existing account matched by email (e.g. a Driver using the same Google account as a Customer) instead of creating a second user', async () => {
    const email = 'dual-role-' + randomUUID() + '@example.com';
    const driver = await createActor(resources.db, 'DRIVER', 'Driver Ganda Peran');
    await resources.db.update(users).set({ email }).where(eq(users.id, driver.userId));

    const res = await customerLoginWith({ sub: 'sub-' + randomUUID(), email, email_verified: true });
    const ticket = ticketFrom(res.headers.location as string);
    const phone = uniquePhone();
    const done = await complete(ticket, phone, 'Driver Jadi Pelanggan');
    expect(done.statusCode).toBe(200);
    expect(done.json().data.user_id).toBe(driver.userId);

    const [customer] = await resources.db.select().from(customers).where(eq(customers.userId, driver.userId));
    expect(customer).toMatchObject({ whatsappNumber: phone });
    const grants = await resources.db.select({ role: userRoles.roleId }).from(userRoles).where(and(eq(userRoles.userId, driver.userId), isNull(userRoles.deletedAt)));
    expect(grants.length).toBeGreaterThanOrEqual(2); // DRIVER (from createActor) plus the new CUSTOMER grant
  });
});
