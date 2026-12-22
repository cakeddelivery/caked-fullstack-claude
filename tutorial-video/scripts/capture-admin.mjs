/**
 * Mengambil layar asli portal Admin dan Merchant untuk video tutorial, satu alur per ukuran layar.
 *   TEST_DATABASE_URL=postgres://.../adm_auth_test STORAGE_DIR=... node --import tsx tutorial-video/scripts/capture-admin.mjs <desktop|hp|merchant> <id> [port]
 * Mode merchant memakai database seed-merchant.mjs dan ukuran layar HP.
 * Database (hasil seed-admin.mjs) disalin dulu, jadi tiap alur mulai dari data yang sama.
 * Hasil: public/shots/<id>-<desktop|hp>/*.png dan src/videos/admin/<id>.<desktop|hp>.json
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { eq } from 'drizzle-orm';
import postgres from 'postgres';
import { buildApp } from '../../src/app.js';
import { createDatabase } from '../../src/db/client.js';
import { users } from '../../src/db/schema.js';
import { issueSession, requireTestDatabase, testConfig } from '../../tests/helpers.js';
import { flows as adminFlows } from './admin-flows.mjs';
import { flows as merchantFlows } from './merchant-flows.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const [mode, id, portText = '3100'] = process.argv.slice(2);
const merchant = mode === 'merchant';
const flows = merchant ? merchantFlows : adminFlows;
const flow = flows[id];
if (!['desktop', 'hp', 'merchant'].includes(mode) || !flow) throw new Error('Pakai: capture-admin.mjs <desktop|hp|merchant> <' + Object.keys(flows).join('|') + '>');
const hp = mode !== 'desktop';
const source = new URL(requireTestDatabase());
const port = Number(portText);
const base = merchant ? 'http://merchant.localhost:' + port : 'http://127.0.0.1:' + port;
const shell = merchant ? '.ce-mh-body' : '.ce-admin-body';
const data = merchant ? 'tutorial-video/src/videos/merchant/' + id + '.json' : 'tutorial-video/src/videos/admin/' + id + '.' + mode + '.json';
const name = id + '-' + mode;

const copy = name.replace(/\W/g, '_') + '_auth_test';
const adminUrl = new URL(source); adminUrl.pathname = '/postgres';
const root = postgres(adminUrl.href, { max: 1, onnotice: () => undefined });
await root.unsafe(`drop database if exists "${copy}" with (force)`);
await root.unsafe(`create database "${copy}" template "${source.pathname.slice(1)}"`);
const url = new URL(source); url.pathname = '/' + copy;
const { db, client } = createDatabase(url.href);
const app = await buildApp(testConfig(url.href, process.env.STORAGE_DIR, port));
await app.listen({ host: '127.0.0.1', port });
const [account] = await db.select().from(users).where(eq(users.email, (flow.as ?? 'ani') + '@contoh.id'));
const token = await issueSession(db, account.id, { elevated: true });

const browser = await chromium.launch({ ...(merchant ? { channel: 'chromium' } : {}), env: { ...process.env, LANGUAGE: 'id', LANG: 'id_ID.UTF-8' }, args: ['--lang=id-ID'] });
const viewport = hp ? { width: 390, height: 720 } : { width: 1280, height: 760 };
const context = await browser.newContext({ viewport, deviceScaleFactor: hp ? 2.5 : 2, locale: 'id-ID', timezoneId: 'Asia/Jakarta', hasTouch: hp, isMobile: hp });
if (!flow.guest) await context.addCookies([{ name: 'ce_s', value: '1', url: base }]);
if (!flow.guest) await context.route('**/api/v1/auth/refresh', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: { session: { access_token: token, expires_at: new Date(Date.now() + 3_000_000).toISOString() } }, meta: {} }) }));
const page = await context.newPage();
page.setDefaultTimeout(9_000);
page.on('dialog', (dialog) => dialog.accept());
const out = 'tutorial-video/public/shots/' + name;
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
mkdirSync(dirname(data), { recursive: true });

const targets = {};
const calm = async (wait = 500) => { await page.waitForTimeout(150); await page.waitForFunction(() => !document.querySelector('.ce-skeleton'), undefined, { timeout: 8000 }).catch(() => undefined); await page.waitForTimeout(wait); };
const noToast = () => page.waitForFunction(() => !document.querySelector('.ce-toast'), undefined, { timeout: 15_000 }).catch(() => undefined);
/** Kotak target dipotong ke tepi layar supaya sorotannya selalu utuh di gambar. */
const boxOf = async (target) => {
  const box = await target.boundingBox();
  if (!box) throw new Error('target tidak terlihat');
  const [left, top] = [Math.max(6, box.x), Math.max(6, box.y)];
  const [right, bottom] = [Math.min(viewport.width - 6, box.x + box.width), Math.min(viewport.height - 6, box.y + box.height)];
  if (right - left < 8 || bottom - top < 8) throw new Error('target di luar layar ' + JSON.stringify(box));
  return { x: Math.round(left), y: Math.round(top), w: Math.round(right - left), h: Math.round(bottom - top) };
};
const place = async (target) => {
  await target.scrollIntoViewIfNeeded(); await page.waitForTimeout(250);
  await target.evaluate((element) => {
    if (element.closest('nav, .ce-admin-top, .ce-bottom-nav, .ce-pdrawer, .ce-sidebar')) return;
    let host = element.parentElement;
    while (host && !(host.scrollHeight > host.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(host).overflowY))) host = host.parentElement;
    const box = element.getBoundingClientRect();
    const height = innerHeight;
    if (box.top > height * 0.18 && box.bottom < height * 0.8) return;
    (host ?? document.scrollingElement).scrollBy({ top: box.top - (box.height > height * 0.5 ? height * 0.16 : (height - box.height) / 2), behavior: 'instant' });
  });
  await page.waitForTimeout(300);
};
const m = {
  hp, page, db, app, token, base, calm, noToast,
  dialog: page.locator('dialog[open]').last(),
  button: (label, exact = true) => page.getByRole('button', { name: label, exact }).first(),
  inDialog: (label, exact = true) => page.locator('dialog[open]').last().getByRole('button', { name: label, exact }).first(),
  field: (field) => page.locator('dialog[open] [name="' + field + '"]:visible, [name="' + field + '"]:visible').last(),
  row: (text) => page.locator('tr, .ce-list-item, .ce-tappable-row, .ce-m-card, .ce-card', { hasText: text }).filter({ visible: true }).last(),
  async go(path) { await page.goto('about:blank'); await page.goto(base + '/#' + path); await page.waitForSelector(shell); await calm(); },
  /** Layar sebelum berpindah menu: di HP lewat laci ☰, di desktop lewat rel dan panel di kiri. */
  async menu(shot, group, item) {
    let target;
    if (hp) {
      await page.locator('.ce-pdrawer-btn').click(); await page.waitForTimeout(450);
      const head = page.locator('.ce-pdrawer-gh', { hasText: group }).first();
      if ((await head.getAttribute('aria-expanded')) !== 'true') { await head.click(); await page.waitForTimeout(400); }
      target = page.locator('.ce-pdrawer-row', { hasText: item }).first();
    } else {
      await page.locator('.ce-rail-item[aria-label="' + group + '"]').click(); await page.waitForTimeout(450);
      target = page.locator('.ce-sidebar-item:visible', { hasText: item }).first();
    }
    if (shot) await m.shot(shot, target);
    await target.click(); await calm();
  },
  async shot(shot, target, { scroll = true } = {}) {
    await calm(350);
    if (target && scroll) await place(target);
    // Nomor dan email contoh disamarkan supaya tidak menampilkan nomor milik orang lain.
    await page.evaluate(() => {
      const mask = (text) => text.replace(/(?:\+?62|\b0)8\d{7,}/g, '+62812xxxxxxxx').replace(/https?:\/\/(?:merchant\.localhost|localhost|127\.0\.0\.1)(?::\d+)?/g, 'https://app.caked.id').replace(/(\/portal\/)[\w-]{12,}/g, '$1contoh-link-invoice').replace(/\b35\d{14}\b/g, '3524xxxxxxxxxxxx');
      // Penanda "Geser Ke Bawah" menutup tombol yang ditunjuk; peta jalan tidak tersedia di server rekam (yang tampil denah jarak).
      for (const cue of document.querySelectorAll('[class*="ce-scroll-cue"]')) cue.style.setProperty('display', 'none', 'important');
      for (const note of document.querySelectorAll('p, small')) if (/^Peta Jalan Tidak Dapat Dimuat/.test(note.textContent)) note.style.display = 'none';
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) { const next = mask(walker.currentNode.data); if (next !== walker.currentNode.data) walker.currentNode.data = next; }
      for (const input of document.querySelectorAll('input, textarea')) { const next = mask(input.value); if (next !== input.value) { input.dataset.asli = input.value; input.value = next; } }
      document.activeElement?.blur?.();
    });
    if (target) targets[shot] = await boxOf(target);
    await page.screenshot({ path: join(out, shot + '.png') });
    await page.evaluate(() => { for (const input of document.querySelectorAll('[data-asli]')) { input.value = input.dataset.asli; delete input.dataset.asli; } });
  },
  /** Mengisi kolom wilayah (dropdown bercari). */
  async region(field, value) { const input = m.field(field); await input.fill(value); await page.waitForTimeout(500); await page.getByRole('option', { name: new RegExp('^' + value) }).first().click(); },
};

let failed = false;
const start = Date.now();
try {
  if (flow.guest) await page.goto(base + '/');
  else { await page.goto(base + '/#' + (flow.start ?? (merchant ? '/beranda' : '/dashboard'))); await page.waitForSelector(shell, { timeout: 15_000 }); }
  await calm();
  await flow.run(m);
  writeFileSync(data, JSON.stringify(targets, null, 2) + '\n');
  console.info('OK ' + name + ' ' + Math.round((Date.now() - start) / 1000) + ' dtk');
} catch (error) {
  failed = true;
  await page.screenshot({ path: join(process.env.FAIL_DIR ?? '/tmp', 'gagal-' + name + '.png') }).catch(() => undefined);
  const stack = String(error.stack ?? error).split('\n');
  console.error('GAGAL ' + name + ': ' + stack.slice(0, 4).join(' ') + ' @ ' + (stack.find((line) => line.includes('-flows')) ?? '').trim());
}
await browser.close(); await app.close(); await client.end();
await root.unsafe(`drop database if exists "${copy}" with (force)`); await root.end();
process.exit(failed ? 1 : 0);
