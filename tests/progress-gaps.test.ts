import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { eq } from 'drizzle-orm';
import { appSettings, setupCharges } from '../src/db/schema.js';
import { PROGRESS_GAPS_KEY } from '../src/modules/settings/progress-gaps.js';
import { regionKey } from '../src/modules/master/region.js';
import { authHeader, createActor, createArea, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, uniquePhone, withDriverParties } from './helpers.js';

const databaseUrl = requireTestDatabase();

/** Cak Ed, 22 Nov 2026: the Owner sets the wait before each progress step; the server default fills the steps not set. */
describe.skipIf(!databaseUrl)('Jeda progress per tahap diatur Owner', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-gaps-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let driver: { userId: string; driverId: string; token: string };
  let owner: { userId: string; token: string };
  let ops: { userId: string; token: string };
  const call = (method: 'GET' | 'POST' | 'PUT', url: string, token: string, payload?: unknown) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...authHeader(token), ...idem(), ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const steps = (over: Record<string, number>) => ({ GOING_TO_PICKUP: 0, ARRIVED_PICKUP: 0, PICKED_UP: 0, GOING_TO_CUSTOMER: 0, ARRIVED_CUSTOMER: 0, COMPLETED: 0, ...over });
  const gaps = (over: Record<string, number>) => ({ gaps: steps(over) });

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    const areaId = await createArea(resources.db, 'GAP');
    await resources.db.insert(setupCharges).values({ areaId, regionName: 'Lamongan Kota', regionKey: regionKey('Lamongan Kota'), tariffType: 'LAMKOT', amount: 10000 });
    app = await buildApp({ ...testConfig(databaseUrl!, storageDir, 3318), progressGapSeconds: 120 });
    driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    owner = await createActor(resources.db, 'OWNER', 'Owner Jeda', { type: 'GLOBAL' }, { elevated: true });
    ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops Jeda');
  });
  afterAll(async () => {
    // The stored setting is shared by every test file on this database: remove it so others keep the server default.
    await resources.db.delete(appSettings).where(eq(appSettings.key, PROGRESS_GAPS_KEY));
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('only the Owner changes it; each step uses its own wait, 0 means none', async () => {
    const shown = (await call('GET', '/admin/settings/progress-gaps', owner.token)).json().data;
    expect(shown.default_seconds).toBe(120);
    expect(shown.gaps.ARRIVED_PICKUP).toBe(120);
    expect((await call('PUT', '/admin/settings/progress-gaps', ops.token, gaps({}))).statusCode).toBe(403);
    // Jarak lokasi sama (Cak Ed, 23 Nov 2026): 100 m by default, the Owner changes it, and saving the waits alone keeps it.
    expect(shown.same_spot_radius_m).toBe(100);
    expect((await call('PUT', '/admin/settings/progress-gaps', owner.token, { same_spot_radius_m: 5 })).statusCode).toBe(400);
    const radiusSaved = await call('PUT', '/admin/settings/progress-gaps', owner.token, { same_spot_radius_m: 250 });
    expect(radiusSaved.json().data.same_spot_radius_m).toBe(250);
    expect((await call('PUT', '/admin/settings/progress-gaps', owner.token, gaps({}))).json().data.same_spot_radius_m).toBe(250);
    expect((await call('PUT', '/admin/settings/progress-gaps', owner.token, { same_spot_radius_m: 100 })).json().data.same_spot_radius_m).toBe(100);
    expect((await call('PUT', '/admin/settings/progress-gaps', owner.token, gaps({ ARRIVED_PICKUP: 4000 }))).statusCode).toBe(400);
    // Per service (Cak Ed, 23 Nov 2026): Send waits 5 minutes before Tiba Di Alamat Jemput, Food not at all.
    expect((await call('PUT', '/admin/settings/progress-gaps', owner.token, { services: { NOPE: steps({}) } })).statusCode).toBe(422);
    const saved = await call('PUT', '/admin/settings/progress-gaps', owner.token, { ...gaps({}), services: { ED_SEND: steps({ ARRIVED_PICKUP: 300 }), ED_FOOD: steps({}) } });
    expect(saved.statusCode, saved.body).toBe(200);
    const listed = saved.json().data.services as { code: string; gaps: Record<string, number> }[];
    expect(listed.find((service) => service.code === 'ED_SEND')?.gaps.ARRIVED_PICKUP).toBe(300);
    expect(listed.find((service) => service.code === 'ED_FOOD')?.gaps.ARRIVED_PICKUP).toBe(0);

    const created = await call('POST', '/driver/orders', driver.token, withDriverParties({
      service_code: 'ED_SEND', customer_name: 'Bu Sari', customer_whatsapp: uniquePhone(), pickup: { address: 'Toko Berkah, Jl. Lamongrejo 12' },
      destination: { address: 'Perumahan Deltasari Blok C7', region_name: 'Lamongan Kota' }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 1, payment_method: 'CASH_COD',
    }));
    expect(created.statusCode, created.body).toBe(201);
    const id = created.json().data.id as string;
    const step = (type: string) => call('POST', '/driver/orders/' + id + '/progress', driver.token, { progress_type: type });
    expect((await step('GOING_TO_PICKUP')).statusCode).toBe(200);
    const early = await step('ARRIVED_PICKUP');
    expect(early.json().error.code).toBe('PROGRESS_TOO_SOON');
    expect(early.json().error.details.retry_after_seconds).toBeGreaterThan(200);
    expect((await call('GET', '/driver/orders/' + id, driver.token)).json().data.progress_wait_seconds).toBeGreaterThan(200);
    // The Owner lowers it: the driver may go on at once; the next step has no wait either.
    expect((await call('PUT', '/admin/settings/progress-gaps', owner.token, { services: { ED_SEND: steps({}) } })).statusCode).toBe(200);
    expect((await step('ARRIVED_PICKUP')).statusCode).toBe(200);
    expect((await step('PICKED_UP')).statusCode).toBe(200);
  });
});
