import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { setupCharges } from '../src/db/schema.js';
import { postEntry } from '../src/modules/finance/ledger.js';
import { regionKey } from '../src/modules/master/region.js';
import { collectEvents } from '../src/modules/realtime/hub.js';
import { authHeader, createActor, createArea, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, uniquePhone, withDriverParties } from './helpers.js';

const databaseUrl = requireTestDatabase();
const PORT = 3072;

async function openStream(path: string, headers: Record<string, string>) {
  const controller = new AbortController();
  const response = await fetch('http://127.0.0.1:' + PORT + path, { headers: { accept: 'text/event-stream', ...headers }, signal: controller.signal });
  const events: string[] = [];
  const reader = response.body?.getReader();
  let buffer = '';
  void (async () => {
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
  return { events, waitFor, close: () => controller.abort() };
}

describe.skipIf(!databaseUrl)('Sound cues', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let driver: { userId: string; driverId: string; token: string };
  let otherDriver: { userId: string; driverId: string; token: string };
  let owner: { token: string };

  const call = (method: 'GET' | 'POST' | 'PUT', url: string, token: string | null, payload?: unknown, headers: Record<string, string> = {}) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...(token ? authHeader(token) : {}), ...headers, ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    areaId = await createArea(resources.db, 'SND');
    await resources.db.insert(setupCharges).values({ areaId, regionName: 'Lamongan Kota', regionKey: regionKey('Lamongan Kota'), tariffType: 'LAMKOT', amount: 10000 });
    app = await buildApp(testConfig(databaseUrl!, storageDir, PORT));
    await app.listen({ host: '127.0.0.1', port: PORT });
    driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    otherDriver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    owner = await createActor(resources.db, 'OWNER', 'snd-owner');
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('serves defaults to any signed-in device and lets only the Owner change the sounds', async () => {
    expect((await call('GET', '/settings/sounds', null)).statusCode).toBe(401);
    const initial = await call('GET', '/settings/sounds', driver.token);
    expect(initial.json().data).toEqual({ order_completed: { enabled: true, sound: 'lonceng' }, driver_reward: { enabled: true, sound: 'koin' } });

    const body = { order_completed: { enabled: true, sound: 'fanfare' }, driver_reward: { enabled: false, sound: 'kristal' } };
    expect((await call('PUT', '/admin/settings/sounds', driver.token, body)).statusCode).toBe(403);
    expect((await call('PUT', '/admin/settings/sounds', owner.token, { ...body, driver_reward: { enabled: true, sound: 'sirine' } })).statusCode).toBe(400);
    expect((await call('PUT', '/admin/settings/sounds', owner.token, body)).statusCode).toBe(200);
    expect((await call('GET', '/settings/sounds', driver.token)).json().data).toEqual(body);
  });

  it('rings the driver and staff when an order is completed, and nobody else', async () => {
    const created = await call('POST', '/driver/orders', driver.token, withDriverParties({
      service_code: 'ED_SEND', customer_name: 'Bu Sari', customer_whatsapp: uniquePhone(), pickup: { address: 'Toko Berkah, Jl. Lamongrejo 12' },
      destination: { address: 'Perumahan Deltasari Blok C7', region_name: 'Lamongan Kota' }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 1, payment_method: 'CASH_COD',
    }), idem());
    expect(created.statusCode).toBe(201);
    const order = created.json().data as { id: string };
    const mine = await openStream('/api/v1/realtime/stream', authHeader(driver.token));
    const other = await openStream('/api/v1/realtime/stream', authHeader(otherDriver.token));
    const staff = await openStream('/api/v1/realtime/stream', authHeader(owner.token));
    for (const stream of [mine, other, staff]) await stream.waitFor((event) => event.includes('event: ready'));

    for (const step of ['GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'PICKED_UP', 'GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER']) {
      const extra = step === 'PICKED_UP' ? { latitude: -7.12, longitude: 112.41, accuracy_m: 9 } : {};
      expect((await call('POST', '/driver/orders/' + order.id + '/progress', driver.token, { progress_type: step, ...extra })).statusCode).toBe(200);
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(mine.events.some((event) => event.includes('cue_order_completed'))).toBe(false);
    expect((await call('POST', '/driver/orders/' + order.id + '/progress', driver.token, { progress_type: 'COMPLETED' })).statusCode).toBe(200);
    await mine.waitFor((event) => event.includes('"topic":"cue_order_completed"'));
    await staff.waitFor((event) => event.includes('"topic":"cue_order_completed"'));
    expect(other.events.some((event) => event.includes('cue_order_completed'))).toBe(false);
    mine.close(); other.close(); staff.close();
  });

  const post = async (entry: { type: 'DAILY_REWARD' | 'DAILY_DUES'; amount: number; description: string }) => {
    const collected = collectEvents(() => resources.db.transaction((tx) => postEntry(tx, { driverId: driver.driverId, businessDate: '2026-11-10', ...entry })));
    await collected.result;
    return collected;
  };

  it('rings only the driver when a reward is posted, and not for fees', async () => {
    const reward = await post({ type: 'DAILY_REWARD', amount: 5000, description: 'Reward Level 1' });
    expect(reward.events.find((event) => event.topic === 'cue_driver_reward')?.to).toEqual(['driver:' + driver.driverId]);
    const fee = await post({ type: 'DAILY_DUES', amount: -1000, description: 'Iuran' });
    expect(fee.events.some((event) => event.topic === 'cue_driver_reward')).toBe(false);
  });
});
