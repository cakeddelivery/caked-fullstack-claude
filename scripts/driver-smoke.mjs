/**
 * Browser smoke test for the Driver portal on a phone-sized screen: signs in as an active driver against a throwaway
 * _auth_test database, opens every bottom-nav page plus Order baru, and fails on an error state, an uncaught script
 * error, a failed API call, or sideways scrolling.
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
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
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
const browser = await chromium.launch();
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
} finally {
  await browser.close();
  await app.close();
}
if (failures.length) { console.error(failures.length + ' masalah'); process.exit(1); }
console.info('Driver smoke OK');
process.exit(0);
