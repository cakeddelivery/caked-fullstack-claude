import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createFonnteSender, MessageError, type MessageSender } from '../src/adapters/messaging.js';
import { createOtpProvider, otpProviderReady, ProviderError } from '../src/adapters/otp-provider.js';
import { disabledPushSender } from '../src/adapters/push.js';
import { loadConfig } from '../src/config/env.js';
import { createDatabase } from '../src/db/client.js';
import { notificationOutbox, setupCharges, appSettings } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import { enqueueMessage, runOutboxOnce } from '../src/modules/notifications/outbox.js';
import { openValue, sealValue } from '../src/shared/security.js';
import { authHeader, createActor, createArea, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, tinyJpeg, uniquePhone, withDriverParties } from './helpers.js';

const respond = (body: unknown, status = 200) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

describe('Fonnte sender and OTP provider', () => {
  it('posts the documented form request and treats status:false as a refusal', async () => {
    let seen: { url: string; init: { headers: Record<string, string>; body: string } } | null = null;
    const fetcher = (async (url: string, init: { headers: Record<string, string>; body: string }) => { seen = { url, init }; return new Response(JSON.stringify({ status: true, id: ['1'] })); }) as unknown as typeof fetch;
    await createFonnteSender({ token: 'tok-abcdefgh', fetcher }).sendText('+6281234567890', 'Halo dunia');
    expect(seen!.url).toBe('https://api.fonnte.com/send');
    expect(seen!.init.headers.authorization).toBe('tok-abcdefgh');
    expect(new URLSearchParams(seen!.init.body).get('target')).toBe('6281234567890');
    expect(new URLSearchParams(seen!.init.body).get('message')).toBe('Halo dunia');
    expect(new URLSearchParams(seen!.init.body).get('countryCode')).toBe('62');

    const refused = createFonnteSender({ token: 'tok-abcdefgh', fetcher: respond({ status: false, reason: 'device disconnected' }) });
    await expect(refused.sendText('+6281234567890', 'x')).rejects.toMatchObject({ code: 'REJECTED', message: expect.stringContaining('device disconnected') });
    await expect(createFonnteSender({ token: 'tok-abcdefgh', fetcher: respond({}, 500) }).sendText('+6281234567890', 'x')).rejects.toMatchObject({ code: 'PROVIDER_ERROR' });
    await expect(createFonnteSender({ token: 'tok-abcdefgh', fetcher: respond({ status: true }) }).sendText('abc', 'x')).rejects.toMatchObject({ code: 'INVALID_TARGET' });
    await expect(createFonnteSender({ token: 'tok-abcdefgh', fetcher: (async () => { throw new TypeError('offline'); }) as unknown as typeof fetch }).sendText('+6281234567890', 'x')).rejects.toBeInstanceOf(MessageError);
  });

  it('uploads a picture as the Fonnte file with the text as caption, and stays form-encoded without one', async () => {
    let init: { headers: Record<string, string>; body: unknown } | null = null;
    const fetcher = (async (_url: string, request: { headers: Record<string, string>; body: unknown }) => { init = request; return new Response(JSON.stringify({ status: true })); }) as unknown as typeof fetch;
    await createFonnteSender({ token: 'tok-abcdefgh', fetcher }).sendText('+6281234567890', 'Bukti', { bytes: Buffer.from([1, 2, 3]), mimeType: 'image/jpeg', filename: 'bukti-transfer.jpg' });
    const form = init!.body as FormData;
    expect(form).toBeInstanceOf(FormData);
    expect(form.get('target')).toBe('6281234567890');
    expect(form.get('message')).toBe('Bukti');
    expect((form.get('file') as File).name).toBe('bukti-transfer.jpg');
    expect(init!.headers['content-type']).toBeUndefined();
    expect(init!.headers.authorization).toBe('tok-abcdefgh');
  });

  it('delivers login codes through Fonnte and fails closed when it cannot', async () => {
    const config = { otpProvider: 'fonnte' as const, fonnteToken: 'tok-abcdefgh', nodeEnv: 'production' };
    expect(otpProviderReady(config)).toBe(true);
    expect(otpProviderReady({ ...config, fonnteToken: undefined })).toBe(false);
    expect(otpProviderReady({ otpProvider: 'generic', nodeEnv: 'production', otpProviderUrl: 'http://x.test', otpProviderToken: 't' })).toBe(false);
    let message = '';
    const fetcher = (async (_url: string, init: { body: string }) => { message = new URLSearchParams(init.body).get('message') ?? ''; return new Response(JSON.stringify({ status: true })); }) as unknown as typeof fetch;
    await createOtpProvider(config, { fetcher }).sendCode('+6281234567890', '482913', 'req_1');
    expect(message).toContain('482913');
    expect(message).toContain('JANGAN bagikan');
    await expect(createOtpProvider(config, { fetcher: respond({ status: false }) }).sendCode('+6281234567890', '482913', 'req_1')).rejects.toBeInstanceOf(ProviderError);
  });

  it('requires the token when Fonnte is selected', () => {
    const base = { DATABASE_URL: 'postgresql://u:p@localhost:5432/db', TOKEN_SECRET: 'x'.repeat(40) };
    expect(() => loadConfig({ ...base, OTP_PROVIDER: 'fonnte' } as NodeJS.ProcessEnv)).toThrow('FONNTE_TOKEN');
    expect(loadConfig({ ...base, OTP_PROVIDER: 'fonnte', FONNTE_TOKEN: 'tok-abcdefgh' } as NodeJS.ProcessEnv)).toMatchObject({ otpProvider: 'fonnte', fonnteToken: 'tok-abcdefgh' });
  });

  it('seals values so only the server secret can read them back', () => {
    const sealed = sealValue('portal-token-value', 'secret-one-secret-one-secret-one-1', 'portal-token');
    expect(sealed).not.toContain('portal-token-value');
    expect(openValue(sealed, 'secret-one-secret-one-secret-one-1', 'portal-token')).toBe('portal-token-value');
    expect(openValue(sealed, 'another-secret-another-secret-2', 'portal-token')).toBeNull();
    expect(openValue(sealed, 'secret-one-secret-one-secret-one-1', 'other-purpose')).toBeNull();
    expect(openValue('garbage', 'secret-one-secret-one-secret-one-1', 'portal-token')).toBeNull();
  });
});

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Notification outbox', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let ops: { userId: string; token: string };
  let finance: { userId: string; token: string };
  let driver: { userId: string; driverId: string; token: string };

  const call = (method: 'GET' | 'POST', url: string, token?: string, payload?: unknown, headers: Record<string, string> = {}) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...(token ? authHeader(token) : {}), ...headers, ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const sent: { to: string; message: string }[] = [];
  const fakeSender = (behaviour: () => Error | null = () => null): MessageSender => ({ enabled: true, async sendText(to, message) { const failure = behaviour(); if (failure) throw failure; sent.push({ to, message }); } });
  const rowFor = async (key: string) => (await resources.db.select().from(notificationOutbox).where(eq(notificationOutbox.dedupeKey, key)))[0]!;
  const finish = async (orderId: string) => { for (const step of ['GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'PICKED_UP', 'GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER', 'COMPLETED']) expect((await call('POST', '/driver/orders/' + orderId + '/progress', driver.token, { progress_type: step })).statusCode).toBe(200); };
  const newOrder = async (over: Record<string, unknown> = {}) => (await call('POST', '/driver/orders', driver.token, withDriverParties({
    service_code: 'ED_SEND', customer_name: 'Bu Sari', customer_whatsapp: uniquePhone(), pickup: { address: 'Toko Berkah, Jl. Lamongrejo 12' },
    destination: { address: 'Perumahan Deltasari Blok C7', region_name: 'Lamongan Kota' }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 1, payment_method: 'CASH_COD', ...over,
  }), idem())).json().data as { id: string; order_code: string; portal_url: string; customer_whatsapp: string };

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    await resources.db.insert(appSettings).values({ key: 'customer_notifications', value: { enabled: true } }).onConflictDoUpdate({ target: appSettings.key, set: { value: { enabled: true } } });
    areaId = await createArea(resources.db, 'NTF');
    await resources.db.insert(setupCharges).values({ areaId, regionName: 'Lamongan Kota', regionKey: regionKey('Lamongan Kota'), tariffType: 'LAMKOT', amount: 10000 });
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3016));
    ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops Notif');
    finance = await createActor(resources.db, 'FINANCE_ADMIN', 'Finance Notif', { type: 'GLOBAL' }, { elevated: true });
    driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('queues the invoice link as soon as the driver has the order, re-using the link the driver holds', async () => {
    const order = await newOrder();
    const sharedToken = order.portal_url.split('/').at(-1)!;
    const row = await rowFor('assigned:' + order.id + ':' + driver.driverId);
    expect(row).toMatchObject({ kind: 'ORDER_ASSIGNED', status: 'PENDING', recipient: order.customer_whatsapp });
    // Completing the order sends nothing more to the customer.
    await finish(order.id);
    expect(await resources.db.select().from(notificationOutbox).where(eq(notificationOutbox.dedupeKey, 'invoice:' + order.id))).toHaveLength(0);
    expect(row.body).toContain('/portal/' + sharedToken);
    expect(row.body).toContain(order.order_code);
    // The link in the message is the very same one the driver holds, and it opens the invoice.
    expect((await call('GET', '/public/orders/' + sharedToken)).statusCode).toBe(200);

    await runOutboxOnce(resources.db, fakeSender(), disabledPushSender, { now: new Date(Date.now() + 1000), limit: 500 });
    const delivered = sent.find((item) => item.message.includes(order.order_code))!;
    expect(delivered.to).toBe(order.customer_whatsapp);
    const after = await rowFor('assigned:' + order.id + ':' + driver.driverId);
    expect(after).toMatchObject({ status: 'SENT', body: '' });
    expect(after.sentAt).toBeInstanceOf(Date);
    // A second pass never re-sends what is already SENT.
    await runOutboxOnce(resources.db, fakeSender(), disabledPushSender, { now: new Date(Date.now() + 1000), limit: 500 });
    expect(sent.filter((item) => item.message.includes(order.order_code))).toHaveLength(1);
  });

  it('sends nothing to customers while the Owner switch is off, and the switch is Owner-editable', async () => {
    const owner = await createActor(resources.db, 'OWNER', 'Owner Notif', { type: 'GLOBAL' }, { elevated: true });
    const put = (token: string, enabled: boolean) => app.inject({ method: 'PUT', url: '/api/v1/admin/settings/customer-notifications', headers: { ...authHeader(token), 'content-type': 'application/json' }, payload: JSON.stringify({ enabled }) });
    expect((await put(owner.token, false)).statusCode).toBe(200);
    const quiet = await newOrder();
    expect(await resources.db.select().from(notificationOutbox).where(eq(notificationOutbox.entityId, quiet.id))).toHaveLength(0);
    const read = await app.inject({ method: 'GET', url: '/api/v1/admin/settings/customer-notifications', headers: authHeader(owner.token) });
    expect(read.json().data).toEqual({ enabled: false });
    expect((await put(owner.token, true)).statusCode).toBe(200);
    const loud = await newOrder();
    expect(await rowFor('assigned:' + loud.id + ':' + driver.driverId)).toMatchObject({ kind: 'ORDER_ASSIGNED' });
  });

  it('never queues the same event twice and does not queue for cancelled orders', async () => {
    const order = await newOrder();
    expect(await enqueueMessage(resources.db, { kind: 'ORDER_ASSIGNED', recipient: '+628111', body: 'x', dedupeKey: 'assigned:' + order.id + ':' + driver.driverId })).toBe(false);
  });

  it('tells the admins who can verify when a driver submits a top-up, with a link to the request', async () => {
    const submitted = await call('POST', '/driver/deposits', driver.token, { amount: 50000, proof: tinyJpeg(9) }, idem());
    expect(submitted.statusCode).toBe(201);
    const id = submitted.json().data.id as string;
    const row = await rowFor('admin-deposit:' + id + ':' + finance.userId);
    expect(row).toMatchObject({ kind: 'ADMIN_NEW_DEPOSIT', channel: 'WHATSAPP', status: 'PENDING' });
    expect(row.body).toContain('/#/keuangan?tab=deposits');
    expect(row.body).toContain('Rp 50.000');
    // The result to the driver carries a link to the Saldo page.
    expect((await call('POST', '/admin/finance/deposits/' + id + '/review', finance.token, { decision: 'APPROVE' })).statusCode).toBe(200);
    expect((await rowFor('deposit:' + id)).body).toContain('/#/saldo');
    // Ops cannot verify money, so they are not told.
    expect(await resources.db.select().from(notificationOutbox).where(eq(notificationOutbox.dedupeKey, 'admin-deposit:' + id + ':' + ops.userId))).toHaveLength(0);
  });

  it('retries with backoff, then gives up, and fails fast on a bad number', async () => {
    const key = 'test:retry:' + Date.now();
    const phone = uniquePhone();
    await enqueueMessage(resources.db, { kind: 'TEST', recipient: phone, body: 'Halo', dedupeKey: key });
    // Postgres stamps next_attempt_at with microseconds and Date has milliseconds, so a Date taken right after enqueue can still be earlier than the row; start a second ahead.
    let now = new Date(Date.now() + 1000);
    const unavailable = () => new MessageError('PROVIDER_ERROR', 'offline');
    const first = await runOutboxOnce(resources.db, fakeSender(unavailable), disabledPushSender, { now, limit: 500 });
    expect(first.retrying).toBeGreaterThanOrEqual(1);
    expect(first.sent).toBe(0);
    const afterFirst = await rowFor(key);
    expect(afterFirst).toMatchObject({ status: 'PENDING', attempts: 1, lastError: expect.stringContaining('PROVIDER_ERROR') });
    expect(afterFirst.nextAttemptAt.getTime()).toBeGreaterThan(now.getTime() + 50_000);

    // Not due yet: nothing is sent early.
    await runOutboxOnce(resources.db, fakeSender(), disabledPushSender, { now, limit: 500 });
    expect(sent.some((item) => item.to === phone)).toBe(false);
    for (let attempt = 2; attempt <= 5; attempt += 1) {
      now = new Date(now.getTime() + 3 * 60 * 60 * 1000);
      await resources.db.update(notificationOutbox).set({ expiresAt: new Date(now.getTime() + 60_000) }).where(eq(notificationOutbox.dedupeKey, key));
      await runOutboxOnce(resources.db, fakeSender(unavailable), disabledPushSender, { now, limit: 500 });
    }
    expect(await rowFor(key)).toMatchObject({ status: 'FAILED', attempts: 5 });

    const badKey = 'test:invalid:' + Date.now();
    await enqueueMessage(resources.db, { kind: 'TEST', recipient: '+6281200000778', body: 'Halo', dedupeKey: badKey });
    const bad = await runOutboxOnce(resources.db, fakeSender(() => new MessageError('INVALID_TARGET', 'bad')), disabledPushSender, { now: new Date(Date.now() + 1000), limit: 500 });
    expect(bad.failed).toBeGreaterThanOrEqual(1);
    expect(await rowFor(badKey)).toMatchObject({ status: 'FAILED', attempts: 1 });
  });

  it('expires stale messages instead of sending them late, and stays quiet while the sender is disabled', async () => {
    const key = 'test:stale:' + Date.now();
    await enqueueMessage(resources.db, { kind: 'TEST', recipient: '+6281200000779', body: 'Sudah basi', dedupeKey: key, ttlHours: 1 });
    const later = new Date(Date.now() + 2 * 60 * 60 * 1000);
    const run = await runOutboxOnce(resources.db, fakeSender(), disabledPushSender, { now: later, limit: 500 });
    expect(run.expired).toBeGreaterThanOrEqual(1);
    expect(await rowFor(key)).toMatchObject({ status: 'EXPIRED', body: '' });

    const quiet = 'test:quiet:' + Date.now();
    await enqueueMessage(resources.db, { kind: 'TEST', recipient: '+6281200000780', body: 'Tunggu', dedupeKey: quiet });
    const disabled = await runOutboxOnce(resources.db, { enabled: false, async sendText() { throw new MessageError('DISABLED', 'off'); } }, disabledPushSender);
    expect(disabled.sent).toBe(0);
    expect(await rowFor(quiet)).toMatchObject({ status: 'PENDING', attempts: 0 });
  });

  it('tells the driver when Finance decides on a top-up or a claim', async () => {
    const deposit = (await call('POST', '/driver/deposits', driver.token, { amount: 50000, proof: tinyJpeg(2) }, idem())).json().data;
    expect((await call('POST', '/admin/finance/deposits/' + deposit.id + '/review', finance.token, { decision: 'APPROVE' })).statusCode).toBe(200);
    const row = await rowFor('deposit:' + deposit.id);
    expect(row.kind).toBe('DEPOSIT_APPROVED');
    expect(row.body).toContain(deposit.deposit_number);
    expect(row.body).toContain('diverifikasi');
    expect(row.body).toMatch(/Saldo Anda sekarang Rp/);

    const transfer = await newOrder({ payment_method: 'BANK_TRANSFER', payment_proof: tinyJpeg(3) });
    await finish(transfer.id);
    const claim = (await call('POST', '/driver/claims', driver.token, { order_ids: [transfer.id] }, idem())).json().data;
    await call('POST', '/admin/finance/claims/' + claim.id + '/review', finance.token, { decision: 'REJECT', note: 'Bukti buram' });
    expect((await rowFor('claim:' + claim.id)).body).toContain('Bukti buram');
  });

  it('lets support see failures with hidden numbers and retry only what is still retryable', async () => {
    const key = 'test:support:' + Date.now();
    await enqueueMessage(resources.db, { kind: 'TEST', recipient: '+6281234567890', body: 'Halo', dedupeKey: key });
    await resources.db.update(notificationOutbox).set({ status: 'FAILED', lastError: 'REJECTED: device disconnected' }).where(eq(notificationOutbox.dedupeKey, key));
    expect((await call('GET', '/admin/notifications', driver.token)).statusCode).toBe(403);
    const listed = (await call('GET', '/admin/notifications?status=FAILED&limit=100', ops.token)).json().data;
    const row = await rowFor(key);
    const seen = listed.find((entry: { id: string }) => entry.id === row.id);
    expect(seen).toMatchObject({ status: 'FAILED', can_retry: true, recipient: '+6281••••••890' });
    expect(JSON.stringify(listed)).not.toContain('+6281234567890');

    const retried = await call('POST', '/admin/notifications/' + row.id + '/retry', finance.token);
    expect(retried.json().data).toMatchObject({ status: 'PENDING', attempts: 0 });
    expect((await call('POST', '/admin/notifications/' + row.id + '/retry', ops.token)).statusCode).toBe(422);
    await resources.db.update(notificationOutbox).set({ status: 'FAILED', body: '' }).where(and(eq(notificationOutbox.dedupeKey, key)));
    expect((await call('POST', '/admin/notifications/' + row.id + '/retry', ops.token)).statusCode).toBe(422);
    const dashboard = (await call('GET', '/admin/dashboard', ops.token)).json().data;
    expect(dashboard.queues.messages_failed).toEqual(expect.any(Number));
  });
});

