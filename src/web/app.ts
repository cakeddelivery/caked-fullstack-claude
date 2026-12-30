import { watchForNewVersion } from './ui/auto-update.js';
import { initTheme } from './ui/theme.js';
import './ui/no-zoom.js';
import './ui/nav-inset.js';
import { isElevated, loadIdentity, shellFor, type AppContext, type Identity } from './session.js';
import { credentials, get, onSessionExpired, onStepUp, post, refreshSession, restoreSession } from './ui/api.js';
import { button, card, openDialog, toast } from './ui/components.js';
import { h, mount } from './ui/dom.js';
import { locationReporter } from './ui/location-reporter.js';
import { pruneCache, recallIdentity, rememberIdentity } from './ui/offline-cache.js';
import { clear as clearOfflineQueue, discard, list, retry, setOwner as setQueueOwner, startAutoFlush, subscribe, type QueuedAction } from './ui/offline-queue.js';
import { brandHeader, renderLogin } from './views/login.js';
import { playSplash, splashWanted } from './ui/splash.js';
import { renderRegister } from './views/register.js';
import { renderRegisterMerchant } from './views/register-merchant.js';
import { portalKind, portalName, registrationRoute, staffRegistrationToken } from './ui/portal.js';
import { renderRegisterStaff } from './views/register-staff.js';

initTheme();
document.title = portalName();
const root = document.getElementById('app');
if (!root) throw new Error('App Container Missing');

let teardown: (() => void) | null = null;

let stopSounds: (() => void) | null = null;

function reset(): void {
  stopSounds?.();
  stopSounds = null;
  onStepUp(null);
  document.querySelector<HTMLDialogElement>('dialog.ce-step-up-popup')?.close();
  teardown?.();
  teardown = null;
}

const GOOGLE_ERROR_MESSAGES: Record<string, string> = {
  google_denied: 'Masuk Dengan Google Dibatalkan.',
  GOOGLE_NOT_REGISTERED: 'Akun Google Ini Belum Terdaftar Di Cak Ed. Gunakan Akun Google Dengan Email Yang Didaftarkan Ke Admin.',
  APPLICATION_PENDING: 'Pendaftaran Anda Sedang Diverifikasi Admin. Anda Dapat Masuk Setelah Disetujui.',
  STAFF_OTP_DISABLED: 'Driver Dan Admin Masuk Memakai Akun Google.',
  GOOGLE_DISABLED: 'Masuk Dengan Google Belum Diaktifkan Di Server Ini.',
  GOOGLE_ALREADY_LINKED: 'Akun Google Ini Sudah Tertaut Ke Akun Cak Ed Lain.',
  PORTAL_NOT_ALLOWED: 'Akun Ini Tidak Dapat Masuk Di Portal Ini. Gunakan Portal Yang Sesuai Dengan Peran Anda.',
  GOOGLE_MISMATCH: 'Akun Google Ini Berbeda Dari Akun Google Yang Terdaftar Untuk Akun Cak Ed Anda.',
  INVALID_STATE: 'Tautan Masuk Google Tidak Valid. Coba Lagi.',
  STATE_EXPIRED: 'Tautan Masuk Google Sudah Kedaluwarsa. Coba Lagi.',
  PROVIDER_ERROR: 'Google Tidak Dapat Dihubungi. Coba Lagi.',
};

/** Confirming with Google reloads the page: `?stepup=ok` or `?stepup_error=` says how it went. Read it once, then clear it. */
function takeStepUpReturn(): { error?: string; forgotPin: boolean } | null {
  const query = new URLSearchParams(window.location.search);
  const code = query.get('stepup_error');
  if (!code && query.get('stepup') !== 'ok') return null;
  window.history.replaceState(null, '', window.location.pathname + window.location.hash);
  return { ...(code ? { error: GOOGLE_ERROR_MESSAGES[code] ?? 'Konfirmasi Google Gagal. Coba Lagi.' } : {}), forgotPin: query.get('forgot_pin') === '1' };
}

/** Reads the one-shot `?error=` Google's callback may redirect back with, before the URL is cleared. */
function googleErrorNotice(): string | undefined {
  const code = new URLSearchParams(window.location.search).get('error');
  return code ? (GOOGLE_ERROR_MESSAGES[code] ?? 'Masuk Dengan Google Gagal. Coba Lagi.') : undefined;
}

function showLogin(notice?: string, keepRoute = false): void {
  locationReporter.stop();
  reset();
  credentials.clear();
  // A link that needs a sign-in (WhatsApp notice) keeps its screen, so signing in lands there instead of on the home screen.
  window.history.replaceState(null, '', keepRoute ? window.location.pathname + window.location.hash : window.location.pathname);
  // Google refuses to open inside a frame: in the side panel the admin signs in on a normal tab first.
  if (!notice && window.location.pathname === '/panel' && window.self !== window.top) notice = 'Login Google: Tekan "Masuk Di Tab" Di Atas, Masuk Di Sana, Lalu Tekan "Muat Ulang".';
  const draw = () => renderLogin(root!, { ...(notice ? { notice } : {}), onLoggedIn: async () => { await enter(); }, onRegister: (kind) => showRegister(kind) });
  // The launch splash plays once per session and only on a plain start (not after a logout notice or a Google error).
  if (!notice && splashWanted()) {
    // The login is drawn when the splash starts to fade and rises into place underneath it (crossfade, no blank flash).
    void playSplash(() => { draw(); root!.firstElementChild?.classList.add('ce-auth-enter'); });
  } else draw();
  warmShellWhenIdle();
}

/** On the customer host the registration pages are entered from the marketplace and lead back to it; elsewhere back means the login page. */
const backFromRegister = (): void => { if (portalKind() === 'app') window.location.href = '/'; else showLogin(); };
const backLabelOption = portalKind() === 'app' ? { backLabel: 'Kembali Ke Marketplace' } : {};

function showRegister(kind: 'driver' | 'merchant' = 'driver'): void {
  reset();
  window.location.hash = kind === 'merchant' ? '/daftar-merchant' : '/daftar';
  if (kind === 'merchant') renderRegisterMerchant(root!, { onBack: () => showLogin() });
  else renderRegister(root!, { onBack: () => showLogin() });
}

async function logout(): Promise<void> {
  try { await post('auth/logout', {}); } catch { /* the session may already be gone; local sign-out still applies */ }
  clearOfflineQueue();
  // Panel chats/drafts/invoices are cleared on logout from any tab, not only from /panel (shared PC).
  await import('./views/wa-panel.js').then((module) => { module.clearPanelData(); }, () => undefined);
  credentials.announceLogout();
  showLogin('Anda Berhasil Keluar. Sesi Telah Dicabut.');
}

/**
 * Downloads this portal's screens ahead of need (while the password is typed, or while the session is checked), so the home screen
 * does not start that download only after signing in. A failure is ignored here; `enter` asks for the same file again.
 */
function warmShell(): void {
  const kind = portalKind();
  if (!navigator.onLine) return;
  if (kind === 'driver') void import('./shell/driver.js').catch(() => undefined);
  else if (kind === 'admin') void import('./shell/admin.js').catch(() => undefined);
  else if (kind === 'merchant') void import('./shell/merchant.js').catch(() => undefined);
}

/** After the login screen and its pictures are in, so the download never delays what is on screen. */
function warmShellWhenIdle(): void {
  const later = () => window.setTimeout(warmShell, 200);
  if (document.readyState === 'complete') later(); else window.addEventListener('load', later, { once: true });
}

/** True while the app runs on the identity remembered from the last sign-in because it was opened with no signal (the Driver can still work: see offline-queue). */
let offlineStart = false;

/** Opens the portal of the signed-in account; null when the account has none, or must first change its password. */
async function enter(remembered?: Identity): Promise<AppContext | null> {
  reset();
  const identity = remembered ?? await loadIdentity();
  if (!remembered) { void rememberIdentity(identity); void pruneCache(); }
  setQueueOwner(identity.id ?? null);
  const app: AppContext = { identity, logout, reloadIdentity: async () => { if (!offlineStart) app.identity = await loadIdentity(); } };
  // The PIN is asked on top of whatever is open, at the action that needs it, on every portal.
  onStepUp({
    ask: async (reason) => (await import('./views/account.js')).askStepUp(app, reason),
    // The PIN may have been entered in another tab: ask the server before asking the person.
    verified: async () => { if (!isElevated(app.identity)) await app.reloadIdentity(); return isElevated(app.identity); },
  });
  const kind = shellFor(identity);
  if (kind === 'none') {
    mount(root!, h('main', { class: 'ce-auth', id: 'main' }, h('section', { class: 'ce-auth-card' }, h('div', { class: 'ce-auth-body' },
      card('Akun Belum Memiliki Akses Portal', h('p', { class: 'ce-muted' }, 'Akun Ini Belum Memiliki Peran Driver Atau Admin. Hubungi Admin Cak Ed. Pelanggan Cukup Memakai Link Invoice Dari Driver.')),
      button('Keluar', { onClick: () => { void logout(); } })))));
    return null;
  }
  if ((kind === 'driver' || kind === 'admin') && identity.must_change_password && !remembered) {
    const { renderForcePasswordChange } = await import('./views/force-password.js');
    renderForcePasswordChange(root!, { onDone: () => { void enter(); }, onLogout: () => { void logout(); } });
    return null;
  }
  // A reload keeps the screen the user was on; only a fresh sign-in starts at the home screen.
  if (!window.location.hash || window.location.hash.startsWith('#/daftar')) window.location.hash = kind === 'driver' || kind === 'merchant' ? '/beranda' : kind === 'duty' ? '/keuangan' : '/dashboard';
  // The Chrome side panel next to WhatsApp Web shows its own page instead of the whole Admin shell. No other shell opens in it.
  if (window.location.pathname === '/panel') {
    if (kind !== 'admin') {
      mount(root!, h('main', { class: 'ce-auth', id: 'main' }, h('section', { class: 'ce-auth-card' }, h('div', { class: 'ce-auth-body' },
        card('Panel Khusus Admin', h('p', { class: 'ce-muted' }, 'Akun Ini Tidak Bisa Memakai Panel Order.')),
        button('Keluar', { onClick: () => { void logout(); } })))));
      return null;
    }
    teardown = (await import('./views/wa-panel.js')).mountWaPanel(root!, app);
    return app;
  }
  // Dynamic import per shell: a static import here would make the browser fetch all three shells' module
  // graphs (and every view they import) on every portal host, even though each host only ever uses one.
  teardown = kind === 'duty' ? (await import('./shell/duty-phone.js')).mountDutyPhoneShell(root!, app)
    : kind === 'driver' ? (await import('./shell/driver.js')).mountDriverShell(root!, app)
    : kind === 'merchant' ? (await import('./shell/merchant.js')).mountMerchantShell(root!, app)
    : await Promise.all([import('./shell/admin.js'), get<{ id: string; code: string; name: string }[]>('admin/partners/menu').then((result) => result.data, () => [])])
      .then(([shell, partners]) => shell.mountAdminShell(root!, app, partners));
  // Push notifications for the driver and the staff apps (the merchant portal has none yet); never while the app runs offline.
  // Warm the stored copy of the order form so the first "Order Baru" of the session also opens instantly.
  if (kind === 'driver' && !offlineStart) void import('./ui/offline-cache.js').then((module) => module.getCached('driver/order-form')).catch(() => undefined);
  if ((kind === 'driver' || kind === 'admin') && !offlineStart) void import('./ui/push-setup.js').then((module) => { module.setupPush(); });
  if ((kind === 'driver' || kind === 'admin' || kind === 'duty') && !offlineStart) void import('./ui/sounds.js').then((module) => { stopSounds?.(); stopSounds = module.startSoundCues(identity.roles.map((grant) => grant.role)); });
  return app;
}

onSessionExpired(() => showLogin('Sesi Berakhir. Masuk Kembali Untuk Melanjutkan.'));

function showLoading(): void {
  reset();
  mount(root!, h('main', { class: 'ce-auth', id: 'main' }, h('section', { class: 'ce-auth-card' }, brandHeader(portalName().toUpperCase(), 'Memuat Sesi Anda…'))));
}

function showUnreachable(): void {
  reset();
  mount(root!, h('main', { class: 'ce-auth', id: 'main' }, h('section', { class: 'ce-auth-card' }, brandHeader(portalName().toUpperCase(), 'Tidak Dapat Terhubung Ke Layanan.'),
    h('div', { class: 'ce-auth-body' }, h('p', { class: 'ce-muted' }, 'Sesi Anda Masih Tersimpan. Periksa Koneksi Internet Lalu Coba Lagi.'), button('Coba Lagi', { variant: 'primary', icon: 'refresh', full: true, onClick: () => { void boot(); } })))));
}

/** No signal at all at start-up: a Driver who signed in on this phone before can still open the app and record transactions; they are sent once the connection is back. */
async function enterOffline(): Promise<boolean> {
  const remembered = await recallIdentity<Identity>();
  if (!remembered || shellFor(remembered) !== 'driver') return false;
  offlineStart = true;
  await enter(remembered);
  syncOnline();
  return true;
}

/** Reopening the app, or reloading it, restores the session from the refresh cookie instead of asking for a new OTP. */
async function boot(): Promise<void> {
  const staffToken = staffRegistrationToken();
  if (staffToken) { renderRegisterStaff(root!, staffToken, { onBack: () => { window.location.href = '/'; } }); return; }
  const registering = registrationRoute();
  if (registering === 'merchant') { renderRegisterMerchant(root!, { onBack: backFromRegister, ...backLabelOption }); return; }
  if (registering === 'driver') { renderRegister(root!, { onBack: backFromRegister, ...backLabelOption }); return; }
  const googleNotice = googleErrorNotice();
  const stepUpReturn = takeStepUpReturn();
  showLoading();
  // A signed-in phone goes straight to the portal: fetch its screens while the session is being renewed.
  if (document.cookie.split(';').some((part) => part.trim() === 'ce_s=1')) warmShell();
  const state = await restoreSession();
  if (state === 'unreachable') { if (await enterOffline()) return; showUnreachable(); return; }
  if (state === 'denied') { showLogin(googleNotice, true); return; }
  try {
    const app = await enter();
    if (stepUpReturn?.error) toast(stepUpReturn.error, 'error');
    else if (stepUpReturn && app) void import('./views/account.js').then((module) => { module.resumeStepUp(app, stepUpReturn.forgotPin); }).catch(() => undefined);
  } catch { if (await enterOffline()) return; if (credentials.token) showUnreachable(); else showLogin(googleNotice); }
}

// A thin banner tells people why nothing loads when the phone loses signal.
const offlineBanner = h('div', { class: 'ce-offline', role: 'status', hidden: true }, 'Tidak Ada Koneksi Internet. Transaksi Yang Anda Input Tersimpan Di HP Dan Terkirim Otomatis Saat Tersambung Kembali.');
const queueChip = h('button', { type: 'button', class: 'ce-offline-queue', hidden: true }) as HTMLButtonElement;
queueChip.addEventListener('click', () => openQueuePanel());
document.body.append(offlineBanner, queueChip);
const syncOnline = () => { offlineBanner.hidden = navigator.onLine && !(offlineStart && !credentials.token); };
window.addEventListener('online', () => {
  syncOnline();
  if (!offlineStart) return;
  void refreshSession().then((state) => {
    if (state === 'ok') { offlineStart = false; syncOnline(); toast('Koneksi Kembali. Transaksi Yang Tersimpan Dikirim Otomatis.', 'success'); }
    else if (state === 'denied') { offlineStart = false; showLogin('Sesi Berakhir. Masuk Kembali; Transaksi Yang Tersimpan Tetap Aman Dan Dikirim Setelah Masuk.'); }
  });
});
window.addEventListener('offline', syncOnline);
syncOnline();

/** Progress/self-input actions queued while offline (AC-DRV-007): a small chip so the driver always knows what is still waiting, and can resolve a conflict by hand. */
subscribe((items) => {
  queueChip.hidden = items.length === 0;
  const conflicts = items.filter((item) => item.status === 'conflict').length;
  queueChip.textContent = conflicts ? conflicts + ' Perlu Ditinjau' : items.length + ' Menunggu Sinkron';
  queueChip.classList.toggle('is-conflict', conflicts > 0);
});

function openQueuePanel(): void {
  const body = h('div', { class: 'ce-stack' });
  const paint = () => mount(body, list().map((item) => queueRow(item, paint)));
  paint();
  openDialog({ title: 'Antrian Offline', body });
}

function queueRow(item: QueuedAction, onChange: () => void): HTMLElement {
  return h('article', { class: 'ce-list-item' },
    h('div', null, h('strong', null, item.label), h('br', null),
      h('small', { class: item.status === 'conflict' ? 'ce-hint-danger' : 'ce-hint' }, item.status === 'conflict' ? item.error ?? 'Gagal Disinkronkan.' : 'Menunggu Koneksi Untuk Dikirim Otomatis.')),
    item.status === 'conflict'
      ? h('div', { class: 'ce-row' }, button('Coba Lagi', { icon: 'refresh', size: 'sm', onClick: () => { retry(item.id); onChange(); } }), button('Buang', { icon: 'x', variant: 'ghost', size: 'sm', onClick: () => { discard(item.id); onChange(); } }))
      : button('Buang', { icon: 'x', variant: 'ghost', size: 'sm', onClick: () => { discard(item.id); onChange(); } }));
}

startAutoFlush();
watchForNewVersion();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => { void navigator.serviceWorker.register('/sw.js').catch(() => undefined); });
  // A tapped notification the browser could not navigate itself (see push-handlers.js): go to its page from here.
  navigator.serviceWorker.addEventListener('message', (event: MessageEvent) => {
    const message = event.data as { type?: string; url?: string } | null;
    if (message?.type !== 'ce-open' || typeof message.url !== 'string') return;
    try { const target = new URL(message.url, window.location.origin); if (target.origin === window.location.origin) window.location.href = target.href; } catch { /* ignore a malformed address */ }
  });
}

void boot();
