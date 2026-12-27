import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { REGISTRY } from '../src/modules/rbac/registry.js';
import type { AppContext } from '../src/web/session.js';
import { adminGuide } from '../src/web/guide/admin.js';
import { authHeader, createActor, prepareDatabase, requireTestDatabase, testConfig } from './helpers.js';

/** Pengaturan per role (Cak Ed, 27 Des 2026): Admin OPS opens none, HRD only Tarif Dan Layanan and Aturan Dan Program. */
const TARIFF = ['ongkir', 'region-map', 'layanan', 'biaya', 'satuan', 'area', 'operasional', 'merchant', 'office-location', 'min-balance', 'dispatch', 'progress-gaps', 'rating', 'loyalty'];
const SYSTEM = ['branding', 'app-icons', 'sounds', 'company-site', 'import', 'banner-placements', 'whatsapp', 'order-parser', 'system'];
const CATALOG = ['outlets', 'products', 'merchant-branches', 'merchant-categories', 'banner-submissions'];
const permissionsOf = (role: string): string[] => [...REGISTRY.find((entry) => entry.code === role)!.permissionKeys];

describe('menu Pengaturan per peran', () => {
  let dataHubSections: (app: AppContext) => { id: string }[];
  beforeAll(async () => {
    const element = () => ({ setAttribute: () => undefined, append: () => undefined, appendChild: () => undefined, addEventListener: () => undefined, classList: { add: () => undefined }, style: {}, dataset: {} });
    vi.stubGlobal('document', { createElement: element, createTextNode: element, createElementNS: element, addEventListener: () => undefined, documentElement: element(), body: element() });
    vi.stubGlobal('window', { addEventListener: () => undefined, matchMedia: () => ({ matches: false, addEventListener: () => undefined }), location: { hash: '', hostname: 'staging-admin.test' } });
    ({ dataHubSections } = await import('../src/web/views/admin-data-hub.js'));
  });
  afterAll(() => { vi.unstubAllGlobals(); });
  const sections = (role: string): string[] => dataHubSections({ identity: { permissions: permissionsOf(role) } } as unknown as AppContext).map((section) => section.id);

  it('shows Admin OPS no settings, only the catalogue it works with', () => {
    const ids = sections('OPS_ADMIN');
    expect(ids.filter((id) => TARIFF.includes(id) || SYSTEM.includes(id))).toEqual([]);
    expect(ids).toEqual(expect.arrayContaining(CATALOG));
  });
  it('shows HRD Tarif Dan Layanan without Tampilan Dan Sistem', () => {
    const ids = sections('HRD');
    expect(ids).toEqual(expect.arrayContaining([...TARIFF, ...CATALOG]));
    expect(ids.filter((id) => SYSTEM.includes(id))).toEqual([]);
  });
  it('leaves the Owner and Admin Keuangan as they were', () => {
    expect(sections('OWNER')).toEqual(expect.arrayContaining([...TARIFF, ...SYSTEM, ...CATALOG]));
    expect(sections('FINANCE_ADMIN')).toEqual(expect.arrayContaining([...TARIFF, 'branding', 'app-icons', 'sounds', 'company-site', 'import']));
  });
  it('shows the guide chapters of the settings a role can open', () => {
    const chapters = (role: string) => adminGuide.chapters.filter((chapter) => !chapter.permission || permissionsOf(role).includes(chapter.permission)).map((chapter) => chapter.id).filter((id) => id.startsWith('master-'));
    expect(chapters('OPS_ADMIN')).toEqual(['master-merchant']);
    expect(chapters('HRD')).toEqual(['master-tarif', 'master-aturan', 'master-merchant']);
    expect(chapters('OWNER')).toEqual(['master-tarif', 'master-aturan', 'master-sistem', 'master-impor', 'master-merchant']);
  });
  it('gives HRD everything Admin OPS has', () => {
    expect(permissionsOf('HRD')).toEqual(expect.arrayContaining(permissionsOf('OPS_ADMIN')));
  });
});

const databaseUrl = requireTestDatabase();
describe.skipIf(!databaseUrl)('endpoint Pengaturan per peran', () => {
  const resources = createDatabase(databaseUrl ?? 'postgres://unused:unused@localhost/unused');
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-settings-access-'));
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId: string;
  const tokens: Record<string, string> = {};
  const status = async (role: string, url: string, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' = 'GET', payload?: object) => (await app.inject({ method, url: '/api/v1/admin/' + url, headers: { ...authHeader(tokens[role]!), 'idempotency-key': randomUUID() }, ...(payload ? { payload } : {}) })).statusCode;
  const statuses = async (url: string) => Object.fromEntries(await Promise.all(['OPS_ADMIN', 'HRD', 'FINANCE_ADMIN', 'OWNER'].map(async (role) => [role, await status(role, url)] as const)));

  beforeAll(async () => {
    areaId = (await prepareDatabase(resources.db)).areaId;
    app = await buildApp(testConfig(databaseUrl!, storageDir));
    for (const role of ['OPS_ADMIN', 'HRD', 'FINANCE_ADMIN', 'OWNER']) tokens[role] = (await createActor(resources.db, role as 'OWNER', 'Akses ' + role, { type: 'GLOBAL' }, { elevated: true })).token;
  });
  afterAll(async () => { await app?.close(); await resources.client.end(); rmSync(storageDir, { recursive: true, force: true }); });

  it('refuses Tarif Dan Layanan and Aturan Dan Program to Admin OPS only', async () => {
    const urls = ['setup-charges', 'service-types', 'additional-charges', 'merchant-fee', 'master/quantity-tiers', 'master/item-size-tiers', 'areas/' + areaId + '/settings', 'region-map/summary', 'region-map/regions', 'region-map/import',
      'region-map/boundaries?min_lng=112&min_lat=-8&max_lng=113&max_lat=-7', 'settings/office-location', 'settings/progress-gaps', 'settings/route-fare', 'rating-config', 'loyalty'];
    for (const url of urls) expect(await statuses(url), url).toEqual({ OPS_ADMIN: 403, HRD: 200, FINANCE_ADMIN: 200, OWNER: 200 });
  });
  it('refuses Tampilan Dan Sistem to Admin OPS and HRD', async () => {
    for (const url of ['settings/branding', 'settings/app-icons', 'settings/company-site', 'import/sheets']) expect(await statuses(url), url).toEqual({ OPS_ADMIN: 403, HRD: 403, FINANCE_ADMIN: 200, OWNER: 200 });
    expect(await statuses('banner-placements')).toEqual({ OPS_ADMIN: 403, HRD: 403, FINANCE_ADMIN: 403, OWNER: 200 });
  });
  it('refuses Admin OPS and HRD every way to change a setting', async () => {
    for (const role of ['OPS_ADMIN', 'HRD']) {
      expect(await status(role, 'banner-placements', 'POST', { name: 'Terlarang', price: 1000, duration_days: 7 })).toBe(403);
      for (const step of ['preview', 'apply']) expect(await status(role, 'import/produk/' + step, 'POST', { csv: 'Nama_Produk\nX\n' })).toBe(403);
      expect(await status(role, 'import/produk/current')).toBe(403);
      expect(await status(role, 'merchant-fee', 'PUT', { amount: 1000 })).toBe(403);
      expect(await status(role, 'settings/route-fare', 'PUT', { per_km: 2000 })).toBe(403);
    }
  });
  it('lets Admin OPS see Master Mitra and Game Balap and choose drivers, but not change ongkir or prizes', async () => {
    const list = (await app.inject({ url: '/api/v1/admin/partners', headers: authHeader(tokens.OPS_ADMIN!) })).json().data.partners as { id: string; code: string; services: { id: string }[] }[];
    const partner = list.find((row) => row.code === 'RSINU')!;
    const mitra = { code: 'UJIAKSES', name: 'Uji Akses', kind: 'PER_TUJUAN', invoice_prefix: 'UJA', allow_parking: true, allow_waiting: true };
    const tujuan = { name: 'Uji', patient_fee: 10_000, driver_fee: 9_000, out_of_hours_charge: 0 };
    const path = 'partners/' + partner.id;
    expect(await status('OPS_ADMIN', 'partners', 'POST', mitra)).toBe(403);
    expect(await status('OPS_ADMIN', path, 'PATCH', mitra)).toBe(403);
    expect(await status('OPS_ADMIN', path, 'DELETE')).toBe(403);
    expect(await status('OPS_ADMIN', path + '/services', 'POST', tujuan)).toBe(403);
    expect(await status('OPS_ADMIN', path + '/services/' + partner.services[0]!.id, 'PATCH', tujuan)).toBe(403);
    expect(await status('OPS_ADMIN', path + '/services/' + partner.services[0]!.id, 'DELETE')).toBe(403);
    expect(await status('OPS_ADMIN', path + '/drivers', 'PUT', { drivers: [] })).toBe(200);
    const config = (await app.inject({ url: '/api/v1/admin/game/config', headers: authHeader(tokens.OPS_ADMIN!) })).json().data as object;
    expect(await status('OPS_ADMIN', 'game/config', 'PUT', config)).toBe(403);
    expect(await status('OPS_ADMIN', 'game/summary')).toBe(200);
    for (const role of ['HRD', 'OWNER']) expect(await status(role, 'game/config', 'PUT', config)).toBe(200);
  });
  it('keeps what the daily screens of Admin OPS read', async () => {
    for (const url of ['areas', 'master/units', 'region-map/locate?lat=-7.12&lng=112.41', 'outlets', 'products', 'merchant-branches', 'banner-submissions?status=SUBMITTED', 'customers', 'partners', 'ratings/drivers', 'orders', 'queues', 'dispatch/pending']) {
      expect(await statuses(url), url).toMatchObject({ OPS_ADMIN: 200, HRD: 200, OWNER: 200 });
    }
  });
});
