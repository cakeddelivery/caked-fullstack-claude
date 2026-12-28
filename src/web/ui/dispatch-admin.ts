import { ApiError, get, post } from './api.js';
import { badge, button, friendlyError, keyValues, openDialog, toast } from './components.js';
import { h, mount } from './dom.js';
import { rupiah } from './format.js';
import { liveRefresh } from './realtime.js';

/** Dispatch (Cak Ed, 12 Nov 2026): an order no STAY driver took pops up for Ops Admin on any admin page, with the drivers to pick from. */
type Candidate = { id: string; driver_code: string; name: string; active_orders: number; enough_balance: boolean; distance_m: number | null; queue_position?: number; stay_minutes?: number | null; match_label?: string; gps_off?: boolean };
type Pending = {
  order_id: string; order_code: string; service_name: string; customer_name: string; outlet_name: string | null; pickup_address: string | null; pickup_region: string | null;
  destination_address: string | null; destination_region: string | null; delivery_fee: number; total_amount: number; payment_method: string;
  offered_count: number; declined_count: number; ignored_count: number; stay: Candidate[]; recommended: Candidate[];
};

const distance = (meters: number): string => (meters < 1000 ? meters + ' m' : (meters / 1000).toFixed(1).replace('.', ',') + ' km');

function chime(): void {
  try {
    const context = new AudioContext();
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.frequency.value = 880;
    gain.gain.setValueAtTime(0.0001, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.4, context.currentTime + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.5);
    oscillator.connect(gain).connect(context.destination);
    oscillator.start();
    oscillator.stop(context.currentTime + 0.55);
    oscillator.onended = () => { void context.close().catch(() => undefined); };
  } catch { /* sound is optional */ }
}

export function watchDispatchForAdmin(host: HTMLElement): void {
  /** Orders the admin chose to handle later in this session; they stay reachable from Order Dan Invoice. */
  const snoozed = new Set<string>();
  let openFor: string | null = null;

  const show = (item: Pending): void => {
    openFor = item.order_id;
    const candidates = [...item.stay, ...item.recommended];
    let picked: string | null = candidates.find((row) => row.enough_balance)?.id ?? null;
    const list = h('div', { class: 'ce-dispatch-list', role: 'radiogroup', 'aria-label': 'Pilih Driver' });
    const submit = button('Tugaskan Driver', { variant: 'primary', icon: 'user' });
    const draw = (): void => {
      mount(list, candidates.map((row) => h('button', { type: 'button', class: 'ce-dispatch-driver' + (picked === row.id ? ' is-picked' : ''), role: 'radio', 'aria-checked': String(picked === row.id), disabled: !row.enough_balance, onClick: () => { picked = row.id; draw(); } },
        h('span', { class: 'ce-dispatch-name' }, h('strong', null, row.name), h('small', null, row.driver_code)),
        h('span', { class: 'ce-dispatch-meta' },
          row.queue_position !== undefined ? badge('Antrean ' + row.queue_position, 'info') : badge(row.match_label ?? 'Terdekat', row.match_label === 'Alamat Sama' ? 'success' : row.match_label === 'Sejalan' ? 'info' : 'neutral'),
          row.queue_position !== undefined ? (row.stay_minutes !== null && row.stay_minutes !== undefined ? h('small', null, 'Stay ' + row.stay_minutes + ' Menit') : null) : h('small', null, row.active_orders + ' Order Sedang Dikerjakan'),
          row.distance_m !== null ? h('small', null, distance(row.distance_m) + ' Dari Titik Jemput') : null,
          row.gps_off ? badge('GPS Mati', 'danger', 'pin') : null,
          row.enough_balance ? null : badge('Saldo Kurang', 'danger')))));
      submit.disabled = !picked;
    };
    draw();
    const later = button('Nanti Saja', { variant: 'ghost' });
    const dialog = openDialog({
      title: 'Order ' + item.order_code + ' Belum Dapat Driver', guard: false,
      body: h('div', { class: 'ce-stack' },
        h('p', { class: 'ce-muted ce-keep' }, 'Sudah Ditawarkan Ke ' + item.offered_count + ' Driver (' + item.declined_count + ' Menolak, ' + item.ignored_count + ' Tidak Menjawab). Mohon Pilih Driver.'),
        keyValues([['Layanan', item.service_name], ['Pelanggan', item.customer_name], ...(item.outlet_name ? [['Outlet / Toko', item.outlet_name] as const] : []),
          ['Alamat Jemput', [item.pickup_address, item.pickup_region].filter(Boolean).join(' · ') || '-'], ['Alamat Tujuan', [item.destination_address, item.destination_region].filter(Boolean).join(' · ') || '-'], ['Ongkir', rupiah(item.delivery_fee)]]),
        h('strong', null, item.stay.length ? 'Driver ON BID: Antrean Stay Dan Yang Sedang Jalan' : 'Antrean Stay Kosong. Rekomendasi Driver ON BID Yang Sedang Jalan'),
        candidates.length ? list : h('p', { class: 'ce-muted ce-keep' }, 'Belum Ada Driver ON BID Di Area Ini. Order Tetap Menunggu Di Order Dan Invoice.')),
      footer: h('div', { class: 'ce-sticky-action-row' }, later, submit),
      onClose: () => { if (openFor === item.order_id) { snoozed.add(item.order_id); openFor = null; } },
    });
    later.addEventListener('click', () => dialog.close());
    submit.addEventListener('click', () => {
      if (!picked) return;
      submit.disabled = true;
      post('admin/orders/' + item.order_id + '/assign-driver', { driver_id: picked }).then(() => { toast('Driver Berhasil Ditugaskan.', 'success'); dialog.close(); },
        (error: unknown) => { submit.disabled = false; toast(error instanceof ApiError ? friendlyError(error) : 'Driver Gagal Ditugaskan.', 'error'); });
    });
    chime();
  };

  const check = async (): Promise<void> => {
    if (openFor) return;
    try {
      const { data } = await get<{ items: Pending[] }>('admin/dispatch/pending', { retry: false });
      const next = data.items.find((item) => !snoozed.has(item.order_id));
      if (next && !openFor && !document.querySelector('dialog[open]')) show(next);
    } catch { /* offline or no access: try again at the next signal */ }
  };
  liveRefresh(host, ['orders'], check, 15_000, true);
  void check();
}
