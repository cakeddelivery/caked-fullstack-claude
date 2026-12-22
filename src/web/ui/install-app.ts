import { portalKind } from './portal.js';
import { button, openDialog, toast } from './components.js';
import { h } from './dom.js';
import { icon } from './icons.js';

// "Pasang Aplikasi" (install to the home screen). Chrome/Edge on Android and desktop hand the page a one-shot install prompt that
// must be caught as soon as the script loads; iOS Safari and other browsers have none, so they get step-by-step instructions instead.
type InstallPrompt = Event & { prompt(): Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> };
let deferred: InstallPrompt | null = null;
let installed = false;
const listeners = new Set<() => void>();
const notify = (): void => { for (const listener of listeners) listener(); };

window.addEventListener('beforeinstallprompt', (event) => { event.preventDefault(); deferred = event as InstallPrompt; notify(); });
window.addEventListener('appinstalled', () => { deferred = null; installed = true; notify(); });

/** True when this page is already running as the installed app. */
export function isInstalledApp(): boolean {
  const standalone = typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches;
  return installed || standalone || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

type Platform = 'ios-safari' | 'ios-other' | 'android' | 'desktop-chromium' | 'other';
export function detectPlatform(userAgent = navigator.userAgent, touchPoints = navigator.maxTouchPoints): Platform {
  const ios = /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && touchPoints > 1);
  if (ios) return /CriOS|FxiOS|EdgiOS|OPiOS|GSA\//.test(userAgent) ? 'ios-other' : 'ios-safari';
  if (/Android/.test(userAgent)) return 'android';
  return /Chrome\/|Edg\//.test(userAgent) && !/OPR\//.test(userAgent) ? 'desktop-chromium' : 'other';
}

const APP_NAME: Record<string, string> = { admin: 'Cak Ed Admin', driver: 'Cak Ed Driver', merchant: 'Cak Ed Merchant' };
const appName = (): string => APP_NAME[portalKind()] ?? 'Cak Ed';

const STEPS: Record<Platform, { intro: string; steps: string[] }> = {
  'ios-safari': { intro: 'Di iPhone/iPad, aplikasi dipasang lewat tombol Bagikan di Safari.', steps: ['Ketuk tombol Bagikan (kotak dengan panah ke atas) di bagian bawah atau atas Safari.', 'Gulir menu ke bawah lalu pilih "Tambahkan Ke Layar Utama".', 'Ketuk "Tambah" di pojok kanan atas. Ikon aplikasi muncul di layar utama.'] },
  'ios-other': { intro: 'Di iPhone/iPad, aplikasi paling aman dipasang lewat Safari.', steps: ['Salin alamat halaman ini lalu buka di Safari.', 'Ketuk tombol Bagikan (kotak dengan panah ke atas).', 'Pilih "Tambahkan Ke Layar Utama", lalu ketuk "Tambah".'] },
  android: { intro: 'Pasang lewat menu Chrome (atau browser lain yang mendukung).', steps: ['Ketuk menu titik tiga (⋮) di pojok kanan atas browser.', 'Pilih "Instal Aplikasi" atau "Tambahkan Ke Layar Utama".', 'Ketuk "Instal" atau "Tambah". Ikon aplikasi muncul di layar utama.'] },
  'desktop-chromium': { intro: 'Pasang dari Chrome atau Edge di komputer.', steps: ['Klik ikon Instal di ujung kanan kolom alamat, atau menu titik tiga (⋮) lalu "Instal ' + appName() + '" / "Simpan Dan Bagikan".', 'Klik "Instal" pada kotak yang muncul.'] },
  other: { intro: 'Browser ini belum menyediakan tombol pasang otomatis.', steps: ['Buka halaman ini di Chrome atau Edge (Android/komputer) atau Safari (iPhone/iPad).', 'Cari menu "Instal Aplikasi" atau "Tambahkan Ke Layar Utama" di menu browser.'] },
};

/** Step-by-step guide for browsers that cannot show the install prompt themselves. */
export function openInstallGuide(): void {
  const guide = STEPS[detectPlatform()];
  openDialog({ title: 'Pasang ' + appName(), body: h('div', { class: 'ce-stack' },
    h('p', { class: 'ce-muted ce-desc-hide' }, guide.intro + ' Setelah terpasang, aplikasi dibuka dari layar utama seperti aplikasi biasa.'),
    h('ol', { class: 'ce-install-steps' }, guide.steps.map((step) => h('li', null, step)))) });
}

/** Runs the native install prompt when the browser offered one, otherwise opens the guide. */
export async function installApp(): Promise<void> {
  const prompt = deferred;
  if (!prompt) { openInstallGuide(); return; }
  deferred = null;
  notify();
  await prompt.prompt();
  const { outcome } = await prompt.userChoice;
  if (outcome === 'accepted') toast('Aplikasi Sedang Dipasang.', 'success');
}

/** Install button for the login page; null when the app is already installed. */
export function installLoginButton(): HTMLElement | null {
  if (isInstalledApp()) return null;
  const node = button('Pasang Aplikasi ' + appName(), { variant: 'ghost', full: true, icon: 'download', onClick: () => { void installApp(); } });
  const sync = (): void => { node.hidden = isInstalledApp(); };
  listeners.add(sync);
  return node;
}

/** Same action as a row for account/profile pages (matches the other tappable rows there); null when already installed. */
export function installTile(): HTMLElement | null {
  if (isInstalledApp()) return null;
  const tile = h('button', { type: 'button', class: 'ce-list-item ce-tappable-row', onClick: () => { void installApp(); } },
    h('div', null, h('strong', null, 'Pasang Aplikasi ' + appName()), h('small', { class: 'ce-desc-hide' }, 'Buka Dari Layar Utama Seperti Aplikasi Biasa')),
    icon('download', { size: 18 }));
  const sync = (): void => { tile.hidden = isInstalledApp(); };
  listeners.add(sync);
  return tile;
}
