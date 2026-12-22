/**
 * Mengambil layar asli aplikasi Driver untuk video "ON BID & OFF BID" (database uji, data contoh).
 * Dari akar repo, setelah `npm run build`:
 *   TEST_DATABASE_URL=postgres://.../xxx_auth_test node --import tsx tutorial-video/scripts/capture-on-bid.mjs
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../../src/app.js';
import { createDatabase } from '../../src/db/client.js';
import { areas, driverVehicles, geofenceConfigs, users } from '../../src/db/schema.js';
import { eq } from 'drizzle-orm';
import { createArea, createDriver, prepareDatabase, requireTestDatabase, testConfig } from '../../tests/helpers.js';

const { chromium } = createRequire(import.meta.url)('playwright');
const url = requireTestDatabase();
if (!url) throw new Error('TEST_DATABASE_URL wajib diisi.');
const out = 'tutorial-video/public/shots/on-bid';
const tmp = mkdtempSync(join(tmpdir(), 'caked-tutorial-'));
const port = 3091;
const base = 'http://127.0.0.1:' + port;

const camera = join(tmp, 'selfie.y4m');
execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-loop', '1', '-i', 'public/brand/logo-mark.png', '-t', '1', '-r', '10', '-vf', 'scale=480:480:flags=lanczos,pad=640:480:80:0:color=0x51159B', '-pix_fmt', 'yuv420p', camera]);

const { db, client } = createDatabase(url);
await prepareDatabase(db);
const areaId = await createArea(db, 'TUT');
await db.update(areas).set({ name: 'Lamongan' }).where(eq(areas.id, areaId));
await db.insert(geofenceConfigs).values({ areaId, name: 'Kantor Cak Ed', latitude: '-7.119000', longitude: '112.415000', radiusM: 5000 });
const person = async (name, extra) => {
  const driver = await createDriver(db, areaId, extra);
  await db.update(users).set({ displayName: name }).where(eq(users.id, driver.userId));
  await db.insert(driverVehicles).values({ driverId: driver.driverId, brandModel: 'Honda Beat', plateNumber: 'S 1234 XX' });
  return driver;
};
const minutesAgo = (n) => new Date(Date.now() - n * 60_000);
await person('Budi Santoso', { bidStatus: 'ON_BID', currentOperationalState: 'STAY', staySince: minutesAgo(40) });
await person('Slamet Riyadi', { bidStatus: 'ON_BID', currentOperationalState: 'STAY', staySince: minutesAgo(15) });
const main = await person('Andi Wijaya', { balanceAmount: 85_000 });
const low = await person('Andi Wijaya', { balanceAmount: 1_000 });

const app = await buildApp(testConfig(url, tmp, port));
await app.listen({ host: '127.0.0.1', port });
const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--use-file-for-fake-video-capture=' + camera] });
const targets = {};
const open = async (token) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 720 }, deviceScaleFactor: 2.5, hasTouch: true, permissions: ['camera', 'geolocation'], geolocation: { latitude: -7.1195, longitude: 112.4155, accuracy: 12 } });
  await context.addCookies([{ name: 'ce_s', value: '1', url: base }]);
  await context.route('**/api/v1/auth/refresh', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: { session: { access_token: token, expires_at: new Date(Date.now() + 3_000_000).toISOString() } }, meta: {} }) }));
  const page = await context.newPage();
  await page.goto(base + '/#/beranda');
  await page.waitForSelector('.ce-dh-switch', { timeout: 15_000 });
  await page.waitForTimeout(1200);
  return page;
};
const shot = async (page, name, target) => {
  if (target) {
    await target.scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    const box = await target.boundingBox();
    targets[name] = { x: box.x, y: box.y, w: box.width, h: box.height };
  }
  await page.screenshot({ path: join(out, name + '.png') });
};
const label = (page, name) => page.getByRole('button', { name, exact: true });
try {
  const page = await open(main.token);
  const toggle = page.locator('.ce-dh-switch');
  await shot(page, 'off', toggle);
  await toggle.click();
  await label(page, 'Ambil Foto').waitFor();
  await page.waitForFunction(() => document.querySelector('video')?.videoWidth > 0);
  await page.waitForTimeout(800);
  await shot(page, 'kamera', label(page, 'Ambil Foto'));
  await label(page, 'Ambil Foto').click();
  await page.getByText(/Jaket (Terdeteksi|Belum)/).waitFor();
  await page.getByText(/Jangkauan/).scrollIntoViewIfNeeded();
  await shot(page, 'foto', label(page, 'Kirim Absen Masuk'));
  await label(page, 'Kirim Absen Masuk').click();
  await page.waitForFunction(() => document.querySelector('.ce-dh-switch')?.getAttribute('aria-checked') === 'true');
  await page.waitForTimeout(500);
  await shot(page, 'on-toast');
  await page.waitForFunction(() => !document.querySelector('.ce-toast'), undefined, { timeout: 15_000 });
  await shot(page, 'on', toggle);
  await toggle.click();
  const off = page.locator('dialog[open] button', { hasText: 'Berhenti Menerima Order' });
  await off.waitFor();
  await page.waitForTimeout(500);
  await shot(page, 'mau-off', off);
  await off.click();
  await page.waitForFunction(() => document.querySelector('.ce-dh-switch')?.getAttribute('aria-checked') === 'false');
  await page.waitForTimeout(600);
  await shot(page, 'off-lagi');
  const poor = await open(low.token);
  await shot(poor, 'saldo-kurang', poor.locator('.ce-dh-switch'));
  await poor.locator('.ce-dh-switch').click();
  await poor.waitForTimeout(500);
  await shot(poor, 'saldo-ditolak');
  writeFileSync('tutorial-video/src/videos/on-bid.targets.json', JSON.stringify(targets, null, 2) + '\n');
  console.info('Layar tersimpan:', Object.keys(targets).join(', '));
} finally {
  await browser.close();
  await app.close();
  await client.end();
}
process.exit(0);
