import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { areas, orders, regionBoundaries, setupCharges } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import { authHeader, createActor, createCustomer, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, uniquePhone } from './helpers.js';

const databaseUrl = requireTestDatabase();
const regionName = 'Wilayah Notifikasi ' + Date.now();

describe.skipIf(!databaseUrl)('Admin: manual order, notification feed and global search', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let ops: { userId: string; token: string };
  let finance: { userId: string; token: string };
  let guest = '';

  const call = (method: 'GET' | 'POST', url: string, token: string | null, payload?: unknown, headers: Record<string, string> = {}) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...(token ? authHeader(token) : {}), ...headers, ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const manual = (over: Record<string, unknown> = {}) => ({
    service_code: 'ED_FOOD', customer_name: 'Bu Admin Sari', customer_whatsapp: uniquePhone(), pickup: { address: 'Rm Padang Simpang Ampek Lamongan' },
    destination: { address: 'Jl. Tujuan Manual No. 7 Lamongan', region_name: regionName }, payment_method: 'CASH_COD', ...over,
  });

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    // Service orders price on the first active area by code, so give the test region to that one.
    const [area] = await resources.db.select({ id: areas.id }).from(areas).where(and(eq(areas.status, 'ACTIVE'), isNull(areas.deletedAt))).orderBy(asc(areas.code)).limit(1);
    await resources.db.insert(setupCharges).values({ areaId: area!.id, regionName, regionKey: regionKey(regionName), tariffType: 'LAMKOT', amount: 12000 });
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3022));
    ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops Feed');
    finance = await createActor(resources.db, 'FINANCE_ADMIN', 'Finance Feed');
    guest = (await call('POST', '/auth/guest', null, { whatsapp_number: uniquePhone(), name: 'Pelanggan Feed' })).json().data.session.access_token as string;
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('prices and stores an Order Manual that buys at several places', async () => {
    const order = { extra_pickups: [{ address: 'Alfamart' }, { outlet_name: 'Joya Plastik', address: 'Joya Plastik' }] };
    const one = (await call('POST', '/admin/orders/quote', ops.token, { service_code: 'ED_SHOP', destination_region: regionName })).json().data;
    const quote = (await call('POST', '/admin/orders/quote', ops.token, { service_code: 'ED_SHOP', destination_region: regionName, extra_pickups: [{}, {}] })).json().data;
    expect(quote.total_amount).toBeGreaterThan(one.total_amount);
    const created = await call('POST', '/admin/orders', ops.token, manual({ service_code: 'ED_SHOP', item_description: 'Alfamart:\n- madu', ...order }), idem());
    expect(created.statusCode, created.body).toBe(201);
    const data = created.json().data;
    expect(data.total_amount).toBe(quote.total_amount);
    const [stored] = await resources.db.select().from(orders).where(eq(orders.id, data.id));
    const extra = (stored!.pickupSnapshot as { additional: { address: string; stop_amount: number }[] }).additional;
    expect(extra.map((place) => place.address)).toEqual(['Alfamart', 'Joya Plastik']);
    expect(extra.every((place) => place.stop_amount > 0)).toBe(true);
    const send = await call('POST', '/admin/orders', ops.token, manual({ service_code: 'ED_SEND', item_description: 'Paket', ...order }), idem());
    expect(send.statusCode).toBe(400);
  });

  it('lets Admin Operasional key in an order that starts at WAITING_ADMIN, priced from the destination region', async () => {
    const quote = await call('POST', '/admin/orders/quote', ops.token, { service_code: 'ED_FOOD', destination_region: regionName, purchase_amount: 35000 });
    expect(quote.statusCode).toBe(200);
    const created = await call('POST', '/admin/orders', ops.token, manual({ purchase_amount: 35000, notes: 'Tanpa sambal' }), idem());
    expect(created.statusCode).toBe(201);
    const data = created.json().data;
    expect(data).toMatchObject({ status: 'WAITING_ADMIN', total_amount: quote.json().data.total_amount });
    expect(data.portal_url).toMatch(/^\/portal\//);
    expect(data.lines.some((line: { code: string; amount: number }) => line.code === 'PURCHASE' && line.amount === 35000)).toBe(true);
    const [stored] = await resources.db.select().from(orders).where(eq(orders.id, data.id));
    expect(stored).toMatchObject({ source: 'ADMIN_INPUT', assignedDriverId: null, subtotalAmount: 35000 });

    const send = await call('POST', '/admin/orders', ops.token, manual({ service_code: 'ED_SEND', item_description: 'Paket dokumen', recipient: { name: 'Pak Budi', whatsapp: '081234500011' } }), idem());
    expect(send.statusCode).toBe(201);
    expect(send.json().data.notes).toContain('Pak Budi');
  });

  it('Peta Region tahap B: the destination point is kept with the order and tells which region the map puts it in', async () => {
    const [area] = await resources.db.select({ id: areas.id }).from(areas).where(and(eq(areas.status, 'ACTIVE'), isNull(areas.deletedAt))).orderBy(asc(areas.code)).limit(1);
    const square = { type: 'Polygon' as const, coordinates: [[[100.10, -1.10], [100.11, -1.10], [100.11, -1.09], [100.10, -1.09], [100.10, -1.10]] as [number, number][]] };
    const [boundary] = await resources.db.insert(regionBoundaries).values({ areaId: area!.id, regionKey: regionKey(regionName), regionName, geometry: square, minLng: 100.10, minLat: -1.10, maxLng: 100.11, maxLat: -1.09, status: 'ACTIVE', source: 'MANUAL', matchType: 'MANUAL', confidence: 100 }).returning();
    try {
      const inside = await call('POST', '/admin/orders', ops.token, manual({ destination: { address: 'Jl. Titik Peta No. 1', region_name: regionName, latitude: -1.095, longitude: 100.105 } }), idem());
      expect(inside.statusCode, inside.body).toBe(201);
      const [stored] = await resources.db.select().from(orders).where(eq(orders.id, inside.json().data.id));
      expect(stored!.destinationSnapshot).toMatchObject({ latitude: -1.095, longitude: 100.105, map_region: regionName, region_source: 'MAP' });
      const outside = await call('POST', '/admin/orders', ops.token, manual({ destination: { address: 'Jl. Titik Peta No. 2', region_name: regionName, latitude: -1.5, longitude: 100.5 } }), idem());
      const [kept] = await resources.db.select().from(orders).where(eq(orders.id, outside.json().data.id));
      expect(kept!.destinationSnapshot).toMatchObject({ map_region: null, region_source: 'MANUAL' });
      expect((await call('POST', '/admin/orders', ops.token, manual({ destination: { address: 'Jl. Titik Peta No. 3', region_name: regionName, latitude: -1.5 } }), idem())).statusCode).toBe(400);
    } finally { await resources.db.delete(regionBoundaries).where(eq(regionBoundaries.id, boundary!.id)); }
  });

  it('validates the manual order and keeps it behind the Admin permission', async () => {
    expect((await call('POST', '/admin/orders', ops.token, manual({ service_code: 'ED_SEND' }), idem())).statusCode).toBe(400);
    expect((await call('POST', '/admin/orders', ops.token, manual({ service_code: 'ED_CAR' }), idem())).statusCode).toBe(400);
    expect((await call('POST', '/admin/orders', ops.token, manual({ service_code: 'ED_BIKE', purchase_amount: 1000 }), idem())).statusCode).toBe(400);
    expect((await call('POST', '/admin/orders', ops.token, manual({ destination: { address: 'Jl. Tak Dikenal 1', region_name: 'Wilayah Tak Ada ' + Date.now() } }), idem())).statusCode).toBe(422);
    expect((await call('POST', '/admin/orders', ops.token, manual())).statusCode).toBe(400);
    expect((await call('POST', '/admin/orders', finance.token, manual(), idem())).statusCode).toBe(403);
    const driver = await createDriver(resources.db, (await resources.db.select({ id: areas.id }).from(areas).limit(1))[0]!.id);
    expect((await call('POST', '/admin/orders', driver.token, manual(), idem())).statusCode).toBe(403);
    expect((await call('POST', '/admin/orders/quote', finance.token, { service_code: 'ED_FOOD', destination_region: regionName })).statusCode).toBe(403);
  });

  it('feeds the bell with what Customers just did, and unread resets only for the admin who opened it', async () => {
    const order = await call('POST', '/customer/service-orders', guest, { service_code: 'ED_BIKE', pickup: { address: 'Jl. Jemput Feed No. 1' }, destination: { address: 'Jl. Tujuan Feed No. 2', region_name: regionName }, payment_method: 'CASH_COD' }, idem());
    expect(order.statusCode).toBe(201);
    const code = order.json().data.order_code as string;

    const feed = (await call('GET', '/admin/feed', ops.token)).json().data;
    const item = feed.items.find((row: { path: string }) => row.path === '/order?q=' + code);
    expect(item).toMatchObject({ source: 'CUSTOMER', kind: 'order.created', unread: true });
    expect(feed.unread).toBeGreaterThan(0);
    // Orders keyed in by an admin are not "news" for the admins, so they never appear as customer activity.
    expect(feed.items.some((row: { title: string; body: string }) => row.title === 'Order baru dari pelanggan' && row.body.includes('Bu Admin Sari'))).toBe(false);

    expect((await call('POST', '/admin/feed/seen', ops.token, {})).statusCode).toBe(200);
    const after = (await call('GET', '/admin/feed', ops.token)).json().data;
    expect(after.unread).toBe(0);
    expect(after.items.find((row: { path: string }) => row.path === '/order?q=' + code).unread).toBe(false);
    // Another admin still has it unread.
    expect((await call('GET', '/admin/feed', finance.token)).json().data.items.find((row: { path: string }) => row.path === '/order?q=' + code).unread).toBe(true);
    const driver = await createDriver(resources.db, (await resources.db.select({ id: areas.id }).from(areas).limit(1))[0]!.id);
    expect((await call('GET', '/admin/feed', driver.token)).statusCode).toBe(403);
  });

  it('searches orders, customers and drivers within the caller\'s permissions', async () => {
    const customer = await createCustomer(resources.db, { name: 'Pak Pencarian ' + Date.now() });
    const driver = await createDriver(resources.db, (await resources.db.select({ id: areas.id }).from(areas).limit(1))[0]!.id);
    const [driverRow] = await resources.db.query.drivers.findMany({ where: (table, { eq: same }) => same(table.id, driver.driverId), limit: 1 });

    const byCustomer = (await call('GET', '/admin/search?q=' + encodeURIComponent(customer.whatsappNumber.slice(-8)), ops.token)).json().data as { type: string; title: string }[];
    expect(byCustomer.some((row) => row.type === 'customer' && row.title === customer.whatsappNumber ? true : row.type === 'customer' && row.title.startsWith('Pak Pencarian'))).toBe(true);
    const byDriver = (await call('GET', '/admin/search?q=' + driverRow!.driverCode, ops.token)).json().data as { type: string; detail: string }[];
    expect(byDriver.some((row) => row.type === 'driver' && row.detail.startsWith(driverRow!.driverCode))).toBe(true);
    const byOrder = (await call('GET', '/admin/search?q=CED-', ops.token)).json().data as { type: string }[];
    expect(byOrder.some((row) => row.type === 'order')).toBe(true);
    expect((await call('GET', '/admin/search?q=a', ops.token)).json().data).toEqual([]);
    expect((await call('GET', '/admin/search?q=CED-', driver.token)).statusCode).toBe(403);
  });

  it('turns a pasted WhatsApp chat into a draft for Admin without creating any order (AC-OPS-009)', async () => {
    const before = (await resources.db.select({ id: orders.id }).from(orders)).length;
    expect((await call('GET', '/admin/order-parser', ops.token)).json().data).toEqual({ enabled: true });
    const chat = 'Kak tolong antar makanan ke ' + regionName + ' ya, bayar cod. WA 081234500077';
    const parsed = await call('POST', '/admin/orders/parse', ops.token, { text: chat });
    expect(parsed.statusCode).toBe(200);
    const draft = parsed.json().data;
    expect(draft.destination.region_name).toBe(regionName);
    expect(draft.payment_method).toBe('CASH_COD');
    expect(draft.customer_whatsapp).toBe('+6281234500077');
    // What the AI could not tell is spelled out, not guessed.
    expect(draft.missing_fields).toEqual(expect.arrayContaining(['Alamat tujuan']));
    expect(draft.assumptions).toEqual([]);
    expect(Array.isArray(draft.warnings)).toBe(true);
    // Only a human confirmation (POST /admin/orders) creates the official order.
    expect((await resources.db.select({ id: orders.id }).from(orders)).length).toBe(before);
    // Pasting is limited to roles that may key in orders.
    expect((await call('POST', '/admin/orders/parse', finance.token, { text: chat })).statusCode).toBe(403);
    expect((await call('GET', '/admin/order-parser', finance.token)).statusCode).toBe(403);
    expect((await call('POST', '/admin/orders/parse', ops.token, { text: 'pendek' })).statusCode).toBe(400);
  });
});
