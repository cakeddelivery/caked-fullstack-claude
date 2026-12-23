import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { driverAttendance, drivers, orderItems, orders, setupCharges } from '../src/db/schema.js';
import { postEntry } from '../src/modules/finance/ledger.js';
import { regionKey } from '../src/modules/master/region.js';
import { authHeader, createActor, createArea, createCustomer, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, tinyJpeg, tinyPng, uniquePhone, withDriverParties } from './helpers.js';

const databaseUrl = requireTestDatabase();
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date());

describe.skipIf(!databaseUrl)('Driver portal revision (28 Sep 2026): multi-outlet purchases, Ed Send validation, saldo limits, QRIS, announcement image', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let owner: { userId: string; token: string };
  let ops: { userId: string; token: string };

  const call = (method: 'GET' | 'POST' | 'PATCH' | 'PUT', url: string, token: string | null, payload?: unknown, headers: Record<string, string> = {}) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...(token ? authHeader(token) : {}), ...headers, ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const workingDriver = (over: Partial<typeof drivers.$inferInsert> = {}) => createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY', balanceAmount: 500_000, ...over });
  const base = (over: Record<string, unknown> = {}) => withDriverParties({
    service_code: 'ED_FOOD', customer_name: 'Bu Sari', customer_whatsapp: uniquePhone(), pickup: { address: 'Toko Berkah, Jl. Lamongrejo 12' },
    destination: { address: 'Perumahan Deltasari Blok C7', region_name: 'Lamongan Kota' }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 0, payment_method: 'CASH_COD', ...over,
  });
  const quoteBody = (over: Record<string, unknown> = {}) => ({ service_code: 'ED_FOOD', tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 0, destination_region: 'Lamongan Kota', items: [], ...over });
  const lineAmount = (lines: { code: string; amount: number }[], code: string) => lines.find((line) => line.code === code)?.amount;

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    areaId = await createArea(resources.db, 'REV');
    await resources.db.insert(setupCharges).values({ areaId, regionName: 'Lamongan Kota', regionKey: regionKey('Lamongan Kota'), tariffType: 'LAMKOT', amount: 10000 });
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3021));
    owner = await createActor(resources.db, 'OWNER', 'Owner Revisi', { type: 'GLOBAL' }, { elevated: true });
    ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops Revisi');
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('charges Rp4.000 per extra place and bills the purchase of every outlet', async () => {
    const driver = await workingDriver();
    const quote = (over: Record<string, unknown>) => call('POST', '/driver/orders/quote', driver.token, quoteBody(over));

    const none = (await quote({ extra_stops: 0 })).json().data;
    expect(lineAmount(none.lines, 'EXTRA_STOP')).toBeUndefined();
    expect(lineAmount((await quote({ extra_stops: 1 })).json().data.lines, 'EXTRA_STOP')).toBe(4000);
    expect(lineAmount((await quote({ extra_stops: 2 })).json().data.lines, 'EXTRA_STOP')).toBe(8000);
    expect((await quote({ purchase_amount: 30000 })).json().data).toMatchObject({ product_subtotal: 30000 });

    const outletA = (await call('POST', '/driver/outlets/resolve', driver.token, { name: 'Toko Revisi A ' + Date.now(), address: 'Jl. Outlet A No. 1', region_name: 'Lamongan Kota' })).json().data;
    const outletB = (await call('POST', '/driver/outlets/resolve', driver.token, { name: 'Toko Revisi B ' + Date.now(), address: 'Jl. Outlet B No. 2', region_name: 'Lamongan Kota', confirm_new: true })).json().data;
    const created = await call('POST', '/driver/orders', driver.token, base({
      pickup: { outlet_id: outletA.id, outlet_name: outletA.name, address: 'Jl. Outlet A No. 1', purchase_amount: 20000 },
      extra_pickups: [{ outlet_id: outletB.id, outlet_name: outletB.name, address: 'Jl. Outlet B No. 2', purchase_amount: 15000 }, { address: 'Warung C, Jl. Baru No. 3', purchase_amount: 5000 }],
    }), idem());
    expect(created.statusCode).toBe(201);
    const data = created.json().data;
    expect(lineAmount(data.lines, 'EXTRA_STOP')).toBe(8000);
    expect(data.lines.filter((line: { code: string }) => line.code === 'PURCHASE')).toHaveLength(3);
    const [stored] = await resources.db.select().from(orders).where(eq(orders.id, data.id));
    expect(stored).toMatchObject({ subtotalAmount: 40000, source: 'DRIVER_SELF_INPUT' });
    expect(stored!.totalAmount).toBe(stored!.deliveryFeeAmount + stored!.additionalChargeAmount + 40000);
    expect((stored!.pickupSnapshot as { additional: unknown[] }).additional).toHaveLength(2);
    const items = await resources.db.select().from(orderItems).where(eq(orderItems.orderId, data.id));
    expect(items.map((item) => item.subtotal).sort((a, b) => a - b)).toEqual([5000, 15000, 20000]);
    expect(items.every((item) => item.productType === 'PURCHASE' && item.productId === null)).toBe(true);

    // An outlet id from another area (or a made-up one) is refused instead of silently stored.
    const stranger = await call('POST', '/driver/orders', driver.token, base({ extra_pickups: [{ outlet_id: '00000000-0000-4000-8000-000000000000', address: 'Jl. Hantu No. 9' }] }), idem());
    expect(stranger.statusCode).toBe(422);
  });

  it('validates an Ed Send item: the larger of the dimension and weight charge applies, oversize is refused, the photo is kept', async () => {
    const driver = await workingDriver();
    const quote = (check: Record<string, number>) => call('POST', '/driver/orders/quote', driver.token, quoteBody({ service_code: 'ED_SEND', item_check: check }));

    const small = await quote({ length_cm: 20, width_cm: 20, height_cm: 20, weight_kg: 2 });
    expect(small.statusCode).toBe(200);
    expect(lineAmount(small.json().data.lines, 'ITEM_SIZE')).toBeUndefined();
    // 40 x 30 x 60 / 6000 = 12 kg volumetric -> Rp5.000; real weight 22 kg -> Rp10.000; the larger wins.
    const heavy = await quote({ length_cm: 40, width_cm: 30, height_cm: 60, weight_kg: 22 });
    expect(lineAmount(heavy.json().data.lines, 'ITEM_SIZE')).toBe(10000);
    expect(heavy.json().data.item_size).toMatchObject({ volumetric_kg: 12, dimension_charge: 5000, weight_charge: 10000, basis: 'WEIGHT' });
    // Exactly at the top of the range still belongs to the last tier; anything above it is refused.
    expect(lineAmount((await quote({ length_cm: 10, width_cm: 10, height_cm: 10, weight_kg: 30 })).json().data.lines, 'ITEM_SIZE')).toBe(10000);
    const oversize = await quote({ length_cm: 60, width_cm: 60, height_cm: 60, weight_kg: 5 });
    expect(oversize.statusCode).toBe(422);
    expect(oversize.json().error.code).toBe('ITEM_TOO_LARGE');
    // The validation belongs to Ed Send only.
    expect((await call('POST', '/driver/orders/quote', driver.token, quoteBody({ item_check: { length_cm: 20, width_cm: 20, height_cm: 20, weight_kg: 2 } }))).statusCode).toBe(422);

    const created = await call('POST', '/driver/orders', driver.token, base({ service_code: 'ED_SEND', item_check: { photo: tinyJpeg(3), size_class: 'SEDANG', length_cm: 40, width_cm: 30, height_cm: 60, weight_kg: 22 } }), idem());
    expect(created.statusCode).toBe(201);
    expect(lineAmount(created.json().data.lines, 'ITEM_SIZE')).toBe(10000);
    const detail = (await call('GET', '/driver/orders/' + created.json().data.id, driver.token)).json().data;
    expect(detail.item_check).toMatchObject({ size_class: 'SEDANG', weight_kg: 22, volumetric_kg: 12, charge_amount: 10000 });
    expect((await call('GET', '/files/' + detail.item_check.photo_file_id, driver.token)).statusCode).toBe(200);
    const other = await workingDriver();
    expect((await call('GET', '/files/' + detail.item_check.photo_file_id, other.token)).statusCode).toBe(404);
    expect((await call('POST', '/driver/orders', driver.token, base({ item_check: { photo: tinyJpeg(3), size_class: 'KECIL', length_cm: 20, width_cm: 20, height_cm: 20, weight_kg: 2 } }), idem())).statusCode).toBe(400);
  });

  it('lets an Owner tune the Ed Send validation tiers', async () => {
    const list = await call('GET', '/admin/master/item-size-tiers', owner.token);
    expect(list.statusCode).toBe(200);
    expect(list.json().data.filter((tier: { kind: string }) => tier.kind === 'DIMENSION').length).toBeGreaterThanOrEqual(1);
    expect((await call('POST', '/admin/master/item-size-tiers', owner.token, { kind: 'WEIGHT', min_value: 5, max_value: 5, amount: 1000 }, idem())).statusCode).toBe(400);
    expect((await call('POST', '/admin/master/item-size-tiers', ops.token, { kind: 'WEIGHT', min_value: 1, max_value: 2, amount: 1000 }, idem())).statusCode).toBe(403);
    // An inactive tier is ignored by pricing, so this leaves the shared defaults untouched.
    const created = await call('POST', '/admin/master/item-size-tiers', owner.token, { kind: 'WEIGHT', min_value: 1, max_value: 2, amount: 1500 }, idem());
    expect(created.statusCode).toBe(201);
    const patched = await call('PATCH', '/admin/master/item-size-tiers/' + created.json().data.id, owner.token, { status: 'INACTIVE' });
    expect(patched.json().data).toMatchObject({ status: 'INACTIVE', amount: 1500 });
  });

  it('stops ON BID below the Rp8.500 minimum and takes an ON BID driver to BREAK when a posting reaches the limit', async () => {
    const blocked = await createDriver(resources.db, areaId, { balanceAmount: 8499 });
    await resources.db.insert(driverAttendance).values({ driverId: blocked.driverId, attendanceType: 'CHECK_IN', businessDate: today(), geofenceStatus: 'DISABLED' });
    const refused = await call('POST', '/driver/status', blocked.token, { bid_status: 'ON_BID', latitude: -7.12, longitude: 112.415 });
    expect(refused.statusCode).toBe(422);
    expect(refused.json().error.code).toBe('BALANCE_TOO_LOW');
    await resources.db.update(drivers).set({ balanceAmount: 8500 }).where(eq(drivers.id, blocked.driverId));
    expect((await call('POST', '/driver/status', blocked.token, { bid_status: 'ON_BID', latitude: -7.12, longitude: 112.415 })).statusCode).toBe(200);

    // A debit that lands on the limit takes the driver off the road at once, and the live board marks them.
    const [before] = await resources.db.select().from(drivers).where(eq(drivers.id, blocked.driverId));
    expect(before!.bidStatus).toBe('ON_BID');
    await resources.db.transaction((tx) => postEntry(tx, { driverId: blocked.driverId, type: 'ADJUSTMENT', amount: -1, businessDate: today(), description: 'Uji batas saldo' }));
    const [after] = await resources.db.select().from(drivers).where(eq(drivers.id, blocked.driverId));
    expect(after).toMatchObject({ balanceAmount: 8499, bidStatus: 'BREAK' });
    const live = (await call('GET', '/admin/operations/live?q=' + (await resources.db.select().from(drivers).where(eq(drivers.id, blocked.driverId)))[0]!.driverCode, ops.token)).json().data;
    expect(live.drivers.find((row: { id: string }) => row.id === blocked.driverId)).toMatchObject({ bid_status: 'BREAK', low_balance: true });
    // The wallet no longer calls this a "minus" balance, it is simply blocked.
    const wallet = (await call('GET', '/driver/wallet', blocked.token)).json().data;
    expect(wallet.blocked).toBe(true);
    // No top-up yet: whole-day OFF fees do not apply to this driver, and the wallet says so.
    expect(wallet.off_rules).toMatchObject({ charging_from: null });
  });

  it('stores the purple share of a check-in photo with the attendance record', async () => {
    const driver = await createDriver(resources.db, areaId, { balanceAmount: 500_000 });
    const response = await call('POST', '/driver/attendance', driver.token, { type: 'CHECK_IN', latitude: -7.12, longitude: 112.415, photo: tinyJpeg(9), dresscode_purple_percent: 55 }, idem());
    expect(response.statusCode).toBe(201);
    expect(response.json().data).toMatchObject({ type: 'CHECK_IN', dresscode_purple_percent: 55 });
    const [row] = await resources.db.select().from(driverAttendance).where(and(eq(driverAttendance.driverId, driver.driverId), eq(driverAttendance.attendanceType, 'CHECK_IN')));
    expect(row).toMatchObject({ dresscodePurplePercent: 55, dresscodeStatus: 'MEASURED' });
    expect((await call('POST', '/driver/attendance', (await createDriver(resources.db, areaId)).token, { type: 'CHECK_IN', latitude: -7.12, longitude: 112.415, photo: tinyJpeg(9), dresscode_purple_percent: 120 }, idem())).statusCode).toBe(400);
  });

  it('lets Admin re-measure stored check-in photos and updates the jacket percent', async () => {
    const driver = await createDriver(resources.db, areaId, { balanceAmount: 500_000 });
    expect((await call('POST', '/driver/attendance', driver.token, { type: 'CHECK_IN', latitude: -7.12, longitude: 112.415, photo: tinyJpeg(9), dresscode_purple_percent: 22 }, idem())).statusCode).toBe(201);
    const list = await call('GET', '/admin/attendance/jacket-remeasure', ops.token);
    expect(list.statusCode).toBe(200);
    const [row] = await resources.db.select().from(driverAttendance).where(and(eq(driverAttendance.driverId, driver.driverId), eq(driverAttendance.attendanceType, 'CHECK_IN')));
    expect(list.json().data.some((item: { id: string }) => item.id === row!.id)).toBe(true);
    // Hundreds of photos are read one after another, so files have their own budget instead of the session's 100 calls a minute (Cak Ed, 22 Des 2026).
    const photo = await call('GET', '/files/' + row!.photoAssetId, ops.token);
    expect(photo.statusCode).toBe(200);
    expect(photo.headers['x-ratelimit-limit']).toBe('300');
    const applied = await call('POST', '/admin/attendance/jacket-remeasure', ops.token, { items: [{ id: row!.id, percent: 58 }] });
    expect(applied.statusCode).toBe(200);
    expect(applied.json().data.updated).toBe(1);
    const [after] = await resources.db.select().from(driverAttendance).where(eq(driverAttendance.id, row!.id));
    expect(after).toMatchObject({ dresscodePurplePercent: 58, dresscodeStatus: 'MEASURED' });
    expect((await call('POST', '/admin/attendance/jacket-remeasure', ops.token, { items: [{ id: row!.id, percent: 140 }] })).statusCode).toBe(400);
    expect((await call('POST', '/admin/attendance/jacket-remeasure', driver.token, { items: [{ id: row!.id, percent: 58 }] })).statusCode).toBe(403);
  });

  it('attaches an optional picture to an announcement that every driver can read', async () => {
    const driver = await createDriver(resources.db, areaId);
    const plain = await call('POST', '/admin/announcements', owner.token, { title: 'Tanpa gambar', body: 'Info biasa.' });
    expect(plain.json().data.image_file_id).toBeNull();
    const withImage = await call('POST', '/admin/announcements', owner.token, { title: 'Dengan gambar ' + Date.now(), body: 'Lihat gambar.', image: tinyPng() });
    expect(withImage.statusCode).toBe(200);
    const fileId = withImage.json().data.image_file_id as string;
    expect(fileId).toBeTruthy();
    const listed = (await call('GET', '/driver/announcements', driver.token)).json().data as { id: string; image_file_id: string | null }[];
    expect(listed.find((row) => row.id === withImage.json().data.id)?.image_file_id).toBe(fileId);
    const file = await call('GET', '/files/' + fileId, driver.token);
    expect(file.statusCode).toBe(200);
    expect(file.headers['content-type']).toContain('image/png');
    const customer = await createCustomer(resources.db);
    expect((await call('GET', '/files/' + fileId, customer.token)).statusCode).toBe(404);
    expect((await call('POST', '/admin/announcements', owner.token, { title: 'Rusak', body: 'x', image: 'data:image/png;base64,AAAA' })).statusCode).toBe(400);
  });

  it('serves the QRIS the Owner uploads for driver top-ups', async () => {
    expect((await call('POST', '/admin/settings/qris', ops.token, { image: tinyPng() })).statusCode).toBe(403);
    const uploaded = await call('POST', '/admin/settings/qris', owner.token, { image: tinyPng() });
    expect(uploaded.statusCode).toBe(200);
    expect(uploaded.json().data.qris_url).toBe('/api/v1/public/branding/qris');
    const image = await call('GET', '/public/branding/qris', null);
    expect(image.statusCode).toBe(200);
    expect(image.headers['content-type']).toContain('image/png');
    expect((await call('GET', '/public/branding', null)).json().data.qris_url).toBe('/api/v1/public/branding/qris');
  });

  it('suggests customers from 4 digits of their WhatsApp number with their last destination', async () => {
    const driver = await createDriver(resources.db, areaId);
    // The search matches any 4 digits inside a number and shows only the 5 newest, and the database is shared with other
    // test files. Pick a number whose 4 searched digits no other customer has yet, so this one is always in the results.
    const { sql } = await import('drizzle-orm');
    const { customers } = await import('../src/db/schema.js');
    let distinct = '';
    for (let attempt = 0; attempt < 100 && !distinct; attempt += 1) {
      const candidate = '+6289' + String(Math.floor(Math.random() * 1e9)).padStart(9, '0');
      const probe = candidate.replace(/\D/g, '').slice(-6, -2);
      // A search starting with 0 is read as a local number (0812... becomes 62812...), so it would never match mid-number.
      if (probe.startsWith('0')) continue;
      const [taken] = await resources.db.select({ id: customers.id }).from(customers).where(sql`${customers.whatsappNumber} like ${'%' + probe + '%'}`).limit(1);
      if (!taken) distinct = candidate;
    }
    expect(distinct).not.toBe('');
    const customer = await createCustomer(resources.db, { whatsappNumber: distinct });
    const digits = customer.whatsappNumber.replace(/\D/g, '');
    const tail = digits.slice(-6, -2);
    expect((await call('GET', '/driver/customers/search?q=' + digits.slice(-3), driver.token)).json().data).toEqual([]);
    const hits = (await call('GET', '/driver/customers/search?q=' + tail, driver.token)).json().data as { whatsapp: string }[];
    expect(hits.map((row) => row.whatsapp)).toContain(customer.whatsappNumber);
    const local = '0' + digits.slice(2);
    expect((await call('GET', '/driver/customers/search?q=' + local, driver.token)).json().data.map((row: { whatsapp: string }) => row.whatsapp)).toContain(customer.whatsappNumber);
    expect((await call('GET', '/driver/customers/search?q=' + tail, null)).statusCode).toBe(401);
  });
});
