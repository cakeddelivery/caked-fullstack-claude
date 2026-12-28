import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, asc, eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { orderEvents, setupCharges } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import { invoicePlaces } from '../src/shared/invoice-places.js';
import { authHeader, createActor, createArea, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, tinyJpeg, uniquePhone, withDriverParties } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Charge tunggu per outlet (Cak Ed, 28 Des 2026)', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-wait-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let driver: { userId: string; driverId: string; token: string };
  let owner: { userId: string; token: string };
  let photo = 0;

  const call = (method: 'GET' | 'POST', url: string, token: string, payload?: unknown) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...authHeader(token), ...(payload === undefined ? {} : { 'content-type': 'application/json' }), ...(method === 'POST' ? idem() : {}) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const created = async () => {
    const res = await call('POST', '/driver/orders', driver.token, withDriverParties({
      service_code: 'ED_FOOD', customer_name: 'Ayee', customer_whatsapp: uniquePhone(), pickup: { address: 'Jl. Pertama 1' },
      destination: { address: 'PT Contoh', region_name: 'Lamongan Kota' }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', payment_method: 'CASH_COD',
    }));
    expect(res.statusCode).toBe(201);
    return res.json().data.id as string;
  };
  const step = async (orderId: string, progress_type: string, extra: object = {}) => {
    const res = await call('POST', '/driver/orders/' + orderId + '/progress', driver.token, { progress_type, ...(progress_type === 'PICKED_UP' ? { evidence_photo: tinyJpeg(100 + photo++) } : {}), ...extra });
    expect(res.statusCode, res.body).toBe(200);
  };
  const addOutlet = async (orderId: string) => {
    const res = await call('POST', '/driver/orders/' + orderId + '/pickups', driver.token, { outlet_name: 'Outlet Dua', address: 'Jl. Kedua 2' });
    expect(res.statusCode, res.body).toBeLessThan(300);
  };
  /** Moves the latest press of a step back in time, as if the driver had waited since then. */
  const ago = async (orderId: string, status: string, minutes: number) => {
    const rows = await resources.db.select().from(orderEvents).where(and(eq(orderEvents.orderId, orderId), eq(orderEvents.toStatus, status), eq(orderEvents.eventType, 'order.progress'))).orderBy(asc(orderEvents.occurredAt));
    await resources.db.update(orderEvents).set({ occurredAt: new Date(Date.now() - minutes * 60_000) }).where(eq(orderEvents.id, rows.at(-1)!.id));
  };
  const waiting = async (orderId: string) => {
    const detail = (await call('GET', '/driver/orders/' + orderId, driver.token)).json().data as { lines: { label: string; amount: number }[] };
    return detail.lines.find((line) => line.label.startsWith('Waktu tunggu'))?.amount ?? 0;
  };
  /** Both outlets: waited `first` minutes at the first one and `second` at the other. */
  const twoOutlets = async (first: number, second: number) => {
    const id = await created();
    await addOutlet(id);
    await step(id, 'GOING_TO_PICKUP'); await step(id, 'ARRIVED_PICKUP'); await ago(id, 'ARRIVED_PICKUP', first + second + 1); await step(id, 'PICKED_UP');
    await ago(id, 'PICKED_UP', second + 1);
    await step(id, 'GOING_TO_PICKUP'); await step(id, 'ARRIVED_PICKUP'); await ago(id, 'ARRIVED_PICKUP', second); await step(id, 'PICKED_UP');
    return id;
  };

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    const areaId = await createArea(resources.db, 'WPO');
    await resources.db.insert(setupCharges).values({ areaId, regionName: 'Lamongan Kota', regionKey: regionKey('Lamongan Kota'), tariffType: 'LAMKOT', amount: 10000 });
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3027));
    driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    owner = await createActor(resources.db, 'OWNER', 'Owner Tunggu', { type: 'GLOBAL' }, { elevated: true });
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('keeps the first outlet waiting charge after the second outlet is added and picked up', async () => {
    const id = await created();
    await step(id, 'GOING_TO_PICKUP'); await step(id, 'ARRIVED_PICKUP'); await ago(id, 'ARRIVED_PICKUP', 35); await step(id, 'PICKED_UP');
    expect(await waiting(id)).toBe(5000);
    await addOutlet(id);
    await step(id, 'GOING_TO_PICKUP'); await step(id, 'ARRIVED_PICKUP');
    await step(id, 'PICKED_UP');
    expect(await waiting(id)).toBe(5000);
  });

  it('gives every outlet its own 30 free minutes and adds up the blocks', async () => {
    expect(await waiting(await twoOutlets(35, 35))).toBe(10000);
    expect(await waiting(await twoOutlets(25, 25))).toBe(0);
  });

  it('measures steps saved offline from when they were pressed, not when they arrived', async () => {
    const id = await created();
    await step(id, 'GOING_TO_PICKUP'); await ago(id, 'GOING_TO_PICKUP', 60);
    await step(id, 'ARRIVED_PICKUP', { queued: true, waited_seconds: 40 * 60 });
    await step(id, 'PICKED_UP', { queued: true, waited_seconds: 2 * 60 });
    expect(await waiting(id)).toBe(5000);
  });

  it('never counts an offline step from before the step it follows, and ignores the age on a live press', async () => {
    const id = await created();
    await step(id, 'GOING_TO_PICKUP');
    await step(id, 'ARRIVED_PICKUP', { queued: true, waited_seconds: 5 * 3600 });
    await step(id, 'PICKED_UP');
    expect(await waiting(id)).toBe(0);
    const live = await created();
    await step(live, 'GOING_TO_PICKUP'); await ago(live, 'GOING_TO_PICKUP', 90);
    await step(live, 'ARRIVED_PICKUP', { waited_seconds: 80 * 60 });
    await step(live, 'PICKED_UP');
    expect(await waiting(live)).toBe(0);
  });

  it('leaves the bill of a completed order alone when Admin saves its route again', async () => {
    const id = await created();
    await step(id, 'GOING_TO_PICKUP'); await step(id, 'ARRIVED_PICKUP'); await step(id, 'PICKED_UP');
    await step(id, 'GOING_TO_CUSTOMER'); await step(id, 'ARRIVED_CUSTOMER'); await step(id, 'COMPLETED', { evidence_photo: tinyJpeg(200) });
    await ago(id, 'ARRIVED_PICKUP', 120);
    const res = await call('POST', '/admin/orders/' + id + '/route-plan', owner.token, { order: ['P0', 'D0'] });
    expect(res.statusCode, res.body).toBe(200);
    expect(await waiting(id)).toBe(0);
  });

  it('puts every outlet of the order on the customer invoice', async () => {
    const id = await created();
    await addOutlet(id);
    const link = await call('POST', '/driver/orders/' + id + '/portal-link', driver.token, {});
    expect(link.statusCode, link.body).toBeLessThan(300);
    const token = (link.json().data.portal_url as string).split('/').at(-1)!;
    const view = await app.inject({ method: 'GET', url: '/api/v1/public/orders/' + token });
    expect(view.statusCode, view.body).toBe(200);
    expect(invoicePlaces(view.json().data).map((place) => [place.label, place.name, place.address])).toEqual([['Outlet 1', null, 'Jl. Pertama 1'], ['Outlet 2', 'Outlet Dua', 'Jl. Kedua 2'], ['Antar Ke', null, 'PT Contoh']]);
  });
});
