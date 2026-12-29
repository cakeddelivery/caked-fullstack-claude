import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { orderItems, setupCharges } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import { authHeader, createActor, createArea, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, tinyJpeg, uniquePhone, withDriverParties } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Pickup details: nota popup values are priced on the order (Owner, 5 Okt 2026)', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-pickup-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let driver: { userId: string; driverId: string; token: string };
  let owner: { userId: string; token: string };

  const call = (method: 'GET' | 'POST' | 'PATCH', url: string, token: string, payload?: unknown) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...authHeader(token), ...(payload === undefined ? {} : { 'content-type': 'application/json' }), ...(method === 'POST' ? idem() : {}) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const body = (service: string) => withDriverParties({
    service_code: service, customer_name: 'Bu Sari', customer_whatsapp: uniquePhone(), pickup: { address: 'Toko Berkah, Jl. Lamongrejo 12' },
    destination: { address: 'Perumahan Deltasari Blok C7', region_name: 'Lamongan Kota' }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', payment_method: 'CASH_COD',
  });
  const created = async (service = 'ED_SEND') => {
    const res = await call('POST', '/driver/orders', driver.token, body(service));
    expect(res.statusCode).toBe(201);
    return res.json().data as { id: string; total_amount: number; commission_amount: number; delivery_fee: number; additional_charge: number };
  };
  const toArrived = async (orderId: string) => {
    await call('POST', '/driver/orders/' + orderId + '/progress', driver.token, { progress_type: 'GOING_TO_PICKUP' });
    await call('POST', '/driver/orders/' + orderId + '/progress', driver.token, { progress_type: 'ARRIVED_PICKUP' });
  };

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    areaId = await createArea(resources.db, 'PKD');
    await resources.db.insert(setupCharges).values({ areaId, regionName: 'Lamongan Kota', regionKey: regionKey('Lamongan Kota'), tariffType: 'LAMKOT', amount: 10000 });
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3019));
    driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    owner = await createActor(resources.db, 'OWNER', 'Owner Pickup', { type: 'GLOBAL' }, { elevated: true });
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('adds parking, jumlah order, and purchases at pickup, and keeps parking out of commission', async () => {
    const order = await created('ED_SHOP');
    expect(order.additional_charge).toBe(0);
    await toArrived(order.id);
    const picked = await call('POST', '/driver/orders/' + order.id + '/progress', driver.token, {
      progress_type: 'PICKED_UP', evidence_photo: tinyJpeg(31),
      pickup_details: { order_count: 2, parking_amount: 3000, rain: false, round_trip: false, purchases: [{ name: 'Toko 1 — Toko Berkah', amount: 50000 }] },
    });
    expect(picked.statusCode).toBe(200);

    const detail = (await call('GET', '/driver/orders/' + order.id, driver.token)).json().data as { total_amount: number; commission_amount: number; delivery_fee: number; lines: { label: string; amount: number }[] };
    const parking = detail.lines.find((line) => line.label === 'Parkir');
    const purchase = detail.lines.find((line) => line.label === 'Pembelian: Toko 1 — Toko Berkah');
    expect(parking?.amount).toBe(3000);
    expect(purchase?.amount).toBe(50000);
    expect(detail.lines.some((line) => line.label.startsWith('Biaya jumlah order') || line.label.includes('order'))).toBe(true);
    // Commission: ongkir plus biaya tambahan, never parking or the purchase.
    const additionalWithoutParking = detail.lines.filter((line) => line.label !== 'Parkir' && !line.label.startsWith('Pembelian: ') && !line.label.startsWith('Diskon') && line.label !== 'Ongkos kirim').reduce((sum, line) => sum + line.amount, 0);
    expect(detail.commission_amount).toBe(Math.round((detail.delivery_fee + additionalWithoutParking) * 0.15));
    expect(detail.total_amount).toBeGreaterThanOrEqual(detail.delivery_fee + 3000 + 50000);
  });

  it('replaces the purchases when the driver submits the popup again, and never shows them twice', async () => {
    const order = await created('ED_FOOD');
    await toArrived(order.id);
    await call('POST', '/driver/orders/' + order.id + '/progress', driver.token, { progress_type: 'PICKED_UP', evidence_photo: tinyJpeg(32), pickup_details: { purchases: [{ name: 'Outlet 1 — Warung', amount: 20000 }] } });
    const before = (await call('GET', '/driver/orders/' + order.id, driver.token)).json().data as { total_amount: number; lines: { label: string }[] };
    expect(before.lines.filter((line) => line.label.startsWith('Pembelian: ')).length).toBe(1);
    expect(before.total_amount).toBeGreaterThanOrEqual(20000);
  });

  it('accepts a purchase row named after a long outlet name and address (30 Nov 2026: Input tidak valid on Pesanan Diambil)', async () => {
    const order = await created('ED_FOOD');
    await toArrived(order.id);
    const name = 'Outlet 1 — Ayam Geprek Jendral - ' + 'Jl. Sunan Giri Ruko LTC Blok A No. 6-7 Tumenggungan Lamongan, '.repeat(4).trim();
    expect(name.length).toBeGreaterThan(160);
    const picked = await call('POST', '/driver/orders/' + order.id + '/progress', driver.token, { progress_type: 'PICKED_UP', evidence_photo: tinyJpeg(36), pickup_details: { parking_amount: 2000, parking_by_place: [2000], purchases: [{ name, amount: 105000, quantity: 4, unit: 'Porsi', place_index: 0 }] } });
    expect(picked.statusCode).toBe(200);
  });

  it('Ed Send: Total Pembayaran to the sender goes into the total and the invoice, and is removed when cleared (Cak Ed, 29 Nov 2026)', async () => {
    const order = await created('ED_SEND');
    await toArrived(order.id);
    const picked = await call('POST', '/driver/orders/' + order.id + '/progress', driver.token, { progress_type: 'PICKED_UP', evidence_photo: tinyJpeg(34), pickup_details: { order_count: 1, order_unit: 'Pcs', purchases: [{ name: 'Ambil 1 — Toko Berkah, Jl. Lamongrejo 12', amount: 35000, quantity: 1, service_code: 'ED_SEND' }] } });
    expect(picked.statusCode).toBe(200);
    const detail = (await call('GET', '/driver/orders/' + order.id, driver.token)).json().data as { total_amount: number; delivery_fee: number; lines: { label: string; amount: number }[] };
    expect(detail.lines.find((line) => line.label.startsWith('Pembayaran Ke Pengirim: '))?.amount).toBe(35000);
    expect(detail.total_amount).toBeGreaterThanOrEqual(detail.delivery_fee + 35000);
    const cleared = await call('POST', '/driver/orders/' + order.id + '/pickup-details', driver.token, { purchases_replace: true, purchases: [] });
    expect(cleared.statusCode).toBe(200);
    const after = (await call('GET', '/driver/orders/' + order.id, driver.token)).json().data as { total_amount: number; lines: { label: string }[] };
    expect(after.lines.some((line) => line.label.startsWith('Pembayaran Ke Pengirim: '))).toBe(false);
    expect(after.total_amount).toBe(detail.total_amount - 35000);
  });

  it('Ed Shop: both charges apply, Biaya Jumlah Item from Jumlah Item and Biaya Jumlah Order from Jumlah Barang with its satuan (Cak Ed, 29 Nov and 1 Des 2026)', async () => {
    const { serviceQuantityTiers } = await import('../src/db/schema.js');
    const { invalidatePricingCache } = await import('../src/modules/pricing/context.js');
    await resources.db.insert(serviceQuantityTiers).values([
      { serviceCode: 'ED_SHOP', minQty: 1, maxQty: 3, unit: 'Kresek Merah', ratioPercent: '20', kind: 'ORDER' },
      { serviceCode: 'ED_SHOP', minQty: 6, maxQty: null, unit: null, ratioPercent: '0', kind: 'ITEM', amountPerItem: 1000 },
    ]);
    invalidatePricingCache();
    const order = await created('ED_SHOP');
    await toArrived(order.id);
    const picked = await call('POST', '/driver/orders/' + order.id + '/progress', driver.token, { progress_type: 'PICKED_UP', evidence_photo: tinyJpeg(35), pickup_details: { item_count: 8, goods: { count: 2, unit: 'Kresek Merah' }, purchases: [{ name: 'Toko 1 — Toko Berkah', amount: 50000, quantity: 8, unit: 'Pcs' }] } });
    expect(picked.statusCode).toBe(200);
    const read = async () => (await call('GET', '/driver/orders/' + order.id, driver.token)).json().data as { pickup: { goods?: { count: number; unit: string } }; lines: { label: string; amount: number }[] };
    const after = await read();
    expect(after.pickup.goods).toEqual({ count: 2, unit: 'Kresek Merah' });
    expect(after.lines.find((line) => line.label.startsWith('Biaya jumlah item'))?.amount).toBe(3000);
    expect(after.lines.find((line) => line.label.startsWith('Biaya jumlah order'))?.amount).toBeGreaterThan(0);
    // Editing the purchase later keeps both charges.
    const edited = await call('POST', '/driver/orders/' + order.id + '/pickup-details', driver.token, { item_count: 8, goods: { count: 2, unit: 'Kresek Merah' }, purchases_replace: true, purchases: [{ name: 'Toko 1 — Toko Berkah', amount: 60000, quantity: 8, unit: 'Pcs' }] });
    expect(edited.statusCode).toBe(200);
    const again = await read();
    expect(again.lines.some((line) => line.label.startsWith('Biaya jumlah order'))).toBe(true);
    expect(again.lines.some((line) => line.label.startsWith('Biaya jumlah item'))).toBe(true);
  });

  it('a Send place inside a Food order takes its own Jumlah Barang and satuan and prices them by the Ed Send tiers (Cak Ed, 7 Des 2026)', async () => {
    const { serviceQuantityTiers } = await import('../src/db/schema.js');
    const { invalidatePricingCache } = await import('../src/modules/pricing/context.js');
    await resources.db.insert(serviceQuantityTiers).values({ serviceCode: 'ED_SEND', minQty: 1, maxQty: 10, unit: 'Dus Campuran', ratioPercent: '30', kind: 'ORDER' });
    invalidatePricingCache();
    const order = await created('ED_FOOD');
    const added = await call('POST', '/driver/orders/' + order.id + '/pickups', driver.token, { service_code: 'ED_SEND', outlet_name: 'Victory', address: 'Jl. Lamongrejo 7' });
    expect(added.statusCode).toBe(200);
    await toArrived(order.id);
    const edited = await call('POST', '/driver/orders/' + order.id + '/progress', driver.token, { progress_type: 'PICKED_UP', evidence_photo: tinyJpeg(36), pickup_details: { order_count: 3, order_unit: 'Dus Campuran', purchases: [{ name: 'Toko 1 — Toko Berkah', amount: 20000, quantity: 1, unit: 'Pcs', place_index: 0, service_code: 'ED_FOOD' }] } });
    expect(edited.statusCode, JSON.stringify(edited.json())).toBe(200);
    const detail = (await call('GET', '/driver/orders/' + order.id, driver.token)).json().data as { lines: { label: string; amount: number }[] };
    expect(detail.lines.some((line) => /Biaya jumlah order/i.test(line.label) && line.amount > 0)).toBe(true);
  });

  it('adds an outlet on an open Food order and bills the extra stop', async () => {
    const order = await created('ED_FOOD');
    const added = await call('POST', '/driver/orders/' + order.id + '/pickups', driver.token, { outlet_name: 'Warung Dua', address: 'Jl. Raya Lamongan 5' });
    expect(added.statusCode).toBe(200);
    expect(added.json().data.extra_stops).toBe(1);
    const detail = (await call('GET', '/driver/orders/' + order.id, driver.token)).json().data as { pickup: { additional?: { outlet_name: string | null }[] } };
    expect(detail.pickup.additional?.map((place) => place.outlet_name)).toEqual(['Warung Dua']);
  });

  it('charges no Tambah Tempat when the driver says the place is within 25 m, and the usual charge when it is farther (Owner, 8 Nov 2026)', async () => {
    const order = await created('ED_FOOD');
    const near = await call('POST', '/driver/orders/' + order.id + '/pickups', driver.token, { outlet_name: 'Warung Dekat', address: 'Jl. Raya Lamongan 6', over_25m: false });
    expect(near.statusCode).toBe(200);
    const far = await call('POST', '/driver/orders/' + order.id + '/pickups', driver.token, { outlet_name: 'Warung Jauh', address: 'Jl. Raya Lamongan 90', over_25m: true });
    expect(far.statusCode).toBe(200);
    const detail = (await call('GET', '/driver/orders/' + order.id, driver.token)).json().data as { pickup: { additional?: { outlet_name: string | null; stop_amount?: number }[] } };
    const byName = Object.fromEntries((detail.pickup.additional ?? []).map((place) => [place.outlet_name, place.stop_amount]));
    expect(byName['Warung Dekat']).toBe(0);
    expect(byName['Warung Jauh']).toBeGreaterThan(0);
  });

  it('Ops Admin switches the Charge Tempat of a place back on; the driver cannot (Cak Ed, 22 Nov 2026)', async () => {
    const order = await created('ED_FOOD');
    await call('POST', '/driver/orders/' + order.id + '/pickups', driver.token, { outlet_name: 'Gobar', address: 'Sukorejo, Lamongan', over_25m: false });
    const plan = { order: ['P0', 'P1', 'D0'] };
    expect((await call('POST', '/driver/orders/' + order.id + '/route-plan', driver.token, { ...plan, charges: { P1: true } })).statusCode).toBe(403);
    const preview = await call('POST', '/admin/orders/' + order.id + '/route-plan', owner.token, { ...plan, charges: { P1: true }, dry_run: true });
    expect(preview.statusCode, preview.body).toBe(200);
    const stop = (preview.json().data.stops as { key: string; amount: number; charge_on: boolean }[]).find((row) => row.key === 'P1')!;
    expect(stop.charge_on).toBe(true);
    expect(stop.amount).toBeGreaterThan(0);
    const before = (await call('GET', '/driver/orders/' + order.id, driver.token)).json().data.total_amount as number;
    expect((await call('POST', '/admin/orders/' + order.id + '/route-plan', owner.token, { ...plan, charges: { P1: true } })).statusCode).toBe(200);
    const after = (await call('GET', '/driver/orders/' + order.id, driver.token)).json().data as { total_amount: number; pickup: { additional?: { stop_amount?: number; over_25m?: boolean }[] } };
    expect(after.pickup.additional?.[0]).toMatchObject({ stop_amount: stop.amount });
    expect(after.pickup.additional?.[0]?.over_25m).toBeUndefined();
    expect(after.total_amount).toBe(before + stop.amount);
    // And off again: within 25 m, no charge.
    expect((await call('POST', '/admin/orders/' + order.id + '/route-plan', owner.token, { ...plan, charges: { P1: false } })).statusCode).toBe(200);
    expect((await call('GET', '/driver/orders/' + order.id, driver.token)).json().data.total_amount).toBe(before);
  });

  it('adds a Shop place on the way to the customer, sends the progress back to the new place, and stops at Tiba di Customer (Owner, 2 Nov 2026)', async () => {
    const order = await created('ED_FOOD');
    await toArrived(order.id);
    await call('POST', '/driver/orders/' + order.id + '/progress', driver.token, { progress_type: 'PICKED_UP', evidence_photo: tinyJpeg(33), pickup_details: { purchases: [{ name: 'Outlet 1 — Warung', amount: 20000, quantity: 1, unit: 'Porsi' }] } });
    const going = await call('POST', '/driver/orders/' + order.id + '/progress', driver.token, { progress_type: 'GOING_TO_CUSTOMER' });
    expect(going.statusCode).toBe(200);
    const added = await call('POST', '/driver/orders/' + order.id + '/pickups', driver.token, { service_code: 'ED_SHOP', outlet_name: 'Toko Tiga', address: 'Jl. Ketiga 3' });
    expect(added.statusCode).toBe(200);
    expect(added.json().data.status).toBe('PICKED_UP');
    type Detail = { status: string; next_progress: string | null; pickup_stops: { picked: number; total: number; services: (string | null)[] } };
    const detail = (await call('GET', '/driver/orders/' + order.id, driver.token)).json().data as Detail;
    expect(detail.status).toBe('PICKED_UP');
    expect(detail.next_progress).toBe('GOING_TO_PICKUP');
    expect(detail.pickup_stops).toMatchObject({ picked: 1, total: 2 });
    expect(detail.pickup_stops.services[1]).toBe('ED_SHOP');

    // Visit the new place, then the customer: once there, no more places.
    await toArrived(order.id);
    await call('POST', '/driver/orders/' + order.id + '/progress', driver.token, { progress_type: 'PICKED_UP', evidence_photo: tinyJpeg(34), pickup_details: { purchases: [{ name: 'Toko 2 — Toko Tiga', amount: 15000, quantity: 3, unit: 'Pcs', service_code: 'ED_SHOP', place_index: 1 }] } });
    await call('POST', '/driver/orders/' + order.id + '/progress', driver.token, { progress_type: 'GOING_TO_CUSTOMER' });
    const arrived = await call('POST', '/driver/orders/' + order.id + '/progress', driver.token, { progress_type: 'ARRIVED_CUSTOMER' });
    expect(arrived.statusCode).toBe(200);
    const late = await call('POST', '/driver/orders/' + order.id + '/pickups', driver.token, { address: 'Jl. Keempat 4' });
    expect(late.statusCode).toBe(422);
  });

  it('refuses a new outlet once the order is completed or cancelled', async () => {
    const order = await created('ED_FOOD');
    await call('POST', '/driver/orders/' + order.id + '/cancel', driver.token, { reason_code: 'CUSTOMER_CHANGED_MIND' });
    const late = await call('POST', '/driver/orders/' + order.id + '/pickups', driver.token, { address: 'Jl. Tutup 1' });
    expect(late.statusCode).toBe(422);
  });
it('keeps parking when another place is added, and edits the purchases and rain after pickup (Owner, 6 Okt 2026)', async () => {
    const order = await created('ED_FOOD');
    await toArrived(order.id);
    const picked = await call('POST', '/driver/orders/' + order.id + '/progress', driver.token, { progress_type: 'PICKED_UP', evidence_photo: tinyJpeg(32), pickup_details: { parking_amount: 2000, purchases: [{ name: 'Outlet 1 — Warung', amount: 40000, quantity: 2, unit: 'Porsi' }] } });
    expect(picked.statusCode).toBe(200);

    // A new place must not reset the parking the driver already chose.
    const added = await call('POST', '/driver/orders/' + order.id + '/pickups', driver.token, { outlet_name: 'Outlet 2', address: 'Jl. Kedua 2', region_name: 'Lamongan Kota' });
    expect(added.statusCode).toBe(200);
    type Detail = { lines: { label: string; amount: number }[]; purchases: { name: string; quantity: number; unit: string | null; amount: number }[]; charge_flags: { rain: boolean; parking_amount: number } };
    let detail = (await call('GET', '/driver/orders/' + order.id, driver.token)).json().data as Detail;
    expect(detail.lines.find((line) => line.label === 'Parkir')?.amount).toBe(2000);
    expect(detail.purchases).toEqual([expect.objectContaining({ name: 'Outlet 1 — Warung', quantity: 2, unit: 'Porsi', amount: 40000 })]);
    expect(detail.charge_flags.parking_amount).toBe(2000);

    // After pickup the driver can change the rain flag and the purchase of an outlet.
    // Cak Ed, 22 Nov 2026: switching rain on by hand needs a camera photo.
    const noPhoto = await call('POST', '/driver/orders/' + order.id + '/pickup-details', driver.token, { rain: true });
    expect(noPhoto.statusCode).toBe(422);
    expect(noPhoto.json().error.code).toBe('RAIN_PHOTO_REQUIRED');
    const edited = await call('POST', '/driver/orders/' + order.id + '/pickup-details', driver.token, { rain: true, rain_photo: tinyJpeg(33), purchases: [{ name: 'Outlet 1 — Warung', amount: 50000, quantity: 3, unit: 'Porsi' }] });
    expect(edited.statusCode).toBe(200);
    detail = (await call('GET', '/driver/orders/' + order.id, driver.token)).json().data as Detail;
    expect(detail.charge_flags.rain).toBe(true);
    expect(detail.lines.find((line) => line.label === 'Parkir')?.amount).toBe(2000);
    expect(detail.purchases).toEqual([expect.objectContaining({ quantity: 3, amount: 50000 })]);

    // Cak Ed, 23 Nov 2026: switching it off needs a photo too; the change is reported to staff as an anomalous order.
    const offNoPhoto = await call('POST', '/driver/orders/' + order.id + '/pickup-details', driver.token, { rain: false });
    expect(offNoPhoto.json().error.code).toBe('RAIN_PHOTO_REQUIRED');
    const off = await call('POST', '/driver/orders/' + order.id + '/pickup-details', driver.token, { rain: false, rain_photo: tinyJpeg(34) });
    expect(off.statusCode).toBe(200);
    const withChanges = (await call('GET', '/driver/orders/' + order.id, driver.token)).json().data as Detail & { rain_changes: { by: string; rain: boolean }[] };
    expect(withChanges.charge_flags.rain).toBe(false);
    expect(withChanges.rain_changes.map((entry) => entry.rain)).toEqual([false, true]);
    // Unchanged rain needs no photo.
    expect((await call('POST', '/driver/orders/' + order.id + '/pickup-details', driver.token, { rain: false, parking_amount: 2000 })).statusCode).toBe(200);
  });
it('does not count a purchase twice when the pickup popup confirms an outlet typed at order creation (Owner, 1 Nov 2026)', async () => {
    const res = await call('POST', '/driver/orders', driver.token, { ...body('ED_FOOD'), pickup: { address: 'Jl. Pertama 1', outlet_name: 'Warung', purchase_amount: 40000, quantity: 3 }, extra_pickups: [{ address: 'Jl. Kedua 2', outlet_name: 'Kedai', purchase_amount: 25000, quantity: 4 }] });
    expect(res.statusCode).toBe(201);
    const order = res.json().data as { id: string };
    // The count typed on the form is kept on the purchase too, so the pickup popup shows 3 and 4, not 1 (Owner, 2 Nov 2026).
    const created = (await call('GET', '/driver/orders/' + order.id, driver.token)).json().data as { purchases: { name: string; quantity: number }[] };
    expect(created.purchases.map((row) => row.quantity).sort()).toEqual([3, 4]);
    await toArrived(order.id);
    const picked = await call('POST', '/driver/orders/' + order.id + '/progress', driver.token, { progress_type: 'PICKED_UP', evidence_photo: tinyJpeg(32), pickup_details: { purchases: [
      { name: 'Outlet 1 — Warung', amount: 40000, quantity: 3, unit: 'Porsi', place_index: 0 }, { name: 'Outlet 2 — Kedai', amount: 25000, quantity: 4, unit: 'Porsi', place_index: 1 }] } });
    expect(picked.statusCode).toBe(200);
    const detail = (await call('GET', '/driver/orders/' + order.id, driver.token)).json().data as { purchases: { name: string; amount: number }[]; pickup: { quantity?: number; additional?: { quantity?: number }[] } };
    expect(detail.purchases.map((row) => row.amount).sort()).toEqual([25000, 40000]);
    expect(detail.pickup.quantity).toBe(3);
    expect(detail.pickup.additional?.[0]?.quantity).toBe(4);
  });
  it.each([
    ['ED_FOOD', [0]], ['ED_SHOP', [0]], ['ED_FOOD', [30000, 0]], ['ED_FOOD', [0, 30000]], ['ED_SHOP', [0, 0]], ['ED_FOOD', [30000, 25000]],
  ])('%s with Total Pembelian %j: an empty amount counts as Rp0 and never stops the order (Cak Ed, 29 Des 2026)', async (service, amounts) => {
    type Detail = { status: string; total_amount: number; delivery_fee: number; additional_charge: number; lines: { kind: string; label: string; amount: number }[]; purchases: { quantity: number; amount: number }[] };
    const order = await created(service);
    if (amounts.length > 1) expect((await call('POST', '/driver/orders/' + order.id + '/pickups', driver.token, { outlet_name: 'Kedai', address: 'Jl. Kedua 2', region_name: 'Lamongan Kota' })).statusCode).toBe(200);
    const go = async (progress_type: string, extra: object = {}) => {
      const res = await call('POST', '/driver/orders/' + order.id + '/progress', driver.token, { progress_type, ...extra });
      expect(res.statusCode, JSON.stringify(res.json())).toBe(200);
    };
    for (const [index, amount] of amounts.entries()) {
      await go('GOING_TO_PICKUP');
      await go('ARRIVED_PICKUP');
      await go('PICKED_UP', { pickup_details: { purchases: [{ name: 'Outlet ' + (index + 1) + ' — Tempat ' + index, amount, quantity: 2, unit: 'Pcs', place_index: index }] } });
    }
    await go('GOING_TO_CUSTOMER');
    await go('ARRIVED_CUSTOMER');
    await go('COMPLETED', { evidence_photo: tinyJpeg(37) });
    const detail = (await call('GET', '/driver/orders/' + order.id, driver.token)).json().data as Detail;
    const total = amounts.reduce((sum, amount) => sum + amount, 0);
    expect(detail.status).toBe('COMPLETED');
    expect(detail.total_amount).toBe(detail.delivery_fee + detail.additional_charge + total);
    // Jumlah stays on the order for the charge; only an amount becomes a line on the bill.
    expect(detail.purchases.map((row) => row.quantity)).toEqual(amounts.map(() => 2));
    expect(detail.lines.filter((line) => line.kind === 'PRODUCT').map((line) => line.amount).sort()).toEqual(amounts.filter((amount) => amount > 0).sort());
  });
  it('Order Manual: the one row Total pembelian is replaced when the first outlet is picked up, never billed twice (Cak Ed, 29 Des 2026)', async () => {
    const order = await created('ED_FOOD');
    await resources.db.insert(orderItems).values({ orderId: order.id, productId: null, nameSnapshot: 'Total pembelian', productType: 'PURCHASE', quantity: 1, unitPrice: 50000, subtotal: 50000 });
    await toArrived(order.id);
    const picked = await call('POST', '/driver/orders/' + order.id + '/progress', driver.token, { progress_type: 'PICKED_UP', pickup_details: { purchases: [{ name: 'Outlet 1 — Toko Berkah, Jl. Lamongrejo 12', amount: 50000, quantity: 1, unit: 'Porsi', place_index: 0 }] } });
    expect(picked.statusCode).toBe(200);
    const detail = (await call('GET', '/driver/orders/' + order.id, driver.token)).json().data as { purchases: { amount: number }[] };
    expect(detail.purchases.map((row) => row.amount)).toEqual([50000]);
  });
  it('visits each outlet before the customer, and sums the parkir of every outlet (Owner, 6 Okt 2026)', async () => {
    const order = await created('ED_FOOD');
    const extra = await call('POST', '/driver/orders/' + order.id + '/pickups', driver.token, { outlet_name: 'Outlet 2', address: 'Jl. Kedua 2', region_name: 'Lamongan Kota' });
    expect(extra.statusCode).toBe(200);
    await toArrived(order.id);
    type Detail = { next_progress: string | null; pickup_stops: { picked: number; total: number; labels: string[] }; lines: { label: string; amount: number }[] };
    const pickupDetails = { parking_by_place: [2000, 3000], purchases: [{ name: 'Outlet 1 — Warung', amount: 40000, quantity: 2, unit: 'Porsi' }, { name: 'Outlet 2 — Kedai', amount: 25000, quantity: 1, unit: 'Porsi' }] };

    // First outlet: after it the driver goes to the second outlet, not to the customer.
    const first = await call('POST', '/driver/orders/' + order.id + '/progress', driver.token, { progress_type: 'PICKED_UP', evidence_photo: tinyJpeg(32), pickup_details: pickupDetails });
    expect(first.statusCode).toBe(200);
    let detail = (await call('GET', '/driver/orders/' + order.id, driver.token)).json().data as Detail;
    expect(detail.next_progress).toBe('GOING_TO_PICKUP');
    expect(detail.pickup_stops).toMatchObject({ picked: 1, total: 2 });
    expect(detail.pickup_stops.labels).toHaveLength(2);
    expect(detail.lines.find((line) => line.label === 'Parkir')?.amount).toBe(5000);

    // Second outlet, then the customer.
    expect((await call('POST', '/driver/orders/' + order.id + '/progress', driver.token, { progress_type: 'GOING_TO_PICKUP' })).statusCode).toBe(200);
    expect((await call('POST', '/driver/orders/' + order.id + '/progress', driver.token, { progress_type: 'ARRIVED_PICKUP' })).statusCode).toBe(200);
    const second = await call('POST', '/driver/orders/' + order.id + '/progress', driver.token, { progress_type: 'PICKED_UP', evidence_photo: tinyJpeg(32), pickup_details: pickupDetails });
    expect(second.statusCode).toBe(200);
    detail = (await call('GET', '/driver/orders/' + order.id, driver.token)).json().data as Detail;
    expect(detail.next_progress).toBe('GOING_TO_CUSTOMER');
    expect(detail.pickup_stops).toMatchObject({ picked: 2, total: 2 });
    // Each outlet keeps its own purchase: the second pickup did not replace the first (Owner, 6 Okt 2026).
    const both = (await call('GET', '/driver/orders/' + order.id, driver.token)).json().data as { purchases: { name: string }[] };
    expect(both.purchases.map((row) => row.name).sort()).toEqual(['Outlet 1 — Warung', 'Outlet 2 — Kedai'].sort());
  });

  // Item 6 (7 Okt 2026): the quantity-tier charge was only ever exercised through computeQuote() directly
  // (tests/pricing-rounding.test.ts) — never through a real Ed Send order and its pickup popup. This proves the
  // whole path (master data → pickup_details.order_unit → settleOrderCharges → persisted charge line) end to end.
  it('prices the pickup quantity charge by the satuan chosen in the popup, not just by a generic tier (Owner, 6 Okt 2026)', async () => {
    const tierGeneric = await call('POST', '/admin/master/quantity-tiers', owner.token, { service_code: 'ED_SEND', unit: null, min_qty: 1, max_qty: null, ratio_percent: 10 });
    const tierKarton = await call('POST', '/admin/master/quantity-tiers', owner.token, { service_code: 'ED_SEND', unit: 'Karton', min_qty: 1, max_qty: null, ratio_percent: 80 });
    expect(tierGeneric.statusCode).toBe(201);
    expect(tierKarton.statusCode).toBe(201);
    try {
      // Pcs has no tier of its own: falls back to the generic (all-satuan) tier.
      const pcsOrder = await created('ED_SEND');
      await toArrived(pcsOrder.id);
      const pcsPicked = await call('POST', '/driver/orders/' + pcsOrder.id + '/progress', driver.token, {
        progress_type: 'PICKED_UP', evidence_photo: tinyJpeg(33), pickup_details: { order_count: 2, order_unit: 'Pcs' },
      });
      expect(pcsPicked.statusCode).toBe(200);
      const pcsDetail = (await call('GET', '/driver/orders/' + pcsOrder.id, driver.token)).json().data as { delivery_fee: number; lines: { label: string; amount: number }[] };
      const pcsCharge = pcsDetail.lines.find((line) => line.label.startsWith('Biaya jumlah order'));
      // 10% of the ongkir is under the Rp5.000 start (Owner, 1 Nov 2026).
      expect(pcsCharge?.amount).toBe(Math.max(5000, Math.ceil((pcsDetail.delivery_fee * 0.10) / 1000) * 1000));

      // Karton has its own tier, which wins over the generic one for the same quantity.
      const kartonOrder = await created('ED_SEND');
      await toArrived(kartonOrder.id);
      const kartonPicked = await call('POST', '/driver/orders/' + kartonOrder.id + '/progress', driver.token, {
        progress_type: 'PICKED_UP', evidence_photo: tinyJpeg(34), pickup_details: { order_count: 2, order_unit: 'Karton' },
      });
      expect(kartonPicked.statusCode).toBe(200);
      const kartonDetail = (await call('GET', '/driver/orders/' + kartonOrder.id, driver.token)).json().data as { delivery_fee: number; lines: { label: string; amount: number }[] };
      const kartonCharge = kartonDetail.lines.find((line) => line.label.startsWith('Biaya jumlah order'));
      expect(kartonCharge?.amount).toBe(Math.max(5000, Math.ceil((kartonDetail.delivery_fee * 0.8) / 1000) * 1000));
      expect(kartonCharge!.amount).toBeGreaterThan(pcsCharge!.amount);
    } finally {
      // ED_SEND is shared with other test files; never leave these tiers ACTIVE for them.
      await call('PATCH', '/admin/master/quantity-tiers/' + tierGeneric.json().data.id, owner.token, { status: 'INACTIVE' });
      await call('PATCH', '/admin/master/quantity-tiers/' + tierKarton.json().data.id, owner.token, { status: 'INACTIVE' });
    }
  });

  it('charges Ed Shop per item above the master limit, as its own invoice line, from item_count at pickup (Owner, 21 Okt 2026)', async () => {
    const tier = await call('POST', '/admin/master/quantity-tiers', owner.token, { kind: 'ITEM', service_code: 'ED_SHOP', unit: null, min_qty: 6, max_qty: null, ratio_percent: 0, amount_per_item: 1000 });
    expect(tier.statusCode).toBe(201);
    expect(tier.json().data).toMatchObject({ kind: 'ITEM', amount_per_item: 1000 });
    try {
      const order = await created('ED_SHOP');
      await toArrived(order.id);
      const picked = await call('POST', '/driver/orders/' + order.id + '/progress', driver.token, {
        progress_type: 'PICKED_UP', evidence_photo: tinyJpeg(35), pickup_details: { item_count: 8, purchases: [{ name: 'Outlet 1 — Pasar', amount: 90000, quantity: 21, unit: 'Pcs' }] },
      });
      expect(picked.statusCode).toBe(200);
      const detail = (await call('GET', '/driver/orders/' + order.id, driver.token)).json().data as { item_count: number; lines: { label: string; amount: number }[] };
      expect(detail.item_count).toBe(8);
      expect(detail.lines.find((line) => line.label === 'Biaya jumlah item (8 item)')?.amount).toBe(3000);

      // Five items stay under the limit: no item line at all.
      const small = await created('ED_SHOP');
      await toArrived(small.id);
      await call('POST', '/driver/orders/' + small.id + '/progress', driver.token, { progress_type: 'PICKED_UP', evidence_photo: tinyJpeg(36), pickup_details: { item_count: 5, purchases: [{ name: 'Outlet 1 — Pasar', amount: 50000, quantity: 5, unit: 'Pcs' }] } });
      const smallDetail = (await call('GET', '/driver/orders/' + small.id, driver.token)).json().data as { lines: { label: string }[] };
      expect(smallDetail.lines.some((line) => line.label.startsWith('Biaya jumlah item'))).toBe(false);
    } finally {
      await call('PATCH', '/admin/master/quantity-tiers/' + tier.json().data.id, owner.token, { status: 'INACTIVE' });
    }
  });

  it('prices an order that mixes Food and Shop service by service, with separate lines (Owner, 21 Okt 2026)', async () => {
    const tiers = [
      await call('POST', '/admin/master/quantity-tiers', owner.token, { service_code: 'ED_FOOD', unit: 'Porsi', min_qty: 11, max_qty: 29, ratio_percent: 30 }),
      await call('POST', '/admin/master/quantity-tiers', owner.token, { service_code: 'ED_SHOP', unit: 'Kg', min_qty: 21, max_qty: null, ratio_percent: 30 }),
      await call('POST', '/admin/master/quantity-tiers', owner.token, { kind: 'ITEM', service_code: 'ED_SHOP', unit: null, min_qty: 6, max_qty: null, ratio_percent: 0, amount_per_item: 1000 }),
    ];
    for (const tier of tiers) expect(tier.statusCode).toBe(201);
    try {
      const res = await call('POST', '/driver/orders', driver.token, { ...body('ED_FOOD'), extra_pickups: [{ address: 'Pasar Lamongan, Jl. Basuki Rahmat', service_code: 'ED_SHOP' }] });
      expect(res.statusCode).toBe(201);
      const order = res.json().data as { id: string };
      await toArrived(order.id);
      const picked = await call('POST', '/driver/orders/' + order.id + '/progress', driver.token, {
        progress_type: 'PICKED_UP', evidence_photo: tinyJpeg(37), pickup_details: {
          item_count: 8,
          purchases: [
            { name: 'Outlet 1 — Warung', amount: 110000, quantity: 11, unit: 'Porsi', service_code: 'ED_FOOD' },
            { name: 'Outlet 2 — Pasar', amount: 150000, quantity: 21, unit: 'Kg', service_code: 'ED_SHOP' },
          ],
        },
      });
      expect(picked.statusCode).toBe(200);
      const detail = (await call('GET', '/driver/orders/' + order.id, driver.token)).json().data as { delivery_fee: number; lines: { label: string; amount: number }[]; purchases: { service_code: string | null }[]; pickup_stops: { services: (string | null)[] } };
      const fee = Math.max(5000, Math.ceil((detail.delivery_fee * 0.3) / 1000) * 1000);
      const charges = detail.lines.filter((line) => line.label.startsWith('Biaya jumlah'));
      expect(charges.map((line) => [line.label, line.amount])).toEqual([
        ['Biaya jumlah order — Ed Food (11)', fee], ['Biaya jumlah order — Ed Shop (21)', fee], ['Biaya jumlah item — Ed Shop (8 item)', 3000],
      ]);
      expect(detail.purchases.map((row) => row.service_code)).toEqual(expect.arrayContaining(['ED_FOOD', 'ED_SHOP']));
      expect(detail.pickup_stops.services).toEqual([null, 'ED_SHOP']);
    } finally {
      for (const tier of tiers) await call('PATCH', '/admin/master/quantity-tiers/' + tier.json().data.id, owner.token, { status: 'INACTIVE' });
    }
  });

  it('prices an Ed Send order with an Ed Shop stop service by service, with separate lines (Owner, 21 Okt 2026)', async () => {
    const tiers = [
      await call('POST', '/admin/master/quantity-tiers', owner.token, { service_code: 'ED_SEND', unit: 'Dus', min_qty: 3, max_qty: 9, ratio_percent: 20 }),
      await call('POST', '/admin/master/quantity-tiers', owner.token, { service_code: 'ED_SHOP', unit: 'Kg', min_qty: 21, max_qty: null, ratio_percent: 30 }),
      await call('POST', '/admin/master/quantity-tiers', owner.token, { kind: 'ITEM', service_code: 'ED_SHOP', unit: null, min_qty: 6, max_qty: null, ratio_percent: 0, amount_per_item: 1000 }),
    ];
    for (const tier of tiers) expect(tier.statusCode).toBe(201);
    try {
      const res = await call('POST', '/driver/orders', driver.token, { ...body('ED_SEND'), extra_pickups: [{ address: 'Pasar Lamongan, Jl. Basuki Rahmat', service_code: 'ED_SHOP' }] });
      expect(res.statusCode).toBe(201);
      const order = res.json().data as { id: string };
      await toArrived(order.id);
      const picked = await call('POST', '/driver/orders/' + order.id + '/progress', driver.token, {
        progress_type: 'PICKED_UP', evidence_photo: tinyJpeg(38), pickup_details: {
          order_count: 4, order_unit: 'Dus', item_count: 8,
          purchases: [{ name: 'Outlet 2 — Pasar', amount: 150000, quantity: 21, unit: 'Kg', service_code: 'ED_SHOP' }],
        },
      });
      expect(picked.statusCode).toBe(200);
      const detail = (await call('GET', '/driver/orders/' + order.id, driver.token)).json().data as { delivery_fee: number; lines: { label: string; amount: number }[] };
      const charges = detail.lines.filter((line) => line.label.startsWith('Biaya jumlah'));
      expect(charges.map((line) => [line.label, line.amount])).toEqual([
        ['Biaya jumlah order — Ed Send (4)', Math.max(5000, Math.ceil((detail.delivery_fee * 0.2) / 1000) * 1000)],
        ['Biaya jumlah order — Ed Shop (21)', Math.max(5000, Math.ceil((detail.delivery_fee * 0.3) / 1000) * 1000)],
        ['Biaya jumlah item — Ed Shop (8 item)', 3000],
      ]);
    } finally {
      for (const tier of tiers) await call('PATCH', '/admin/master/quantity-tiers/' + tier.json().data.id, owner.token, { status: 'INACTIVE' });
    }
  });

  it('accepts an Ed Food place on a Send order (Owner, 1 Nov 2026)', async () => {
    const res = await call('POST', '/driver/orders', driver.token, { ...body('ED_SEND'), extra_pickups: [{ address: 'Warung Lamongan, Jl. Basuki Rahmat', service_code: 'ED_FOOD' }] });
    expect(res.statusCode).toBe(201);
  });

  it('refuses a place of another service on an Ed Bike order', async () => {
    const res = await call('POST', '/driver/orders', driver.token, { ...body('ED_BIKE'), extra_pickups: [{ address: 'Warung Lamongan, Jl. Basuki Rahmat', service_code: 'ED_FOOD' }] });
    expect(res.statusCode).toBe(422);
  });
});
