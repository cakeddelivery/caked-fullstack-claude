import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { drivers, users } from '../src/db/schema.js';
import { createActor, createCustomer, createDriver, prepareDatabase, requireTestDatabase, testConfig, uniquePhone } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('WhatsApp code as an extra sign-in option for registered portal accounts (PostgreSQL integration)', () => {
  const resources = createDatabase(databaseUrl!);
  const codes = new Map<string, string>();
  const gateway = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += String(chunk);
    const input = JSON.parse(body) as { to: string; code: string };
    codes.set(input.to, input.code);
    response.writeHead(200).end('{}');
  });
  const device = { name: 'Test device', platform: 'test' };
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let clientNumber = 0;

  beforeAll(async () => {
    ({ areaId } = await prepareDatabase(resources.db));
    gateway.listen(0, '127.0.0.1');
    await once(gateway, 'listening');
    app = await buildApp({
      ...testConfig(databaseUrl!, '/tmp/staff-whatsapp-otp-test', 3101),
      adminOrigin: 'http://admin.test', driverOrigin: 'http://driver.test', merchantOrigin: 'http://merchant.test',
      otpProviderUrl: `http://127.0.0.1:${(gateway.address() as AddressInfo).port}`, otpProviderToken: 'test-only',
    });
  });
  afterAll(async () => { await app.close(); await resources.client.end(); gateway.close(); });

  const post = (host: string, url: string, payload: unknown) =>
    app.inject({ method: 'POST', url: '/api/v1/auth/' + url, headers: { host, 'content-type': 'application/json' }, remoteAddress: `127.0.7.${++clientNumber % 250}`, payload: JSON.stringify(payload) });
  const phoneOf = async (userId: string) => (await resources.db.select({ phone: users.whatsappNumber }).from(users).where(eq(users.id, userId)))[0]!.phone!;
  const request = (host: string, phone: string) => post(host, 'otp/request', { whatsapp_number: phone, purpose: 'LOGIN' });
  const verify = (host: string, challengeId: string, otp: string) => post(host, 'otp/verify', { challenge_id: challengeId, otp, device });

  it('lets a registered admin sign in on the admin host with a WhatsApp code', async () => {
    const admin = await createActor(resources.db, 'OPS_ADMIN', 'Admin OTP');
    const phone = await phoneOf(admin.userId);
    const sent = await request('admin.test', phone);
    expect(sent.statusCode).toBe(202);
    expect(codes.get(phone)).toMatch(/^\d{6}$/);
    const done = await verify('admin.test', sent.json().data.challenge_id, codes.get(phone)!);
    expect(done.statusCode).toBe(200);
    expect(done.json().data.user_id).toBe(admin.userId);
  });

  it('lets an active or training driver in on the driver host, but not a suspended one', async () => {
    const active = await createDriver(resources.db, areaId);
    const activePhone = await phoneOf(active.userId);
    const sent = await request('driver.test', activePhone);
    const done = await verify('driver.test', sent.json().data.challenge_id, codes.get(activePhone)!);
    expect(done.statusCode).toBe(200);
    expect(done.json().data.user_id).toBe(active.userId);

    const training = await createDriver(resources.db, areaId, { status: 'TRAINING' });
    const trainingPhone = await phoneOf(training.userId);
    await request('driver.test', trainingPhone);
    expect(codes.get(trainingPhone)).toBeDefined();

    const suspended = await createDriver(resources.db, areaId);
    await resources.db.update(drivers).set({ status: 'SUSPENDED' }).where(eq(drivers.id, suspended.driverId));
    const suspendedPhone = await phoneOf(suspended.userId);
    const refused = await request('driver.test', suspendedPhone);
    expect(refused.statusCode).toBe(202); // identical answer, nothing sent
    expect(codes.get(suspendedPhone)).toBeUndefined();
  });

  it('lets a registered merchant in on the merchant host only', async () => {
    const merchant = await createActor(resources.db, 'MERCHANT', 'Merchant OTP');
    const phone = await phoneOf(merchant.userId);
    const sent = await request('merchant.test', phone);
    const done = await verify('merchant.test', sent.json().data.challenge_id, codes.get(phone)!);
    expect(done.statusCode).toBe(200);
    expect(done.json().data.user_id).toBe(merchant.userId);
    codes.delete(phone);
    await request('driver.test', phone);
    expect(codes.get(phone)).toBeUndefined();
  });

  it('sends nothing to strangers, customers, or another portal\'s accounts, and creates no account on a portal host', async () => {
    const stranger = uniquePhone();
    const asked = await request('admin.test', stranger);
    expect(asked.statusCode).toBe(202);
    expect(codes.get(stranger)).toBeUndefined();
    expect((await verify('admin.test', asked.json().data.challenge_id, '123456')).statusCode).toBe(422);
    expect((await resources.db.select({ id: users.id }).from(users).where(eq(users.whatsappNumber, stranger))).length).toBe(0);

    const customer = await createCustomer(resources.db);
    await request('driver.test', customer.whatsappNumber);
    expect(codes.get(customer.whatsappNumber)).toBeUndefined();

    const driver = await createDriver(resources.db, areaId);
    const driverPhone = await phoneOf(driver.userId);
    await request('admin.test', driverPhone);
    expect(codes.get(driverPhone)).toBeUndefined();
  });

  it('keeps the customer host as before: any number can get a code and sign in as a customer', async () => {
    const phone = uniquePhone();
    const sent = await request('localhost:3101', phone);
    expect(sent.statusCode).toBe(202);
    const done = await verify('localhost:3101', sent.json().data.challenge_id, codes.get(phone)!);
    expect(done.statusCode).toBe(200);
    expect(done.json().data.customer_id).toBeTruthy();
  });
});
