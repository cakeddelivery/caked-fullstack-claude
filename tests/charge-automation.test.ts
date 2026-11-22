import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { additionalCharges, orderEvents, setupCharges } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import { computeQuote, type PricingRules, type Rate } from '../src/modules/pricing/quote.js';
import { serviceWindow } from '../src/modules/pricing/window.js';
import { authHeader, createArea, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, tinyJpeg, uniquePhone, withDriverParties } from './helpers.js';

// 19:00 Jakarta is 12:00 UTC. Helper keeps the tests readable in Jakarta time.
const jakarta = (hhmm: string): Date => {
  const [h, m] = hhmm.split(':').map(Number);
  const utc = new Date(Date.UTC(2026, 9, 5, (h ?? 0) - 7, m ?? 0));
  return utc;
};
const HOURS = { opensAt: '07:00', closesAt: '22:00', nightStartsAt: '18:00', nightEndsAt: '22:00' };

describe('Automatic night and out-of-hours charges (Jakarta clock, area hours)', () => {
  it('turns night on inside the night window and off outside it', () => {
    expect(serviceWindow(HOURS, jakarta('19:00')).night).toBe(true);
    expect(serviceWindow(HOURS, jakarta('10:00')).night).toBe(false);
  });
  it('turns out-of-hours on before opening and after closing', () => {
    expect(serviceWindow(HOURS, jakarta('06:30')).out_of_operation).toBe(true);
    expect(serviceWindow(HOURS, jakarta('23:00')).out_of_operation).toBe(true);
    expect(serviceWindow(HOURS, jakarta('12:00')).out_of_operation).toBe(false);
  });
  it('handles a night window that crosses midnight', () => {
    const late = { ...HOURS, nightStartsAt: '22:00', nightEndsAt: '06:00' };
    expect(serviceWindow(late, jakarta('02:00')).night).toBe(true);
    expect(serviceWindow(late, jakarta('12:00')).night).toBe(false);
  });
  it('charges nothing automatically when the area has no hours, or never closes', () => {
    expect(serviceWindow(null, jakarta('23:00'))).toEqual({ night: false, out_of_operation: false });
    expect(serviceWindow({ ...HOURS, opensAt: '00:00', closesAt: '00:00' }, jakarta('03:00')).out_of_operation).toBe(false);
  });
});

describe('Parkir and commission base (pure pricing)', () => {
  const RATE: Rate = { id: 'r1', regionKey: 'deket', regionName: 'Deket', tariffType: 'LAMKOT', amount: 10000 };
  const rules = (charges: PricingRules['charges'] = {}): PricingRules => ({
    service: { id: 's1', code: 'ED_SEND', name: 'Ed Send', fareRatio: 1, minimumFare: 0, sameDirectionSurcharge: 0, active: true },
    commission: { ruleId: 'c1', percent: 10 }, charges, quantityTiers: [],
  });
  const base = { tariff_type: 'LAMKOT' as const, route: 'BEDA_ARAH' as const, destination_region: 'Deket', order_count: 0, extra_stops: 0, waiting_minutes: 0, night: false, rain: false, out_of_operation: false, round_trip: false };

  it('adds parking to the bill but not to the commission base', () => {
    const quote = computeQuote({ ...base, parking_amount: 3000 }, [RATE], rules());
    expect(quote.parkingAmount).toBe(3000);
    expect(quote.additionalCharge).toBe(3000);
    expect(quote.lines.find((line) => line.code === 'PARKING')?.amount).toBe(3000);
    expect(quote.commissionAmount).toBe(1000); // 10% of the Rp10.000 ongkir only
  });
  it('takes commission from ongkir plus biaya tambahan, never from parking', () => {
    const charges: PricingRules['charges'] = {
      ORDER: { code: 'ORDER', name: 'Biaya per order', calculation: 'RATIO', ratioPercent: 10, minimumAmount: 2000, fixedAmount: null, thresholdAmount: null, thresholdMinutes: null, active: true },
    };
    const quote = computeQuote({ ...base, order_count: 1, parking_amount: 5000 }, [RATE], rules(charges));
    // Ongkir 10.000 + ORDER 2.000 (minimum) = 12.000; parking 5.000 excluded. 10% = 1.200.
    expect(quote.commissionAmount).toBe(1200);
    expect(quote.additionalCharge).toBe(2000 + 5000);
  });
});

describe.skipIf(!requireTestDatabase())('Waiting time is measured at pickup, and parking is billed on the order', () => {
  const databaseUrl = requireTestDatabase()!;
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-charge-'));
  const resources = createDatabase(databaseUrl);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let driver: { userId: string; driverId: string; token: string };

  const call = (method: 'GET' | 'POST', url: string, token: string | null, payload?: unknown) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...(token ? authHeader(token) : {}), ...(payload === undefined ? {} : { 'content-type': 'application/json' }), ...(method === 'POST' ? idem() : {}) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const body = (whatsapp: string, over: Record<string, unknown> = {}) => withDriverParties({
    service_code: 'ED_SEND', customer_name: 'Bu Sari', customer_whatsapp: whatsapp, pickup: { address: 'Toko Berkah, Jl. Lamongrejo 12' },
    destination: { address: 'Perumahan Deltasari Blok C7', region_name: 'Lamongan Kota' }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 0, payment_method: 'CASH_COD', ...over,
  });

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    areaId = await createArea(resources.db, 'CHG');
    await resources.db.insert(setupCharges).values({ areaId, regionName: 'Lamongan Kota', regionKey: regionKey('Lamongan Kota'), tariffType: 'LAMKOT', amount: 10000 });
    app = await buildApp(testConfig(databaseUrl, storageDir, 3015));
    driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('bills the parking the driver chose and leaves it out of commission', async () => {
    const created = await call('POST', '/driver/orders', driver.token, { ...body(uniquePhone()), parking_amount: 3000 });
    expect(created.statusCode).toBe(201);
    const order = created.json().data as { id: string; delivery_fee: number; additional_charge: number; total_amount: number; commission_amount: number };
    expect(order.additional_charge).toBeGreaterThanOrEqual(3000);
    expect(order.total_amount).toBe(order.delivery_fee + order.additional_charge);
    expect(order.commission_amount).toBe(Math.round((order.delivery_fee + order.additional_charge - 3000) * 0.15));
  });

  it('measures waiting from Tiba di Pickup to Pesanan Diambil and adds it to the bill and commission', async () => {
    const created = await call('POST', '/driver/orders', driver.token, body(uniquePhone()));
    const order = created.json().data as { id: string; total_amount: number; commission_amount: number };
    await call('POST', '/driver/orders/' + order.id + '/progress', driver.token, { progress_type: 'GOING_TO_PICKUP' });
    await call('POST', '/driver/orders/' + order.id + '/progress', driver.token, { progress_type: 'ARRIVED_PICKUP' });
    // Put the arrival 100 minutes back so the measured wait is known: the first 30 minutes are free, then every started 30 minutes from minute 31 counts (Cak Ed, 22 Nov 2026): 3 blocks.
    await resources.db.update(orderEvents).set({ occurredAt: new Date(Date.now() - 100 * 60_000) }).where(and(eq(orderEvents.orderId, order.id), eq(orderEvents.toStatus, 'ARRIVED_PICKUP')));
    const [waitingRule] = await resources.db.select().from(additionalCharges).where(eq(additionalCharges.code, 'WAITING'));
    const fixed = waitingRule?.fixedAmount ?? 0;
    expect(fixed).toBeGreaterThan(0);

    const picked = await call('POST', '/driver/orders/' + order.id + '/progress', driver.token, { progress_type: 'PICKED_UP', evidence_photo: tinyJpeg(21) });
    expect(picked.statusCode).toBe(200);

    const detail = (await call('GET', '/driver/orders/' + order.id, driver.token)).json().data as { total_amount: number; commission_amount: number; lines: { label: string; amount: number }[] };
    const waiting = detail.lines.find((line) => line.label.startsWith('Waktu tunggu'));
    expect(waiting?.amount).toBe(3 * fixed);
    expect(detail.total_amount).toBe(order.total_amount + 3 * fixed);
    expect(detail.commission_amount).toBeGreaterThan(order.commission_amount);
  });
});
