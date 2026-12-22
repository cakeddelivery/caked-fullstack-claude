/**
 * Browser smoke test for the Driver portal on a phone-sized screen: signs in as an active driver against a throwaway
 * _auth_test database, opens every bottom-nav page plus Order baru, and fails on an error state, an uncaught script
 * error, a failed API call, or sideways scrolling. Then goes ON BID the way a driver does: refused while the phone's GPS is off,
 * a check-in photo with the jacket rule, and new orders locked again when the GPS is switched off during the shift.
 *
 *   npm run build
 *   TEST_DATABASE_URL=postgres://.../xxx_auth_test node --import tsx scripts/driver-smoke.mjs
 *
 * SMOKE_SCREENSHOTS=<dir> saves one screenshot per page; PLAYWRIGHT_MODULE points at a Playwright install.
 */
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { drivers } from '../src/db/schema.js';
import { createDriver, prepareDatabase, requireTestDatabase, testConfig } from '../tests/helpers.js';

const databaseUrl = requireTestDatabase();
if (!databaseUrl) throw new Error('TEST_DATABASE_URL (a database whose name ends in _auth_test) is required.');
const port = Number(process.env.SMOKE_PORT ?? 3079);
const base = 'http://127.0.0.1:' + port;
const shots = process.env.SMOKE_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE ?? 'playwright');

const resources = createDatabase(databaseUrl);
const { areaId } = await prepareDatabase(resources.db);
const driver = await createDriver(resources.db, areaId);
const app = await buildApp(testConfig(databaseUrl, mkdtempSync(join(tmpdir(), 'cak-ed-drv-')), port));
await app.listen({ host: '127.0.0.1', port });

const failures = [];
let where = 'awal';
const fail = (what) => { failures.push(where + ': ' + what); console.error('GAGAL ' + where + ' -> ' + what); };
// The fake camera shows a green test picture, so no jacket is ever seen on it.
const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await context.addCookies([{ name: 'ce_s', value: '1', url: base }]);
  if (process.env.SMOKE_THEME === 'dark') await context.addInitScript(() => { localStorage.setItem('ce:theme', 'dark'); });
  const page = await context.newPage();
  await page.route('**/api/v1/auth/refresh', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: { session: { access_token: driver.token, expires_at: new Date(Date.now() + 50 * 60_000).toISOString() } }, meta: {} }) }));
  page.on('pageerror', (error) => fail('error script: ' + error.message));
  page.on('response', (response) => { if (response.url().includes('/api/') && response.status() >= 400 && !response.url().endsWith('/auth/refresh')) fail(response.status() + ' ' + response.url().replace(base, '')); });
  for (const path of ['/beranda', '/riwayat', '/saldo', '/profil', '/order-baru']) {
    where = path;
    await page.goto(base + '/#' + path);
    await page.waitForSelector('.ce-driver-content', { timeout: 15_000 }).catch(() => fail('shell driver tidak muncul'));
    await page.waitForTimeout(150);
    await page.waitForFunction(() => !document.querySelector('.ce-skeleton'), undefined, { timeout: 10_000 }).catch(() => undefined);
    const state = await page.evaluate(() => ({ error: Array.from(document.querySelectorAll('.ce-empty-error')).map((node) => node.textContent?.trim().slice(0, 100)), overflow: document.documentElement.scrollWidth - window.innerWidth, navItems: document.querySelector('.ce-bottom-nav-driver')?.hidden ? 4 : document.querySelectorAll('.ce-bottom-nav-driver .ce-nav-item').length }));
    if (state.error.length) fail('error state: ' + state.error.join(' | '));
    if (state.overflow > 1) fail('layar bergeser ke samping (' + state.overflow + 'px)');
    if (state.navItems !== 4) fail('menu bawah ' + state.navItems + ' item, seharusnya 4');
    if (shots) { await page.waitForTimeout(400); await page.screenshot({ path: join(shots, path.slice(1) + '.png'), fullPage: true }); }
  }
  await context.close();

  where = 'ON BID dan GPS';
  const PLACE = { latitude: -7.119, longitude: 112.415, accuracy: 12 };
  const statusCalls = [];
  for (const width of [320, 390]) {
    const rider = width === 390 ? driver : await createDriver(resources.db, areaId);
    const phone = await browser.newContext({ viewport: { width, height: 760 }, isMobile: true, hasTouch: true, permissions: ['geolocation', 'camera'] });
    await phone.addCookies([{ name: 'ce_s', value: '1', url: base }]);
    if (process.env.SMOKE_THEME === 'dark') await phone.addInitScript(() => { localStorage.setItem('ce:theme', 'dark'); });
    const screen = await phone.newPage();
    screen.setDefaultTimeout(20_000);
    await screen.route('**/api/v1/auth/refresh', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: { session: { access_token: rider.token, expires_at: new Date(Date.now() + 50 * 60_000).toISOString() } }, meta: {} }) }));
    screen.on('pageerror', (error) => fail('error script: ' + error.message));
    screen.on('request', (request) => { if (request.method() === 'POST' && request.url().endsWith('/driver/status')) statusCalls.push(request.postDataJSON()); });
    const look = async (name) => {
      const wide = await screen.evaluate(() => [...document.querySelectorAll('dialog[open], .ce-gps-bar, .ce-driver-content')].some((node) => node.scrollWidth > node.clientWidth + 1) || document.documentElement.scrollWidth > window.innerWidth + 1);
      if (wide) fail(name + ' keluar dari layar ' + width + 'px');
      if (shots) { await screen.waitForTimeout(400); await screen.screenshot({ path: join(shots, name + '-' + width + '.png') }); }
    };
    // GPS off: no position to give. The switch opens the steps and sends nothing to the server.
    await phone.setGeolocation(null);
    await screen.goto(base + '/?locsec=10#/beranda');
    await screen.locator('.ce-dh-switch').click();
    await screen.locator('dialog[open] .ce-gps-steps').waitFor();
    if (statusCalls.length) fail('ON BID terkirim padahal GPS mati');
    await look('gps-mati');
    // GPS on: the sheet closes by itself and the check-in camera opens.
    await phone.setGeolocation(PLACE);
    await screen.locator('dialog[open]').getByRole('button', { name: 'Coba Lagi' }).click();
    const send = screen.getByRole('button', { name: 'Kirim Absen' });
    await screen.getByRole('button', { name: 'Ambil Foto' }).waitFor();
    await screen.waitForFunction(() => (document.querySelector('dialog[open] video')?.videoWidth ?? 0) > 0);
    await look('absen-kamera');
    if (await send.isVisible()) fail('Absen Masuk bisa dikirim tanpa foto');
    await screen.getByRole('button', { name: 'Ambil Foto' }).click();
    await screen.getByText('Jaket Belum Terlihat').waitFor();
    if (await send.isEnabled()) fail('foto pertama tanpa jaket bisa dikirim');
    await look('absen-foto-ulang');
    await screen.getByRole('button', { name: 'Foto Ulang' }).click();
    await screen.waitForFunction(() => (document.querySelector('dialog[open] video')?.videoWidth ?? 0) > 0);
    await screen.getByRole('button', { name: 'Ambil Foto' }).click();
    await screen.getByText('Ditandai Tanpa Jaket').waitFor();
    await send.click();
    await screen.locator('.ce-dh-switch[aria-checked=true]').waitFor();
    if (statusCalls.length !== 1 || statusCalls[0]?.latitude !== PLACE.latitude) fail('ON BID tidak membawa posisi HP: ' + JSON.stringify(statusCalls));
    // GPS switched off during the shift: red bar, and the server stops offering new orders until it is on again.
    const [{ gpsOffAt: before }] = await resources.db.select({ gpsOffAt: drivers.gpsOffAt }).from(drivers).where(eq(drivers.id, rider.driverId));
    if (before) fail('GPS dianggap mati padahal menyala');
    const told = screen.waitForResponse((response) => response.url().endsWith('/driver/location/off'), { timeout: 40_000 });
    await phone.setGeolocation(null);
    if ((await told).status() !== 200) fail('laporan GPS mati ditolak server');
    await screen.locator('.ce-gps-bar').waitFor();
    await look('gps-mati-saat-bid');
    const [{ gpsOffAt: off }] = await resources.db.select({ gpsOffAt: drivers.gpsOffAt }).from(drivers).where(eq(drivers.id, rider.driverId));
    if (!off) fail('order baru tidak terkunci di server');
    await phone.setGeolocation(PLACE);
    await screen.locator('.ce-gps-bar').waitFor({ state: 'hidden' });
    const [{ gpsOffAt: after }] = await resources.db.select({ gpsOffAt: drivers.gpsOffAt }).from(drivers).where(eq(drivers.id, rider.driverId));
    if (after) fail('order baru masih terkunci setelah GPS menyala');
    statusCalls.length = 0;
    await phone.close();
  }
} catch (error) {
  // Keep what the phone showed when a step did not arrive.
  if (shots) for (const context of browser.contexts()) for (const page of context.pages()) await page.screenshot({ path: join(shots, 'gagal.png') }).catch(() => undefined);
  fail(error instanceof Error ? error.message : String(error));
} finally {
  await browser.close();
  await app.close();
}
if (failures.length) { console.error(failures.length + ' masalah'); process.exit(1); }
console.info('Driver smoke OK');
process.exit(0);
