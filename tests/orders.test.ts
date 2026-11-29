import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { auditLogs, customers, driverLocations, driverProgressSnapshots, drivers, fileAssets, invoiceItems, invoices, orderEvents, orders, payments, setupCharges } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import { authHeader, createActor, createArea, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, tinyJpeg, uniquePhone, withDriverParties } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Driver orders: quote, create, progress, cancel, isolation, admin view', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let driver: { userId: string; driverId: string; token: string };
  let other: { userId: string; driverId: string; token: string };
  let ops: { userId: string; token: string };
  let finance: { userId: string; token: string };
  let owner: { userId: string; token: string };

  const call = (method: 'GET' | 'POST' | 'PATCH' | 'PUT', url: string, token: string, payload?: unknown, headers: Record<string, string> = {}) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...authHeader(token), ...headers, ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const body = (over: Record<string, unknown> = {}) => {
    const payload = {
      service_code: 'ED_SEND', customer_name: 'Bu Sari', customer_whatsapp: uniquePhone(), pickup: { address: 'Toko Berkah, Jl. Lamongrejo 12' },
      destination: { address: 'Perumahan Deltasari Blok C7', region_name: 'Lamongan Kota' }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 1, payment_method: 'CASH_COD', item_description: 'Kue basah 2 dus', ...over,
    };
    return over.parties ? payload : withDriverParties(payload);
  };
  const create = (token: string, over: Record<string, unknown> = {}) => call('POST', '/driver/orders', token, body(over), idem());
  const progress = (token: string, orderId: string, progress_type: string, extra: Record<string, unknown> = {}) => call('POST', '/driver/orders/' + orderId + '/progress', token, { progress_type, ...extra });
  const rate = (name: string, tariffType: string, amount: number) => resources.db.insert(setupCharges).values({ areaId, regionName: name, regionKey: regionKey(name), tariffType, amount }).returning();
  const stateOf = async (driverId: string) => (await resources.db.select().from(drivers).where(eq(drivers.id, driverId)))[0]!;

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    areaId = await createArea(resources.db, 'ORD');
    await rate('Lamongan Kota', 'LAMKOT', 10000);
    await rate('Paciran', 'NO_LAMKOT', 20000);
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3006));
    driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    other = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops Order');
    finance = await createActor(resources.db, 'FINANCE_ADMIN', 'Finance Order');
    owner = await createActor(resources.db, 'OWNER', 'Owner Order', { type: 'GLOBAL' }, { elevated: true });
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('serves the order form data from master data', async () => {
    const form = (await call('GET', '/driver/order-form', driver.token)).json().data;
    expect(form.services.map((row: { code: string }) => row.code)).toEqual(expect.arrayContaining(['ED_SEND', 'ED_FOOD']));
    expect(form.regions).toEqual(expect.arrayContaining([{ name: 'Lamongan Kota', tariff_types: ['LAMKOT'] }, { name: 'Paciran', tariff_types: ['NO_LAMKOT'] }]));
    expect(form.cancel_reasons.find((row: { code: string }) => row.code === 'LOCATION_NOT_FOUND').fee_percent).toBe(100);
    expect(form.can_create).toBe(true);
    expect((await call('GET', '/driver/order-form', ops.token)).statusCode).toBe(403);
  });

  it('quotes on the server and refuses what it cannot price', async () => {
    const quote = { service_code: 'ED_SEND', tariff_type: 'LAMKOT', route: 'BEDA_ARAH', destination_region: 'Lamongan Kota', order_count: 1, night: false, rain: true };
    const ok = (await call('POST', '/driver/orders/quote', driver.token, quote)).json().data;
    expect(ok).toMatchObject({ delivery_fee: 10000, additional_charge: 4000 + 3000, total_amount: 17000, commission_amount: 2550 });
    expect(ok.lines.map((line: { code: string }) => line.code)).toEqual(['DELIVERY_FEE', 'ORDER', 'RAIN']);
    const unknown = await call('POST', '/driver/orders/quote', driver.token, { ...quote, destination_region: 'Surabaya' });
    expect(unknown.statusCode).toBe(422);
    expect(unknown.json().error.code).toBe('REGION_NOT_PRICED');
    expect((await call('POST', '/driver/orders/quote', driver.token, { ...quote, delivery_fee: 1 })).statusCode).toBe(400);
  });

  it('creates an order priced by the server, with invoice, payment, portal link and audit', async () => {
    const response = await create(driver.token);
    expect(response.statusCode).toBe(201);
    const order = response.json().data;
    expect(order.order_code).toMatch(/^CED-\d{6}-\d{4}$/);
    expect(order).toMatchObject({ status: 'ASSIGNED', next_progress: 'GOING_TO_PICKUP', delivery_fee: 10000, additional_charge: 4000, total_amount: 14000, payment_method: 'CASH_COD', payment_status: 'PENDING', commission_percent: 15, commission_amount: 2100 });
    expect(order.invoice.number).toMatch(/^INV-\d{6}-\d{4}$/);
    expect(order.invoice.status).toBe('DRAFT');
    expect(order.portal_url).toMatch(/^\/portal\/[A-Za-z0-9_-]{43}$/);
    // The shareable link is absolute and built from the customer host, never from whichever portal the creator is on.
    expect(order.portal_link).toMatch(/^http:\/\/localhost:\d+\/portal\/[A-Za-z0-9_-]{43}$/);
    expect(order.portal_link.endsWith(order.portal_url)).toBe(true);
    // The text behind "Kirim via WhatsApp" comes from the Owner-editable INVOICE_SHARE template.
    expect(order.portal_message).toContain(order.order_code);
    expect(order.portal_message).toContain(order.portal_link);
    expect(response.body).not.toMatch(/token_hash/);

    const [inv] = await resources.db.select().from(invoices).where(eq(invoices.orderId, order.id));
    const lines = await resources.db.select().from(invoiceItems).where(eq(invoiceItems.invoiceId, inv!.id));
    expect(lines.reduce((sum, line) => sum + line.amount, 0)).toBe(order.total_amount);
    expect((await resources.db.select().from(payments).where(eq(payments.orderId, order.id)))[0]).toMatchObject({ method: 'CASH_COD', status: 'PENDING', amount: 14000 });
    expect((await resources.db.select().from(orderEvents).where(eq(orderEvents.orderId, order.id)))[0]).toMatchObject({ eventType: 'order.created', toStatus: 'ASSIGNED', source: 'DRIVER_SELF_INPUT' });
    expect((await resources.db.select().from(auditLogs).where(and(eq(auditLogs.entityId, order.id), eq(auditLogs.action, 'order.created')))).length).toBe(1);
    const [customer] = await resources.db.select().from(customers).where(eq(customers.whatsappNumber, order.customer_whatsapp));
    expect(customer!.name).toBe('Bu Sari');
    const state = await stateOf(driver.driverId);
    expect(state.currentActiveOrderCount).toBeGreaterThanOrEqual(1);
    expect(state.currentOperationalState).toBe('ON_PROGRESS');
  });

  it('does not invent parties or a payer for an older Driver order', async () => {
    const response = await create(driver.token);
    expect(response.statusCode).toBe(201);
    const orderId = response.json().data.id as string;
    await resources.db.update(orders).set({ partiesSnapshot: null }).where(eq(orders.id, orderId));
    const detail = await call('GET', '/driver/orders/' + orderId, driver.token);
    expect(detail.statusCode).toBe(200);
    expect(detail.json().data).toMatchObject({ parties: null, delivery_fee_payer: null });
  });

  it.each([
    { serviceCode: 'ED_SEND', role: 'SENDER', selected: 'sender', payer: 'RECIPIENT' },
    { serviceCode: 'ED_SEND', role: 'RECIPIENT', selected: 'recipient', payer: 'SENDER' },
    { serviceCode: 'ED_SEND', role: 'OTHER', selected: 'other', payer: 'RECIPIENT' },
    { serviceCode: 'ED_FOOD', role: 'OTHER', selected: 'other', payer: null },
  ] as const)('persists selected customer and separate operational contacts for $serviceCode $role', async ({ serviceCode, role, selected, payer }) => {
    const contacts = {
      sender: { name: 'Pengirim Baru', whatsapp: uniquePhone() },
      recipient: { name: 'Penerima Baru', whatsapp: uniquePhone() },
      other: { name: 'Pelanggan Baru', whatsapp: uniquePhone() },
    };
    const oldNames = { sender: 'Pengirim Lama', recipient: 'Penerima Lama', other: 'Pelanggan Lama' };
    const seeded = {} as Record<keyof typeof contacts, string>;
    for (const key of ['sender', 'recipient', 'other'] as const) {
      const [row] = await resources.db.insert(customers).values({ name: oldNames[key], whatsappNumber: contacts[key].whatsapp }).returning({ id: customers.id });
      seeded[key] = row!.id;
    }
    const parties = serviceCode === 'ED_SEND'
      ? { customer_role: role, sender: contacts.sender, service_recipient: contacts.recipient, ...(role === 'OTHER' ? { other_customer: contacts.other } : {}), delivery_fee_payer: payer }
      : { customer_role: role, service_recipient: contacts.recipient, other_customer: contacts.other };
    const response = await create(driver.token, { service_code: serviceCode, customer_name: contacts[selected].name, customer_whatsapp: contacts[selected].whatsapp, parties });
    expect(response.statusCode).toBe(201);
    const created = response.json().data;
    const [saved] = await resources.db.select().from(orders).where(eq(orders.id, created.id));
    expect(saved).toMatchObject({ customerId: seeded[selected], customerNameSnapshot: contacts[selected].name, customerWhatsappSnapshot: contacts[selected].whatsapp });
    expect(saved!.partiesSnapshot).toEqual({ customer_role: role, sender: serviceCode === 'ED_SEND' ? contacts.sender : null, service_recipient: contacts.recipient, delivery_fee_payer: payer });
    const detail = await call('GET', '/driver/orders/' + created.id, driver.token);
    expect(detail.statusCode).toBe(200);
    expect(detail.json().data).toMatchObject({ customer_name: contacts[selected].name, customer_whatsapp: contacts[selected].whatsapp, parties: saved!.partiesSnapshot });
    for (const key of ['sender', 'recipient', 'other'] as const) {
      const rows = await resources.db.select().from(customers).where(eq(customers.whatsappNumber, contacts[key].whatsapp));
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ id: seeded[key], name: key === selected ? contacts[key].name : oldNames[key] });
    }
  });

  it('never trusts money sent by the client and validates the payload', async () => {
    expect((await call('POST', '/driver/orders', driver.token, { ...body(), delivery_fee: 1, total_amount: 1 }, idem())).statusCode).toBe(400);
    const bad = await call('POST', '/driver/orders', driver.token, body({ customer_whatsapp: '12', destination: { address: 'x', region_name: 'Lamongan Kota' }, order_count: -1 }), idem());
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.details.map((item: { field: string }) => item.field)).toEqual(expect.arrayContaining(['customer_whatsapp', 'destination.address', 'order_count']));
    expect((await call('POST', '/driver/orders', driver.token, body())).json().error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    expect((await create(driver.token, { destination: { address: 'Jalan Antah Berantah 9', region_name: 'Surabaya' } })).json().error.code).toBe('REGION_NOT_PRICED');
  });

  it('replays a retried create instead of making a second order, and numbers concurrent orders uniquely', async () => {
    const headers = idem();
    const payload = body();
    const first = await call('POST', '/driver/orders', driver.token, payload, headers);
    const second = await call('POST', '/driver/orders', driver.token, payload, headers);
    expect(second.json().data.id).toBe(first.json().data.id);
    expect(second.headers['idempotent-replayed']).toBe('true');
    const batch = await Promise.all([1, 2, 3, 4].map(() => create(driver.token)));
    expect(batch.every((response) => response.statusCode === 201)).toBe(true);
    expect(new Set(batch.map((response) => response.json().data.order_code)).size).toBe(4);
  });

  it('only lets an active driver who is ON BID create orders', async () => {
    const off = await createDriver(resources.db, areaId, { bidStatus: 'OFF_BID' });
    const refused = await create(off.token);
    expect(refused.statusCode).toBe(422);
    expect(refused.json().error.code).toBe('DRIVER_NOT_ON_BID');
    const suspended = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', status: 'SUSPENDED' });
    expect((await create(suspended.token)).statusCode).toBe(403);
    expect((await create(ops.token)).statusCode).toBe(403);
    expect((await call('POST', '/driver/orders', '', body(), idem())).statusCode).toBe(401);
  });

  it('requires a proof for transfers and stores it privately', async () => {
    const missing = await create(driver.token, { payment_method: 'BANK_TRANSFER' });
    expect(missing.statusCode).toBe(400);
    expect(missing.json().error.details[0].field).toBe('payment_proof');
    const ok = await create(driver.token, { payment_method: 'BANK_TRANSFER', payment_proof: tinyJpeg(9) });
    expect(ok.statusCode).toBe(201);
    expect(ok.json().data.payment_status).toBe('SUBMITTED');
    const [payment] = await resources.db.select().from(payments).where(eq(payments.orderId, ok.json().data.id));
    expect(payment).toMatchObject({ method: 'BANK_TRANSFER', status: 'SUBMITTED', claimStatus: 'NOT_CLAIMED' });
    const [asset] = await resources.db.select().from(fileAssets).where(eq(fileAssets.id, payment!.proofAssetId!));
    expect(asset).toMatchObject({ ownerType: 'ORDER', visibility: 'PRIVATE' });
    expect((await app.inject({ url: '/api/v1/files/' + asset!.id, headers: authHeader(driver.token) })).statusCode).toBe(200);
    expect((await app.inject({ url: '/api/v1/files/' + asset!.id, headers: authHeader(ops.token) })).statusCode).toBe(200);
    expect((await app.inject({ url: '/api/v1/files/' + asset!.id, headers: authHeader(other.token) })).statusCode).toBe(404);
  });

  it('moves an order one step at a time and finalises the invoice on completion', async () => {
    const solo = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    const order = (await create(solo.token)).json().data;
    expect((await stateOf(solo.driverId)).currentOperationalState).toBe('ON_PROGRESS');

    const skip = await progress(solo.token, order.id, 'PICKED_UP');
    expect(skip.statusCode).toBe(422);
    expect(skip.json().error).toMatchObject({ code: 'ORDER_INVALID_STATE', details: { current_status: 'ASSIGNED', allowed_actions: ['GOING_TO_PICKUP'] } });
    const stale = await progress(solo.token, order.id, 'GOING_TO_PICKUP', { expected_version: 99 });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().error.code).toBe('ORDER_VERSION_CONFLICT');

    const chain = ['GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'PICKED_UP', 'GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER', 'COMPLETED'];
    for (const step of chain) {
      const extra = step === 'PICKED_UP' ? { note: 'Barang diterima', latitude: -7.12, longitude: 112.41, accuracy_m: 9, evidence_photo: tinyJpeg(5) } : {};
      const response = await progress(solo.token, order.id, step, extra);
      expect(response.statusCode).toBe(200);
      expect(response.json().data.status).toBe(step);
    }
    const detail = (await call('GET', '/driver/orders/' + order.id, solo.token)).json().data;
    expect(detail.status).toBe('COMPLETED');
    expect(detail.next_progress).toBeNull();
    expect(detail.invoice.status).toBe('FINAL');
    expect(detail.completed_at).toBeTruthy();
    expect(detail.events.map((event: { to_status: string }) => event.to_status)).toEqual(['ASSIGNED', ...chain]);
    expect(detail.events.find((event: { to_status: string }) => event.to_status === 'PICKED_UP').metadata.note).toBe('Barang diterima');
    expect((await resources.db.select().from(driverProgressSnapshots).where(and(eq(driverProgressSnapshots.orderId, order.id), eq(driverProgressSnapshots.progressType, 'PICKED_UP'))))[0]).toMatchObject({ progressType: 'PICKED_UP', accuracyM: 9 });
    expect((await progress(solo.token, order.id, 'COMPLETED')).json().error.code).toBe('ORDER_INVALID_STATE');
    const state = await stateOf(solo.driverId);
    expect(state.currentActiveOrderCount).toBe(0);
    expect(state.currentOperationalState).toBe('STAY');
  });

  // Item 7 (7 Okt 2026): the Bike/Car lifecycle without "Pesanan diambil" was only changed in code — never driven through
  // a real order end to end. The real behaviour, confirmed here, skips TWO steps other services have: ARRIVED_PICKUP goes
  // straight to GOING_TO_CUSTOMER (no PICKED_UP/nota popup), and GOING_TO_CUSTOMER goes straight to COMPLETED (no
  // ARRIVED_CUSTOMER) — "order diterima, menuju jemput, tiba di jemput, menuju tujuan, selesai" per the code's own comment.
  it('skips Pesanan diambil AND Tiba di Customer for Bike and Car: five steps, not seven', async () => {
    for (const service_code of ['ED_BIKE', 'ED_CAR']) {
      const solo = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
      const order = (await create(solo.token, { service_code })).json().data;
      await progress(solo.token, order.id, 'GOING_TO_PICKUP');
      const arrived = await progress(solo.token, order.id, 'ARRIVED_PICKUP');
      expect(arrived.statusCode).toBe(200);
      expect(arrived.json().data.next_progress).toBe('GOING_TO_CUSTOMER');

      const refusedPickedUp = await progress(solo.token, order.id, 'PICKED_UP');
      expect(refusedPickedUp.statusCode).toBe(422);
      expect(refusedPickedUp.json().error.code).toBe('ORDER_INVALID_STATE');

      const toCustomer = await progress(solo.token, order.id, 'GOING_TO_CUSTOMER');
      expect(toCustomer.statusCode).toBe(200);
      expect(toCustomer.json().data.status).toBe('GOING_TO_CUSTOMER');
      expect(toCustomer.json().data.next_progress).toBe('COMPLETED');

      const refusedArrived = await progress(solo.token, order.id, 'ARRIVED_CUSTOMER');
      expect(refusedArrived.statusCode).toBe(422);
      expect(refusedArrived.json().error.code).toBe('ORDER_INVALID_STATE');

      const completed = await progress(solo.token, order.id, 'COMPLETED');
      expect(completed.statusCode).toBe(200);
      const detail = (await call('GET', '/driver/orders/' + order.id, solo.token)).json().data;
      expect(detail.status).toBe('COMPLETED');
      expect(detail.invoice.status).toBe('FINAL');
      expect(detail.events.map((event: { to_status: string }) => event.to_status)).toEqual(['ASSIGNED', 'GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'GOING_TO_CUSTOMER', 'COMPLETED']);
    }
  });

  it('closed shop cancel: ongkir by places, counts as the driver\'s order and takes commission', async () => {
    const solo = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    const closed = (await create(solo.token)).json().data;
    expect((await call('POST', '/driver/orders/' + closed.id + '/cancel', solo.token, { reason_code: 'MERCHANT_CLOSED', place_count: 0 })).statusCode).toBe(400);
    expect((await call('POST', '/driver/orders/' + closed.id + '/cancel', solo.token, { reason_code: 'MERCHANT_CLOSED', place_count: 11 })).statusCode).toBe(400);
    const [before] = await resources.db.select({ balance: drivers.balanceAmount }).from(drivers).where(eq(drivers.id, solo.driverId));
    const res = await call('POST', '/driver/orders/' + closed.id + '/cancel', solo.token, { reason_code: 'MERCHANT_CLOSED', place_count: 6 });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({ status: 'CANCELLED', cancellation_fee: 13000 });
    const [row] = await resources.db.select().from(orders).where(eq(orders.id, closed.id));
    expect(row).toMatchObject({ closedShopPlaceCount: 6, cancellationFeeAmount: 13000 });
    const [after] = await resources.db.select({ balance: drivers.balanceAmount }).from(drivers).where(eq(drivers.id, solo.driverId));
    expect(before!.balance - after!.balance).toBe(row!.commissionAmount);
    expect(row!.commissionAmount).toBeGreaterThan(0);
    // 1 place = plain cancel: no fee, no commission, not counted.
    const plain = (await create(solo.token)).json().data;
    const [mid] = await resources.db.select({ balance: drivers.balanceAmount }).from(drivers).where(eq(drivers.id, solo.driverId));
    const zero = await call('POST', '/driver/orders/' + plain.id + '/cancel', solo.token, { reason_code: 'MERCHANT_CLOSED', place_count: 1 });
    expect(zero.json().data).toMatchObject({ status: 'CANCELLED', cancellation_fee: 0 });
    const [plainRow] = await resources.db.select().from(orders).where(eq(orders.id, plain.id));
    expect(plainRow!.closedShopPlaceCount).toBeNull();
    expect((await resources.db.select({ balance: drivers.balanceAmount }).from(drivers).where(eq(drivers.id, solo.driverId)))[0]!.balance).toBe(mid!.balance);
    for (const [places, fee] of [[2, 3000], [3, 7000], [4, 9000], [10, 21000]] as const) {
      const extra = (await create(solo.token)).json().data;
      expect((await call('POST', '/driver/orders/' + extra.id + '/cancel', solo.token, { reason_code: 'MERCHANT_CLOSED', place_count: places })).json().data.cancellation_fee).toBe(fee);
    }
  });

  it('cancels with a structured reason and charges 100 percent ongkir only for a location that cannot be found', async () => {
    const solo = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    const lost = (await create(solo.token)).json().data;
    const fee = await call('POST', '/driver/orders/' + lost.id + '/cancel', solo.token, { reason_code: 'LOCATION_NOT_FOUND', note: 'Alamat tidak ada' });
    expect(fee.statusCode).toBe(200);
    expect(fee.json().data).toMatchObject({ status: 'CANCELLED', cancellation_reason: 'LOCATION_NOT_FOUND', cancellation_fee: 10000 });
    const [invoice] = await resources.db.select().from(invoices).where(eq(invoices.orderId, lost.id));
    expect(invoice).toMatchObject({ status: 'FINAL', totalAmount: 10000 });
    expect((await resources.db.select().from(invoiceItems).where(eq(invoiceItems.invoiceId, invoice!.id))).map((item) => item.kind)).toEqual(['CANCELLATION_FEE']);

    const free = (await create(solo.token)).json().data;
    const cancelled = await call('POST', '/driver/orders/' + free.id + '/cancel', solo.token, { reason_code: 'CUSTOMER_NOT_RESPONDING' });
    expect(cancelled.json().data).toMatchObject({ status: 'CANCELLED', cancellation_fee: 0 });
    expect((await resources.db.select().from(invoices).where(eq(invoices.orderId, free.id)))[0]!.status).toBe('VOID');
    expect((await stateOf(solo.driverId)).currentOperationalState).toBe('STAY');

    const again = await call('POST', '/driver/orders/' + free.id + '/cancel', solo.token, { reason_code: 'CUSTOMER_NOT_RESPONDING' });
    expect(again.statusCode).toBe(422);
    const third = (await create(solo.token)).json().data;
    expect((await call('POST', '/driver/orders/' + third.id + '/cancel', solo.token, { reason_code: 'OTHER' })).statusCode).toBe(400);
    expect((await call('POST', '/driver/orders/' + third.id + '/cancel', solo.token, { reason_code: 'TIDAK_ADA' })).statusCode).toBe(422);
    for (const step of ['GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'PICKED_UP', 'GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER', 'COMPLETED']) await progress(solo.token, third.id, step);
    expect((await call('POST', '/driver/orders/' + third.id + '/cancel', solo.token, { reason_code: 'CUSTOMER_CHANGED_MIND' })).json().error.code).toBe('ORDER_INVALID_STATE');
  });

  it('keeps each driver inside their own assignment', async () => {
    const mine = (await create(driver.token)).json().data;
    expect((await call('GET', '/driver/orders/' + mine.id, other.token)).statusCode).toBe(404);
    expect((await progress(other.token, mine.id, 'GOING_TO_PICKUP')).statusCode).toBe(404);
    expect((await call('POST', '/driver/orders/' + mine.id + '/cancel', other.token, { reason_code: 'VEHICLE_ISSUE' })).statusCode).toBe(404);
    expect((await call('POST', '/driver/orders/' + mine.id + '/portal-link', other.token, {})).statusCode).toBe(404);
    const list = (await call('GET', '/driver/orders?scope=active&limit=100', other.token)).json().data;
    expect(list.every((row: { id: string }) => row.id !== mine.id)).toBe(true);
    expect((await call('GET', '/admin/orders', driver.token)).statusCode).toBe(403);
  });

  it('separates active orders from history and pages with a cursor', async () => {
    const solo = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    const ids: string[] = [];
    for (let index = 0; index < 3; index += 1) ids.push((await create(solo.token)).json().data.id);
    await call('POST', '/driver/orders/' + ids[0] + '/cancel', solo.token, { reason_code: 'CUSTOMER_CHANGED_MIND' });
    const active = (await call('GET', '/driver/orders?scope=active', solo.token)).json();
    const history = (await call('GET', '/driver/orders?scope=history', solo.token)).json();
    expect(active.data.map((row: { id: string }) => row.id).sort()).toEqual([ids[1], ids[2]].sort());
    expect(history.data.map((row: { id: string }) => row.id)).toEqual([ids[0]]);
    const first = (await call('GET', '/driver/orders?scope=active&limit=1', solo.token)).json();
    expect(first.meta.page.has_more).toBe(true);
    const next = (await call('GET', '/driver/orders?scope=active&limit=1&cursor=' + encodeURIComponent(first.meta.page.next_cursor), solo.token)).json();
    expect(next.data[0].id).not.toBe(first.data[0].id);
  });

  it('shows admins every order, keeping commission for finance and the owner only', async () => {
    const created = (await create(driver.token)).json().data;
    const opsView = (await call('GET', '/admin/orders/' + created.id, ops.token)).json().data;
    expect(opsView).toMatchObject({ order_code: created.order_code, total_amount: 14000 });
    expect(opsView).not.toHaveProperty('commission_amount');
    expect(opsView.driver_code).toMatch(/^DRE-/);
    const financeView = (await call('GET', '/admin/orders/' + created.id, finance.token)).json().data;
    expect(financeView.commission_amount).toBe(2100);
    expect((await call('GET', '/admin/orders/' + created.id, owner.token)).json().data.commission_amount).toBe(2100);
    const list = (await call('GET', '/admin/orders?status=ACTIVE&q=' + created.order_code, ops.token)).json();
    expect(list.data).toHaveLength(1);
    expect(list.data[0]).not.toHaveProperty('commission_amount');
    expect((await call('GET', '/admin/orders?status=BOGUS', ops.token)).statusCode).toBe(400);
    expect((await app.inject('/api/v1/admin/orders')).statusCode).toBe(401);
  });

  it('filters admin orders to one customer, never pulling in another customer by name match', async () => {
    const whatsappA = uniquePhone();
    const whatsappB = uniquePhone();
    const orderA = (await create(driver.token, { customer_whatsapp: whatsappA })).json().data;
    await create(driver.token, { customer_whatsapp: whatsappB });
    const [customerA] = await resources.db.select().from(customers).where(eq(customers.whatsappNumber, whatsappA));
    const list = (await call('GET', '/admin/orders?customer_id=' + customerA!.id, ops.token)).json().data as { id: string }[];
    expect(list.map((row) => row.id)).toEqual([orderA.id]);
  });

  it('keeps a priced order unchanged when master data changes afterwards', async () => {
    const created = (await create(driver.token)).json().data;
    // Through the real PATCH endpoint, not a raw DB write — master data is cached (src/shared/cache.ts), and only
    // that endpoint invalidates it, same as production (a direct DB write bypassing the app is not a path anyone
    // has, per AGENTS.md §10.1: "Business writes are owned by the API and application service layer").
    const [charge] = await resources.db.select({ id: setupCharges.id }).from(setupCharges).where(and(eq(setupCharges.areaId, areaId), eq(setupCharges.regionKey, regionKey('Lamongan Kota'))));
    await call('PATCH', '/admin/setup-charges/' + charge!.id, owner.token, { amount: 99000 });
    const detail = (await call('GET', '/driver/orders/' + created.id, driver.token)).json().data;
    expect(detail.delivery_fee).toBe(10000);
    expect(detail.total_amount).toBe(14000);
    expect(detail.pricing.rates.destination).toMatchObject({ region: 'Lamongan Kota', amount: 10000 });
    expect((await call('POST', '/driver/orders/quote', driver.token, { service_code: 'ED_SEND', tariff_type: 'LAMKOT', route: 'BEDA_ARAH', destination_region: 'Lamongan Kota' })).json().data.delivery_fee).toBe(99000);
    await call('PATCH', '/admin/setup-charges/' + charge!.id, owner.token, { amount: 10000 });
  });

  it('rotates the customer portal link', async () => {
    const created = (await create(driver.token)).json().data;
    const rotated = await call('POST', '/driver/orders/' + created.id + '/portal-link', driver.token, {});
    expect(rotated.statusCode).toBe(200);
    expect(rotated.json().data.portal_url).toMatch(/^\/portal\/[A-Za-z0-9_-]{43}$/);
    expect(rotated.json().data.portal_url).not.toBe(created.portal_url);
  });
  it('Ops Admin corrects a completed order within 7 days: saldo follows the commission, the driver confirms, and the window closes after 7 days (poin 9)', async () => {
    const solo = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    const made = (await create(solo.token)).json().data;
    for (const step of ['GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'PICKED_UP', 'GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER', 'COMPLETED']) { const res = await progress(solo.token, made.id, step); expect(res.statusCode, JSON.stringify(res.json())).toBe(200); }
    const [done] = await resources.db.select().from(orders).where(eq(orders.id, made.id));
    const path = '/admin/orders/' + made.id + '/correct-completed';
    expect((await call('POST', path, finance.token, { delivery_fee: done!.deliveryFeeAmount + 5000, reason: 'Salah ongkir' })).statusCode).toBe(403);
    expect((await call('POST', path, ops.token, { reason: 'Salah ongkir' })).statusCode).toBe(400);
    expect((await call('POST', path, ops.token, { delivery_fee: 12500, reason: 'Salah ongkir' })).statusCode).toBe(400);
    const [before] = await resources.db.select({ balance: drivers.balanceAmount }).from(drivers).where(eq(drivers.id, solo.driverId));
    const fixed = await call('POST', path, ops.token, { delivery_fee: done!.deliveryFeeAmount + 5000, reason: 'Salah ongkir' });
    expect(fixed.statusCode).toBe(200);
    const [row] = await resources.db.select().from(orders).where(eq(orders.id, made.id));
    expect(row!.deliveryFeeAmount).toBe(done!.deliveryFeeAmount + 5000);
    expect(row!.totalAmount).toBe(done!.totalAmount + 5000);
    expect(row!.commissionAmount).toBeGreaterThan(done!.commissionAmount);
    const [after] = await resources.db.select({ balance: drivers.balanceAmount }).from(drivers).where(eq(drivers.id, solo.driverId));
    expect(before!.balance - after!.balance).toBe(row!.commissionAmount - done!.commissionAmount);
    const detail = (await call('GET', '/driver/orders/' + made.id, solo.token)).json().data;
    expect(detail.correction).toMatchObject({ reason: 'Salah ongkir', total_difference: 5000, confirmed_at: null });
    expect((await call('POST', '/driver/orders/' + made.id + '/correction-confirm', solo.token, {})).statusCode).toBe(200);
    expect((await call('GET', '/driver/orders/' + made.id, solo.token)).json().data.correction.confirmed_at).not.toBeNull();
    await resources.db.update(orders).set({ completedAt: new Date(Date.now() - 8 * 86_400_000) }).where(eq(orders.id, made.id));
    const late = await call('POST', path, ops.token, { delivery_fee: done!.deliveryFeeAmount, reason: 'Terlambat' });
    expect(late.statusCode).toBe(422);
    expect(late.json().error.code).toBe('CORRECTION_WINDOW_CLOSED');
  });
  it('N12: a large ongkir correction by Ops Admin waits for Admin Finance or Owner; Finance applies it at once', async () => {
    const solo = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    const made = (await create(solo.token)).json().data;
    for (const step of ['GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'PICKED_UP', 'GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER', 'COMPLETED']) expect((await progress(solo.token, made.id, step)).statusCode).toBe(200);
    const [done] = await resources.db.select().from(orders).where(eq(orders.id, made.id));
    const big = done!.deliveryFeeAmount + Math.max(30000, done!.deliveryFeeAmount);
    const held = await call('POST', '/admin/orders/' + made.id + '/correct-completed', ops.token, { delivery_fee: big, reason: 'Salah ongkir besar' });
    expect(held.statusCode, held.body).toBe(200);
    expect(held.json().data.pending_approval).toBe(true);
    expect((await resources.db.select().from(orders).where(eq(orders.id, made.id)))[0]!.deliveryFeeAmount).toBe(done!.deliveryFeeAmount);
    expect((await call('POST', '/admin/orders/' + made.id + '/correction-review', ops.token, { decision: 'APPROVE' })).statusCode).toBe(403);
    expect((await call('POST', '/admin/orders/' + made.id + '/correction-review', finance.token, { decision: 'APPROVE' })).statusCode).toBe(200);
    expect((await resources.db.select().from(orders).where(eq(orders.id, made.id)))[0]!.deliveryFeeAmount).toBe(big);
    expect((await call('POST', '/admin/orders/' + made.id + '/correction-review', finance.token, { decision: 'APPROVE' })).json().error.code).toBe('NO_PENDING_CORRECTION');
  });
  it('rain charge: weather data of at least 0,1 mm switches it on; dry data falls back to a photo request that Ops Admin decides (poin 16)', async () => {
    const solo = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    const made = (await create(solo.token)).json().data;
    const check = '/driver/orders/' + made.id + '/rain-check';
    const position = { latitude: -7.1167, longitude: 112.4167 };
    // N11: the position must match the driver's last GPS ping on the server.
    await resources.db.insert(driverLocations).values({ driverId: solo.driverId, latitude: '-7.116700', longitude: '112.416700' });
    // Open-Meteo minutely_15: the value is the rain of the 15 minutes before the slot time (local time, here UTC).
    const slot = () => new Date(Math.floor(Date.now() / 900_000) * 900_000).toISOString().slice(0, 16);
    const weather = (mmPerHour: number | null, ok = true) => vi.stubGlobal('fetch', vi.fn(async () => ({ ok, json: async () => (mmPerHour === null ? {} : { utc_offset_seconds: 0, minutely_15: { time: [slot()], precipitation: [mmPerHour / 4] } }) })));
    weather(2);
    expect((await call('POST', check, solo.token, { latitude: -7.3, longitude: 112.9 })).json().error.code).toBe('POSITION_MISMATCH');
    expect((await call('POST', check, solo.token, position)).statusCode).toBe(422);
    for (const step of ['GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'PICKED_UP']) expect((await progress(solo.token, made.id, step)).statusCode).toBe(200);
    weather(0.05);
    const dry = (await call('POST', check, solo.token, position)).json().data;
    expect(dry).toMatchObject({ available: true, raining: false, applied: false });
    const photo = tinyJpeg(3);
    weather(null, false);
    expect((await call('POST', check, solo.token, position)).json().data).toMatchObject({ available: false, applied: false });
    const asked = await call('POST', '/driver/orders/' + made.id + '/rain-request', solo.token, { photo, ...position });
    expect(asked.statusCode, JSON.stringify(asked.json())).toBe(200);
    expect((await call('POST', '/driver/orders/' + made.id + '/rain-request', solo.token, { photo })).statusCode).toBe(409);
    expect((await call('POST', '/admin/orders/' + made.id + '/rain-review', finance.token, { approve: true })).statusCode).toBe(403);
    expect((await call('GET', '/admin/orders/' + made.id, ops.token)).json().data.rain_request).toMatchObject({ status: 'PENDING' });
    const approved = await call('POST', '/admin/orders/' + made.id + '/rain-review', ops.token, { approve: true });
    expect(approved.statusCode, JSON.stringify(approved.json())).toBe(200);
    expect((await call('GET', '/driver/orders/' + made.id, solo.token)).json().data.charge_flags.rain).toBe(true);
    const wet = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    await resources.db.insert(driverLocations).values({ driverId: wet.driverId, latitude: '-7.116700', longitude: '112.416700' });
    const wetOrder = (await create(wet.token)).json().data;
    for (const step of ['GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'PICKED_UP']) expect((await progress(wet.token, wetOrder.id, step)).statusCode).toBe(200);
    weather(1.5);
    expect((await call('POST', '/driver/orders/' + wetOrder.id + '/rain-check', wet.token, { ...position, apply: true })).json().data).toMatchObject({ available: true, raining: true, applied: true });
    expect((await call('GET', '/driver/orders/' + wetOrder.id, wet.token)).json().data.charge_flags.rain).toBe(true);
    vi.unstubAllGlobals();
  });
});
