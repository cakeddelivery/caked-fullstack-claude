import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { authHeader, createActor, createArea, createDriver, prepareDatabase, requireTestDatabase, testConfig } from './helpers.js';

const databaseUrl = requireTestDatabase();

/** Laporan Cak Ed 23 Nov 2026: Data Driver halaman 2 "Input tidak valid". Semua daftar bernomor halaman harus menerima page=N. */
describe.skipIf(!databaseUrl)('Daftar bernomor halaman menerima parameter page', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let owner: { userId: string; token: string };
  let driver: { userId: string; driverId: string; token: string };

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    const areaId = await createArea(resources.db, 'PGN');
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
});
