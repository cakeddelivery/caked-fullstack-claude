import { loadIdentity, shellFor, type AppContext } from './session.js';
import { credentials, onSessionExpired, post, restoreSession } from './ui/api.js';
import { button, card, openDialog, toast } from './ui/components.js';
import { h, mount } from './ui/dom.js';
import { locationReporter } from './ui/location-reporter.js';
import { clear as clearOfflineQueue, discard, list, retry, setOwner as setQueueOwner, startAutoFlush, subscribe, type QueuedAction } from './ui/offline-queue.js';
import { brandHeader, renderLogin } from './views/login.js';
import { renderRegister } from './views/register.js';
import { renderRegisterMerchant } from './views/register-merchant.js';
import { portalKind, portalName, registrationRoute } from './ui/portal.js';

document.title = portalName();
const root = document.getElementById('app');
if (!root) throw new Error('App container missing');

let teardown: (() => void) | null = null;

function reset(): void {
  teardown?.();
  teardown = null;
}

const GOOGLE_ERROR_MESSAGES: Record<string, string> = {
  google_denied: 'Masuk dengan Google dibatalkan.',
  GOOGLE_NOT_REGISTERED: 'Akun Google ini belum terdaftar di Cak Ed. Gunakan akun Google dengan email yang didaftarkan ke Admin.',
  APPLICATION_PENDING: 'Pendaftaran Anda sedang diverifikasi Admin. Anda dapat masuk setelah disetujui.',
  STAFF_OTP_DISABLED: 'Driver dan Admin masuk memakai akun Google.',
  GOOGLE_DISABLED: 'Masuk dengan Google belum diaktifkan di server ini.',
  GOOGLE_ALREADY_LINKED: 'Akun Google ini sudah tertaut ke akun Cak Ed lain.',
  PORTAL_NOT_ALLOWED: 'Akun ini tidak dapat masuk di portal ini. Gunakan portal yang sesuai dengan peran Anda.',
  GOOGLE_MISMATCH: 'Akun Google ini berbeda dari akun Google yang terdaftar untuk akun Cak Ed Anda.',
  INVALID_STATE: 'Tautan masuk Google tidak valid. Coba lagi.',
  STATE_EXPIRED: 'Tautan masuk Google sudah kedaluwarsa. Coba lagi.',
  PROVIDER_ERROR: 'Google tidak dapat dihubungi. Coba lagi.',
};

/** A failed Google step-up leaves the person signed in and comes back as `?stepup_error=`; read it once, then clear it. */
function takeStepUpError(): string | undefined {
  const code = new URLSearchParams(window.location.search).get('stepup_error');
  if (!code) return undefined;
  window.history.replaceState(null, '', window.location.pathname + window.location.hash);
  return GOOGLE_ERROR_MESSAGES[code] ?? 'Konfirmasi Google gagal. Coba lagi.';
}

/** Reads the one-shot `?error=` Google's callback may redirect back with, before the URL is cleared. */
function googleErrorNotice(): string | undefined {
  const code = new URLSearchParams(window.location.search).get('error');
  return code ? (GOOGLE_ERROR_MESSAGES[code] ?? 'Masuk dengan Google gagal. Coba lagi.') : undefined;
}

function showLogin(notice?: string): void {
  locationReporter.stop();
  reset();
  credentials.clear();
  window.history.replaceState(null, '', window.location.pathname);
  renderLogin(root!, { ...(notice ? { notice } : {}), onLoggedIn: enter, onRegister: (kind) => showRegister(kind) });
}

/** On the customer host the registration pages are entered from the marketplace and lead back to it; elsewhere back means the login page. */
const backFromRegister = (): void => { if (portalKind() === 'app') window.location.href = '/'; else showLogin(); };
const backLabelOption = portalKind() === 'app' ? { backLabel: 'Kembali ke Marketplace' } : {};

function showRegister(kind: 'driver' | 'merchant' = 'driver'): void {
  reset();
  window.location.hash = kind === 'merchant' ? '/daftar-merchant' : '/daftar';
  if (kind === 'merchant') renderRegisterMerchant(root!, { onBack: () => showLogin() });
  else renderRegister(root!, { onBack: () => showLogin() });
}

async function logout(): Promise<void> {
  try { await post('auth/logout', {}); } catch { /* the session may already be gone; local sign-out still applies */ }
  clearOfflineQueue();
  credentials.announceLogout();
  showLogin('Anda berhasil keluar. Sesi telah dicabut.');
}

async function enter(): Promise<void> {
  reset();
  const identity = await loadIdentity();
  setQueueOwner(identity.id ?? null);
  const app: AppContext = { identity, logout, reloadIdentity: async () => { app.identity = await loadIdentity(); } };
  const kind = shellFor(identity);
  if (kind === 'none') {
    mount(root!, h('main', { class: 'ce-auth', id: 'main' }, h('section', { class: 'ce-auth-card' }, h('div', { class: 'ce-auth-body' },
      card('Akun belum memiliki akses portal', h('p', { class: 'ce-muted' }, 'Akun ini belum memiliki peran driver atau admin. Hubungi admin Cak Ed. Pelanggan cukup memakai link invoice dari driver.')),
      button('Keluar', { onClick: () => { void logout(); } })))));
    return;
  }
  // A reload keeps the screen the user was on; only a fresh sign-in starts at the home screen.
  if (!window.location.hash || window.location.hash.startsWith('#/daftar')) window.location.hash = kind === 'driver' || kind === 'merchant' ? '/beranda' : '/dashboard';
  // Dynamic import per shell: a static import here would make the browser fetch all three shells' module
  // graphs (and every view they import) on every portal host, even though each host only ever uses one.
  teardown = kind === 'driver' ? (await import('./shell/driver.js')).mountDriverShell(root!, app)
    : kind === 'merchant' ? (await import('./shell/merchant.js')).mountMerchantShell(root!, app)
    : (await import('./shell/admin.js')).mountAdminShell(root!, app);
}

onSessionExpired(() => showLogin('Sesi berakhir. Masuk kembali untuk melanjutkan.'));

function showLoading(): void {
  reset();
  mount(root!, h('main', { class: 'ce-auth', id: 'main' }, h('section', { class: 'ce-auth-card' }, brandHeader(portalName().toUpperCase(), 'Memuat sesi Anda…'))));
}

function showUnreachable(): void {
  reset();
  mount(root!, h('main', { class: 'ce-auth', id: 'main' }, h('section', { class: 'ce-auth-card' }, brandHeader(portalName().toUpperCase(), 'Tidak dapat terhubung ke layanan.'),
    h('div', { class: 'ce-auth-body' }, h('p', { class: 'ce-muted' }, 'Sesi Anda masih tersimpan. Periksa koneksi internet lalu coba lagi.'), button('Coba lagi', { variant: 'primary', icon: 'refresh', full: true, onClick: () => { void boot(); } })))));
}

/** Reopening the app, or reloading it, restores the session from the refresh cookie instead of asking for a new OTP. */
async function boot(): Promise<void> {
  const registering = registrationRoute();
  if (registering === 'merchant') { renderRegisterMerchant(root!, { onBack: backFromRegister, ...backLabelOption }); return; }
  if (registering === 'driver') { renderRegister(root!, { onBack: backFromRegister, ...backLabelOption }); return; }
  const googleNotice = googleErrorNotice();
  const stepUpNotice = takeStepUpError();
  showLoading();
  const state = await restoreSession();
  if (state === 'unreachable') { showUnreachable(); return; }
  if (state === 'denied') { showLogin(googleNotice); return; }
  try { await enter(); if (stepUpNotice) toast(stepUpNotice, 'error'); } catch { if (credentials.token) showUnreachable(); else showLogin(googleNotice); }
}

// A thin banner tells people why nothing loads when the phone loses signal.
const offlineBanner = h('div', { class: 'ce-offline', role: 'status', hidden: true }, 'Tidak ada koneksi internet. Aksi baru belum dapat dikirim sampai tersambung kembali.');
const queueChip = h('button', { type: 'button', class: 'ce-offline-queue', hidden: true }) as HTMLButtonElement;
queueChip.addEventListener('click', () => openQueuePanel());
document.body.append(offlineBanner, queueChip);
const syncOnline = () => { offlineBanner.hidden = navigator.onLine; };
window.addEventListener('online', syncOnline);
window.addEventListener('offline', syncOnline);
syncOnline();

/** Progress/self-input actions queued while offline (AC-DRV-007): a small chip so the driver always knows what is still waiting, and can resolve a conflict by hand. */
subscribe((items) => {
  queueChip.hidden = items.length === 0;
  const conflicts = items.filter((item) => item.status === 'conflict').length;
  queueChip.textContent = conflicts ? conflicts + ' perlu ditinjau' : items.length + ' menunggu sinkron';
  queueChip.classList.toggle('is-conflict', conflicts > 0);
});

function openQueuePanel(): void {
  const body = h('div', { class: 'ce-stack' });
  const paint = () => mount(body, list().map((item) => queueRow(item, paint)));
  paint();
  openDialog({ title: 'Antrian offline', body });
}

function queueRow(item: QueuedAction, onChange: () => void): HTMLElement {
  return h('article', { class: 'ce-list-item' },
    h('div', null, h('strong', null, item.label), h('br', null),
      h('small', { class: item.status === 'conflict' ? 'ce-hint-danger' : 'ce-hint' }, item.status === 'conflict' ? item.error ?? 'Gagal disinkronkan.' : 'Menunggu koneksi untuk dikirim otomatis.')),
    item.status === 'conflict'
      ? h('div', { class: 'ce-row' }, button('Coba lagi', { icon: 'refresh', size: 'sm', onClick: () => { retry(item.id); onChange(); } }), button('Buang', { icon: 'x', variant: 'ghost', size: 'sm', onClick: () => { discard(item.id); onChange(); } }))
      : button('Buang', { icon: 'x', variant: 'ghost', size: 'sm', onClick: () => { discard(item.id); onChange(); } }));
}

startAutoFlush();

if ('serviceWorker' in navigator) window.addEventListener('load', () => { void navigator.serviceWorker.register('/sw.js').catch(() => undefined); });

void boot();
