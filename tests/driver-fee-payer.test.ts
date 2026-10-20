import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq, sql } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { auditLogs, invoices, orders, payments, setupCharges } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import { authHeader, createArea, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, tinyJpeg, uniquePhone } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Driver Ed Send delivery-fee payer changes', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-payer-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let driver: Awaited<ReturnType<typeof createDriver>>;
  let otherDriver: Awaited<ReturnType<typeof createDriver>>;

  const call = (url: string, token: string, payload: unknown) => app.inject({
    method: 'POST', url: '/api/v1' + url, headers: { ...authHeader(token), 'content-type': 'application/json' }, payload: JSON.stringify(payload),
  });
  const createOrder = async (paymentMethod: 'CASH_COD' | 'BANK_TRANSFER' = 'CASH_COD', serviceCode: 'ED_SEND' | 'ED_FOOD' = 'ED_SEND') => {
    const sender = { name: 'Pengirim Uji', whatsapp: uniquePhone() };
    const recipient = { name: 'Penerima Uji', whatsapp: uniquePhone() };
    const created = await app.inject({
      method: 'POST', url: '/api/v1/driver/orders', headers: { ...authHeader(driver.token), ...idem(), 'content-type': 'application/json' },
      payload: JSON.stringify({
        service_code: serviceCode, customer_name: sender.name, customer_whatsapp: sender.whatsapp,
        parties: serviceCode === 'ED_SEND'
          ? { customer_role: 'SENDER', sender, service_recipient: recipient, delivery_fee_payer: 'SENDER' }
          : { customer_role: 'CUSTOMER', service_recipient: sender },
        pickup: { address: 'Jl. Pengirim No. 1' }, destination: { address: 'Jl. Penerima No. 2', region_name: 'Lamongan Kota' },
        tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 1, payment_method: paymentMethod,
        ...(paymentMethod === 'BANK_TRANSFER' ? { payment_proof: tinyJpeg(7) } : {}),
      }),
    });
    expect(created.statusCode).toBe(201);
    return created.json().data.id as string;
  };
  const change = (orderId: string, token = driver.token, payload: unknown = { delivery_fee_payer: 'RECIPIENT' }) =>
    call('/driver/orders/' + orderId + '/fee-payer', token, payload);
  const stored = async (orderId: string) => ({
    order: (await resources.db.select().from(orders).where(eq(orders.id, orderId)))[0]!,
    payment: (await resources.db.select().from(payments).where(eq(payments.orderId, orderId)))[0]!,
    invoice: (await resources.db.select().from(invoices).where(eq(invoices.orderId, orderId)))[0]!,
  });
  const audits = (orderId: string) => resources.db.select().from(auditLogs).where(and(eq(auditLogs.entityId, orderId), eq(auditLogs.action, 'order.delivery_fee_payer_changed')));

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    areaId = await createArea(resources.db, 'PAY');
    await resources.db.insert(setupCharges).values({ areaId, regionName: 'Lamongan Kota', regionKey: regionKey('Lamongan Kota'), tariffType: 'LAMKOT', amount: 10000 });
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3031));
    driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    otherDriver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it.each([
    { method: 'CASH_COD', status: 'PENDING' },
    { method: 'BANK_TRANSFER', status: 'SUBMITTED' },
  ] as const)('changes payer for $status payment and audits without altering money or ownership', async ({ method, status }) => {
    const orderId = await createOrder(method);
    const before = await stored(orderId);
    const response = await change(orderId);
    expect(response.statusCode).toBe(200);
    expect(response.json().data).toMatchObject({
      delivery_fee_payer: 'RECIPIENT', order: { id: orderId, payment_method: method, payment_status: status, customer_name: before.order.customerNameSnapshot },
    });
    const after = await stored(orderId);
    expect(after.order.partiesSnapshot).toEqual({ ...before.order.partiesSnapshot, delivery_fee_payer: 'RECIPIENT' });
    expect(after.order).toMatchObject({
      customerId: before.order.customerId, customerNameSnapshot: before.order.customerNameSnapshot,
      customerWhatsappSnapshot: before.order.customerWhatsappSnapshot, paymentMethod: before.order.paymentMethod,
      paymentStatus: before.order.paymentStatus, totalAmount: before.order.totalAmount,
    });
    expect(after.payment).toMatchObject({ method: before.payment.method, status: before.payment.status, amount: before.payment.amount, proofAssetId: before.payment.proofAssetId });
    expect(after.invoice.totalAmount).toBe(before.invoice.totalAmount);
    expect(await audits(orderId)).toMatchObject([{
      actorId: driver.userId, source: 'human', beforeData: { delivery_fee_payer: 'SENDER' }, afterData: { delivery_fee_payer: 'RECIPIENT' },
      correlationId: response.json().meta.request_id,
    }]);
  });

  it.each([
    { orderStatus: 'VERIFIED', paymentStatus: 'PENDING' },
    { orderStatus: 'SUBMITTED', paymentStatus: 'VERIFIED' },
  ])('rejects verified state in either record ($orderStatus/$paymentStatus)', async ({ orderStatus, paymentStatus }) => {
    const orderId = await createOrder();
    await resources.db.update(orders).set({ paymentStatus: orderStatus }).where(eq(orders.id, orderId));
    await resources.db.update(payments).set({ status: paymentStatus }).where(eq(payments.orderId, orderId));
    const response = await change(orderId);
    expect(response.statusCode).toBe(422);
    expect(response.json().error.code).toBe('PAYMENT_ALREADY_VERIFIED');
    expect((await stored(orderId)).order.partiesSnapshot?.delivery_fee_payer).toBe('SENDER');
    expect(await audits(orderId)).toHaveLength(0);
  });

  it.each(['COMPLETED', 'CANCELLED', 'FAILED'])('rejects terminal %s orders', async (status) => {
    const orderId = await createOrder();
    await resources.db.update(orders).set({ status }).where(eq(orders.id, orderId));
    const response = await change(orderId);
    expect(response.statusCode).toBe(422);
    expect(response.json().error.code).toBe('ORDER_INVALID_STATE');
    expect((await stored(orderId)).order.partiesSnapshot?.delivery_fee_payer).toBe('SENDER');
    expect(await audits(orderId)).toHaveLength(0);
  });

  it('rejects a different Driver without revealing the order', async () => {
    const orderId = await createOrder();
    const response = await change(orderId, otherDriver.token);
    expect(response.statusCode).toBe(404);
    expect((await stored(orderId)).order.partiesSnapshot?.delivery_fee_payer).toBe('SENDER');
    expect(await audits(orderId)).toHaveLength(0);
  });

  it('rejects legacy orders without a party snapshot', async () => {
    const orderId = await createOrder();
    await resources.db.update(orders).set({ partiesSnapshot: null }).where(eq(orders.id, orderId));
    const response = await change(orderId);
    expect(response.statusCode).toBe(422);
    expect((await stored(orderId)).order.partiesSnapshot).toBeNull();
    expect(await audits(orderId)).toHaveLength(0);
  });

  it('rejects non-Send orders and invalid payer payloads', async () => {
    const orderId = await createOrder('CASH_COD', 'ED_FOOD');
    const notSend = await change(orderId);
    expect(notSend.statusCode).toBe(422);
    for (const payload of [{ delivery_fee_payer: 'OTHER' }, { delivery_fee_payer: 'RECIPIENT', payment_method: 'CASH_COD' }]) {
      expect((await change(orderId, driver.token, payload)).statusCode).toBe(400);
    }
    expect((await stored(orderId)).order.partiesSnapshot?.delivery_fee_payer).toBeNull();
    expect(await audits(orderId)).toHaveLength(0);
  });

  it('waits for a concurrent payment verification and rejects after its lock commits', async () => {
    const orderId = await createOrder('BANK_TRANSFER');
    let releaseVerification!: () => void;
    let paymentLocked!: () => void;
    const release = new Promise<void>((resolve) => { releaseVerification = resolve; });
    const locked = new Promise<void>((resolve) => { paymentLocked = resolve; });
    let verifierPid = 0;
    const verification = resources.db.transaction(async (tx) => {
      const [backend] = await tx.execute(sql`select pg_backend_pid() as pid`);
      verifierPid = Number(backend?.pid);
      await tx.update(payments).set({ status: 'VERIFIED' }).where(eq(payments.orderId, orderId));
      paymentLocked();
      await release;
    });
    await locked;
    let settled = false;
    const request = change(orderId).then((response) => { settled = true; return response; });
    try {
      const deadline = Date.now() + 3000;
      let waiting = false;
      while (Date.now() < deadline) {
        const result = await resources.db.execute(sql`select exists (select 1 from pg_stat_activity where ${verifierPid} = any(pg_blocking_pids(pid))) as waiting`);
        if (result[0]?.waiting === true) { waiting = true; break; }
        if (settled) break;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      expect(waiting).toBe(true);
      expect(settled).toBe(false);
    } finally {
      releaseVerification();
    }
    await verification;
    const response = await request;
    expect(response.statusCode).toBe(422);
    expect(response.json().error.code).toBe('PAYMENT_ALREADY_VERIFIED');
    expect((await stored(orderId)).order.partiesSnapshot?.delivery_fee_payer).toBe('SENDER');
    expect(await audits(orderId)).toHaveLength(0);
  });
});
