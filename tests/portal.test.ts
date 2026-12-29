import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { drivers, notificationOutbox, orderPortalLinks, orders, ratings, rewardRedemptions, rewardRules, rewards, setupCharges, appSettings } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import { authHeader, createArea, createCustomer, createDriver, customerTokenForOrder, idem, prepareDatabase, requireTestDatabase, testConfig, tinyJpeg, uniquePhone, withDriverParties } from './helpers.js';

const databaseUrl = requireTestDatabase();
const CHAIN = ['GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'PICKED_UP', 'GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER', 'COMPLETED'];

describe.skipIf(!databaseUrl)('Customer portal, free-shipping loyalty and ratings', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let driver: { userId: string; driverId: string; token: string };

  const call = (method: 'GET' | 'POST', url: string, token: string | null, payload?: unknown, headers: Record<string, string> = {}) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...(token ? authHeader(token) : {}), ...headers, ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const body = (whatsapp: string, over: Record<string, unknown> = {}) => {
    const payload = {
      service_code: 'ED_SEND', customer_name: 'Bu Sari', customer_whatsapp: whatsapp, pickup: { address: 'Toko Berkah, Jl. Lamongrejo 12' },
      destination: { address: 'Perumahan Deltasari Blok C7', region_name: 'Lamongan Kota' }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 1, payment_method: 'CASH_COD', ...over,
    };
    return over.parties ? payload : withDriverParties(payload);
  };
  const create = async (whatsapp: string, over: Record<string, unknown> = {}) => (await call('POST', '/driver/orders', driver.token, body(whatsapp, over), idem())).json().data as { id: string; total_amount: number; reward_discount: number; portal_url: string; lines: { kind: string }[] };
  const complete = async (orderId: string) => { for (const step of CHAIN) await call('POST', '/driver/orders/' + orderId + '/progress', driver.token, { progress_type: step }); };
  const tokenOf = (portalUrl: string) => portalUrl.replace('/portal/', '');
  const view = (portalUrl: string) => call('GET', '/public/orders/' + tokenOf(portalUrl), null);

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    await resources.db.insert(appSettings).values({ key: 'customer_notifications', value: { enabled: true } }).onConflictDoUpdate({ target: appSettings.key, set: { value: { enabled: true } } });
    areaId = await createArea(resources.db, 'PRT');
    await resources.db.insert(setupCharges).values({ areaId, regionName: 'Lamongan Kota', regionKey: regionKey('Lamongan Kota'), tariffType: 'LAMKOT', amount: 10000 });
    await resources.db.update(rewardRules).set({ minOrders: 3, windowDays: 90, rewardPercent: '10', roundTo: 1000, validityDays: null }).where(eq(rewardRules.code, 'FREE_SHIPPING_LOYALTY'));
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3007));
    driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
  });
  afterAll(async () => {
    await resources.db.update(rewardRules).set({ minOrders: 10 }).where(eq(rewardRules.code, 'FREE_SHIPPING_LOYALTY'));
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('lets a customer open the invoice by link, with no session and no internal data', async () => {
    const customerPhone = uniquePhone();
    const order = await create(customerPhone, { destination: { address: 'Jl. Panglima Sudirman 21', region_name: 'Lamongan Kota' } });
    await call('POST', '/driver/orders/' + order.id + '/progress', driver.token, { progress_type: 'GOING_TO_PICKUP', note: 'catatan internal driver' });
    const response = await view(order.portal_url);
    expect(response.statusCode).toBe(200);
    const data = response.json().data;
    expect(data).toMatchObject({ status: 'GOING_TO_PICKUP', invoice: { status: 'DRAFT', total_amount: 14000 }, driver: { name: 'Driver Uji' } });
    expect(data.invoice.lines.map((line: { kind: string }) => line.kind)).toEqual(['DELIVERY_FEE', 'ADDITIONAL_CHARGE']);
    expect(data.events.map((event: { status: string }) => event.status)).toEqual(['ASSIGNED', 'GOING_TO_PICKUP']);
    // The assigned driver's own WhatsApp number is the one Owner-approved exception (AGENTS.md §6.6/§8.4); the
    // customer's own number, and every other internal field, must still never appear on this public page.
    expect(data.driver.whatsapp_number).toBeTruthy();
    expect(response.body).not.toContain(customerPhone);
    expect(response.body).not.toMatch(/catatan internal|commission|token_hash|customer_id|driver_id|stateVersion/i);
  });

  it('shows the current Ed Send payer without inventing a payer for legacy orders', async () => {
    const order = await create(uniquePhone());
    expect((await view(order.portal_url)).json().data.delivery_fee_payer).toBe('SENDER');
    const changed = await call('POST', '/driver/orders/' + order.id + '/fee-payer', driver.token, { delivery_fee_payer: 'RECIPIENT' });
    expect(changed.statusCode).toBe(200);
    expect((await view(order.portal_url)).json().data.delivery_fee_payer).toBe('RECIPIENT');
    await resources.db.update(orders).set({ partiesSnapshot: null }).where(eq(orders.id, order.id));
    expect((await view(order.portal_url)).json().data.delivery_fee_payer).toBeNull();
  });

  it('uses the selected Lainnya customer for invoice and history, not the operational contacts', async () => {
    const sender = { name: 'Pengirim Operasional', whatsapp: uniquePhone() };
    const recipient = { name: 'Penerima Operasional', whatsapp: uniquePhone() };
    const customer = { name: 'Pemesan Lainnya', whatsapp: uniquePhone() };
    const first = await create(customer.whatsapp, { customer_name: customer.name, parties: { customer_role: 'OTHER', sender, service_recipient: recipient, other_customer: customer, delivery_fee_payer: 'RECIPIENT' } });
    const second = await create(customer.whatsapp, { customer_name: customer.name, parties: { customer_role: 'OTHER', sender, service_recipient: recipient, other_customer: customer, delivery_fee_payer: 'SENDER' } });
    expect((await view(first.portal_url)).json().data).toMatchObject({ customer_name: customer.name, delivery_fee_payer: 'RECIPIENT' });
    const history = await call('GET', '/public/orders/' + tokenOf(first.portal_url) + '/history', null);
    expect(history.statusCode).toBe(200);
    expect(history.json().data.orders.map((entry: { id: string }) => entry.id)).toEqual(expect.arrayContaining([first.id, second.id]));
    const [saved] = await resources.db.select().from(orders).where(eq(orders.id, first.id));
    expect(saved!.customerWhatsappSnapshot).toBe(customer.whatsapp);
    expect(saved!.partiesSnapshot).toMatchObject({ sender, service_recipient: recipient });
  });

  it('awards Lainnya the completed-order reward and queues invoices only to that customer', async () => {
    const sender = { name: 'Pengirim Hadiah', whatsapp: uniquePhone() };
    const recipient = { name: 'Penerima Hadiah', whatsapp: uniquePhone() };
    const customer = { name: 'Pemesan Hadiah', whatsapp: uniquePhone() };
    const created = [];
    for (let index = 0; index < 3; index++) {
      const order = await create(customer.whatsapp, { customer_name: customer.name, parties: { customer_role: 'OTHER', sender, service_recipient: recipient, other_customer: customer, delivery_fee_payer: 'SENDER' } });
      created.push(order);
      await complete(order.id);
      const [message] = await resources.db.select().from(notificationOutbox).where(eq(notificationOutbox.dedupeKey, 'assigned:' + order.id + ':' + driver.driverId));
      expect(message).toMatchObject({ kind: 'ORDER_ASSIGNED', channel: 'WHATSAPP', recipient: customer.whatsapp });
      expect(message!.recipient).not.toBe(sender.whatsapp);
      expect(message!.recipient).not.toBe(recipient.whatsapp);
    }
    const portal = (await view(created[2]!.portal_url)).json().data;
    expect(portal.customer_name).toBe(customer.name);
    expect(portal.reward.available.amount).toBe(3000);
  });

  it("serves the customer's own transfer proof, and never another order's", async () => {
    const withProof = await create(uniquePhone(), { payment_method: 'BANK_TRANSFER', payment_proof: tinyJpeg(1) });
    const withoutProof = await create(uniquePhone());
    expect((await view(withProof.portal_url)).json().data.payment).toMatchObject({ has_proof: true });
    expect((await view(withoutProof.portal_url)).json().data.payment).toMatchObject({ has_proof: false });
    const proof = await call('GET', '/public/orders/' + tokenOf(withProof.portal_url) + '/payment-proof', null);
    expect(proof.statusCode).toBe(200);
    expect(proof.headers['content-type']).toBe('image/jpeg');
    expect((await call('GET', '/public/orders/' + tokenOf(withoutProof.portal_url) + '/payment-proof', null)).statusCode).toBe(404);
  });

  it('rejects unknown, malformed, expired and replaced links with one consistent answer', async () => {
    const order = await create(uniquePhone());
    expect((await call('GET', '/public/orders/tidak-valid', null)).statusCode).toBe(400);
    const unknown = await call('GET', '/public/orders/' + 'A'.repeat(43), null);
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json().error.code).toBe('PORTAL_LINK_INVALID');
    await resources.db.update(orderPortalLinks).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(orderPortalLinks.orderId, order.id));
    expect((await view(order.portal_url)).json().error.code).toBe('PORTAL_LINK_INVALID');

    const fresh = await create(uniquePhone());
    const rotated = (await call('POST', '/driver/orders/' + fresh.id + '/portal-link', driver.token, {})).json().data.portal_url;
    expect((await view(fresh.portal_url)).statusCode).toBe(404);
    expect((await view(rotated)).statusCode).toBe(200);
  });

  it('earns a reward after a full cycle of completed orders and lets the customer claim it once', async () => {
    const account = await createCustomer(resources.db);
    const customer = account.whatsappNumber;
    const orders = [await create(customer), await create(customer), await create(customer)];
    expect((await call('POST', '/public/orders/' + tokenOf(orders[0]!.portal_url) + '/reward-claim', account.token, {})).json().error.code).toBe('REWARD_NOT_AVAILABLE');
    await complete(orders[0]!.id);
    await complete(orders[1]!.id);
    expect((await view(orders[1]!.portal_url)).json().data.reward).toMatchObject({ available: null, progress: { orders_in_cycle: 2, min_orders: 3 } });
    await complete(orders[2]!.id);

    // Persen di balik gratis ongkir bersifat internal: tidak boleh ikut terkirim ke halaman pelanggan (Owner, 28 Des 2026).
    const page = await view(orders[2]!.portal_url);
    expect(page.body).not.toContain('percent');
    const earned = page.json().data.reward;
    expect(earned.available.amount).toBe(3000);
    // Claiming needs a signed-in customer (Owner, 25 Okt 2026): the link alone, a guest, or another customer's session is refused.
    const anonymous = await call('POST', '/public/orders/' + tokenOf(orders[2]!.portal_url) + '/reward-claim', null, {});
    expect(anonymous.statusCode).toBe(401);
    expect(anonymous.json().error.code).toBe('CUSTOMER_LOGIN_REQUIRED');
    const stranger = await createCustomer(resources.db);
    const wrongOwner = await call('POST', '/public/orders/' + tokenOf(orders[2]!.portal_url) + '/reward-claim', stranger.token, {});
    expect(wrongOwner.statusCode).toBe(403);
    expect(wrongOwner.json().error.code).toBe('CUSTOMER_MISMATCH');
    const claim = await call('POST', '/public/orders/' + tokenOf(orders[2]!.portal_url) + '/reward-claim', account.token, {});
    expect(claim.statusCode).toBe(200);
    expect(claim.json().data.summary).toMatchObject({ available: null, claimed: { amount: 3000 } });
    const again = await call('POST', '/public/orders/' + tokenOf(orders[2]!.portal_url) + '/reward-claim', account.token, {});
    expect(again.statusCode).toBe(409);
    expect(again.json().error.code).toBe('REWARD_ALREADY_CLAIMED');

    // The reward belongs to the customer, not to one link: any order link of that customer sees the same balance.
    expect((await view(orders[0]!.portal_url)).json().data.reward.claimed.amount).toBe(3000);
  });

  it('spends a claimed reward on the next order, shows it on the invoice and gives it back on cancellation', async () => {
    const account = await createCustomer(resources.db);
    const customer = account.whatsappNumber;
    const seed = [await create(customer), await create(customer), await create(customer)];
    for (const order of seed) await complete(order.id);
    await call('POST', '/public/orders/' + tokenOf(seed[0]!.portal_url) + '/reward-claim', account.token, {});

    const quote = await call('POST', '/driver/orders/quote', driver.token, { service_code: 'ED_SEND', tariff_type: 'LAMKOT', route: 'BEDA_ARAH', destination_region: 'Lamongan Kota', order_count: 1, customer_whatsapp: customer });
    expect(quote.json().data).toMatchObject({ reward_discount: 3000, total_amount: 11000 });
    expect(quote.json().data.lines.at(-1)).toMatchObject({ kind: 'DISCOUNT', amount: 3000 });

    const discounted = await create(customer);
    expect(discounted).toMatchObject({ reward_discount: 3000, total_amount: 11000 });
    expect(discounted.lines.map((line) => line.kind)).toEqual(['DELIVERY_FEE', 'ADDITIONAL_CHARGE', 'DISCOUNT']);
    const [redemption] = await resources.db.select().from(rewardRedemptions).where(eq(rewardRedemptions.orderId, discounted.id));
    expect(redemption).toMatchObject({ status: 'APPLIED', discountAmount: 3000 });
    expect((await resources.db.select().from(rewards).where(eq(rewards.id, redemption!.rewardId)))[0]!.status).toBe('REDEEMED');
    expect((await view(discounted.portal_url)).json().data.invoice).toMatchObject({ total_amount: 11000 });
    expect((await create(customer)).reward_discount).toBe(0);

    await call('POST', '/driver/orders/' + discounted.id + '/cancel', driver.token, { reason_code: 'CUSTOMER_CHANGED_MIND' });
    expect((await resources.db.select().from(rewardRedemptions).where(eq(rewardRedemptions.id, redemption!.id)))[0]!.status).toBe('VOID');
    expect((await resources.db.select().from(rewards).where(eq(rewards.id, redemption!.rewardId)))[0]!.status).toBe('CLAIMED');
    expect((await create(customer)).reward_discount).toBe(3000);
  });

  it('does not re-issue a reward on every order once the threshold is met', async () => {
    const customer = uniquePhone();
    const first = [await create(customer), await create(customer), await create(customer)];
    for (const order of first) await complete(order.id);
    const extra = await create(customer);
    await complete(extra.id);
    const issued = await resources.db.select().from(rewards).where(eq(rewards.sourceOrderId, extra.id));
    expect(issued).toHaveLength(0);
    const all = (await view(extra.portal_url)).json().data.reward;
    expect(all.available.amount).toBe(3000);
    expect(all.progress.orders_in_cycle).toBe(1);
  });

  it('accepts one rating per completed order and keeps it on the driver profile', async () => {
    const order = await create(uniquePhone());
    const path = '/public/orders/' + tokenOf(order.portal_url) + '/rating';
    const own = await customerTokenForOrder(resources.db, order.id);
    const early = await call('POST', path, own, { score: 5 });
    expect(early.statusCode).toBe(422);
    expect((await view(order.portal_url)).json().data.rating.can_rate).toBe(false);
    await complete(order.id);
    expect((await view(order.portal_url)).json().data.rating).toMatchObject({ can_rate: true, score: null, review: null, can_edit: false });
    // Cak Ed, 1 Des 2026: the link alone cannot rate; only the signed-in customer with this invoice's number can.
    const noLogin = await call('POST', path, null, { score: 5 });
    expect(noLogin.statusCode).toBe(401);
    expect(noLogin.json().error.code).toBe('CUSTOMER_LOGIN_REQUIRED');
    const stranger = await createCustomer(resources.db);
    expect((await call('POST', path, stranger.token, { score: 5 })).json().error.code).toBe('CUSTOMER_MISMATCH');
    expect((await call('POST', path + '/edit', null, { score: 5 })).statusCode).toBe(401);
    expect((await call('POST', path + '/merchant', stranger.token, { score: 5 })).statusCode).toBe(403);
    expect((await call('POST', path, own, { score: 0 })).statusCode).toBe(400);
    expect((await call('POST', path, own, { score: 6 })).statusCode).toBe(400);
    expect((await call('POST', path, own, { score: 4, extra: 'x' })).statusCode).toBe(400);
    const ok = await call('POST', path, own, { score: 4, review: 'Cepat dan ramah' });
    expect(ok.statusCode).toBe(200);
    const twice = await call('POST', path, own, { score: 1 });
    expect(twice.statusCode).toBe(409);
    expect(twice.json().error.code).toBe('RATING_ALREADY_SUBMITTED');
    expect((await view(order.portal_url)).json().data.rating).toMatchObject({ can_rate: false, score: 4, review: 'Cepat dan ramah', can_edit: true, edited: false });
    // Poin 22 (Cak Ed, 22 Nov 2026): one change within 7 days; the first answer stays as history for Admin and Owner.
    const changed = await call('POST', path + '/edit', own, { score: 2, review: 'Ternyata Telat', reason: 'DRIVER_LAMBAT' });
    expect(changed.statusCode, changed.body).toBe(200);
    expect((await view(order.portal_url)).json().data.rating).toMatchObject({ score: 2, review: 'Ternyata Telat', can_edit: false, edited: true });
    const again = await call('POST', path + '/edit', own, { score: 5 });
    expect(again.statusCode).toBe(409);
    expect(again.json().error.code).toBe('RATING_ALREADY_EDITED');
    const [stored] = await resources.db.select().from(ratings).where(eq(ratings.orderId, order.id));
    expect(stored).toMatchObject({ score: 2, previousScore: 4, previousReview: 'Cepat dan ramah' });
    // Past 7 days the rating can no longer change.
    const old = await create(uniquePhone());
    await complete(old.id);
    const oldPath = '/public/orders/' + tokenOf(old.portal_url) + '/rating';
    const oldOwn = await customerTokenForOrder(resources.db, old.id);
    expect((await call('POST', oldPath, oldOwn, { score: 5 })).statusCode).toBe(200);
    await resources.db.update(orders).set({ completedAt: new Date(Date.now() - 8 * 86_400_000) }).where(eq(orders.id, old.id));
    expect((await call('POST', oldPath + '/edit', oldOwn, { score: 3 })).json().error.code).toBe('RATING_EDIT_CLOSED');
    // The driver sees the rating in the order detail, without the customer's name (Cak Ed, 16 Nov 2026).
    expect((await call('GET', '/driver/orders/' + order.id, driver.token)).json().data.customer_rating).toEqual({ score: 2, review: 'Ternyata Telat' });
    // The public list photo only serves ON BID verified drivers that have a selfie; this one has none.
    expect((await call('GET', '/public/drivers/' + driver.driverId + '/photo', null)).statusCode).toBe(404);
    const [row] = await resources.db.select().from(drivers).where(eq(drivers.id, driver.driverId));
    expect((row!.ratingSummary as { count: number }).count).toBeGreaterThanOrEqual(1);
    const home = (await call('GET', '/driver/home', driver.token)).json().data.driver;
    expect(home.rating).toBeGreaterThan(0);
    expect(home.completed_order_count).toBeGreaterThan(0);
  });

  it('never lets a cancelled order collect a rating', async () => {
    const order = await create(uniquePhone());
    await call('POST', '/driver/orders/' + order.id + '/cancel', driver.token, { reason_code: 'CUSTOMER_CHANGED_MIND' });
    expect((await call('POST', '/public/orders/' + tokenOf(order.portal_url) + '/rating', await customerTokenForOrder(resources.db, order.id), { score: 5 })).statusCode).toBe(422);
    const data = (await view(order.portal_url)).json().data;
    expect(data).toMatchObject({ status: 'CANCELLED', cancellation: { fee: 0 } });
  });
});
