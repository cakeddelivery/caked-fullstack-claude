import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { merchants } from '../src/db/schema.js';
import { authHeader, createActor, createArea, createDriver, prepareDatabase, requireTestDatabase, testConfig } from './helpers.js';

const databaseUrl = requireTestDatabase();

/** Laporan Cak Ed 23 Nov 2026: Data Driver halaman 2 "Input tidak valid". Semua daftar bernomor halaman harus menerima page=N. */
describe.skipIf(!databaseUrl)('Daftar bernomor halaman menerima parameter page', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let owner: { userId: string; token: string };
  let driver: { userId: string; driverId: string; token: string };

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    areaId = await createArea(resources.db, 'PGN');
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3317));
    owner = await createActor(resources.db, 'OWNER', 'Owner Uji', { type: 'GLOBAL' }, { elevated: true });
    driver = await createDriver(resources.db, areaId);
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  const adminLists = [
    'admin/drivers', 'admin/drivers?status=ACTIVE', 'admin/driver-applications', 'admin/attendance', 'admin/announcements', 'admin/outlets', 'admin/products',
    'admin/outlet-submissions', 'admin/orders', 'admin/driver-changes', 'admin/ratings/drivers', 'admin/finance/deposits', 'admin/finance/claims',
    'admin/finance/refund-requests', 'admin/finance/balances', 'admin/finance/balance-entries', 'admin/finance/merchants', 'admin/notifications',
    'admin/support-requests', 'admin/merchant-branches', 'auth/sessions', 'auth/devices',
  ];
  it.each(adminLists)('admin %s page=2', async (path) => {
    const url = '/api/v1/' + path + (path.includes('?') ? '&' : '?') + 'limit=10&page=2';
    const response = await app.inject({ method: 'GET', url, headers: authHeader(owner.token) });
    expect([400, 422], response.body).not.toContain(response.statusCode);
  });

  it.each(['driver/orders', 'driver/wallet/ledger', 'driver/claims'])('driver %s page=2', async (path) => {
    const response = await app.inject({ method: 'GET', url: '/api/v1/' + path + '?limit=10&page=2', headers: authHeader(driver.token) });
    expect([400, 422], response.body).not.toContain(response.statusCode);
  });

  it('walks the merchant balances with the cursor the list itself returned', async () => {
    for (const name of ['Warung Kursor A', 'Warung Kursor B', 'Warung Kursor C']) {
      const shopOwner = await createActor(resources.db, 'MERCHANT', name);
      await resources.db.insert(merchants).values({ ownerId: shopOwner.userId, name, nameNormalized: name.toLowerCase(), slug: 'kursor-' + shopOwner.userId.slice(0, 8), merchantType: 'FOOD', areaId });
    }
    const seen: string[] = [];
    let cursor: string | null = null;
    for (let turn = 0; turn < 50; turn += 1) {
      const response = await app.inject({ method: 'GET', url: '/api/v1/admin/finance/merchants?limit=1' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''), headers: authHeader(owner.token) });
      expect(response.statusCode, response.body).toBe(200);
      const body = response.json() as { data: { id: string }[]; meta: { page: { next_cursor: string | null } } };
      seen.push(...body.data.map((row) => row.id));
      cursor = body.meta.page.next_cursor;
      if (!cursor) break;
    }
    expect(seen.length).toBeGreaterThanOrEqual(3);
    expect(new Set(seen).size).toBe(seen.length);
  });
});
