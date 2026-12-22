import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { merchantCategories, merchants, notificationOutbox, orders, rewardRules, rewards, setupCharges } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import { LOYALTY_CODE } from '../src/modules/rewards/service.js';
import { jakartaDayOfWeek } from '../src/shared/time.js';
import { authHeader, createActor, createArea, createDriver, customerTokenForOrder, idem, prepareDatabase, requireTestDatabase, testConfig, tinyJpeg, uniquePhone } from './helpers.js';

const DRIVER_PROGRESS_CHAIN = ['GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'PICKED_UP', 'GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER', 'COMPLETED'];

const databaseUrl = requireTestDatabase();
const shopName = 'Warung Marketplace ' + Date.now();

describe.skipIf(!databaseUrl)('Marketplace: discovery, quote and Customer checkout', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let ops: { userId: string; token: string };
  let merchant: { userId: string; token: string };
  let branchId = '';
  let productId = '';
  let reusableGuest = '';

  const call = (method: 'GET' | 'POST' | 'PATCH' | 'PUT', url: string, token: string | null, payload?: unknown, headers: Record<string, string> = {}) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...(token ? authHeader(token) : {}), ...headers, ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const guestToken = async (): Promise<string> => (await call('POST', '/auth/guest', null, { whatsapp_number: uniquePhone(), name: 'Pelanggan Marketplace' })).json().data.session.access_token as string;

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    // A fresh area of our own, not the shared one prepareDatabase returns: the local test database persists across
    // separate `vitest run` invocations, so a setup_charges row on a shared area would collide with itself on rerun.
    areaId = await createArea(resources.db, 'MKT');
    await resources.db.insert(setupCharges).values({ areaId, regionName: 'Lamongan Kota', regionKey: regionKey('Lamongan Kota'), tariffType: 'LAMKOT', amount: 8000 });
    // Set up before the first quote: the pricing context of an area is cached.
    await resources.db.insert(setupCharges).values({ areaId, regionName: 'Tugu Mantup', regionKey: regionKey('Tugu Mantup'), tariffType: 'NO_LAMKOT', amount: 30000 });
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3014));
    ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops Admin');
    merchant = await createActor(resources.db, 'MERCHANT', 'Pemilik Warung Marketplace');

    await call('POST', '/merchant/profile', merchant.token, { name: shopName, merchant_type: 'FOOD', area_id: areaId, address: 'Jl. Marketplace No. 1' });
    const branches = await call('GET', '/merchant/branches', merchant.token);
    branchId = branches.json().data[0].id as string;
    await call('PATCH', '/admin/merchant-branches/' + branchId + '/region', ops.token, { region_name: 'Lamongan Kota', tariff_type: 'LAMKOT' });
    const product = await call('POST', '/merchant/products', merchant.token, { branch_id: branchId, name: 'Nasi Goreng Spesial', price: 20000, category: 'Makanan' });
    productId = product.json().data.id as string;
    // Shared across the later, newer tests below (reject/rating/promo/hours) instead of a fresh guestToken() call
    // each — /auth/guest is rate-limited to 10/min in every environment (not just production), and this file's own
    // tests already use most of that budget.
    reusableGuest = await guestToken();
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('only lists a merchant in discovery once its branch has an Admin-assigned region', async () => {
    const stranger = await createActor(resources.db, 'MERCHANT', 'Belum Diverifikasi');
    await call('POST', '/merchant/profile', stranger.token, { name: 'Toko Belum Siap ' + Date.now(), merchant_type: 'SHOP', area_id: areaId, address: 'Jl. Belum Siap No. 1' });

    // Searched by name: the shared test database holds many more open merchants than one page.
    const list = await call('GET', '/marketplace/merchants?merchant_type=FOOD&q=' + encodeURIComponent(shopName), null);
    expect(list.statusCode).toBe(200);
    expect(list.json().data.map((row: { name: string }) => row.name)).toContain(shopName);

    const shopList = await call('GET', '/marketplace/merchants?merchant_type=SHOP', null);
    expect(shopList.json().data.map((row: { name: string }) => row.name)).not.toContain('Toko Belum Siap');

    const branchList = await call('GET', '/marketplace/merchants/' + (await call('GET', '/merchant/profile', merchant.token)).json().data.id + '/branches', null);
    expect(branchList.json().data.branches).toHaveLength(1);
    const products = await call('GET', '/marketplace/branches/' + branchId + '/products', null);
    expect(products.json().data.products).toMatchObject([{ name: 'Nasi Goreng Spesial', price: 20000 }]);
  });

  it('opens one store by its slug (the address in a store QR code) and refuses an unknown or inactive one', async () => {
    const profile = (await call('GET', '/merchant/profile', merchant.token)).json().data as { id: string; slug: string };
    const found = await call('GET', '/marketplace/merchants/by-slug/' + encodeURIComponent(profile.slug), null);
    expect(found.statusCode).toBe(200);
    expect(found.json().data).toMatchObject({ id: profile.id, name: shopName, slug: profile.slug });
    expect((await call('GET', '/marketplace/merchants/by-slug/tidak-ada-toko-ini', null)).statusCode).toBe(404);
    const page = await app.inject({ method: 'GET', url: '/toko/' + encodeURIComponent(profile.slug) });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain(shopName);
  });

  it('filters discovery by category_id', async () => {
    const [category] = await resources.db.insert(merchantCategories).values({ merchantType: 'FOOD', name: 'Kategori Uji ' + Date.now(), sortOrder: 99 }).returning({ id: merchantCategories.id });
    await resources.db.update(merchants).set({ categoryId: category!.id }).where(eq(merchants.name, shopName));

    const inCategory = await call('GET', '/marketplace/merchants?merchant_type=FOOD&category_id=' + category!.id, null);
    expect(inCategory.statusCode).toBe(200);
    expect(inCategory.json().data.map((row: { name: string }) => row.name)).toEqual([shopName]);

    const otherCategory = await call('GET', '/marketplace/merchants?merchant_type=FOOD&category_id=00000000-0000-4000-8000-000000000000', null);
    expect(otherCategory.json().data).toEqual([]);
  });

  it('searches outlets/stores by name and products by name together, and carries what the Beranda cards need (Cak Ed, 9 Des 2026)', async () => {
    const byProduct = await call('GET', '/marketplace/search?q=' + encodeURIComponent('Nasi Goreng Spesial'), null);
    expect(byProduct.statusCode).toBe(200);
    // The shared test database keeps earlier runs' merchants, so look for this run's own.
    expect(byProduct.json().data.products.filter((row: { merchant: { name: string } }) => row.merchant.name === shopName)).toMatchObject([{ name: 'Nasi Goreng Spesial', price: 20000, merchant: { merchant_type: 'FOOD' } }]);
    const byName = await call('GET', '/marketplace/search?q=' + encodeURIComponent(shopName), null);
    const found = byName.json().data.merchants.find((row: { name: string }) => row.name === shopName);
    expect(found).toMatchObject({ featured_photo_url: null, is_open_now: expect.any(Boolean) });
    expect(found.category_name).toContain('Kategori Uji');
    expect((await call('GET', '/marketplace/search?q=a', null)).statusCode).toBe(400);
    expect((await call('GET', '/marketplace/search?q=zzzz-tidak-ada-' + Date.now(), null)).json().data).toEqual({ merchants: [], products: [] });
  });

  it('quotes ongkir purely from the destination region, refuses a branch with no region yet, and lets a Guest complete checkout at WAITING_ADMIN', async () => {
    const guest = await guestToken();

    const quote = await call('POST', '/marketplace/quote', guest, { merchant_branch_id: branchId, items: [{ product_id: productId, quantity: 2 }], destination_region: 'Lamongan Kota' });
    expect(quote.statusCode).toBe(200);
    expect(quote.json().data).toMatchObject({ delivery_fee: 8000, product_subtotal: 40000, total_amount: 48000 });

    // A second branch that Admin has not yet assigned a region to cannot be quoted or ordered from.
    const secondBranch = await call('POST', '/merchant/branches', merchant.token, { name: 'Cabang Baru', address: 'Jl. Cabang Baru No. 2' });
    const secondBranchId = secondBranch.json().data.id as string;
    expect((await call('POST', '/marketplace/quote', guest, { merchant_branch_id: secondBranchId, items: [{ product_id: productId, quantity: 1 }], destination_region: 'Lamongan Kota' })).statusCode).toBe(422);

    const checkout = await call('POST', '/customer/orders', guest, {
      merchant_branch_id: branchId, items: [{ product_id: productId, quantity: 2 }],
      destination: { address: 'Perumahan Melati Blok A1', region_name: 'Lamongan Kota' }, payment_method: 'CASH_COD',
    }, idem());
    expect(checkout.statusCode).toBe(201);
    expect(checkout.json().data).toMatchObject({ status: 'WAITING_ADMIN', total_amount: 48000, delivery_fee: 8000 });
    expect(checkout.json().data.portal_url).toMatch(/^\/portal\//);

    const [stored] = await resources.db.select().from(orders).where(eq(orders.id, checkout.json().data.id));
    expect(stored).toMatchObject({ source: 'CUSTOMER_PORTAL', status: 'WAITING_ADMIN', assignedDriverId: null, subtotalAmount: 40000 });

    // Checking out without a session at all is refused, matching every other authenticated write in this API.
    expect((await call('POST', '/customer/orders', null, {
      merchant_branch_id: branchId, items: [{ product_id: productId, quantity: 1 }], destination: { address: 'Jl. Tanpa Sesi No. 1', region_name: 'Lamongan Kota' }, payment_method: 'CASH_COD',
    }, idem())).statusCode).toBe(401);
  });

  it('applies a claimed free-shipping reward to a Marketplace checkout, capped at the ongkir (Owner decision, 4 Okt 2026)', async () => {
    const guestRes = await call('POST', '/auth/guest', null, { whatsapp_number: uniquePhone(), name: 'Pelanggan Reward' });
    const guest = guestRes.json().data.session.access_token as string;
    const customerId = guestRes.json().data.customer_id as string;
    const [rule] = await resources.db.select().from(rewardRules).where(eq(rewardRules.code, LOYALTY_CODE));
    expect(rule).toBeDefined();
    await resources.db.insert(rewards).values({ customerId, ruleId: rule!.id, ruleSnapshot: { code: LOYALTY_CODE }, amount: 3000, status: 'CLAIMED', claimedAt: new Date() });

    const checkout = await call('POST', '/customer/orders', guest, {
      merchant_branch_id: branchId, items: [{ product_id: productId, quantity: 1 }],
      destination: { address: 'Jl. Reward No. 7', region_name: 'Lamongan Kota' }, payment_method: 'CASH_COD',
    }, idem());
    expect(checkout.statusCode).toBe(201);
    // Ongkir is 8000 (LAMKOT Lamongan Kota) + subtotal 20000, reward 3000 is fully within that, so it is spent in full.
    expect(checkout.json().data).toMatchObject({ total_amount: 25000, delivery_fee: 8000 });
    expect(checkout.json().data.lines).toContainEqual(expect.objectContaining({ kind: 'DISCOUNT', code: 'REWARD', amount: 3000 }));

    const [spent] = await resources.db.select({ status: rewards.status }).from(rewards).where(eq(rewards.customerId, customerId));
    expect(spent?.status).toBe('REDEEMED');

    // A second order the same day has nothing left to spend — no reward line, full price.
    const second = await call('POST', '/customer/orders', guest, {
      merchant_branch_id: branchId, items: [{ product_id: productId, quantity: 1 }],
      destination: { address: 'Jl. Reward No. 8', region_name: 'Lamongan Kota' }, payment_method: 'CASH_COD',
    }, idem());
    expect(second.json().data.total_amount).toBe(28000);
    expect(second.json().data.lines.some((line: { code: string }) => line.code === 'REWARD')).toBe(false);
  });

  it('requires a payment proof photo for Bank Transfer checkout, and stores it against the order', async () => {
    const guest = await guestToken();
    const body = { merchant_branch_id: branchId, items: [{ product_id: productId, quantity: 1 }], destination: { address: 'Jl. Transfer No. 3', region_name: 'Lamongan Kota' }, payment_method: 'BANK_TRANSFER' as const };
    expect((await call('POST', '/customer/orders', guest, body, idem())).statusCode).toBe(400);

    const withProof = await call('POST', '/customer/orders', guest, { ...body, payment_proof: tinyJpeg() }, idem());
    expect(withProof.statusCode).toBe(201);
    expect(withProof.json().data).toMatchObject({ payment_status: 'SUBMITTED' });
  });

  it('lets an Ops Admin close the loop by manually assigning a driver to the resulting WAITING_ADMIN order', async () => {
    const guest = await guestToken();
    const checkout = await call('POST', '/customer/orders', guest, {
      merchant_branch_id: branchId, items: [{ product_id: productId, quantity: 1 }],
      destination: { address: 'Jl. Tutup Lingkaran No. 9', region_name: 'Lamongan Kota' }, payment_method: 'CASH_COD',
    }, idem());
    expect(checkout.statusCode).toBe(201);

    const driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID' });
    const assigned = await call('POST', '/admin/orders/' + checkout.json().data.id + '/assign-driver', ops.token, { driver_id: driver.driverId });
    expect(assigned.statusCode).toBe(200);
    expect(assigned.json().data.status).toBe('ASSIGNED');
  });

  it('lets the Merchant see an incoming Marketplace order and advance their own prep status, forward-only and isolated from other merchants', async () => {
    const guest = await guestToken();
    const checkout = await call('POST', '/customer/orders', guest, {
      merchant_branch_id: branchId, items: [{ product_id: productId, quantity: 2 }],
      destination: { address: 'Jl. Order Masuk No. 7', region_name: 'Lamongan Kota' }, payment_method: 'CASH_COD',
    }, idem());
    expect(checkout.statusCode).toBe(201);
    const orderId = checkout.json().data.id as string;

    const stranger = await createActor(resources.db, 'MERCHANT', 'Merchant Lain');
    await call('POST', '/merchant/profile', stranger.token, { name: 'Toko Lain ' + Date.now(), merchant_type: 'SHOP', area_id: areaId, address: 'Jl. Lain No. 1' });
    expect((await call('GET', '/merchant/orders/' + orderId, stranger.token)).statusCode).toBe(404);
    expect((await call('POST', '/merchant/orders/' + orderId + '/advance', stranger.token)).statusCode).toBe(404);

    // Hidden from the Merchant until a driver has the order (Cak Ed, 16 Nov 2026).
    expect((await call('GET', '/merchant/orders', merchant.token)).json().data.find((row: { id: string }) => row.id === orderId)).toBeUndefined();
    expect((await call('GET', '/merchant/orders/' + orderId, merchant.token)).statusCode).toBe(404);
    expect((await call('POST', '/merchant/orders/' + orderId + '/advance', merchant.token)).statusCode).toBe(404);
    const taker = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID' });
    expect((await call('POST', '/admin/orders/' + orderId + '/assign-driver', ops.token, { driver_id: taker.driverId })).statusCode).toBe(200);

    const incoming = await call('GET', '/merchant/orders', merchant.token);
    expect(incoming.statusCode).toBe(200);
    expect(incoming.json().data.find((row: { id: string }) => row.id === orderId)).toMatchObject({ merchant_prep_status: 'NEW', customer_name: 'Pelanggan Marketplace', items: [{ name: 'Nasi Goreng Spesial', quantity: 2 }] });

    const toPreparing = await call('POST', '/merchant/orders/' + orderId + '/advance', merchant.token);
    expect(toPreparing.statusCode).toBe(200);
    expect(toPreparing.json().data.merchant_prep_status).toBe('PREPARING');
    const toReady = await call('POST', '/merchant/orders/' + orderId + '/advance', merchant.token);
    expect(toReady.json().data.merchant_prep_status).toBe('READY');
    // The driver holding the order is told by push/outbox that the order is ready for pickup (Cak Ed, 16 Nov 2026).
    const readyNotice = await resources.db.select().from(notificationOutbox).where(eq(notificationOutbox.dedupeKey, 'merchant-ready:' + orderId));
    expect(readyNotice.length).toBeGreaterThanOrEqual(1);
    expect((await call('POST', '/merchant/orders/' + orderId + '/advance', merchant.token)).statusCode).toBe(422);
  });

  it('refuses checkout outside the branch\'s scheduled operating hours, independent of the manual open/closed toggle', async () => {
    // A 1-minute daily window is "closed" at any moment this test is likely to run (negligible ~1/1440 flake risk,
    // no worse than other wall-clock-dependent tests in this suite; isWithinHours itself has deterministic unit
    // tests in tests/time.test.ts covering same-day and overnight windows precisely).
    const alwaysClosedBranch = await call('POST', '/merchant/branches', merchant.token, { name: 'Cabang Jam Sempit', address: 'Jl. Jam Sempit No. 1', opens_at: '00:00', closes_at: '00:01' });
    const closedBranchId = alwaysClosedBranch.json().data.id as string;
    await call('PATCH', '/admin/merchant-branches/' + closedBranchId + '/region', ops.token, { region_name: 'Lamongan Kota', tariff_type: 'LAMKOT' });
    const product = await call('POST', '/merchant/products', merchant.token, { branch_id: closedBranchId, name: 'Produk Jam Sempit', price: 10000 });

    const guest = await guestToken();
    const checkout = await call('POST', '/customer/orders', guest, {
      merchant_branch_id: closedBranchId, items: [{ product_id: product.json().data.id, quantity: 1 }],
      destination: { address: 'Jl. Coba Saat Tutup No. 1', region_name: 'Lamongan Kota' }, payment_method: 'CASH_COD',
    }, idem());
    expect(checkout.statusCode).toBe(422);
    expect(checkout.json().error.code).toBe('BRANCH_CLOSED');
  });

  it('applies the best automatic Merchant promo at quote and checkout, respecting the discount cap, minimum spend, and product scope', async () => {
    // Rejected: FIXED type sent without discount_amount (server-side shape validation, not a client-only check).
    expect((await call('POST', '/merchant/promos', merchant.token, { branch_id: branchId, name: 'Salah', discount_type: 'FIXED' })).statusCode).toBe(400);

    // Merchant cannot manage promos for a branch that is not their own.
    const stranger = await createActor(resources.db, 'MERCHANT', 'Merchant Promo Lain');
    await call('POST', '/merchant/profile', stranger.token, { name: 'Toko Promo Lain ' + Date.now(), merchant_type: 'SHOP', area_id: areaId, address: 'Jl. Promo Lain No. 1' });
    expect((await call('POST', '/merchant/promos', stranger.token, { branch_id: branchId, name: 'Curi Cabang', discount_type: 'PERCENT', discount_percent: 50 })).statusCode).toBe(404);

    // The form sends null for every optional field left empty.
    const emptyOptionals = await call('POST', '/merchant/promos', merchant.token, { branch_id: branchId, name: 'Isian Opsional Kosong', discount_type: 'PERCENT', discount_percent: 1, max_discount_amount: null, min_subtotal_amount: 0, product_ids: null, starts_at: null, ends_at: null });
    expect(emptyOptionals.statusCode, JSON.stringify(emptyOptionals.json())).toBe(200);
    await call('PATCH', '/merchant/promos/' + emptyOptionals.json().data.id, merchant.token, { status: 'INACTIVE' });

    const tenPercentOff = await call('POST', '/merchant/promos', merchant.token, { branch_id: branchId, name: 'Diskon 10%', discount_type: 'PERCENT', discount_percent: 10, max_discount_amount: 3000 });
    expect(tenPercentOff.statusCode).toBe(200);
    // Requires more spend than a single item reaches — should never apply on its own.
    await call('POST', '/merchant/promos', merchant.token, { branch_id: branchId, name: 'Belanja Rp100rb', discount_type: 'FIXED', discount_amount: 15000, min_subtotal_amount: 100000 });

    const guest = await guestToken();
    // Product price 20000 x 1 = subtotal 20000; 10% = 2000, under the 3000 cap, so 2000 wins over the unreachable promo.
    const quote = await call('POST', '/marketplace/quote', guest, { merchant_branch_id: branchId, items: [{ product_id: productId, quantity: 1 }], destination_region: 'Lamongan Kota' });
    expect(quote.json().data).toMatchObject({ product_subtotal: 20000, delivery_fee: 8000, promo_discount: 2000, promo_name: 'Diskon 10%', total_amount: 26000 });

    const checkout = await call('POST', '/customer/orders', guest, {
      merchant_branch_id: branchId, items: [{ product_id: productId, quantity: 1 }],
      destination: { address: 'Jl. Promo No. 1', region_name: 'Lamongan Kota' }, payment_method: 'CASH_COD',
    }, idem());
    expect(checkout.statusCode).toBe(201);
    expect(checkout.json().data).toMatchObject({ promo_discount: 2000, total_amount: 26000 });
    const [stored] = await resources.db.select().from(orders).where(eq(orders.id, checkout.json().data.id));
    expect(stored).toMatchObject({ promoDiscountAmount: 2000, totalAmount: 26000 });

    // A product-scoped promo only applies when the order actually includes that product.
    const otherProduct = await call('POST', '/merchant/products', merchant.token, { branch_id: branchId, name: 'Es Teh Promo', price: 5000 });
    const otherProductId = otherProduct.json().data.id as string;
    await call('POST', '/merchant/promos', merchant.token, { branch_id: branchId, name: 'Khusus Es Teh', discount_type: 'FIXED', discount_amount: 1000, product_ids: [otherProductId] });
    const scopedQuote = await call('POST', '/marketplace/quote', guest, { merchant_branch_id: branchId, items: [{ product_id: productId, quantity: 1 }], destination_region: 'Lamongan Kota' });
    expect(scopedQuote.json().data.promo_name).toBe('Diskon 10%');
    const scopedQuoteWithTea = await call('POST', '/marketplace/quote', guest, { merchant_branch_id: branchId, items: [{ product_id: otherProductId, quantity: 1 }], destination_region: 'Lamongan Kota' });
    expect(scopedQuoteWithTea.json().data).toMatchObject({ promo_name: 'Khusus Es Teh', promo_discount: 1000 });
  });

  it('uses the outlet\'s own region as the ongkir origin, so a NO LAMKOT outlet follows the NO LAMKOT rule (Cak Ed, 1 Des 2026)', async () => {
    const branch = await call('POST', '/merchant/branches', merchant.token, { name: 'Cabang Tugu', address: 'Tugu, Mantup, Lamongan' });
    const tuguBranchId = branch.json().data.id as string;
    await call('PATCH', '/admin/merchant-branches/' + tuguBranchId + '/region', ops.token, { region_name: 'Tugu Mantup', tariff_type: 'NO_LAMKOT' });
    const tuguProduct = await call('POST', '/merchant/products', merchant.token, { branch_id: tuguBranchId, name: 'Produk Tugu', price: 10000 });
    const guest = reusableGuest;
    const fromTugu = await call('POST', '/marketplace/quote', guest, { merchant_branch_id: tuguBranchId, items: [{ product_id: tuguProduct.json().data.id as string, quantity: 1 }], destination_region: 'Lamongan Kota' });
    expect(fromTugu.statusCode, JSON.stringify(fromTugu.json())).toBe(200);
    expect(fromTugu.json().data.basis.origin).toMatchObject({ region: 'Tugu Mantup', tariff_type: 'NO_LAMKOT' });
    // A NO LAMKOT origin must not fall back to the flat LAMKOT price of the destination (8.000).
    expect(fromTugu.json().data.delivery_fee).toBeGreaterThan(8000);
    expect(fromTugu.json().data.delivery_fee % 1000).toBe(0);
  });

  it('keeps a Shop product\'s size and weight from the Merchant on the order for the Driver, and ignores them for a Food merchant', async () => {
    const shop = await createActor(resources.db, 'MERCHANT', 'Pemilik Toko Ukuran');
    await call('POST', '/merchant/profile', shop.token, { name: 'Toko Ukuran ' + Date.now(), merchant_type: 'SHOP', area_id: areaId, address: 'Jl. Toko No. 1' });
    const shopBranchId = (await call('GET', '/merchant/branches', shop.token)).json().data[0].id as string;
    await call('PATCH', '/admin/merchant-branches/' + shopBranchId + '/region', ops.token, { region_name: 'Lamongan Kota', tariff_type: 'LAMKOT' });
    const created = await call('POST', '/merchant/products', shop.token, { branch_id: shopBranchId, name: 'Kardus Besar', price: 50000, length_cm: 40, width_cm: 30, height_cm: 20, weight_gram: 2500 });
    expect(created.json().data).toMatchObject({ length_cm: 40, width_cm: 30, height_cm: 20, weight_gram: 2500 });
    const updated = await call('PATCH', '/merchant/products/' + created.json().data.id, shop.token, { weight_gram: 3000 });
    expect(updated.json().data).toMatchObject({ length_cm: 40, weight_gram: 3000 });
    const foodProduct = await call('POST', '/merchant/products', merchant.token, { branch_id: branchId, name: 'Nasi Berat ' + Date.now(), price: 12000, weight_gram: 500 });
    expect(foodProduct.json().data.weight_gram).toBeNull();

    const order = await call('POST', '/customer/orders', reusableGuest, {
      merchant_branch_id: shopBranchId, items: [{ product_id: created.json().data.id as string, quantity: 2 }],
      destination: { address: 'Jl. Ukuran No. 1', region_name: 'Lamongan Kota' }, payment_method: 'CASH_COD',
    }, idem());
    expect(order.statusCode).toBe(201);
    const [row] = await resources.db.select().from(orders).where(eq(orders.id, order.json().data.id as string));
    expect((row!.pickupSnapshot as { goods_total?: unknown }).goods_total).toEqual({ weight_kg: 6, volumetric_kg: 8, longest_side_cm: 40, incomplete: false });
    expect((row!.pickupSnapshot as { goods_size?: unknown }).goods_size).toEqual([{ name: 'Kardus Besar', quantity: 2, length_cm: 40, width_cm: 30, height_cm: 20, weight_gram: 3000 }]);
  });

  it('prices a Marketplace order using the chosen product options, enforcing a required single-choice group', async () => {
    const product = await call('POST', '/merchant/products', merchant.token, { branch_id: branchId, name: 'Es Kopi Susu ' + Date.now(), price: 15000 });
    const drinkId = product.json().data.id as string;
    const size = await call('POST', '/merchant/options', merchant.token, { product_id: drinkId, name: 'Ukuran', selection_type: 'SINGLE', required: true, choices: [{ name: 'Regular', price_delta: 0 }, { name: 'Large', price_delta: 5000 }] });
    const regularId = size.json().data.choices.find((choice: { name: string }) => choice.name === 'Regular').id as string;
    const largeId = size.json().data.choices.find((choice: { name: string }) => choice.name === 'Large').id as string;
    const topping = await call('POST', '/merchant/options', merchant.token, { product_id: drinkId, name: 'Topping', selection_type: 'MULTIPLE', choices: [{ name: 'Boba', price_delta: 3000 }] });
    const bobaId = topping.json().data.choices[0].id as string;

    const guest = await guestToken();
    // Required "Ukuran" group missing entirely.
    const missingRequired = await call('POST', '/marketplace/quote', guest, { merchant_branch_id: branchId, items: [{ product_id: drinkId, quantity: 1 }], destination_region: 'Lamongan Kota' });
    expect(missingRequired.statusCode).toBe(422);
    expect(missingRequired.json().error.code).toBe('OPTION_REQUIRED');

    // Picking two choices from a SINGLE group is invalid.
    const twoFromSingle = await call('POST', '/marketplace/quote', guest, { merchant_branch_id: branchId, items: [{ product_id: drinkId, quantity: 1, option_choice_ids: [regularId, largeId] }], destination_region: 'Lamongan Kota' });
    expect(twoFromSingle.statusCode).toBe(422);
    expect(twoFromSingle.json().error.code).toBe('OPTION_INVALID');

    // Large (+5000) + Boba (+3000) on a 15000 base, quantity 2 => (15000+5000+3000)*2 = 46000.
    const checkout = await call('POST', '/customer/orders', guest, {
      merchant_branch_id: branchId, items: [{ product_id: drinkId, quantity: 2, option_choice_ids: [largeId, bobaId] }],
      destination: { address: 'Jl. Varian No. 1', region_name: 'Lamongan Kota' }, payment_method: 'CASH_COD',
    }, idem());
    expect(checkout.statusCode).toBe(201);
    expect(checkout.json().data.lines).toContainEqual(expect.objectContaining({ label: expect.stringContaining('Large, Boba'), amount: 46000 }));
  });

  it('snapshots the Owner-set admin fee onto the order without touching what the Customer pays, and rolls it into the Merchant finance summary once completed', async () => {
    const guest = await guestToken();
    const checkout = await call('POST', '/customer/orders', guest, {
      merchant_branch_id: branchId, items: [{ product_id: productId, quantity: 1 }],
      destination: { address: 'Jl. Selesai No. 5', region_name: 'Lamongan Kota' }, payment_method: 'CASH_COD',
    }, idem());
    expect(checkout.statusCode).toBe(201);
    const orderId = checkout.json().data.id as string;
    const data = checkout.json().data;
    // The 500 admin fee is an internal record against the Merchant's own take — never added to what the Customer
    // pays (computed here from the order's own subtotal/delivery/promo fields so it holds regardless of any promo
    // an earlier test in this file left active on the branch).
    expect(data.total_amount).toBe(20000 + data.delivery_fee - (data.promo_discount ?? 0));
    const [stored] = await resources.db.select().from(orders).where(eq(orders.id, orderId));
    expect(stored).toMatchObject({ merchantFeeAmount: 500, subtotalAmount: 20000 });

    const before = (await call('GET', '/merchant/finance-summary', merchant.token)).json().data;

    const driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID' });
    await call('POST', '/admin/orders/' + orderId + '/assign-driver', ops.token, { driver_id: driver.driverId });
    for (const step of DRIVER_PROGRESS_CHAIN) await call('POST', '/driver/orders/' + orderId + '/progress', driver.token, { progress_type: step });
    expect((await resources.db.select({ status: orders.status }).from(orders).where(eq(orders.id, orderId)))[0]!.status).toBe('COMPLETED');

    const after = (await call('GET', '/merchant/finance-summary', merchant.token)).json().data;
    expect(after.order_count).toBe(before.order_count + 1);
    expect(after.gross_sales).toBe(before.gross_sales + 20000 - (data.promo_discount ?? 0)); // what the driver paid the store: subtotal minus its own promo, delivery fee excluded
    expect(after.admin_fee_total).toBe(before.admin_fee_total + 500);
    expect(after.net_amount).toBe(after.gross_sales - after.admin_fee_total);

    // Isolated per Merchant: a stranger's summary never sees this order.
    const stranger = await createActor(resources.db, 'MERCHANT', 'Merchant Finance Lain');
    await call('POST', '/merchant/profile', stranger.token, { name: 'Toko Finance Lain ' + Date.now(), merchant_type: 'SHOP', area_id: areaId, address: 'Jl. Finance Lain No. 1' });
    expect((await call('GET', '/merchant/finance-summary', stranger.token)).json().data).toMatchObject({ order_count: 0, gross_sales: 0, admin_fee_total: 0, net_amount: 0 });
  });

  it('lets a Merchant reject an incoming order, cancelling it outright with no fee (Owner decision, 27 Sep 2026)', async () => {
    const guest = reusableGuest;
    const checkout = await call('POST', '/customer/orders', guest, {
      merchant_branch_id: branchId, items: [{ product_id: productId, quantity: 1 }],
      destination: { address: 'Jl. Tolak Order No. 1', region_name: 'Lamongan Kota' }, payment_method: 'CASH_COD',
    }, idem());
    const orderId = checkout.json().data.id as string;

    const stranger = await createActor(resources.db, 'MERCHANT', 'Merchant Tolak Lain');
    await call('POST', '/merchant/profile', stranger.token, { name: 'Toko Tolak Lain ' + Date.now(), merchant_type: 'SHOP', area_id: areaId, address: 'Jl. Tolak Lain No. 1' });
    expect((await call('POST', '/merchant/orders/' + orderId + '/reject', stranger.token, { reason: 'Bukan punyaku' })).statusCode).toBe(404);

    const rejected = await call('POST', '/merchant/orders/' + orderId + '/reject', merchant.token, { reason: 'Stok bahan habis' });
    expect(rejected.statusCode).toBe(200);
    expect(rejected.json().data.status).toBe('CANCELLED');
    const [stored] = await resources.db.select().from(orders).where(eq(orders.id, orderId));
    expect(stored).toMatchObject({ status: 'CANCELLED', cancellationReasonCode: 'MERCHANT_REJECTED', cancellationNote: 'Stok bahan habis', cancelledByType: 'MERCHANT', cancellationFeeAmount: 0 });

    // A short reason is refused before it ever reaches the service layer.
    const another = await call('POST', '/customer/orders', guest, {
      merchant_branch_id: branchId, items: [{ product_id: productId, quantity: 1 }],
      destination: { address: 'Jl. Tolak Order No. 2', region_name: 'Lamongan Kota' }, payment_method: 'CASH_COD',
    }, idem());
    expect((await call('POST', '/merchant/orders/' + another.json().data.id + '/reject', merchant.token, { reason: 'x' })).statusCode).toBe(400);
    // Rejecting an already-terminal order is refused.
    expect((await call('POST', '/merchant/orders/' + orderId + '/reject', merchant.token, { reason: 'Coba lagi' })).json().error.code).toBe('ORDER_INVALID_STATE');
  });

  it('lets a Customer rate the Merchant on the invoice portal once the order is completed, once per order', async () => {
    const guest = reusableGuest;
    const checkout = await call('POST', '/customer/orders', guest, {
      merchant_branch_id: branchId, items: [{ product_id: productId, quantity: 1 }],
      destination: { address: 'Jl. Rating Merchant No. 1', region_name: 'Lamongan Kota' }, payment_method: 'CASH_COD',
    }, idem());
    const orderId = checkout.json().data.id as string;
    const portalUrl = checkout.json().data.portal_url as string;
    const portalToken = portalUrl.split('/portal/')[1]!;

    const before = await call('GET', '/public/orders/' + portalToken, null);
    expect(before.json().data.merchant).toMatchObject({ name: shopName, rating: { can_rate: false, score: null } });

    const driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID' });
    await call('POST', '/admin/orders/' + orderId + '/assign-driver', ops.token, { driver_id: driver.driverId });
    for (const step of DRIVER_PROGRESS_CHAIN) await call('POST', '/driver/orders/' + orderId + '/progress', driver.token, { progress_type: step });

    const afterComplete = await call('GET', '/public/orders/' + portalToken, null);
    expect(afterComplete.json().data.merchant.rating).toEqual({ can_rate: true, score: null, review: null });

        const ownerToken = await customerTokenForOrder(resources.db, orderId);
    expect((await call('POST', '/public/orders/' + portalToken + '/rating/merchant', null, { score: 5 })).json().error.code).toBe('CUSTOMER_LOGIN_REQUIRED');
    const rate = await call('POST', '/public/orders/' + portalToken + '/rating/merchant', ownerToken, { score: 5, review: 'Enak dan cepat' });
    expect(rate.statusCode).toBe(200);
    expect((await call('POST', '/public/orders/' + portalToken + '/rating/merchant', ownerToken, { score: 4 })).json().error.code).toBe('RATING_ALREADY_SUBMITTED');

    const merchantProfile = await call('GET', '/merchant/profile', merchant.token);
    expect(merchantProfile.json().data.rating_summary).toMatchObject({ average: 5, count: expect.any(Number) });

    // The public discovery listing surfaces the same rating_summary. Filtered by name (not just sort=rating) since
    // the shared local test database has accumulated well past listMerchants' own row cap across many past runs —
    // an unfiltered listing can't be relied on to include this run's own merchant at all.
    const discovery = await call('GET', '/marketplace/merchants?sort=rating&q=' + encodeURIComponent(shopName), null);
    expect(discovery.statusCode).toBe(200);
    expect(discovery.json().data[0]).toMatchObject({ name: shopName, rating_summary: { average: 5 } });
  });

  it('lets a Merchant create a FREE_ONGKIR promo that waives the delivery fee (capped at the fee itself), never the product subtotal', async () => {
    const created = await call('POST', '/merchant/promos', merchant.token, { branch_id: branchId, name: 'Gratis Ongkir Min 15rb', discount_type: 'FREE_ONGKIR', discount_amount: 6000, min_subtotal_amount: 15000 });
    expect(created.statusCode).toBe(200);
    expect(created.json().data).toMatchObject({ discount_type: 'FREE_ONGKIR', discount_amount: 6000 });
    // Below the Rp1000 floor is refused server-side.
    expect((await call('POST', '/merchant/promos', merchant.token, { branch_id: branchId, name: 'Terlalu Kecil', discount_type: 'FREE_ONGKIR', discount_amount: 500 })).statusCode).toBe(400);

    const guest = reusableGuest;
    // Product subtotal 20000 >= min 15000, delivery fee 8000 (Lamongan Kota) -> ongkir waived down to 8000-6000=2000, never touching the 20000 product subtotal.
    const quote = await call('POST', '/marketplace/quote', guest, { merchant_branch_id: branchId, items: [{ product_id: productId, quantity: 1 }], destination_region: 'Lamongan Kota' });
    expect(quote.json().data).toMatchObject({ product_subtotal: 20000, delivery_fee: 8000, promo_discount: 6000, promo_name: 'Gratis Ongkir Min 15rb', total_amount: 22000 });
    await call('PATCH', '/merchant/promos/' + created.json().data.id, merchant.token, { status: 'INACTIVE' });
  });

  it('lets a Merchant set a per-day-of-week operating schedule that overrides the single daily one for that day only', async () => {
    const branch = await call('POST', '/merchant/branches', merchant.token, { name: 'Cabang Jadwal Mingguan', address: 'Jl. Jadwal No. 1', opens_at: '08:00', closes_at: '20:00' });
    const scheduleBranchId = branch.json().data.id as string;
    await call('PATCH', '/admin/merchant-branches/' + scheduleBranchId + '/region', ops.token, { region_name: 'Lamongan Kota', tariff_type: 'LAMKOT' });
    const product = await call('POST', '/merchant/products', merchant.token, { branch_id: scheduleBranchId, name: 'Produk Jadwal', price: 10000 });

    const today = jakartaDayOfWeek();
    const set = await call('PUT', '/merchant/branches/' + scheduleBranchId + '/hours', merchant.token, { hours: [{ day_of_week: today, opens_at: '00:00', closes_at: '00:01' }] });
    expect(set.statusCode).toBe(200);
    expect(set.json().data).toEqual([{ day_of_week: today, opens_at: '00:00', closes_at: '00:01' }]);

    const guest = reusableGuest;
    // Today's override (00:00-00:01) makes the branch closed right now, overriding the wide 08:00-20:00 daily default.
    const checkout = await call('POST', '/customer/orders', guest, {
      merchant_branch_id: scheduleBranchId, items: [{ product_id: product.json().data.id, quantity: 1 }],
      destination: { address: 'Jl. Jadwal Tutup No. 1', region_name: 'Lamongan Kota' }, payment_method: 'CASH_COD',
    }, idem());
    expect(checkout.statusCode).toBe(422);
    expect(checkout.json().error.code).toBe('BRANCH_CLOSED');

    // Setting today's override to a genuinely wide window (rather than relying on the branch's own static hours,
    // which may or may not cover the real wall-clock moment this test happens to run at) reopens the branch.
    await call('PUT', '/merchant/branches/' + scheduleBranchId + '/hours', merchant.token, { hours: [{ day_of_week: today, opens_at: '00:00', closes_at: '23:59' }] });
    const reopened = await call('POST', '/customer/orders', guest, {
      merchant_branch_id: scheduleBranchId, items: [{ product_id: product.json().data.id, quantity: 1 }],
      destination: { address: 'Jl. Jadwal Buka No. 1', region_name: 'Lamongan Kota' }, payment_method: 'CASH_COD',
    }, idem());
    expect(reopened.statusCode).toBe(201);

    // Clearing the override entirely (empty array) removes today's row — the mechanic that reverts a branch back
    // to its own static daily schedule, verified here without depending on whether that static window happens to
    // cover the real wall-clock moment this test runs at.
    const cleared = await call('PUT', '/merchant/branches/' + scheduleBranchId + '/hours', merchant.token, { hours: [] });
    expect(cleared.json().data).toEqual([]);
  });
});
