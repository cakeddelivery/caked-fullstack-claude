import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { appSettings, drivers, setupCharges } from '../src/db/schema.js';
import { postEntry } from '../src/modules/finance/ledger.js';
import { regionKey } from '../src/modules/master/region.js';
import { collectEvents } from '../src/modules/realtime/hub.js';
import { authHeader, createActor, createArea, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, tinyJpeg, uniquePhone, withDriverParties } from './helpers.js';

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
    await resources.db.delete(appSettings).where(eq(appSettings.key, 'notification_sounds'));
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
    const initial = (await call('GET', '/settings/sounds', driver.token)).json().data;
    expect(initial.cues.order_completed).toEqual({ enabled: true, sound: 'lonceng', voice: false, roles: ['OPS_ADMIN', 'DRIVER'] });
    expect(initial.cues.customer_chat).toMatchObject({ voice: true, roles: ['DRIVER'] });
    expect(initial.cues.dispatch_offer).toMatchObject({ enabled: true, voice: true, roles: ['DRIVER'] });
    expect(initial.cues.merchant_ready).toMatchObject({ enabled: true, roles: ['DRIVER'] });
    expect(initial.cues.finance_topup.roles).toEqual(['FINANCE_ADMIN', 'DUTY_PHONE']);
    expect(initial.progress_steps).toContain('GOING_TO_CUSTOMER');

    const body = { cues: { ...initial.cues, driver_reward: { enabled: false, sound: 'kristal', voice: false, roles: ['DRIVER', 'OWNER'] } }, progress_steps: ['COMPLETED'] };
    expect((await call('PUT', '/admin/settings/sounds', driver.token, body)).statusCode).toBe(403);
    expect((await call('PUT', '/admin/settings/sounds', owner.token, { ...body, cues: { ...body.cues, driver_reward: { enabled: true, sound: 'sirine', voice: false, roles: [] } } })).statusCode).toBe(400);
    expect((await call('PUT', '/admin/settings/sounds', owner.token, { ...body, cues: { ...body.cues, driver_reward: { enabled: true, sound: 'koin', voice: false, roles: ['SATPAM'] } } })).statusCode).toBe(400);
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
    // Admin Ops hears each step as a spoken line with the driver's name; the driver's neighbour hears nothing.
    const spoken = await staff.waitFor((event) => event.includes('"topic":"cue_driver_progress"') && event.includes('COMPLETED'));
    const [row] = await resources.db.select({ username: drivers.username, code: drivers.driverCode }).from(drivers).where(eq(drivers.id, driver.driverId));
    // The line names the driver by Nama Stay (login username), never the full name.
    expect(JSON.parse(spoken.split('data: ')[1]!)).toMatchObject({ key: 'COMPLETED', text: 'Driver ' + (row!.username ?? row!.code) + ' telah menyelesaikan order' });
    expect(staff.events.some((event) => event.includes('menuju alamat tujuan'))).toBe(true);
    expect(other.events.some((event) => event.includes('cue_driver_progress'))).toBe(false);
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

  it('says so to staff when a driver tops up, and tells the driver when the customer writes', async () => {
    const staff = await openStream('/api/v1/realtime/stream', authHeader(owner.token));
    const mine = await openStream('/api/v1/realtime/stream', authHeader(driver.token));
    await staff.waitFor((event) => event.includes('event: ready'));
    await mine.waitFor((event) => event.includes('event: ready'));
    const submitted = await call('POST', '/driver/deposits', driver.token, { amount: 50000, proof: tinyJpeg(3), note: 'TF BCA' }, idem());
    expect(submitted.statusCode).toBe(201);
    const line = await staff.waitFor((event) => event.includes('"topic":"cue_finance_topup"'));
    expect(JSON.parse(line.split('data: ')[1]!).text).toMatch(/^Ada pengajuan top up baru dari Driver /);
    expect(mine.events.some((event) => event.includes('cue_finance_topup'))).toBe(false);

    const created = await call('POST', '/driver/orders', driver.token, withDriverParties({
      service_code: 'ED_SEND', customer_name: 'Bu Sari', customer_whatsapp: uniquePhone(), pickup: { address: 'Toko Berkah, Jl. Lamongrejo 12' },
      destination: { address: 'Perumahan Deltasari Blok C7', region_name: 'Lamongan Kota' }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 1, payment_method: 'CASH_COD',
    }), idem());
    const token = (created.json().data.portal_url as string).replace('/portal/', '');
    expect((await call('POST', '/public/orders/' + token + '/messages', null, { body: 'Sudah sampai mana, Kak?' })).statusCode).toBe(200);
    const chat = await mine.waitFor((event) => event.includes('"topic":"cue_customer_chat"'));
    expect(JSON.parse(chat.split('data: ')[1]!).text).toBe('Kak Bu Sari mengirimkan pesan, segera balas ya');
    staff.close(); mine.close();
  });
});
