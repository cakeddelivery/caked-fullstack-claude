import { button, openDialog, toast, withBusy } from './components.js';
import { h } from './dom.js';
import { enablePush, pushBlockedReason, pushPermission, syncPush } from './push.js';

const SNOOZE_KEY = 'ce-push-prompt-until';
const SNOOZE_MS = 24 * 60 * 60 * 1000;
const readSnooze = (): number => { try { return Number(localStorage.getItem(SNOOZE_KEY)) || 0; } catch { return 0; } };
const writeSnooze = (): void => { try { localStorage.setItem(SNOOZE_KEY, String(Date.now() + SNOOZE_MS)); } catch { /* private mode: the prompt just returns next launch */ } };

/**
 * Staff and driver apps: after sign-in, either refresh the subscription (notifications already allowed) or explain the benefit
 * in our own dialog first and let the person tap to allow (browsers, iOS above all, accept the permission prompt only from a tap).
 * Shown at most once a day, and never while the browser has the site blocked.
 */
export function setupPush(): void {
  const permission = pushPermission();
  if (permission === 'granted') { void syncPush('/sw.js', 'push/subscribe'); return; }
  if (permission === 'denied' || Date.now() < readSnooze()) return;
  const blocked = pushBlockedReason();
  // A phone that cannot receive push yet (iPhone in Safari) gets the one-line reason, not a button that cannot work.
  const body = h('p', null, blocked ?? 'Aktifkan Notifikasi Supaya Kabar Penting (Order Baru, Chat Pelanggan, Verifikasi Top-up, Pengumuman Admin) Langsung Muncul Di HP Ini, Walau Aplikasi Sedang Tertutup. Ketuk Notifikasi Untuk Langsung Membuka Halamannya.');
  const dialog = openDialog({
    title: blocked ? 'Notifikasi Belum Bisa Aktif' : 'Aktifkan Notifikasi?', body,
    footer: [
      button(blocked ? 'Mengerti' : 'Nanti Saja', { variant: 'ghost', onClick: () => { writeSnooze(); dialog.close(); } }),
      ...(blocked ? [] : [button('Aktifkan Notifikasi', { variant: 'primary', icon: 'bell', onClick: (_event: Event, target: HTMLButtonElement) => {
        void withBusy(target, async () => {
          const ok = await enablePush('/sw.js', 'push/subscribe');
          toast(ok ? 'Notifikasi Diaktifkan Di Perangkat Ini.' : 'Notifikasi Tidak Dapat Diaktifkan. Periksa Izin Notifikasi Peramban Anda.', ok ? 'success' : 'error');
          if (!ok) writeSnooze();
          dialog.close();
        });
      } })]),
    ],
  });
}
