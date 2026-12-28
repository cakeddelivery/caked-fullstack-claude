/**
 * Browser smoke test for the Admin/Owner portal: signs in as an Owner against a throwaway _auth_test database, opens
 * every menu page on desktop and the main pages on a phone-sized screen, and fails on a page that shows an error state,
 * an uncaught script error, a failed API call, or sideways scrolling. It also opens the Laba Rugi component drawer.
 *
 *   npm run build
 *   TEST_DATABASE_URL=postgres://.../xxx_auth_test npm run smoke:admin
 *
 * Playwright is not a project dependency; point PLAYWRIGHT_MODULE at an install (default: the `playwright` package
 * resolved from NODE_PATH or node_modules). SMOKE_SCREENSHOTS=<dir> saves one screenshot per page.
 */
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { createActor, prepareDatabase, requireTestDatabase, testConfig } from '../tests/helpers.js';
import { businessDate } from '../src/shared/time.js';
import { operatingExpenses } from '../src/db/schema.js';

const databaseUrl = requireTestDatabase();
if (!databaseUrl) throw new Error('TEST_DATABASE_URL (a database whose name ends in _auth_test) is required.');
// Rel + panel (Cak Ed, 15 Des 2026): a menu sits in the panel of its group; press the group's rail button, the way a person would.
async function reveal(item) {
  await item.evaluate((node) => {
    const group = node.closest('.ce-sidebar-group');
    const label = group instanceof HTMLElement ? group.dataset.group : node.classList.contains('ce-sidebar-direct') ? node.querySelector('span')?.textContent?.trim() : undefined;
    if (!label || (group && group.classList.contains('is-panel'))) return;
    const rail = Array.from(document.querySelectorAll('.ce-rail-item')).find((button) => button.getAttribute('aria-label') === label);
    if (rail instanceof HTMLElement) rail.click();
  }).catch(() => {});
  await item.page().waitForTimeout(350);
}

const port = Number(process.env.SMOKE_PORT ?? 3078);
// 127.0.0.1 is not the configured customer host (localhost), so the server serves the portal app instead of the marketplace.
const base = 'http://127.0.0.1:' + port;
const shots = process.env.SMOKE_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE ?? 'playwright');

const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-smoke-'));
const resources = createDatabase(databaseUrl);
await prepareDatabase(resources.db);
await resources.db.insert(operatingExpenses).values({ category: 'Listrik & Air', amount: 30000, expenseDate: businessDate(), description: 'Data uji smoke' });
const owner = await createActor(resources.db, 'OWNER', 'Owner Smoke');
const roleActors = { ops: await createActor(resources.db, 'OPS_ADMIN', 'Ops Smoke'), hrd: await createActor(resources.db, 'HRD', 'HRD Smoke'), finance: await createActor(resources.db, 'FINANCE_ADMIN', 'Finance Smoke') };
const app = await buildApp(testConfig(databaseUrl, storageDir, port));
await app.listen({ host: '127.0.0.1', port });

const failures = [];
const fail = (where, what) => { failures.push(where + ': ' + what); console.error('GAGAL ' + where + ' -> ' + what); };

const browser = await chromium.launch();
async function openPortal(viewport, actor = owner) {
  const context = await browser.newContext({ viewport });
  await context.addCookies([{ name: 'ce_s', value: '1', url: base }]);
  if (process.env.SMOKE_THEME === 'dark') await context.addInitScript(() => { localStorage.setItem('ce:theme', 'dark'); });
  const page = await context.newPage();
  // The access token lives only in page memory and is renewed from an httpOnly cookie, so the harness answers that
  // renewal with a session it issued directly; every other request reaches the real server.
  await page.route('**/api/v1/auth/refresh', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: { session: { access_token: actor.token, expires_at: new Date(Date.now() + 50 * 60_000).toISOString() } }, meta: {} }) }));
  let where = 'awal';
  page.on('pageerror', (error) => fail(where, 'error script: ' + error.message));
  page.on('console', (message) => { if (message.type() === 'error' && !/favicon|Failed to load resource/.test(message.text())) fail(where, 'console error: ' + message.text()); });
  page.on('response', (response) => { if (response.url().includes('/api/') && response.status() >= 400 && !response.url().endsWith('/auth/refresh')) fail(where, response.status() + ' ' + response.request().method() + ' ' + response.url().replace(base, '')); });
  return { context, page, at: (name) => { where = name; } };
}

async function settle(page) {
  // No 'networkidle' wait: since the realtime stream (SSE) is always open the page is never network-idle.
  await page.waitForTimeout(150);
  await page.waitForFunction(() => !document.querySelector('.ce-skeleton'), undefined, { timeout: 10_000 }).catch(() => undefined);
  // Content rises a few pixels as it enters (ce-content-in), so positions are read only once the entry motion has ended.
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getComputedTiming().endTime === Infinity), undefined, { timeout: 10_000 }).catch(() => undefined);
}

async function checkPage(page, name, mobile) {
  await settle(page);
  const state = await page.evaluate(() => ({
    errorState: Array.from(document.querySelectorAll('.ce-empty-error')).map((node) => node.textContent?.trim().slice(0, 120) ?? ''),
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    blank: (document.querySelector('#app')?.textContent ?? '').trim().length < 20,
    // Tombol, tautan, dan isian yang terlihat tetapi tanpa nama untuk pembaca layar (teks, aria-label, title, label, atau placeholder).
    unnamed: Array.from(document.querySelectorAll('button, a[href], [role="button"], input:not([type="hidden"]), select, textarea')).filter((node) => {
      const box = node.getBoundingClientRect();
      if (!box.width || !box.height || getComputedStyle(node).visibility === 'hidden') return false;
      const labelled = node.getAttribute('aria-label') || node.getAttribute('aria-labelledby') || node.getAttribute('title');
      const text = (node.textContent ?? '').trim();
      const imgAlt = node.querySelector('img[alt]:not([alt=""])') || node.querySelector('svg[aria-label]');
      const label = node.labels && node.labels.length ? Array.from(node.labels).map((item) => item.textContent).join('').trim() : '';
      const placeholder = node.getAttribute('placeholder');
      return !(labelled || text || imgAlt || label || placeholder);
    }).slice(0, 5).map((node) => node.outerHTML.replace(/\s+/g, ' ').slice(0, 140)),
  }));
  if (state.errorState.length) fail(name, 'halaman menampilkan error: ' + state.errorState.join(' | '));
  if (state.blank) fail(name, 'halaman kosong');
  if (state.unnamed.length) fail(name, 'kontrol tanpa nama untuk pembaca layar: ' + state.unnamed.join(' | '));
  if (mobile && state.overflow > 1) fail(name, 'layar HP bergeser ke samping (' + state.overflow + 'px)');
  if (shots) await page.waitForTimeout(450);
  if (shots) await page.screenshot({ path: join(shots, (mobile ? 'hp-' : 'desktop-') + name.replace(/\W+/g, '_') + '.png'), fullPage: true });
}

/**
 * Cak Ed, 22 Des 2026: every page starts the same way. The title is the name of the menu that was opened, at one fixed
 * position; the back button is an icon beside the title, only on a page opened from another page, never on the first page of a menu.
 */
const innerPages = [{ path: '/driver/klasemen/2026-12', title: 'Klasemen Desember 2026', parent: '#/driver/klasemen' }, { path: '/panduan/mulai', title: 'Mengenal Portal Admin', parent: '#/panduan' }];
/** Omset > one day opens a drawer: a page inside the menu, so it has the back icon beside its title and no X. */
async function checkDrawerHead(page, name) {
  await page.goto(base + '/#/laporan?tab=omset');
  await settle(page);
  await page.locator('.ce-dayrow:not(.ce-dayrow-head)').first().click().catch(() => fail(name, 'baris Rincian Per Hari tidak bisa dibuka'));
  await settle(page);
  const head = await page.evaluate(() => {
    const dialog = document.querySelector('dialog[open]');
    const middle = (node) => { const box = node.getBoundingClientRect(); return { y: Math.round(box.top + box.height / 2), left: Math.round(box.left), right: Math.round(box.right) }; };
    const back = dialog?.querySelector('.ce-dialog-back'); const title = dialog?.querySelector('h2');
    return dialog && back && title ? { title: title.textContent, text: (back.textContent ?? '').trim(), back: middle(back), heading: middle(title), close: dialog.querySelectorAll('[aria-label="Tutup"]').length } : null;
  });
  if (!head) { fail(name, 'rincian harian tanpa tombol kembali'); return; }
  if (head.title !== 'Omset Harian') fail(name, 'judul rincian "' + head.title + '"');
  if (head.text || head.close) fail(name, 'tombol kembali harus ikon saja, tanpa tombol X');
  if (Math.abs(head.back.y - head.heading.y) > 3 || head.heading.left < head.back.right || head.heading.left - head.back.right > 16) fail(name, 'judul tidak berdampingan dengan tombol kembali');
  await page.locator('dialog[open] .ce-dialog-back').click();
  if (await page.locator('dialog[open]').count()) await page.waitForTimeout(500);
  if (await page.locator('dialog[open]').count()) fail(name, 'tombol kembali tidak menutup rincian');
}
const headTops = new Map();
async function checkHead(page, name, mobile, { title = name, inner = false } = {}) {
  const head = await page.evaluate(() => {
    const shown = (node) => { const box = node.getBoundingClientRect(); return box.width > 0 && box.height > 0 && getComputedStyle(node).visibility !== 'hidden' && !node.closest('dialog'); };
    const middle = (box) => Math.round(box.top + window.scrollY + box.height / 2);
    const titles = Array.from(document.querySelectorAll('h1')).filter(shown).map((node) => { const range = document.createRange(); range.selectNodeContents(node); const box = range.getBoundingClientRect(); return { text: (node.textContent ?? '').trim(), left: Math.round(box.left), middle: middle(node.getBoundingClientRect()) }; });
    const backs = Array.from(document.querySelectorAll('button, a')).filter((node) => shown(node) && /^kembali/i.test((node.getAttribute('aria-label') ?? node.textContent ?? '').trim())).map((node) => ({ text: (node.textContent ?? '').trim(), right: Math.round(node.getBoundingClientRect().right), middle: middle(node.getBoundingClientRect()) }));
    return { titles, backs };
  });
  if (head.titles.length !== 1) { fail(name, 'judul halaman harus satu, ada ' + head.titles.length + ' (' + head.titles.map((item) => item.text).join(' | ') + ')'); return; }
  const [heading] = head.titles;
  if (title !== null && heading.text !== title) fail(name, 'judul halaman "' + heading.text + '" tidak sama dengan "' + title + '"');
  if (!inner && head.backs.length) fail(name, 'tombol kembali tampil di halaman awal menu');
  if (inner) {
    if (head.backs.length !== 1) { fail(name, 'halaman dalam harus punya satu tombol kembali, ada ' + head.backs.length); return; }
    const [back] = head.backs;
    if (back.text) fail(name, 'tombol kembali bertulisan "' + back.text + '", seharusnya ikon saja');
    if (Math.abs(back.middle - heading.middle) > 3 || heading.left < back.right || heading.left - back.right > 16) fail(name, 'judul tidak berdampingan dengan tombol kembali');
  }
  const key = mobile ? 'hp' : 'desktop';
  if (!headTops.has(key)) headTops.set(key, heading.middle);
  if (Math.abs(headTops.get(key) - heading.middle) > 2) fail(name, 'posisi judul ' + heading.middle + 'px, halaman lain ' + headTops.get(key) + 'px');
}

try {
  // Desktop: every sidebar entry the Owner can see.
  const desktop = await openPortal({ width: 1280, height: 800 });
  desktop.at('masuk');
  await desktop.page.goto(base + '/#/dashboard');
  await settle(desktop.page);
  await desktop.page.waitForSelector('.ce-rail-item', { timeout: 15_000 }).catch(() => fail('masuk', 'menu samping Admin tidak muncul (login gagal?)'));
  if (!(await desktop.page.$('.ce-sidebar-item'))) console.error('Isi halaman: ' + ((await desktop.page.textContent('body')) ?? '').trim().replace(/\s+/g, ' ').slice(0, 300));
  // Only the name: a menu may also carry the number of items that wait for a decision.
  const labels = await desktop.page.$$eval('.ce-sidebar-item > span', (nodes) => nodes.map((node) => node.textContent?.trim() ?? ''));
  console.info('Menu Admin: ' + labels.length + ' halaman');
  if (labels.length < 10) fail('masuk', 'menu terlalu sedikit (' + labels.length + ')');
  for (const label of labels) {
    desktop.at(label);
    // A group opens when its heading is pressed (the group of the current page is already open).
    const item = desktop.page.locator('.ce-sidebar-item').filter({ has: desktop.page.getByText(label, { exact: true }) }).first();
    // Dashboard (a group of one menu) has no panel: its rail button opens the page.
    if (await item.evaluate((node) => node.classList.contains('ce-sidebar-direct'))) {
      await desktop.page.locator('.ce-rail-item[aria-label="' + label + '"]').click({ timeout: 5_000 }).catch((error) => fail(label, 'tombol rel tidak bisa diklik: ' + String(error.message).split('\n')[0]));
      await checkPage(desktop.page, label, false);
      await checkHead(desktop.page, label, false, { title: null });
      continue;
    }
    await reveal(item);
    if (!(await item.isVisible())) fail(label, 'menu tersembunyi di sidebar');
    await item.click({ timeout: 5_000 }).catch((error) => fail(label, 'menu tidak bisa diklik: ' + String(error.message).split('\n')[0]));
    await checkPage(desktop.page, label, false);
    await checkHead(desktop.page, label, false);
  }

  // Rel + panel (Cak Ed, 15 Des 2026): the rail lists the groups; pressing one shows only its menus in the panel beside it.
  desktop.at('Grup sidebar');
  await desktop.page.goto(base + '/#/dashboard');
  await settle(desktop.page);
  const railNames = await desktop.page.$$eval('.ce-rail-item', (nodes) => nodes.map((node) => node.getAttribute('aria-label') ?? ''));
  for (const name of ['Dashboard', 'Order', 'Driver', 'Mitra', 'Keuangan', 'Laporan', 'Tim', 'Pengaturan']) if (!railNames.includes(name)) fail('Grup sidebar', 'grup "' + name + '" tidak ada di rel (' + railNames.join(', ') + ')');
  await desktop.page.locator('.ce-rail-item[aria-label="Mitra"]').click();
  await desktop.page.waitForTimeout(350);
  if (!(await desktop.page.locator('.ce-sidebar-group[data-group="Mitra"] .ce-sidebar-item').first().isVisible())) fail('Grup sidebar', 'panel Mitra tidak tampil saat rel ditekan');
  await desktop.page.locator('.ce-rail-item[aria-label="Order"]').click();
  await desktop.page.waitForTimeout(350);
  if (await desktop.page.locator('.ce-sidebar-group[data-group="Mitra"] .ce-sidebar-item').first().isVisible()) fail('Grup sidebar', 'panel Mitra masih tampil saat Order dipilih');
  if (((await desktop.page.locator('.ce-navpanel-title').textContent()) ?? '').trim() !== 'Order') fail('Grup sidebar', 'judul panel bukan Order');
  if (shots) await desktop.page.screenshot({ path: join(shots, 'desktop-sidebar-grup.png') });
  // Laporan and Master Data: the sections are sidebar submenus (no pills on the page), and each opens its own section.
  desktop.at('Submenu Laporan');
  await desktop.page.goto(base + '/#/laporan');
  await settle(desktop.page);
  if (await desktop.page.locator('.ce-hub-nav:visible').count()) fail('Submenu Laporan', 'pil bagian masih tampil di halaman Laporan');
  const reportItems = desktop.page.locator('.ce-sidebar-group', { has: desktop.page.locator('.ce-sidebar-group-toggle', { hasText: 'Laporan' }) }).locator('.ce-sidebar-item');
  const reportCount = await reportItems.count();
  if (reportCount < 8) fail('Submenu Laporan', 'submenu Laporan hanya ' + reportCount);
  for (let index = 0; index < reportCount; index += 1) {
    const sub = reportItems.nth(index);
    const name = ((await sub.locator('span').first().textContent()) ?? '').trim();
    await sub.click();
    await desktop.page.waitForTimeout(600);
    await settle(desktop.page);
    const shown = ((await desktop.page.locator('.ce-hub-item.is-active .ce-hub-item-label').first().textContent()) ?? '').trim();
    if (shown !== name) fail('Submenu Laporan', 'submenu "' + name + '" membuka bagian "' + shown + '"');
    if ((await sub.getAttribute('aria-current')) !== 'page') fail('Submenu Laporan', 'submenu "' + name + '" tidak ditandai aktif');
  }
  desktop.at('Submenu Keuangan');
  await desktop.page.goto(base + '/#/keuangan');
  await settle(desktop.page);
  if (await desktop.page.locator('.ce-hub-nav:visible').count()) fail('Submenu Keuangan', 'pil bagian masih tampil di halaman Keuangan');
  const moneyItems = desktop.page.locator('.ce-sidebar-group', { has: desktop.page.locator('.ce-sidebar-group-toggle', { hasText: 'Keuangan' }) }).locator('.ce-sidebar-item');
  const moneyCount = await moneyItems.count();
  if (moneyCount < 9) fail('Submenu Keuangan', 'submenu Keuangan hanya ' + moneyCount);
  for (let index = 0; index < moneyCount; index += 1) {
    const sub = moneyItems.nth(index);
    const name = ((await sub.locator('span').first().textContent()) ?? '').trim();
    if (name === 'Absensi') continue;
    await sub.click();
    await desktop.page.waitForTimeout(600);
    await settle(desktop.page);
    const shown = ((await desktop.page.locator('.ce-hub-item.is-active .ce-hub-item-label').first().textContent()) ?? '').trim();
    if (shown !== name) fail('Submenu Keuangan', 'submenu "' + name + '" membuka bagian "' + shown + '"');
    const pageTitle = ((await desktop.page.locator('.ce-hub .ce-page-title').first().textContent()) ?? '').trim();
    if (pageTitle !== name) fail('Submenu Keuangan', 'judul halaman "' + pageTitle + '" tidak mengikuti submenu "' + name + '"');
    if ((await sub.getAttribute('aria-current')) !== 'page') fail('Submenu Keuangan', 'submenu "' + name + '" tidak ditandai aktif');
  }
  // Transaksi: Pengeluaran and Pemasukan are one menu with a switch between the two.
  desktop.at('Transaksi');
  await desktop.page.goto(base + '/#/keuangan?tab=transactions');
  await settle(desktop.page);
  for (const side of ['Pengeluaran', 'Pemasukan']) {
    await desktop.page.getByRole('button', { name: side, exact: true }).click().catch(() => fail('Transaksi', 'pilihan "' + side + '" tidak ada'));
    await settle(desktop.page);
    if (await desktop.page.locator('.ce-empty-error').count()) fail('Transaksi', 'sisi ' + side + ' menampilkan error');
  }
  // Tim: Data Karyawan, Absensi Saya, Laporan Shift, Rekap Gaji, and Slip Gaji.
  desktop.at('Grup Tim');
  const staffItems = await desktop.page.locator('.ce-sidebar-item').allTextContents();
  for (const name of ['Data Karyawan', 'Absensi Saya', 'Laporan Shift', 'Rekap Gaji', 'Slip Gaji']) if (!staffItems.map((item) => item.trim()).includes(name)) fail('Grup Tim', 'menu "' + name + '" tidak ada (' + staffItems.join(', ') + ')');
  desktop.at('Submenu Master Data');
  await desktop.page.goto(base + '/#/master');
  await settle(desktop.page);
  if (await desktop.page.locator('.ce-hub-nav:visible').count()) fail('Submenu Master Data', 'pil bagian masih tampil di halaman Master Data');
  // Live Tracking: the map is shown on desktop too.
  desktop.at('Live Tracking');
  await desktop.page.goto(base + '/#/live');
  await checkPage(desktop.page, 'Live Tracking', false);
  if (!(await desktop.page.locator('.ce-livemap-canvas:visible, svg.ce-map:visible').first().waitFor({ state: 'visible', timeout: 8_000 }).then(() => true).catch(() => false))) fail('Live Tracking', 'peta tidak tampil');

  // Laba Rugi: every component opens its transaction drawer.
  desktop.at('Laba Rugi');
  await desktop.page.goto(base + '/#/laporan');
  await settle(desktop.page);
  const labaRugi = desktop.page.locator('.ce-sidebar-item', { hasText: /^\s*Laba Rugi\s*$/i }).first();
  await reveal(labaRugi);
  await labaRugi.click({ timeout: 5_000 }).catch(() => fail('Laba Rugi', 'tab Laba rugi tidak ditemukan'));
  await settle(desktop.page);
  const detailButtons = desktop.page.getByRole('button', { name: 'Lihat transaksi' });
  const count = await detailButtons.count();
  if (count < 8) fail('Laba Rugi', 'jumlah komponen ' + count + ', seharusnya minimal 8');
  for (let index = 0; index < count; index += 1) {
    await detailButtons.nth(index).click();
    await desktop.page.waitForSelector('dialog[open] table, dialog[open] .ce-muted', { timeout: 8_000 }).catch(() => fail('Laba Rugi komponen ' + (index + 1), 'drawer rincian tidak terisi'));
    if (await desktop.page.locator('dialog[open] .ce-empty-error').count()) fail('Laba Rugi komponen ' + (index + 1), 'drawer menampilkan error');
    await desktop.page.keyboard.press('Escape');
  }
  // Pages inside a menu keep the same head: the back icon beside the title.
  for (const { path, title } of innerPages) {
    desktop.at(title);
    await desktop.page.goto(base + '/#' + path);
    await checkPage(desktop.page, title, false);
    await checkHead(desktop.page, title, false, { title, inner: true });
  }
  desktop.at('Omset Harian');
  await checkDrawerHead(desktop.page, 'Omset Harian');
  desktop.at('Suara');
  if (!(await desktop.page.locator('.ce-sound-btn:visible').count())) fail('Suara', 'ikon suara tidak tampil di bilah atas desktop');
  await desktop.page.locator('.ce-user-chip').click();
  if (await desktop.page.locator('.ce-account-menu .ce-sound-row:visible').count()) fail('Suara', 'saklar suara seharusnya hanya di HP');
  await desktop.context.close();

  // Phone: the pages an Admin uses most, with no sideways scrolling.
  const phone = await openPortal({ width: Number(process.env.SMOKE_PHONE_WIDTH ?? 390), height: 844 });
  for (const path of ['/dashboard', '/order', '/driver', '/laporan', '/keuangan', '/profil']) {
    phone.at('HP ' + path);
    await phone.page.goto(base + '/#' + path);
    await checkPage(phone.page, 'HP ' + path, true);
  }
  // Phone "Menu" page: it opens on the group names; "Cari menu" lists matching menus from every group, so each menu
  // the sidebar has stays reachable, and each opens.
  const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const gotoMenu = async () => {
    await phone.page.goto(base + '/#/menu');
    await settle(phone.page);
    await phone.page.waitForSelector('.ce-adm-menu-row', { timeout: 5_000 });
  };
  phone.at('HP menu');
  await gotoMenu().catch(() => fail('HP menu', 'halaman Menu tidak muncul'));
  const groupNames = await phone.page.$$eval('.ce-adm-menu-row strong', (nodes) => nodes.map((node) => node.textContent?.trim() ?? ''));
  for (const name of ['Order', 'Driver', 'Mitra', 'Keuangan', 'Laporan', 'Tim', 'Pengaturan']) if (!groupNames.includes(name)) fail('HP menu', 'grup "' + name + '" tidak ada di halaman Menu HP (' + groupNames.join(', ') + ')');
  if (shots) await phone.page.screenshot({ path: join(shots, 'hp-menu.png'), fullPage: true });
  const menuLabels = labels.filter((label) => label !== 'Dashboard'); // Dashboard has its own tab in the bottom bar.
  for (const label of menuLabels) {
    phone.at('HP ' + label);
    await gotoMenu().catch(() => fail('HP ' + label, 'halaman Menu tidak muncul'));
    await phone.page.locator('.ce-adm-menu-search').fill(label);
    await phone.page.locator('.ce-adm-menu-row').filter({ has: phone.page.locator('strong', { hasText: new RegExp('^' + escape(label) + '$') }) }).first().click({ timeout: 5_000 }).catch((error) => fail('HP ' + label, 'tidak bisa dibuka: ' + String(error.message).split('\n')[0]));
    await checkPage(phone.page, 'HP ' + label, true);
    await checkHead(phone.page, 'HP ' + label, true, { title: label });
  }
  // Phone Master Data: the group lists every section, and a section opens as the first page of its menu: no dropdown, no back button.
  phone.at('HP Master Data bagian');
  await phone.page.goto(base + '/#/menu/pengaturan');
  await settle(phone.page);
  const parts = await phone.page.locator('.ce-adm-menu-row').count();
  if (parts < 8) fail('HP Master Data bagian', 'daftar submenu Pengaturan hanya ' + parts + ' baris');
  await checkHead(phone.page, 'HP Menu Pengaturan', true, { title: 'Pengaturan', inner: true });
  if (shots) await phone.page.screenshot({ path: join(shots, 'hp-master-data-bagian.png') });
  await phone.page.locator('.ce-adm-menu-row').nth(1).click();
  await checkPage(phone.page, 'HP Master Data bagian', true);
  if (await phone.page.locator('.ce-hub-nav:visible').count()) fail('HP Master Data bagian', 'dropdown/pil bagian masih tampil di halaman submenu');
  await checkHead(phone.page, 'HP Master Data bagian', true, { title: null });
  if (shots) await phone.page.screenshot({ path: join(shots, 'hp-master-data-halaman.png') });
  // Phone Laporan: same pattern as Master Data (the group lists the sections, each is a full page).
  phone.at('HP Laporan bagian');
  await phone.page.goto(base + '/#/menu/laporan');
  await settle(phone.page);
  const reportParts = await phone.page.locator('.ce-adm-menu-row').count();
  if (reportParts < 8) fail('HP Laporan bagian', 'daftar bagian Laporan hanya ' + reportParts + ' baris');
  await phone.page.locator('.ce-adm-menu-row').nth(1).click();
  await checkPage(phone.page, 'HP Laporan bagian', true);
  if (await phone.page.locator('.ce-hub-nav:visible').count()) fail('HP Laporan bagian', 'dropdown/pil bagian masih tampil di halaman Laporan');
  await checkHead(phone.page, 'HP Laporan bagian', true, { title: null });
  // Pages inside a menu: the back icon beside the title, and it returns to the menu's own page.
  for (const { path, title, parent } of innerPages) {
    phone.at('HP ' + title);
    await phone.page.goto(base + '/#' + path);
    await checkPage(phone.page, 'HP ' + title, true);
    await checkHead(phone.page, 'HP ' + title, true, { title, inner: true });
    await phone.page.getByRole('button', { name: 'Kembali', exact: true }).first().click();
    await phone.page.waitForFunction((hash) => window.location.hash.split('?')[0] === hash, parent, { timeout: 5_000 }).catch(() => fail('HP ' + title, 'tombol kembali tidak kembali ke ' + parent));
  }
  // The speaker is in the top bar on a computer and a line under Mode Gelap in the account menu on a phone.
  phone.at('HP Omset Harian');
  await checkDrawerHead(phone.page, 'HP Omset Harian');
  phone.at('HP Suara');
  if (await phone.page.locator('.ce-sound-btn:visible').count()) fail('HP Suara', 'ikon suara masih tampil di bilah atas HP');
  await phone.page.locator('.ce-user-chip').click();
  const accountRows = await phone.page.$$eval('.ce-account-menu > *', (nodes) => nodes.filter((node) => node.getBoundingClientRect().height > 0).map((node) => (node.textContent ?? '').trim()));
  if (accountRows.indexOf('Suara Notifikasi') !== accountRows.indexOf('Mode Gelap') + 1) fail('HP Suara', 'saklar suara tidak tepat di bawah Mode Gelap (' + accountRows.join(', ') + ')');
  const soundRow = phone.page.getByRole('switch', { name: 'Suara Notifikasi' });
  await soundRow.click();
  if ((await soundRow.getAttribute('aria-checked')) !== 'false' || (await phone.page.evaluate(() => localStorage.getItem('ce-sound-muted'))) !== '1') fail('HP Suara', 'saklar tidak membisukan suara');
  await soundRow.click();
  if ((await phone.page.evaluate(() => localStorage.getItem('ce-sound-muted'))) !== '0') fail('HP Suara', 'saklar tidak menyalakan suara lagi');
  await phone.page.locator('.ce-user-chip').click();
  phone.at('HP Menu');
  await phone.page.goto(base + '/#/dashboard');
  await settle(phone.page);
  const bar = await phone.page.evaluate(() => ({ tabs: document.querySelectorAll('.ce-bottom-nav-admin .ce-nav-item').length, icons: Array.from(document.querySelectorAll('.ce-bottom-nav-admin .ce-nav-item')).filter((node) => node.querySelector('svg') && node.querySelector('svg').getBoundingClientRect().height > 0).length }));
  if (bar.tabs < 4 || bar.tabs > 4 || bar.icons !== bar.tabs) fail('HP Menu', 'ikon bottom navigation tidak tampil (' + bar.icons + '/' + bar.tabs + ')');
  // Cak Ed, 21 Des 2026: the menu is a drawer from the top-left icon (accordion per group), and the bottom bar has no "Menu" tab.
  const barLabels = await phone.page.$$eval('.ce-bottom-nav-admin .ce-nav-item span:not(.ce-nav-mark)', (nodes) => nodes.map((node) => node.textContent?.trim() ?? ''));
  if (barLabels.includes('Menu')) fail('HP Menu', 'bilah bawah masih punya tab Menu');
  await phone.page.locator('.ce-pdrawer-btn').click();
  await phone.page.waitForSelector('.ce-pdrawer:not([hidden]) .ce-pdrawer-gh', { timeout: 5_000 }).catch(() => fail('HP Menu', 'drawer menu tidak terbuka'));
  const drawerGroups = await phone.page.$$eval('.ce-pdrawer-gh span', (nodes) => nodes.map((node) => node.textContent?.trim() ?? ''));
  if (drawerGroups.length < 4) fail('HP Menu', 'drawer hanya punya ' + drawerGroups.length + ' grup (' + drawerGroups.join(', ') + ')');
  if (shots) await phone.page.screenshot({ path: join(shots, 'hp-drawer.png') });
  await phone.page.locator('.ce-pdrawer-gh', { hasText: 'Order' }).first().click().catch(() => fail('HP Menu', 'grup Order tidak ada di drawer'));
  const orderRows = await phone.page.$$eval('.ce-pdrawer-row span', (nodes) => nodes.map((node) => node.textContent?.trim() ?? ''));
  for (const label of barLabels) if (orderRows.includes(label)) fail('HP Menu', 'menu "' + label + '" sudah ada di bilah bawah tetapi diulang di drawer');
  await phone.page.locator('.ce-pdrawer-row', { hasText: 'Live Tracking' }).first().click().catch(() => fail('HP Menu', 'Live Tracking tidak ada di grup Order'));
  // The drawer slides away for 200 ms before it is hidden.
  await phone.page.waitForSelector('.ce-pdrawer:not([hidden])', { state: 'detached', timeout: 1500 }).catch(() => fail('HP Menu', 'drawer tidak menutup setelah memilih menu'));
  phone.at('HP Live Tracking');
  await checkPage(phone.page, 'HP Live Tracking', true);
  if (!(await phone.page.locator('.ce-livemap-canvas:visible, svg.ce-map:visible').first().waitFor({ state: 'visible', timeout: 8_000 }).then(() => true).catch(() => false))) fail('HP Live Tracking', 'peta tidak tampil');
  await phone.context.close();

  // Bottom bar per role (Owner, 15 Nov 2026): Ops has Absensi in the middle and Live; HRD has Driver, Order, and Interview;
  // Finance has Keuangan, Laporan, and Order. Each tab opens without an error.
  const expectedBars = {
    ops: ['Dashboard', 'Order', 'Absensi', 'Live'],
    hrd: ['Dashboard', 'Driver', 'Order', 'Interview'],
    finance: ['Dashboard', 'Verifikasi', 'Rekening', 'Transaksi'],
  };
  for (const [role, expected] of Object.entries(expectedBars)) {
    const view = await openPortal({ width: 390, height: 844 }, roleActors[role]);
    view.at('HP bilah bawah ' + role);
    await view.page.goto(base + '/#/dashboard');
    await settle(view.page);
    await view.page.waitForSelector('.ce-bottom-nav-admin .ce-nav-item', { timeout: 15_000 }).catch(() => fail('HP bilah bawah ' + role, 'bilah bawah tidak muncul'));
    const names = await view.page.$$eval('.ce-bottom-nav-admin .ce-nav-item span:not(.ce-nav-mark)', (nodes) => nodes.map((node) => node.textContent?.trim() ?? ''));
    if (names.join('|') !== expected.join('|')) fail('HP bilah bawah ' + role, 'urutan tombol ' + names.join(', ') + ' (seharusnya ' + expected.join(', ') + ')');
    for (const name of expected.filter((item) => item !== 'Dashboard')) {
      view.at('HP ' + role + ' ' + name);
      await view.page.locator('.ce-bottom-nav-admin .ce-nav-item', { hasText: name }).first().click();
      await checkPage(view.page, 'HP ' + role + ' ' + name, true);
    }
    if (role === 'hrd') {
      view.at('HP HRD Driver pelamar');
      await view.page.locator('.ce-bottom-nav-admin .ce-nav-item', { hasText: 'Driver' }).first().click();
      await settle(view.page);
      const tabLabels = await view.page.$$eval('.ce-tabs button', (nodes) => nodes.map((node) => node.textContent?.trim() ?? ''));
      if (!tabLabels.some((label) => label.startsWith('Pelamar'))) fail('HP HRD Driver pelamar', 'tab Pelamar tidak ada (' + tabLabels.join(', ') + ')');
      if (!tabLabels.some((label) => label.startsWith('Aktif')) || !tabLabels.some((label) => label.startsWith('Nonaktif / Resign'))) fail('HP HRD Driver pelamar', 'tab Aktif atau Resign tidak ada (' + tabLabels.join(', ') + ')');
      if (!((await view.page.locator('.ce-tab[aria-pressed="true"]').first().textContent()) ?? '').startsWith('Pelamar')) fail('HP HRD Driver pelamar', 'HRD tidak membuka tab Pelamar lebih dulu');
    }
    await view.context.close();
  }
} finally {
  await browser.close();
  await app.close();
  await resources.client.end();
  rmSync(storageDir, { recursive: true, force: true });
}

if (failures.length) {
  console.error('\nTes asap Admin: ' + failures.length + ' masalah.');
  process.exitCode = 1;
} else console.info('\nTes asap Admin: semua halaman lolos.');
