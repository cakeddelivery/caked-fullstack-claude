import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { driverBalanceEntries, drivers, setupCharges } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import { authHeader, createArea, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, uniquePhone, withDriverParties } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Boncengan: two drivers on one order, ongkir 2,5x split 60:40 (Owner, 21 Okt 2026)', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-boncengan-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';

  const call = (method: 'GET' | 'POST', url: string, token: string, payload?: unknown) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...authHeader(token), ...(payload === undefined ? {} : { 'content-type': 'application/json' }), ...(method === 'POST' ? idem() : {}) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const newDriver = (over: Partial<typeof drivers.$inferInsert> = {}) => createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY', balanceAmount: 100_000, ...over });
  const create = async (token: string) => {
    const res = await call('POST', '/driver/orders', token, withDriverParties({
      service_code: 'ED_SEND', customer_name: 'Bu Sari', customer_whatsapp: uniquePhone(), pickup: { address: 'Toko Berkah, Jl. Lamongrejo 12' },
      destination: { address: 'Perumahan Deltasari Blok C7', region_name: 'Lamongan Kota' }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 1, payment_method: 'CASH_COD',
    }));
    expect(res.statusCode).toBe(201);
    return res.json().data as { id: string; delivery_fee: number; commission_amount: number; total_amount: number };
  };
  const balanceOf = async (driverId: string) => (await resources.db.select().from(drivers).where(eq(drivers.id, driverId)))[0]!.balanceAmount;
  const entriesOf = (driverId: string) => resources.db.select().from(driverBalanceEntries).where(eq(driverBalanceEntries.driverId, driverId));

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    areaId = await createArea(resources.db, 'BCG');
    await resources.db.insert(setupCharges).values({ areaId, regionName: 'Lamongan Kota', regionKey: regionKey('Lamongan Kota'), tariffType: 'LAMKOT', amount: 10000 });
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3098));
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('prices the ongkir at 2,5x, splits the commission 60:40, and charges each driver their own share on completion', async () => {
    const main = await newDriver();
    const partner = await newDriver();
    const order = await create(main.token);

    const candidates = (await call('GET', '/driver/boncengan/candidates', main.token)).json().data as { id: string }[];
    expect(candidates.map((row) => row.id)).toContain(partner.driverId);
    expect(candidates.map((row) => row.id)).not.toContain(main.driverId);

    const set = await call('POST', '/driver/orders/' + order.id + '/boncengan', main.token, { driver_id: partner.driverId });
    expect(set.statusCode).toBe(200);
    const detail = (await call('GET', '/driver/orders/' + order.id, main.token)).json().data as { delivery_fee: number; additional_charge: number; commission_amount: number; boncengan: { driver_id: string; main_percent: number } | null; lines: { label: string; amount: number }[] };
    expect(detail.boncengan).toMatchObject({ driver_id: partner.driverId, main_percent: 60 });
    expect(detail.delivery_fee).toBe(Math.ceil((order.delivery_fee * 2.5) / 1000) * 1000);
    expect(detail.lines[0]!.label).toBe('Ongkos kirim Boncengan (2,5x)');
    // No jumlah order or jumlah item charge on a boncengan order: the commission is just the split ongkir.
    expect(detail.additional_charge).toBe(0);
    expect(detail.lines.some((line) => line.label.startsWith('Biaya jumlah'))).toBe(false);
    expect(detail.commission_amount).toBe(Math.round(detail.delivery_fee * 0.15));

    // The partner is busy while riding along, so they leave the candidate list.
    const partnerRow = (await resources.db.select().from(drivers).where(eq(drivers.id, partner.driverId)))[0]!;
    expect(partnerRow.currentActiveOrderCount).toBe(1);
    expect(partnerRow.currentOperationalState).toBe('ON_PROGRESS');

    for (const step of ['GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'PICKED_UP', 'GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER', 'COMPLETED']) {
      expect((await call('POST', '/driver/orders/' + order.id + '/progress', main.token, { progress_type: step })).statusCode).toBe(200);
    }
    const partnerShare = Math.round(detail.commission_amount * 0.4);
    expect((await entriesOf(partner.driverId)).map((row) => row.amount)).toEqual([-partnerShare]);
    expect((await entriesOf(main.driverId)).map((row) => row.amount)).toEqual([-(detail.commission_amount - partnerShare)]);
    expect(await balanceOf(partner.driverId)).toBe(100_000 - partnerShare);
    // The finished order shows each driver's money (Owner, 1 Nov 2026): the ongkir split 60:40 before commission, and omset follows the split.
    const gross = detail.delivery_fee + detail.additional_charge;
    const partnerGross = Math.round(gross * 0.4);
    const mainView = (await call('GET', '/driver/orders/' + order.id, main.token)).json().data as { boncengan_split: { main: { gross: number; commission: number; net: number }; partner: { gross: number; commission: number; net: number } } };
    expect(mainView.boncengan_split.main).toEqual({ gross: gross - partnerGross, commission: detail.commission_amount - partnerShare, net: gross - partnerGross - (detail.commission_amount - partnerShare), promo: 0 });
    expect(mainView.boncengan_split.partner).toEqual({ gross: partnerGross, commission: partnerShare, net: partnerGross - partnerShare, promo: 0 });
    const partnerView = (await call('GET', '/driver/orders/' + order.id, partner.token)).json().data as { boncengan_split: { partner: { gross: number } } };
    expect(partnerView.boncengan_split.partner.gross).toBe(partnerGross);
    const mainWallet = (await call('GET', '/driver/wallet', main.token)).json().data as { today: { omset: number; completed_orders: number } };
    const partnerWallet = (await call('GET', '/driver/wallet', partner.token)).json().data as { today: { omset: number; completed_orders: number } };
    // The order counts in full for both drivers.
    expect([mainWallet.today.completed_orders, partnerWallet.today.completed_orders]).toEqual([1, 1]);
    expect(mainWallet.today.omset).toBe(gross - partnerGross);
    expect(partnerWallet.today.omset).toBe(partnerGross);
    expect((await resources.db.select().from(drivers).where(eq(drivers.id, partner.driverId)))[0]!.currentActiveOrderCount).toBe(0);
  });

  it('removes the boncengan and returns the ongkir to regular', async () => {
    const main = await newDriver();
    const partner = await newDriver();
    const order = await create(main.token);
    await call('POST', '/driver/orders/' + order.id + '/boncengan', main.token, { driver_id: partner.driverId });
    const removed = await call('POST', '/driver/orders/' + order.id + '/boncengan', main.token, { driver_id: null });
    expect(removed.statusCode).toBe(200);
    const detail = (await call('GET', '/driver/orders/' + order.id, main.token)).json().data as { delivery_fee: number; boncengan: unknown; lines: { label: string }[] };
    expect(detail.boncengan).toBeNull();
    expect(detail.delivery_fee).toBe(order.delivery_fee);
    expect(detail.lines[0]!.label).toBe('Ongkos kirim');
    expect((await resources.db.select().from(drivers).where(eq(drivers.id, partner.driverId)))[0]!.currentActiveOrderCount).toBe(0);
  });

  it('refuses a partner who is busy, off bid, lacks saldo for the share, or is the main driver', async () => {
    const main = await newDriver();
    const order = await create(main.token);
    const busy = await newDriver();
    await create(busy.token);
    const offBid = await newDriver({ bidStatus: 'OFF_BID', currentOperationalState: null });
    const poor = await newDriver({ balanceAmount: 100 });
    for (const target of [busy, offBid]) {
      const res = await call('POST', '/driver/orders/' + order.id + '/boncengan', main.token, { driver_id: target.driverId });
      expect(res.statusCode).toBe(422);
    }
    const poorRes = await call('POST', '/driver/orders/' + order.id + '/boncengan', main.token, { driver_id: poor.driverId });
    expect(poorRes.statusCode).toBe(422);
    expect(poorRes.json().error.code).toBe('INSUFFICIENT_BALANCE');
    expect((await call('POST', '/driver/orders/' + order.id + '/boncengan', main.token, { driver_id: main.driverId })).statusCode).toBe(422);
    // A refused attempt leaves the order untouched.
    const detail = (await call('GET', '/driver/orders/' + order.id, main.token)).json().data as { delivery_fee: number; boncengan: unknown };
    expect(detail.boncengan).toBeNull();
    expect(detail.delivery_fee).toBe(order.delivery_fee);
  });

  it('only the order owner can set the boncengan', async () => {
    const main = await newDriver();
    const other = await newDriver();
    const partner = await newDriver();
    const order = await create(main.token);
    expect((await call('POST', '/driver/orders/' + order.id + '/boncengan', other.token, { driver_id: partner.driverId })).statusCode).toBe(404);
  });

  it('the second driver sees the order read-only with their own share, and cannot act on it', async () => {
    const main = await newDriver();
    const partner = await newDriver();
    const outsider = await newDriver();
    const order = await create(main.token);
    expect((await call('POST', '/driver/orders/' + order.id + '/boncengan', main.token, { driver_id: partner.driverId })).statusCode).toBe(200);

    const list = (await call('GET', '/driver/orders?scope=active&limit=20', partner.token)).json().data as { id: string; my_role: string }[];
    expect(list.find((row) => row.id === order.id)?.my_role).toBe('BONCENGAN');
    const mainList = (await call('GET', '/driver/orders?scope=active&limit=20', main.token)).json().data as { id: string; my_role: string }[];
    expect(mainList.find((row) => row.id === order.id)?.my_role).toBe('MAIN');

    const view = (await call('GET', '/driver/orders/' + order.id, partner.token)).json().data as { my_role: string; customer_whatsapp: string; boncengan_driver: { code: string } | null; partner_share: { percent: number; delivery_fee: number; commission_amount: number } };
    expect(view.my_role).toBe('BONCENGAN');
    expect(view.customer_whatsapp).toBe('');
    // No phone number of the customer, the sender or a recipient reaches the second driver, in the detail or in the list.
    const phones = /\+62\d{8,}/;
    expect(JSON.stringify(view)).not.toMatch(phones);
    expect(JSON.stringify(list.find((row) => row.id === order.id))).not.toMatch(phones);
    expect(JSON.stringify(mainList.find((row) => row.id === order.id))).toMatch(phones);
    expect(view.partner_share.percent).toBe(40);
    const full = (await call('GET', '/driver/orders/' + order.id, main.token)).json().data as { delivery_fee: number; commission_amount: number };
    expect(view.partner_share.delivery_fee).toBe(full.delivery_fee - Math.round(full.delivery_fee * 0.6));
    expect(view.partner_share.commission_amount).toBe(Math.round(full.commission_amount * 0.4));

    expect((await call('POST', '/driver/orders/' + order.id + '/progress', partner.token, { progress_type: 'GOING_TO_PICKUP', expected_version: 1 })).statusCode).toBe(404);
    expect((await call('GET', '/driver/orders/' + order.id, outsider.token)).statusCode).toBe(404);
  });
});
