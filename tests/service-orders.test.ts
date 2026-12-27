import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { areas, drivers, orderOffers, orders, rewardRules, rewards, setupCharges } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import { LOYALTY_CODE } from '../src/modules/rewards/service.js';
import { authHeader, createActor, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, tinyJpeg, uniquePhone } from './helpers.js';

const databaseUrl = requireTestDatabase();
const regionName = 'Wilayah Layanan ' + Date.now();

describe.skipIf(!databaseUrl)('Customer service orders: Ed Bike, Ed Send, Ed Car', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let ops: { userId: string; token: string };
  let guest = '';

  const call = (method: 'GET' | 'POST', url: string, token: string | null, payload?: unknown, headers: Record<string, string> = {}) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...(token ? authHeader(token) : {}), ...headers, ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const bike = (extra: Record<string, unknown> = {}) => ({
    service_code: 'ED_BIKE', pickup: { address: 'Jl. Jemput No. 1 Lamongan' }, destination: { address: 'Jl. Tujuan No. 9 Lamongan', region_name: regionName }, payment_method: 'CASH_COD', ...extra,
  });

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    // The service-order area is "the first active area by code" (no Merchant to carry one), and the shared local test
    // database accumulates areas across runs — so price the region on whichever area the resolver will actually pick.
    const [area] = await resources.db.select({ id: areas.id }).from(areas).where(and(eq(areas.status, 'ACTIVE'), isNull(areas.deletedAt))).orderBy(asc(areas.code)).limit(1);
    await resources.db.insert(setupCharges).values({ areaId: area!.id, regionName, regionKey: regionKey(regionName), tariffType: 'LAMKOT', amount: 12000 });
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3019));
    ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops Admin Service Order');
    // /auth/guest is rate-limited to 10/min in every environment, so one shared token serves the whole file.
    guest = (await call('POST', '/auth/guest', null, { whatsapp_number: uniquePhone(), name: 'Pelanggan Layanan' })).json().data.session.access_token as string;
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('stores the map points of pickup and destination in the order snapshots, and rejects out-of-range points', async () => {
    const withPoints = bike({ pickup: { address: 'Jl. Jemput No. 1 Lamongan', latitude: -7.1194, longitude: 112.4094 }, destination: { address: 'Jl. Tujuan No. 9 Lamongan', region_name: regionName, latitude: -7.15, longitude: 112.45 } });
    const created = await call('POST', '/customer/service-orders', guest, withPoints, idem());
    expect(created.statusCode).toBe(201);
    const [stored] = await resources.db.select().from(orders).where(eq(orders.id, created.json().data.id));
    expect(stored!.pickupSnapshot).toMatchObject({ latitude: -7.1194, longitude: 112.4094 });
    expect(stored!.destinationSnapshot).toMatchObject({ latitude: -7.15, longitude: 112.45 });
    const bad = bike({ destination: { address: 'Jl. Tujuan No. 9 Lamongan', region_name: regionName, latitude: 123, longitude: 112.45 } });
    expect((await call('POST', '/customer/service-orders', guest, bad, idem())).statusCode).toBe(400);
  });

  it('orders from an outlet or store that is not registered: items become Barang lines, the outlet name rides on the pickup, an address or a map point is enough', async () => {
    const food = {
      service_code: 'ED_FOOD', outlet: { name: 'Warung Bu Tini Uji' }, items: [{ name: 'Nasi Pecel Telur', quantity: 2 }, { name: 'Es Teh Manis', quantity: 1, unit: 'Gelas' }],
      pickup: { latitude: -7.1194, longitude: 112.4094 }, destination: { address: 'Jl. Tujuan No. 9 Lamongan', region_name: regionName }, payment_method: 'CASH_COD',
    };
    const created = await call('POST', '/customer/service-orders', guest, food, idem());
    expect(created.statusCode).toBe(201);
    const [stored] = await resources.db.select().from(orders).where(eq(orders.id, created.json().data.id));
    expect(stored!.itemDescription).toBe('Nasi Pecel Telur — 2 Porsi\nEs Teh Manis — 1 Gelas');
    expect(stored!.pickupSnapshot).toMatchObject({ outlet_name: 'Warung Bu Tini Uji', latitude: -7.1194, longitude: 112.4094 });
    const shop = await call('POST', '/customer/service-orders', guest, { ...food, service_code: 'ED_SHOP', outlet: { name: 'Toko Sinar Jaya' }, items: [{ name: 'Beras', quantity: 1 }], pickup: { address: 'Jl. Dr. Wahidin 8 Lamongan' } }, idem());
    expect(shop.statusCode).toBe(201);
    const [shopStored] = await resources.db.select().from(orders).where(eq(orders.id, shop.json().data.id));
    expect(shopStored!.itemDescription).toBe('Beras — 1 Pcs');
    // Neither an address nor a point, no items, or an outlet on Ed Bike: all refused.
    expect((await call('POST', '/customer/service-orders', guest, { ...food, pickup: {} }, idem())).statusCode).toBe(400);
    expect((await call('POST', '/customer/service-orders', guest, { ...food, items: undefined }, idem())).statusCode).toBe(400);
    expect((await call('POST', '/customer/service-orders', guest, bike({ outlet: { name: 'Warung' } }), idem())).statusCode).toBe(400);
    expect((await call('POST', '/customer/service-orders', guest, bike({ pickup: {} }), idem())).statusCode).toBe(400);
  });

  it('searches the outlets that drivers entered, publicly and read-only, and lists the satuan', async () => {
    expect((await call('GET', '/marketplace/outlet-search?q=a', null)).statusCode).toBe(400);
    const found = await call('GET', '/marketplace/outlet-search?q=zzzz-tidak-ada&service=ED_FOOD', null);
    expect(found.statusCode).toBe(200);
    expect(found.json().data).toEqual([]);
    const units = await call('GET', '/marketplace/order-units?service=ED_SHOP', null);
    expect(units.statusCode).toBe(200);
    expect(units.json().data[0]).toBe('Pcs');
  });

  it('lists Desa/Kelurahan with their tariff types, LAMKOT regions first regardless of alphabet', async () => {
    const [area] = await resources.db.select({ id: areas.id }).from(areas).where(and(eq(areas.status, 'ACTIVE'), isNull(areas.deletedAt))).orderBy(asc(areas.code)).limit(1);
    const stamp = String(Date.now());
    const lamkotName = 'Zzz Lamkot ' + stamp; const otherName = 'Aaa Nonlamkot ' + stamp;
    await resources.db.insert(setupCharges).values([
      { areaId: area!.id, regionName: lamkotName, regionKey: regionKey(lamkotName), tariffType: 'LAMKOT', amount: 5000 },
      { areaId: area!.id, regionName: otherName, regionKey: regionKey(otherName), tariffType: 'NO_LAMKOT', amount: 8000 },
    ]);
    const detailed = await call('GET', '/marketplace/service-regions?detail=1', null);
    expect(detailed.statusCode).toBe(200);
    const list = detailed.json().data as { name: string; tariff_types: string[] }[];
    const lamkot = list.findIndex((row) => row.name === lamkotName);
    const other = list.findIndex((row) => row.name === otherName);
    expect(list[lamkot]!.tariff_types).toEqual(['LAMKOT']);
    expect(list[other]!.tariff_types).toEqual(['NO_LAMKOT']);
    expect(lamkot).toBeGreaterThanOrEqual(0);
    expect(lamkot).toBeLessThan(other);
    const flags = list.map((row) => row.tariff_types.includes('LAMKOT'));
    expect(flags.indexOf(false)).toBe(flags.lastIndexOf(true) + 1); // every LAMKOT region precedes every other
    // Without ?detail the endpoint keeps returning plain names.
    const plain = await call('GET', '/marketplace/service-regions', null);
    expect(typeof plain.json().data[0]).toBe('string');
  });

  it('lists priced regions and quotes each service publicly from the destination region alone', async () => {
    const regions = await call('GET', '/marketplace/service-regions', null);
    expect(regions.statusCode).toBe(200);
    expect(regions.json().data).toContain(regionName);

    for (const service_code of ['ED_BIKE', 'ED_SEND', 'ED_CAR']) {
      const quote = await call('POST', '/marketplace/service-quote', null, { service_code, destination_region: regionName });
      expect(quote.statusCode).toBe(200);
      const data = quote.json().data as { delivery_fee: number; additional_charge: number; total_amount: number };
      expect(data.delivery_fee).toBeGreaterThan(0);
      expect(data.total_amount).toBe(data.delivery_fee + data.additional_charge);
    }
    expect((await call('POST', '/marketplace/service-quote', null, { service_code: 'ED_BIKE', destination_region: 'Wilayah Tidak Ada ' + Date.now() })).statusCode).toBe(422);
    expect((await call('POST', '/marketplace/service-quote', null, { service_code: 'ED_ROBOT', destination_region: regionName })).statusCode).toBe(400);
  });

  it('creates an Ed Bike order at WAITING_ADMIN with no driver, priced to match its quote', async () => {
    const quote = (await call('POST', '/marketplace/service-quote', null, { service_code: 'ED_BIKE', destination_region: regionName })).json().data as { total_amount: number; delivery_fee: number };
    const created = await call('POST', '/customer/service-orders', guest, bike({ notes: 'Tunggu di depan gerbang' }), idem());
    expect(created.statusCode).toBe(201);
    expect(created.json().data).toMatchObject({ status: 'WAITING_ADMIN', total_amount: quote.total_amount, delivery_fee: quote.delivery_fee, scheduled_pickup_at: null });
    expect(created.json().data.portal_url).toMatch(/^\/portal\//);

    const [stored] = await resources.db.select().from(orders).where(eq(orders.id, created.json().data.id));
    expect(stored).toMatchObject({ source: 'CUSTOMER_PORTAL', status: 'WAITING_ADMIN', assignedDriverId: null, merchantBranchId: null, itemDescription: null, subtotalAmount: 0 });

    // No session at all is refused like every other customer write.
    expect((await call('POST', '/customer/service-orders', null, bike(), idem())).statusCode).toBe(401);
    // Bank transfer needs a proof photo, same as Marketplace checkout.
    expect((await call('POST', '/customer/service-orders', guest, bike({ payment_method: 'BANK_TRANSFER' }), idem())).statusCode).toBe(400);
    const transfer = await call('POST', '/customer/service-orders', guest, bike({ payment_method: 'BANK_TRANSFER', payment_proof: tinyJpeg() }), idem());
    expect(transfer.statusCode).toBe(201);
  });

  it('applies a claimed free-shipping reward to an Ed Bike order (Owner decision, 4 Okt 2026: the reward now reaches Marketplace/service orders too, not only Driver self-input)', async () => {
    const ownGuestRes = await call('POST', '/auth/guest', null, { whatsapp_number: uniquePhone(), name: 'Pelanggan Ed Bike Reward' });
    const ownGuest = ownGuestRes.json().data.session.access_token as string;
    const customerId = ownGuestRes.json().data.customer_id as string;
    const [rule] = await resources.db.select().from(rewardRules).where(eq(rewardRules.code, LOYALTY_CODE));
    await resources.db.insert(rewards).values({ customerId, ruleId: rule!.id, ruleSnapshot: { code: LOYALTY_CODE }, amount: 2000, status: 'CLAIMED', claimedAt: new Date() });

    const quote = (await call('POST', '/marketplace/service-quote', null, { service_code: 'ED_BIKE', destination_region: regionName })).json().data as { total_amount: number };
    const created = await call('POST', '/customer/service-orders', ownGuest, bike(), idem());
    expect(created.statusCode).toBe(201);
    expect(created.json().data.total_amount).toBe(quote.total_amount - 2000);
    expect(created.json().data.lines).toContainEqual(expect.objectContaining({ kind: 'DISCOUNT', code: 'REWARD', amount: 2000 }));
    const [spent] = await resources.db.select({ status: rewards.status }).from(rewards).where(eq(rewards.customerId, customerId));
    expect(spent?.status).toBe('REDEEMED');
  });

  it('accepts Ed Send without recipient or item detail, and stores them on the order when given', async () => {
    // Owner decision, 20 Okt 2026: recipient (and package detail) are optional for Ed Send.
    const base = bike({ service_code: 'ED_SEND' });
    expect((await call('POST', '/customer/service-orders', guest, base, idem())).statusCode).toBe(201);

    const created = await call('POST', '/customer/service-orders', guest, { ...base, item_description: 'Paket dokumen A4, ringan', recipient: { name: 'Bu Sari', whatsapp: '081234567890' } }, idem());
    expect(created.statusCode).toBe(201);
    expect(created.json().data).toMatchObject({ item_description: 'Paket dokumen A4, ringan' });
    const [stored] = await resources.db.select().from(orders).where(eq(orders.id, created.json().data.id));
    expect(stored!.destinationSnapshot).toMatchObject({ recipient_name: 'Bu Sari', recipient_whatsapp: '+6281234567890' });
    expect(stored!.notes).toContain('Bu Sari');

    // Recipient / item detail belong to Ed Send only.
    expect((await call('POST', '/customer/service-orders', guest, bike({ item_description: 'Tidak boleh' }), idem())).statusCode).toBe(400);
  });

  it('books Ed Car with a passenger count and an optional future pickup time that never changes the lifecycle', async () => {
    const base = bike({ service_code: 'ED_CAR' });
    expect((await call('POST', '/customer/service-orders', guest, base, idem())).statusCode).toBe(400);
    expect((await call('POST', '/customer/service-orders', guest, { ...base, passenger_count: 7 }, idem())).statusCode).toBe(400);

    const past = new Date(Date.now() - 3_600_000).toISOString();
    expect((await call('POST', '/customer/service-orders', guest, { ...base, passenger_count: 2, scheduled_pickup_at: past }, idem())).statusCode).toBe(400);
    const tooFar = new Date(Date.now() + 40 * 24 * 3_600_000).toISOString();
    expect((await call('POST', '/customer/service-orders', guest, { ...base, passenger_count: 2, scheduled_pickup_at: tooFar }, idem())).statusCode).toBe(400);

    const scheduledAt = new Date(Date.now() + 26 * 3_600_000).toISOString();
    const booked = await call('POST', '/customer/service-orders', guest, { ...base, passenger_count: 3, scheduled_pickup_at: scheduledAt }, idem());
    expect(booked.statusCode).toBe(201);
    expect(booked.json().data.status).toBe('WAITING_ADMIN');
    expect(new Date(booked.json().data.scheduled_pickup_at).toISOString()).toBe(scheduledAt);
    expect(booked.json().data.item_description).toBe('3 penumpang');

    // Admin sees the requested time on the order detail and the order remains an ordinary assignable one.
    const detail = await call('GET', '/admin/orders/' + booked.json().data.id, ops.token);
    expect(detail.statusCode).toBe(200);
    expect(new Date(detail.json().data.scheduled_pickup_at).toISOString()).toBe(scheduledAt);

    const portal = await call('GET', '/public/orders/' + (booked.json().data.portal_url as string).replace('/portal/', ''), null);
    expect(portal.statusCode).toBe(200);
    expect(new Date(portal.json().data.scheduled_pickup_at).toISOString()).toBe(scheduledAt);

    // Without a schedule the field stays null; on another service it is refused.
    const asap = await call('POST', '/customer/service-orders', guest, { ...base, passenger_count: 1 }, idem());
    expect(asap.json().data.scheduled_pickup_at).toBeNull();
    expect((await call('POST', '/customer/service-orders', guest, bike({ scheduled_pickup_at: scheduledAt }), idem())).statusCode).toBe(400);
  });

  it('lets the customer pick an ON BID driver (who gets the offer at once), but not for a scheduled order', async () => {
    const [area] = await resources.db.select({ id: areas.id }).from(areas).where(and(eq(areas.status, 'ACTIVE'), isNull(areas.deletedAt))).orderBy(asc(areas.code)).limit(1);
    const driver = await createDriver(resources.db, area!.id, { username: 'Ojek' + Date.now().toString(36), bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    const list = await call('POST', '/marketplace/drivers', null, { service_code: 'ED_BIKE', destination_region: regionName });
    expect(list.statusCode).toBe(200);
    expect((list.json().data as { drivers: { id: string }[] }).drivers.map((row) => row.id)).toContain(driver.driverId);
    expect((await call('POST', '/marketplace/drivers', null, { destination_region: regionName })).statusCode).toBe(400);

    const created = await call('POST', '/customer/service-orders', guest, bike({ requested_driver_id: driver.driverId }), idem());
    expect(created.statusCode).toBe(201);
    expect(created.json().data).toMatchObject({ request_offer: 'SENT' });
    const [offer] = await resources.db.select().from(orderOffers).where(eq(orderOffers.orderId, created.json().data.id));
    expect(offer).toMatchObject({ driverId: driver.driverId, tier: 'REQUEST', status: 'PENDING' });
    // Leave the shared service area as it was: no pending offer and no ON BID driver.
    await resources.db.update(orderOffers).set({ status: 'DECLINED' }).where(eq(orderOffers.id, offer!.id));
    await resources.db.update(drivers).set({ bidStatus: 'OFF_BID', currentOperationalState: null }).where(eq(drivers.id, driver.driverId));

    const later = bike({ service_code: 'ED_CAR', passenger_count: 1, scheduled_pickup_at: new Date(Date.now() + 86_400_000).toISOString(), requested_driver_id: driver.driverId });
    expect((await call('POST', '/customer/service-orders', guest, later, idem())).statusCode).toBe(400);
  });
});
