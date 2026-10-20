import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { driverDocuments, drivers, fileAssets, orders, serviceTypes, setupCharges } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import { businessDate } from '../src/shared/time.js';
import { authHeader, createActor, createArea, createCustomer, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, tinyJpeg, tinyPng, uniquePhone, withDriverParties } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Admin operations: order cancel/correct, dashboard, branding settings', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let ops: { userId: string; token: string };
  let finance: { userId: string; token: string };
  let owner: { userId: string; token: string };
  let driver: { userId: string; driverId: string; token: string };

  const call = (method: 'GET' | 'POST' | 'PATCH' | 'PUT', url: string, token?: string, payload?: unknown, headers: Record<string, string> = {}) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...(token ? authHeader(token) : {}), ...headers, ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const order = async () => (await call('POST', '/driver/orders', driver.token, withDriverParties({
    service_code: 'ED_SEND', customer_name: 'Bu Sari', customer_whatsapp: uniquePhone(), pickup: { address: 'Toko Berkah, Jl. Lamongrejo 12' },
    destination: { address: 'Perumahan Deltasari Blok C7', region_name: 'Lamongan Kota' }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 1, payment_method: 'CASH_COD',
  }), idem())).json().data as { id: string };

  // No route creates a CUSTOMER_PORTAL/WAITING_ADMIN order yet (Marketplace checkout is a later stage) — insert one
  // directly, the same shape that checkout will eventually produce, to test manual dispatch against it now.
  const waitingOrder = async () => {
    const customer = await createCustomer(resources.db);
    const [service] = await resources.db.select({ id: serviceTypes.id }).from(serviceTypes).where(eq(serviceTypes.code, 'ED_FOOD'));
    const [row] = await resources.db.insert(orders).values({
      orderCode: 'CED-TEST-' + Date.now() + '-' + Math.floor(Math.random() * 1000), serviceTypeId: service!.id, customerId: customer.customerId, areaId,
      source: 'CUSTOMER_PORTAL', status: 'WAITING_ADMIN', paymentMethod: 'CASH_COD', customerNameSnapshot: 'Pelanggan Uji', customerWhatsappSnapshot: customer.whatsappNumber,
      pickupSnapshot: { address: 'Warung Bu Ani' }, destinationSnapshot: { address: 'Jl. Melati No. 1' }, deliveryFeeAmount: 10000, totalAmount: 10000, commissionPercent: '10.00', commissionAmount: 1000,
      pricingSnapshot: {},
    }).returning();
    return row!;
  };

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    areaId = await createArea(resources.db, 'ADM');
    await resources.db.insert(setupCharges).values({ areaId, regionName: 'Lamongan Kota', regionKey: regionKey('Lamongan Kota'), tariffType: 'LAMKOT', amount: 10000 });
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3013));
    ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops Admin');
    finance = await createActor(resources.db, 'FINANCE_ADMIN', 'Finance Admin');
    owner = await createActor(resources.db, 'OWNER', 'Owner Admin', { type: 'GLOBAL' }, { elevated: true });
    driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('lets Ops cancel an open order with the same reasons and fees, and refuses finished ones', async () => {
    const open = await order();
    expect((await call('POST', '/admin/orders/' + open.id + '/cancel', finance.token, { reason_code: 'CUSTOMER_CHANGED_MIND' })).statusCode).toBe(403);
    expect((await call('POST', '/admin/orders/' + open.id + '/cancel', driver.token, { reason_code: 'CUSTOMER_CHANGED_MIND' })).statusCode).toBe(403);
    expect((await call('POST', '/admin/orders/' + open.id + '/cancel', ops.token, { reason_code: 'NOT_A_REASON' })).statusCode).toBe(422);
    expect((await call('POST', '/admin/orders/' + open.id + '/cancel', ops.token, { reason_code: 'OTHER' })).statusCode).toBe(400);
    const cancelled = await call('POST', '/admin/orders/' + open.id + '/cancel', ops.token, { reason_code: 'LOCATION_NOT_FOUND', note: 'Alamat tidak ada' });
    expect(cancelled.statusCode).toBe(200);
    expect(cancelled.json().data).toMatchObject({ status: 'CANCELLED', cancellation_fee: 10000 });
    const [stored] = await resources.db.select().from(orders).where(eq(orders.id, open.id));
    expect(stored).toMatchObject({ cancelledByType: 'ADMIN', cancellationFeeAmount: 10000 });
    expect((await resources.db.select().from(drivers).where(eq(drivers.id, driver.driverId)))[0]!.currentActiveOrderCount).toBe(0);
    expect((await call('POST', '/admin/orders/' + open.id + '/cancel', ops.token, { reason_code: 'CUSTOMER_CHANGED_MIND' })).statusCode).toBe(422);
    expect((await call('POST', '/admin/orders/' + randomId() + '/cancel', ops.token, { reason_code: 'CUSTOMER_CHANGED_MIND' })).statusCode).toBe(404);
  });

  it('corrects free-text fields of an open order with an audit trail, never money', async () => {
    const open = await order();
    const body = { destination_address: 'Perumahan Deltasari Blok C9', notes: 'Pagar hijau', reason: 'Pelanggan minta alamat diperbaiki' };
    expect((await call('PATCH', '/admin/orders/' + open.id, finance.token, body)).statusCode).toBe(403);
    expect((await call('PATCH', '/admin/orders/' + open.id, ops.token, { reason: 'tanpa perubahan' })).statusCode).toBe(400);
    expect((await call('PATCH', '/admin/orders/' + open.id, ops.token, { ...body, total_amount: 1 })).statusCode).toBe(400);
    const fixed = await call('PATCH', '/admin/orders/' + open.id, ops.token, body);
    expect(fixed.statusCode).toBe(200);
    expect(fixed.json().data).toMatchObject({ notes: 'Pagar hijau', destination: { address: 'Perumahan Deltasari Blok C9', region_name: 'Lamongan Kota' } });
    const [stored] = await resources.db.select().from(orders).where(eq(orders.id, open.id));
    expect(stored!.totalAmount).toBe(14000);
    await call('POST', '/admin/orders/' + open.id + '/cancel', ops.token, { reason_code: 'CUSTOMER_CHANGED_MIND' });
    expect((await call('PATCH', '/admin/orders/' + open.id, ops.token, body)).statusCode).toBe(422);
  });

  it('lets Ops manually assign a driver to a WAITING_ADMIN order, and only once', async () => {
    const waiting = await waitingOrder();
    const idle = await createDriver(resources.db, areaId, { bidStatus: 'OFF_BID' });
    expect((await call('POST', '/admin/orders/' + waiting.id + '/assign-driver', driver.token, { driver_id: driver.driverId })).statusCode).toBe(403);
    expect((await call('POST', '/admin/orders/' + waiting.id + '/assign-driver', ops.token, { driver_id: idle.driverId })).statusCode).toBe(422);
    const assigned = await call('POST', '/admin/orders/' + waiting.id + '/assign-driver', ops.token, { driver_id: driver.driverId });
    expect(assigned.statusCode).toBe(200);
    expect(assigned.json().data).toMatchObject({ status: 'ASSIGNED' });
    const [stored] = await resources.db.select().from(orders).where(eq(orders.id, waiting.id));
    expect(stored).toMatchObject({ assignedDriverId: driver.driverId, status: 'ASSIGNED' });
    // Already assigned: cannot be assigned again through this manual path.
    expect((await call('POST', '/admin/orders/' + waiting.id + '/assign-driver', ops.token, { driver_id: driver.driverId })).statusCode).toBe(422);
  });

  it('serves a dashboard limited to what the role may see', async () => {
    await order();
    const opsView = (await call('GET', '/admin/dashboard?days=7', ops.token)).json().data;
    expect(opsView.today).toMatchObject({ orders_created: expect.any(Number), active: expect.any(Number) });
    expect(opsView.today.commission).toBeUndefined();
    expect(opsView.today).toMatchObject({ waiting_admin: expect.any(Number) });
    expect(opsView.services.some((row: { total: number }) => row.total > 0)).toBe(true);
    expect(opsView.queues.low_balances).toBeUndefined();
    expect(opsView.trend).toHaveLength(7);
    expect(opsView.hourly).toHaveLength(24);
    expect(opsView.hourly.reduce((sum: number, row: { total: number }) => sum + row.total, 0)).toBeGreaterThan(0);
    expect(opsView.drivers.total).toBeGreaterThan(0);
    expect(opsView.queues).toHaveProperty('driver_applications');
    expect(opsView.queues.deposits).toBeUndefined();

    const financeView = (await call('GET', '/admin/dashboard', finance.token)).json().data;
    expect(financeView.today.commission).toEqual(expect.any(Number));
    expect(financeView.queues).toHaveProperty('deposits');
    expect(financeView.queues).toHaveProperty('claims');
    expect(financeView.queues.low_balances).toEqual(expect.any(Number));
    expect((await call('GET', '/admin/dashboard', driver.token)).statusCode).toBe(403);
    expect((await call('GET', '/admin/dashboard?days=90', ops.token)).statusCode).toBe(400);
  });

  // Item 4 lanjutan (11 Okt 2026): tanggal expired SIM/STNK sudah tersimpan per driver sejak lama, tapi sebelumnya
  // tidak pernah dikumpulkan di satu tempat — Admin harus buka detail driver satu per satu untuk tahu.
  it('surfaces drivers whose SIM/STNK expire within 30 days, separate from ones already expired', async () => {
    const [asset] = await resources.db.insert(fileAssets).values({ objectKey: 'test/doc-' + randomUUID(), mimeType: 'image/jpeg', sizeBytes: 10, checksum: 'x', ownerType: 'DRIVER', ownerId: driver.driverId }).returning();
    const soon = businessDate(new Date(Date.now() + 10 * 24 * 60 * 60 * 1000));
    const expired = businessDate(new Date(Date.now() - 5 * 24 * 60 * 60 * 1000));
    const farAway = businessDate(new Date(Date.now() + 90 * 24 * 60 * 60 * 1000));
    await resources.db.insert(driverDocuments).values([
      { driverId: driver.driverId, docType: 'SIM', fileAssetId: asset!.id, expiresOn: soon },
      { driverId: driver.driverId, docType: 'STNK', fileAssetId: asset!.id, expiresOn: expired },
      { driverId: driver.driverId, docType: 'KTP', fileAssetId: asset!.id, expiresOn: soon }, // not SIM/STNK: never listed
    ]);
    const other = await createDriver(resources.db, areaId);
    await resources.db.insert(driverDocuments).values({ driverId: other.driverId, docType: 'SIM', fileAssetId: asset!.id, expiresOn: farAway });

    const view = (await call('GET', '/admin/dashboard', finance.token)).json().data as { documents_expiring: { driver_id: string; document: string; expired: boolean }[]; queues: { documents_expiring: number; documents_expired: number } };
    expect(view.documents_expiring.some((row) => row.driver_id === driver.driverId && row.document === 'SIM' && row.expired === false)).toBe(true);
    expect(view.documents_expiring.some((row) => row.driver_id === driver.driverId && row.document === 'STNK' && row.expired === true)).toBe(true);
    expect(view.documents_expiring.some((row) => row.driver_id === driver.driverId && row.document === 'KTP')).toBe(false);
    expect(view.documents_expiring.some((row) => row.driver_id === other.driverId)).toBe(false); // 90 days out: outside the 30-day window
    expect(view.queues.documents_expiring).toBeGreaterThanOrEqual(1);
    expect(view.queues.documents_expired).toBeGreaterThanOrEqual(1);

    const opsView = (await call('GET', '/admin/dashboard', ops.token)).json().data;
    expect(opsView.documents_expiring).toBeDefined(); // gated by drivers.read.all, which Ops Admin also holds
  });

  it('keeps branding public for invoices but writable only by a verified Owner', async () => {
    const initial = (await call('GET', '/public/branding')).json().data;
    expect(initial.business_name).toBeTruthy();
    const body = { business_name: 'Cak Ed Lamongan', tagline: 'Antar cepat', footer_note: 'Terima kasih', transfer_accounts: [{ bank: 'BCA', account_number: '1234567890', holder: 'PT Cak Ed' }] };
    expect((await call('PUT', '/admin/settings/branding', ops.token, body)).statusCode).toBe(403);
    expect((await call('PUT', '/admin/settings/branding', owner.token, { ...body, transfer_accounts: [{ bank: 'BCA', account_number: 'abc', holder: 'X Y' }] })).statusCode).toBe(400);
    const saved = await call('PUT', '/admin/settings/branding', owner.token, body);
    expect(saved.json().data).toMatchObject({ business_name: 'Cak Ed Lamongan', transfer_accounts: [{ bank: 'BCA' }] });
    expect((await call('GET', '/public/branding')).json().data.business_name).toBe('Cak Ed Lamongan');

    expect((await call('POST', '/admin/settings/logo', ops.token, { image: tinyPng() })).statusCode).toBe(403);
    expect((await call('POST', '/admin/settings/logo', owner.token, { image: 'data:text/html;base64,PGI+' + 'A'.repeat(80) })).statusCode).toBe(400);
    const withLogo = await call('POST', '/admin/settings/logo', owner.token, { image: tinyJpeg(4) });
    expect(withLogo.json().data.logo_url).toBe('/api/v1/public/branding/logo');
    const logo = await call('GET', '/public/branding/logo');
    expect(logo.statusCode).toBe(200);
    expect(logo.headers['content-type']).toContain('image/jpeg');
    expect(logo.headers['x-content-type-options']).toBe('nosniff');
  });
});

const randomId = () => '00000000-0000-4000-8000-000000000000';
