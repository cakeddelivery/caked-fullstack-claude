import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { customers, regionBoundaries, setupCharges } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import { applyMatches, chooseOwner, importJob, researchJob, startOsmImport, suggestBoundaries } from '../src/modules/regionmap/service.js';
import { authHeader, createActor, createArea, idem, prepareDatabase, requireTestDatabase, testConfig } from './helpers.js';

const databaseUrl = requireTestDatabase();
const square = (x: number, y: number, size = 0.01) => ({ type: 'Polygon', coordinates: [[[x, y], [x + size, y], [x + size, y + size], [x, y + size], [x, y]]] });
const feature = (name: string, kecamatan: string, x: number) => ({ type: 'Feature', properties: { name, kecamatan, kabupaten: 'Lamongan' }, geometry: square(x, -7.2) });

/** Cak Ed, 22 Nov 2026 (poin 26): region boundaries are imported from open data and matched by name; the Owner only confirms and draws the rest. */
describe.skipIf(!databaseUrl)('Peta Region', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-regionmap-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId: string;
  let owner: { userId: string; token: string };
  let ops: { userId: string; token: string };
  const call = (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, token: string, payload?: unknown) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...authHeader(token), ...idem(), ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  // Only this test's own area: the shared test database also holds regions of other test files (and of earlier runs).
  const list = async (status: string, q: string) => {
    const data = (await call('GET', '/admin/region-map/regions?status=' + status + '&q=' + encodeURIComponent(q) + '&limit=100', owner.token)).json().data as { total: number; items: { id: string | null; area_id: string; region_name: string; status: string; confidence: number }[] };
    return { ...data, items: data.items.filter((item) => item.area_id === areaId) };
  };
  const names = ['Tumenggungan, Lamongan, Lamongan', 'Sukoreme, Lamongan, Lamongan', 'Karanggeneng, Karanggeneng, Lamongan', 'Sukomalo, Lamongan, Lamongan', 'Banjarmendalan, Lamongan, Lamongan'];
  // A stand-in for the Overpass API: one kecamatan and one village inside it, as OpenStreetMap relations.
  const way = (x: number, y: number, size: number, role = 'outer') => ({ type: 'way', role, geometry: [[x, y], [x + size, y], [x + size, y + size], [x, y + size], [x, y]].map(([lon, lat]) => ({ lon: lon!, lat: lat! })) });
  const overpass = async (_url: string, init: { body: string }) => {
    const level = init.body.includes('admin_level%22%3D%226%22') ? '6' : '7';
    const elements = level === '6' ? [{ type: 'relation', id: 1, tags: { name: 'Lamongan', admin_level: '6' }, members: [way(112.8, -7.3, 0.2)] }]
      : [{ type: 'relation', id: 2, tags: { name: 'Banjar Mendalan', admin_level: '7' }, members: [way(112.85, -7.25, 0.01)] }];
    return { ok: true, status: 200, text: async () => JSON.stringify({ elements }) };
  };

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    areaId = await createArea(resources.db, 'RGM');
    for (const name of names) await resources.db.insert(setupCharges).values({ areaId, regionName: name, regionKey: regionKey(name), tariffType: 'LAMKOT', amount: 10000 });
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3331), { overpassFetcher: overpass });
    owner = await createActor(resources.db, 'OWNER', 'Owner Peta', { type: 'GLOBAL' }, { elevated: true });
    ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops Peta');
  });
  afterAll(async () => {
    // An import matches every region of the database, so also clean what it created for same-named regions of earlier runs.
    await resources.db.delete(regionBoundaries).where(inArray(regionBoundaries.regionKey, names.map(regionKey)));
    await resources.db.delete(setupCharges).where(eq(setupCharges.areaId, areaId));
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('only the Owner imports; the file is matched by name and spelling', async () => {
    const file = { type: 'FeatureCollection', features: [feature('Tumenggungan', 'Lamongan', 112.4), feature('Sukorame', 'Lamongan', 112.5), feature('Sukomalo', 'Kedungpring', 112.6)] };
    expect((await call('POST', '/admin/region-map/import-file', ops.token, file)).statusCode).toBe(403);
    expect((await call('POST', '/admin/region-map/import-file', owner.token, { type: 'FeatureCollection', features: [] })).statusCode).toBe(422);
    const imported = await call('POST', '/admin/region-map/import-file', owner.token, file);
    expect(imported.statusCode, imported.body).toBe(200);
    expect(imported.json().data.exact).toBeGreaterThanOrEqual(1);

    const active = (await list('active', 'Lamongan')).items.map((item) => item.region_name);
    expect(active).toContain('Tumenggungan, Lamongan, Lamongan');
    expect(active).toContain('Sukoreme, Lamongan, Lamongan');
    expect((await list('pending', 'Sukomalo')).items[0]?.confidence).toBe(60);
    expect((await list('not_found', 'Karanggeneng')).items).toHaveLength(1);
    expect((await call('GET', '/admin/region-map/summary', ops.token)).statusCode).toBe(403);
  });

  it('a GPS point is located to the region whose boundary contains it', async () => {
    const inside = (await call('GET', '/admin/region-map/locate?lat=-7.195&lng=112.405', ops.token)).json().data;
    expect(inside.match).toBe('INSIDE'); expect(inside.regions[0].region_name).toBe('Tumenggungan, Lamongan, Lamongan');
    expect((await call('GET', '/admin/region-map/locate?lat=-7.0&lng=112.0', ops.token)).json().data.match).toBe('NONE');
    // A pending match is not used until the Owner accepts it.
    expect((await call('GET', '/admin/region-map/locate?lat=-7.195&lng=112.605', ops.token)).json().data.match).toBe('NONE');
    // "Lokasi Saya" on the Marketplace: no login, only the region name.
    const open = await app.inject({ method: 'GET', url: '/api/v1/marketplace/locate?lat=-7.195&lng=112.405' });
    expect(open.statusCode, open.body).toBe(200);
    expect(open.json().data).toEqual({ match: 'INSIDE', regions: [{ region_name: 'Tumenggungan, Lamongan, Lamongan' }] });
    expect((await app.inject({ method: 'GET', url: '/api/v1/marketplace/locate?lat=-7.0&lng=112.0' })).json().data.match).toBe('NONE');
    expect((await app.inject({ method: 'GET', url: '/api/v1/marketplace/locate?lat=abc&lng=112.0' })).statusCode).toBe(400);
  });

  it('the Owner accepts a pending match, and a wrong one can be rejected', async () => {
    const pending = (await list('pending', 'Sukomalo')).items[0]!;
    expect((await call('POST', '/admin/region-map/boundaries/' + pending.id + '/accept', ops.token)).statusCode).toBe(403);
    expect((await call('POST', '/admin/region-map/boundaries/' + pending.id + '/accept', owner.token)).statusCode).toBe(200);
    expect((await call('POST', '/admin/region-map/boundaries/' + pending.id + '/accept', owner.token)).statusCode).toBe(409);
    expect((await call('GET', '/admin/region-map/locate?lat=-7.195&lng=112.605', owner.token)).json().data.match).toBe('INSIDE');
  });

  it('the Owner draws a boundary for a region nobody found, and a re-import keeps it', async () => {
    const [region] = (await list('not_found', 'Karanggeneng')).items;
    expect(region).toBeTruthy();
    const key = regionKey('Karanggeneng, Karanggeneng, Lamongan');
    expect((await call('PUT', '/admin/region-map/manual', owner.token, { area_id: areaId, region_key: key, geometry: { type: 'Polygon', coordinates: [[[112.7, -7.2], [112.7, -7.19]]] } })).statusCode).toBe(422);
    const saved = await call('PUT', '/admin/region-map/manual', owner.token, { area_id: areaId, region_key: key, geometry: square(112.7, -7.2) });
    expect(saved.statusCode, saved.body).toBe(200);
    expect((await call('GET', '/admin/region-map/locate?lat=-7.195&lng=112.705', owner.token)).json().data.regions[0].region_name).toBe('Karanggeneng, Karanggeneng, Lamongan');
    expect((await list('not_found', 'Karanggeneng')).items).toHaveLength(0);
    const again = await call('POST', '/admin/region-map/import-file', owner.token, { type: 'FeatureCollection', features: [feature('Tumenggungan', 'Lamongan', 112.4)] });
    expect(again.json().data.kept).toBeGreaterThanOrEqual(2);
    expect((await call('GET', '/admin/region-map/locate?lat=-7.195&lng=112.705', owner.token)).json().data.match).toBe('INSIDE');
  });

  it('shows the boundaries inside a viewport for the map', async () => {
    const view = (await call('GET', '/admin/region-map/boundaries?min_lng=112.3&min_lat=-7.3&max_lng=112.8&max_lat=-7.1', owner.token)).json().data;
    expect(view.type).toBe('FeatureCollection');
    expect(view.features.length).toBeGreaterThanOrEqual(3);
  });

  it('imports from the online source in the background, stores each kecamatan as it arrives, and continues where it stopped', async () => {
    const finished = async () => {
      let job = (await call('GET', '/admin/region-map/import', owner.token)).json().data;
      for (let attempt = 0; attempt < 150 && job.status === 'running'; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        job = (await call('GET', '/admin/region-map/import', owner.token)).json().data;
      }
      return job as { status: string; message: string };
    };
    expect((await call('POST', '/admin/region-map/import', ops.token, {})).statusCode).toBe(403);
    expect((await call('POST', '/admin/region-map/import', owner.token, { kabupaten: ['Lamongan'], restart: true })).statusCode).toBe(202);
    const job = await finished();
    expect(job.status, job.message).toBe('done');
    const progress = (job as unknown as { progress: { kabupaten: { name: string; status: string; kecamatan_total: number; kecamatan_done: number; desa: number }[] } }).progress;
    expect(progress.kabupaten[0]).toMatchObject({ name: 'Lamongan', status: 'done', kecamatan_total: 1, kecamatan_done: 1, desa: 1 });
    expect((await list('active', 'Banjarmendalan')).items[0]?.confidence).toBe(100);
    expect((await call('GET', '/admin/region-map/locate?lat=-7.245&lng=112.855', owner.token)).json().data.regions[0].region_name).toBe('Banjarmendalan, Lamongan, Lamongan');
    // A second run skips the kecamatan already stored instead of starting from zero.
    expect((await call('POST', '/admin/region-map/import', owner.token, { kabupaten: ['Lamongan'] })).statusCode).toBe(202);
    const again = await finished();
    expect(again.status, again.message).toBe('done');
    expect(again.message).toContain('dilewati');
    expect((await list('active', 'Banjarmendalan')).items[0]?.confidence).toBe(100);
  });
  it('asks again when the server answers an empty kecamatan list instead of calling the kabupaten missing', async () => {
    let emptyFirst = true; const waits: number[] = [];
    const flaky = async (url: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }) => {
      if (emptyFirst && init.body.includes('admin_level%22%3D%226%22')) { emptyFirst = false; return { ok: true, status: 200, text: async () => JSON.stringify({ elements: [] }) }; }
      return overpass(url, init);
    };
    startOsmImport(resources.db, owner.userId, ['Lamongan'], 'test-empty', flaky, { restart: true, pause: 0, wait: async (ms) => { waits.push(ms); } });
    for (let attempt = 0; attempt < 100 && importJob().status === 'running'; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
    expect(importJob().status, importJob().message).toBe('done');
    expect(waits).toEqual([20_000]);
    expect(importJob().progress?.kabupaten[0]).toMatchObject({ status: 'done', kecamatan_done: 1 });
  });
  it('looks up by name the kecamatan Master Ongkir names but the kabupaten area left out (Lamongan 3 of 27)', async () => {
    const queries: string[] = [];
    const partial = async (url: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }) => {
      const query = decodeURIComponent(init.body.slice(5)); queries.push(query);
      const reply = (elements: unknown[]) => ({ ok: true, status: 200, text: async () => JSON.stringify({ elements }) });
      if (query.includes('out bb')) return reply([{ type: 'relation', id: 50, bounds: { minlat: -7.4, minlon: 112.0, maxlat: -6.8, maxlon: 112.6 } }]);
      if (query.includes('["name"~"^(Kecamatan )?(')) return reply([{ type: 'relation', id: 900, tags: { name: 'Karanggeneng', admin_level: '6' } }]);
      if (query.includes('rel(900)')) return reply([{ type: 'relation', id: 901, tags: { name: 'Karanggeneng', admin_level: '7' }, members: [way(112.5, -7.05, 0.01)] }]);
      if (query.includes('((Desa|Kelurahan) )?(')) return reply(query.includes('Desaku') ? [{ type: 'relation', id: 950, tags: { name: 'Desa Desaku', admin_level: '7' }, members: [way(112.55, -7.15, 0.01)] }] : []);
      return overpass(url, init);
    };
    // A region whose kecamatan is spelled differently from any kecamatan: found in the last pass by its desa name, and waits for the Owner.
    const odd = 'Desaku, Kecamatan Salah Tulis, Lamongan';
    names.push(odd);
    await resources.db.insert(setupCharges).values({ areaId, regionName: odd, regionKey: regionKey(odd), tariffType: 'LAMKOT', amount: 10000 });
    startOsmImport(resources.db, owner.userId, ['Lamongan'], 'test-missing-kecamatan', partial, { restart: true, pause: 0, wait: async () => undefined });
    for (let attempt = 0; attempt < 100 && importJob().status === 'running'; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
    expect(importJob().status, importJob().message).toBe('done');
    expect(importJob().progress?.kabupaten[0]).toMatchObject({ kecamatan_total: 2, kecamatan_done: 2 });
    expect(queries.some((query) => query.includes('Karanggeneng') && query.includes('(-7.42000,111.98000,-6.78000,112.62000)'))).toBe(true);
    const last = (await list('pending', 'Desaku')).items[0];
    expect(last).toMatchObject({ region_name: odd, confidence: 80, status: 'PENDING' });
  });
  it('carries the finished result to another server as one file, with the Owner decisions', async () => {
    expect((await call('GET', '/admin/region-map/export', ops.token)).statusCode).toBe(403);
    const exported = await call('GET', '/admin/region-map/export', owner.token);
    expect(exported.statusCode).toBe(200);
    expect(exported.headers['content-disposition']).toContain('peta-region-');
    const keys = new Set(names.map((name) => regionKey(name)));
    const file = exported.json() as { format: string; items: { region_key: string; reviewed: boolean; source: string }[] };
    const mine = file.items.filter((item) => keys.has(item.region_key));
    expect(mine.some((item) => item.reviewed)).toBe(true);
    expect(mine.some((item) => item.source === 'MANUAL')).toBe(true);
    // A fresh production database: no boundaries for these regions yet.
    await resources.db.update(regionBoundaries).set({ deletedAt: new Date() }).where(eq(regionBoundaries.areaId, areaId));
    expect((await call('GET', '/admin/region-map/locate?lat=-7.195&lng=112.705', owner.token)).json().data.match).toBe('NONE');
    expect((await call('POST', '/admin/region-map/import-export', owner.token, { type: 'FeatureCollection', features: [] })).statusCode).toBe(422);
    expect((await call('POST', '/admin/region-map/import-export', ops.token, { ...file, items: mine })).statusCode).toBe(403);
    const carried = await call('POST', '/admin/region-map/import-export', owner.token, { ...file, items: [...mine, { ...mine[0], region_key: 'tidak-ada' }] });
    expect(carried.statusCode, carried.body).toBe(200);
    expect(carried.json().data).toMatchObject({ applied: mine.length, unknown: 1, kept: 0 });
    expect(carried.json().data.reviewed).toBeGreaterThan(0);
    expect((await call('GET', '/admin/region-map/locate?lat=-7.195&lng=112.705', owner.token)).json().data.regions[0].region_name).toBe('Karanggeneng, Karanggeneng, Lamongan');
    // A second upload never overwrites what the Owner decided here.
    expect((await call('POST', '/admin/region-map/import-export', owner.token, { ...file, items: mine })).json().data.kept).toBeGreaterThan(0);
  });

  it('desa kembar: the Owner picks the region that owns a public village, the others are looked up again in their own kecamatan', async () => {
    const twins = ['Kedungbanjar, Sugio, Lamongan', 'Kedungbanjar, Paciran, Lamongan'];
    names.push(...twins);
    for (const name of twins) await resources.db.insert(setupCharges).values({ areaId, regionName: name, regionKey: regionKey(name), tariffType: 'LAMKOT', amount: 10000 });
    const regions = twins.map((name) => ({ areaId, key: regionKey(name), name, tariffLamkot: true }));
    const sambeng = { id: 'osm-relation-501', name: 'Kedungbanjar', kecamatan: 'Sambeng', kabupaten: 'Lamongan', geometry: square(112.1, -7.4) as never };
    await applyMatches(resources.db, owner.userId, [sambeng], 'OSM', 0, 'test-twins', { regions, incremental: true });
    const pending = (await list('pending', 'Kedungbanjar')).items as unknown as { id: string; region_name: string; choose_owner: boolean; source_kecamatan: string }[];
    expect(pending).toHaveLength(2);
    expect(pending.every((item) => item.choose_owner && item.source_kecamatan === 'Sambeng')).toBe(true);

    const options = (await call('GET', '/admin/region-map/boundaries/' + pending[0]!.id + '/owners', owner.token)).json().data as { candidates: { region_name: string; uses_this: boolean }[] };
    expect(options.candidates.filter((item) => item.uses_this).map((item) => item.region_name).sort()).toEqual([...twins].sort());
    expect((await call('POST', '/admin/region-map/boundaries/' + pending[0]!.id + '/owner', ops.token, { none: true })).statusCode).toBe(403);
    expect((await call('POST', '/admin/region-map/boundaries/' + pending[0]!.id + '/owner', owner.token, { area_id: areaId, region_key: 'bukan-kembar' })).statusCode).toBe(422);

    // The public servers: kecamatan Sugio, and the Kedungbanjar inside it.
    const queries: string[] = [];
    const fetcher = async (_url: string, init: { body: string }) => {
      const query = decodeURIComponent(init.body.slice(5)); queries.push(query);
      const elements = query.includes('out tags') ? [{ type: 'relation', id: 600, tags: { name: 'Sugio', admin_level: '6' } }]
        : [{ type: 'relation', id: 601, tags: { name: 'Kedungbanjar', admin_level: '7' }, members: [way(112.3, -7.1, 0.01)] }];
      return { ok: true, status: 200, text: async () => JSON.stringify({ elements }) };
    };
    const paciran = pending.find((item) => item.region_name.includes('Paciran'))!;
    const result = await chooseOwner(resources.db, owner.userId, paciran.id, { area_id: areaId, region_key: regionKey(twins[1]!) }, 'test-owner', fetcher, { wait: async () => undefined });
    expect(result).toEqual({ owner: twins[1], research: [twins[0]] });
    for (let attempt = 0; attempt < 100 && researchJob().status === 'running'; attempt++) await new Promise((resolve) => setTimeout(resolve, 20));
    expect(researchJob().items.at(-1)).toMatchObject({ region_name: twins[0], state: 'mapped' });
    expect(queries[0]).toContain('Sugio');

    const rows = await resources.db.select().from(regionBoundaries).where(and(eq(regionBoundaries.areaId, areaId), inArray(regionBoundaries.regionKey, twins.map(regionKey)), isNull(regionBoundaries.deletedAt)));
    const byName = new Map(rows.map((row) => [row.regionName, row]));
    expect(byName.get(twins[1]!)).toMatchObject({ status: 'ACTIVE', sourceRef: 'osm-relation-501', confidence: 100 });
    expect(byName.get(twins[1]!)?.reviewedBy).toBe(owner.userId);
    expect(byName.get(twins[0]!)).toMatchObject({ status: 'ACTIVE', sourceRef: 'osm-relation-601', matchType: 'EXACT' });

    // The village the Owner gave away is never offered to Sugio again.
    await resources.db.update(regionBoundaries).set({ deletedAt: new Date() }).where(eq(regionBoundaries.id, byName.get(twins[0]!)!.id));
    await applyMatches(resources.db, owner.userId, [sambeng], 'OSM', 0, 'test-twins-again', { regions: [regions[0]!], incremental: true });
    expect((await list('pending', 'Kedungbanjar, Sugio')).items).toHaveLength(0);
  });

  it('a new region gets its map while it is added: public suggestions (desa first, kecamatan as fallback) or a drawing', async () => {
    const fetcher = async (_url: string, init: { body: string }) => {
      const query = decodeURIComponent(init.body.slice(5));
      const elements = query.includes('out tags') ? [{ type: 'relation', id: 700, tags: { name: 'Glagah', admin_level: '6' } }]
        : query.includes('rel(700)') ? [{ type: 'relation', id: 700, tags: { name: 'Glagah', admin_level: '6' }, members: [way(112.0, -7.0, 0.2)] }, { type: 'relation', id: 701, tags: { name: 'Wedoro', admin_level: '7' }, members: [way(112.05, -6.95, 0.01)] }, { type: 'relation', id: 702, tags: { name: 'Tetangga', admin_level: '7' }, members: [way(113.0, -6.95, 0.01)] }]
        : [{ type: 'relation', id: 800, tags: { name: 'Kecamatan Lamongan Kota', admin_level: '6' }, members: [way(112.4, -7.1, 0.05)] }];
      return { ok: true, status: 200, text: async () => JSON.stringify({ elements }) };
    };
    const desa = await suggestBoundaries(resources.db, 'Wedoro, Glagah, Lamongan', fetcher, { wait: async () => undefined });
    expect(desa.items.map((item) => [item.level, item.name, item.score])).toEqual([['Desa', 'Wedoro', 100], ['Kecamatan', 'Glagah', 50]]);
    // Not a desa: a named area is looked up by name in the kabupaten.
    const area = await suggestBoundaries(resources.db, 'Lamongan Kota, , Lamongan', fetcher, { wait: async () => undefined });
    expect(area.items[0]).toMatchObject({ level: 'Kecamatan', source_ref: 'osm-relation-800' });

    const name = 'Wedoro Baru, Glagah, Lamongan';
    names.push(name);
    await resources.db.insert(setupCharges).values({ areaId, regionName: name, regionKey: regionKey(name), tariffType: 'LAMKOT', amount: 10000 });
    expect((await call('GET', '/admin/region-map/suggest?name=Wedoro', ops.token)).statusCode).toBe(403);
    const body = { area_id: areaId, region_name: 'wedoro baru, glagah, lamongan', geometry: desa.items[0]!.geometry, source_ref: desa.items[0]!.source_ref, source_name: 'Wedoro' };
    expect((await call('PUT', '/admin/region-map/by-name', ops.token, body)).statusCode).toBe(403);
    const saved = await call('PUT', '/admin/region-map/by-name', owner.token, body);
    expect(saved.statusCode, saved.body).toBe(200);
    expect((await list('active', 'Wedoro Baru')).items[0]).toMatchObject({ region_name: name, confidence: 100 });
    const drawn = await call('PUT', '/admin/region-map/by-name', owner.token, { area_id: areaId, region_name: name, geometry: square(112.0, -7.0) });
    expect(drawn.statusCode, drawn.body).toBe(200);
    expect((await call('PUT', '/admin/region-map/by-name', owner.token, { area_id: areaId, region_name: 'Tidak Ada, Di, Master', geometry: square(112.0, -7.0) })).statusCode).toBe(404);
  });

  it('a misspelt region name is corrected in Master Ongkir; customers and its map follow the new name', async () => {
    const wrong = 'Desaku, Deket, Deket'; const right = 'Desaku, Deket, Lamongan';
    names.push(wrong, right);
    const [charge] = await resources.db.insert(setupCharges).values({ areaId, regionName: wrong, regionKey: regionKey(wrong), tariffType: 'LAMKOT', amount: 10000 }).returning();
    const [customer] = await resources.db.insert(customers).values({ whatsappNumber: '62899' + String(Date.now()).slice(-8), name: 'Pelanggan Deket', regionName: 'desaku, deket, deket' }).returning();
    expect((await call('PUT', '/admin/region-map/by-name', owner.token, { area_id: areaId, region_name: wrong, geometry: square(112.3, -7.0) })).statusCode).toBe(200);
    const renamed = await call('PATCH', '/admin/setup-charges/' + charge!.id, owner.token, { region_name: right });
    expect(renamed.statusCode, renamed.body).toBe(200);
    expect(renamed.json().data.region_name).toBe(right);
    expect((await resources.db.select().from(customers).where(eq(customers.id, customer!.id)))[0]!.regionName).toBe(right);
    const boundary = await resources.db.select().from(regionBoundaries).where(and(eq(regionBoundaries.areaId, areaId), eq(regionBoundaries.regionKey, regionKey(right)), isNull(regionBoundaries.deletedAt)));
    expect(boundary.map((row) => row.regionName)).toEqual([right]);
    await resources.db.delete(customers).where(eq(customers.id, customer!.id));
  });
  it('a drawing takes over only the area it covers, and overlaps are tidied so one point has one region (Cak Ed, 30 Nov 2026)', async () => {
    const desa = 'Sidomukti Uji, Lamongan, Lamongan'; const perum = 'Perum Kaliber Uji, Lamongan, Lamongan';
    const big = 'Desa Besar Uji, Lamongan, Lamongan'; const small = 'Desa Kecil Uji, Lamongan, Lamongan';
    names.push(desa, perum, big, small);
    for (const name of [desa, perum, big, small]) await resources.db.insert(setupCharges).values({ areaId, regionName: name, regionKey: regionKey(name), tariffType: 'LAMKOT', amount: 10000 });
    const at = async (lat: number, lng: number) => ((await call('GET', '/admin/region-map/locate?lat=' + lat + '&lng=' + lng, owner.token)).json().data as { regions: { region_name: string }[] }).regions.map((region) => region.region_name);
    // Sidomukti is a 0.04° square; Perum Kaliber is drawn over its middle.
    expect((await call('PUT', '/admin/region-map/by-name', owner.token, { area_id: areaId, region_name: desa, geometry: square(113.9, -7.9, 0.04) })).statusCode).toBe(200);
    const drawn = await call('PUT', '/admin/region-map/by-name', owner.token, { area_id: areaId, region_name: perum, geometry: square(113.91, -7.89, 0.01) });
    expect(drawn.statusCode, drawn.body).toBe(200);
    expect(drawn.json().data.cut).toEqual([desa]);
    expect(await at(-7.885, 113.915)).toEqual([perum]);
    expect(await at(-7.895, 113.905)).toEqual([desa]);
    expect(await at(-7.865, 113.935)).toEqual([desa]);

    // Two imported boundaries that overlap (the same file, equally sure): the smaller keeps the shared part.
    for (const [name, geometry] of [[big, square(113.8, -7.9, 0.03)], [small, square(113.82, -7.88, 0.02)]] as const) {
      await resources.db.insert(regionBoundaries).values({ areaId, regionKey: regionKey(name), regionName: name, geometry: geometry as never, minLng: geometry.coordinates[0]![0]![0]!, minLat: geometry.coordinates[0]![0]![1]!, maxLng: geometry.coordinates[0]![2]![0]!, maxLat: geometry.coordinates[0]![2]![1]!, status: 'ACTIVE', source: 'UPLOAD', matchType: 'EXACT', confidence: 100 });
    }
    expect((await at(-7.875, 113.825)).sort()).toEqual([big, small].sort());
    expect((await call('POST', '/admin/region-map/resolve-overlaps', ops.token, {})).statusCode).toBe(403);
    const tidied = await call('POST', '/admin/region-map/resolve-overlaps', owner.token, {});
    expect(tidied.statusCode, tidied.body).toBe(200);
    expect(tidied.json().data.cut).toBeGreaterThanOrEqual(1);
    expect(await at(-7.875, 113.825)).toEqual([small]);
    expect(await at(-7.895, 113.805)).toEqual([big]);
    expect(await at(-7.865, 113.835)).toEqual([small]);
    // Nothing left to tidy here: a second run changes none of this test's boundaries.
    const again = (await call('POST', '/admin/region-map/resolve-overlaps', owner.token, {})).json().data as { examples: string[] };
    expect(again.examples.filter((item) => item.includes('Uji'))).toEqual([]);
  });
});
