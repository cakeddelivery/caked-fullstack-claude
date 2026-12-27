import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { additionalCharges, auditLogs, commissionRules, serviceTypes } from '../src/db/schema.js';
import { authHeader, createActor, createArea, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Master data: areas, services, tariffs, charges, commission, hours, geofence', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let owner: { userId: string; token: string };
  let plainOwner: { userId: string; token: string };
  let ops: { userId: string; token: string };
  let hrd: { userId: string; token: string };
  let finance: { userId: string; token: string };
  let driver: { token: string };

  const call = (method: 'GET' | 'POST' | 'PATCH' | 'PUT', url: string, token: string, payload?: unknown, headers: Record<string, string> = {}) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...authHeader(token), ...headers, ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const region = (suffix: string) => 'Kecamatan ' + suffix + Date.now().toString(36);

  beforeAll(async () => {
    ({ areaId } = await prepareDatabase(resources.db));
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3005));
    owner = await createActor(resources.db, 'OWNER', 'Owner Elevated', { type: 'GLOBAL' }, { elevated: true });
    plainOwner = await createActor(resources.db, 'OWNER', 'Owner Biasa');
    ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops Master');
    hrd = await createActor(resources.db, 'HRD', 'HRD Master');
    finance = await createActor(resources.db, 'FINANCE_ADMIN', 'Finance Master');
    driver = await createDriver(resources.db, await createArea(resources.db, 'MST'));
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('seeds the service catalogue, charge rules and a 15 percent commission per service', async () => {
    const services = await resources.db.select().from(serviceTypes);
    expect(services.map((row) => row.code)).toEqual(expect.arrayContaining(['ED_FOOD', 'ED_BIKE', 'ED_SEND', 'ED_SHOP', 'ED_CAR', 'ED_RANDOM']));
    const charges = await resources.db.select().from(additionalCharges);
    expect(charges.map((row) => row.code).sort()).toEqual(['CASH_ADMIN', 'EXTRA_STOP', 'NIGHT', 'ORDER', 'OUT_OF_OPERATION', 'RAIN', 'ROUND_TRIP', 'SPECIAL_FEE', 'WAITING']);
    const rules = await resources.db.select().from(commissionRules).where(eq(commissionRules.status, 'ACTIVE'));
    expect(rules.length).toBeGreaterThanOrEqual(5);
    expect(new Set(rules.map((rule) => Number(rule.percent)))).toContain(15);
  });

  it('lets admin roles read master data but keeps drivers out', async () => {
    for (const path of ['/admin/service-types', '/admin/additional-charges', '/admin/setup-charges', '/admin/areas']) {
      expect((await call('GET', path, hrd.token)).statusCode).toBe(200);
      expect((await call('GET', path, finance.token)).statusCode).toBe(200);
    }
    expect((await call('GET', '/admin/service-types', driver.token)).statusCode).toBe(403);
    expect((await app.inject('/api/v1/admin/service-types')).statusCode).toBe(401);
  });

  it('treats every change as CRITICAL: Owner only, and only with fresh verification', async () => {
    const body = { area_id: areaId, region_name: region('A'), tariff_type: 'LAMKOT', amount: 12000 };
    expect((await call('POST', '/admin/setup-charges', ops.token, body, idem())).statusCode).toBe(403);
    const stale = await call('POST', '/admin/setup-charges', plainOwner.token, body, idem());
    expect(stale.statusCode).toBe(403);
    expect(stale.json().error.code).toBe('ELEVATION_REQUIRED');
    expect((await call('POST', '/admin/setup-charges', owner.token, body, idem())).statusCode).toBe(201);
  });

  it('creates tariffs, blocks duplicates that only differ in spelling, and audits every change', async () => {
    const name = region('B');
    const created = await call('POST', '/admin/setup-charges', owner.token, { area_id: areaId, region_name: name, tariff_type: 'LAMKOT', amount: 15000 }, idem());
    expect(created.statusCode).toBe(201);
    const chargeId = created.json().data.id as string;

    for (const variant of [name.toUpperCase(), '  ' + name + '  - Lamkot', name + ' (Lamkot)']) {
      const duplicate = await call('POST', '/admin/setup-charges', owner.token, { area_id: areaId, region_name: variant, tariff_type: 'LAMKOT', amount: 1000 }, idem());
      expect(duplicate.statusCode).toBe(409);
      expect(duplicate.json().error.code).toBe('TARIFF_ALREADY_EXISTS');
    }
    expect((await call('POST', '/admin/setup-charges', owner.token, { area_id: areaId, region_name: name, tariff_type: 'NO_LAMKOT', amount: 9000 }, idem())).statusCode).toBe(201);

    const updated = await call('PATCH', '/admin/setup-charges/' + chargeId, owner.token, { amount: 17000 });
    expect(updated.json().data.amount).toBe(17000);
    const [log] = await resources.db.select().from(auditLogs).where(and(eq(auditLogs.entityId, chargeId), eq(auditLogs.action, 'master.setup_charge.updated')));
    expect(log!.beforeData).toMatchObject({ amount: 15000 });
    expect(log!.afterData).toMatchObject({ amount: 17000 });

    const off = await call('PATCH', '/admin/setup-charges/' + chargeId, owner.token, { status: 'INACTIVE' });
    expect(off.json().data.status).toBe('INACTIVE');
    const active = (await call('GET', '/admin/setup-charges?q=' + encodeURIComponent(name), hrd.token)).json().data;
    expect(active.map((row: { tariff_type: string }) => row.tariff_type)).toEqual(['NO_LAMKOT']);
    expect((await call('POST', '/admin/setup-charges', owner.token, { area_id: areaId, region_name: name, tariff_type: 'LAMKOT', amount: 16000 }, idem())).statusCode).toBe(201);
  });

  it('validates tariff input and replays an idempotent create', async () => {
    expect((await call('POST', '/admin/setup-charges', owner.token, { area_id: areaId, region_name: 'X', tariff_type: 'LAMKOT', amount: 0 }, idem())).statusCode).toBe(400);
    expect((await call('POST', '/admin/setup-charges', owner.token, { area_id: areaId, region_name: region('C'), tariff_type: 'AMBIL', amount: 5000 }, idem())).statusCode).toBe(400);
    expect((await call('POST', '/admin/setup-charges', owner.token, { area_id: areaId, region_name: region('C'), tariff_type: 'LAMKOT', amount: 5000 })).json().error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    const body = { area_id: areaId, region_name: region('D'), tariff_type: 'LAMKOT', amount: 5000 };
    const headers = idem();
    const first = await call('POST', '/admin/setup-charges', owner.token, body, headers);
    const second = await call('POST', '/admin/setup-charges', owner.token, body, headers);
    expect(second.json().data.id).toBe(first.json().data.id);
    expect(second.headers['idempotent-replayed']).toBe('true');
  });

  it('pages through tariffs with a stable cursor', async () => {
    const first = await call('GET', '/admin/setup-charges?limit=2', finance.token);
    expect(first.json().data).toHaveLength(2);
    expect(first.json().meta.page.has_more).toBe(true);
    const next = await call('GET', '/admin/setup-charges?limit=2&cursor=' + encodeURIComponent(first.json().meta.page.next_cursor), finance.token);
    const ids = new Set([...first.json().data, ...next.json().data].map((row: { id: string }) => row.id));
    expect(ids.size).toBe(next.json().data.length + 2);
    expect((await call('GET', '/admin/setup-charges?tariff_type=SEBAGIAN', hrd.token)).statusCode).toBe(400);
  });

  it('updates a service and rejects out-of-range pricing', async () => {
    const services = (await call('GET', '/admin/service-types', hrd.token)).json().data as { id: string; code: string; commission_percent: number }[];
    const send = services.find((row) => row.code === 'ED_SEND')!;
    expect(send.commission_percent).toBe(15);
    const changed = await call('PATCH', '/admin/service-types/' + send.id, owner.token, { fare_ratio: 1.25, minimum_fare: 8000 });
    expect(changed.json().data).toMatchObject({ fare_ratio: 1.25, minimum_fare: 8000 });
    expect((await call('PATCH', '/admin/service-types/' + send.id, owner.token, { fare_ratio: 0 })).statusCode).toBe(400);
    expect((await call('PATCH', '/admin/service-types/' + send.id, owner.token, {})).statusCode).toBe(400);
    await call('PATCH', '/admin/service-types/' + send.id, owner.token, { fare_ratio: 1, minimum_fare: 0 });
  });

  it('versions commission instead of overwriting it', async () => {
    const services = (await call('GET', '/admin/service-types', hrd.token)).json().data as { id: string; code: string }[];
    const food = services.find((row) => row.code === 'ED_FOOD')!;
    const set = await call('PUT', '/admin/service-types/' + food.id + '/commission', owner.token, { percent: 12.5 });
    expect(set.json().data).toMatchObject({ percent: 12.5, unchanged: false });
    expect((await call('PUT', '/admin/service-types/' + food.id + '/commission', owner.token, { percent: 12.5 })).json().data.unchanged).toBe(true);
    const history = (await call('GET', '/admin/service-types/' + food.id + '/commission', finance.token)).json().data as { percent: number; status: string }[];
    expect(history.filter((row) => row.status === 'ACTIVE')).toHaveLength(1);
    expect(history.some((row) => row.status === 'SUPERSEDED' && row.percent === 15)).toBe(true);
    expect((await call('PUT', '/admin/service-types/' + food.id + '/commission', owner.token, { percent: 101 })).statusCode).toBe(400);
    await call('PUT', '/admin/service-types/' + food.id + '/commission', owner.token, { percent: 15 });
  });

  it('edits charge rules by their own kind only', async () => {
    const night = await call('PATCH', '/admin/additional-charges/NIGHT', owner.token, { ratio_percent: 25, threshold_amount: 25000 });
    expect(night.json().data).toMatchObject({ ratio_percent: 25, threshold_amount: 25000 });
    expect((await call('PATCH', '/admin/additional-charges/WAITING', owner.token, { ratio_percent: 10 })).json().error.code).toBe('CHARGE_KIND_MISMATCH');
    expect((await call('PATCH', '/admin/additional-charges/RAIN', owner.token, { fixed_amount: 3000 })).json().error.code).toBe('CHARGE_KIND_MISMATCH');
    expect((await call('PATCH', '/admin/additional-charges/BOGUS', owner.token, { minimum_amount: 1 })).statusCode).toBe(400);
    await call('PATCH', '/admin/additional-charges/NIGHT', owner.token, { ratio_percent: 20, threshold_amount: 20000 });
  });

  it('stores operating hours and the geofence per area, validating both', async () => {
    const own = await createArea(resources.db, 'CFG');
    const hours = { opens_at: '06:30', closes_at: '23:00', night_starts_at: '18:30', night_ends_at: '23:00' };
    expect((await call('PUT', '/admin/areas/' + own + '/operating-hours', owner.token, hours)).statusCode).toBe(200);
    expect((await call('PUT', '/admin/areas/' + own + '/operating-hours', owner.token, { ...hours, opens_at: '25:00' })).statusCode).toBe(400);
    const fence = { name: 'Titik Nol', latitude: -7.12, longitude: 112.415, radius_m: 10000, enforced: true };
    expect((await call('PUT', '/admin/areas/' + own + '/geofence', owner.token, fence)).statusCode).toBe(200);
    expect((await call('PUT', '/admin/areas/' + own + '/geofence', owner.token, { ...fence, radius_m: 10 })).statusCode).toBe(400);
    expect((await call('PUT', '/admin/areas/' + own + '/geofence', owner.token, { ...fence, radius_m: 2000, enforced: false })).statusCode).toBe(200);
    const settings = (await call('GET', '/admin/areas/' + own + '/settings', hrd.token)).json().data;
    expect(settings.operating_hours).toEqual(hours);
    expect(settings.geofence).toMatchObject({ name: 'Titik Nol', radius_m: 2000, enforced: false, latitude: -7.12 });
    expect((await call('PUT', '/admin/areas/' + own + '/geofence', ops.token, fence)).statusCode).toBe(403);
  });

  it('creates and renames areas with unique codes', async () => {
    const code = 'T' + Date.now().toString(36).slice(-5).toUpperCase();
    const created = await call('POST', '/admin/areas', owner.token, { code, name: 'Area Baru' }, idem());
    expect(created.statusCode).toBe(201);
    expect((await call('POST', '/admin/areas', owner.token, { code, name: 'Duplikat' }, idem())).json().error.code).toBe('AREA_CODE_TAKEN');
    expect((await call('POST', '/admin/areas', owner.token, { code: 'a b', name: 'Salah' }, idem())).statusCode).toBe(400);
    const renamed = await call('PATCH', '/admin/areas/' + created.json().data.id, owner.token, { name: 'Area Diganti' });
    expect(renamed.json().data.name).toBe('Area Diganti');
    const settings = (await call('GET', '/admin/areas/' + created.json().data.id + '/settings', hrd.token)).json().data;
    expect(settings.operating_hours).toMatchObject({ opens_at: '07:00', closes_at: '22:00' });
  });

  it('manages units per service family, rejecting a duplicate name within the same family', async () => {
    expect((await call('GET', '/admin/master/units', hrd.token)).statusCode).toBe(200);
    const name = 'Loyang Unik ' + Date.now().toString(36);
    const created = await call('POST', '/admin/master/units', owner.token, { service_family: 'FOOD', name }, idem());
    expect(created.statusCode).toBe(201);
    expect((await call('POST', '/admin/master/units', owner.token, { service_family: 'FOOD', name: '  ' + name.toLowerCase() + '  ' }, idem())).json().error.code).toBe('UNIT_NAME_TAKEN');
    expect((await call('POST', '/admin/master/units', owner.token, { service_family: 'BIKE', name }, idem())).statusCode).toBe(201);
    // The pet list for Ed Send is master data: the six starting pets are seeded and an admin can add more (1 Des 2026).
    const pets = (await call('GET', '/admin/master/units', owner.token)).json().data.filter((u: { service_family: string }) => u.service_family === 'HEWAN').map((u: { name: string }) => u.name);
    expect(pets).toEqual(expect.arrayContaining(['Ayam', 'Kucing', 'Kelinci', 'Kura-kura', 'Ular', 'Bunglon']));
    expect((await call('POST', '/admin/master/units', owner.token, { service_family: 'HEWAN', name: 'Hamster ' + Date.now().toString(36) }, idem())).statusCode).toBe(201);
    expect((await call('POST', '/admin/master/units', plainOwner.token, { service_family: 'BIKE', name: 'Butuh Elevasi ' + Date.now().toString(36) }, idem())).statusCode).toBe(403);
    const updated = await call('PATCH', '/admin/master/units/' + created.json().data.id, owner.token, { status: 'INACTIVE' });
    expect(updated.statusCode).toBe(200);
    const list = (await call('GET', '/admin/master/units', hrd.token)).json().data;
    expect(list.find((row: { id: string }) => row.id === created.json().data.id)).toMatchObject({ status: 'INACTIVE' });
  });

  it('versions the Merchant admin fee like commission, keeping changes Owner-only while any admin role can read it (AGENTS.md §6.1)', async () => {
    expect((await call('GET', '/admin/merchant-fee', hrd.token)).statusCode).toBe(200);
    const seeded = (await call('GET', '/admin/merchant-fee', finance.token)).json().data as { amount: number; status: string }[];
    expect(seeded.find((row) => row.status === 'ACTIVE')).toMatchObject({ amount: 500 });

    expect((await call('PUT', '/admin/merchant-fee', ops.token, { amount: 1000 })).statusCode).toBe(403);
    expect((await call('PUT', '/admin/merchant-fee', plainOwner.token, { amount: 1000 })).json().error.code).toBe('ELEVATION_REQUIRED');
    expect((await call('PUT', '/admin/merchant-fee', owner.token, { amount: -1 })).statusCode).toBe(400);

    const changed = await call('PUT', '/admin/merchant-fee', owner.token, { amount: 750 });
    expect(changed.json().data).toMatchObject({ amount: 750, unchanged: false });
    expect((await call('PUT', '/admin/merchant-fee', owner.token, { amount: 750 })).json().data.unchanged).toBe(true);

    const history = (await call('GET', '/admin/merchant-fee', finance.token)).json().data as { amount: number; status: string }[];
    expect(history.filter((row) => row.status === 'ACTIVE')).toHaveLength(1);
    expect(history.find((row) => row.status === 'ACTIVE')).toMatchObject({ amount: 750 });
    expect(history.some((row) => row.status === 'SUPERSEDED' && row.amount === 500)).toBe(true);

    await call('PUT', '/admin/merchant-fee', owner.token, { amount: 500 });
  });

  it('manages quantity tiers per service (not per family), computed later by the pricing engine', async () => {
    const [food] = (await call('GET', '/admin/service-types', hrd.token)).json().data.filter((row: { code: string }) => row.code === 'ED_FOOD');
    expect(food).toBeTruthy();
    const created = await call('POST', '/admin/master/quantity-tiers', owner.token, { service_code: 'ED_FOOD', min_qty: 1, max_qty: 10, ratio_percent: 0 }, idem());
    expect(created.statusCode).toBe(201);
    expect((await call('POST', '/admin/master/quantity-tiers', owner.token, { service_code: 'ED_FOOD', min_qty: 11, max_qty: 20, ratio_percent: 30 }, idem())).statusCode).toBe(201);
    expect((await call('POST', '/admin/master/quantity-tiers', owner.token, { service_code: 'ED_FOOD', min_qty: 5, max_qty: 1, ratio_percent: 0 }, idem())).statusCode).toBe(422);
    expect((await call('POST', '/admin/master/quantity-tiers', owner.token, { service_code: 'UNKNOWN_CODE', min_qty: 0, max_qty: null, ratio_percent: 0 }, idem())).statusCode).toBe(404);
    const updated = await call('PATCH', '/admin/master/quantity-tiers/' + created.json().data.id, owner.token, { ratio_percent: 5 });
    expect(updated.json().data.ratio_percent).toBe(5);
    const list = (await call('GET', '/admin/master/quantity-tiers', hrd.token)).json().data;
    expect(list.filter((row: { service_code: string }) => row.service_code === 'ED_FOOD').length).toBeGreaterThanOrEqual(2);
    // ED_FOOD is a real, shared service other test files price orders against — deactivate what this test created so it stops affecting them.
    for (const row of list.filter((item: { service_code: string }) => item.service_code === 'ED_FOOD')) await call('PATCH', '/admin/master/quantity-tiers/' + row.id, owner.token, { status: 'INACTIVE' });
  });
});
