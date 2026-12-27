import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { InjectOptions } from 'fastify';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { drivers, userPasswords, users } from '../src/db/schema.js';
import { authHeader, createActor, createCustomer, createDriver, issueSession, prepareDatabase, requireTestDatabase, testConfig } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Password sign-in, the fallback when Google is unavailable (PostgreSQL integration)', () => {
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let clientNumber = 0;
  const device = { name: 'Test device', platform: 'test' };
  beforeAll(async () => {
    await prepareDatabase(resources.db);
    app = await buildApp(testConfig(databaseUrl!, '/tmp/password-login-test', 3095));
  });
  afterAll(async () => { await app.close(); await resources.client.end(); });

  const inject = (options: InjectOptions) => app.inject({ ...options, remoteAddress: `127.0.5.${++clientNumber % 250}` });
  async function accountWithEmail(role: string, options: { elevated?: boolean } = {}) {
    const email = role.toLowerCase() + '-' + randomUUID() + '@example.com';
    const actor = await createActor(resources.db, role, role + ' uji', { type: 'GLOBAL' }, options);
    await resources.db.update(users).set({ email }).where(eq(users.id, actor.userId));
    return { ...actor, email };
  }
  const setPassword = (token: string, password: string, current?: string) => inject({ method: 'PUT', url: '/api/v1/auth/password', headers: authHeader(token), payload: { new_password: password, ...(current ? { current_password: current } : {}) } });
  const login = (email: string, password: string) => inject({ method: 'POST', url: '/api/v1/auth/password/login', payload: { email, password, device } });

  it('needs an elevated session to set a password, then signs the account in with its email and that password', async () => {
    const actor = await accountWithEmail('OPS_ADMIN');
    expect((await setPassword(actor.token, 'kata-sandi-panjang1')).json().error.code).toBe('ELEVATION_REQUIRED');

    const elevated = await issueSession(resources.db, actor.userId, { elevated: true });
    expect((await inject({ url: '/api/v1/auth/password', headers: authHeader(elevated) })).json().data).toMatchObject({ has_password: false, username: actor.email });
    expect((await setPassword(elevated, 'pendek')).statusCode).toBe(400);
    // Owner, 2 Nov 2026: at least 8 characters with letters and digits.
    expect((await setPassword(elevated, 'abc1234')).statusCode).toBe(400);
    expect((await setPassword(elevated, 'hurufsaja')).statusCode).toBe(400);
    expect((await setPassword(elevated, '1234567890')).statusCode).toBe(400);
    expect((await setPassword(elevated, actor.email)).json().error.code).toBe('PASSWORD_TOO_WEAK');
    expect((await setPassword(elevated, 'kata-sandi-panjang1')).statusCode).toBe(200);
    const [stored] = await resources.db.select().from(userPasswords).where(eq(userPasswords.userId, actor.userId));
    expect(stored?.passwordHash).not.toContain('kata-sandi-panjang1');

    const ok = await login(actor.email.toUpperCase(), 'kata-sandi-panjang1');
    expect(ok.statusCode).toBe(200);
    expect(ok.json().data.user_id).toBe(actor.userId);
    expect(ok.json().data.session.access_token).toBeTruthy();
    expect(ok.headers['set-cookie']).toBeDefined();
    const me = await inject({ url: '/api/v1/auth/me', headers: authHeader(ok.json().data.session.access_token) });
    expect(me.json().data.verification_level).toBe('VERIFIED');
  });

  it('lets a driver sign in with email, Nama Stay (case-insensitive) or the registered WhatsApp number', async () => {
    const { areaId } = await prepareDatabase(resources.db);
    const driver = await createDriver(resources.db, areaId);
    const email = 'driver-' + randomUUID() + '@example.com';
    const nama = 'Stay' + randomUUID().slice(0, 8).replace(/-/g, '');
    await resources.db.update(users).set({ email }).where(eq(users.id, driver.userId));
    await resources.db.update(drivers).set({ username: nama }).where(eq(drivers.id, driver.driverId));
    const [row] = await resources.db.select().from(users).where(eq(users.id, driver.userId));
    const elevated = await issueSession(resources.db, driver.userId, { elevated: true });
    expect((await setPassword(elevated, 'kata-sandi-panjang1')).statusCode).toBe(200);

    const identifiers = [email, nama.toUpperCase(), row!.whatsappNumber, '0' + row!.whatsappNumber.slice(3)];
    for (const identifier of identifiers) {
      const res = await login(identifier, 'kata-sandi-panjang1');
      expect(res.statusCode, identifier).toBe(200);
      expect(res.json().data.user_id).toBe(driver.userId);
    }
    expect((await login(nama, 'salah-salah-salah')).statusCode).toBe(401);
    expect((await login('tidak-ada-' + randomUUID().slice(0, 8), 'kata-sandi-panjang1')).statusCode).toBe(401);
    const status = await inject({ url: '/api/v1/auth/password', headers: authHeader(elevated) });
    expect(status.json().data).toMatchObject({ nama_stay: nama, whatsapp_number: row!.whatsappNumber });
  });

  it('answers wrong passwords and unknown emails identically, and locks the account after five failures', async () => {
    const actor = await accountWithEmail('FINANCE_ADMIN', { elevated: true });
    await setPassword(actor.token, 'kata-sandi-panjang1');
    const unknown = await login('tidak-ada-' + randomUUID() + '@example.com', 'apa-saja-123456');
    const wrong = await login(actor.email, 'salah-salah-salah');
    expect(unknown.statusCode).toBe(401);
    expect(wrong.statusCode).toBe(401);
    expect(wrong.json().error.code).toBe(unknown.json().error.code);
    expect(wrong.json().error.message).toBe(unknown.json().error.message);

    for (let attempt = 0; attempt < 4; attempt += 1) expect((await login(actor.email, 'salah-lagi-lagi')).statusCode).toBe(401);
    expect((await login(actor.email, 'kata-sandi-panjang1')).statusCode).toBe(429);
    await resources.db.update(userPasswords).set({ lockedUntil: new Date(Date.now() - 1000) }).where(eq(userPasswords.userId, actor.userId));
    expect((await login(actor.email, 'kata-sandi-panjang1')).statusCode).toBe(200);
  });

  // Audit 27 Des 2026, N35: guesses sent at the same moment used to be counted as one.
  it('counts every password guess sent at the same moment', async () => {
    const actor = await accountWithEmail('FINANCE_ADMIN', { elevated: true });
    await setPassword(actor.token, 'kata-sandi-panjang1');
    const answers = await Promise.all(Array.from({ length: 12 }, (_, index) => login(actor.email, 'tebakan-salah-' + index)));
    expect(answers.filter((answer) => answer.statusCode === 401)).toHaveLength(5);
    expect(answers.filter((answer) => answer.statusCode === 429)).toHaveLength(7);
  });

  it('requires the current password to change it, and lets a forgotten one be removed with an elevated session', async () => {
    const actor = await accountWithEmail('OWNER', { elevated: true });
    await setPassword(actor.token, 'kata-sandi-panjang1');
    expect((await setPassword(actor.token, 'kata-sandi-baru-1')).json().error.code).toBe('CURRENT_PASSWORD_REQUIRED');
    // 422, not 401: someone already signed in made a typing mistake, their session has not ended (the portals sign out on a 401).
    const wrong = await setPassword(actor.token, 'kata-sandi-baru-1', 'bukan-yang-benar');
    expect(wrong.statusCode).toBe(422);
    expect(wrong.json().error).toMatchObject({ code: 'INVALID_CREDENTIALS', message: 'Kata sandi salah.' });
    expect((await setPassword(actor.token, 'kata-sandi-baru-1', 'kata-sandi-panjang1')).statusCode).toBe(200);
    expect((await login(actor.email, 'kata-sandi-panjang1')).statusCode).toBe(401);
    expect((await login(actor.email, 'kata-sandi-baru-1')).statusCode).toBe(200);

    const notElevated = await issueSession(resources.db, actor.userId);
    expect((await inject({ method: 'DELETE', url: '/api/v1/auth/password', headers: authHeader(notElevated) })).statusCode).toBe(403);
    expect((await inject({ method: 'DELETE', url: '/api/v1/auth/password', headers: authHeader(actor.token) })).json().data).toEqual({ has_password: false });
    expect((await login(actor.email, 'kata-sandi-baru-1')).statusCode).toBe(401);
    expect((await setPassword(actor.token, 'kata-sandi-ketiga3')).statusCode).toBe(200);
  });

  it('elevates the session when the account re-enters its password, and refuses a wrong one', async () => {
    const actor = await accountWithEmail('DRIVER', { elevated: true });
    await setPassword(actor.token, 'kata-sandi-panjang1');
    const plain = await issueSession(resources.db, actor.userId);
    expect((await inject({ method: 'POST', url: '/api/v1/auth/password/step-up', headers: authHeader(plain), payload: { password: 'salah-salah' } })).statusCode).toBe(422);
    expect((await inject({ url: '/api/v1/auth/me', headers: authHeader(plain) })).json().data.verification_level).toBe('VERIFIED');
    const ok = await inject({ method: 'POST', url: '/api/v1/auth/password/step-up', headers: authHeader(plain), payload: { password: 'kata-sandi-panjang1' } });
    expect(ok.statusCode).toBe(200);
    expect((await inject({ url: '/api/v1/auth/me', headers: authHeader(plain) })).json().data.verification_level).toBe('ELEVATED');
  });

  it('is for portal accounts only: a Customer cannot set a password or sign in with one', async () => {
    const customer = await createCustomer(resources.db);
    const email = 'cust-' + randomUUID() + '@example.com';
    await resources.db.update(users).set({ email }).where(eq(users.id, customer.userId));
    const elevated = await issueSession(resources.db, customer.userId, { elevated: true });
    expect((await setPassword(elevated, 'kata-sandi-panjang1')).statusCode).toBe(403);
    await resources.db.insert(userPasswords).values({ userId: customer.userId, passwordHash: 'aa:bb' });
    expect((await login(email, 'kata-sandi-panjang1')).statusCode).toBe(401);
  });

  it('signs a Merchant in with a password, and switches off entirely when the server disables it', async () => {
    const merchant = await accountWithEmail('MERCHANT', { elevated: true });
    await setPassword(merchant.token, 'kata-sandi-panjang1');
    expect((await login(merchant.email, 'kata-sandi-panjang1')).statusCode).toBe(200);
    expect((await inject({ url: '/api/v1/auth/capabilities' })).json().data.password_login).toBe(true);

    const disabled = await buildApp({ ...testConfig(databaseUrl!, '/tmp/password-login-off', 3094), passwordLoginEnabled: false });
    try {
      expect((await disabled.inject({ url: '/api/v1/auth/capabilities' })).json().data.password_login).toBe(false);
      const res = await disabled.inject({ method: 'POST', url: '/api/v1/auth/password/login', payload: { email: merchant.email, password: 'kata-sandi-panjang1', device } });
      expect(res.statusCode).toBe(503);
    } finally { await disabled.close(); }
  });
});
