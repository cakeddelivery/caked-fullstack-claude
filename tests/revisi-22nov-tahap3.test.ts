import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { setupCharges } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import { authHeader, createActor, createArea, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, tinyJpeg, uniquePhone, withDriverParties } from './helpers.js';

const databaseUrl = requireTestDatabase();

/** Revisi Cak Ed 22 Nov 2026, tahap 3: Ganti Outlet / Ganti Alamat (poin 10). */
describe.skipIf(!databaseUrl)('Revisi 22 Nov tahap 3: Ganti Outlet', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let driver: { userId: string; driverId: string; token: string };
  let hrd: { userId: string; token: string };

  const call = (method: 'GET' | 'POST', url: string, token: string, payload?: unknown, headers: Record<string, string> = {}) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...authHeader(token), ...headers, ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const create = async (service = 'ED_FOOD') => {
    const response = await call('POST', '/driver/orders', driver.token, withDriverParties({
      service_code: service, customer_name: 'Bu Rina', customer_whatsapp: uniquePhone(), pickup: { address: 'Warung Satu, Jl. Lamongrejo 1', outlet_name: 'Warung Satu' },
      destination: { address: 'Perumahan Deltasari Blok A1', region_name: 'Lamongan Kota' }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 1, payment_method: 'CASH_COD', ...(service === 'ED_SEND' ? { item_description: 'Dokumen' } : {}),
    }), idem());
    expect(response.statusCode).toBe(201);
    return response.json().data as { id: string; total_amount: number };
  };
  const detail = async (orderId: string) => (await call('GET', '/driver/orders/' + orderId, driver.token)).json().data as { total_amount: number; pickup: { outlet_name: string | null; address: string; additional?: { outlet_name: string | null; region_name: string | null; stop_amount: number }[]; history?: unknown[] } };

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    areaId = await createArea(resources.db, 'R22C');
    await resources.db.insert(setupCharges).values([
      { areaId, regionName: 'Lamongan Kota', regionKey: regionKey('Lamongan Kota'), tariffType: 'LAMKOT', amount: 10000 },
      { areaId, regionName: 'Babat', regionKey: regionKey('Babat'), tariffType: 'NO_LAMKOT', amount: 20000 },
      { areaId, regionName: 'Paciran', regionKey: regionKey('Paciran'), tariffType: 'NO_LAMKOT', amount: 30000 },
    ]);
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3312));
    driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    hrd = await createActor(resources.db, 'HRD', 'HRD Uji');
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('replaces a closed outlet, prices the place from the new region, and removes an added place', async () => {
    const order = await create();
    const path = '/driver/orders/' + order.id + '/places/change';
    expect((await call('POST', '/driver/orders/' + order.id + '/pickups', driver.token, { outlet_name: 'Bakso Babat', address: 'Pasar Babat', region_name: 'Babat' })).statusCode).toBe(200);
    const withBabat = await detail(order.id);
    // Order campuran (Cak Ed, 22 Nov 2026): the NO LAMKOT place is the ongkir utama, so the place itself carries no charge.
    expect(withBabat.pickup.additional![0]!.stop_amount).toBe(0);
    expect(withBabat.total_amount).toBeGreaterThan(order.total_amount);

    // An outlet needs an outlet reason, and the photo is required.
    expect((await call('POST', path, driver.token, { target: 'PICKUP', place_index: 1, reason: 'TIDAK_ADA_ORANG', photo: tinyJpeg(41), outlet_name: 'Bakso Paciran', address: 'Pasar Paciran', region_name: 'Paciran' })).statusCode).toBe(422);
    expect((await call('POST', path, driver.token, { target: 'PICKUP', place_index: 1, reason: 'TUTUP', outlet_name: 'Bakso Paciran', address: 'Pasar Paciran', region_name: 'Paciran' })).statusCode).toBe(400);

    const changed = await call('POST', path, driver.token, { target: 'PICKUP', place_index: 1, reason: 'TUTUP', photo: tinyJpeg(42), outlet_name: 'Bakso Paciran', address: 'Pasar Paciran', region_name: 'Paciran' });
    expect(changed.statusCode, changed.body).toBe(200);
    const withPaciran = await detail(order.id);
    expect(withPaciran.pickup.additional![0]).toMatchObject({ outlet_name: 'Bakso Paciran', region_name: 'Paciran', stop_amount: 0 });
    expect(withPaciran.total_amount).toBeGreaterThan(withBabat.total_amount);

    const removed = await call('POST', path, driver.token, { target: 'PICKUP', place_index: 1, reason: 'MENU_HABIS', photo: tinyJpeg(43), remove: true });
    expect(removed.statusCode, removed.body).toBe(200);
    const after = await detail(order.id);
    expect(after.pickup.additional ?? []).toHaveLength(0);
    expect(after.total_amount).toBe(order.total_amount);
  });

  it('changes the main outlet before pickup and keeps the old one as history', async () => {
    const order = await create();
    const changed = await call('POST', '/driver/orders/' + order.id + '/places/change', driver.token, { target: 'PICKUP', place_index: 0, reason: 'TIDAK_DITEMUKAN', photo: tinyJpeg(44), outlet_name: 'Warung Dua', address: 'Jl. Lamongrejo 2' });
    expect(changed.statusCode, changed.body).toBe(200);
    const now = await detail(order.id);
    expect(now.pickup).toMatchObject({ outlet_name: 'Warung Dua', address: 'Jl. Lamongrejo 2' });
    expect(now.pickup.history).toHaveLength(1);
    expect((await call('POST', '/driver/orders/' + order.id + '/places/change', driver.token, { target: 'PICKUP', place_index: 0, reason: 'TUTUP', photo: tinyJpeg(45), remove: true })).statusCode).toBe(400);
  });

  it('takes the new outlet from the master, bills the third outlet change Rp2.000 and gives the driver the words for the customer', async () => {
    // Cak Ed, 1 Des 2026: two changes per order are free, the third and later cost Rp2.000 per place.
    const listed = await call('POST', '/driver/outlets/resolve', driver.token, { name: 'Soto Master Uji', address: 'Jl. Master 9', region_name: 'Lamongan Kota', service_code: 'ED_FOOD' });
    expect(listed.statusCode, listed.body).toBe(200);
    const master = listed.json().data as { id: string; service_family: string | null };
    expect(master.service_family).toBe('FOOD');
    // Outlets are classified by service: a Food outlet does not show under Shop, an unclassified one shows under both.
    const foodHits = (await call('GET', '/driver/outlets?q=Soto%20Master&service=ED_FOOD', driver.token)).json().data as { id: string }[];
    const shopHits = (await call('GET', '/driver/outlets?q=Soto%20Master&service=ED_SHOP', driver.token)).json().data as { id: string }[];
    expect(foodHits.map((row) => row.id)).toContain(master.id);
    expect(shopHits.map((row) => row.id)).not.toContain(master.id);

    const order = await create();
    const path = '/driver/orders/' + order.id + '/places/change';
    const change = (index: number, extra: Record<string, unknown>) => call('POST', path, driver.token, { target: 'PICKUP', place_index: 0, reason: 'TUTUP', photo: tinyJpeg(60 + index), address: 'Jl. Uji ' + index, ...extra });
    const first = await change(1, { outlet_id: master.id });
    expect(first.statusCode, first.body).toBe(200);
    const now = await detail(order.id);
    // The master wins over what the app sent: name, address and region come from the outlet.
    expect(now.pickup).toMatchObject({ outlet_name: 'Soto Master Uji', address: 'Jl. Master 9' });
    const base = now.total_amount;
    expect((await change(2, { outlet_name: 'Warung Tiga' })).statusCode).toBe(200);
    const afterTwo = await detail(order.id) as unknown as { total_amount: number; outlet_changes: number; outlet_change_charge: number };
    expect(afterTwo.outlet_changes).toBe(2);
    expect(afterTwo.outlet_change_charge).toBe(0);
    expect(afterTwo.total_amount).toBe(base);
    expect((await change(3, { outlet_name: 'Warung Empat' })).statusCode).toBe(200);
    const afterThree = await detail(order.id) as unknown as { total_amount: number; outlet_changes: number; outlet_change_charge: number };
    expect(afterThree.outlet_changes).toBe(3);
    expect(afterThree.outlet_change_charge).toBe(2000);
    expect(afterThree.total_amount).toBe(base + 2000);
    expect((await change(4, { outlet_name: 'Warung Lima' })).statusCode).toBe(200);
    expect(((await detail(order.id) as unknown as { total_amount: number })).total_amount).toBe(base + 4000);

    const contact = await call('GET', '/driver/orders/' + order.id + '/outlet-contact', driver.token);
    expect(contact.statusCode, contact.body).toBe(200);
    const words = contact.json().data as { whatsapp: string; text: string };
    expect(words.text).toContain('Warung Lima');
    expect(words.text).toContain('Rp2.000');
    expect(words.text).toContain('Rp3.000');
    expect(words.whatsapp).toMatch(/^\+?\d+$/);
  });

  it('classifies an outlet by the service of the first order that uses it, so it leaves the other service list', async () => {
    const created = await call('POST', '/driver/outlets/resolve', driver.token, { name: 'Lalapan Belum Kelas', address: 'Jl. Kelas 1', region_name: 'Lamongan Kota' });
    const outlet = created.json().data as { id: string; service_family: string | null };
    expect(outlet.service_family).toBeNull();
    const hits = async (service: string) => ((await call('GET', '/driver/outlets?q=Lalapan%20Belum&service=' + service, driver.token)).json().data as { id: string }[]).map((row) => row.id);
    expect(await hits('ED_FOOD')).toContain(outlet.id);
    expect(await hits('ED_SHOP')).toContain(outlet.id);
    const response = await call('POST', '/driver/orders', driver.token, withDriverParties({
      service_code: 'ED_FOOD', customer_name: 'Bu Rina', customer_whatsapp: uniquePhone(), pickup: { outlet_id: outlet.id },
      destination: { address: 'Perumahan Deltasari Blok A1', region_name: 'Lamongan Kota' }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 1, payment_method: 'CASH_COD',
    }), idem());
    expect(response.statusCode, response.body).toBe(201);
    expect(await hits('ED_FOOD')).toContain(outlet.id);
    expect(await hits('ED_SHOP')).not.toContain(outlet.id);
  });

  it('asks before saving an outlet whose name is 80% like one in the master, stamps the driver and logs every change', async () => {
    const first = await call('POST', '/driver/outlets/resolve', driver.token, { name: 'Geprek Sai Babat', address: 'Jl. Raya Babat 1' });
    expect(first.statusCode, first.body).toBe(200);
    const typo = await call('POST', '/driver/outlets/resolve', driver.token, { name: 'Geprek Say Babat', address: 'Jl. Raya Babat 1' });
    expect(typo.statusCode).toBe(409);
    expect(typo.json().error.code).toBe('OUTLET_SIMILAR');
    expect(typo.json().error.details.candidates[0]).toMatchObject({ id: first.json().data.id, name: 'Geprek Sai Babat' });
    const other = await call('POST', '/driver/outlets/resolve', driver.token, { name: 'Geprek Say Babat', address: 'Jl. Raya Babat 9', confirm_new: true });
    expect(other.statusCode).toBe(200);
    expect(other.json().data.id).not.toBe(first.json().data.id);
    expect(other.json().data.created_by_driver_id).toBe(driver.driverId);
    // Another driver fills the region of an outlet saved without one: logged under that driver.
    const second = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    expect((await call('POST', '/driver/outlets/resolve', second.token, { name: 'Geprek Sai Babat', region_name: 'Babat' })).statusCode).toBe(200);
    const changes = (await call('GET', '/admin/outlets/' + first.json().data.id + '/changes', hrd.token)).json().data as { action: string; driver_code: string | null }[];
    expect(changes.map((row) => row.action)).toEqual(['UPDATED', 'CREATED']);
    expect(changes[0]!.driver_code).not.toBeNull();
  });

  it('uses address reasons on Ed Send and lets HRD change a place too', async () => {
    const order = await create('ED_SEND');
    const path = '/places/change';
    expect((await call('POST', '/driver/orders/' + order.id + path, driver.token, { target: 'PICKUP', place_index: 0, reason: 'TUTUP', photo: tinyJpeg(46), address: 'Jl. Baru 9' })).statusCode).toBe(422);
    const moved = await call('POST', '/driver/orders/' + order.id + path, driver.token, { target: 'DESTINATION', place_index: 0, reason: 'PINDAH_PELANGGAN', photo: tinyJpeg(47), address: 'Perumahan Deltasari Blok B2' });
    expect(moved.statusCode, moved.body).toBe(200);
    const byHrd = await call('POST', '/admin/orders/' + order.id + path, hrd.token, { target: 'PICKUP', place_index: 0, reason: 'ALAMAT_TIDAK_DITEMUKAN', photo: tinyJpeg(48), address: 'Jl. Lamongrejo 7' });
    expect(byHrd.statusCode, byHrd.body).toBe(200);
    expect((await call('POST', '/admin/orders/' + order.id + path, driver.token, { target: 'PICKUP', place_index: 0, reason: 'ALAMAT_TIDAK_DITEMUKAN', photo: tinyJpeg(49), address: 'Jl. Lamongrejo 8' })).statusCode).toBe(403);
  });
});
