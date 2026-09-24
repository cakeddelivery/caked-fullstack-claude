import type { AppContext } from '../session.js';
import { get, post } from '../ui/api.js';
import { badge, button, card, errorState, openDialog, skeleton, toast, withBusy, type Tone } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { clock, dateOnly, rupiah } from '../ui/format.js';
import { icon, type IconName } from '../ui/icons.js';
import { locationReporter } from '../ui/location-reporter.js';
import { describeDistance, openAttendanceDialog, readPosition, type Geofence, type Position } from './attendance-dialog.js';
import type { OrderRow } from './driver-orders.js';
import { STATUS_ICON, STATUS_LABEL, statusTone } from './order-meta.js';
import { signed, type Wallet } from './driver-wallet.js';

type Home = {
  driver: {
    id: string; driver_code: string; full_name: string; area_name: string; status: string; verification_status: string; bid_status: 'OFF_BID' | 'ON_BID' | 'BREAK';
    operational_state: 'STAY' | 'ON_PROGRESS' | 'BREAK' | null; active_order_count: number; vehicle: { brand_model: string; plate_number: string; manufacture_year: number | null } | null;
    completed_order_count: number; rating: number | null; balance: number;
  };
  business_date: string;
  attendance: { checked_in: boolean; checked_out: boolean; check_in_at: string | null; check_out_at: string | null };
  geofence: Geofence;
};

/** Status is badge + icon + label (DESIGN_SYSTEM.md §8.6). OFF BID is offline, so it shows no operational state. */
function statusBadge(home: Home['driver']): { label: string; tone: Tone; icon: IconName } {
  if (home.bid_status === 'OFF_BID') return { label: 'OFFLINE · OFF BID', tone: 'neutral', icon: 'power' };
  if (home.bid_status === 'BREAK') return { label: 'BREAK', tone: 'warning', icon: 'coffee' };
  return home.operational_state === 'ON_PROGRESS' ? { label: 'ON PROGRESS', tone: 'info', icon: 'progress' } : { label: 'STAY', tone: 'success', icon: 'stay' };
}

export function renderDriverHome(host: HTMLElement, app: AppContext, navigate: (path: string) => void): void {
  mount(host, h('div', { class: 'ce-stack' }, skeleton(5)));
  let position: Position | null = null;

  async function load(): Promise<void> {
    try {
      const [{ data }, orders, rating, wallet] = await Promise.all([
        get<Home>('driver/home'), get<OrderRow[]>('driver/orders?scope=active&limit=3').catch(() => null), get<{ active: boolean; score: number }>('driver/rating').catch(() => null),
        get<Wallet>('driver/wallet').catch(() => null),
      ]);
      draw(data, orders?.data ?? [], rating?.data.active ? rating.data.score : null, wallet?.data ?? null);
    } catch (error) {
      mount(host, errorState(error instanceof Error ? error.message : 'Beranda tidak dapat dimuat.', () => renderDriverHome(host, app, navigate)));
    }
  }

  async function setStatus(target: 'ON_BID' | 'BREAK' | 'OFF_BID', trigger: HTMLButtonElement | null): Promise<void> {
    await withBusy(trigger, async () => {
      await post('driver/status', { bid_status: target });
      toast(target === 'ON_BID' ? 'Status ON BID aktif. Siap menerima order.' : target === 'BREAK' ? 'Status BREAK. Selamat beristirahat.' : 'Status OFF BID.', 'success');
      await load();
    }, (error) => {
      toast(error.message, 'error');
      if (error.code === 'ATTENDANCE_REQUIRED') void load();
    });
  }

  function openOffBreakSheet(): void {
    const sheet = openDialog({
      title: 'Mau OFF BID atau Break dulu?', variant: 'sheet',
      body: [
        h('p', { class: 'ce-muted' }, 'Kalau hanya istirahat sejenak, pilih Break. Status Anda tetap tercatat dan tidak dihitung sebagai ON BID.'),
        button([h('strong', null, 'OFF BID'), h('small', null, 'Akhiri sesi kerja hari ini')], { variant: 'primary', icon: 'power', full: true, onClick: (_event, target) => { void setStatus('OFF_BID', target).then(() => sheet.close()); } }),
        button([h('strong', null, 'Break (istirahat sejenak)'), h('small', null, 'Status menjadi BREAK')], { icon: 'coffee', full: true, onClick: (_event, target) => { void setStatus('BREAK', target).then(() => sheet.close()); } }),
        button('Batal / tetap ON BID', { variant: 'ghost', full: true, onClick: () => sheet.close() }),
      ],
    });
  }

  function draw(data: Home, activeOrders: OrderRow[], score: number | null, wallet: Wallet | null): void {
    const { driver, attendance, geofence } = data;
    locationReporter.sync(driver.bid_status);
    const state = statusBadge(driver);
    const online = driver.bid_status !== 'OFF_BID';

    const toggle = h('button', {
      type: 'button', role: 'switch', class: 'ce-switch', 'aria-checked': String(driver.bid_status === 'ON_BID'), 'aria-label': 'Status ON BID',
      onClick: (event: MouseEvent) => {
        const control = event.currentTarget as HTMLButtonElement;
        if (driver.bid_status === 'OFF_BID') {
          // Legacy rule: no check-in, no ON BID. The attendance sheet opens first and ON BID follows it.
          if (!attendance.checked_in) { openAttendanceDialog({ type: 'CHECK_IN', geofence, onDone: () => { void setStatus('ON_BID', null); } }); return; }
          void setStatus('ON_BID', control);
        } else if (driver.bid_status === 'BREAK') void setStatus('ON_BID', control);
        else openOffBreakSheet();
      },
    }, h('span', { class: 'ce-switch-knob' }));

    const locationLine = h('p', { class: 'ce-hero-note' }, icon('pin', { size: 14 }), h('span', null, 'Lokasi dibagikan · ' + describeDistance(geofence, position).text));
    if (geofence && !position) {
      void readPosition().then(
        (result) => { position = result; locationLine.lastElementChild!.textContent = 'Lokasi dibagikan · ' + describeDistance(geofence, position).text; },
        (error: unknown) => { locationLine.lastElementChild!.textContent = 'Lokasi dibagikan · ' + (error instanceof Error ? error.message : 'Lokasi tidak tersedia.'); },
      );
    }

    const hero = h('section', { class: 'ce-hero' },
      h('div', { class: 'ce-hero-top' },
        h('span', { class: 'ce-avatar ce-avatar-onbrand', 'aria-hidden': 'true' }, driver.full_name.split(/\s+/).slice(0, 2).map((word) => word[0]?.toUpperCase() ?? '').join('')),
        h('div', null, h('h1', { class: 'ce-hero-name' }, driver.full_name), h('span', { class: 'ce-hero-code' }, driver.driver_code),
          h('small', null, driver.area_name + (driver.vehicle ? ' · ' + driver.vehicle.brand_model : '')))),
      h('div', { class: 'ce-hero-stats' },
        h('span', null, icon('check', { size: 14 }), driver.completed_order_count + ' order selesai'),
        h('button', { type: 'button', class: 'ce-hero-stat-link', onClick: () => navigate('/profil') }, icon('star', { size: 14 }), score === null ? 'Belum ada rating' : score.toFixed(1) + '/5 rating')),
      // Merged status card (DESIGN_SYSTEM feedback, 23 Sep 2026): toggle + location note + badge in one compact block, replacing four separate rows.
      h('div', { class: 'ce-hero-panel' },
        h('div', { class: 'ce-hero-switch' },
          h('div', { class: 'ce-hero-status' }, h('span', { class: 'ce-hero-label' }, 'STATUS ON/OFF BID'), h('strong', null, state.label)),
          toggle),
        online ? locationLine : null,
        h('div', null, badge(state.label, state.tone, state.icon), driver.active_order_count > 0 ? h('small', { class: 'ce-hero-orders' }, driver.active_order_count + ' order aktif') : null)),
    );

    const walletCard = h('button', { type: 'button', class: 'ce-wallet-strip' + (driver.balance <= 0 ? ' is-low' : ''), onClick: () => navigate('/saldo') },
      icon('wallet', { size: 22 }),
      h('span', { class: 'ce-wallet-info' }, h('small', null, 'Saldo saya'), h('strong', null, rupiah(driver.balance))),
      driver.balance < 0 ? badge('Minus — top-up', 'danger', 'alert') : driver.balance === 0 ? badge('Top-up dulu', 'warning', 'alert') : icon('chevron', { size: 18 }));

    const firstOrder = activeOrders[0];
    const summary = card('Ringkasan hari ini', [
      h('div', { class: 'ce-row-between' }, h('small', null, 'ORDER AKTIF'), driver.active_order_count > 0 ? button('Lihat semua', { variant: 'ghost', onClick: () => navigate('/riwayat') }) : null),
      firstOrder
        ? h('button', { type: 'button', class: 'ce-summary-order', onClick: () => navigate('/order/' + firstOrder.id) },
            h('span', null, firstOrder.order_code + ' · ' + firstOrder.destination.address),
            badge(STATUS_LABEL[firstOrder.status] ?? firstOrder.status, statusTone(firstOrder.status), STATUS_ICON[firstOrder.status] ?? 'package'))
        : h('p', { class: 'ce-muted' }, driver.bid_status === 'ON_BID' ? 'Belum ada order aktif.' : 'Aktifkan ON BID untuk mulai menambah order.'),
      h('div', { class: 'ce-summary-divider' }),
      h('div', { class: 'ce-row-between' },
        h('span', null, 'Absen: ' + (attendance.checked_in ? 'sudah masuk ' + clock(attendance.check_in_at) : 'belum absen ' + dateOnly(data.business_date))),
        attendance.checked_in ? badge(attendance.checked_out ? 'Sudah pulang' : 'Sudah masuk', 'success') : badge('Belum absen', 'neutral', 'alert')),
      !attendance.checked_in
        ? button('Absen masuk', { variant: 'primary', icon: 'camera', full: true, onClick: () => openAttendanceDialog({ type: 'CHECK_IN', geofence, onDone: () => { void load(); } }) })
        : !attendance.checked_out ? button('Absen pulang', { icon: 'logout', full: true, onClick: () => openAttendanceDialog({ type: 'CHECK_OUT', geofence, onDone: () => { void load(); } }) }) : null,
      wallet
        ? h('button', { type: 'button', class: 'ce-summary-order', onClick: () => navigate('/saldo') },
            h('span', null, 'Setoran hari ini (estimasi)'),
            h('strong', { class: wallet.close_preview.net >= 0 ? 'ce-money-in' : 'ce-money-out' }, signed(wallet.close_preview.net)))
        : null,
    ]);

    const quick = h('div', { class: 'ce-quick' },
      ...([['Order baru', 'plus', '/order-baru'], ['Riwayat', 'history', '/riwayat'], ['Saldo', 'wallet', '/saldo']] as const).map(([label, iconName, path]) =>
        h('button', { type: 'button', class: 'ce-quick-item', onClick: () => navigate(path) }, icon(iconName, { size: 18 }), h('span', null, label))));

    mount(host, h('div', { class: 'ce-stack' }, hero, walletCard, summary, quick));
  }

  void load();
}
