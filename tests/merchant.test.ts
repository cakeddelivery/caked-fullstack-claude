import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { auditLogs, fileAssets, merchants } from '../src/db/schema.js';
import { authHeader, createActor, prepareDatabase, requireTestDatabase, testConfig, tinyJpeg } from './helpers.js';

const databaseUrl = requireTestDatabase();
// Suffixed with the run's own timestamp: the local test database persists across separate `vitest run`
// invocations, so a fixed name would let an earlier run's leftover slug shift this run's "-2" expectation to "-3".
const shopName = 'Warung Bu Ani ' + Date.now();
const shopSlug = shopName.toLowerCase().replace(/\s+/g, '-');

describe.skipIf(!databaseUrl)('Merchant profile, branches and products', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let merchantA: { userId: string; token: string };
  let merchantB: { userId: string; token: string };
  let stranger: { userId: string; token: string };
  let ops: { userId: string; token: string };

  const call = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, token: string | null, payload?: unknown) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...(token ? authHeader(token) : {}), ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });

  beforeAll(async () => {
    ({ areaId } = await prepareDatabase(resources.db));
    app = await buildApp(testConfig(databaseUrl!, storageDir));
    merchantA = await createActor(resources.db, 'MERCHANT', 'Pemilik Warung A');
    merchantB = await createActor(resources.db, 'MERCHANT', 'Pemilik Warung B');
    stranger = await createActor(resources.db, 'CUSTOMER', 'Bukan Merchant');
    ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops Admin');
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('rejects every merchant action for an account without the MERCHANT role', async () => {
    expect((await call('POST', '/merchant/profile', stranger.token, { name: 'Toko X', merchant_type: 'SHOP', area_id: areaId, address: 'Jl. Uji Coba No. 1' })).statusCode).toBe(403);
    expect((await call('GET', '/merchant/profile', stranger.token)).statusCode).toBe(403);
    expect((await call('GET', '/merchant/branches', stranger.token)).statusCode).toBe(403);
  });

  it('rejects reading or editing a profile before one is created, then creates it exactly once with an automatic main branch', async () => {
    expect((await call('GET', '/merchant/profile', merchantA.token)).statusCode).toBe(403);

    const created = await call('POST', '/merchant/profile', merchantA.token, { name: shopName, merchant_type: 'FOOD', area_id: areaId, address: 'Jl. Melati No. 1', contact_reference: '+6281300000001' });
    expect(created.statusCode).toBe(200);
    const body = created.json().data;
    expect(body).toMatchObject({ name: shopName, slug: shopSlug, merchant_type: 'FOOD', status: 'ACTIVE', verification_status: 'PENDING' });

    // Cabang is optional for a Merchant (most only have one location) — createProfile gives them a main branch
    // automatically, using the profile's own name and address, so they never have to think about "cabang" at all.
    const branches = await call('GET', '/merchant/branches', merchantA.token);
    expect(branches.json().data).toHaveLength(1);
    expect(branches.json().data[0]).toMatchObject({ name: shopName, address: 'Jl. Melati No. 1' });

    const again = await call('POST', '/merchant/profile', merchantA.token, { name: shopName + ' Dua', merchant_type: 'FOOD', area_id: areaId, address: 'Jl. Melati No. 1' });
    expect(again.statusCode).toBe(409);
    expect(again.json().error.code).toBe('ALREADY_EXISTS');

    const logs = await resources.db.select().from(auditLogs).where(eq(auditLogs.entityId, body.id));
    expect(logs.some((row) => row.action === 'merchant.created')).toBe(true);
  });

  it('gives two merchants of the same name different slugs, and lets each read and update only their own profile', async () => {
    const createdB = await call('POST', '/merchant/profile', merchantB.token, { name: shopName, merchant_type: 'SHOP', area_id: areaId, address: 'Jl. Kenanga No. 2' });
    expect(createdB.statusCode).toBe(200);
    expect(createdB.json().data.slug).toBe(shopSlug + '-2');

    const patched = await call('PATCH', '/merchant/profile', merchantA.token, { name: shopName + ' Baru' });
    expect(patched.statusCode).toBe(200);
    expect(patched.json().data.name).toBe(shopName + ' Baru');

    const readB = await call('GET', '/merchant/profile', merchantB.token);
    expect(readB.json().data.name).toBe(shopName);
  });

  it('uploads logo and front photo, serves them publicly, and replacing one soft-deletes the old asset', async () => {
    expect((await call('PATCH', '/merchant/profile/photos', merchantA.token, {})).statusCode).toBe(400);
    expect((await call('PATCH', '/merchant/profile/photos', stranger.token, { logo: tinyJpeg(1) })).statusCode).toBe(403);

    const first = await call('PATCH', '/merchant/profile/photos', merchantA.token, { logo: tinyJpeg(1), front_photo: tinyJpeg(2) });
    expect(first.statusCode).toBe(200);
    const merchantId = first.json().data.id as string;
    expect(first.json().data.logo_url).toBe('/api/v1/public/merchants/' + merchantId + '/photos/logo');
    expect(first.json().data.cover_url).toBe('/api/v1/public/merchants/' + merchantId + '/photos/front');

    // Public, unauthenticated, and only ever the logo/front kind — no session needed for the Marketplace to render it.
    const logoRead = await call('GET', '/public/merchants/' + merchantId + '/photos/logo', null);
    expect(logoRead.statusCode).toBe(200);
    expect(logoRead.headers['content-type']).toBe('image/jpeg');
    expect((await call('GET', '/public/merchants/' + merchantId + '/photos/front', null)).statusCode).toBe(200);

    // Merchant B's own logo stays untouched by A's upload, and A cannot be reached through B's session.
    const crossRead = await call('PATCH', '/merchant/profile/photos', merchantB.token, { logo: tinyJpeg(3) });
    expect(crossRead.statusCode).toBe(200);
    expect(crossRead.json().data.id).not.toBe(merchantId);

    // Replacing the logo stores a new asset and soft-deletes the old one — never overwritten in place.
    const [beforeAsset] = await resources.db.select().from(fileAssets).where(eq(fileAssets.id, (await resources.db.select().from(merchants).where(eq(merchants.id, merchantId)))[0]!.logoAssetId!));
    const second = await call('PATCH', '/merchant/profile/photos', merchantA.token, { logo: tinyJpeg(4) });
    expect(second.statusCode).toBe(200);
    expect(second.json().data.logo_url).toBe(first.json().data.logo_url); // same URL shape, new asset behind it
    const [oldAsset] = await resources.db.select().from(fileAssets).where(eq(fileAssets.id, beforeAsset!.id));
    expect(oldAsset!.deletedAt).not.toBeNull();

    const logs = await resources.db.select().from(auditLogs).where(eq(auditLogs.entityId, merchantId));
    expect(logs.some((row) => row.action === 'merchant.photos_updated')).toBe(true);
  });

  it('keeps each merchant inside their own branches and products, rejecting cross-merchant branch_id', async () => {
    // Both merchants already have one automatic branch each from profile creation; add a second (optional) one.
    const branchA = await call('POST', '/merchant/branches', merchantA.token, { name: 'Cabang Kedua', address: 'Jl. Anggrek No. 3' });
    expect(branchA.statusCode).toBe(200);
    const branchIdA = branchA.json().data.id as string;

    const branchB = await call('POST', '/merchant/branches', merchantB.token, { name: 'Cabang Toko B', address: 'Jl. Dahlia No. 4' });
    const branchIdB = branchB.json().data.id as string;

    const listA = await call('GET', '/merchant/branches', merchantA.token);
    expect(listA.json().data).toHaveLength(2);
    expect(listA.json().data.map((row: { id: string }) => row.id)).toContain(branchIdA);

    // Merchant A cannot create a product under Merchant B's branch, nor update B's branch.
    const crossProduct = await call('POST', '/merchant/products', merchantA.token, { branch_id: branchIdB, name: 'Nasi Goreng', price: 15000 });
    expect(crossProduct.statusCode).toBe(404);
    const crossBranchEdit = await call('PATCH', '/merchant/branches/' + branchIdB, merchantA.token, { name: 'Diambil alih' });
    expect(crossBranchEdit.statusCode).toBe(404);

    const product = await call('POST', '/merchant/products', merchantA.token, { branch_id: branchIdA, name: 'Nasi Goreng', price: 15000, category: 'Makanan' });
    expect(product.statusCode).toBe(200);
    const productId = product.json().data.id as string;
    expect(product.json().data).toMatchObject({ branch_id: branchIdA, name: 'Nasi Goreng', price: 15000, status: 'ACTIVE' });

    // Merchant B cannot update Merchant A's product.
    const crossProductEdit = await call('PATCH', '/merchant/products/' + productId, merchantB.token, { price: 1 });
    expect(crossProductEdit.statusCode).toBe(404);

    const updated = await call('PATCH', '/merchant/products/' + productId, merchantA.token, { price: 17000, status: 'INACTIVE' });
    expect(updated.statusCode).toBe(200);
    expect(updated.json().data).toMatchObject({ price: 17000, status: 'INACTIVE' });

    const productsA = await call('GET', '/merchant/products?branch_id=' + branchIdA, merchantA.token);
    expect(productsA.json().data).toHaveLength(1);
    const productsB = await call('GET', '/merchant/products', merchantB.token);
    expect(productsB.json().data).toHaveLength(0);
  });

  it('lets only an Admin assign ongkir region/tariff to a branch, never the Merchant themselves', async () => {
    const branches = await call('GET', '/merchant/branches', merchantA.token);
    const branchId = branches.json().data[0].id as string;
    expect(branches.json().data[0]).toMatchObject({ region_name: null, tariff_type: null });

    // Merchant cannot self-assign their own region (Owner decision, 27 Sep 2026: only Admin, from Master Ongkir).
    expect((await call('PATCH', '/admin/merchant-branches/' + branchId + '/region', merchantA.token, { region_name: 'Lamongan Kota', tariff_type: 'LAMKOT' })).statusCode).toBe(403);

    // The queue is paged and searchable: the shared test database holds far more waiting branches than one page.
    const needsRegion = await call('GET', '/admin/merchant-branches?needs_region=true&q=' + encodeURIComponent(shopName), ops.token);
    expect(needsRegion.json().data.map((row: { id: string }) => row.id)).toContain(branchId);

    const set = await call('PATCH', '/admin/merchant-branches/' + branchId + '/region', ops.token, { region_name: 'Lamongan Kota', tariff_type: 'LAMKOT' });
    expect(set.statusCode).toBe(200);
    expect(set.json().data).toMatchObject({ region_name: 'Lamongan Kota', tariff_type: 'LAMKOT' });

    // The Merchant sees the assigned region read-only through their own listing.
    const after = await call('GET', '/merchant/branches', merchantA.token);
    expect(after.json().data.find((row: { id: string }) => row.id === branchId)).toMatchObject({ region_name: 'Lamongan Kota', tariff_type: 'LAMKOT' });

    const stillNeeding = await call('GET', '/admin/merchant-branches?needs_region=true&q=' + encodeURIComponent(shopName), ops.token);
    expect(stillNeeding.json().data.map((row: { id: string }) => row.id)).not.toContain(branchId);
  });

  it('pages through the admin branch list with a cursor and rejects a malformed one', async () => {
    const first = await call('GET', '/admin/merchant-branches?limit=1', ops.token);
    expect(first.statusCode).toBe(200);
    expect(first.json().data).toHaveLength(1);
    expect(first.json().meta.page).toMatchObject({ limit: 1, has_more: true });
    const cursor = first.json().meta.page.next_cursor as string;
    const second = await call('GET', '/admin/merchant-branches?limit=1&cursor=' + encodeURIComponent(cursor), ops.token);
    expect(second.json().data[0].id).not.toBe(first.json().data[0].id);
    expect((await call('GET', '/admin/merchant-branches?cursor=bukan-cursor', ops.token)).statusCode).toBe(400);
    expect((await call('GET', '/admin/merchant-branches?limit=1', merchantA.token)).statusCode).toBe(403);
  });

  it('lets a Merchant set jam operasional on a branch, requiring opens_at and closes_at together', async () => {
    const branches = await call('GET', '/merchant/branches', merchantA.token);
    const branchId = branches.json().data[0].id as string;

    expect((await call('PATCH', '/merchant/branches/' + branchId, merchantA.token, { opens_at: '08:00' })).statusCode).toBe(400);

    const updated = await call('PATCH', '/merchant/branches/' + branchId, merchantA.token, { opens_at: '08:00', closes_at: '21:00' });
    expect(updated.statusCode).toBe(200);
    expect(updated.json().data).toMatchObject({ opens_at: '08:00', closes_at: '21:00' });

    const cleared = await call('PATCH', '/merchant/branches/' + branchId, merchantA.token, { opens_at: null, closes_at: null });
    expect(cleared.statusCode).toBe(200);
    expect(cleared.json().data).toMatchObject({ opens_at: null, closes_at: null });
  });

  it('lets a Merchant manage size/topping option groups on their own product, isolated from other merchants', async () => {
    const branches = await call('GET', '/merchant/branches', merchantA.token);
    const branchId = branches.json().data[0].id as string;
    const product = await call('POST', '/merchant/products', merchantA.token, { branch_id: branchId, name: 'Es Kopi Susu ' + Date.now(), price: 15000 });
    const productId = product.json().data.id as string;

    const size = await call('POST', '/merchant/options', merchantA.token, {
      product_id: productId, name: 'Ukuran', selection_type: 'SINGLE', required: true,
      choices: [{ name: 'Regular', price_delta: 0 }, { name: 'Large', price_delta: 5000 }],
    });
    expect(size.statusCode).toBe(200);
    expect(size.json().data.choices).toHaveLength(2);
    const groupId = size.json().data.id as string;
    const largeChoiceId = size.json().data.choices.find((choice: { name: string }) => choice.name === 'Large').id as string;

    const topping = await call('POST', '/merchant/options', merchantA.token, { product_id: productId, name: 'Topping', selection_type: 'MULTIPLE', choices: [{ name: 'Boba', price_delta: 3000 }] });
    const toppingChoiceId = topping.json().data.choices[0].id as string;

    const list = await call('GET', '/merchant/options?product_id=' + productId, merchantA.token);
    expect(list.json().data).toHaveLength(2);

    // Merchant B cannot manage Merchant A's product options.
    expect((await call('POST', '/merchant/options', merchantB.token, { product_id: productId, name: 'Curi', selection_type: 'SINGLE', choices: [] })).statusCode).toBe(404);
    expect((await call('PATCH', '/merchant/options/' + groupId, merchantB.token, { name: 'Curi' })).statusCode).toBe(404);
    expect((await call('POST', '/merchant/options/' + groupId + '/choices', merchantB.token, { name: 'Curi' })).statusCode).toBe(404);
    expect((await call('PATCH', '/merchant/option-choices/' + largeChoiceId, merchantB.token, { price_delta: 1 })).statusCode).toBe(404);

    const renamed = await call('PATCH', '/merchant/options/' + groupId, merchantA.token, { name: 'Ukuran Gelas' });
    expect(renamed.statusCode).toBe(200);
    expect(renamed.json().data.name).toBe('Ukuran Gelas');

    const deactivated = await call('PATCH', '/merchant/option-choices/' + toppingChoiceId, merchantA.token, { status: 'INACTIVE' });
    expect(deactivated.json().data.status).toBe('INACTIVE');

    const deleted = await call('DELETE', '/merchant/options/' + topping.json().data.id, merchantA.token);
    expect(deleted.statusCode).toBe(200);
    const afterDelete = await call('GET', '/merchant/options?product_id=' + productId, merchantA.token);
    expect(afterDelete.json().data).toHaveLength(1);
  });
});
