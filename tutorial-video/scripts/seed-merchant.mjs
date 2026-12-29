/**
 * Menambah satu toko contoh lengkap (produk, order, promo, tagihan) di atas hasil seed-admin.mjs, untuk video tutorial Merchant.
 *   TEST_DATABASE_URL=postgres://.../mer_auth_test STORAGE_DIR=/folder/berkas node --import tsx tutorial-video/scripts/seed-merchant.mjs
 */
import { readFileSync } from 'node:fs';
import { eq } from 'drizzle-orm';
import { buildApp } from '../../src/app.js';
import { createDatabase } from '../../src/db/client.js';
import * as t from '../../src/db/schema.js';
import { hashSecret } from '../../src/shared/security.js';
import { authHeader, createActor, idem, issueSession, requireTestDatabase, testConfig, uniquePhone } from '../../tests/helpers.js';

const url = requireTestDatabase();
if (!url || !process.env.STORAGE_DIR) throw new Error('TEST_DATABASE_URL dan STORAGE_DIR wajib diisi.');
const { db, client } = createDatabase(url);
const app = await buildApp(testConfig(url, process.env.STORAGE_DIR, 3096));
let ip = 0;
const call = async (method, path, token, payload) => {
  const response = await app.inject({ method, url: '/api/v1' + path, remoteAddress: '10.70.1.' + (1 + ip++ % 250), headers: { ...(token ? authHeader(token) : {}), ...idem(), ...(payload ? { 'content-type': 'application/json' } : {}) }, ...(payload ? { payload: JSON.stringify(payload) } : {}) });
  if (response.statusCode >= 400) throw new Error(method + ' ' + path + ' ' + response.statusCode + ' ' + response.body.slice(0, 400));
  return response.json().data;
};
const photo = (name) => 'data:image/jpeg;base64,' + readFileSync(new URL('../../public/' + name, import.meta.url)).toString('base64');
const ago = (days, hours = 0) => new Date(Date.now() - days * 86_400_000 - hours * 3_600_000);

const [area] = await db.select().from(t.areas).where(eq(t.areas.id, (await db.select().from(t.outlets).limit(1))[0].areaId));
const [ops] = await db.select().from(t.users).where(eq(t.users.email, 'rina@contoh.id'));
const opsToken = await issueSession(db, ops.id, { elevated: true });
const owner = await createActor(db, 'MERCHANT', 'Bu Ani');
await db.update(t.users).set({ email: 'ani@contoh.id' }).where(eq(t.users.id, owner.userId));

await call('POST', '/merchant/profile', owner.token, { name: 'Warung Bu Ani', merchant_type: 'FOOD', area_id: area.id, address: 'Jl. Lamongrejo 12, Lamongan', contact_reference: uniquePhone() });
await call('PATCH', '/merchant/profile/photos', owner.token, { logo: photo('brand/generik/makanan.jpg'), front_photo: photo('brand/generik/bakar.jpg') });
const [branch] = await call('GET', '/merchant/branches', owner.token);
await call('PATCH', '/admin/merchant-branches/' + branch.id + '/region', opsToken, { region_name: 'Tumenggungan', tariff_type: 'LAMKOT' });
await call('PATCH', '/merchant/branches/' + branch.id, owner.token, { opens_at: process.env.OPEN_ALL_DAY ? '00:00' : '07:00', closes_at: process.env.OPEN_ALL_DAY ? '23:59' : '21:00' });
await db.update(t.merchants).set({ verificationStatus: 'VERIFIED' }).where(eq(t.merchants.ownerId, owner.userId));
const [merchant] = await db.select().from(t.merchants).where(eq(t.merchants.ownerId, owner.userId));

const menu = [];
for (const [name, price, category, file] of [['Nasi Ayam Sayur', 18_000, 'Makanan', 'sehat'], ['Mie Kuah Telur', 16_000, 'Makanan', 'mie'], ['Es Kopi Susu', 12_000, 'Minuman', 'kopi']]) {
  const product = await call('POST', '/merchant/products', owner.token, { branch_id: branch.id, name, price, category });
  await call('POST', '/merchant/products/' + product.id + '/photos', owner.token, { photo: photo('brand/generik/' + file + '.jpg') });
  menu.push(product);
}

const order = async (name, items, region, notes) => {
  const guest = (await call('POST', '/auth/guest', undefined, { whatsapp_number: uniquePhone(), name })).session.access_token;
  const made = await call('POST', '/customer/orders', guest, { merchant_branch_id: branch.id, items: items.map(([index, quantity]) => ({ product_id: menu[index].id, quantity })), destination: { address: 'Jl. Kusuma Bangsa 12', region_name: region }, payment_method: 'CASH_COD', ...(notes ? { notes } : {}) });
  return made.id;
};
const riders = Object.fromEntries((await db.select({ name: t.drivers.username, userId: t.drivers.userId, driverId: t.drivers.id }).from(t.drivers)).map((row) => [row.name, row]));
const past = [['Mbak Rini', [[0, 2]], 'Jetis'], ['Pak Hadi', [[1, 1], [2, 1]], 'Sidokumpul'], ['Bu Lilik', [[0, 3]], 'Tumenggungan'], ['Mas Doni', [[1, 2]], 'Sukomulyo'], ['Bu Sari', [[0, 1], [2, 2]], 'Jetis'], ['Pak Slamet', [[0, 3]], 'Made']];
for (const [index, [name, items, region]] of past.entries()) {
  const id = await order(name, items, region);
  await db.update(t.orders).set({ status: 'COMPLETED', assignedDriverId: riders.agus.driverId, merchantPrepStatus: 'READY', createdAt: ago(index * 3 + 1, 2), completedAt: ago(index * 3 + 1, 1) }).where(eq(t.orders.id, id));
}
// Order baru terlihat oleh merchant setelah ada driver yang memegangnya.
const held = async (driver, status, ...rest) => { const id = await order(...rest); await db.update(t.orders).set({ status, assignedDriverId: riders[driver].driverId }).where(eq(t.orders.id, id)); return id; };
const advance = (id) => call('POST', '/merchant/orders/' + id + '/advance', owner.token, {});
const ready = await held('joko', 'ARRIVED_PICKUP', 'Mbak Dewi', [[1, 2]], 'Sidokumpul'); await advance(ready); await advance(ready);
const cooking = await held('budi', 'GOING_TO_PICKUP', 'Mas Fajar', [[0, 2], [2, 2]], 'Jetis', 'Pedasnya sedang ya'); await advance(cooking);
await call('POST', '/driver/orders/' + cooking + '/merchant-messages', await issueSession(db, riders.budi.userId), { body: 'Pesanan sudah siap?' });
await held('eko', 'ASSIGNED', 'Pak Yanto', [[1, 3]], 'Sukomulyo');
await held('andi', 'ASSIGNED', 'Rina Amelia', [[0, 2], [2, 1]], 'Tumenggungan', 'Tanpa bawang goreng');

// Dua minggu terakhir direkap sesuai order selesai di atas (biaya admin Rp500 per order).
let balance = 0;
for (const [days, orderCount, grossSales] of [[14, 1, 54_000], [7, 3, 128_000]]) {
  const netAmount = grossSales - orderCount * 500;
  await db.insert(t.merchantSettlements).values({ merchantId: merchant.id, kind: 'AUTO', periodStart: ago(days + 7), periodEnd: ago(days), orderCount, grossSales, adminFeeTotal: orderCount * 500, netAmount, balanceBefore: balance, balanceAfter: balance += netAmount, createdAt: ago(days) });
}
await db.update(t.merchants).set({ balanceAmount: balance }).where(eq(t.merchants.id, merchant.id));
const placementToken = await issueSession(db, (await db.select().from(t.users).where(eq(t.users.email, 'owner@contoh.id')))[0].id, { elevated: true });
for (const [name, price, duration_days] of [['Banner Beranda Atas', 100_000, 7], ['Banner Kategori Makanan', 50_000, 7]]) await call('POST', '/admin/banner-placements', placementToken, { name, price, duration_days });
await db.insert(t.userPasswords).values({ userId: owner.userId, passwordHash: await hashSecret('Contoh12345') }).catch(() => undefined);
await app.close(); await client.end();
console.info('Toko contoh siap.');
process.exit(0);
