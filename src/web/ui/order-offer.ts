import { orderDetailLabel } from '../../shared/order-detail.js';
import { post, get, ApiError } from './api.js';
import { button, confirmDialog, friendlyError, toast } from './components.js';
import { h, mount } from './dom.js';
import { rupiah } from './format.js';
import { unlockGps } from './gps-guard.js';
import { liveRefresh } from './realtime.js';
import { playConfiguredCue } from './sounds.js';

/** Dispatch offer (Cak Ed, 12 Nov 2026): an incoming order takes over the whole screen until the driver answers or the time runs out. */
type Offer = {
  id: string; order_id: string; order_code: string; service_code?: string | null; service_name: string; outlet_name: string | null; pickup_address: string | null; pickup_region: string | null; pickup_notes: string | null;
  destination_address: string | null; destination_region: string | null; destination_notes: string | null; delivery_fee: number; commission_amount: number; net_income: number;
  payment_method: string; purchase_amount: number; total_amount: number; item_description: string | null; notes: string | null; scheduled_pickup_at: string | null; distance_to_pickup_m: number | null;
  expires_at: string; seconds_left: number; miss_count: number; miss_limit: number; requested_by_customer: boolean;
};

const PAYMENT: Record<string, string> = { CASH_COD: 'Tunai (COD)', BANK_TRANSFER: 'Transfer Bank' };
const distance = (meters: number): string => (meters < 1000 ? meters + ' m' : (meters / 1000).toFixed(1).replace('.', ',') + ' km');

/** The ring of the offer popup, repeated while it is open. The sound and the spoken line are the ones Admin chose in Pengaturan > Sound Notifikasi (cue "Order Baru Dari Dispatch", Cak Ed, 16 Nov 2026);
 * a phone that refuses audio still vibrates, and the phone's own notification sound has already rung if the app was closed. */
function ringer(): { start: () => void; stop: () => void } {
  let timer = 0;
  let first = true;
  const beep = (): void => {
    try { playConfiguredCue('dispatch_offer', first ? 'Ada order baru untuk Anda, segera cek ya' : undefined); } catch { /* silent */ }
    first = false;
    try { navigator.vibrate?.([300, 120, 300]); } catch { /* not supported */ }
  };
  return {
    start: () => { beep(); timer = window.setInterval(beep, 1600); },
    stop: () => { window.clearInterval(timer); try { navigator.vibrate?.(0); } catch { /* not supported */ } },
  };
}

/** Watches for an offer for as long as `host` (the driver shell) is on the page. */
export function watchOrderOffers(host: HTMLElement, navigate: (path: string) => void): void {
  let shown: string | null = null;
  let close: (() => void) | null = null;

  const open = (offer: Offer): void => {
    shown = offer.id;
    const ring = ringer();
    const seconds = h('strong', { class: 'ce-offer-seconds' }, String(offer.seconds_left));
    const row = (label: string, value: string | null, note?: string | null) => value ? h('div', { class: 'ce-offer-row' }, h('span', { class: 'ce-offer-label' }, label), h('span', { class: 'ce-offer-value' }, value), note ? h('span', { class: 'ce-offer-note' }, note) : null) : null;
    const accept = button('Terima Order', { variant: 'primary', full: true, large: true });
    const decline = button('Tolak', { variant: 'ghost', full: true });
    const overlay = h('div', { class: 'ce-offer', role: 'alertdialog', 'aria-modal': 'true', 'aria-label': 'Penawaran Order Masuk' },
      h('div', { class: 'ce-offer-head' }, h('span', { class: 'ce-offer-title' }, offer.requested_by_customer ? 'Pelanggan Memilih Anda!' : 'Order Masuk!'), h('span', { class: 'ce-offer-timer' }, seconds, ' detik')),
      h('div', { class: 'ce-offer-body' },
        h('div', { class: 'ce-offer-fee' }, h('span', null, 'Ongkir'), h('strong', null, rupiah(offer.delivery_fee)), h('small', null, 'Setoran ' + rupiah(offer.commission_amount) + ' · Bersih ' + rupiah(offer.net_income))),
        row('Layanan', offer.service_name, offer.order_code),
        row('Outlet / Toko', offer.outlet_name),
        row('Alamat Ambil / Jemput', offer.pickup_address, [offer.pickup_region, offer.distance_to_pickup_m !== null ? distance(offer.distance_to_pickup_m) + ' dari posisi Anda' : null, offer.pickup_notes].filter(Boolean).join(' · ') || null),
        row('Alamat Tujuan / Pengantaran', offer.destination_address, [offer.destination_region, offer.destination_notes].filter(Boolean).join(' · ') || null),
        row('Pembayaran', PAYMENT[offer.payment_method] ?? offer.payment_method, offer.purchase_amount > 0 ? 'Talangan belanja ' + rupiah(offer.purchase_amount) + ' · Total tagihan ' + rupiah(offer.total_amount) : 'Total tagihan ' + rupiah(offer.total_amount)),
        row(offer.service_code ? orderDetailLabel(offer.service_code) : 'Pesanan', offer.item_description),
        row('Catatan', offer.notes),
        row('Jadwal Jemput', offer.scheduled_pickup_at ? new Date(offer.scheduled_pickup_at).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short' }) + ' WIB' : null),
      ),
      h('div', { class: 'ce-offer-actions' }, accept, decline),
    );
    const finish = (): void => { window.clearInterval(countdown); ring.stop(); overlay.remove(); close = null; };
    close = finish;
    const countdown = window.setInterval(() => {
      const left = Math.max(0, Math.round((new Date(offer.expires_at).getTime() - Date.now()) / 1000));
      mount(seconds, String(left));
      if (left <= 0) { finish(); toast('Waktu penawaran habis. Order ditawarkan ke driver berikutnya.', 'info'); }
    }, 500);
    const busy = (state: boolean): void => { accept.disabled = state; decline.disabled = state; };
    accept.addEventListener('click', () => {
      busy(true);
      post<{ order_id: string }>('driver/offers/' + offer.id + '/accept').then(({ data }) => { finish(); toast('Order diterima. Selamat bekerja!', 'success'); navigate('/order/' + data.order_id); },
        (error: unknown) => {
          // GPS switched off: the offer stays on screen, so the driver can switch it on and still take the order in time.
          if (error instanceof ApiError && error.code === 'GPS_OFF') { busy(false); void unlockGps().then((on) => { if (on) toast('GPS Menyala. Ketuk Terima Order Lagi.', 'success'); }); return; }
          finish(); toast(error instanceof ApiError ? friendlyError(error) : 'Order gagal diterima.', 'error');
        });
    });
    decline.addEventListener('click', () => {
      const last = offer.miss_count + 1 >= offer.miss_limit;
      void confirmDialog('Tolak Order Ini?', offer.requested_by_customer
        ? 'Pelanggan memilih Anda langsung. Menolak tidak membuat Anda turun antrean; order akan dicarikan driver lain.'
        : last
        ? 'Ini penolakan atau penawaran terlewat yang ke-' + offer.miss_limit + ' hari ini. Jika ditolak, Anda turun ke urutan paling bawah antrean STAY.'
        : 'Order akan ditawarkan ke driver berikutnya. Menolak atau mengabaikan ' + offer.miss_limit + ' kali membuat Anda turun ke urutan paling bawah antrean STAY.', 'Ya, Tolak', true).then((yes) => {
        if (!yes || shown !== offer.id || !close) return;
        busy(true);
        post<{ moved_to_back: boolean }>('driver/offers/' + offer.id + '/decline').then(({ data }) => { finish(); toast(data.moved_to_back ? 'Order ditolak. Anda turun ke urutan paling bawah antrean.' : 'Order ditolak.', 'info'); },
          (error: unknown) => { finish(); toast(error instanceof ApiError ? friendlyError(error) : 'Penawaran sudah berakhir.', 'error'); });
      });
    });
    document.body.append(overlay);
    ring.start();
    accept.focus();
  };

  const check = async (): Promise<void> => {
    try {
      const { data } = await get<{ offer: Offer | null }>('driver/offers/current', { retry: false });
      if (!data.offer) { if (close) close(); shown = null; return; }
      if (data.offer.id !== shown || !close) { if (close) close(); open(data.offer); }
    } catch { /* offline or signed out: the next signal tries again */ }
  };
  liveRefresh(host, ['orders'], check, 5_000, true);
  void check();
}
