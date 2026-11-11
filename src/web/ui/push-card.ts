import { button, card, toast, withBusy } from './components.js';
import { h } from './dom.js';
import { enablePush, pushBlockedReason, pushPermission, syncPush } from './push.js';

/**
 * "Notifikasi" card for a signed-in customer in the marketplace app: the status of push on this device and the one button to allow it.
 * The same subscription then receives driver messages and progress of every order this customer places.
 */
export function customerPushCard(): HTMLElement {
  const status = h('p', { class: 'ce-muted' });
  const enable = button('Aktifkan Notifikasi Di Perangkat Ini', { variant: 'primary', icon: 'bell', full: true, onClick: (_event, target) => {
    void withBusy(target, async () => {
      const ok = await enablePush('/sw.js', 'push/subscribe');
      draw();
      toast(ok ? 'Notifikasi Diaktifkan Di Perangkat Ini.' : 'Notifikasi Tidak Dapat Diaktifkan. Periksa Izin Notifikasi Peramban Anda.', ok ? 'success' : 'error');
    });
  } });
  function draw(): void {
    const permission = pushPermission();
    if (permission === 'unsupported') status.textContent = pushBlockedReason() ?? 'Peramban Ini Tidak Mendukung Notifikasi Push.';
    else if (permission === 'granted') status.textContent = 'Notifikasi Aktif Di Perangkat Ini. Pesan Dari Driver Dan Kabar Pesanan Anda Langsung Muncul Di HP.';
    else if (permission === 'denied') status.textContent = 'Notifikasi Diblokir Di Pengaturan Peramban. Aktifkan Lewat Pengaturan Situs Untuk Menerima Kabar Pesanan.';
    else status.textContent = 'Aktifkan Supaya Pesan Dari Driver Dan Kabar Pesanan Anda Langsung Muncul Di HP, Walau Aplikasi Sedang Tertutup.';
    enable.hidden = permission !== 'default';
  }
  draw();
  // Browsers rotate push endpoints now and then: refresh the stored subscription whenever this card is shown.
  if (pushPermission() === 'granted') void syncPush('/sw.js', 'push/subscribe');
  return card('Notifikasi', [status, enable]);
}
