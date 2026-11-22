import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { setupCharges } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import { attendanceAddDays } from '../src/modules/finance/attendance-fees.js';
import { businessDate } from '../src/shared/time.js';
import { pageNumbers } from '../src/web/ui/pager.js';
import { authHeader, createActor, createArea, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, uniquePhone, withDriverParties } from './helpers.js';

const databaseUrl = requireTestDatabase();

/** Revisi Cak Ed 22 Nov 2026, tahap 6 (poin 11): halaman bernomor dan filter tanggal/layanan/driver di daftar order. */
describe('Revisi 22 Nov tahap 6: nomor halaman', () => {
  it('shows the first and last page, the pages around the current one, and gaps', () => {
    expect(pageNumbers(1, 1)).toEqual([1]);
    expect(pageNumbers(1, 3)).toEqual([1, 2, 3]);
    expect(pageNumbers(6, 20)).toEqual([1, null, 5, 6, 7, null, 20]);
    expect(pageNumbers(19, 20)).toEqual([1, null, 17, 18, 19, 20]);
  });
});

describe.skipIf(!databaseUrl)('Revisi 22 Nov tahap 6: halaman dan filter daftar order', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let driver: { userId: string; driverId: string; token: string };
  let admin: { userId: string; token: string };
  const get = (url: string, token: string) => app.inject({ method: 'GET', url: '/api/v1' + url, headers: authHeader(token) });

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    const areaId = await createArea(resources.db, 'R22F');
    await resources.db.insert(setupCharges).values({ areaId, regionName: 'Lamongan Kota', regionKey: regionKey('Lamongan Kota'), tariffType: 'LAMKOT', amount: 10000 });
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3316));
    driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    admin = await createActor(resources.db, 'OPS_ADMIN', 'Ops Uji');
    for (let index = 0; index < 5; index += 1) {
      const created = await app.inject({ method: 'POST', url: '/api/v1/driver/orders', headers: { ...authHeader(driver.token), ...idem(), 'content-type': 'application/json' }, payload: JSON.stringify(withDriverParties({
        service_code: index < 2 ? 'ED_BIKE' : 'ED_FOOD', customer_name: 'Pelanggan ' + index, customer_whatsapp: uniquePhone(), pickup: { address: 'Jl. Jemput ' + index, outlet_name: 'Warung ' + index },
        destination: { address: 'Jl. Tujuan ' + index, region_name: 'Lamongan Kota' }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 1, payment_method: 'CASH_COD',
      })) });
      expect(created.statusCode, created.body).toBe(201);
    }
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('a numbered page skips the earlier pages, and the count of the filtered list is the page total', async () => {
    const all = (await get('/driver/orders?limit=2', driver.token)).json();
    const second = (await get('/driver/orders?limit=2&page=2', driver.token)).json();
    const third = (await get('/driver/orders?limit=2&page=3', driver.token)).json();
    expect(all.meta.page.counts.active).toBe(5);
    expect(second.data.map((row: { customer_name: string }) => row.customer_name)).toEqual(['Pelanggan 2', 'Pelanggan 1']);
    expect(third.data).toHaveLength(1);
    expect(third.meta.page.has_more).toBe(false);
  });

  it('filters by layanan, tanggal and driver on the driver app and the admin portal', async () => {
    const bike = (await get('/driver/orders?limit=10&service_code=ED_BIKE', driver.token)).json();
    expect(bike.data).toHaveLength(2);
    expect(bike.meta.page.counts.active).toBe(2);
    const yesterday = attendanceAddDays(businessDate(), -1);
    expect((await get('/driver/orders?limit=10&date_to=' + yesterday, driver.token)).json().data).toHaveLength(0);
    expect((await get('/driver/orders?limit=10&date_from=' + businessDate() + '&date_to=' + businessDate(), driver.token)).json().data).toHaveLength(5);
    const row = (await get('/admin/drivers/' + driver.driverId, admin.token)).json().data as { driver_code: string };
    const byDriver = (await get('/admin/orders?status=ACTIVE&limit=10&driver_q=' + encodeURIComponent(row.driver_code), admin.token)).json();
    expect(byDriver.data).toHaveLength(5);
    expect(byDriver.meta.page.counts.ACTIVE).toBe(5);
    expect((await get('/admin/orders?limit=10&driver_q=TidakAdaDriverIni', admin.token)).json().data).toHaveLength(0);
    expect((await get('/admin/orders?limit=10&service_code=ED_BIKE&driver_q=' + encodeURIComponent(row.driver_code), admin.token)).json().data).toHaveLength(2);
  });
});
