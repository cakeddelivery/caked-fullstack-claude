import './ui/no-zoom.js';
import { ApiError, credentials, get, post, restoreSession } from './ui/api.js';
import { backHead, badge, button, emptyState, errorState, field, skeleton, toast, withBusy } from './ui/components.js';
import { h, mount } from './ui/dom.js';
import { dateTime } from './ui/format.js';
import { openCustomerLogin } from './ui/customer-login.js';
import { brandHeader } from './views/login.js';

// Voucher Potongan Ongkir (Cak Ed, 20 Des 2026). /v/<kode> is what a QR card or a shared link opens: it shows the voucher, asks the customer to sign in
// or register, and saves it. /v lists the customer's own vouchers and takes a typed code. Every rule is decided by the server; this page only shows it.
const root = document.getElementById('app');
if (!root) throw new Error('App Container Missing');

type Preview = { code: string | null; name: string; amount: number; service_codes: string[] | null; validity_days: number | null; valid_until: string | null; claim_until: string | null; usable: boolean; problem: string | null };
type Mine = { id: string; name: string; amount: number; service_codes: string[] | null; saved_at: string; expires_at: string | null; state: 'READY' | 'USED' | 'EXPIRED' };
const SERVICE_LABEL: Record<string, string> = { ED_FOOD: 'Ed Food', ED_SHOP: 'Ed Shop', ED_SEND: 'Ed Send', ED_BIKE: 'Ed Bike', ED_CAR: 'Ed Car', ED_RANDOM: 'Ed Random', ED_CASH: 'Tarik/Setor Tunai' };
const servicesText = (codes: string[] | null): string => (codes && codes.length ? codes.map((code) => SERVICE_LABEL[code] ?? code).join(', ') : 'Semua Layanan');
const STATE: Record<Mine['state'], { label: string; tone: 'success' | 'neutral' | 'warning' }> = { READY: { label: 'Siap Dipakai', tone: 'success' }, USED: { label: 'Terpakai', tone: 'neutral' }, EXPIRED: { label: 'Kedaluwarsa', tone: 'warning' } };

const pathCode = decodeURIComponent(window.location.pathname.replace(/^\/v\/?/, '')).trim();

async function signedIn(): Promise<boolean> {
  await restoreSession();
  if (!credentials.token) return false;
  try { const { data } = await get<{ customer_id: string | null; guest: boolean }>('auth/me'); return Boolean(data.customer_id) && !data.guest; } catch { return false; }
}

const shell = (...children: (Node | null)[]): void => mount(root!, h('main', { class: 'ce-auth', id: 'main' }, h('section', { class: 'ce-auth-card' }, brandHeader('VOUCHER CAK ED', 'Potongan Ongkir Untuk Pesananmu.'), h('div', { class: 'ce-auth-body ce-stack' }, ...children))));
const messageOf = (error: unknown): string => (error instanceof ApiError || error instanceof Error ? error.message : 'Terjadi Kendala. Coba Lagi.');

function voucherCard(title: string, amount: number, lines: string[], right?: HTMLElement): HTMLElement {
  return h('div', { class: 'ce-voucher-card' },
    h('div', { class: 'ce-voucher-head' }, h('span', { class: 'ce-voucher-kicker' }, 'Voucher Potongan Ongkir'), right ?? null),
    h('div', { class: 'ce-voucher-amount' }, h('small', null, 'Rp'), amount.toLocaleString('id-ID')),
    h('div', { class: 'ce-voucher-name' }, title),
    ...lines.map((line) => h('p', null, line)));
}

async function showCode(code: string): Promise<void> {
  shell(skeleton(4));
  let preview: Preview;
  try { preview = (await get<Preview>('public/vouchers/' + encodeURIComponent(code), { anonymous: true })).data; } catch (error) {
    shell(error instanceof ApiError && error.status === 404 ? emptyState('alert', 'Kode Tidak Ditemukan', 'Periksa lagi kodenya, atau minta kartu voucher yang benar.', h('a', { class: 'ce-btn ce-btn-secondary', href: '/v' }, 'Masukkan Kode Lain')) : errorState(messageOf(error), () => { void showCode(code); }));
    return;
  }
  const validity = preview.validity_days ? 'Berlaku ' + preview.validity_days + ' hari sejak disimpan' : 'Berlaku sampai ' + dateTime(preview.valid_until);
  const lines = ['Layanan: ' + servicesText(preview.service_codes), validity + (preview.valid_until && preview.validity_days ? ' (paling lambat ' + dateTime(preview.valid_until) + ')' : '') + '.', 'Sekali pakai, otomatis memotong ongkir pesanan berikutnya. Sisa nilai yang tidak terpakai hangus. Bukan uang tunai.'];
  if (preview.claim_until) lines.push('Simpan sebelum ' + dateTime(preview.claim_until) + '.');
  const action = preview.usable ? button('Simpan Voucher', { variant: 'primary', icon: 'check', full: true, large: true, onClick: (_event, node) => { void withBusy(node, save); } }) : null;
  async function save(): Promise<void> {
    if (!(await signedIn())) { openCustomerLogin({ title: 'Masuk Atau Daftar', intro: 'Masuk atau daftar dengan WhatsApp supaya voucher tersimpan di akunmu.', onSignedIn: () => { void claim(code); } }); return; }
    await claim(code);
  }
  shell(voucherCard(preview.name, preview.amount, lines), preview.usable ? action : h('div', { class: 'ce-inline-notice', role: 'alert' }, preview.problem ?? 'Voucher ini tidak bisa disimpan.'), h('a', { class: 'ce-btn ce-btn-ghost ce-btn-full', href: '/v' }, 'Voucher Saya'));
}

async function claim(code: string): Promise<void> {
  try {
    const { data } = await post<{ name: string; amount: number; expires_at: string; service_codes: string[] | null; message: string }>('customer/vouchers/claim', { code });
    toast('Voucher Tersimpan.', 'success');
    shell(voucherCard('Voucher Tersimpan', data.amount, [data.message, 'Layanan: ' + servicesText(data.service_codes) + '. Berlaku sampai ' + dateTime(data.expires_at) + '.']), h('a', { class: 'ce-btn ce-btn-primary ce-btn-full', href: '/marketplace' }, 'Pesan Sekarang'), h('a', { class: 'ce-btn ce-btn-ghost ce-btn-full', href: '/v' }, 'Voucher Saya'));
  } catch (error) {
    toast(messageOf(error), 'error');
    shell(h('div', { class: 'ce-inline-notice', role: 'alert' }, messageOf(error)), h('a', { class: 'ce-btn ce-btn-secondary ce-btn-full', href: '/v' }, 'Voucher Saya'));
  }
}

/** Voucher Saya is opened from the app, so it looks like the other pages there: the back icon beside the title. A single card (/v/<kode>) comes from a QR and keeps the logo. */
const listPage = (...children: (Node | null)[]): void => mount(root!, h('div', { class: 'ce-portal' }, backHead('Voucher Saya', () => { window.location.href = '/'; }), h('div', { class: 'ce-stack' }, ...children)));

async function showMine(): Promise<void> {
  listPage(skeleton(4));
  if (!(await signedIn())) {
    listPage(h('p', { class: 'ce-muted ce-keep' }, 'Masuk atau daftar dengan WhatsApp untuk melihat dan menyimpan voucher.'), button('Masuk Dengan WhatsApp', { variant: 'primary', full: true, onClick: () => { openCustomerLogin({ title: 'Masuk Atau Daftar', onSignedIn: () => { void showMine(); } }); } }));
    return;
  }
  let items: Mine[];
  try { items = (await get<Mine[]>('customer/vouchers')).data; } catch (error) { listPage(errorState(messageOf(error), () => { void showMine(); })); return; }
  const input = field({ name: 'code', label: 'Punya Kode Voucher?', placeholder: 'Contoh: 7K4M9Q', maxlength: 20, autocomplete: 'off' });
  const submit = (): void => { const value = input.input.value.trim(); if (value) window.location.assign('/v/' + encodeURIComponent(value)); };
  input.input.addEventListener('keydown', (event) => { if ((event as KeyboardEvent).key === 'Enter') { event.preventDefault(); submit(); } });
  listPage(input.root, button('Lihat Voucher', { variant: 'primary', full: true, onClick: submit }),
    items.length === 0 ? emptyState('l-ticket-percent', 'Belum Ada Voucher', 'Voucher yang kamu simpan muncul di sini dan dipakai otomatis saat memesan.') : h('div', { class: 'ce-stack' }, ...items.map((item) => voucherCard(item.name, item.amount, ['Layanan: ' + servicesText(item.service_codes), item.state === 'USED' ? 'Sudah terpakai.' : 'Berlaku sampai ' + dateTime(item.expires_at) + '.'], badge(STATE[item.state].label, STATE[item.state].tone)))));
}

if (pathCode) void showCode(pathCode); else void showMine();
