/**
 * Browser check of the dispatch flow: the customer's "Mencari Driver" animation, the driver's full-screen offer with the
 * decline confirmation, and the Ops Admin popup with the STAY queue. Same setup as driver-smoke.mjs.
 *
 *   npm run build
 *   TEST_DATABASE_URL=postgres://.../xxx_auth_test node --import tsx scripts/dispatch-smoke.mjs
 */
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { appSettings, driverLocations, drivers, orderAssignments, orders, setupCharges } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import { DISPATCH_SETTINGS_KEY, startDispatch } from '../src/modules/orders/dispatch.js';
import { authHeader, createActor, createArea, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, uniquePhone, withDriverParties } from '../tests/helpers.js';

const databaseUrl = requireTestDatabase();
if (!databaseUrl) throw new Error('TEST_DATABASE_URL (a database whose name ends in _auth_test) is required.');
const port = Number(process.env.SMOKE_PORT ?? 3081);
const base = 'http://127.0.0.1:' + port;
const shots = process.env.SMOKE_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE ?? 'playwright');

const resources = createDatabase(databaseUrl);
const db = resources.db;
await prepareDatabase(db);
const areaId = await createArea(db, 'DSB');
await db.insert(setupCharges).values({ areaId, regionName: 'Lamongan Kota', regionKey: regionKey('Lamongan Kota'), tariffType: 'LAMKOT', amount: 10000 });
const app = await buildApp(testConfig(databaseUrl, mkdtempSync(join(tmpdir(), 'cak-ed-dsp-')), port));
await app.listen({ host: '127.0.0.1', port });
const admin = await createActor(db, 'OPS_ADMIN', 'Ops Dispatch Browser');
const maker = await createDriver(db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
const driver = await createDriver(db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY', staySince: new Date(Date.now() - 20 * 60_000) });
await db.insert(driverLocations).values({ driverId: driver.driverId, latitude: '-7.119000', longitude: '112.415000' });
const setting = (value) => db.insert(appSettings).values({ key: DISPATCH_SETTINGS_KEY, value }).onConflictDoUpdate({ target: appSettings.key, set: { value } });

const failures = [];
let where = 'awal';
const fail = (what) => { failures.push(where + ': ' + what); console.error('GAGAL ' + where + ' -> ' + what); };
const browser = await chromium.launch();
const open = async (viewport, token) => {
  // ON BID drivers need a phone with its GPS on (22 Des 2026).
  const context = await browser.newContext({ viewport, geolocation: { latitude: -7.119, longitude: 112.415 }, permissions: ['geolocation'] });
  if (token) {
    await context.addCookies([{ name: 'ce_s', value: '1', url: base }]);
    await context.route('**/api/v1/auth/refresh', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: { session: { access_token: token, expires_at: new Date(Date.now() + 3_600_000).toISOString() } }, meta: { request_id: 'smoke' } }) }));
  }
  const page = await context.newPage();
  page.on('pageerror', (error) => fail('error script: ' + error.message));
  page.on('console', (message) => { if (message.type() === 'error' && /Content Security Policy/i.test(message.text())) fail('CSP: ' + message.text().slice(0, 160)); });
  return page;
};
const shot = async (page, name) => { if (shots) { await page.waitForTimeout(350); await page.screenshot({ path: join(shots, name + '.png') }); } };

try {
  await setting({ enabled: true, offer_seconds: 30, max_drivers: 1 });
  const created = await app.inject({ method: 'POST', url: '/api/v1/driver/orders', headers: { ...authHeader(maker.token), 'content-type': 'application/json', ...idem() }, payload: JSON.stringify(withDriverParties({
    service_code: 'ED_SEND', customer_name: 'Bu Sari', customer_whatsapp: uniquePhone(), pickup: { address: 'Toko Berkah, Jl. Lamongrejo 12', outlet_name: 'Toko Berkah' },
    destination: { address: 'Perumahan Deltasari Blok C7', region_name: 'Lamongan Kota' }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 1, payment_method: 'CASH_COD',
  })) });
  const order = created.json().data;
  await db.update(orderAssignments).set({ status: 'ENDED', endedAt: new Date() }).where(eq(orderAssignments.orderId, order.id));
  await db.update(orders).set({ status: 'WAITING_ADMIN', assignedDriverId: null }).where(eq(orders.id, order.id));
  await db.update(drivers).set({ bidStatus: 'OFF_BID', currentOperationalState: null, currentActiveOrderCount: 0, staySince: null }).where(eq(drivers.id, maker.driverId));
  await db.transaction(async (tx) => { const [row] = await tx.select().from(orders).where(eq(orders.id, order.id)); await startDispatch(tx, row); });

  where = 'pelanggan';
  const customer = await open({ width: 390, height: 844 });
  await customer.goto(base + order.portal_url);
  await customer.waitForSelector('.ce-searching', { timeout: 15_000 }).catch(() => fail('animasi Mencari Driver tidak muncul'));
  // The card appears before its picture has loaded, so wait for the picture before judging it.
  await customer.waitForFunction(() => (document.querySelector('.ce-searching-mascot')?.naturalWidth ?? 0) > 0, undefined, { timeout: 10_000 }).catch(() => undefined);
  if (!(await customer.evaluate(() => { const node = document.querySelector('.ce-searching-mascot'); return node && getComputedStyle(node).animationName.split(',').map((n) => n.trim()).includes('ce-searching-ride') && node.naturalWidth > 0; }))) fail('maskot tidak bergerak atau gambarnya tidak termuat');
  await shot(customer, '1-pelanggan-mencari-driver');

  where = 'driver';
  const phone = await open({ width: 390, height: 844 }, driver.token);
  await phone.goto(base + '/#/riwayat');
  await phone.waitForSelector('.ce-offer', { timeout: 15_000 }).catch(() => fail('popup penawaran tidak muncul'));
  const box = await phone.evaluate(() => { const node = document.querySelector('.ce-offer'); const rect = node?.getBoundingClientRect(); return rect ? { w: rect.width, h: rect.height, text: node.textContent } : null; });
  if (!box || box.w < 389 || box.h < 843) fail('popup tidak memenuhi layar: ' + JSON.stringify(box && { w: box.w, h: box.h }));
  for (const expected of ['Order Masuk!', 'Layanan', 'Toko Berkah', 'Jl. Lamongrejo 12', 'Perumahan Deltasari Blok C7', 'Ongkir', 'Tunai (COD)', 'Terima Order', 'Tolak']) if (!box?.text?.includes(expected)) fail('popup tidak memuat "' + expected + '"');
  await shot(phone, '2-driver-popup-penawaran');
  await phone.getByRole('button', { name: 'Tolak', exact: true }).click();
  await phone.waitForSelector('dialog[open]', { timeout: 5_000 }).catch(() => fail('konfirmasi tolak tidak muncul'));
  if (!(await phone.locator('dialog[open]').textContent())?.includes('urutan paling bawah')) fail('konfirmasi tolak tidak menyebut konsekuensinya');
  await shot(phone, '3-driver-konfirmasi-tolak');
  await phone.getByRole('button', { name: 'Ya, Tolak' }).click();
  await phone.waitForSelector('.ce-offer', { state: 'detached', timeout: 10_000 }).catch(() => fail('popup tidak tertutup setelah ditolak'));

  where = 'admin';
  const desk = await open({ width: 1366, height: 800 }, admin.token);
  desk.on('response', (response) => { if (response.url().includes('/api/') && response.status() >= 500) fail(response.status() + ' ' + response.url().replace(base, '')); });
  await desk.goto(base + '/#/dashboard');
  await desk.waitForSelector('dialog[open] .ce-dispatch-list', { timeout: 20_000 }).catch(() => fail('popup Ops Admin tidak muncul'));
  const text = await desk.locator('dialog[open]').textContent().catch(() => '');
  for (const expected of ['Belum Dapat Driver', 'Driver ON BID', 'Antrean Stay', 'Antrean 1', 'Tugaskan Driver']) if (!text?.includes(expected)) fail('popup admin tidak memuat "' + expected + '"');
  await shot(desk, '4-admin-popup-tugaskan');
  await desk.getByRole('button', { name: 'Tugaskan Driver' }).click();
  await desk.waitForSelector('dialog[open] .ce-dispatch-list', { state: 'detached', timeout: 10_000 }).catch(() => fail('popup admin tidak tertutup setelah menugaskan'));
  const [done] = await db.select().from(orders).where(eq(orders.id, order.id));
  if (done.status !== 'ASSIGNED' || done.assignedDriverId !== driver.driverId) fail('order tidak berpindah ke driver yang dipilih: ' + done.status);

  where = 'pelanggan-sesudah';
  await customer.waitForSelector('.ce-searching', { state: 'detached', timeout: 40_000 }).catch(() => fail('animasi tidak hilang setelah ada driver'));
} finally {
  await setting({ enabled: false, offer_seconds: 30, max_drivers: 3 });
  await browser.close();
  await app.close();
  await resources.client.end();
}
if (failures.length) { console.error('\n' + failures.length + ' masalah.'); process.exit(1); }
console.log('Dispatch smoke: lulus.');
