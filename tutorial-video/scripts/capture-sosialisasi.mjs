/**
 * Mengambil layar asli app.caked.id untuk video sosialisasi dan info invoice, di atas hasil seed-admin.mjs lalu seed-merchant.mjs.
 * ONLY=pesan hanya mengambil layar cara pesan per layanan; layar lain dan kotaknya dibiarkan.
 *   OPEN_ALL_DAY=1 TEST_DATABASE_URL=postgres://.../sos_auth_test STORAGE_DIR=/folder/berkas node --import tsx tutorial-video/scripts/capture-sosialisasi.mjs
 * Hasil: public/shots/sosialisasi/*.png dan src/videos/sosialisasi.targets.json. Nama, nomor, dan foto semuanya contoh.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { asc, eq } from 'drizzle-orm';
import { buildApp } from '../../src/app.js';
import { createDatabase } from '../../src/db/client.js';
import * as t from '../../src/db/schema.js';
import { authHeader, createActor, createDriver, customerTokenForOrder, idem, requireTestDatabase, testConfig, uniquePhone, withDriverParties } from '../../tests/helpers.js';

const { chromium } = createRequire(import.meta.url)('playwright');
const url = requireTestDatabase();
if (!url || !process.env.STORAGE_DIR) throw new Error('TEST_DATABASE_URL dan STORAGE_DIR wajib diisi.');
const port = 3097;
const base = 'http://127.0.0.1:' + port;
const out = new URL('../public/shots/sosialisasi/', import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const { db, client } = createDatabase(url);
const app = await buildApp(testConfig(url, process.env.STORAGE_DIR, port));
await app.listen({ host: '127.0.0.1', port });
const call = async (method, path, token, payload) => {
  const response = await app.inject({ method, url: '/api/v1' + path, headers: { ...(token ? authHeader(token) : {}), ...idem(), ...(payload ? { 'content-type': 'application/json' } : {}) }, ...(payload ? { payload: JSON.stringify(payload) } : {}) });
  if (response.statusCode >= 400) throw new Error(method + ' ' + path + ' ' + response.statusCode + ' ' + response.body.slice(0, 400));
  return response.json().data;
};

const [charge] = await db.select().from(t.setupCharges).limit(1);
const regions = (await db.select().from(t.setupCharges).where(eq(t.setupCharges.areaId, charge.areaId)).orderBy(asc(t.setupCharges.regionName))).filter((row) => row.tariffType === 'LAMKOT').map((row) => row.regionName);
await db.update(t.areas).set({ name: 'Lamongan Kota' }).where(eq(t.areas.id, charge.areaId));
// Contoh diambil siang hari: tanpa biaya luar jam operasional, dan toko contoh buka.
await db.insert(t.operatingHours).values({ areaId: charge.areaId, opensAt: '00:00', closesAt: '23:59' }).onConflictDoUpdate({ target: t.operatingHours.areaId, set: { opensAt: '00:00', closesAt: '23:59' } });
// Setelan Gratis Ongkir di produksi (Owner, 28 Des 2026): 10 pesanan dalam 45 hari.
await db.update(t.rewardRules).set({ windowDays: 45 });
const photo = (name) => 'data:image/jpeg;base64,' + readFileSync(new URL('../../public/brand/generik/' + name + '.jpg', import.meta.url)).toString('base64');
const shop = async (name, merchant_type, cover, products) => {
  const owner = await createActor(db, 'MERCHANT', 'Pemilik ' + name);
  await call('POST', '/merchant/profile', owner.token, { name, merchant_type, area_id: charge.areaId, address: 'Jl. Basuki Rahmat, Lamongan', contact_reference: uniquePhone() });
  await call('PATCH', '/merchant/profile/photos', owner.token, { logo: photo(cover), front_photo: photo(cover) });
  const [branch] = await call('GET', '/merchant/branches', owner.token);
  await db.update(t.merchantBranches).set({ regionName: regions[0], tariffType: 'LAMKOT' }).where(eq(t.merchantBranches.id, branch.id));
  await db.update(t.merchants).set({ verificationStatus: 'VERIFIED' }).where(eq(t.merchants.ownerId, owner.userId));
  for (const [item, price, file] of products) {
    const product = await call('POST', '/merchant/products', owner.token, { branch_id: branch.id, name: item, price, category: 'Pilihan' });
    await call('POST', '/merchant/products/' + product.id + '/photos', owner.token, { photo: photo(file) });
  }
};
await Promise.all([
  shop('Kopi Pojok Kota', 'FOOD', 'kopi', [['Es Kopi Susu', 14_000, 'kopi']]), shop('Pizza Tepi Jalan', 'FOOD', 'pizza', [['Pizza Mini', 25_000, 'pizza']]), shop('Kue Mbak Yun', 'FOOD', 'kue', [['Kue Tart Mini', 22_000, 'kue']]),
  shop('Toko Sumber Rejeki', 'SHOP', 'sembako', [['Beras 5 Kg', 72_000, 'sembako']]), shop('Butik Melati', 'SHOP', 'fashion', [['Kemeja', 95_000, 'fashion']]), shop('Rumah Asri', 'SHOP', 'rumah', [['Hiasan Meja', 45_000, 'rumah']]),
]);
const driver = await createDriver(db, charge.areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY', balanceAmount: 900_000 });
await db.update(t.users).set({ displayName: 'Andi Wijaya' }).where(eq(t.users.id, driver.userId));
await db.insert(t.driverVehicles).values({ driverId: driver.driverId, brandModel: 'Honda Beat', plateNumber: 'S 1234 XX', manufactureYear: 2022 }).onConflictDoNothing();
const CHAIN = ['GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'PICKED_UP', 'GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER', 'COMPLETED'];
const kinds = [
  ['ED_FOOD', 'Warung Bu Ani', 'Jl. Lamongrejo 12', '2 Nasi Ayam Sayur, 1 Es Kopi Susu'],
  ['ED_SHOP', 'Toko Sumber Rejeki', 'Jl. Basuki Rahmat 40', '1 Beras 5 Kg, 2 Minyak Goreng'],
  ['ED_SEND', undefined, 'Jl. Sunan Drajat 8', 'Paket Baju'],
];
const make = async (name, phone, index, steps = CHAIN) => {
  const [service_code, outlet_name, address, item_description] = kinds[index % kinds.length];
  const made = await call('POST', '/driver/orders', driver.token, withDriverParties({
    service_code, customer_name: name, customer_whatsapp: phone, pickup: { address, ...(outlet_name ? { outlet_name } : {}), region_name: regions[0] },
    destination: { address: 'Jl. Kusuma Bangsa 12', region_name: regions[(index + 1) % regions.length] }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 1, item_description, payment_method: 'CASH_COD' }));
  for (const step of steps) await call('POST', '/driver/orders/' + made.id + '/progress', driver.token, { progress_type: step });
  return made;
};
/** Tanggal contoh sebelum 1 Januari, supaya riwayat terlihat seperti catatan lama. */
const DAYS = [43, 38, 34, 29, 24, 19, 15, 10, 5, 0];
const customer = async (name, phone, count, seed) => {
  let last;
  for (let i = 0; i < count; i++) {
    last = await make(name, phone, i);
    const at = new Date(Date.now() - DAYS[i] * 86_400_000 - (i < count - 1 ? 9 + (i * 5) % 7 : 0.7) * 3_600_000);
    const stamp = at.toISOString();
    if (i < count - 1) await db.update(t.orders).set({ createdAt: at, completedAt: new Date(at.getTime() + 35 * 60_000), orderCode: 'CED-' + stamp.slice(2, 10).replaceAll('-', '') + '-' + String(seed + i * 17).padStart(4, '0') }).where(eq(t.orders.id, last.id));
  }
  return last;
};
const partial = await customer('Bu Sari', '+6281230000071', 7, 41);
const ready = await customer('Rina Amelia', '+6281230000010', 10, 48);
const running = await make('Mas Doni', '+6281230000033', 0, CHAIN.slice(0, 4));
const claimToken = await customerTokenForOrder(db, ready.id);
const rated = await customer('Bu Wati', '+6281230000052', 1, 60);
const helped = await customer('Pak Hadi', '+6281230000064', 1, 61);
const staff = await createActor(db, 'OWNER', 'Admin Cak Ed', { type: 'GLOBAL' }, { elevated: true });

const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', env: { ...process.env, LANGUAGE: 'id', LANG: 'id_ID.UTF-8' }, args: ['--lang=id-ID'] });
const targets = {};
const phone = async (path, token = claimToken) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 720 }, deviceScaleFactor: 2.5, locale: 'id-ID', timezoneId: 'Asia/Jakarta', hasTouch: true, reducedMotion: 'reduce' });
  const session = { access_token: token, expires_at: new Date(Date.now() + 3_000_000).toISOString() };
  const ok = (data) => ({ status: 200, contentType: 'application/json', body: JSON.stringify({ data, meta: {} }) });
  // Kode WhatsApp tidak bisa dikirim dari komputer uji: hanya dua jawaban server ini yang diganti, tampilannya tetap asli.
  await context.route('**/api/v1/auth/customer/otp/request', (route) => route.fulfill(ok({ registered: true, challenge_id: 'contoh' })));
  await context.route('**/api/v1/auth/otp/verify', (route) => route.fulfill(ok({ session })));
  const page = await context.newPage();
  page.on('response', async (response) => { if (response.status() >= 400 && response.request().method() === 'POST') console.error('API', response.status(), response.url().slice(base.length), (await response.text().catch(() => '')).slice(0, 240)); });
  page.on('pageerror', (error) => console.error('PAGE', path, error.message));
  page.setDefaultTimeout(8000);
  await page.goto(base + path);
  await page.waitForLoadState('networkidle').catch(() => undefined);
  await page.waitForTimeout(500);
  const later = page.getByRole('button', { name: 'Nanti Saja' });
  if (await later.count()) { await later.first().click(); await page.waitForTimeout(400); }
  // Komputer uji tidak punya kunci peta; kalimat penggantinya tidak muncul di website asli.
  const tidy = () => page.evaluate(() => { for (const node of document.querySelectorAll('p, small')) if (/^Peta Belum Tersedia/.test(node.textContent ?? '')) node.style.display = 'none'; for (const node of document.querySelectorAll('.ce-trip-stop-text span')) node.textContent = (node.textContent ?? '').replace(' · Titik Di Peta Belum Ada', ''); });
  // Gambar panjang: bilah yang menempel di bawah disembunyikan, videonya menempelkan lagi gambar bilah itu (nav-*.png) di tepi layar.
  const fixed = (hide) => page.evaluate((hidden) => { for (const node of document.querySelectorAll('.ce-bottom-nav, .sticky, .g-sticky, [class*=sticky]')) node.style.visibility = hidden ? 'hidden' : ''; }, hide);
  const shot = async (name, { full = false, look = {} } = {}) => {
    await page.evaluate(() => { document.activeElement?.blur?.(); });
    await page.waitForTimeout(350);
    await tidy(); if (full) await fixed(true);
    const scroll = await page.evaluate(() => window.scrollY);
    const boxes = {};
    for (const [key, target] of Object.entries(look)) {
      const box = await (typeof target === 'string' ? page.locator(target) : target).first().boundingBox().catch(() => null);
      if (box) boxes[key] = { x: Math.round(box.x), y: Math.round(box.y + (full ? scroll : 0)), w: Math.round(box.width), h: Math.round(box.height) };
      else console.error('TARGET HILANG', name, key);
    }
    // Kotak tiap kartu di layar, supaya videonya bisa mengangkat kartu asli keluar dari HP.
    for (const [key, selector] of Object.entries({ cards: '.ce-card, .ce-reward-promo', tiles: '.ce-service-tile, .ce-mp-pcard, .ce-mp-join-card', parts: 'main article, main li, main table, section .card, .benefit, .step' })) {
      const list = await page.evaluate(([query, tall]) => [...document.querySelectorAll(query)].map((node) => node.getBoundingClientRect()).filter((r) => r.width > 40 && r.height > 24).map((r) => [Math.round(r.x), Math.round(r.y + (tall ? window.scrollY : 0)), Math.round(r.width), Math.round(r.height)]), [selector, full]);
      if (list.length) boxes[key] = list;
    }
    await page.screenshot({ path: out + name + '.png', fullPage: full });
    if (full) await fixed(false);
    targets[name] = { h: full ? await page.evaluate(() => document.documentElement.scrollHeight) : 720, ...boxes };
  };
  const text = (value) => page.getByText(value, { exact: false });
  const btn = (value) => page.getByRole('button', { name: value });
  return { page, shot, text, btn, close: () => context.close() };
};
const step = async (name, run) => { try { await run(); console.info('ok', name); } catch (error) { console.error('GAGAL', name, error.message.split('\n').slice(0, 4).join(' | ')); } };

const invoice = async () => {
  await step('invoice sebagian', async () => { const p = await phone(partial.portal_url); await p.shot('inv-sebagian', { full: true, look: { reward: '.ce-reward-promo' } }); await p.close(); });
  await step('klaim', async () => {
    const p = await phone(ready.portal_url);
    await p.shot('inv-siap', { full: true, look: { reward: '.ce-reward-promo', klaim: p.btn(/KLAIM GRATIS ONGKIR/i) } });
    await p.btn(/KLAIM GRATIS ONGKIR/i).first().scrollIntoViewIfNeeded();
    await p.shot('klaim-1', { look: { tombol: p.btn(/KLAIM GRATIS ONGKIR/i) } });
    await p.btn(/KLAIM GRATIS ONGKIR/i).first().click();
    await p.shot('klaim-2', { look: { tombol: p.btn('Ya, Klaim') } });
    await p.btn('Ya, Klaim').click();
    await p.page.waitForTimeout(600);
    await p.shot('klaim-3', { look: { tombol: p.btn('Kirim Kode Ke WhatsApp') } });
    const input = p.page.locator('dialog input, [role=dialog] input').first();
    await input.fill('081230000010');
    await p.shot('klaim-4', { look: { tombol: p.btn('Kirim Kode Ke WhatsApp'), nomor: input } });
    await p.btn('Kirim Kode Ke WhatsApp').click();
    await p.page.waitForTimeout(500);
    const code = p.page.getByLabel('Kode Dari WhatsApp').first();
    await code.fill('482915');
    await p.shot('klaim-5', { look: { tombol: p.page.getByRole('button', { name: 'Masuk', exact: true }), kode: code } });
    await p.page.getByRole('button', { name: 'Masuk', exact: true }).last().click();
    await p.page.waitForTimeout(1200);
    await p.shot('klaim-6', {});
    await p.close();
  });
  await step('riwayat', async () => {
    const p = await phone(ready.portal_url);
    const open = p.btn(/Riwayat Pesanan Saya/).first();
    await open.scrollIntoViewIfNeeded();
    await p.shot('riwayat-tombol', { look: { tombol: open } });
    await open.click(); await p.page.waitForTimeout(900);
    await p.page.evaluate(() => window.scrollTo(0, 0));
    await p.shot('riwayat', { full: true });
    await p.close();
  });
  await step('invoice berjalan', async () => { const p = await phone(running.portal_url); await p.shot('inv-jalan', { full: true, look: { chat: p.page.getByText('Chat Dengan Driver'), wa: p.page.getByText('WhatsApp Driver') } }); await p.close(); });
};
/** Masuk dengan kode WhatsApp di popup yang sedang terbuka; `shots` memotret kedua langkahnya. */
const signIn = async (p, number, shots) => {
  const input = p.page.locator('dialog input, [role=dialog] input').first();
  await input.fill(number);
  if (shots) await p.shot(shots + '-nomor', { look: { tombol: p.btn('Kirim Kode Ke WhatsApp'), nomor: input } });
  await p.btn('Kirim Kode Ke WhatsApp').click(); await p.page.waitForTimeout(500);
  const code = p.page.getByLabel('Kode Dari WhatsApp').first();
  await code.fill('482915');
  const enter = p.page.getByRole('button', { name: 'Masuk', exact: true });
  if (shots) await p.shot(shots + '-kode', { look: { tombol: enter.last(), kode: code } });
  await enter.last().click(); await p.page.waitForTimeout(1300);
};
const place = (p, target, top = 120) => target.first().evaluate((node, offset) => window.scrollTo(0, window.scrollY + node.getBoundingClientRect().top - offset), top);
const rating = () => step('penilaian', async () => {
  const p = await phone(rated.portal_url, await customerTokenForOrder(db, rated.id));
  const stars = p.page.locator('.ce-star'), send = p.btn('Kirim Penilaian'), card = p.page.locator('.ce-rated-driver');
  const box = { bintang: p.page.locator('.ce-stars'), kirim: send, s1: stars.nth(0), s2: stars.nth(1), s3: stars.nth(2), s4: stars.nth(3), s5: stars.nth(4) };
  await place(p, card);
  await p.shot('nilai-1', { look: box });
  await stars.nth(4).click(); await p.shot('nilai-5', { look: box });
  await stars.nth(1).click(); await p.shot('nilai-2', { look: { ...box, alasan: '.ce-rating-reasons', lama: p.page.getByRole('radio', { name: 'Merchant Lama Menyiapkan' }) } });
  await p.page.getByRole('radio', { name: 'Merchant Lama Menyiapkan' }).click(); await p.shot('nilai-alasan', { look: { alasan: '.ce-rating-reasons', lama: p.page.getByRole('radio', { name: 'Merchant Lama Menyiapkan' }), cuaca: p.page.getByRole('radio', { name: 'Cuaca Atau Jalan' }), ongkir: p.page.getByRole('radio', { name: 'Ongkir Terasa Mahal' }) } });
  await stars.nth(4).click(); await p.page.getByLabel('Ulasan').first().fill('Driver Ramah Dan Cepat');
  await p.shot('nilai-ulasan', { look: { ...box, ulasan: p.page.getByLabel('Ulasan') } });
  await send.click(); await p.page.waitForTimeout(500);
  await signIn(p, '081230000052', 'nilai');
  await place(p, p.page.getByText('Penilaian Anda'), 200);
  await p.shot('nilai-selesai', { look: { ubah: p.btn(/^Ubah Penilaian/) } });
  await p.btn(/^Ubah Penilaian/).click(); await p.shot('nilai-ubah', {});
  await p.close();
});
const support = () => step('bantuan', async () => {
  const token = await customerTokenForOrder(db, helped.id);
  const p = await phone(helped.portal_url, token);
  const open = p.btn(/^Butuh Bantuan/), kind = p.page.getByLabel('Jenis Masalah'), who = p.page.getByLabel('Komplain Ditujukan Kepada'), text = p.page.getByLabel('Isi Keluhan'), send = p.btn('Kirim Ke Cak Ed');
  await place(p, open, 420);
  await p.shot('bantuan-1', { look: { tombol: open } });
  await open.click(); await p.page.waitForTimeout(700); await place(p, open);
  const box = { jenis: kind, siapa: who, isi: text, kirim: send };
  await p.shot('bantuan-2', { look: box });
  await kind.selectOption('BARANG'); await p.shot('bantuan-3', { look: box });
  await who.selectOption('COMPANY'); await p.shot('bantuan-4', { look: box });
  await text.fill('Minyak goreng yang datang kurang 1 botol.'); await p.shot('bantuan-5', { look: box });
  await send.click(); await p.page.waitForTimeout(500);
  await signIn(p, '081230000064');
  await p.shot('bantuan-6', {});
  await p.close();
  const [row] = await call('GET', '/admin/support-requests', staff.token);
  const view = async (name) => {
    const q = await phone(helped.portal_url, token);
    await q.btn(/^Butuh Bantuan/).click(); await q.page.waitForTimeout(700);
    await q.page.getByRole('button', { name: 'Masuk', exact: true }).first().click(); await q.page.waitForTimeout(400);
    await signIn(q, '081230000064');
    await place(q, q.page.getByText(/^CS-/), 90);
    await q.shot(name, { look: { status: q.page.locator('.ce-badge', { hasText: /Ditangani|Selesai/ }).last() } }); await q.close();
  };
  await call('POST', '/admin/support-requests/' + row.id + '/messages', staff.token, { body: 'Halo Pak Hadi, mohon maaf. Kekurangannya kami antar hari ini, ya.' });
  await call('POST', '/admin/support-requests/' + row.id + '/status', staff.token, { status: 'IN_PROGRESS' }).catch(() => undefined);
  await view('bantuan-7');
  await call('POST', '/admin/support-requests/' + row.id + '/status', staff.token, { status: 'RESOLVED', note: 'Minyak goreng sudah diantar.' });
  await view('bantuan-8');
});
const market = async () => {
  await step('beranda', async () => { const p = await phone('/marketplace'); await p.shot('beranda', { look: { food: p.btn('Food'), shop: p.btn('Shop'), layanan: '.ce-mp-services', cari: '.ce-mp-search', banner: '.ce-promo' } }); await p.page.locator('.ce-bottom-nav').screenshot({ path: out + 'nav.png' }); await p.shot('beranda-panjang', { full: true, look: { gabung: '.ce-mp-join' } }); await p.close(); });
  await step('toko', async () => {
    const p = await phone('/marketplace');
    await p.btn('Food').first().click(); await p.page.waitForTimeout(900);
    await p.shot('jelajah', { look: { toko: p.page.getByText('Warung Bu Ani') } });
    await p.page.getByText('Warung Bu Ani').first().click(); await p.page.waitForTimeout(900);
    const add = p.page.getByRole('button', { name: /tambah/i });
    await p.shot('toko', { look: { tambah: add } });
    await add.first().click(); await p.page.waitForTimeout(2700);
    await p.shot('toko-isi', { look: { tambah: p.btn(/^Keranjang ·/) } });
    await p.btn(/^Keranjang ·/).click(); await p.page.waitForTimeout(3000);
    await p.shot('toko-keranjang', { look: { checkout: '.ce-mp-dock-checkout' } });
    await p.page.locator('.ce-mp-dock-checkout').click(); await p.page.waitForTimeout(1200);
    await p.page.getByLabel('Nama Anda').first().fill('Rina Amelia');
    await p.page.getByLabel('Nomor WhatsApp').first().fill('081230000010');
    await p.page.getByLabel('Alamat Lengkap').first().fill('Jl. Kusuma Bangsa 12, Jetis');
    await p.page.evaluate(() => window.scrollTo(0, 0));
    await p.shot('checkout', { look: { pesan: p.btn('Buat Pesanan') } });
    await p.page.getByRole('button', { name: 'Jetis' }).first().click(); await p.page.waitForTimeout(1500);
    await p.page.evaluate(() => window.scrollTo(0, 99999));
    await p.shot('checkout-2', { look: { pesan: p.btn('Buat Pesanan') } });
    await p.close();
  });
  for (const [label, id] of [['Shop', 'shop'], ['Bike', 'bike'], ['Send', 'send'], ['Car', 'car'], ['Random', 'random'], ['Tarik/Setor', 'tunai']]) await step(id, async () => { const p = await phone('/marketplace'); await p.btn(label).first().click(); await p.page.waitForTimeout(900); await p.page.evaluate(() => window.scrollTo(0, 0)); await p.shot('layanan-' + id); await p.close(); });
};
/** Ikon layanan asli, diambil sangat tajam karena tampil besar. */
const icons = async () => {
  await step('ikon', async () => {
    const context = await browser.newContext({ viewport: { width: 390, height: 720 }, deviceScaleFactor: 9, locale: 'id-ID', bypassCSP: true });
    const page = await context.newPage();
    await page.goto(base + '/marketplace'); await page.waitForTimeout(1200);
    await page.addStyleTag({ content: 'body, .ce-mp-services, .ce-service-row, .ce-service-tile, .ce-marketplace { background: transparent !important; box-shadow: none !important; }' });
    for (const [index, id] of ['food', 'shop', 'bike', 'send', 'car', 'random', 'tunai'].entries()) await page.locator('.ce-service-icon').nth(index).screenshot({ path: out + 'ikon-' + id + '.png', omitBackground: true });
    await context.close();
  });
};
const join = async () => {
  for (const kind of ['driver', 'merchant']) {
    await step('gabung ' + kind, async () => { const p = await phone('/gabung/' + kind); await p.shot('gabung-' + kind + '-atas', { look: { tombol: p.page.getByRole('link', { name: 'Gabung Sekarang' }) } }); await p.shot('gabung-' + kind, { full: true }); await p.close(); });
    await step('daftar ' + kind, async () => { const p = await phone('/daftar/' + kind); await p.shot('daftar-' + kind, { full: true }); await p.close(); });
  }
};
/** Cara pesan tiap layanan dari sisi pelanggan: setiap langkah formulir sampai layar "Pesanan Diterima". */
const orders = async () => {
  const start = async (tile) => { const p = await phone('/marketplace'); await p.btn(tile).first().click(); await p.page.waitForTimeout(1000); return p; };
  let guest = 80; // nomor contoh yang belum pernah order, jadi langsung bisa pesan sebagai tamu
  const identity = async (p) => { await p.page.getByLabel('Nama Anda').first().fill('Rina Amelia'); await p.page.getByLabel('Nomor WhatsApp').first().fill('0812300000' + guest++); };
  const region = async (p, name, value) => { const input = p.page.locator(`[name=${name}]`).last(); const own = p.btn('Pilih Wilayah Sendiri').last(); if (await own.isVisible().catch(() => false)) { await own.click(); await p.page.waitForTimeout(300); } await input.fill(value); await p.page.waitForTimeout(400); await p.page.getByRole('option', { name: new RegExp('^' + value) }).first().click(); await p.page.waitForTimeout(500); };
  /** Isi satu titik lewat lembar "Pakai Titik Ini"; `name` memotret lembarnya. */
  const stop = async (p, key, address, place_, name) => {
    await p.page.locator(`[data-stop=${key}]`).click(); await p.page.waitForTimeout(500);
    await p.page.locator(`[name=${key}_address]`).fill(address);
    await region(p, key + '_region', place_);
    const done = p.btn('Pakai Titik Ini');
    if (name) await p.shot(name, { look: { pakai: done, alamat: p.page.locator(`[name=${key}_address]`), wilayah: p.page.locator(`[name=${key}_region]`) } });
    await done.click(); await p.page.waitForTimeout(900);
  };
  const finish = async (p, id) => {
    const send = p.page.getByRole('button', { name: /^Buat Pesanan/ }).last();
    const driverCard = p.page.getByText(/^Pilih Driver/).first();
    if (await driverCard.isVisible().catch(() => false)) { await place(p, driverCard, 90); await p.shot(id + '-driver', {}); }
    await p.page.evaluate(() => window.scrollTo(0, 99999)); await p.page.waitForTimeout(300);
    await p.shot(id + '-ongkir', { look: { pesan: send, biaya: p.page.locator('.ce-mp-quote, .ce-mp-summary').last() } });
    await send.click(); await p.page.waitForTimeout(900);
    const code = p.page.getByLabel('Kode Dari WhatsApp').first();
    if (await code.isVisible().catch(() => false)) { await code.fill('482915'); await p.page.getByRole('button', { name: 'Masuk', exact: true }).last().click(); }
    await p.page.getByText('Pesanan Diterima').waitFor().catch(async (error) => { await p.page.screenshot({ path: '/tmp/gagal-' + id + '.png' }); throw error; }); await p.page.waitForTimeout(3500); await p.page.evaluate(() => window.scrollTo(0, 0));
    await p.shot(id + '-sukses', {});
    await p.close();
  };
  const trip = (p) => p.page.locator('.ce-trip');
  const rows = (p) => ({ dari: '[data-stop=from]', ke: '[data-stop=to]' });
  await Promise.all([
    step('pesan bike', async () => {
      const p = await start('Bike'); await identity(p);
      await p.shot('bike-awal', { look: rows(p) });
      await stop(p, 'from', 'Jl. Kusuma Bangsa 12', 'Jetis', 'bike-jemput');
      await stop(p, 'to', 'Stasiun Lamongan', 'Sidokumpul', 'bike-tujuan');
      await place(p, trip(p), 90); await p.shot('bike-rute', { look: rows(p) });
      await finish(p, 'bike');
    }),
    step('pesan send', async () => {
      const p = await start('Send'); await identity(p);
      await p.shot('send-peran', { look: { pengirim: p.btn('Pengirim'), penerima: p.btn('Penerima') } });
      await stop(p, 'from', 'Jl. Kusuma Bangsa 12', 'Jetis', 'send-ambil');
      await stop(p, 'to', 'Jl. Sunan Drajat 8', 'Sidokumpul', 'send-tujuan');
      await place(p, trip(p), 90); await p.shot('send-rute', { look: rows(p) });
      await p.page.locator('[name=recipient_name]').fill('Bu Sari'); await p.page.locator('[name=recipient_whatsapp]').fill('081230000071');
      await place(p, p.page.locator('[name=recipient_name]'), 170);
      await p.shot('send-penerima', { look: { nama: '[name=recipient_name]', wa: '[name=recipient_whatsapp]' } });
      await p.page.locator('[name=item_description]').fill('Paket Baju, Ukuran Kardus Sepatu, Sekitar 1 Kg');
      await place(p, p.page.locator('[name=item_description]'), 260);
      await p.shot('send-barang', { look: { barang: '[name=item_description]' } });
      await finish(p, 'send');
    }),
    step('pesan car', async () => {
      const p = await start('Car'); await identity(p);
      await stop(p, 'from', 'Jl. Kusuma Bangsa 12', 'Jetis', 'car-jemput');
      await stop(p, 'to', 'Alun-Alun Lamongan', 'Tumenggungan');
      await place(p, trip(p), 90); await p.shot('car-rute', { look: rows(p) });
      await p.page.locator('[name=passenger_count]').selectOption('4');
      await place(p, p.page.locator('[name=passenger_count]'), 220);
      await p.shot('car-penumpang', { look: { jumlah: '[name=passenger_count]', jadwal: '[name=scheduled_pickup_at]' } });
      await p.page.locator('[name=scheduled_pickup_at]').fill('2027-01-02T09:00'); await p.page.waitForTimeout(300);
      await p.shot('car-jadwal', { look: { jumlah: '[name=passenger_count]', jadwal: '[name=scheduled_pickup_at]' } });
      await finish(p, 'car');
    }),
    step('pesan random', async () => {
      const p = await start('Random'); await identity(p);
      const pill = p.btn('Pasang Tabung LPG');
      await place(p, p.page.locator('[name=item_description]'), 170);
      await p.shot('random-saran', { look: { saran: pill } });
      await pill.click(); await p.shot('random-isi', { look: { isi: '[name=item_description]', saran: pill } });
      await stop(p, 'to', 'Jl. Kusuma Bangsa 12', 'Jetis', 'random-lokasi');
      await place(p, p.page.locator('[name=scheduled_pickup_at]'), 330);
      await p.shot('random-jadwal', { look: { jadwal: '[name=scheduled_pickup_at]' } });
      await p.page.locator('[name=scheduled_pickup_at]').fill('2027-01-02T09:00'); await p.page.waitForTimeout(300);
      await p.shot('random-jadwal-isi', { look: { jadwal: '[name=scheduled_pickup_at]' } });
      await p.page.locator('[name=scheduled_pickup_at]').fill(''); await p.page.waitForTimeout(300);
      await finish(p, 'random');
    }),
    step('pesan tunai', async () => {
      const p = await start('Tarik/Setor'); await identity(p);
      await stop(p, 'to', 'Jl. Kusuma Bangsa 12', 'Jetis', 'tunai-alamat');
      const kind = (value) => p.page.locator('[role=radio], button, label', { hasText: new RegExp('^' + value + '$') }).first();
      const look = { setor: kind('Setor Tunai'), tarik: kind('Tarik Tunai') };
      const money = p.page.getByText('Jenis Transaksi').first();
      await place(p, money, 90); await p.shot('tunai-jenis', { look });
      await look.setor.click(); await p.page.locator('[name=cash_amount]').fill('500000');
      await p.page.locator('[name=cash_bank]').fill('BRI'); await p.page.locator('[name=cash_account]').fill('000100029999'); await p.page.locator('[name=cash_holder]').fill('Rina Amelia');
      await place(p, money, 90); await p.shot('tunai-setor', { look: { ...look, bank: '[name=cash_bank]', nomor: '[name=cash_account]' } });
      await look.tarik.click(); await p.page.locator('[name=cash_pay_to]').selectOption({ index: 1 });
      await place(p, money, 90); await p.shot('tunai-tarik', { look: { ...look, rekening: '[name=cash_pay_to]' } });
      await finish(p, 'tunai');
    }),
    step('pesan food', async () => {
      const p = await start('Food');
      const add = async (store) => {
        await p.page.getByText(store).first().click(); await p.page.waitForTimeout(900);
        await p.page.getByRole('button', { name: /tambah/i }).first().click(); await p.page.waitForTimeout(700);
        await p.btn(/^Keranjang ·/).click(); await p.page.waitForTimeout(3000);
      };
      await add('Warung Bu Ani');
      await p.btn('Kembali').first().click(); await p.page.waitForTimeout(900);
      await p.page.getByText('Kopi Pojok Kota').first().click(); await p.page.waitForTimeout(900);
      await p.page.getByRole('button', { name: /tambah/i }).first().click(); await p.page.waitForTimeout(700);
      await p.shot('food-lain-isi', { look: { tambah: p.btn(/^Keranjang ·/) } });
      await p.btn(/^Keranjang ·/).click(); await p.page.waitForTimeout(3000);
      await p.shot('food-lain', { look: { checkout: '.ce-mp-dock-checkout' } });
      await p.page.locator('.ce-mp-dock-checkout').click(); await p.page.waitForTimeout(1200);
      await identity(p); await p.page.getByLabel('Alamat Lengkap').first().fill('Jl. Kusuma Bangsa 12, Jetis'); await p.page.waitForTimeout(600);
      await p.page.getByRole('button', { name: 'Jetis' }).first().click(); await p.page.waitForTimeout(1500);
      await place(p, p.page.getByText('Alamat Lengkap'), 120);
      await p.shot('food-alamat', { full: false });
      await p.page.evaluate(() => window.scrollTo(0, 0)); await p.shot('food-checkout', { full: true });
      await finish(p, 'food');
    }),
    step('pesan shop', async () => {
      const p = await start('Shop');
      await p.page.getByText('Toko Sumber Rejeki').first().click(); await p.page.waitForTimeout(900);
      await p.shot('shop-toko', { look: { tambah: p.page.getByRole('button', { name: /tambah/i }) } });
      await p.page.getByRole('button', { name: /tambah/i }).first().click(); await p.page.waitForTimeout(700);
      await p.shot('shop-isi', { look: { tambah: p.btn(/^Keranjang ·/) } });
      await p.close();
      const q = await start('Shop');
      await place(q, q.btn('Pesan Dari Toko Lain'), 380); await q.shot('shop-lain', { look: { tombol: q.btn('Pesan Dari Toko Lain') } });
      await q.btn('Pesan Dari Toko Lain').click(); await q.page.waitForTimeout(1000); await identity(q);
      await q.page.locator('[name=outlet_name]').fill('Toko Bangunan Jaya'); await q.page.locator('[name=outlet_address]').fill('Jl. Lamongrejo 40, Lamongan');
      await q.page.waitForTimeout(600); await place(q, q.page.locator('[name=outlet_name]'), 200);
      await q.shot('shop-nama', { look: { nama: '[name=outlet_name]', alamat: '[name=outlet_address]' } });
      const fill = async (index, name, count) => { await q.page.locator('[name=line_name]').nth(index).fill(name); await q.page.locator('[name=line_qty]').nth(index).fill(count); };
      await fill(0, 'Cat Tembok Putih 1 Kg', '2'); await q.btn('Tambah Baris').click(); await fill(1, 'Kuas 3 Inci', '1');
      await place(q, q.page.locator('[name=line_name]').first(), 200); await q.shot('shop-barang', { look: { satu: '[name=line_name]' } });
      await q.page.locator('[name=dest_address]').fill('Jl. Kusuma Bangsa 12'); await region(q, 'region', 'Jetis');
      await place(q, q.page.locator('[name=dest_address]'), 170); await q.shot('shop-antar', { look: { alamat: '[name=dest_address]', wilayah: '[name=region]' } });
      await finish(q, 'shop');
    }),
  ]);
};
const only = process.env.ONLY;
await Promise.all(only === 'pesan' ? [orders()] : [invoice(), market(), join(), icons(), rating(), support(), orders()]);
const saved = new URL('../src/videos/sosialisasi.targets.json', import.meta.url);
writeFileSync(saved, JSON.stringify({ ...(only ? JSON.parse(readFileSync(saved, 'utf8')) : {}), ...targets }, null, 1) + '\n');
await browser.close(); await app.close(); await client.end();
process.exit(0);
