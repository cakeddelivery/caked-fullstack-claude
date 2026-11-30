import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { setupCharges } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import { combinations, checkVariants } from '../src/modules/merchant/variants.js';
import { authHeader, createActor, createArea, idem, prepareDatabase, requireTestDatabase, testConfig, tinyJpeg, uniquePhone } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe('Variant combinations are pure and exact', () => {
  it('builds every combination in group order', () => {
    const combos = combinations([{ options: ['Goreng', 'Kuah'] }, { options: ['Pedas', 'Biasa'] }, { options: ['L', 'XL'] }]);
    expect(combos).toHaveLength(8);
    expect(combos[0]).toEqual(['Goreng', 'Pedas', 'L']);
    expect(combos[7]).toEqual(['Kuah', 'Biasa', 'XL']);
  });
  it('refuses a matrix with a missing or an unknown combination, and a duplicate name', () => {
    const groups = [{ name: 'VARIAN', options: ['Goreng', 'Kuah'] }, { name: 'LEVEL', options: ['Pedas', 'Biasa'] }];
    const all = combinations(groups).map((combo) => ({ key: combo.join('|'), price: 10000, status: 'ACTIVE' as const }));
    expect(() => checkVariants({ groups, skus: all })).not.toThrow();
    expect(() => checkVariants({ groups, skus: all.slice(1) })).toThrow();
    expect(() => checkVariants({ groups, skus: [...all, { key: 'Bakar|Pedas', price: 1, status: 'ACTIVE' }] })).toThrow();
    expect(() => checkVariants({ groups: [{ name: 'VARIAN', options: ['A', 'a'] }], skus: [] })).toThrow();
  });
  it('allows at most three groups', () => {
    const four = [1, 2, 3, 4].map((n) => ({ name: 'G' + n, options: ['x'] }));
    expect(() => checkVariants({ groups: four, skus: [] })).toThrow();
  });
});

describe.skipIf(!databaseUrl)('Merchant variants, photos, and per-combination checkout (Owner, 5 Okt 2026)', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-variants-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let merchant: { token: string };
  let branchId = '';
  let productId = '';

  const call = (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, token: string | null, payload?: unknown) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...(token ? authHeader(token) : {}), ...idem(), ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    const areaId = await createArea(resources.db, 'VAR');
    await resources.db.insert(setupCharges).values({ areaId, regionName: 'Lamongan Kota', regionKey: regionKey('Lamongan Kota'), tariffType: 'LAMKOT', amount: 8000 });
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3031));
    merchant = await createActor(resources.db, 'MERCHANT', 'Pemilik Variasi');
    await call('POST', '/merchant/profile', merchant.token, { name: 'Dapur Variasi ' + uniquePhone().slice(-6), merchant_type: 'FOOD', area_id: areaId, address: 'Jl. Variasi No. 1' });
    branchId = (await call('GET', '/merchant/branches', merchant.token)).json().data[0].id as string;
    productId = (await call('POST', '/merchant/products', merchant.token, { branch_id: branchId, name: 'Ayam Geprek', price: 12000 })).json().data.id as string;
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  const groups = [{ name: 'VARIAN', options: ['Original', 'Keju'] }, { name: 'LEVEL', options: ['Pedas', 'Sedang'] }];
  const skus = () => combinations(groups).map((combo, index) => ({ key: combo.join('|'), price: 12000 + index * 1000, status: 'ACTIVE' as const }));

  it('saves a complete matrix, prices each combination, and sets the product price to the cheapest sold one', async () => {
    const saved = await call('PUT', '/merchant/products/' + productId + '/variants', merchant.token, { groups, skus: skus() });
    expect(saved.statusCode).toBe(200);
    expect(saved.json().data.skus).toHaveLength(4);
    const product = (await call('GET', '/merchant/products', merchant.token)).json().data.find((row: { id: string }) => row.id === productId);
    expect(product.price).toBe(12000);
  });

  it('refuses a matrix that leaves a combination without a price', async () => {
    const missing = await call('PUT', '/merchant/products/' + productId + '/variants', merchant.token, { groups, skus: skus().slice(1) });
    expect(missing.statusCode).toBe(422);
  });

  it('keeps an unsold combination as INACTIVE, so it is never missing from the matrix', async () => {
    const inactive = skus().map((sku) => (sku.key === 'Keju|Pedas' ? { ...sku, status: 'INACTIVE' as const } : sku));
    expect((await call('PUT', '/merchant/products/' + productId + '/variants', merchant.token, { groups, skus: inactive })).statusCode).toBe(200);
    const read = (await call('GET', '/merchant/products/' + productId + '/variants', merchant.token)).json().data;
    expect(read.skus.find((sku: { key: string }) => sku.key === 'Keju|Pedas').status).toBe('INACTIVE');
  });

  it('stores up to nine photos and refuses the tenth', async () => {
    for (let index = 0; index < 9; index += 1) {
      const added = await call('POST', '/merchant/products/' + productId + '/photos', merchant.token, { photo: tinyJpeg(60 + index) });
      expect(added.statusCode).toBe(200);
    }
    const tenth = await call('POST', '/merchant/products/' + productId + '/photos', merchant.token, { photo: tinyJpeg(80) });
    expect(tenth.statusCode).toBe(422);
    expect(tenth.json().error.code).toBe('PHOTO_LIMIT');
  });
  it('keeps at least one photo on every product: the last one cannot be removed, but can be replaced', async () => {
    const created = await call('POST', '/merchant/products', merchant.token, { branch_id: branchId, name: 'Produk Satu Foto', price: 9000 });
    const id = created.json().data.id as string;
    const first = (await call('POST', '/merchant/products/' + id + '/photos', merchant.token, { photo: tinyJpeg(101) })).json().data.id as string;
    const refused = await call('DELETE', '/merchant/products/' + id + '/photos/' + first, merchant.token);
    expect(refused.statusCode).toBe(422);
    expect(refused.json().error.code).toBe('PHOTO_REQUIRED');
    expect((await call('POST', '/merchant/products/' + id + '/photos', merchant.token, { photo: tinyJpeg(102) })).statusCode).toBe(200);
    expect((await call('DELETE', '/merchant/products/' + id + '/photos/' + first, merchant.token)).statusCode).toBe(200);
  });

  it('prices the chosen combination at checkout and refuses one that is not sold', async () => {
    const ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops variasi checkout');
    await call('PATCH', '/admin/merchant-branches/' + branchId + '/region', ops.token, { region_name: 'Lamongan Kota', tariff_type: 'LAMKOT' });
    const guest = (await call('POST', '/auth/guest', null, { whatsapp_number: uniquePhone(), name: 'Pelanggan Variasi' })).json().data.session.access_token as string;
    // Original|Pedas is priced at 12000 (the first combination, see the first save above) before the Keju|Pedas row was set inactive.
    const quoted = await call('POST', '/marketplace/quote', guest, { merchant_branch_id: branchId, items: [{ product_id: productId, quantity: 2, sku_key: 'Original|Pedas' }], destination_region: 'Lamongan Kota' });
    expect(quoted.statusCode).toBe(200);
    expect(quoted.json().data.product_subtotal).toBe(24000);
    const unsold = await call('POST', '/marketplace/quote', guest, { merchant_branch_id: branchId, items: [{ product_id: productId, quantity: 1, sku_key: 'Keju|Pedas' }], destination_region: 'Lamongan Kota' });
    expect(unsold.statusCode).toBe(422);
    expect(unsold.json().error.code).toBe('SKU_UNAVAILABLE');
    const missingKey = await call('POST', '/marketplace/quote', guest, { merchant_branch_id: branchId, items: [{ product_id: productId, quantity: 1 }], destination_region: 'Lamongan Kota' });
    expect(missingKey.statusCode).toBe(422);
  });
});
