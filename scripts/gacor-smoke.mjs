/**
 * Browser check of Driver Gacor: the Admin menu Driver > Gacor (Daftar, Rekomendasi, Performa, Tambah), the badge and the
 * gold name on the driver's Beranda, and the photo badge with the (i) explanation on the customer's invoice.
 *
 *   npm run build
 *   TEST_DATABASE_URL=postgres://.../xxx_auth_test node --import tsx scripts/gacor-smoke.mjs
 */
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { drivers, setupCharges } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import { authHeader, createActor, createArea, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, uniquePhone, withDriverParties } from '../tests/helpers.js';

const databaseUrl = requireTestDatabase();
if (!databaseUrl) throw new Error('TEST_DATABASE_URL (a database whose name ends in _auth_test) is required.');
const port = Number(process.env.SMOKE_PORT ?? 3083);
const base = 'http://127.0.0.1:' + port;
const shots = process.env.SMOKE_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE ?? 'playwright');

const resources = createDatabase(databaseUrl);
const db = resources.db;
await prepareDatabase(db);
const areaId = await createArea(db, 'GSM');
await db.insert(setupCharges).values({ areaId, regionName: 'Lamongan Kota', regionKey: regionKey('Lamongan Kota'), tariffType: 'LAMKOT', amount: 10000 });
const app = await buildApp(testConfig(databaseUrl, mkdtempSync(join(tmpdir(), 'cak-ed-gcr-')), port));
await app.listen({ host: '127.0.0.1', port });
const admin = await createActor(db, 'OPS_ADMIN', 'Ops Gacor Browser');
const star = await createDriver(db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY', gacorSince: new Date() });
const plain = await createDriver(db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
await db.update(drivers).set({ currentOperationalState: 'STAY' }).where(eq(drivers.id, plain.driverId));

const failures = [];
let where = 'awal';
const fail = (what) => { failures.push(where + ': ' + what); console.error('GAGAL ' + where + ' -> ' + what); };
const browser = await chromium.launch();
const open = async (viewport, token) => {
  // ON BID drivers need a phone with its GPS on (22 Des 2026).
  const context = await browser.newContext({ viewport, geolocation: { latitude: -7.119, longitude: 112.415 }, permissions: ['geolocation'] });
  if (token) {
    await context.addCookies([{ name: 'ce_s', value: '1', url: base }]);
    await context.route('**/api/v1/auth/refresh', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: { session: { access_token: token, expires_at: new Date(Date.now() + 3_600_000).toISOString() } } }) }));
  }
  const page = await context.newPage();
  page.on('pageerror', (error) => fail('error script: ' + error.message));
  page.on('console', (message) => { if (message.type() === 'error' && /Content Security Policy/i.test(message.text())) fail('CSP: ' + message.text().slice(0, 160)); });
  page.on('response', (response) => { if (response.url().includes('/api/') && response.status() >= 500) fail(response.status() + ' ' + response.url().replace(base, '')); });
  return page;
};
const shot = async (page, name) => { if (shots) { await page.waitForTimeout(350); await page.screenshot({ path: join(shots, name + '.png') }); } };

try {
  where = 'pelanggan';
  const created = await app.inject({ method: 'POST', url: '/api/v1/driver/orders', headers: { ...authHeader(star.token), 'content-type': 'application/json', ...idem() }, payload: JSON.stringify(withDriverParties({
    service_code: 'ED_SEND', customer_name: 'Bu Sari', customer_whatsapp: uniquePhone(), pickup: { address: 'Toko Berkah, Jl. Lamongrejo 12' },
    destination: { address: 'Perumahan Deltasari Blok C7', region_name: 'Lamongan Kota' }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 1, payment_method: 'CASH_COD',
  })) });
  const order = created.json().data;
  const customer = await open({ width: 390, height: 844 });
  await customer.goto(base + order.portal_url);
  await customer.waitForSelector('.ce-driver-card .ce-gacor-badge svg', { timeout: 15_000 }).catch(() => fail('badge foto Gacor tidak muncul di kartu driver'));
  const card = await customer.evaluate(() => {
    const svg = document.querySelector('.ce-driver-card .ce-gacor-badge svg');
    const name = document.querySelector('.ce-driver-card .ce-gold-name');
    const rect = svg?.getBoundingClientRect();
    return { w: rect?.width ?? 0, clip: name ? getComputedStyle(name).backgroundClip || getComputedStyle(name).webkitBackgroundClip : '', animation: name ? getComputedStyle(name).animationName : '', overflow: document.documentElement.scrollWidth > window.innerWidth, text: document.querySelector('.ce-driver-card')?.textContent ?? '' };
  });
  if (card.w < 90) fail('badge pelanggan terlalu kecil: ' + card.w);
  if (card.clip !== 'text' || card.animation !== 'ce-gold-shine') fail('nama driver Gacor tidak emas berkilau: ' + JSON.stringify(card));
  if (card.overflow) fail('halaman pelanggan melebar ke samping');
  if (card.text.includes('Driver Gacor')) fail('teks "Driver Gacor" seharusnya tidak ada di bawah nama');
  await shot(customer, '1-pelanggan-kartu-driver');
  await customer.locator('.ce-gacor-i').click();
  await customer.waitForSelector('dialog[open]', { timeout: 5_000 }).catch(() => fail('penjelasan Gacor tidak muncul'));
  if (!(await customer.locator('dialog[open]').textContent())?.includes('Apa Itu Driver Gacor?')) fail('penjelasan Gacor salah');
  await shot(customer, '2-pelanggan-penjelasan');

  where = 'driver';
  const phone = await open({ width: 390, height: 844 }, star.token);
  await phone.goto(base + '/');
  await phone.waitForSelector('.ce-dh-header h1.has-badge .ce-gacor-badge svg', { timeout: 15_000 }).catch(() => fail('badge Gacor tidak muncul di Beranda driver'));
  const header = await phone.evaluate(() => {
    const svg = document.querySelector('.ce-dh-header h1.has-badge svg');
    const h1 = document.querySelector('.ce-dh-header h1.has-badge');
    return { badge: svg?.getBoundingClientRect().height ?? 0, line: h1 ? parseFloat(getComputedStyle(h1).fontSize) : 0, overflow: document.documentElement.scrollWidth > window.innerWidth };
  });
  if (!(header.badge > header.line && header.badge < header.line * 2)) fail('ukuran badge tidak pas dengan nama: ' + JSON.stringify(header));
  if (header.overflow) fail('Beranda driver melebar ke samping');
  await shot(phone, '3-driver-beranda');

  where = 'admin';
  const desk = await open({ width: 1366, height: 800 }, admin.token);
  await desk.goto(base + '/#/driver/gacor');
  await desk.waitForSelector('.ce-data', { timeout: 15_000 }).catch(() => fail('daftar Gacor tidak tampil'));
  if (!(await desk.locator('main, body').first().textContent())?.includes(star.driverId ? 'Driver Uji' : '')) fail('driver Gacor tidak ada di daftar');
  await shot(desk, '4-admin-daftar');
  await desk.getByRole('button', { name: /^Rekomendasi/ }).click();
  await shot(desk, '5-admin-rekomendasi');
  await desk.getByRole('button', { name: /^Performa/ }).click();
  await desk.waitForSelector('.ce-data', { timeout: 5_000 }).catch(() => fail('tab Performa kosong'));
  if (!(await desk.locator('.ce-data').textContent())?.includes('Perlu Evaluasi')) fail('Performa tidak menandai Perlu Evaluasi untuk driver tanpa order');
  await shot(desk, '6-admin-performa');
  await desk.getByRole('button', { name: 'Tambah Driver' }).click();
  await desk.waitForSelector('dialog[open]', { timeout: 5_000 }).catch(() => fail('dialog Tambah Driver tidak muncul'));
  const [target] = await db.select().from(drivers).where(eq(drivers.id, plain.driverId));
  await desk.locator('dialog[open] input[type=search]').fill(target.driverCode);
  const row = desk.locator('dialog[open] .ce-row-between').filter({ hasText: target.driverCode });
  await row.getByRole('button', { name: 'Jadikan Gacor' }).click({ timeout: 10_000 }).catch(() => fail('driver uji tidak ada di daftar Tambah Driver'));
  await desk.waitForSelector('dialog[open]', { state: 'detached', timeout: 10_000 }).catch(() => fail('dialog tidak tertutup setelah menambah'));
  const [added] = await db.select().from(drivers).where(eq(drivers.id, plain.driverId));
  if (!added.gacorSince) fail('driver yang dipilih tidak menjadi Gacor');
} finally {
  await browser.close();
  await app.close();
  await resources.client.end();
}
if (failures.length) { console.error('\n' + failures.length + ' masalah.'); process.exit(1); }
console.log('Gacor smoke: lulus.');
