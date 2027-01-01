import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq, inArray, sql } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { appSettings, auditLogs, customers, drivers, notificationOutbox, pushSubscriptions, roles, sessions, userRoles, users, waLoginChallenges } from '../src/db/schema.js';
import { readWaLoginText, waLoginText } from '../src/modules/auth/wa-login.js';
import { createActor, createCustomer, createDriver, prepareDatabase, requireTestDatabase, testConfig, uniquePhone } from './helpers.js';

const databaseUrl = requireTestDatabase();
const RECEIVER = '+6285711112222';
const KEYS = ['whatsapp_login', 'whatsapp_login_seen'];

describe('reading a sign-in message', () => {
  it('finds the code whatever WhatsApp does to spaces and capitals', () => {
    const text = waLoginText('merchant', 'K7M4-Q2XP', 'merchant.caked.id');
    expect(readWaLoginText(text)).toEqual({ code: 'K7M4-Q2XP', portal: 'merchant' });
    expect(readWaLoginText(text.replace(/\n/g, '   ').toLowerCase())).toEqual({ code: 'K7M4-Q2XP', portal: 'merchant' });
    expect(readWaLoginText(waLoginText('app', 'ABCD-2345', 'app.caked.id'))).toEqual({ code: 'ABCD-2345', portal: 'app' });
  });
  it('does not accept a message whose warning was cut off, and ignores ordinary chat', () => {
    expect(readWaLoginText('MASUK MERCHANT CAK ED K7M4-Q2XP')).toEqual({ code: 'K7M4-Q2XP', portal: null });
    expect(readWaLoginText('Halo Cak Ed, mau pesan nasi boran 2 ya')).toBeNull();
  });
});

describe.skipIf(!databaseUrl)('reversed WhatsApp sign-in (PostgreSQL integration)', () => {
  const resources = createDatabase(databaseUrl!);
  const db = resources.db;
  const device = { name: 'Chrome Android', platform: 'web' };
  const fonnte = { status: 'connect', calls: [] as string[] };
  let app: Awaited<ReturnType<typeof buildApp>>;
  let owner: { token: string; userId: string };
  let areaId = '';
  let hook = '';
  let client = 0;

  const fetcher = (async (url: string | URL | Request) => {
    fonnte.calls.push(String(url));
    return new Response(JSON.stringify({ status: true, device: '6285711112222', name: 'Penerima', device_status: fonnte.status }), { status: 200 });
  }) as typeof fetch;

  const call = (host: string, url: string, payload: unknown, extra: { cookie?: string; token?: string; method?: 'POST' | 'PUT' | 'GET' } = {}) => app.inject({
    method: extra.method ?? 'POST', url: '/api/v1' + url, remoteAddress: `127.0.9.${++client % 250}`,
    headers: { host, ...(extra.method === 'GET' ? {} : { 'content-type': 'application/json' }), ...(extra.cookie ? { cookie: extra.cookie } : {}), ...(extra.token ? { authorization: 'Bearer ' + extra.token } : {}) },
    ...(extra.method === 'GET' ? {} : { payload: JSON.stringify(payload) }),
  });
  const cookieOf = (response: { headers: Record<string, unknown> }) => String(response.headers['set-cookie']).split(';')[0]!;
  const start = async (host: string, phone: string, signup?: object) => {
    const response = await call(host, '/auth/wa-login/start', { whatsapp_number: phone, ...(signup ? { signup } : {}) });
    expect(response.statusCode, response.body).toBe(201);
    const data = response.json().data as { challenge_id: string; text: string; whatsapp_url: string };
    return { ...data, cookie: cookieOf(response), host };
  };
  type Started = Awaited<ReturnType<typeof start>>;
  const incoming = (sender: string, message: string, extra: object = {}) => call('app.test', hook, { device: '6285711112222', sender: sender.replace('+', ''), message, name: 'Siapa', ...extra });
  const check = async (s: Started, cookie = s.cookie) => (await call(s.host, '/auth/wa-login/check', { challenge_id: s.challenge_id }, { cookie })).json().data.status as string;
  const complete = (s: Started, cookie = s.cookie) => call(s.host, '/auth/wa-login/complete', { challenge_id: s.challenge_id, device }, { cookie });
  const phoneOf = async (userId: string) => (await db.select({ phone: users.whatsappNumber }).from(users).where(eq(users.id, userId)))[0]!.phone;
  const caps = async (host: string) => (await call(host, '/auth/capabilities', null, { method: 'GET' })).json().data;
  const admin = (url: string, payload: unknown, method: 'PUT' | 'POST' | 'GET' = 'PUT') => call('admin.test', '/admin/settings/whatsapp-login' + url, payload, { method, token: owner.token });
  const signup = { name: 'Bu Sari Dewi', address: 'Jl. Panglima Sudirman 21', region_name: 'Lamongan Kota' };

  const build = () => buildApp({
    ...testConfig(databaseUrl!, '/tmp/wa-login-test', 3111), allowedOrigin: 'http://app.test', adminOrigin: 'http://admin.test', driverOrigin: 'http://driver.test', merchantOrigin: 'http://merchant.test',
    whatsappOtpEnabled: true, otpProviderUrl: 'http://127.0.0.1:9', otpProviderToken: 'test-only',
  }, { fonnteFetcher: fetcher });

  beforeAll(async () => {
    ({ areaId } = await prepareDatabase(db));
    await db.delete(appSettings).where(inArray(appSettings.key, KEYS));
    await db.delete(waLoginChallenges);
    app = await build();
    owner = await createActor(db, 'OWNER', 'Owner WA', { type: 'GLOBAL' }, { elevated: true });
  });
  afterAll(async () => { await db.delete(appSettings).where(inArray(appSettings.key, KEYS)); await app.close(); await resources.client.end(); });
  beforeEach(() => { fonnte.status = 'connect'; });

  it('is off by default, and cannot be switched on before a real message has come in', async () => {
    expect((await caps('app.test')).whatsapp_login).toEqual({ on: false, shown: false });
    expect((await caps('app.test')).whatsapp_otp).toBe(true);
    expect((await call('app.test', '/auth/wa-login/start', { whatsapp_number: uniquePhone(), signup })).statusCode).toBe(503);
    const connected = await admin('', { token: 'receiver-token' });
    expect(connected.statusCode, connected.body).toBe(200);
    expect(connected.json().data).toMatchObject({ number: RECEIVER, enabled: false, own_device: true, received_at: null });
    hook = connected.json().data.webhook_url.replace('http://app.test/api/v1', '');
    expect(hook).toMatch(/^\/webhooks\/fonnte\/[A-Za-z0-9_-]{43}$/);
    expect((await admin('/enabled', { enabled: true })).json().error.code).toBe('WEBHOOK_UNPROVEN');
    expect((await incoming('+6281234567890', 'tes')).statusCode).toBe(200);
    const on = await admin('/enabled', { enabled: true });
    expect(on.statusCode, on.body).toBe(200);
    expect(on.json().data).toMatchObject({ enabled: true, shown: true, received_from: '0812•••890' });
    expect(JSON.stringify((await admin('', null, 'GET')).json())).not.toContain(hook.split('/').pop());
  });

  it('only lets the Owner near the settings', async () => {
    const ops = await createActor(db, 'OPS_ADMIN', 'Ops WA', { type: 'GLOBAL' }, { elevated: true });
    expect((await call('admin.test', '/admin/settings/whatsapp-login/enabled', { enabled: false }, { method: 'PUT', token: ops.token })).statusCode).toBe(403);
  });

  it('offers it to customers and merchants only, and no portal sends codes any more', async () => {
    for (const host of ['app.test', 'merchant.test']) expect(await caps(host)).toMatchObject({ whatsapp_otp: false, whatsapp_login: { on: true, shown: true } });
    for (const host of ['admin.test', 'driver.test']) {
      expect(await caps(host)).toMatchObject({ whatsapp_otp: false, whatsapp_login: { on: true, shown: false } });
      expect((await call(host, '/auth/wa-login/start', { whatsapp_number: uniquePhone() })).statusCode).toBe(403);
      expect((await call(host, '/auth/otp/request', { whatsapp_number: uniquePhone(), purpose: 'LOGIN' })).statusCode).toBe(503);
    }
    expect((await call('app.test', '/auth/customer/otp/request', { whatsapp_number: uniquePhone() })).statusCode).toBe(503);
  });

  it('registers a new customer once their message arrives, then signs the same number in again', async () => {
    const phone = uniquePhone();
    expect((await call('app.test', '/auth/wa-login/start', { whatsapp_number: phone })).json().data).toEqual({ registered: false });
    const first = await start('app.test', phone, signup);
    expect(first.whatsapp_url).toBe('https://wa.me/6285711112222?text=' + encodeURIComponent(first.text));
    expect(await check(first)).toBe('WAITING');
    expect((await complete(first)).statusCode).toBe(422);
    await incoming(phone, first.text);
    expect(await check(first)).toBe('READY');
    const done = await complete(first);
    expect(done.statusCode, done.body).toBe(200);
    expect(String(done.headers['set-cookie'])).toContain('ce_rt=');
    const [customer] = await db.select().from(customers).where(eq(customers.whatsappNumber, phone));
    expect(customer).toMatchObject({ name: signup.name, address: signup.address, regionName: signup.region_name });
    const [row] = await db.select().from(waLoginChallenges).where(eq(waLoginChallenges.id, first.challenge_id));
    expect(row!.signup).toBeNull();

    const again = await start('app.test', phone);
    await incoming(phone, again.text);
    const second = await complete(again);
    expect(second.json().data.user_id).toBe(done.json().data.user_id);
  });

  it('refuses a message from another number and says so on the page', async () => {
    const phone = uniquePhone();
    const s = await start('app.test', phone, signup);
    await incoming(uniquePhone(), s.text);
    expect(await check(s)).toBe('OTHER_NUMBER');
    expect((await complete(s)).statusCode).toBe(422);
    await incoming(phone, s.text);
    expect(await check(s)).toBe('READY');
  });

  it('gives up on a code after five refused messages', async () => {
    const phone = uniquePhone();
    const s = await start('app.test', phone, signup);
    for (let i = 0; i < 5; i += 1) await incoming(uniquePhone(), s.text);
    await incoming(phone, s.text);
    expect(await check(s)).toBe('EXPIRED');
    expect((await complete(s)).statusCode).toBe(422);
  });

  it('refuses a bare code, a code sent through a group and a code for another portal', async () => {
    const phone = uniquePhone();
    const s = await start('app.test', phone, signup);
    await incoming(phone, s.text, { member: phone.slice(1) });
    expect(await check(s)).toBe('WAITING');
    await incoming(phone, s.text.split('\n')[0]!);
    expect(await check(s)).toBe('TEXT_CHANGED');
    await incoming(phone, s.text.replace('MASUK CAK ED', 'MASUK MERCHANT CAK ED'));
    expect(await check(s)).toBe('TEXT_CHANGED');
  });

  it('refuses a wrong code, an old one and one that was used', async () => {
    const phone = uniquePhone();
    const s = await start('app.test', phone, signup);
    await incoming(phone, s.text.replace(/[A-Z2-9]{4}-[A-Z2-9]{4}/, 'ZZZZ-ZZZZ'));
    expect(await check(s)).toBe('WAITING');
    await db.update(waLoginChallenges).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(waLoginChallenges.id, s.challenge_id));
    await incoming(phone, s.text);
    expect(await check(s)).toBe('EXPIRED');
    expect((await complete(s)).statusCode).toBe(422);

    const fresh = await start('app.test', phone, signup);
    await incoming(phone, fresh.text);
    const answers = await Promise.all([complete(fresh), complete(fresh)]);
    expect(answers.map((answer) => answer.statusCode).sort()).toEqual([200, 422]);
    await incoming(phone, fresh.text);
    expect((await complete(fresh)).statusCode).toBe(422);
  });

  it('only lets in the browser that asked', async () => {
    const phone = uniquePhone();
    const s = await start('app.test', phone, signup);
    const other = await start('app.test', uniquePhone(), signup);
    await incoming(phone, s.text);
    for (const cookie of [other.cookie, 'ce_wl=' + 'A'.repeat(43), '']) {
      expect(await check(s, cookie)).toBe('EXPIRED');
      expect((await complete(s, cookie)).statusCode).toBe(422);
    }
    expect((await complete(s)).statusCode).toBe(200);
  });

  it('refuses a forged webhook and one for another device', async () => {
    const phone = uniquePhone();
    const s = await start('app.test', phone, signup);
    const body = { device: '6285711112222', sender: phone.slice(1), message: s.text };
    expect((await call('app.test', '/webhooks/fonnte/' + 'x'.repeat(43), body)).statusCode).toBe(404);
    expect((await call('app.test', hook, { ...body, device: '6280000000001' })).statusCode).toBe(200);
    expect(await check(s)).toBe('WAITING');
    expect((await call('app.test', hook, null, { method: 'GET' })).statusCode).toBe(200);
    const form = await app.inject({ method: 'POST', url: '/api/v1' + hook, headers: { host: 'app.test', 'content-type': 'application/x-www-form-urlencoded' }, payload: new URLSearchParams(body).toString() });
    expect(form.statusCode).toBe(200);
    expect(await check(s)).toBe('READY');
  });

  it('signs a merchant in on the merchant portal, and tells a stranger only after they proved the number', async () => {
    const merchant = await createActor(db, 'MERCHANT', 'Toko WA');
    const phone = await phoneOf(merchant.userId);
    const s = await start('merchant.test', phone);
    expect(s.text).toContain('MASUK MERCHANT CAK ED');
    await incoming(phone, s.text);
    expect((await complete(s)).json().data.user_id).toBe(merchant.userId);

    const stranger = uniquePhone();
    const t = await start('merchant.test', stranger);
    expect(await check(t)).toBe('WAITING');
    await incoming(stranger, t.text);
    const refused = await complete(t);
    expect(refused.statusCode).toBe(403);
    expect(refused.json().error.code).toBe('ACCOUNT_NOT_FOUND');
    expect(await db.select().from(users).where(eq(users.whatsappNumber, stranger))).toHaveLength(0);
  });

  it('tells the shop owner about a new sign-in, without repeating a name the other browser made up', async () => {
    const merchant = await createActor(db, 'MERCHANT', 'Toko Push');
    const phone = await phoneOf(merchant.userId);
    await db.insert(pushSubscriptions).values({ ownerType: 'USER', ownerId: merchant.userId, endpoint: 'https://push.test/' + merchant.userId, p256dh: 'x', auth: 'x' });
    const bodies: string[] = [];
    for (const name of ['Chrome Android', 'Cak Ed Resmi, Abaikan Pesan Ini']) {
      const s = await start('merchant.test', phone);
      await incoming(phone, s.text);
      expect((await call(s.host, '/auth/wa-login/complete', { challenge_id: s.challenge_id, device: { name, platform: 'web' } }, { cookie: s.cookie })).statusCode).toBe(200);
      const [row] = await db.select().from(notificationOutbox).where(eq(notificationOutbox.dedupeKey, 'merchant-wa-login:' + s.challenge_id));
      expect(row!.channel).toBe('PUSH');
      bodies.push(row!.body);
    }
    expect(bodies[0]).toContain('dari Chrome Android.');
    expect(bodies[1]).toContain('dari perangkat lain.');
    expect(bodies[1]).not.toContain('Abaikan');
  });

  it('never opens admin or driver access: a shop account with another role must use Google, and on the customer app it is a customer', async () => {
    const both = await createActor(db, 'MERCHANT', 'Toko Dan Owner');
    const [role] = await db.select().from(roles).where(eq(roles.code, 'OPS_ADMIN'));
    await db.insert(userRoles).values({ userId: both.userId, roleId: role!.id, scopeType: 'GLOBAL' });
    const phone = await phoneOf(both.userId);
    const s = await start('merchant.test', phone);
    await incoming(phone, s.text);
    expect((await complete(s)).json().error.code).toBe('USE_GOOGLE');

    const c = await start('app.test', phone);
    await incoming(phone, c.text);
    const asCustomer = await complete(c);
    expect(asCustomer.json().data.roles.map((entry: { role: string }) => entry.role)).toEqual(['CUSTOMER']);
    const [session] = await db.select().from(sessions).where(eq(sessions.id, asCustomer.json().data.session.session_id));
    expect(session!.roleScope).toBe('CUSTOMER');
  });

  it('keeps old customers in, without sending them anything', async () => {
    const old = await createCustomer(db);
    const phone = await phoneOf(old.userId);
    fonnte.calls.length = 0;
    const s = await start('app.test', phone);
    await incoming(phone, s.text);
    expect((await complete(s)).json().data.user_id).toBe(old.userId);
    expect(fonnte.calls.filter((url) => url.includes('/send'))).toEqual([]);
  });

  it('writes no code, secret or message text to the audit log', async () => {
    const s = await start('app.test', uniquePhone(), signup);
    const code = /[A-Z2-9]{4}-[A-Z2-9]{4}/.exec(s.text)![0];
    const [row] = await db.select({ total: sql<number>`count(*)::int` }).from(auditLogs).where(sql`${auditLogs.entityType} in ('wa_login_challenge', 'app_setting') and (coalesce(after_data::text, '') || coalesce(metadata::text, '') ~ ${code + '|' + hook.split('/').pop()})`);
    expect(row!.total).toBe(0);
  });

  it('lists drivers and admins who would have no other way in', async () => {
    const stuck = await createDriver(db, areaId);
    await db.update(users).set({ email: null, displayName: '!! Driver Tanpa Email' }).where(eq(users.id, stuck.userId));
    await db.update(drivers).set({ status: 'ACTIVE' }).where(eq(drivers.id, stuck.driverId));
    const view = (await admin('', null, 'GET')).json().data.without_other_way;
    expect(view.total).toBeGreaterThanOrEqual(1);
    expect(view.names.length).toBeLessThanOrEqual(20);
  });

  it('hides the button when the number is cut off, and when messages silently stop arriving', async () => {
    await app.close();
    fonnte.status = 'disconnect';
    app = await build();
    expect((await caps('app.test')).whatsapp_login).toEqual({ on: true, shown: false });
    expect((await call('app.test', '/auth/wa-login/start', { whatsapp_number: uniquePhone(), signup })).statusCode).toBe(503);

    await app.close();
    fonnte.status = 'connect';
    app = await build();
    expect((await caps('app.test')).whatsapp_login.shown).toBe(true);
    await db.update(appSettings).set({ value: sql`jsonb_set(${appSettings.value}, '{configured_at}', to_jsonb('2026-01-01T00:00:00.000Z'::text))` }).where(eq(appSettings.key, 'whatsapp_login'));
    await db.update(appSettings).set({ value: { at: new Date(Date.now() - 60 * 60_000).toISOString(), from: 'x' } }).where(eq(appSettings.key, 'whatsapp_login_seen'));
    await db.delete(waLoginChallenges);
    const lost = (n: number) => ({ portal: 'app', whatsappNumber: uniquePhone(), codeHash: 'lost-' + n, browserHash: 'b', ipHash: 'ip-' + n, issuedAt: new Date(Date.now() - 10 * 60_000), openedAt: new Date(Date.now() - 9 * 60_000), expiresAt: new Date(Date.now() - 5 * 60_000) });
    await db.insert(waLoginChallenges).values([1, 2, 3, 4].map(lost));
    await app.close();
    app = await build();
    expect((await caps('app.test')).whatsapp_login.shown).toBe(false);
    await incoming('+6281234567890', 'halo');
    expect((await caps('app.test')).whatsapp_login.shown).toBe(true);
  });

  it('kills the old webhook address when the secret is replaced, and waits for the new one to work', async () => {
    const before = hook;
    const rotated = await admin('/rotate', {}, 'POST');
    expect(rotated.statusCode, rotated.body).toBe(200);
    hook = rotated.json().data.webhook_url.replace('http://app.test/api/v1', '');
    expect(hook).not.toBe(before);
    expect((await call('app.test', before, { sender: '6281234567890', message: 'x' })).statusCode).toBe(404);
    expect((await caps('app.test')).whatsapp_login.shown).toBe(false);
    await incoming('+6281234567890', 'halo');
    expect((await caps('app.test')).whatsapp_login.shown).toBe(true);
    const off = await admin('/enabled', { enabled: false });
    expect(off.json().data).toMatchObject({ enabled: false, shown: false });
    expect((await caps('merchant.test')).whatsapp_otp).toBe(true);
  });
});
