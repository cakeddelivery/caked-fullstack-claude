/**
 * Browser test of the PIN ("Verifikasi Tambahan") for Admin Keuangan, HRD, Admin OPS, Owner and a Driver, on a throwaway _auth_test
 * database (Playwright is not a project dependency, see admin-smoke.mjs). Everyone signs in with a real session and refresh cookie.
 *
 *   npm run build
 *   TEST_DATABASE_URL=postgres://.../xxx_auth_test npx tsx scripts/verification-smoke.mjs
 *
 * What has to hold (Cak Ed, 22 Des 2026): no screen asks for the PIN by itself; the action that needs it opens one popup on top of the screen
 * and then goes on by itself, once; closing the popup sends nothing and loses nothing; one PIN covers the rest of the day; changing the
 * email, password, Google link or PIN needs one from the last 10 minutes. The last part keeps three screens open at once and checks that
 * whatever waits for a decision shows, and leaves, on all of them within seconds and without a reload. SMOKE_SCREENSHOTS=<dir> saves pictures, SMOKE_THEME=dark uses the dark mode.
 */
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { driverRefundRequests, drivers, sessions, userPasswords, users } from '../src/db/schema.js';
import { hashSecret } from '../src/shared/security.js';
import { businessDate } from '../src/shared/time.js';
import { authHeader, createActor, createArea, createDriver, issueSession, prepareDatabase, requireTestDatabase, testConfig, tinyJpeg, uniquePhone } from '../tests/helpers.js';

const databaseUrl = requireTestDatabase();
if (!databaseUrl) throw new Error('TEST_DATABASE_URL (a database whose name ends in _auth_test) is required.');
const port = Number(process.env.VERIFICATION_PORT ?? 3084);
const base = 'http://127.0.0.1:' + port;
const shots = process.env.SMOKE_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE ?? 'playwright');

const PIN = '482913';
const NEW_PIN = '735164';
const PASSWORD = 'kata-sandi-panjang1';
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };

const resources = createDatabase(databaseUrl);
await prepareDatabase(resources.db);
const app = await buildApp({ ...testConfig(databaseUrl, mkdtempSync(join(tmpdir(), 'cak-ed-pin-')), port), accessTtlSeconds: 1800 });
await app.listen({ host: '127.0.0.1', port });
const areaId = await createArea(resources.db, 'PIN');

const failures = [];
let where = 'awal';
const fail = (what) => { failures.push(where + ': ' + what); console.error('GAGAL ' + where + ' -> ' + what); };
const check = (ok, what) => { if (!ok) fail(what); };
const api = async (method, path, token, payload) => {
  const response = await fetch(base + '/api/v1' + path, { method, headers: { ...authHeader(token), ...(payload ? { 'content-type': 'application/json', 'idempotency-key': 'pin-' + randomUUID() } : {}) }, ...(payload ? { body: JSON.stringify(payload) } : {}) });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) fail(method + ' ' + path + ' -> ' + response.status + ' ' + JSON.stringify(body.error ?? body).slice(0, 160));
  return body.data;
};

/** Gives an account an email and a password, and a PIN unless the test is about making the first one. */
async function account(userId, { pin = true } = {}) {
  const email = 'pin-' + randomUUID() + '@example.com';
  await resources.db.update(users).set({ email }).where(eq(users.id, userId));
  await resources.db.insert(userPasswords).values({ userId, passwordHash: await hashSecret(PASSWORD) });
  if (pin) await api('PUT', '/auth/step-up-pin', await issueSession(resources.db, userId, { elevated: true }), { new_pin: PIN });
  return { userId, email };
}
const staff = async (role, options) => account((await createActor(resources.db, role, role + ' PIN')).userId, options);

const browser = await chromium.launch();
let openPage = null;
/** Signs in for real (password, then the refresh cookie on every page load) and opens the portal on this screen size. */
async function signIn(who, viewport) {
  const response = await fetch(base + '/api/v1/auth/password/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ identifier: who.email, password: PASSWORD, device: { name: 'Peramban uji', platform: 'web' } }) });
  if (!response.ok) throw new Error('tidak bisa masuk: ' + response.status + ' ' + await response.text());
  const sessionId = (await response.json()).data.session.session_id;
  const context = await browser.newContext({ viewport, deviceScaleFactor: shots ? 2 : 1 });
  await context.addCookies(response.headers.getSetCookie().map((cookie) => { const [pair] = cookie.split(';'); const cut = pair.indexOf('='); return { name: pair.slice(0, cut), value: pair.slice(cut + 1), url: base + (pair.startsWith('ce_rt=') ? '/api/v1/auth' : '') }; }));
  if (process.env.SMOKE_THEME === 'dark') await context.addInitScript(() => { localStorage.setItem('ce:theme', 'dark'); });
  const page = openPage = await context.newPage();
  const refusals = [];
  page.on('pageerror', (error) => fail('error script: ' + error.message));
  page.on('console', (message) => { if (message.type() === 'error' && !/favicon|Failed to load resource/.test(message.text())) fail('console error: ' + message.text()); });
  page.on('response', async (answer) => {
    if (!answer.url().includes('/api/') || answer.status() < 400) return;
    const code = await answer.json().then((body) => body.error?.code, () => undefined);
    const line = answer.request().method() + ' ' + answer.url().replace(base + '/api/v1/', '') + ' ' + code;
    // The refusal is how the portal learns that this action needs the PIN; a wrong PIN is typed on purpose. Everything else is a fault.
    if (code === 'ELEVATION_REQUIRED' || code === 'PIN_INVALID') refusals.push(line); else fail(answer.status() + ' ' + line);
  });
  return { page, context, sessionId, refusals };
}

const settle = async (page) => {
  await page.waitForTimeout(200);
  await page.waitForFunction(() => !document.querySelector('.ce-skeleton'), undefined, { timeout: 10_000 }).catch(() => undefined);
};
const open = async (page, route) => { await page.goto(base + '/#' + route); await settle(page); };
const shot = async (page, name) => { if (!shots) return; await page.waitForTimeout(450); await page.screenshot({ path: join(shots, (process.env.SMOKE_THEME === 'dark' ? 'gelap-' : '') + name + '.png') }); };
const seen = (locator, timeout = 8_000) => locator.first().waitFor({ state: 'visible', timeout }).then(() => true, () => false);
const gone = (locator, timeout = 8_000) => locator.first().waitFor({ state: 'hidden', timeout }).then(() => true, () => false);
const popup = (page) => page.locator('dialog.ce-step-up-popup[open]');
const press = (page, name) => page.locator('dialog[open]').last().getByRole('button', { name, exact: true }).click();
const noPopup = async (page, what) => { await page.waitForTimeout(400); check(await popup(page).count() === 0, what); };
/** Types the PIN in the popup without clicking the field first: it must already have the focus. */
async function typePin(page, pin) {
  await page.keyboard.type(pin);
  check(await popup(page).locator('input[name="step_up_pin"]').inputValue() === pin, 'isian PIN tidak langsung siap diketik');
  await page.keyboard.press('Enter');
}
const later = (sessionId, minutes) => resources.db.transaction(async (tx) => {
  const [row] = await tx.select().from(sessions).where(eq(sessions.id, sessionId));
  await tx.update(sessions).set({ elevatedUntil: new Date(row.elevatedUntil.getTime() - minutes * 60_000) }).where(eq(sessions.id, sessionId));
});
// A real picture: the portal makes photos smaller before sending them, so a made-up file is refused.
const photoOf = async (page) => ({ name: 'bukti.jpg', mimeType: 'image/jpeg', buffer: await page.screenshot({ type: 'jpeg' }) });

try {
  // ---- Admin Keuangan on a phone --------------------------------------------------------------
  where = 'Finance (HP)';
  const driver = await createDriver(resources.db, areaId, {});
  const deposit = await api('POST', '/driver/deposits', driver.token, { amount: 150_000, proof: tinyJpeg(3), note: 'TF BCA' });
  const finance = await signIn(await staff('FINANCE_ADMIN'), PHONE);
  await open(finance.page, '/keuangan');
  check(await finance.page.getByText('Verifikasi Sekarang').count() === 0, 'banner PIN masih muncul di Ringkasan Keuangan');
  await shot(finance.page, 'finance-1-ringkasan');
  await open(finance.page, '/keuangan?tab=deposits&open=' + deposit.id);
  check(await seen(finance.page.locator('dialog[open]', { hasText: deposit.deposit_number })), 'top-up tidak terbuka');
  await noPopup(finance.page, 'PIN diminta hanya karena membuka top-up');
  await press(finance.page, 'Verifikasi Rp 150.000');
  await press(finance.page, 'Verifikasi');
  check(await seen(popup(finance.page)), 'popup PIN tidak muncul saat aksi butuh PIN');
  check(await popup(finance.page).getByRole('button', { name: /^Tampilkan/ }).count() === 1, 'tombol mata di isian PIN harus tepat satu');
  await shot(finance.page, 'finance-2-popup-pin');
  await typePin(finance.page, '000000');
  check(await seen(popup(finance.page).getByText('PIN Salah', { exact: false })), 'PIN salah tidak dijelaskan');
  await shot(finance.page, 'finance-3-pin-salah');
  check((await api('GET', '/driver/deposits?limit=1', driver.token))[0].status === 'PENDING_REVIEW', 'top-up berubah padahal PIN salah');
  await typePin(finance.page, PIN);
  check(await seen(finance.page.getByText('Top-up Terverifikasi', { exact: false })), 'top-up tidak lanjut sendiri setelah PIN benar');
  await shot(finance.page, 'finance-4-lanjut-sendiri');
  check(await gone(popup(finance.page)), 'popup PIN tidak tertutup');
  check((await api('GET', '/driver/deposits?limit=1', driver.token))[0].status === 'APPROVED', 'top-up belum disetujui di server');
  check((await resources.db.select().from(drivers).where(eq(drivers.id, driver.driverId)))[0].balanceAmount === 1_150_000, 'saldo driver tidak bertambah tepat satu kali');

  // The same working day, hours later: the next approval does not ask again.
  await later(finance.sessionId, 11 * 60);
  const second = await api('POST', '/driver/deposits', driver.token, { amount: 50_000, proof: tinyJpeg(4), note: 'TF kedua' });
  await open(finance.page, '/keuangan?tab=deposits&open=' + second.id);
  await seen(finance.page.locator('dialog[open]', { hasText: second.deposit_number }));
  await press(finance.page, 'Verifikasi Rp 50.000');
  await press(finance.page, 'Verifikasi');
  check(await seen(finance.page.getByText('Top-up Terverifikasi', { exact: false })), 'top-up kedua tidak selesai');
  check(await popup(finance.page).count() === 0, 'PIN diminta lagi dalam 12 jam');

  // Past the 12 hours it is asked once more. Closing the popup sends nothing and keeps the form with its photo.
  await later(finance.sessionId, 2 * 60);
  const leaving = await createDriver(resources.db, areaId, { balanceAmount: 75_000 });
  const refund = await api('POST', '/driver/refund-requests', leaving.token, { reason: 'Pindah kota' });
  await finance.page.reload();
  await open(finance.page, '/keuangan?tab=refunds&open=' + refund.id);
  await seen(finance.page.locator('dialog[open]', { hasText: refund.request_number }));
  const before = finance.refusals.length;
  await finance.page.locator('dialog[open] input[type="file"]').setInputFiles(await photoOf(finance.page));
  await seen(finance.page.locator('dialog[open] img.ce-photo-preview'));
  await press(finance.page, 'Setujui Dan Nonaktifkan Akun');
  await press(finance.page, 'Setujui');
  check(await seen(popup(finance.page)), 'PIN tidak diminta lagi setelah lewat 12 jam');
  check(finance.refusals.length === before, 'foto bukti terkirim percuma sebelum PIN diminta');
  await popup(finance.page).getByRole('button', { name: 'Tutup' }).click();
  check(await seen(finance.page.getByText('Verifikasi Dibatalkan', { exact: false })), 'batal PIN tidak dijelaskan');
  check(await finance.page.locator('dialog[open] img.ce-photo-preview').isVisible(), 'foto bukti hilang setelah PIN dibatalkan');
  await shot(finance.page, 'finance-5-batal');
  const statusOf = async () => (await resources.db.select().from(driverRefundRequests).where(eq(driverRefundRequests.id, refund.id)))[0].status;
  check(await statusOf() === 'SUBMITTED', 'refund diproses padahal PIN dibatalkan');
  await press(finance.page, 'Setujui Dan Nonaktifkan Akun');
  await press(finance.page, 'Setujui');
  await seen(popup(finance.page));
  await typePin(finance.page, PIN);
  check(await seen(finance.page.getByText('Refund Disetujui', { exact: false })), 'refund tidak lanjut sendiri setelah PIN benar');
  check(await statusOf() === 'APPROVED', 'refund belum disetujui di server');
  await finance.context.close();

  // ---- HRD on a desktop, without a PIN yet ----------------------------------------------------
  where = 'HRD (PIN pertama)';
  const suspended = await createDriver(resources.db, areaId, {});
  const hrd = await signIn(await staff('HRD', { pin: false }), DESKTOP);
  const suspend = async (page, id) => {
    const [{ driverCode }] = await resources.db.select().from(drivers).where(eq(drivers.id, id));
    await open(page, '/driver');
    await page.getByRole('button', { name: /^Aktif/ }).click();
    // On a phone the search box hides behind its icon.
    const search = page.locator('.ce-toolbar-search input');
    if (!await search.isVisible()) await page.locator('.ce-toolbar').getByRole('button', { name: 'Cari' }).click();
    await search.fill(driverCode);
    await page.locator('.ce-data tbody tr', { hasText: driverCode }).getByRole('button', { name: 'Detail' }).click();
    await page.getByRole('button', { name: 'Ubah Status Atau BPJSTK' }).click();
    await page.locator('dialog[open] select[name="status"]').selectOption('SUSPENDED');
    await page.locator('dialog[open] textarea[name="reason"]').fill('Uji penangguhan');
    await press(page, 'Simpan');
  };
  await suspend(hrd.page, suspended.driverId);
  check(await seen(popup(hrd.page).getByText('Belum Ada PIN', { exact: false })), 'staf tanpa PIN tidak diarahkan membuat PIN');
  await shot(hrd.page, 'hrd-1-belum-ada-pin');
  await popup(hrd.page).locator('input[name="step_up_password"]').fill(PASSWORD);
  await popup(hrd.page).getByRole('button', { name: 'Konfirmasi Dengan Kata Sandi' }).click();
  check(await seen(popup(hrd.page).locator('input[name="new_pin"]')), 'form PIN pertama tidak muncul');
  await popup(hrd.page).locator('input[name="new_pin"]').fill(PIN);
  await popup(hrd.page).locator('input[name="confirm_pin"]').fill(PIN);
  await shot(hrd.page, 'hrd-2-buat-pin');
  await popup(hrd.page).getByRole('button', { name: 'Simpan PIN' }).click();
  check(await seen(hrd.page.getByText('Akun Driver Diperbarui', { exact: false })), 'penangguhan tidak lanjut sendiri setelah PIN dibuat');
  check((await resources.db.select().from(drivers).where(eq(drivers.id, suspended.driverId)))[0].status === 'SUSPENDED', 'driver belum ditangguhkan di server');
  await hrd.context.close();

  // ---- Admin OPS on a phone, who forgot the PIN -----------------------------------------------
  where = 'Admin OPS (lupa PIN)';
  const other = await createDriver(resources.db, areaId, {});
  const opsAccount = await staff('OPS_ADMIN');
  const ops = await signIn(opsAccount, PHONE);
  await suspend(ops.page, other.driverId);
  await seen(popup(ops.page).locator('input[name="step_up_pin"]'));
  await popup(ops.page).getByRole('button', { name: 'Lupa PIN?' }).click();
  await seen(popup(ops.page).locator('input[name="step_up_password"]'));
  await shot(ops.page, 'ops-1-lupa-pin');
  await popup(ops.page).locator('input[name="step_up_password"]').fill(PASSWORD);
  await popup(ops.page).getByRole('button', { name: 'Konfirmasi Dengan Kata Sandi' }).click();
  await seen(popup(ops.page).locator('input[name="new_pin"]'));
  await popup(ops.page).locator('input[name="new_pin"]').fill(NEW_PIN);
  await popup(ops.page).locator('input[name="confirm_pin"]').fill(NEW_PIN);
  await popup(ops.page).getByRole('button', { name: 'Simpan PIN' }).click();
  check(await seen(ops.page.getByText('Akun Driver Diperbarui', { exact: false })), 'penangguhan tidak lanjut sendiri setelah PIN diganti');
  const fresh = await issueSession(resources.db, opsAccount.userId);
  const tryPin = async (pin) => (await fetch(base + '/api/v1/auth/step-up-pin/verify', { method: 'POST', headers: { ...authHeader(fresh), 'content-type': 'application/json' }, body: JSON.stringify({ pin }) })).status;
  check(await tryPin(PIN) !== 200, 'PIN lama masih berlaku setelah diganti');
  check(await tryPin(NEW_PIN) === 200, 'PIN baru tidak berlaku');
  await ops.context.close();

  // ---- Owner on a desktop ---------------------------------------------------------------------
  where = 'Owner';
  const owner = await signIn(await staff('OWNER'), DESKTOP);
  await open(owner.page, '/akses-owner?tab=access');
  const form = owner.page.locator('form.rbac-form').first();
  check(await seen(form), 'halaman Peran Dan Persetujuan Akses tidak terbuka');
  await noPopup(owner.page, 'PIN diminta hanya karena membuka halaman akses');
  check(await form.locator('input[name="staff-name"]').isEnabled(), 'formulir akses terkunci sebelum PIN dimasukkan');
  await shot(owner.page, 'owner-1-akses');
  const newcomer = 'Staf Baru ' + randomUUID().slice(0, 8);
  await form.locator('input[name="staff-name"]').fill(newcomer);
  await form.locator('input[name="staff-phone"]').fill(uniquePhone());
  await form.locator('input[name="staff-email"]').fill('baru-' + randomUUID() + '@example.com');
  await form.getByRole('button', { name: 'Buat Akun' }).click();
  check(await seen(popup(owner.page)), 'popup PIN tidak muncul saat membuat akun staf');
  await shot(owner.page, 'owner-2-popup');
  await typePin(owner.page, PIN);
  check(await seen(owner.page.getByText('Berhasil Dibuat Sebagai', { exact: false })), 'akun staf tidak lanjut dibuat setelah PIN benar');
  check((await resources.db.select().from(users).where(eq(users.displayName, newcomer))).length === 1, 'akun staf harus dibuat tepat satu kali');

  // A changed sign-in email minutes after the PIN goes straight through; hours later it asks for the PIN again, ordinary work does not.
  const changeEmail = async (page) => {
    await page.getByRole('button', { name: /Email Login/ }).click();
    const email = 'ganti-' + randomUUID() + '@example.com';
    await page.locator('input[name="email"]').fill(email);
    await page.getByRole('button', { name: /Simpan (Perubahan|Email)/ }).click();
    return email;
  };
  const emailOf = async (email) => (await resources.db.select().from(users).where(eq(users.email, email))).length === 1;
  const settings = async (page, route) => { await open(page, route); await page.getByRole('button', { name: /^Pengaturan/ }).last().click(); };
  await settings(owner.page, '/profil');
  const soon = await changeEmail(owner.page);
  check(await seen(owner.page.getByText('Email Login Tersimpan', { exact: false })), 'email tidak tersimpan tepat setelah PIN');
  check(await emailOf(soon), 'email belum berubah di server');
  await later(owner.sessionId, 3 * 60);
  await open(owner.page, '/dashboard');
  await settings(owner.page, '/profil');
  const late = await changeEmail(owner.page);
  check(await seen(popup(owner.page).getByText('Paling Lama 10 Menit', { exact: false })), 'ganti email berjam-jam setelah PIN tidak meminta PIN baru');
  await shot(owner.page, 'owner-3-ganti-email');
  check(!(await emailOf(late)), 'email berubah tanpa PIN baru');
  await typePin(owner.page, PIN);
  for (let left = 20; left && !(await emailOf(late)); left -= 1) await owner.page.waitForTimeout(200);
  check(await emailOf(late), 'email tidak lanjut tersimpan setelah PIN benar');
  await owner.context.close();

  // ---- A Driver, whose portal never asked for a PIN before ------------------------------------
  where = 'Driver';
  const rider = await createDriver(resources.db, areaId, {});
  const riderUi = await signIn(await account(rider.userId), PHONE);
  await settings(riderUi.page, '/profil');
  const riderEmail = await changeEmail(riderUi.page);
  check(await seen(popup(riderUi.page)), 'popup PIN tidak muncul di portal Driver');
  await shot(riderUi.page, 'driver-1-popup');
  await typePin(riderUi.page, PIN);
  check(await seen(riderUi.page.getByText('Email Login Tersimpan', { exact: false })), 'email driver tidak lanjut tersimpan');
  check(await emailOf(riderEmail), 'email driver belum berubah di server');
  await riderUi.context.close();

  // ---- What waits shows at once, on every screen that is open ---------------------------------
  where = 'Antrean langsung';
  const SOON = 5_000; // The fallback timers are 20 and 60 seconds, so anything within this came from the live signal.
  const ownerPhone = await signIn(await staff('OWNER'), PHONE);
  const hrdDesk = await signIn(await staff('HRD'), DESKTOP);
  const financeDesk = await signIn(await staff('FINANCE_ADMIN'), DESKTOP);
  await open(ownerPhone.page, '/keuangan?tab=deposits');
  await open(hrdDesk.page, '/dashboard');
  await open(financeDesk.page, '/keuangan?tab=summary');
  const sender = await createDriver(resources.db, areaId, {});
  const senderName = 'Pengirim ' + randomUUID().slice(0, 6);
  await resources.db.update(users).set({ displayName: senderName }).where(eq(users.id, sender.userId));
  /** The number on a menu, a tab or a button; nothing there means zero. */
  // Read in one step: a count that drops to zero is removed, possibly between "is it there" and "what does it say".
  const numberOn = async (node) => { const [mark] = await node.locator('.ce-menu-count, .ce-nav-mark.has-count').allTextContents(); return mark === undefined ? 0 : Number(mark.replace('+', '')); };
  const becomes = async (what, node, wanted) => {
    let now = -1;
    for (const end = Date.now() + SOON; Date.now() < end;) { now = await numberOn(node); if (now === wanted) return; await node.page().waitForTimeout(100); }
    fail(what + ': angka ' + now + ', seharusnya ' + wanted + ' dalam ' + SOON / 1000 + ' detik');
  };
  const verifyTab = ownerPhone.page.locator('.ce-bottom-nav-admin .ce-nav-item', { hasText: 'Verifikasi' });
  const phoneMenu = ownerPhone.page.locator('.ce-pdrawer-btn');
  const driverRail = hrdDesk.page.locator('.ce-rail-item[aria-label="Driver"]');
  const moneyRail = financeDesk.page.locator('.ce-rail-item[aria-label="Keuangan"]');
  const depositMenu = financeDesk.page.locator('.ce-sidebar-item', { hasText: 'Top-up Saldo' });
  const queueCard = financeDesk.page.locator('.ce-card', { hasText: 'Antrean Verifikasi' }).last();
  await ownerPhone.page.waitForTimeout(1_000);
  const start = { tab: await numberOn(verifyTab), menu: await numberOn(phoneMenu), driver: await numberOn(driverRail), money: await numberOn(moneyRail), deposits: await numberOn(depositMenu) };
  const izinAlert = hrdDesk.page.locator('.ce-alert', { hasText: 'izin driver menunggu' });
  const izinBefore = parseInt((await izinAlert.allInnerTexts())[0] ?? '0', 10);

  const topUp = await api('POST', '/driver/deposits', sender.token, { amount: 90_000, proof: tinyJpeg(5), note: 'TF antrean' });
  await becomes('tab Verifikasi Owner setelah top-up masuk', verifyTab, start.tab + 1);
  await becomes('grup Keuangan Finance setelah top-up masuk', moneyRail, start.money + 1);
  await becomes('menu top-up Finance setelah top-up masuk', depositMenu, start.deposits + 1);
  const topUpRow = ownerPhone.page.locator('.ce-hub-panel', { hasText: topUp.deposit_number });
  check(await seen(topUpRow, SOON), 'top-up baru tidak muncul di daftar Owner tanpa muat ulang');
  check(await seen(queueCard.getByText(senderName, { exact: false }), SOON), 'top-up baru tidak muncul di kartu Antrean Verifikasi Finance');
  await shot(ownerPhone.page, 'antrean-1-owner-topup');
  await shot(financeDesk.page, 'antrean-2-finance-ringkasan');

  // Two days: a single day is refused (LEAVE_NOT_NEEDED) until this week's free day off is used, which is always so on a Monday.
  const leave = await api('POST', '/driver/leaves', sender.token, { reason: 'SAKIT', start_date: businessDate(), days: 2, note: 'Demam tinggi', photos: [tinyJpeg(6)] });
  await becomes('tombol menu Owner setelah izin masuk', phoneMenu, start.menu + 1);
  await becomes('grup Driver HRD setelah izin masuk', driverRail, start.driver + 1);
  check(await seen(izinAlert.filter({ hasText: (izinBefore + 1) + ' izin' }), SOON), 'izin baru tidak muncul di Perlu Perhatian HRD');
  await shot(hrdDesk.page, 'antrean-3-hrd-dashboard');
  await driverRail.click();
  await seen(hrdDesk.page.locator('.ce-sidebar-item', { hasText: 'Izin Driver' }));
  check(await numberOn(hrdDesk.page.locator('.ce-sidebar-item', { hasText: 'Izin Driver' })) > 0, 'angka izin tidak ada di menu Izin Driver HRD');
  await shot(hrdDesk.page, 'antrean-4-hrd-menu');
  await phoneMenu.click();
  await ownerPhone.page.locator('.ce-pdrawer-gh', { hasText: 'Driver' }).click();
  const izinRow = ownerPhone.page.locator('.ce-pdrawer-row', { hasText: 'Izin Driver' });
  if (!await izinRow.count()) await ownerPhone.page.locator('.ce-pdrawer-gh', { hasText: 'Driver' }).click();
  check(await seen(izinRow) && await numberOn(izinRow) > 0, 'angka izin tidak ada di menu HP Owner');
  await shot(ownerPhone.page, 'antrean-5-owner-menu-hp');
  await ownerPhone.page.locator('.ce-pdrawer-head button').click();

  // One of them decides: it leaves the other screens too.
  const approver = await issueSession(resources.db, (await createActor(resources.db, 'FINANCE_ADMIN', 'Finance Lain')).userId, { elevated: true });
  await api('POST', '/admin/finance/deposits/' + topUp.id + '/review', approver, { decision: 'APPROVE' });
  await becomes('tab Verifikasi Owner setelah top-up disetujui orang lain', verifyTab, start.tab);
  await becomes('grup Keuangan Finance setelah top-up disetujui orang lain', moneyRail, start.money);
  check(await gone(topUpRow, SOON), 'top-up yang sudah disetujui masih ada di daftar menunggu Owner');
  await api('POST', '/admin/driver-leaves/' + leave.id + '/review', approver, { decision: 'REJECT', note: 'Uji antrean' });
  await becomes('tombol menu Owner setelah izin diputuskan orang lain', phoneMenu, start.menu);
  await becomes('grup Driver HRD setelah izin diputuskan orang lain', driverRail, start.driver);
  await shot(ownerPhone.page, 'antrean-6-owner-selesai');
  for (const screen of [ownerPhone, hrdDesk, financeDesk]) await screen.context.close();
} catch (error) {
  fail(error instanceof Error ? error.message.split('\n')[0] : String(error));
  if (openPage) await shot(openPage, 'gagal');
} finally {
  await browser.close();
  await app.close();
  await resources.client.end();
}

if (failures.length) { console.error('\n' + failures.length + ' kegagalan.'); process.exit(1); }
console.log('Verifikasi: semua alur PIN dan antrean langsung lolos.');
