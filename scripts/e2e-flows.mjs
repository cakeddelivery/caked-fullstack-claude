/**
 * Browser test of the main flows across roles, on a throwaway _auth_test database (Playwright is not a project dependency, see
 * admin-smoke.mjs). Each flow fails on an error state, an uncaught script error, a failed API call, or a missing expected text.
 *
 *   npm run build
 *   TEST_DATABASE_URL=postgres://.../xxx_auth_test npx tsx scripts/e2e-flows.mjs
 *
 * Flows: 1 driver creates an order (as the form does) and sees it in Riwayat; 2 the customer opens the invoice link and sees it;
 * 3 the driver finishes it step by step and the detail shows Selesai; 4 Admin finds it in Order dan Invoice; 5 the driver asks for a
 * top-up and Admin Keuangan lists it; 6 the Owner reads it back in Log Audit (secrets masked); 7 the Owner sees the order in Kepadatan Order. SMOKE_SCREENSHOTS=<dir> saves pictures.
 */
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { setupCharges, auditLogs } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import { createActor, createArea, createDriver, prepareDatabase, requireTestDatabase, testConfig, tinyJpeg, uniquePhone, withDriverParties } from '../tests/helpers.js';

const databaseUrl = requireTestDatabase();
if (!databaseUrl) throw new Error('TEST_DATABASE_URL (a database whose name ends in _auth_test) is required.');
const port = Number(process.env.E2E_PORT ?? 3081);
const base = 'http://127.0.0.1:' + port;
const shots = process.env.SMOKE_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE ?? 'playwright');

const resources = createDatabase(databaseUrl);
await prepareDatabase(resources.db);
const areaId = await createArea(resources.db, 'E2E');
await resources.db.insert(setupCharges).values({ areaId, regionName: 'Lamongan Kota', regionKey: regionKey('Lamongan Kota'), tariffType: 'LAMKOT', amount: 10000 });
const driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
const owner = await createActor(resources.db, 'OWNER', 'Owner E2E');
const app = await buildApp(testConfig(databaseUrl, mkdtempSync(join(tmpdir(), 'cak-ed-e2e-')), port));
await app.listen({ host: '127.0.0.1', port });

const failures = [];
let where = 'awal';
const fail = (what) => { failures.push(where + ': ' + what); console.error('GAGAL ' + where + ' -> ' + what); };
const api = async (method, path, token, payload) => {
  const response = await fetch(base + '/api/v1' + path, { method, headers: { authorization: 'Bearer ' + token, ...(payload ? { 'content-type': 'application/json', 'idempotency-key': 'e2e-' + randomUUID() } : {}) }, ...(payload ? { body: JSON.stringify(payload) } : {}) });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) fail(method + ' ' + path + ' -> ' + response.status + ' ' + JSON.stringify(body.error ?? body).slice(0, 160));
  return body.data;
};

const browser = await chromium.launch();
async function openAs(token, viewport) {
  // A driver phone with the GPS on: without it the app reports GPS off and progress is locked.
  const context = await browser.newContext({ viewport, geolocation: { latitude: -7.119, longitude: 112.415 }, permissions: ['geolocation'] });
  await context.addCookies([{ name: 'ce_s', value: '1', url: base }]);
  const page = await context.newPage();
  await page.route('**/api/v1/auth/refresh', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: { session: { access_token: token, expires_at: new Date(Date.now() + 3600e3).toISOString() } } }) }));
  page.on('pageerror', (error) => fail('error script: ' + error.message));
  page.on('console', (message) => { if (message.type() === 'error' && !/favicon|Failed to load resource/.test(message.text())) fail('console error: ' + message.text()); });
  page.on('response', (response) => { if (response.url().includes('/api/') && response.status() >= 400 && !response.url().endsWith('/auth/refresh')) fail(response.status() + ' ' + response.request().method() + ' ' + response.url().replace(base, '')); });
  return { context, page };
}
const settle = async (page) => {
  await page.waitForTimeout(150);
  await page.waitForFunction(() => !document.querySelector('.ce-skeleton'), undefined, { timeout: 10_000 }).catch(() => undefined);
};
const expectText = async (page, text, what) => {
  const found = await page.getByText(text, { exact: false }).first().waitFor({ state: 'visible', timeout: 10_000 }).then(() => true).catch(() => false);
  if (!found) fail(what + ': teks "' + text + '" tidak tampil');
  const errors = await page.locator('.ce-empty-error').count();
  if (errors) fail(what + ': halaman menampilkan error');
};
const shot = async (page, name) => { if (shots) { await page.waitForTimeout(300); await page.screenshot({ path: join(shots, name + '.png'), fullPage: true }); } };

try {
  // 1. Driver creates an order and sees it in Riwayat (phone).
  where = 'Alur 1 buat order';
  const order = await api('POST', '/driver/orders', driver.token, withDriverParties({
    service_code: 'ED_SEND', customer_name: 'Bu Sari E2E', customer_whatsapp: uniquePhone(), pickup: { address: 'Toko Berkah, Jl. Lamongrejo 12' },
    destination: { address: 'Perumahan Deltasari Blok C7', region_name: 'Lamongan Kota' }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 1, payment_method: 'CASH_COD',
  }));
  if (!order?.id) throw new Error('order tidak terbentuk');
  const driverUi = await openAs(driver.token, { width: 390, height: 844 });
  await driverUi.page.goto(base + '/#/riwayat');
  await settle(driverUi.page);
  await expectText(driverUi.page, order.order_code, where + ' (Riwayat driver)');
  await shot(driverUi.page, 'alur1-riwayat-driver');

  // 2. Customer opens the invoice link.
  where = 'Alur 2 invoice pelanggan';
  const customer = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const invoice = await customer.newPage();
  invoice.on('pageerror', (error) => fail('error script: ' + error.message));
  await invoice.goto(base + order.portal_url);
  await settle(invoice);
  await expectText(invoice, 'Bu Sari E2E', where);
  await shot(invoice, 'alur2-invoice');

  // 3. Driver finishes the order step by step; the detail shows it as done.
  where = 'Alur 3 selesaikan order';
  for (const step of ['GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'PICKED_UP', 'GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER', 'COMPLETED']) {
    await api('POST', '/driver/orders/' + order.id + '/progress', driver.token, { progress_type: step, ...(step === 'PICKED_UP' ? { note: 'Barang diterima', latitude: -7.12, longitude: 112.41, accuracy_m: 9, evidence_photo: tinyJpeg(5) } : {}) });
  }
  await driverUi.page.goto(base + '/#/order/' + order.id);
  await settle(driverUi.page);
  await expectText(driverUi.page, 'Selesai', where);
  await shot(driverUi.page, 'alur3-order-selesai');

  // 4. Admin finds the order in Order dan Invoice (desktop).
  where = 'Alur 4 admin melihat order';
  const adminUi = await openAs(owner.token, { width: 1280, height: 800 });
  await adminUi.page.goto(base + '/#/order');
  await settle(adminUi.page);
  await adminUi.page.getByRole('button', { name: /^Selesai/ }).first().click().catch(() => fail(where + ': tab Selesai tidak ditemukan'));
  await settle(adminUi.page);
  await expectText(adminUi.page, 'Bu Sari E2E', where);
  await shot(adminUi.page, 'alur4-admin-order');

  // 5. Driver asks for a top-up; Admin Keuangan lists it.
  where = 'Alur 5 top-up';
  await api('POST', '/driver/deposits', driver.token, { amount: 50000, proof: tinyJpeg(3), note: 'TF BCA E2E' });
  await adminUi.page.goto(base + '/#/keuangan');
  await settle(adminUi.page);
  await expectText(adminUi.page, 'Top-up', where);
  await shot(adminUi.page, 'alur5-keuangan');

  // 6. Owner reads the trail in Log Audit, and a secret in an old value shows masked.
  where = 'Alur 6 log audit';
  await resources.db.insert(auditLogs).values({ actorType: 'USER', actorId: owner.userId, source: 'human', action: 'e2e.contoh', entityType: 'e2e', entityId: randomUUID(), beforeData: { password: 'rahasia-e2e', jumlah: 1 }, afterData: { jumlah: 2 }, correlationId: 'e2e' });
  await adminUi.page.goto(base + '/#/log-audit');
  await settle(adminUi.page);
  await adminUi.page.locator('strong', { hasText: 'e2e.contoh' }).first().waitFor({ state: 'visible', timeout: 10_000 }).catch(() => fail(where + ': baris audit tidak tampil'));
  await adminUi.page.getByRole('button', { name: 'Detail' }).first().click();
  await adminUi.page.waitForSelector('dialog[open] pre', { timeout: 8_000 }).catch(() => fail(where + ': detail tidak terbuka'));
  const dialogText = (await adminUi.page.locator('dialog[open]').first().textContent().catch(() => '')) ?? '';
  if (dialogText.includes('rahasia-e2e')) fail(where + ': nilai rahasia tampil tanpa samar');
  await shot(adminUi.page, 'alur6-log-audit');

  // 7. Owner reads order density: the order from flow 1 shows in the region × hour grid, and the page fits a phone without sideways scroll.
  where = 'Alur 7 kepadatan order';
  await adminUi.page.keyboard.press('Escape');
  await adminUi.page.goto(base + '/#/laporan');
  await settle(adminUi.page);
  const densityItem = adminUi.page.locator('.ce-sidebar-item', { hasText: 'Kepadatan Order' }).first();
  // The item may sit in a closed section or group: open them from the inside out, as a person would.
  await densityItem.evaluate((node) => {
    for (let el = node.parentElement; el; el = el.parentElement) {
      if (!el.classList.contains('ce-sidebar-collapse') || el.classList.contains('is-open')) continue;
      const toggle = el.previousElementSibling;
      if (toggle instanceof HTMLElement) toggle.click();
    }
  });
  await adminUi.page.waitForTimeout(350);
  await densityItem.click();
  await settle(adminUi.page);
  await adminUi.page.locator('.ce-heat-name', { hasText: 'Lamongan Kota' }).first().waitFor({ state: 'visible', timeout: 10_000 }).catch(() => fail(where + ': wilayah tidak tampil di kisi'));
  await shot(adminUi.page, 'alur7-kepadatan');
  await adminUi.page.setViewportSize({ width: 390, height: 844 });
  await settle(adminUi.page);
  const overflow = await adminUi.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (overflow > 2) fail(where + ': halaman menggeser ke samping ' + overflow + ' px di HP');
  await shot(adminUi.page, 'alur7-kepadatan-hp');
} catch (error) {
  fail('terhenti: ' + (error instanceof Error ? error.message : String(error)));
} finally {
  await browser.close();
  await app.close();
}
if (failures.length) { console.error(failures.length + ' masalah'); process.exit(1); }
console.info('Alur utama OK');
process.exit(0);
