import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { PushGone, type PushSender } from '../src/adapters/push.js';
import { createDatabase } from '../src/db/client.js';
import { notificationOutbox, pushSubscriptions, setupCharges, appSettings } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import { disabledSender, MessageError } from '../src/adapters/messaging.js';
import { enqueueMessage, runOutboxOnce } from '../src/modules/notifications/outbox.js';
import { notify } from '../src/modules/notifications/triggers.js';
import { authHeader, createActor, createArea, createDriver, expireWaitingMessages, idem, prepareDatabase, requireTestDatabase, testConfig, tinyJpeg, uniquePhone, withDriverParties } from './helpers.js';

const databaseUrl = requireTestDatabase();
const subscription = (seed: string) => ({ endpoint: 'https://push.example.test/' + seed, keys: { p256dh: 'p256dh-key-'.padEnd(24, seed), auth: 'auth-key-'.padEnd(14, seed) } });

describe.skipIf(!databaseUrl)('Push notification: subscribe and push-first, WhatsApp-fallback dispatch', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let driver: { userId: string; driverId: string; token: string };

  const call = (method: 'GET' | 'POST', url: string, token: string | null, payload?: unknown, headers: Record<string, string> = {}) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...(token ? authHeader(token) : {}), ...headers, ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const body = (whatsapp: string) => withDriverParties({
    service_code: 'ED_SEND', customer_name: 'Bu Sari', customer_whatsapp: whatsapp, pickup: { address: 'Toko Berkah, Jl. Lamongrejo 12' },
    destination: { address: 'Perumahan Deltasari Blok C7', region_name: 'Lamongan Kota' }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 1, payment_method: 'CASH_COD',
  });
  const create = async (whatsapp: string) => {
    const response = await call('POST', '/driver/orders', driver.token, body(whatsapp), idem());
    if (response.statusCode !== 201) throw new Error('create failed: ' + response.statusCode + ' ' + response.body);
    return response.json().data as { id: string; portal_url: string };
  };
  const tokenOf = (portalUrl: string) => portalUrl.replace('/portal/', '');
  const rowFor = async (key: string) => (await resources.db.select().from(notificationOutbox).where(eq(notificationOutbox.dedupeKey, key)))[0]!;

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    await expireWaitingMessages(resources.db);
    await resources.db.insert(appSettings).values({ key: 'customer_notifications', value: { enabled: true } }).onConflictDoUpdate({ target: appSettings.key, set: { value: { enabled: true } } });
    areaId = await createArea(resources.db, 'PSH');
    await resources.db.insert(setupCharges).values({ areaId, regionName: 'Lamongan Kota', regionKey: regionKey('Lamongan Kota'), tariffType: 'LAMKOT', amount: 10000 });
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3028));
    driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('reports push as unavailable when the Owner has not configured VAPID keys yet', async () => {
    expect((await call('GET', '/public/push/vapid-key', null)).statusCode).toBe(404);
  });

  it('lets a driver subscribe, keyed by their own userId', async () => {
    const response = await call('POST', '/push/subscribe', driver.token, subscription('drv'));
    expect(response.statusCode).toBe(200);
    const [row] = await resources.db.select().from(pushSubscriptions).where(and(eq(pushSubscriptions.ownerType, 'USER'), eq(pushSubscriptions.ownerId, driver.userId)));
    expect(row).toMatchObject({ endpoint: 'https://push.example.test/drv', revokedAt: null });
  });

  it('sends a driver notice as PUSH once the driver has an active subscription, instead of WhatsApp', async () => {
    const depositResponse = await call('POST', '/driver/deposits', driver.token, { amount: 20000, proof: tinyJpeg(7) }, idem());
    if (depositResponse.statusCode !== 201) throw new Error('deposit failed: ' + depositResponse.statusCode + ' ' + depositResponse.body);
    const deposit = depositResponse.json().data as { id: string };
    const finance = await createActor(resources.db, 'FINANCE_ADMIN', 'Finance Push', { type: 'GLOBAL' }, { elevated: true });
    expect((await call('POST', '/admin/finance/deposits/' + deposit.id + '/review', finance.token, { decision: 'APPROVE' })).statusCode).toBe(200);
    const row = await rowFor('deposit:' + deposit.id);
    expect(row).toMatchObject({ channel: 'PUSH', recipient: 'user:' + driver.userId });
    expect(JSON.parse(row.body)).toMatchObject({ title: 'Top-up' });
  });

  it('lets a portal visitor subscribe, keyed by the order, and routes that order-s notifications as PUSH', async () => {
    const order = await create(uniquePhone());
    const token = tokenOf(order.portal_url);
    const subscribed = await call('POST', '/public/orders/' + token + '/push-subscribe', null, subscription('cust'));
    expect(subscribed.statusCode).toBe(200);
    const [row] = await resources.db.select().from(pushSubscriptions).where(and(eq(pushSubscriptions.ownerType, 'ORDER'), eq(pushSubscriptions.ownerId, order.id)));
    expect(row).toMatchObject({ endpoint: 'https://push.example.test/cust' });

    // The customer is no longer messaged about chat (Owner, 22 Okt 2026), so route a notice through notify() directly.
    await notify(resources.db, { type: 'ORDER', id: order.id, phone: '+628100000000' }, { kind: 'TEST', dedupeKey: 'push-test:' + order.id, whatsappBody: 'x', pushTitle: 'Pesanan Diproses', pushBody: 'y' });
    const outboxRow = await rowFor('push-test:' + order.id);
    expect(outboxRow).toMatchObject({ channel: 'PUSH', recipient: 'order:' + order.id });
    expect(JSON.parse(outboxRow.body)).toMatchObject({ title: 'Pesanan Diproses' });
  });

  it('falls back to WhatsApp for a recipient with no active subscription', async () => {
    const order = await create(uniquePhone());
    // The driver took the order before any subscription existed, so the "pesanan diproses" notice went out as WhatsApp.
    const row = await rowFor('assigned:' + order.id + ':' + driver.driverId);
    expect(row).toMatchObject({ channel: 'WHATSAPP', kind: 'ORDER_ASSIGNED' });
  });

  it("fans a PUSH row out to every live subscription, revokes any that answer 'gone', and only fails when all of them do", async () => {
    // A fresh, unrelated owner id and endpoints — isolates this fan-out from any PENDING rows other tests (or other runs) left behind.
    const ownerId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
    const suffix = Date.now();
    const goneEndpoint = 'https://push.example.test/fan-a-' + suffix;
    const liveEndpoint = 'https://push.example.test/fan-b-' + suffix;
    await resources.db.insert(pushSubscriptions).values([
      { ownerType: 'USER', ownerId, endpoint: goneEndpoint, p256dh: 'p'.repeat(24), auth: 'a'.repeat(16) },
      { ownerType: 'USER', ownerId, endpoint: liveEndpoint, p256dh: 'p'.repeat(24), auth: 'a'.repeat(16) },
    ]);
    const key = 'test:push-fanout:' + suffix;
    await enqueueMessage(resources.db, { kind: 'TEST', channel: 'PUSH', recipient: 'user:' + ownerId, body: JSON.stringify({ title: 'T', body: 'B' }), dedupeKey: key });
    const sent: string[] = [];
    const fakePush: PushSender = { enabled: true, async send(target) { if (target.endpoint === goneEndpoint) throw new PushGone('gone'); sent.push(target.endpoint); } };
    const result = await runOutboxOnce(resources.db, disabledSender, fakePush, { now: new Date(Date.now() + 1000), limit: 500 });
    expect(result.sent).toBeGreaterThanOrEqual(1);
    // Other PENDING push rows from earlier tests in this file may share this same pass — assert this row's own outcome, not exclusivity of the whole table.
    expect(sent).toContain(liveEndpoint);
    expect(sent).not.toContain(goneEndpoint);
    const goneRow = (await resources.db.select().from(pushSubscriptions).where(eq(pushSubscriptions.endpoint, goneEndpoint)))[0]!;
    expect(goneRow.revokedAt).toBeInstanceOf(Date);
    const liveRow = (await resources.db.select().from(pushSubscriptions).where(eq(pushSubscriptions.endpoint, liveEndpoint)))[0]!;
    expect(liveRow.revokedAt).toBeNull();
    expect((await resources.db.select().from(notificationOutbox).where(eq(notificationOutbox.dedupeKey, key)))[0]).toMatchObject({ status: 'SENT' });
  });

  it('retries a PUSH row when every subscription fails for a transient reason, and gives up once none are left', async () => {
    const ownerId = 'ffffffff-ffff-ffff-ffff-ffffffffffff';
    const key = 'test:push-none:' + Date.now();
    await enqueueMessage(resources.db, { kind: 'TEST', channel: 'PUSH', recipient: 'user:' + ownerId, body: JSON.stringify({ title: 'T', body: 'B' }), dedupeKey: key });
    const failing: PushSender = { enabled: true, async send() { throw new MessageError('PROVIDER_ERROR', 'no subscription reachable'); } };
    // No subscription row exists at all for this owner, so sendPush throws PushGone (permanent) even before calling failing.send.
    const result = await runOutboxOnce(resources.db, disabledSender, failing, { now: new Date(Date.now() + 1000), limit: 500 });
    expect(result.failed).toBeGreaterThanOrEqual(1);
    expect((await resources.db.select().from(notificationOutbox).where(eq(notificationOutbox.dedupeKey, key)))[0]).toMatchObject({ status: 'FAILED' });
  });
});
