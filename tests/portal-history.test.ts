import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { auditLogs, customers, orderPortalLinks, setupCharges } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import { authHeader, createArea, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, uniquePhone, withDriverParties } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Order history from an invoice link (PostgreSQL integration)', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-history-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let driver: { token: string };
  let counter = 0;

  const call = (url: string, options: { method?: 'GET' | 'POST'; token?: string; payload?: unknown; headers?: Record<string, string> } = {}) =>
    app.inject({ method: options.method ?? 'GET', url: '/api/v1' + url, remoteAddress: `10.55.${Math.floor(++counter / 250)}.${counter % 250}`,
      headers: { ...(options.token ? authHeader(options.token) : {}), ...(options.headers ?? {}), ...(options.payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(options.payload === undefined ? {} : { payload: JSON.stringify(options.payload) }) });
  const create = async (whatsapp: string, name: string) => {
    const res = await call('/driver/orders', { method: 'POST', token: driver.token, headers: idem(), payload: withDriverParties({
      service_code: 'ED_SEND', customer_name: name, customer_whatsapp: whatsapp, pickup: { address: 'Toko Rahasia, Jl. Pahlawan 12' },
      destination: { address: 'Perumahan Rahasia Blok C7', region_name: 'Lamongan Kota' }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 1, payment_method: 'CASH_COD',
    }) });
    expect(res.statusCode).toBe(201);
    const data = res.json().data as { id: string; portal_url: string };
    return { id: data.id, token: data.portal_url.replace('/portal/', '') };
  };
  const history = (token: string, query = '') => call('/public/orders/' + token + '/history' + query);

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    const areaId = await createArea(resources.db, 'HST');
    await resources.db.insert(setupCharges).values({ areaId, regionName: 'Lamongan Kota', regionKey: regionKey('Lamongan Kota'), tariffType: 'LAMKOT', amount: 10000 });
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3089));
    driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
  });
  afterAll(async () => { await app?.close(); await resources.client.end(); rmSync(storageDir, { recursive: true, force: true }); });

  it("lists only the link's own customer, newest first, from any of that customer's links, without street addresses or the phone number", async () => {
    const phoneA = uniquePhone();
    const a1 = await create(phoneA, 'Bu Ani');
    const a2 = await create(phoneA, 'Bu Ani');
    const a3 = await create(phoneA, 'Bu Ani');
    const b1 = await create(uniquePhone(), 'Pak Budi');

    for (const link of [a3, a1]) { // the newest link and an old one both open the whole history
      const res = await history(link.token);
      expect(res.statusCode).toBe(200);
      const rows = res.json().data.orders as { id: string; status: string; total_amount: number; region_name: string }[];
      expect(rows.map((row) => row.id)).toEqual([a3.id, a2.id, a1.id]);
      expect(rows[0]).toMatchObject({ region_name: 'Lamongan Kota', total_amount: 14000, payment_status: expect.any(String) });
      expect(res.json().data.current_order_id).toBe(link.id);
      expect(res.body).not.toContain(b1.id);
      expect(res.body).not.toMatch(/Perumahan Rahasia|Toko Rahasia|Bu Ani|whatsapp|customer_id/i);
      expect(res.body).not.toContain(phoneA);
    }
    expect((await history(b1.token)).json().data.orders.map((row: { id: string }) => row.id)).toEqual([b1.id]);
  });

  it('pages through the history with a cursor', async () => {
    const phone = uniquePhone();
    const first = await create(phone, 'Bu Sari');
    const second = await create(phone, 'Bu Sari');
    const third = await create(phone, 'Bu Sari');
    const page1 = await history(third.token, '?limit=2');
    expect(page1.json().data.orders.map((row: { id: string }) => row.id)).toEqual([third.id, second.id]);
    expect(page1.json().meta.page).toMatchObject({ limit: 2, has_more: true });
    const page2 = await history(third.token, '?limit=2&cursor=' + encodeURIComponent(page1.json().meta.page.next_cursor));
    expect(page2.json().data.orders.map((row: { id: string }) => row.id)).toEqual([first.id]);
    expect(page2.json().meta.page.has_more).toBe(false);
    expect((await history(third.token, '?cursor=bukan-cursor')).statusCode).toBe(400);
    expect((await history(third.token, '?limit=500')).statusCode).toBe(400);
  });

  it("opens the customer's other orders in a reduced form, and never anyone else's", async () => {
    const phone = uniquePhone();
    const own1 = await create(phone, 'Bu Rina');
    const own2 = await create(phone, 'Bu Rina');
    const other = await create(uniquePhone(), 'Pak Doni');

    const detail = await call('/public/orders/' + own2.token + '/history/' + own1.id);
    expect(detail.statusCode).toBe(200);
    expect(detail.json().data).toMatchObject({ status: 'ASSIGNED', region_name: 'Lamongan Kota', driver_name: 'Driver Uji', invoice: { total_amount: 14000 } });
    expect(detail.json().data.invoice.lines.length).toBeGreaterThan(0);
    expect(detail.body).not.toMatch(/Perumahan Rahasia|Toko Rahasia|whatsapp_number|customer_id|driver_id/i);

    expect((await call('/public/orders/' + own2.token + '/history/' + other.id)).statusCode).toBe(404);
    expect((await call('/public/orders/' + own2.token + '/history/' + randomUUID())).statusCode).toBe(404);
    expect((await call('/public/orders/' + own2.token + '/history/not-a-uuid')).statusCode).toBe(400);
  });

  it('refuses an unknown, revoked or malformed link, and records who looked', async () => {
    expect((await history('a'.repeat(43))).statusCode).toBe(404);
    expect((await history('short')).statusCode).toBe(400);

    const phone = uniquePhone();
    const order = await create(phone, 'Bu Wati');
    expect((await history(order.token)).statusCode).toBe(200);
    const [customer] = await resources.db.select({ id: customers.id }).from(customers).where(eq(customers.whatsappNumber, phone));
    const viewed = await resources.db.select().from(auditLogs).where(and(eq(auditLogs.action, 'portal.history.viewed'), eq(auditLogs.entityId, customer!.id)));
    expect(viewed.length).toBeGreaterThan(0);

    await resources.db.update(orderPortalLinks).set({ revokedAt: new Date() }).where(eq(orderPortalLinks.orderId, order.id));
    expect((await history(order.token)).statusCode).toBe(404);
  });
});
