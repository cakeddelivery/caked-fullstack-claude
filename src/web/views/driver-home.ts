import type { AppContext } from '../session.js';
import { get, post } from '../ui/api.js';
import { badge, button, card, errorState, openDialog, skeleton, toast, withBusy, type Tone } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { authImage, avatarImage } from '../ui/files.js';
import { clock, dateOnly, dateTime, rupiah } from '../ui/format.js';
import { icon, type IconName } from '../ui/icons.js';
import { locationReporter } from '../ui/location-reporter.js';
import { openAttendanceDialog, type Geofence } from './attendance-dialog.js';
import type { OrderRow } from './driver-orders.js';
import { openRatingDialog } from './driver-profile.js';
import { STATUS_ICON, STATUS_LABEL, statusTone } from './order-meta.js';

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

/** Status is badge + icon + label (DESIGN_SYSTEM.md §8.6). OFF BID is offline, so it shows no operational state. */
function statusBadge(home: Home['driver']): { label: string; tone: Tone; icon: IconName } {
  if (home.bid_status === 'OFF_BID') return { label: 'OFFLINE · OFF BID', tone: 'neutral', icon: 'power' };
  if (home.bid_status === 'BREAK') return { label: 'BREAK', tone: 'warning', icon: 'coffee' };
  return home.operational_state === 'ON_PROGRESS' ? { label: 'ON PROGRESS', tone: 'info', icon: 'progress' } : { label: 'STAY', tone: 'success', icon: 'stay' };
}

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
  let latest: { data: Home; orders: OrderRow[]; announcements: Announcement[]; queue: StayQueue | null } | null = null;

  function redraw(): void {
    if (latest) draw(latest.data, latest.orders, score, latest.announcements, latest.queue);
  }

  async function loadRating(): Promise<void> {
    const rating = await get<{ active: boolean; score: number | null }>('driver/rating').catch(() => null);
    score = rating?.data.active ? rating.data.score : null;
    redraw();
  }

  async function load(): Promise<void> {
    try {
      const [{ data }, orders, announcements, queue] = await Promise.all([
        get<Home>('driver/home'), get<OrderRow[]>('driver/orders?scope=active&limit=3').catch(() => null),
        get<Announcement[]>('driver/announcements').catch(() => null),
        get<StayQueue>('driver/stay-queue').catch(() => null),
      ]);
      latest = { data, orders: orders?.data ?? [], announcements: announcements?.data ?? [], queue: queue?.data ?? null };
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

  function draw(data: Home, activeOrders: OrderRow[], score: number | null, announcements: Announcement[], queue: StayQueue | null): void {
    const { driver, attendance, geofence } = data;
    locationReporter.sync(driver.bid_status);
    const state = statusBadge(driver);

    const toggle = h('button', {
      type: 'button', role: 'switch', class: 'ce-switch', 'aria-checked': String(driver.bid_status === 'ON_BID'), 'aria-label': 'Status ON BID',
      onClick: (event: MouseEvent) => {
        const control = event.currentTarget as HTMLButtonElement;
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
      },
    }, h('span', { class: 'ce-switch-knob' }));

    const hero = h('section', { class: 'ce-hero' },
      h('div', { class: 'ce-hero-top' },
        avatarImage(driver.avatar_file_id ?? undefined, driver.full_name.split(/\s+/).slice(0, 2).map((word) => word[0]?.toUpperCase() ?? '').join(''), 'ce-avatar-onbrand'),
        h('div', { class: 'ce-hero-who' }, h('h1', { class: 'ce-hero-name' }, driver.full_name), h('span', { class: 'ce-hero-code' }, driver.driver_code),
          h('small', null, driver.area_name + (driver.vehicle ? ' · ' + driver.vehicle.brand_model : ''))),
        // Saldo sits in the card's top-right corner on one line (Owner, 6 Okt 2026); tapping it opens Saldo.
        h('button', { type: 'button', class: 'ce-hero-balance' + (driver.balance <= 0 ? ' is-low' : ''), 'aria-label': 'Saldo ' + rupiah(driver.balance), onClick: () => navigate('/saldo') }, icon('wallet', { size: 16 }), h('strong', null, rupiah(driver.balance)))),
      h('div', { class: 'ce-hero-stats' },
        h('span', null, icon('check', { size: 14 }), driver.completed_order_count + ' order selesai'),
        h('button', { type: 'button', class: 'ce-hero-stat-link', onClick: () => openRatingDialog() }, icon('star', { size: 14 }), score === null ? 'Belum ada rating' : score.toFixed(1) + '/5 rating')),
      // Merged status card (DESIGN_SYSTEM feedback, 23 Sep 2026): toggle + location note + badge in one compact block, replacing four separate rows.
      h('div', { class: 'ce-hero-panel' },
        h('div', { class: 'ce-hero-switch' },
          h('div', { class: 'ce-hero-status' }, h('span', { class: 'ce-hero-label' }, 'STATUS ON/OFF BID'), badge(state.label + (driver.active_order_count > 0 ? ' · ' + driver.active_order_count : ''), state.tone, state.icon)),
          toggle)),
    );

    const lowBalanceWarning = driver.balance > LOW_BALANCE_WARNING ? null : h('div', { class: 'ce-inline-notice ce-inline-notice-' + (driver.balance <= LOW_BALANCE_BLOCK ? 'danger' : 'warning'), role: 'alert' },
      icon('alert', { size: 18 }),
      h('span', null, driver.balance <= LOW_BALANCE_BLOCK
        ? 'Saldo Anda ' + rupiah(driver.balance) + ' — ON BID dinonaktifkan sampai top-up diverifikasi. Segera top-up saldo.'
        : 'Saldo Anda tinggal ' + rupiah(driver.balance) + '. Segera top-up; saat saldo Rp7.000 atau kurang, ON BID otomatis berhenti (BREAK).'),
      button('Top-up', { variant: 'primary', onClick: () => navigate('/saldo') }));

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
      attendance.checked_in ? null : h('small', { class: 'ce-hint' }, 'Absen masuk otomatis dengan foto saat Anda menyalakan ON BID.'),
    ]);

    // Owner, 21 Okt 2026 (poin 23): only drivers an Admin designated see the Collect data outlet entry.
    const collect = driver.data_collector
      ? card('Collect data outlet', [h('p', { class: 'ce-muted' }, 'Catat outlet Food dan Shop baru. Fee masuk ke saldo setelah data disetujui Admin.'), button('Buka Collect data', { icon: 'pin', variant: 'primary', full: true, onClick: () => navigate('/collect') })])
      : null;
    const firstName = driver.full_name.split(/\s+/)[0] ?? driver.full_name;
    const greeting = h('header', { class: 'ce-greeting' }, h('small', null, 'Halo,'), h('strong', null, firstName));
    const stats = h('div', { class: 'ce-stat-grid' },
      h('button', { type: 'button', class: 'ce-stat-tile', onClick: () => navigate('/riwayat') }, h('small', null, 'Order selesai'), h('strong', null, String(driver.completed_order_count))),
      h('button', { type: 'button', class: 'ce-stat-tile', onClick: () => openRatingDialog() }, h('small', null, 'Rating'), h('strong', null, score === null ? '—' : score.toFixed(1))),
      h('button', { type: 'button', class: 'ce-stat-tile', onClick: () => navigate('/saldo') }, h('small', null, 'Saldo'), h('strong', null, rupiah(driver.balance))));
    // Every driver feature is one tap from Beranda (Owner, 25 Okt 2026): a flat list, no groups, nothing tucked away.
    const entries: { label: string; hint: string; icon: IconName; go: () => void }[] = [
      { label: 'Order baru', hint: 'Buat order Food, Shop, Send, dan lainnya', icon: 'plus', go: () => navigate('/order-baru') },
      { label: 'Riwayat order', hint: 'Order aktif dan yang sudah selesai', icon: 'history', go: () => navigate('/riwayat') },
      { label: 'Saldo, klaim, dan refund', hint: 'Top-up, klaim TF, refund, mutasi', icon: 'wallet', go: () => navigate('/saldo') },
      { label: 'Rating saya', hint: 'Penilaian pelanggan dan performa', icon: 'star', go: () => openRatingDialog() },
      ...(driver.data_collector ? [{ label: 'Collect data outlet', hint: 'Catat outlet Food dan Shop baru', icon: 'pin' as IconName, go: () => navigate('/collect') }] : []),
      { label: 'Profil dan pengaturan', hint: 'Data driver, keamanan, dan keluar', icon: 'user', go: () => navigate('/profil') },
    ];
    const menu = h('nav', { class: 'ce-menu-list', 'aria-label': 'Semua menu' }, entries.map((entry) =>
      h('button', { type: 'button', class: 'ce-menu-row', onClick: entry.go }, icon(entry.icon, { size: 20 }), h('span', null, h('strong', null, entry.label), h('small', null, entry.hint)), icon('chevron', { size: 18 }))));
    void collect;
    mount(host, h('div', { class: 'ce-stack' }, greeting, hero, lowBalanceWarning, summary, stats, menu, informationCard(announcements), stayQueueCard(queue)));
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
