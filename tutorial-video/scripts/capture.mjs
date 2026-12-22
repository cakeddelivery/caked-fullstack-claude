/**
 * Mengambil layar asli aplikasi Driver untuk video tutorial (database uji, data contoh).
 * Dari akar repo, setelah `npm run build`:
 *   TEST_DATABASE_URL=postgres://.../xxx_auth_test node --import tsx tutorial-video/scripts/capture.mjs [id-video ...]
 * Tanpa id: semua video. Hasil: public/shots/<id>/*.png dan src/videos/<id>.targets.json.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq, like } from 'drizzle-orm';
import { buildApp } from '../../src/app.js';
import { createDatabase } from '../../src/db/client.js';
import { appSettings, areas, companyAccounts, driverAnnouncements, driverFeeRules, driverLocations, driverMonthlyRewards, drivers, driverVehicles, geofenceConfigs, orderAssignments, orders, payments, setupCharges, userPasswords, users } from '../../src/db/schema.js';
import { hashSecret } from '../../src/shared/security.js';
import { regionKey } from '../../src/modules/master/region.js';
import { DISPATCH_SETTINGS_KEY, startDispatch } from '../../src/modules/orders/dispatch.js';
import { authHeader, createActor, createArea, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, uniquePhone, withDriverParties } from '../../tests/helpers.js';

const { chromium } = createRequire(import.meta.url)('playwright');
const url = requireTestDatabase();
if (!url) throw new Error('TEST_DATABASE_URL wajib diisi.');
const tmp = mkdtempSync(join(tmpdir(), 'caked-tutorial-'));
const port = 3092;
const base = 'http://127.0.0.1:' + port;

/** Gambar kamera contoh: nota belanja dan surat izin, dibuat di sini supaya tidak memakai dokumen orang. */
const paper = (name, lines) => {
  const png = join(tmp, name + '.png');
  execFileSync('convert', ['-size', '640x480', 'xc:#8a6f57', '-fill', '#fdfcf7', '-draw', 'roundrectangle 200,24 450,456 6,6', '-fill', '#2b2438', '-font', 'DejaVu-Sans-Mono', '-pointsize', '15', '-annotate', '+228+190', lines, png]);
  const video = join(tmp, name + '.y4m');
  execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-loop', '1', '-i', png, '-t', '1', '-r', '10', '-pix_fmt', 'yuv420p', video]);
  return { png, video };
};
const nota = paper('nota', 'WARUNG BU ANI\nJl. Lamongrejo 12\n---------------------\n2 Nasi Goreng  30.000\n1 Es Teh        5.000\n---------------------\nTOTAL          35.000\n\nTerima kasih');
const notaToko = paper('nota-toko', 'TOKO SUMBER REJEKI\nJl. Basuki Rahmat 40\n---------------------\n1 Beras 5 kg   72.000\n2 Minyak Grg   36.000\n---------------------\nTOTAL         108.000');
const surat = paper('surat', 'SURAT KETERANGAN\n(CONTOH)\n---------------------\nNama : Andi Wijaya\nPerlu istirahat\nselama 2 hari\n\n\nKlinik Contoh');
const paketPng = join(tmp, 'paket.png');
execFileSync('convert', ['-size', '640x480', 'gradient:#d9cfc0-#a99a86', '-fill', '#b98a55', '-draw', 'polygon 220,200 320,160 420,200 320,245', '-fill', '#a27443', '-draw', 'polygon 220,200 320,245 320,370 220,320', '-fill', '#8f6437', '-draw', 'polygon 420,200 320,245 320,370 420,320', '-fill', '#51159B', '-draw', 'polygon 258,217 282,228 282,352 258,340', paketPng]);
const paketVideo = join(tmp, 'paket.y4m');
execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-loop', '1', '-i', paketPng, '-t', '1', '-r', '10', '-pix_fmt', 'yuv420p', paketVideo]);
const slip = (name, amount, to) => { const file = join(tmp, name + '.jpg'); execFileSync('convert', ['-size', '720x900', 'xc:#ffffff', '-fill', '#1B7A4C', '-draw', 'circle 360,190 360,120', '-fill', '#1F1530', '-font', 'DejaVu-Sans-Bold', '-gravity', 'north', '-pointsize', '40', '-annotate', '+0+300', 'Transfer Berhasil', '-pointsize', '56', '-annotate', '+0+380', amount, '-pointsize', '28', '-annotate', '+0+480', 'Ke: ' + to + '\nRef ' + Date.now() + '\n(contoh)', file]); return file; };
const scene = (name, draw) => { const png = join(tmp, name + '.png'); execFileSync('convert', ['-size', '640x480', 'gradient:#cfe3f2-#e9e2d6', ...draw.flatMap(([fill, shape]) => ['-fill', fill, '-draw', shape]), png]); const video = join(tmp, name + '.y4m'); execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-loop', '1', '-i', png, '-t', '1', '-r', '10', '-pix_fmt', 'yuv420p', video]); return video; };
const rumah = scene('rumah', [['#c9bfae', 'rectangle 0,390 640,480'], ['#f7efe0', 'rectangle 215,220 425,395'], ['#a8492f', 'polygon 195,222 320,130 445,222'], ['#6b4423', 'rectangle 295,290 345,395'], ['#8fc1e0', 'rectangle 235,255 275,300'], ['#8fc1e0', 'rectangle 365,255 405,300']]);
const galon = scene('galon', [['#b9ad9a', 'rectangle 0,380 640,480'], ['#5aa9dc', 'roundrectangle 255,205 385,400 22,22'], ['#7cc0ea', 'roundrectangle 268,220 290,385 10,10'], ['#5aa9dc', 'rectangle 298,165 342,210'], ['#2c6fa6', 'roundrectangle 292,150 348,172 5,5'], ['#4793c6', 'rectangle 255,260 385,268'], ['#4793c6', 'rectangle 255,325 385,333']]);
const transfer = slip('bukti-transfer', 'Rp 50.000', 'CAK ED DELIVERY');
const payout = slip('bukti-klaim', 'Rp 26.000', 'ANDI WIJAYA');

const { db, client } = createDatabase(url);
const { areaId: mainArea } = await prepareDatabase(db);
/** Iuran harian yang berlaku di Cak Ed (Owner, 22 Des 2026): Rp4.000, bukan bawaan Rp5.000. */
await db.insert(driverFeeRules).values({ code: 'DAILY_DUES', name: 'Iuran operasional harian', amount: 4000 }).onConflictDoUpdate({ target: driverFeeRules.code, set: { amount: 4000 } });
await db.delete(driverAnnouncements).catch(() => undefined);
const app = await buildApp(testConfig(url, tmp, port));
await app.listen({ host: '127.0.0.1', port });
const finance = await createActor(db, 'FINANCE_ADMIN', 'Admin Keuangan', { type: 'GLOBAL' }, { elevated: true });
const minutesAgo = (n) => new Date(Date.now() - n * 60_000);
const api = async (method, path, token, payload) => {
  const response = await app.inject({ method, url: '/api/v1' + path, headers: { ...authHeader(token), ...idem(), ...(payload ? { 'content-type': 'application/json' } : {}) }, ...(payload ? { payload: JSON.stringify(payload) } : {}) });
  if (response.statusCode >= 400) throw new Error(method + ' ' + path + ' ' + response.statusCode + ' ' + response.body.slice(0, 300));
  return response.json().data;
};
const area = async (id = '') => {
  id ||= await createArea(db, 'TUT');
  await db.update(areas).set({ name: 'Lamongan' }).where(eq(areas.id, id));
  await db.insert(geofenceConfigs).values({ areaId: id, name: 'Kantor Cak Ed', latitude: '-7.119000', longitude: '112.415000', radiusM: 5000 }).onConflictDoNothing();
  for (const [name, amount] of [['Tumenggungan', 8000], ['Sukomulyo', 9000], ['Banjarmendalan', 10000]]) await db.insert(setupCharges).values({ areaId: id, regionName: name, regionKey: regionKey(name), tariffType: 'LAMKOT', amount }).onConflictDoNothing();
  return id;
};
const person = async (areaId, name, extra = {}) => {
  const driver = await createDriver(db, areaId, { balanceAmount: 85_000, ...extra });
  await db.update(users).set({ displayName: name }).where(eq(users.id, driver.userId));
  await db.insert(driverVehicles).values({ driverId: driver.driverId, brandModel: 'Honda Beat', plateNumber: 'S 1234 XX', manufactureYear: 2022 });
  await db.insert(driverLocations).values({ driverId: driver.driverId, latitude: '-7.119000', longitude: '112.415000' });
  return driver;
};
const on = (minutes) => ({ bidStatus: 'ON_BID', currentOperationalState: 'STAY', staySince: minutesAgo(minutes) });
const orderBody = (customer = 'Bu Sari', extra = {}) => ({
  service_code: 'ED_FOOD', customer_name: customer, customer_whatsapp: uniquePhone(), pickup: { address: 'Jl. Lamongrejo 12', outlet_name: 'Warung Bu Ani', region_name: 'Tumenggungan' },
  destination: { address: 'Perumahan Deltasari Blok C7', region_name: 'Sukomulyo' }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 1, item_description: '2 Nasi Goreng, 1 Es Teh', payment_method: 'CASH_COD', ...extra,
});
const makeOrder = async (driver, customer, extra) => {
  return api('POST', '/driver/orders', driver.token, withDriverParties(orderBody(customer, extra)));
};
/** Order selesai langsung lewat database: hanya dipakai untuk mengisi riwayat dan klasemen contoh. */
const finishOrder = async (driver, order, completedAt = minutesAgo(50)) => {
  await db.update(orders).set({ status: 'COMPLETED', completedAt, createdAt: new Date(completedAt.getTime() - 30 * 60_000) }).where(eq(orders.id, order.id));
  await db.update(orderAssignments).set({ status: 'ENDED', endedAt: completedAt }).where(eq(orderAssignments.orderId, order.id));
  await db.update(drivers).set({ currentActiveOrderCount: 0, currentOperationalState: 'STAY' }).where(eq(drivers.id, driver.driverId));
};

const browsers = {};
const pages = {};
const launch = async (camera) => (browsers[camera] ??= chromium.launch({ executablePath: '/opt/pw-browsers/chromium', env: { ...process.env, LANGUAGE: 'id', LANG: 'id_ID.UTF-8' }, args: ['--lang=id-ID', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--use-file-for-fake-video-capture=' + camera] }));

/** Satu layar HP. `shot` menyimpan gambar dan kotak target; `also` = target lain di gambar yang sama. */
async function phone(id, token, { path = '/beranda', camera = nota.video, permissions = ['camera', 'geolocation', 'notifications'], login = false } = {}) {
  const context = await (await launch(camera)).newContext({ viewport: { width: 390, height: 720 }, deviceScaleFactor: 2.5, locale: 'id-ID', timezoneId: 'Asia/Jakarta', hasTouch: true, permissions, geolocation: { latitude: -7.1195, longitude: 112.4155, accuracy: 12 } });
  // HP baru: izin masih ditanyakan. Status izin peramban uji selalu sudah diizinkan, jadi dibaca "prompt" sampai tombol Aktifkan ditekan.
  if (login) await context.addInitScript(() => {
    const asked = new Set();
    const query = navigator.permissions.query.bind(navigator.permissions);
    navigator.permissions.query = async (item) => (['camera', 'geolocation'].includes(item.name) && !asked.has(item.name) ? { state: 'prompt' } : query(item));
    document.addEventListener('click', (event) => { const text = event.target.closest?.('button')?.textContent ?? ''; if (text.includes('Aktifkan Kamera')) asked.add('camera'); if (text.includes('Aktifkan Lokasi')) asked.add('geolocation'); }, true);
  });
  if (!login) {
    await context.addCookies([{ name: 'ce_s', value: '1', url: base }]);
    await context.route('**/api/v1/auth/refresh', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: { session: { access_token: token, expires_at: new Date(Date.now() + 3_000_000).toISOString() } }, meta: {} }) }));
  }
  const page = await context.newPage();
  page.setDefaultTimeout(12_000);
  page.on('dialog', (dialog) => dialog.accept());
  await page.goto(login ? 'http://driver.localhost:' + port + '/' : base + '/#' + path);
  const out = 'tutorial-video/public/shots/' + id;
  mkdirSync(out, { recursive: true });
  const targets = {};
  const calm = async () => { await page.waitForFunction(() => !document.querySelector('.ce-skeleton'), undefined, { timeout: 8000 }).catch(() => undefined); await page.waitForTimeout(650); };
  const noToast = () => page.waitForFunction(() => !document.querySelector('.ce-toast'), undefined, { timeout: 15_000 }).catch(() => undefined);
  const boxOf = async (target) => { const box = await target.boundingBox(); if (!box) throw new Error('target tidak terlihat'); return { x: Math.round(box.x), y: Math.round(box.y), w: Math.round(box.width), h: Math.round(box.height) }; };
  const shot = async (name, target, { also = {}, scroll = true } = {}) => {
    await calm();
    if (target && scroll) { await target.scrollIntoViewIfNeeded(); await page.waitForTimeout(250); }
    // Baris yang tertutup menu bawah digeser naik, supaya jari tidak menunjuk tombol tambah.
    if (target && scroll) {
      const moved = await target.evaluate((element) => {
        const nav = document.querySelector('.ce-bottom-nav');
        if (!nav || nav.contains(element) || element.closest('dialog')) return false;
        const row = element.closest('.ce-tappable-row') ?? element;
        const over = row.getBoundingClientRect().bottom - (nav.getBoundingClientRect().top - 32);
        if (over <= 0 || row.getBoundingClientRect().height > 250 || getComputedStyle(row).position === 'fixed') return false;
        window.scrollBy({ top: over + 24, behavior: 'instant' });
        return true;
      });
      if (moved) { console.log('digeser naik', id, name); await page.waitForTimeout(300); }
    }
    if (target) targets[name] = await boxOf(target);
    for (const [key, item] of Object.entries(also)) targets[key] = await boxOf(item);
    // Nomor contoh dibuat acak, jadi disamarkan supaya tidak menampilkan nomor milik orang lain.
    const masked = await page.evaluate(() => {
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let count = 0;
      while (walker.nextNode()) {
        const next = walker.currentNode.data.replace(/(?:\+?62|\b0)8\d{7,}/g, '+62812xxxxxxxx');
        if (next !== walker.currentNode.data) { walker.currentNode.data = next; count += 1; }
      }
      return count;
    });
    if (masked) console.log('nomor disamarkan', id, name);
    await page.screenshot({ path: join(out, name + '.png') });
  };
  const button = (name, exact = true) => page.getByRole('button', { name, exact });
  const save = () => writeFileSync('tutorial-video/src/videos/' + id + '.targets.json', JSON.stringify(targets, null, 2) + '\n');
  pages[id] = page;
  await calm();
  return { page, context, shot, button, save, calm, noToast, boxOf, targets };
}

const offerOrder = async (areaId, maker, customer) => {
  await db.insert(appSettings).values({ key: DISPATCH_SETTINGS_KEY, value: { enabled: true, offer_seconds: 30, max_drivers: 3 } }).onConflictDoUpdate({ target: appSettings.key, set: { value: { enabled: true, offer_seconds: 30, max_drivers: 3 } } });
  const order = await makeOrder(maker, customer);
  await db.update(orderAssignments).set({ status: 'ENDED', endedAt: new Date() }).where(eq(orderAssignments.orderId, order.id));
  await db.update(orders).set({ status: 'WAITING_ADMIN', assignedDriverId: null }).where(eq(orders.id, order.id));
  await db.update(drivers).set({ bidStatus: 'OFF_BID', currentOperationalState: null, currentActiveOrderCount: 0, staySince: null }).where(eq(drivers.id, maker.driverId));
  return { order, start: () => db.transaction(async (tx) => { const [row] = await tx.select().from(orders).where(eq(orders.id, order.id)); await startDispatch(tx, row); }) };
};

const flows = {
  async penawaran() {
    const areaId = await area();
    const maker = await person(areaId, 'Budi Santoso', on(5));
    const driver = await person(areaId, 'Andi Wijaya', on(25));
    const { start } = await offerOrder(areaId, maker, 'Bu Sari');
    const p = await phone('penawaran', driver.token);
    await p.shot('siap', p.page.locator('.ce-dh-status'));
    await start();
    await p.page.waitForSelector('.ce-offer', { timeout: 20_000 });
    await p.shot('masuk', p.button('Terima Order'), { also: { tolak: p.button('Tolak') } });
    await p.button('Tolak').click();
    await p.shot('konfirmasi', p.page.locator('dialog[open]').getByRole('button', { name: 'Batal', exact: true }));
    console.info('konfirmasi tolak:', (await p.page.locator('dialog[open]').innerText()).replace(/\n+/g, ' | '));
    await p.page.locator('dialog[open]').getByRole('button', { name: 'Batal', exact: true }).click();
    console.info('isi penawaran:', (await p.page.locator('.ce-offer').innerText()).replace(/\n+/g, ' | '));
    await p.button('Terima Order').click();
    await p.page.waitForSelector('.ce-offer', { state: 'detached' });
    await p.shot('diterima');
    p.save();
  },
  async kerjakan() {
    const areaId = await area();
    const driver = await person(areaId, 'Andi Wijaya', on(25));
    const order = await makeOrder(driver, 'Bu Sari');
    const p = await phone('kerjakan', driver.token);
    await p.shot('beranda', p.button('Lanjutkan Order'));
    await p.button('Lanjutkan Order').click();
    const step = async (name, label) => { await p.noToast(); await p.shot(name, p.button(label), { scroll: false }); await p.page.waitForTimeout(3500); await p.button(label).click(); await p.page.waitForTimeout(1200); };
    await step('menuju', 'Mulai Menuju Alamat Outlet');
    await step('tiba', 'Tiba Di Alamat Outlet');
    await step('ambil', 'Pesanan Sudah Diambil');
    const dialog = p.page.locator('dialog[open]');
    await dialog.getByLabel(/^Jumlah Pesanan/).first().fill('3');
    await dialog.getByLabel(/^Total Pembelian/).first().fill('35000');
    await p.shot('pembelian', dialog.locator('.ce-purchase-line').first());
    await dialog.getByRole('button', { name: 'Ambil Foto' }).scrollIntoViewIfNeeded();
    await p.page.waitForTimeout(800);
    await p.shot('nota', dialog.getByRole('button', { name: 'Ambil Foto' }));
    await dialog.getByRole('button', { name: 'Ambil Foto' }).click();
    await p.shot('nota-ok', dialog.getByRole('button', { name: 'Pesanan Diambil', exact: true }), { scroll: false });
    await dialog.getByRole('button', { name: 'Pesanan Diambil', exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
    await step('antar', 'Menuju Customer');
    await step('sampai', 'Tiba Di Customer');
    await step('selesai', 'Selesaikan Pesanan');
    const q = await phone('kerjakan', driver.token, { path: '/order/' + order.id, camera: paketVideo });
    await q.page.waitForTimeout(3500); await q.button('Selesaikan Pesanan').click(); await q.page.waitForTimeout(1200);
    await q.shot('serah', q.page.locator('dialog[open]').getByRole('button', { name: 'Selesaikan Pesanan' }), { scroll: false });
    Object.assign(p.targets, q.targets); await q.context.close();
    await dialog.getByRole('button', { name: 'Selesaikan Pesanan' }).click();
    await dialog.waitFor({ state: 'detached' });
    await p.page.waitForTimeout(2600);
    await p.shot('beres');
    const wa = p.button('Kirim Via WhatsApp');
    if (await wa.count()) await p.shot('invoice', wa);
    p.save();
  },
  async topup() {
    const driver = await person(await area(), 'Andi Wijaya', { balanceAmount: 12_000 });
    const p = await phone('topup', driver.token);
    const chip = p.page.locator('.ce-dh-chip').first();
    await p.shot('beranda', chip);
    await chip.click();
    await p.shot('saldo', p.button('Top Up'));
    await p.button('Top Up').click();
    const dialog = p.page.locator('dialog[open]');
    const amount = dialog.getByRole('button', { name: /50\.000/ }).first();
    await p.shot('nominal', amount);
    await amount.click();
    await dialog.locator('input[type=file]').first().setInputFiles(transfer);
    await p.page.waitForTimeout(900);
    await p.shot('bukti', dialog.locator('.ce-field', { hasText: 'Bukti Transfer' }).last());
    await p.shot('kirim', dialog.getByRole('button', { name: 'Kirim Untuk Diverifikasi' }));
    await dialog.getByRole('button', { name: 'Kirim Untuk Diverifikasi' }).click(); await p.page.waitForTimeout(1500);
    if (await dialog.count()) console.info('topup masih terbuka:', await dialog.locator('[aria-invalid=true], .ce-field-error, [role=alert]').allInnerTexts(), await p.page.locator('.ce-toast').allInnerTexts());
    await dialog.waitFor({ state: 'detached' });
    await p.noToast();
    await p.shot('menunggu', p.page.locator('.ce-inline-notice').first());
    const [deposit] = await api('GET', '/driver/deposits?limit=1', driver.token);
    await api('POST', '/admin/finance/deposits/' + deposit.id + '/review', finance.token, { decision: 'APPROVE' }).catch(async (error) => { console.info(error.message); });
    await p.page.reload();
    await p.shot('masuk', p.page.locator('.ce-dw-hero').first());
    await p.button('Top-up').click();
    await p.shot('status', p.page.locator('.ce-list .ce-list-item').first());
    p.save();
  },
  async 'klaim-tf'() {
    const driver = await person(await area(), 'Andi Wijaya', { ...on(10), bankName: 'BRI', bankAccountNumber: '000011112222' });
    for (const [name, minutes] of [['Bu Sari', 120], ['Pak Hadi', 45]]) {
      const order = await makeOrder(driver, name);
      await finishOrder(driver, order, minutesAgo(minutes));
      await db.update(orders).set({ paymentMethod: 'BANK_TRANSFER', paymentStatus: 'VERIFIED' }).where(eq(orders.id, order.id));
      await db.update(payments).set({ method: 'BANK_TRANSFER', claimStatus: 'NOT_CLAIMED' }).where(eq(payments.orderId, order.id));
    }
    const p = await phone('klaim-tf', driver.token, { path: '/beranda' });
    const nav = p.page.locator('nav').getByText('Saldo', { exact: true });
    await p.shot('beranda', nav, { scroll: false });
    await nav.click();
    await p.shot('kartu', p.page.locator('.ce-card', { hasText: 'Klaim Order Transfer' }).locator('.ce-list').first());
    await p.shot('ajukan', p.button('Ajukan Klaim'));
    await p.button('Ajukan Klaim').click();
    const ok = p.page.locator('dialog[open]').getByRole('button', { name: 'Ajukan', exact: true });
    await p.shot('konfirmasi', ok);
    await ok.click();
    await p.page.waitForTimeout(700);
    await p.shot('terkirim');
    await p.noToast();
    await p.button('Klaim TF').click();
    await p.shot('status', p.page.locator('.ce-list .ce-list-item').first());
    const [claim] = await api('GET', '/driver/claims?limit=1', driver.token);
    const [account] = await db.insert(companyAccounts).values({ name: 'BRI Klaim TF Contoh ' + Date.now(), type: 'PASS_THROUGH' }).returning();
    await api('POST', '/admin/finance/claims/' + claim.id + '/review', finance.token, { decision: 'PAY', account_id: account.id, proof: 'data:image/jpeg;base64,' + readFileSync(payout).toString('base64') }).catch((error) => console.info(error.message));
    await p.page.reload(); await p.calm();
    await p.button('Klaim TF').click();
    await p.shot('dibayar', p.page.locator('.ce-list .ce-list-item').first());
    p.save();
  },
  async potongan() {
    const driver = await person(await area(), 'Andi Wijaya', on(10));
    const order = await makeOrder(driver, 'Bu Sari');
    for (const step of ['GOING_TO_PICKUP', 'ARRIVED_PICKUP']) await api('POST', '/driver/orders/' + order.id + '/progress', driver.token, { progress_type: step });
    await api('POST', '/driver/orders/' + order.id + '/progress', driver.token, { progress_type: 'PICKED_UP', pickup_details: { parking_amount: 0, purchases: [{ name: 'Outlet 1 — Warung Bu Ani', amount: 35000, quantity: 3, unit: 'Porsi', place_index: 0 }] } });
    for (const step of ['GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER', 'COMPLETED']) await api('POST', '/driver/orders/' + order.id + '/progress', driver.token, { progress_type: step });
    const p = await phone('potongan', driver.token, { path: '/saldo' });
    const rules = p.page.locator('details.ce-fold-card', { hasText: 'Aturan Potongan Saldo' }).first();
    await p.shot('saldo', rules);
    await rules.locator('summary, button').first().click();
    const items = rules.locator('li');
    await rules.evaluate((node) => node.scrollIntoView({ block: 'start' }));
    await p.page.evaluate(() => window.scrollBy(0, -70));
    const seen = async (name, item) => { await item.evaluate((node) => node.scrollIntoView({ block: 'center' })); await p.shot(name, item, { scroll: false }); };
    for (const [index, name] of ['on-bid', 'off', 'minggu', 'tujuh', 'baru', 'minimal'].entries()) await seen(name, items.nth(index));
    await p.shot('simulasi-tab', p.button('Simulasi'));
    await p.button('Simulasi').click();
    await seen('simulasi', p.page.locator('.ce-dw-close .ce-hero'));
    await p.button('Mutasi').click();
    await seen('mutasi', p.page.locator('.ce-ledger-line').first());
    p.save();
  },
  async masuk() {
    const driver = await person(await area(), 'Andi Wijaya', { username: 'andi' + String(Date.now()).slice(-3) });
    await db.update(drivers).set({ username: null }).where(eq(drivers.username, 'andiwijaya'));
    await db.update(drivers).set({ username: 'andiwijaya' }).where(eq(drivers.id, driver.driverId));
    await db.insert(userPasswords).values({ userId: driver.userId, passwordHash: await hashSecret('awal12345'), mustChange: true });
    const p = await phone('masuk', driver.token, { login: true });
    const id = p.page.locator('input[name=identifier]');
    await p.shot('login', id);
    await id.fill('andiwijaya');
    await p.page.waitForTimeout(600);
    const password = p.page.locator('input[name=password]');
    await password.waitFor({ state: 'visible' });
    await password.fill('awal12345');
    await p.shot('sandi', p.page.locator('button[type=submit]').first(), { also: { kolom: password } });
    await p.page.locator('button[type=submit]').first().click();
    const next = p.page.locator('input[name=new_password]');
    await next.waitFor();
    if (await p.page.locator('input[name=current_password]').count()) await p.page.locator('input[name=current_password]').fill('awal12345');
    await next.fill('jalanterus77'); await p.page.locator('input[name=confirm_password]').fill('jalanterus77');
    await p.shot('ganti', p.button('Simpan Kata Sandi Baru'));
    await p.button('Simpan Kata Sandi Baru').click();
    await p.page.waitForTimeout(2500);
    await p.shot('sesudah');
    await p.page.goto('http://driver.localhost:' + port + '/#/profil');
    await p.calm();
    await p.shot('profil', p.page.getByText('Pengaturan', { exact: true }));
    await p.page.getByText('Pengaturan', { exact: true }).click();
    await p.shot('pengaturan', p.page.getByText('Izin Kamera Dan Lokasi', { exact: true }));
    await p.page.getByText('Izin Kamera Dan Lokasi', { exact: true }).click();
    await p.shot('izin', p.page.getByRole('button', { name: /Aktifkan Kamera/ }));
    await p.page.getByRole('button', { name: /Aktifkan Kamera/ }).click(); await p.page.waitForTimeout(1200);
    await p.page.getByRole('button', { name: /Aktifkan Lokasi/ }).click(); await p.page.waitForTimeout(1200); await p.noToast();
    await p.shot('izin-ok');
    p.save();
  },
  async beranda() {
    const areaId = await area();
    await person(areaId, 'Budi Santoso', on(40)); await person(areaId, 'Slamet Riyadi', on(5));
    const driver = await person(areaId, 'Andi Wijaya', on(20));
    const done = await makeOrder(driver, 'Pak Hadi'); await finishOrder(driver, done, minutesAgo(20));
    await db.update(drivers).set({ staySince: minutesAgo(20) }).where(eq(drivers.id, driver.driverId));
    const admin = await createActor(db, 'OPS_ADMIN', 'Admin Cak Ed');
    await db.insert(driverAnnouncements).values({ title: 'Jaket Wajib Dipakai Saat Absen', body: 'Pastikan jaket Cak Ed terlihat jelas di foto absen.', createdBy: admin.userId });
    const p = await phone('beranda', driver.token);
    const q = (s) => p.page.locator(s).first();
    await p.shot('utama', q('.ce-dh-status'), { also: { saldo: q('.ce-dh-chip'), rating: p.page.locator('.ce-dh-chip').nth(1), lonceng: q('.ce-dh-bell'), order: q('.ce-dh-order'), hari: q('.ce-dh-today'), nav: q('nav.ce-bottom-nav, .ce-bottom-nav') } });
    await q('.ce-dh-bell').click();
    await p.shot('informasi', p.page.locator('dialog[open] .ce-list-item').first());
    await p.page.keyboard.press('Escape');
    const queue = p.page.locator('.ce-dh > section, .ce-dh > .ce-dh-card').last();
    await p.page.evaluate(() => { const host = document.scrollingElement; host.scrollTop = host.scrollHeight; document.querySelectorAll('main, .ce-driver-content').forEach((n) => { n.scrollTop = n.scrollHeight; }); });
    await p.shot('antrian', queue);
    p.save();
  },
  async 'order-baru'() {
    const driver = await person(await area(), 'Andi Wijaya', on(20));
    const p = await phone('order-baru', driver.token);
    const fab = p.page.locator('.ce-bottom-nav a, .ce-bottom-nav button, nav a, nav button').filter({ hasNotText: /Beranda|Riwayat|Saldo|Profil/ }).first();
    await p.shot('beranda', fab, { scroll: false });
    await fab.click();
    await p.calm();
    const field = (name) => p.page.locator('[name="' + name + '"]:visible').first();
    await p.shot('layanan', p.page.locator('.ce-ostep').first());
    await field('customer_whatsapp').fill('081234567890'); await p.page.waitForTimeout(900); await p.page.keyboard.press('Escape');
    await field('customer_name').fill('Bu Sari'); await p.page.keyboard.press('Tab');
    await p.shot('pelanggan', p.page.locator('.ce-ostep', { hasText: 'Nomor WhatsApp Pelanggan' }).first());
    const region = async (name, value) => { await field(name).fill(value); await p.page.waitForTimeout(500); await p.page.getByRole('option', { name: new RegExp('^' + value) }).first().click().catch(() => p.page.keyboard.press('Enter')); };
    await field('destination.address').fill('Perumahan Deltasari Blok C7');
    await region('destination.region_name', 'Sukomulyo');
    const names = await p.page.evaluate(() => [...document.querySelectorAll('.ce-order-form [name]')].filter((n) => n.offsetParent).map((n) => n.name));
    console.info('kolom order baru:', names.join(', '));
    const stop = names.find((n) => /^stop\d+\.address$/.test(n)).split('.')[0];
    await p.shot('tujuan', field('destination.address'));
    await field(stop + '.outlet').fill('Warung Bu Ani').catch(() => undefined); await p.page.waitForTimeout(700); await p.page.keyboard.press('Escape');
    await field(stop + '.address').fill('Jl. Lamongrejo 12');
    if (names.includes(stop + '.region')) await region(stop + '.region', 'Tumenggungan');
    await p.page.keyboard.press('Tab');
    await p.shot('outlet', field(stop + '.address'));
    if (await field('item_description').count()) await field('item_description').fill('2 Nasi Goreng, 1 Es Teh');
    else if (await field('notes').count()) await field('notes').fill('2 Nasi Goreng, 1 Es Teh');
    await p.page.keyboard.press('Tab'); await p.page.waitForTimeout(1200);
    await p.shot('proses', p.button('PROSES ORDER'), { scroll: false, also: { ongkir: p.page.locator('.ce-sticky-stats') } });
    await p.button('PROSES ORDER').click();
    await p.page.waitForTimeout(2500);
    const fresh = p.page.locator('dialog[open]').getByRole('button', { name: /Baru/ });
    if (await fresh.count()) { await fresh.first().click(); await p.page.waitForTimeout(2000); }
    await p.page.evaluate(() => { const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); while (walk.nextNode()) { const node = walk.currentNode; if (/http:\/\/(localhost|127)/.test(node.data)) node.data = 'https://app.caked.id/portal/contoh-link-invoice'; } });
    await p.shot('dibuat', p.button('Buka Order'));
    await p.button('Buka Order').click();
    await p.shot('detail');
    p.save();
  },
  async riwayat() {
    const driver = await person(await area(), 'Andi Wijaya', on(20));
    for (const [index, name] of ['Pak Hadi', 'Mbak Rini', 'Bu Tutik'].entries()) await finishOrder(driver, await makeOrder(driver, name), minutesAgo(60 * (index + 1)));
    await makeOrder(driver, 'Bu Sari');
    const p = await phone('riwayat', driver.token);
    const nav = p.page.locator('nav').getByText('Riwayat', { exact: true });
    await p.shot('beranda', nav, { scroll: false });
    await nav.click();
    const tab = p.page.locator('.ce-tabs button').nth(1);
    await p.shot('aktif', p.page.locator('.ce-order-card').first(), { also: { tab } });
    await tab.click(); await p.page.waitForTimeout(3500);
    await p.shot('selesai', p.page.locator('.ce-order-card').first());
    const filter = p.page.getByText('Filter', { exact: false }).first();
    await p.shot('filter', filter);
    await filter.click();
    await p.shot('filter-buka');
    console.info('filter:', (await p.page.locator('main, .ce-driver-content').first().innerText()).replace(/\n+/g, ' | ').slice(0, 400));
    p.save();
  },
  async profil() {
    const driver = await person(await area(), 'Andi Wijaya', { bankName: 'BRI', bankAccountNumber: '000011112222', addressText: 'Jl. Veteran 8, Lamongan', regionName: 'Tumenggungan' });
    const p = await phone('profil', driver.token, { path: '/profil' });
    const row = (name) => p.page.locator('.ce-tappable-row, .ce-list-item', { hasText: name }).first();
    await p.shot('profil', row('Data Driver'));
    await row('Data Driver').click();
    await p.shot('data', p.button('Ajukan Perubahan'));
    await p.button('Ajukan Perubahan').click();
    const dialog = p.page.locator('dialog[open]');
    await p.calm();
    console.info('isian ubah data:', (await dialog.innerText()).replace(/\n+/g, ' | ').slice(0, 900), await dialog.locator('[name]').evaluateAll((n) => n.map((i) => i.name)));
    const address = dialog.locator('[name=address_text]');
    await address.fill('Jl. Sunan Giri 21, Lamongan');
    await p.shot('ubah', address);
    const send = dialog.locator('button').filter({ hasText: /Kirim|Ajukan/ }).last();
    await p.shot('kirim', send);
    await send.click();
    await p.page.waitForTimeout(1500); await p.noToast();
    await p.shot('menunggu', p.page.locator('.ce-inline-notice').first());
    await p.button('Kembali').first().click(); await p.calm();
    await p.shot('pengaturan', row('Pengaturan'));
    await row('Pengaturan').click();
    await p.shot('resign', p.page.getByText('Resign Dan Refund Saldo', { exact: true }).first());
    await p.page.getByText('Resign Dan Refund Saldo', { exact: true }).first().click();
    await p.shot('resign-isi', p.button('Ajukan Resign Dan Refund Saldo'));
    await p.button('Ajukan Resign Dan Refund Saldo').click();
    await p.shot('resign-form', p.page.locator('dialog[open]').getByRole('button', { name: 'Ajukan', exact: true }));
    p.save();
  },
  async klasemen() {
    const areaId = await area();
    const names = [['Andi Wijaya', 4], ['Budi Santoso', 3], ['Slamet Riyadi', 2]];
    await db.update(drivers).set({ status: 'TRAINING' }).where(like(drivers.driverCode, 'DRE-%'));
    const people = [];
    for (const [name, count] of names) {
      const driver = await person(areaId, name, { ...on(20), bankName: 'BRI', bankAccountNumber: '000011112222' }); people.push(driver);
      for (let i = 0; i < count; i += 1) await finishOrder(driver, await makeOrder(driver, 'Bu Sari'), minutesAgo(40 * (i + 1)));
    }
    const month = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
    await db.delete(driverMonthlyRewards).where(eq(driverMonthlyRewards.month, month));
    await db.insert(driverMonthlyRewards).values({ month, category: 'ORDERS', driverId: people[0].driverId, value: 96, prizeAmount: 100_000, claimExpiresAt: new Date(Date.now() + 5 * 86_400_000) });
    const gacor = await person(areaId, 'Andi Wijaya', { ...on(20), gacorSince: new Date() });
    const p = await phone('klasemen', people[0].token, { path: '/saldo' });
    await p.shot('saldo', p.button('Klasemen Bulanan'), { also: { hadiah: p.button('Hadiah Saya') } });
    await p.button('Klasemen Bulanan').click();
    await p.shot('papan', p.page.locator('.ce-card').first());
    await p.button('Hadiah Saya').click();
    await p.shot('hadiah', p.button('Klaim Hadiah'));
    await p.button('Klaim Hadiah').click();
    const dialog = p.page.locator('dialog[open]');
    await p.shot('klaim', dialog.getByRole('button', { name: 'Kirim Klaim' }), { scroll: false });
    await dialog.getByRole('button', { name: 'Kirim Klaim' }).click();
    await dialog.waitFor({ state: 'detached' }); await p.noToast();
    await p.shot('klaim-ok', p.page.locator('.ce-card').first());
    const g = await phone('klasemen', gacor.token);
    await g.shot('gacor', g.page.locator('.ce-dh-header h1'));
    Object.assign(p.targets, g.targets);
    p.save();
  },
  async izin() {
    const driver = await person(await area(), 'Andi Wijaya', on(20));
    const p = await phone('izin', driver.token, { path: '/profil', camera: surat.video });
    const row = p.page.locator('.ce-tappable-row').filter({ hasText: 'Ajukan Izin Acara Keluarga' });
    await p.shot('profil', row);
    await row.click();
    await p.shot('halaman', p.button('Ajukan Izin'));
    await p.button('Ajukan Izin').click();
    const dialog = p.page.locator('dialog[open]');
    await dialog.getByRole('button', { name: 'Sakit', exact: true }).click();
    await dialog.locator('[name=days]').fill('2');
    await p.shot('alasan', dialog.getByRole('button', { name: 'Sakit', exact: true }), { also: { tanggal: dialog.locator('[name=start_date]') } });
    await p.shot('hari', dialog.locator('[name=days]'));
    await dialog.locator('[name=note]').fill('Demam, perlu istirahat 2 hari');
    await p.shot('keterangan', dialog.locator('[name=note]'));
    const snap = dialog.getByRole('button', { name: 'Ambil Foto' });
    await dialog.getByRole('button', { name: 'Simpan Foto Ini' }).scrollIntoViewIfNeeded(); await p.page.waitForTimeout(1200);
    await p.shot('foto', snap);
    await snap.click(); await p.page.waitForTimeout(500);
    const keep = dialog.getByRole('button', { name: 'Simpan Foto Ini' });
    await p.shot('simpan', keep);
    await keep.click(); await p.page.waitForTimeout(700);
    const send = dialog.getByRole('button', { name: 'Ajukan Izin', exact: true });
    await dialog.locator('.ce-leave-thumb').first().scrollIntoViewIfNeeded();
    await p.shot('ajukan', send, { scroll: false });
    await send.click();
    await dialog.waitFor({ state: 'detached' }); await p.noToast();
    await p.shot('status', p.page.locator('.ce-leave-row').first());
    p.save();
  },
  async masalah() {
    const areaId = await area();
    const driver = await person(areaId, 'Andi Wijaya', on(20));
    await finishOrder(driver, await makeOrder(driver, 'Pak Hadi'), minutesAgo(30));
    await makeOrder(driver, 'Bu Sari');
    const p = await phone('masalah', driver.token);
    await p.page.waitForTimeout(1500);
    await p.context.setOffline(true);
    await p.page.locator('nav').getByText('Riwayat', { exact: true }).click(); await p.page.waitForTimeout(800);
    await p.page.locator('nav').getByText('Beranda', { exact: true }).click(); await p.page.waitForTimeout(1200);
    await p.shot('offline', p.page.getByText(/Tidak Ada Sinyal/).first());
    await p.context.setOffline(false);
    await p.page.goto(base + '/#/profil'); await p.page.reload(); await p.calm();
    const row = (name) => p.page.locator('.ce-tappable-row, .ce-list-item', { hasText: name }).first();
    await p.shot('profil', row('Pengaturan'), { also: { panduan: row('Panduan Dan FAQ') } });
    await row('Pengaturan').click(); await p.calm(); await p.page.evaluate(() => window.scrollTo(0, 0));
    await p.shot('pengaturan', p.page.getByText('Notifikasi Push', { exact: true }).first(), { also: { izin: p.page.getByText('Izin Kamera Dan Lokasi', { exact: true }).first() } });
    await p.page.goto(base + '/#/panduan'); await p.calm();
    await p.shot('panduan', p.page.locator('input').first());
    await p.page.locator('input').first().fill('saldo'); await p.page.waitForTimeout(700);
    await p.shot('cari');
    p.save();
  },
};

/** Proses order per layanan: langkah dan isiannya berbeda, jadi tiap layanan punya video sendiri. */
const SERVICES = {
  'proses-shop': { customer: 'Bu Sari', order: { service_code: 'ED_SHOP', pickup: { address: 'Jl. Basuki Rahmat 40', outlet_name: 'Toko Sumber Rejeki', region_name: 'Tumenggungan' }, item_description: '1 Beras 5 kg, 2 Minyak Goreng' }, steps: [['menuju', 'Mulai Menuju Alamat Toko'], ['tiba', 'Tiba Di Alamat Toko'], ['ambil', 'Pesanan Sudah Diambil'], 'SHOP', ['antar', 'Menuju Customer'], ['sampai', 'Tiba Di Customer'], ['selesai', 'Selesaikan Pesanan']], finish: 'Selesaikan Pesanan' },
  'proses-send': { customer: 'Pak Hadi', order: { service_code: 'ED_SEND', pickup: { address: 'Jl. Veteran 8', region_name: 'Tumenggungan' }, item_description: 'Paket baju' }, steps: [['menuju', 'Mulai Menuju Alamat Ambil'], ['tiba', 'Tiba Di Alamat Ambil'], ['ambil', 'Pesanan Sudah Diambil'], 'SEND', ['antar', 'Menuju Customer'], ['sampai', 'Tiba Di Customer'], ['selesai', 'Selesaikan Pesanan']], finish: 'Selesaikan Pesanan' },
  'proses-bike': { customer: 'Mbak Rini', order: { service_code: 'ED_BIKE', pickup: { address: 'Stasiun Lamongan', region_name: 'Tumenggungan' }, item_description: undefined }, steps: [['menuju', 'Mulai Menuju Alamat Jemput'], ['tiba', 'Tiba Di Alamat Jemput'], ['antar', 'Menuju Alamat Tujuan'], ['selesai', 'Selesai']], finish: 'Selesai' },
  'proses-car': { customer: 'Bu Tutik', order: { service_code: 'ED_CAR', pickup: { address: 'Jl. Lamongrejo 12', region_name: 'Tumenggungan' }, item_description: undefined }, steps: [['menuju', 'Mulai Menuju Alamat Jemput'], ['tiba', 'Tiba Di Alamat Jemput'], ['antar', 'Menuju Alamat Tujuan'], ['selesai', 'Selesai']], finish: 'Selesai' },
  'proses-random': { customer: 'Bu Sari', order: { service_code: 'ED_RANDOM', item_description: 'Bantu angkat galon ke lantai 2' }, steps: [['menuju', 'Mulai Menuju Alamat Lokasi Bantuan'], ['tiba', 'Tiba Di Alamat Lokasi Bantuan'], ['kerja', 'Mulai Mengerjakan'], ['selesai', 'Selesai']], finish: 'Selesai' },
};
for (const [id, plan] of Object.entries(SERVICES)) flows[id] = async () => {
  const driver = await person(await area(plan.order.service_code === 'ED_RANDOM' ? mainArea : ''), 'Andi Wijaya', on(25));
  // Ed-Random dibuat Admin (atau pelanggan) lalu ditugaskan ke driver.
  const order = plan.order.service_code === 'ED_RANDOM'
    ? await api('POST', '/admin/orders', (await createActor(db, 'OPS_ADMIN', 'Admin Cak Ed')).token, { service_code: 'ED_RANDOM', customer_name: plan.customer, customer_whatsapp: uniquePhone(), pickup: { address: 'Perumahan Deltasari Blok C7', region_name: 'Sukomulyo' }, destination: { address: 'Perumahan Deltasari Blok C7', region_name: 'Sukomulyo' }, item_description: plan.order.item_description, driver_id: driver.driverId, payment_method: 'CASH_COD' })
    : await makeOrder(driver, plan.customer, plan.order);
  // Kamera: nota untuk Shop, paket untuk layanan lain.
  const p = await phone(id, driver.token, { camera: { 'proses-shop': notaToko.video, 'proses-send': paketVideo, 'proses-random': galon }[id] ?? rumah });
  const dialog = p.page.locator('dialog[open]');
  await p.shot('beranda', p.button('Lanjutkan Order'));
  await p.button('Lanjutkan Order').click();
  for (const step of plan.steps) {
    if (step === 'SHOP') {
      await dialog.getByLabel(/^Jumlah Item/).first().fill('2');
      await dialog.getByLabel(/^Total Pembelian/).first().fill('108000');
      await dialog.locator('.ce-purchase-line select').first().selectOption('Pcs');
      await p.shot('pembelian', dialog.locator('.ce-purchase-line').first());
      await dialog.locator('[name=goods_count]').fill('3');
      await dialog.getByRole('button', { name: 'Pcs', exact: true }).last().click();
      await p.shot('barang', dialog.locator('.ce-card-section', { hasText: 'Rincian Order' }).last());
      await dialog.getByText('Foto Nota', { exact: true }).first().scrollIntoViewIfNeeded(); await p.page.waitForTimeout(900);
      const snap = dialog.getByRole('button', { name: 'Ambil Foto' });
      await snap.scrollIntoViewIfNeeded(); await p.page.waitForTimeout(800);
      await p.shot('nota', snap); await snap.click();
      const ok = dialog.getByRole('button', { name: 'Pesanan Diambil', exact: true });
      await p.shot('nota-ok', ok, { scroll: false }); await ok.click();
      await dialog.waitFor({ state: 'detached' });
      continue;
    }
    if (step === 'SEND') {
      await dialog.locator('[name=order_count]').fill('1');
      await dialog.getByRole('button', { name: 'Paket', exact: true }).click();
      await dialog.locator('[name=item_description]').fill('Paket baju');
      await dialog.locator('[name=order_count]').scrollIntoViewIfNeeded();
      await p.shot('rincian', dialog.locator('[name=order_count]'));
      const check = dialog.getByRole('button', { name: 'Validasi Barang' });
      await p.shot('validasi', check); await check.click();
      const inner = p.page.locator('dialog[open]').last();
      await p.page.waitForTimeout(900);
      await inner.locator('.ce-dialog-body').evaluate((node) => { node.scrollTop = 0; });
      await p.shot('foto-barang', inner.getByRole('button', { name: 'Ambil Foto Barang' }), { scroll: false });
      await inner.getByRole('button', { name: 'Ambil Foto Barang' }).click();
      await inner.getByRole('button', { name: 'Kecil', exact: true }).click();
      await p.shot('ukuran', inner.getByRole('button', { name: 'Kecil', exact: true }));
      await p.shot('simpan', inner.getByRole('button', { name: 'Simpan Validasi' }), { scroll: false });
      await inner.getByRole('button', { name: 'Simpan Validasi' }).click(); await p.page.waitForTimeout(700);
      const ok = p.page.locator('dialog[open]').last().getByRole('button', { name: 'Pesanan Diambil', exact: true });
      await p.shot('diambil', ok, { scroll: false }); await ok.click();
      await dialog.waitFor({ state: 'detached' });
      continue;
    }
    const [name, label] = step;
    await p.noToast(); await p.shot(name, p.button(label), { scroll: false });
    await p.page.waitForTimeout(3500); await p.button(label).click(); await p.page.waitForTimeout(1200);
  }
  const done = dialog.getByRole('button', { name: plan.finish, exact: true });
  if (id === 'proses-random') {
    const snap = dialog.getByRole('button', { name: 'Ambil Foto' });
    await p.shot('hasil', snap, { scroll: false }); await snap.click();
  }
  if (id === 'proses-shop') {
    // Kamera pertama berisi nota; foto serah terima diambil dari layar kedua dengan kamera paket.
    const q = await phone(id, driver.token, { path: '/order/' + order.id, camera: paketVideo });
    await q.page.waitForTimeout(3500); await q.button(plan.finish).click(); await q.page.waitForTimeout(1200);
    await q.shot('serah', q.page.locator('dialog[open]').getByRole('button', { name: plan.finish }), { scroll: false });
    Object.assign(p.targets, q.targets); await q.context.close();
  } else await p.shot('serah', done, { scroll: false });
  await done.click(); await dialog.waitFor({ state: 'detached' });
  await p.page.waitForTimeout(2600);
  await p.shot('beres');
  const wa = p.button('Kirim Via WhatsApp');
  if (await wa.count()) await p.shot('invoice', wa);
  p.save();
};

const wanted = process.argv.slice(2);
const list = Object.keys(flows).filter((id) => !wanted.length || wanted.includes(id));
let failed = 0;
const run = async (id) => {
  const start = Date.now();
  try { await flows[id](); console.info('OK ' + id + ' ' + Math.round((Date.now() - start) / 1000) + ' dtk'); } catch (error) { failed += 1; await pages[id]?.screenshot({ path: join(process.env.FAIL_DIR ?? tmp, 'gagal-' + id + '.png') }).catch(() => undefined); console.error('GAGAL ' + id + ': ' + String(error.stack ?? error).split('\n').slice(0, 9).join('\n')); }
};
// Klasemen mengubah status semua driver uji, jadi jalan terakhir sendirian; sisanya bersamaan.
const queue = list.filter((id) => id !== 'klasemen');
await Promise.all(Array.from({ length: 4 }, async () => { while (queue.length) await run(queue.shift()); }));
if (list.includes('klasemen')) await run('klasemen');
for (const browser of Object.values(browsers)) await (await browser).close();
await app.close();
await client.end();
process.exit(failed ? 1 : 0);
