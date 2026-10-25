import type { AppContext } from '../session.js';
import { get, post } from '../ui/api.js';
import { badge, button, card, errorState, openDialog, skeleton, toast, withBusy } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { authImage } from '../ui/files.js';
import { clock, dateOnly, dateTime, rupiah } from '../ui/format.js';
import { icon } from '../ui/icons.js';
import { locationReporter } from '../ui/location-reporter.js';
import { openAttendanceDialog, type Geofence } from './attendance-dialog.js';
import type { OrderRow } from './driver-orders.js';
import type { Wallet } from './driver-wallet.js';
import { openRatingDialog } from './driver-profile.js';
import { STATUS_LABEL } from './order-meta.js';

// Mirrors LOW_BALANCE_WARNING / LOW_BALANCE_BLOCK in src/modules/finance/ledger.ts (Owner decision, 28 Sep 2026).
const LOW_BALANCE_WARNING = 10_000;
const LOW_BALANCE_BLOCK = 7_000;

type Announcement = { id: string; title: string; body: string; image_file_id: string | null; created_at: string; read: boolean };

type Home = {
  driver: {
    id: string; driver_code: string; full_name: string; area_name: string; status: string; verification_status: string; bid_status: 'OFF_BID' | 'ON_BID' | 'BREAK';
    operational_state: 'STAY' | 'ON_PROGRESS' | 'BREAK' | null; active_order_count: number; vehicle: { brand_model: string; plate_number: string; manufacture_year: number | null } | null;
    completed_order_count: number; rating: number | null; balance: number; avatar_file_id: string | null; data_collector?: boolean;
  };
  business_date: string;
  attendance: { checked_in: boolean; checked_out: boolean; check_in_at: string | null; check_out_at: string | null };
  geofence: Geofence;
};

type StayQueue = { total: number; my_position: number | null; rows: { position: number; name: string; is_me: boolean }[] };

/** Antrian Stay: up to five rows around this driver's place (the driver is marked "Anda"). Names only. */
function stayQueueCard(queue: StayQueue | null): HTMLElement {
  if (!queue || queue.total === 0) return card('Antrian Stay', h('p', { class: 'ce-muted' }, 'Belum ada driver yang menunggu di area Anda.'));
  const rows = queue.rows.map((row) => h('li', { class: 'ce-queue-row' + (row.is_me ? ' is-me' : '') },
    h('span', { class: 'ce-queue-pos' }, String(row.position)),
    h('span', { class: 'ce-queue-name' }, row.name),
    row.is_me ? h('span', { class: 'ce-queue-you' }, 'Anda') : null));
  return card('Antrian Stay', [h('ol', { class: 'ce-queue-list' }, rows), h('small', { class: 'ce-hint' }, queue.total + ' driver menunggu di area Anda.')]);
}

export function renderDriverHome(host: HTMLElement, app: AppContext, navigate: (path: string) => void): void {
  mount(host, h('div', { class: 'ce-stack' }, skeleton(5)));

  // The rating score is a weighted average over days of history — it cannot meaningfully change inside 5 seconds,
  // so it's fetched on its own, slower cadence (below) instead of every `load()` tick. driver/rating runs 7 queries
  // (composite score) per call; polling it every 5s like the rest of the page multiplied that needlessly across
  // every ON BID driver with the app open (Owner audit 12 Okt 2026).
  let score: number | null = null;
  let latest: { data: Home; orders: OrderRow[]; announcements: Announcement[]; queue: StayQueue | null; wallet: Wallet | null } | null = null;

  function redraw(): void {
    if (latest) draw(latest.data, latest.orders, score, latest.announcements, latest.queue, latest.wallet);
  }

  async function loadRating(): Promise<void> {
    const rating = await get<{ active: boolean; score: number | null }>('driver/rating').catch(() => null);
    score = rating?.data.active ? rating.data.score : null;
    redraw();
  }

  async function load(): Promise<void> {
    try {
      const [{ data }, orders, announcements, queue, wallet] = await Promise.all([
        get<Home>('driver/home'), get<OrderRow[]>('driver/orders?scope=active&limit=3').catch(() => null),
        get<Announcement[]>('driver/announcements').catch(() => null),
        get<StayQueue>('driver/stay-queue').catch(() => null),
        get<Wallet>('driver/wallet').catch(() => null),
      ]);
      latest = { data, orders: orders?.data ?? [], announcements: announcements?.data ?? [], queue: queue?.data ?? null, wallet: wallet?.data ?? null };
      redraw();
    } catch (error) {
      mount(host, errorState(error instanceof Error ? error.message : 'Beranda tidak dapat dimuat.', () => renderDriverHome(host, app, navigate)));
    }
  }

  function markRead(id: string): void {
    void post('driver/announcements/' + id + '/read', {}).catch(() => undefined).then(() => load());
  }

  /** Replaces the old "setoran hari ini" / "aksi cepat" strip: an Owner/admin broadcast, unread ones flagged so a
   * driver has to actually open them, not just see a number go by. */
  function informationCard(items: Announcement[]): HTMLElement {
    if (!items.length) return card('Informasi', h('p', { class: 'ce-muted' }, 'Belum ada informasi dari admin.'));
    return card('Informasi', h('div', { class: 'ce-list' }, items.map((item) =>
      h('button', { type: 'button', class: 'ce-list-item ce-tappable-row', onClick: () => {
        openDialog({ title: item.title, body: [h('p', null, item.body), item.image_file_id ? authImage(item.image_file_id, 'Gambar informasi') : null, h('small', { class: 'ce-hint' }, dateTime(item.created_at))] });
        if (!item.read) markRead(item.id);
      } },
        h('div', null, h('strong', null, item.title), h('small', null, dateTime(item.created_at))),
        !item.read ? badge('Belum dibaca', 'danger', 'alert') : null))));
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

  function draw(data: Home, activeOrders: OrderRow[], score: number | null, announcements: Announcement[], queue: StayQueue | null, wallet: Wallet | null): void {
    const { driver, attendance, geofence } = data;
    locationReporter.sync(driver.bid_status);
    const hour = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Jakarta' }).format(new Date()));
    const hello = hour < 11 ? 'Selamat pagi' : hour < 15 ? 'Selamat siang' : hour < 18 ? 'Selamat sore' : 'Selamat malam';
    const unread = announcements.filter((item) => !item.read).length;

    function onToggle(control: HTMLButtonElement): void {
      if (driver.bid_status !== 'ON_BID' && driver.balance <= LOW_BALANCE_BLOCK) {
        toast('Saldo Anda ' + rupiah(driver.balance) + ' — ON BID nonaktif sampai top-up diverifikasi.', 'error');
        return;
      }
      if (driver.bid_status === 'OFF_BID') {
        // Legacy rule: no check-in, no ON BID. The attendance sheet opens first and ON BID follows it.
        if (!attendance.checked_in) { openAttendanceDialog({ type: 'CHECK_IN', geofence, onDone: () => { void setStatus('ON_BID', null); } }); return; }
        void setStatus('ON_BID', control);
      } else if (driver.bid_status === 'BREAK') void setStatus('ON_BID', control);
      else openOffBreakSheet();
    }

    const header = h('header', { class: 'ce-dh-header' },
      h('div', null, h('small', null, hello), h('h1', null, driver.full_name), h('small', { class: 'ce-dh-code' }, driver.driver_code + ' · ' + driver.area_name + (driver.vehicle ? ' · ' + driver.vehicle.brand_model : ''))),
      h('button', { type: 'button', class: 'ce-dh-bell', 'aria-label': unread ? 'Informasi, ' + unread + ' belum dibaca' : 'Informasi', onClick: () => host.querySelector('#driver-info')?.scrollIntoView({ behavior: 'smooth', block: 'start' }) },
        icon('bell', { size: 20 }), unread ? h('span', { class: 'ce-dh-dot' }) : null));

    const onBid = driver.bid_status === 'ON_BID';
    const statusCard = h('section', { class: 'ce-dh-status', 'aria-label': 'Status ON/OFF BID' },
      h('div', null, h('small', null, 'Status'), h('strong', null, driver.bid_status === 'ON_BID' ? 'ON BID' : driver.bid_status === 'BREAK' ? 'BREAK' : 'OFF BID'),
        h('small', null, onBid ? 'Siap menerima order' + (driver.active_order_count > 0 ? ' · ' + driver.active_order_count + ' order aktif' : '') : driver.bid_status === 'BREAK' ? 'Sedang istirahat' : 'Belum menerima order')),
      h('button', { type: 'button', class: 'ce-dh-status-btn', onClick: (event: MouseEvent) => onToggle(event.currentTarget as HTMLButtonElement) }, onBid ? 'Matikan' : 'Aktifkan'));

    const reward = wallet && wallet.close_preview.reward > 0 ? 'Reward hari ini +' + rupiah(wallet.close_preview.reward) : null;
    const saldoCard = h('section', { class: 'ce-dh-card ce-dh-saldo', 'aria-label': 'Saldo' },
      h('div', null, h('small', null, 'Saldo'), h('strong', { class: driver.balance <= 0 ? 'is-low' : '' }, rupiah(driver.balance)), reward ? h('span', { class: 'ce-dh-reward' }, reward) : null),
      h('button', { type: 'button', class: 'ce-dh-outline', onClick: () => navigate('/saldo') }, 'Top up'));

    const lowBalanceWarning = driver.balance > LOW_BALANCE_WARNING ? null : h('div', { class: 'ce-inline-notice ce-inline-notice-' + (driver.balance <= LOW_BALANCE_BLOCK ? 'danger' : 'warning'), role: 'alert' },
      icon('alert', { size: 18 }),
      h('span', null, driver.balance <= LOW_BALANCE_BLOCK
        ? 'Saldo Anda ' + rupiah(driver.balance) + ' — ON BID dinonaktifkan sampai top-up diverifikasi. Segera top-up saldo.'
        : 'Saldo Anda tinggal ' + rupiah(driver.balance) + '. Segera top-up; saat saldo Rp7.000 atau kurang, ON BID otomatis berhenti (BREAK).'));

    const firstOrder = activeOrders[0];
    const orderCardNode = h('section', { class: 'ce-dh-card ce-dh-order', 'aria-label': 'Order aktif' },
      h('div', { class: 'ce-row-between' }, h('strong', null, 'Order aktif'),
        firstOrder ? h('span', { class: 'ce-dh-pill' }, STATUS_LABEL[firstOrder.status] ?? firstOrder.status) : null,
        !firstOrder ? h('span', { class: 'ce-dh-pill is-off' }, onBid ? 'Menunggu order' : 'Tidak ada') : null),
      firstOrder
        ? [
          h('div', { class: 'ce-dh-route' },
            h('div', null, h('i', { class: 'ce-dh-dot-a' }), h('span', null, h('small', null, 'Pelanggan'), h('strong', null, firstOrder.customer_name))),
            h('div', null, h('i', { class: 'ce-dh-dot-b' }), h('span', null, h('small', null, 'Antar'), h('strong', null, firstOrder.destination.address)))),
          h('div', { class: 'ce-dh-total' }, h('small', null, firstOrder.order_code), h('strong', null, rupiah(firstOrder.total_amount))),
          h('button', { type: 'button', class: 'ce-dh-primary', onClick: () => navigate('/order/' + firstOrder.id) }, firstOrder.next_progress ? 'Lanjutkan order' : 'Lihat order'),
          activeOrders.length > 1 ? h('button', { type: 'button', class: 'ce-dh-link', onClick: () => navigate('/riwayat') }, 'Lihat semua order aktif (' + driver.active_order_count + ')') : null,
        ]
        : h('p', { class: 'ce-muted' }, onBid ? 'Belum ada order aktif.' : 'Aktifkan ON BID untuk mulai menerima order.'));

    const today = h('section', { class: 'ce-dh-today', 'aria-label': 'Hari ini' },
      h('div', { class: 'ce-dh-card' }, h('small', null, 'Order selesai hari ini'), h('strong', null, String(wallet ? wallet.today.completed_orders : driver.completed_order_count))),
      h('button', { type: 'button', class: 'ce-dh-card', onClick: () => navigate('/saldo') }, h('small', null, wallet ? 'Omset hari ini' : 'Saldo'), h('strong', null, rupiah(wallet ? wallet.today.omset : driver.balance))));

    const extras = h('section', { class: 'ce-dh-card ce-dh-rows' },
      h('div', { class: 'ce-row-between' }, h('span', null, 'Absen: ' + (attendance.checked_in ? 'sudah masuk ' + clock(attendance.check_in_at) : 'belum absen ' + dateOnly(data.business_date))),
        attendance.checked_in ? badge(attendance.checked_out ? 'Sudah pulang' : 'Sudah masuk', 'success') : badge('Belum absen', 'neutral', 'alert')),
      attendance.checked_in ? null : h('small', { class: 'ce-hint' }, 'Absen masuk otomatis dengan foto saat Anda menyalakan ON BID.'),
      h('button', { type: 'button', class: 'ce-dh-rowbtn', onClick: () => openRatingDialog() }, h('span', null, 'Rating saya'), h('strong', null, score === null ? 'Belum ada rating' : score.toFixed(1) + '/5'), icon('chevron', { size: 18 })));

    // Owner, 21 Okt 2026 (poin 23): only drivers an Admin designated see the Collect data outlet entry.
    const collect = driver.data_collector
      ? h('button', { type: 'button', class: 'ce-dh-card ce-dh-rowbtn', onClick: () => navigate('/collect') }, icon('pin', { size: 20 }), h('span', null, h('strong', null, 'Collect data outlet'), h('small', null, 'Catat outlet Food dan Shop baru')), icon('chevron', { size: 18 }))
      : null;
    const info = informationCard(announcements);
    info.id = 'driver-info';
    mount(host, h('div', { class: 'ce-stack ce-dh' }, header, statusCard, lowBalanceWarning, saldoCard, orderCardNode, today, extras, collect, info, stayQueueCard(queue)));
  }

  void load();
  void loadRating();
  // Balance and status change outside this screen (a top-up verified by Finance, an Admin override). Refresh while the
  // page is visible, and at once when the driver comes back to it, so the numbers are never stale for long.
  const refresh = window.setInterval(() => {
    if (!host.isConnected) { window.clearInterval(refresh); window.clearInterval(ratingRefresh); document.removeEventListener('visibilitychange', onVisible); return; }
    if (!document.hidden) void load();
  }, 5_000);
  // Same 60s cadence as other slow-changing admin summaries in this app (e.g. the topbar's 20s and Live Tracking's
  // 30s are for genuinely live data; a rating average has no such need).
  const ratingRefresh = window.setInterval(() => { if (!document.hidden && host.isConnected) void loadRating(); }, 60_000);
  const onVisible = (): void => { if (!document.hidden && host.isConnected) { void load(); void loadRating(); } };
  document.addEventListener('visibilitychange', onVisible);
}
