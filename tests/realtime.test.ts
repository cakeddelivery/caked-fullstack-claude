import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { eq } from 'drizzle-orm';
import { driverLocations, setupCharges } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import { authHeader, createActor, createArea, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, tinyJpeg, uniquePhone, withDriverParties } from './helpers.js';

const databaseUrl = requireTestDatabase();
const PORT = 3071;

/** A minimal reader of a text/event-stream response: resolves with the events received so far when `until` is satisfied. */
async function openStream(path: string, headers: Record<string, string> = {}) {
  const controller = new AbortController();
  const response = await fetch('http://127.0.0.1:' + PORT + path, { headers: { accept: 'text/event-stream', ...headers }, signal: controller.signal });
  const events: string[] = [];
  const reader = response.body?.getReader();
  let buffer = '';
  const pump = (async () => {
    if (!reader) return;
    const decoder = new TextDecoder();
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let cut = buffer.indexOf('\n\n');
        while (cut >= 0) { events.push(buffer.slice(0, cut)); buffer = buffer.slice(cut + 2); cut = buffer.indexOf('\n\n'); }
      }
    } catch { /* aborted */ }
  })();
  const waitFor = async (match: (event: string) => boolean, ms = 3000): Promise<string> => {
    const end = Date.now() + ms;
    while (Date.now() < end) { const hit = events.find(match); if (hit) return hit; await new Promise((resolve) => setTimeout(resolve, 20)); }
    throw new Error('event not received; got: ' + JSON.stringify(events));
  };
  return { response, events, waitFor, close: () => { controller.abort(); void pump; } };
}

describe.skipIf(!databaseUrl)('Realtime stream (SSE)', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let driver: { userId: string; driverId: string; token: string };
  let otherDriver: { userId: string; driverId: string; token: string };
  let admin: { token: string };
  let finance: { token: string };
  let merchant: { token: string };

  const call = (method: 'GET' | 'POST', url: string, token: string | null, payload?: unknown, headers: Record<string, string> = {}) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...(token ? authHeader(token) : {}), ...headers, ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const createOrder = async () => {
    const response = await call('POST', '/driver/orders', driver.token, withDriverParties({
      service_code: 'ED_SEND', customer_name: 'Bu Sari', customer_whatsapp: uniquePhone(), pickup: { address: 'Toko Berkah, Jl. Lamongrejo 12' },
      destination: { address: 'Perumahan Deltasari Blok C7', region_name: 'Lamongan Kota' }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 1, payment_method: 'CASH_COD',
    }), idem());
    if (response.statusCode !== 201) throw new Error('create failed: ' + response.statusCode + ' ' + response.body);
    return response.json().data as { id: string; portal_url: string };
  };

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    areaId = await createArea(resources.db, 'RTM');
    await resources.db.insert(setupCharges).values({ areaId, regionName: 'Lamongan Kota', regionKey: regionKey('Lamongan Kota'), tariffType: 'LAMKOT', amount: 10000 });
    app = await buildApp(testConfig(databaseUrl!, storageDir, PORT));
    await app.listen({ host: '127.0.0.1', port: PORT });
    driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    otherDriver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    admin = await createActor(resources.db, 'OWNER', 'rt-owner');
    finance = await createActor(resources.db, 'FINANCE_ADMIN', 'rt-finance', { type: 'GLOBAL' }, { elevated: true });
    merchant = await createActor(resources.db, 'MERCHANT', 'rt-merchant', { type: 'GLOBAL' });
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('refuses a stream without a session and answers 404 for an unknown invoice link', async () => {
    expect((await fetch('http://127.0.0.1:' + PORT + '/api/v1/realtime/stream')).status).toBe(401);
    expect((await fetch('http://127.0.0.1:' + PORT + '/api/v1/public/orders/' + 'x'.repeat(43) + '/stream')).status).toBe(404);
  });

  it('opens an event stream with the right headers and a first ready event', async () => {
    const stream = await openStream('/api/v1/realtime/stream', authHeader(driver.token));
    expect(stream.response.status).toBe(200);
    expect(stream.response.headers.get('content-type')).toContain('text/event-stream');
    expect(stream.response.headers.get('cache-control')).toContain('no-transform');
    await stream.waitFor((event) => event.includes('event: ready'));
    stream.close();
  });

  it('tells the customer page and the driver at once when a chat message arrives', async () => {
    const order = await createOrder();
    const token = order.portal_url.replace('/portal/', '');
    const customerStream = await openStream('/api/v1/public/orders/' + token + '/stream');
    const driverStream = await openStream('/api/v1/realtime/stream', authHeader(driver.token));
    const otherStream = await openStream('/api/v1/realtime/stream', authHeader(otherDriver.token));
    await customerStream.waitFor((event) => event.includes('event: ready'));
    await driverStream.waitFor((event) => event.includes('event: ready'));
    await otherStream.waitFor((event) => event.includes('event: ready'));

    const sent = await call('POST', '/driver/orders/' + order.id + '/messages', driver.token, { body: 'Saya sudah menuju lokasi Anda.' });
    expect(sent.statusCode).toBe(200);
    await customerStream.waitFor((event) => event.includes('"topic":"chat"'));

    const reply = await call('POST', '/public/orders/' + token + '/messages', null, { body: 'Baik, saya tunggu di depan.' });
    expect(reply.statusCode).toBe(200);
    await driverStream.waitFor((event) => event.includes('"topic":"chat"'));
    // Another driver never hears about someone else's order chat.
    expect(otherStream.events.some((event) => event.includes('"topic":"chat"'))).toBe(false);
    customerStream.close(); driverStream.close(); otherStream.close();
  });

  it('signals the Stay queue to the drivers of the area and the driver when the driver goes OFF BID', async () => {
    const mine = await openStream('/api/v1/realtime/stream', authHeader(driver.token));
    const neighbour = await openStream('/api/v1/realtime/stream', authHeader(otherDriver.token));
    const staff = await openStream('/api/v1/realtime/stream', authHeader(admin.token));
    await mine.waitFor((event) => event.includes('event: ready'));
    await neighbour.waitFor((event) => event.includes('event: ready'));
    await staff.waitFor((event) => event.includes('event: ready'));

    const changed = await call('POST', '/driver/status', otherDriver.token, { bid_status: 'OFF_BID' });
    expect(changed.statusCode).toBe(200);
    await mine.waitFor((event) => event.includes('"topic":"queue"'));
    await neighbour.waitFor((event) => event.includes('"topic":"queue"'));
    await staff.waitFor((event) => event.includes('"topic":"queue"'));
    mine.close(); neighbour.close(); staff.close();
  });

  it('tells staff a driver position changed, for the live map, without telling other drivers', async () => {
    const neighbour = await openStream('/api/v1/realtime/stream', authHeader(otherDriver.token));
    const staff = await openStream('/api/v1/realtime/stream', authHeader(admin.token));
    const shop = await openStream('/api/v1/realtime/stream', authHeader(merchant.token));
    await neighbour.waitFor((event) => event.includes('event: ready'));
    await staff.waitFor((event) => event.includes('event: ready'));
    await shop.waitFor((event) => event.includes('event: ready'));
    // ON BID carries a position (Cak Ed, 22 Des 2026), so the map hears about the driver right then.
    await call('POST', '/driver/status', driver.token, { bid_status: 'ON_BID', latitude: -7.12, longitude: 112.415 });
    await staff.waitFor((event) => event.includes('"topic":"location"'));
    await resources.db.update(driverLocations).set({ recordedAt: new Date(Date.now() - 60_000) }).where(eq(driverLocations.driverId, driver.driverId));
    const reported = await call('POST', '/driver/location', driver.token, { latitude: -7.1167, longitude: 112.4167, accuracy_m: 15 });
    expect(reported.statusCode).toBe(200);
    expect(reported.json().data.accepted).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(staff.events.filter((event) => event.includes('"topic":"location"')).length).toBeGreaterThanOrEqual(2);
    expect(neighbour.events.some((event) => event.includes('"topic":"location"'))).toBe(false);
    // A merchant account is not staff: it never hears the staff signals.
    expect(shop.events.some((event) => event.includes('"topic":"location"'))).toBe(false);
    neighbour.close(); staff.close(); shop.close();
  });

  it('shows a top-up request to Finance at once, and the verified balance to the driver at once', async () => {
    const staff = await openStream('/api/v1/realtime/stream', authHeader(finance.token));
    const mine = await openStream('/api/v1/realtime/stream', authHeader(driver.token));
    const neighbour = await openStream('/api/v1/realtime/stream', authHeader(otherDriver.token));
    await staff.waitFor((event) => event.includes('event: ready'));
    await mine.waitFor((event) => event.includes('event: ready'));
    await neighbour.waitFor((event) => event.includes('event: ready'));

    const submitted = await call('POST', '/driver/deposits', driver.token, { amount: 50000, proof: tinyJpeg(3), note: 'TF BCA' }, idem());
    expect(submitted.statusCode).toBe(201);
    await staff.waitFor((event) => event.includes('"topic":"finance"'));

    const approved = await call('POST', '/admin/finance/deposits/' + submitted.json().data.id + '/review', finance.token, { decision: 'APPROVE' });
    expect(approved.statusCode).toBe(200);
    await mine.waitFor((event) => event.includes('"topic":"wallet"'));
    // Another driver's balance and top-ups are none of their business.
    expect(neighbour.events.some((event) => event.includes('"topic":"wallet"') || event.includes('"topic":"finance"'))).toBe(false);
    staff.close(); mine.close(); neighbour.close();
  });
});
