import { gacorBadge } from '../ui/gacor-badge.js';
import type { AppContext } from '../session.js';
import { get, post } from '../ui/api.js';
import { getCached } from '../ui/offline-cache.js';
import { liveRefresh } from '../ui/realtime.js';
import { queuedOrderRows } from './queued-order.js';
import { badge, button, card, errorState, openDialog, skeleton, toast, withBusy } from '../ui/components.js';
import { countUp } from '../ui/motion.js';
import { h, mount } from '../ui/dom.js';
import { authImage } from '../ui/files.js';
import { dateTime, rupiah } from '../ui/format.js';
import { icon } from '../ui/icons.js';
import { ensureDevicePermissions } from '../ui/device-permissions.js';
import { locationReporter } from '../ui/location-reporter.js';
import { openAttendanceDialog, type Geofence } from './attendance-dialog.js';
import { ON_BID_MESSAGE } from './driver-bid.js';
import type { OrderRow } from './driver-orders.js';
import type { Wallet } from './driver-wallet.js';
import { openRatingDialog } from './driver-profile.js';
import { STATUS_LABEL } from './order-meta.js';

// Mirrors LOW_BALANCE_WARNING in src/modules/finance/ledger.ts (Owner decision, 28 Sep 2026); the minimum ON BID saldo comes from the server (admin setting).
const LOW_BALANCE_WARNING = 10_000;

type Announcement = { id: string; title: string; body: string; image_file_id: string | null; created_at: string; read: boolean };

type Home = {
  driver: {
    id: string; driver_code: string; full_name: string; area_name: string; status: string; verification_status: string; bid_status: 'OFF_BID' | 'ON_BID' | 'BREAK';
    operational_state: 'STAY' | 'ON_PROGRESS' | 'BREAK' | null; active_order_count: number; vehicle: { brand_model: string; plate_number: string; manufacture_year: number | null } | null;
    completed_order_count: number; rating: number | null; balance: number; avatar_file_id: string | null; data_collector?: boolean; gacor?: boolean;
  };
  business_date: string;
  min_on_bid_balance: number;
  attendance: { checked_in: boolean; checked_out: boolean; check_in_at: string | null; check_out_at: string | null };
  geofence: Geofence;
};

type StayQueue = { total: number; my_position: number | null; rows: { position: number; name: string; is_me: boolean }[] };

/** Antrian Stay: up to five rows around this driver's place (the driver is marked "Anda"). Names only. */
function stayQueueCard(queue: StayQueue | null): HTMLElement {
  if (!queue || queue.total === 0) return card('Antrian Stay', h('p', { class: 'ce-muted' }, 'Belum Ada Driver Yang Menunggu Di Area Anda.'));
  const rows = queue.rows.map((row) => h('li', { class: 'ce-queue-row' + (row.is_me ? ' is-me' : '') },
    h('span', { class: 'ce-queue-pos' }, String(row.position)),
    h('span', { class: 'ce-queue-name' }, row.name),
    row.is_me ? h('span', { class: 'ce-queue-you' }, 'Anda') : null));
  return card('Antrian Stay', [h('ol', { class: 'ce-queue-list' }, rows), h('small', { class: 'ce-hint' }, queue.total + ' Driver Menunggu Di Area Anda.')]);
}

export function renderDriverHome(host: HTMLElement, app: AppContext, navigate: (path: string) => void): void {
  mount(host, h('div', { class: 'ce-stack' }, skeleton(5)));

  // The rating score is a weighted average over days of history — it cannot meaningfully change inside 5 seconds,
  // so it's fetched on its own, slower cadence (below) instead of every `load()` tick. driver/rating runs 7 queries
  // (composite score) per call; polling it every 5s like the rest of the page multiplied that needlessly across
  // every ON BID driver with the app open (Owner audit 12 Okt 2026).
  let score: number | null = null;
  // Order Mitra (Rumah Sakit): the card shows only for a driver the admin chose for at least one partner.
  let hasPartner = false;
  void get<{ partners: unknown[] }>('driver/partner-form').then(({ data }) => { hasPartner = data.partners.length > 0; redraw(); }, () => undefined);
  let latest: { data: Home; orders: OrderRow[]; announcements: Announcement[]; queue: StayQueue | null; wallet: Wallet | null } | null = null;

  function redraw(): void {
    if (latest) draw(latest.data, latest.orders, score, latest.announcements, latest.queue, latest.wallet);
  }

  async function loadRating(): Promise<void> {
    const rating = await get<{ active: boolean; score: number | null }>('driver/rating').catch(() => null);
    score = rating?.data.active ? rating.data.score : null;
    redraw();
  }

  let homeFromCache = false;
  async function load(): Promise<void> {
    try {
      const [{ data, fromCache }, orders, announcements, queue, wallet] = await Promise.all([
        getCached<Home>('driver/home'), getCached<OrderRow[]>('driver/orders?scope=active&limit=3').catch(() => null),
        get<Announcement[]>('driver/announcements').catch(() => null),
        get<StayQueue>('driver/stay-queue').catch(() => null),
        getCached<Wallet>('driver/wallet').catch(() => null),
      ]);
      homeFromCache = fromCache;
      latest = { data, orders: orders?.data ?? [], announcements: announcements?.data ?? [], queue: queue?.data ?? null, wallet: wallet?.data ?? null };
      redraw();
    } catch (error) {
      mount(host, errorState(error instanceof Error ? error.message : 'Beranda Tidak Dapat Dimuat.', () => renderDriverHome(host, app, navigate)));
    }
  }

  function markRead(id: string): void {
    void post('driver/announcements/' + id + '/read', {}).catch(() => undefined).then(() => load());
  }

  /** The bell's list: an Owner/admin broadcast, unread ones flagged so a driver has to actually open them, not just see a number go by. */
  function openInformation(items: Announcement[]): void {
    openDialog({ title: 'Informasi', body: items.length
      ? h('div', { class: 'ce-list' }, items.map((item) =>
        h('button', { type: 'button', class: 'ce-list-item ce-tappable-row', onClick: () => {
          openDialog({ title: item.title, body: [h('p', null, item.body), item.image_file_id ? authImage(item.image_file_id, 'Gambar Informasi') : null, h('small', { class: 'ce-hint' }, dateTime(item.created_at))] });
          if (!item.read) markRead(item.id);
        } },
          h('div', null, h('strong', null, item.title), h('small', null, dateTime(item.created_at))),
          !item.read ? badge('Belum Dibaca', 'danger', 'alert') : null)))
      : h('p', { class: 'ce-muted' }, 'Belum Ada Informasi Dari Admin.') });
  }

  async function setStatus(target: 'ON_BID' | 'BREAK' | 'OFF_BID', trigger: HTMLButtonElement | null): Promise<void> {
    await withBusy(trigger, async () => {
      await post('driver/status', { bid_status: target });
      toast(target === 'ON_BID' ? ON_BID_MESSAGE : target === 'BREAK' ? 'Status BREAK. Selamat Beristirahat.' : 'Status OFF BID.', 'success');
      await load();
    }, (error) => {
      toast(error.message, 'error');
      if (error.code === 'ATTENDANCE_REQUIRED') void load();
    });
  }

  function openOffBreakSheet(): void {
    const sheet = openDialog({
      title: 'Mau OFF BID Atau Break Dulu?', variant: 'sheet',
      body: [
        h('p', { class: 'ce-muted' }, 'Kalau Hanya Istirahat Sejenak, Pilih Break. Status Anda Tetap Tercatat Dan Tidak Dihitung Sebagai ON BID.'),
        button([h('strong', null, 'OFF BID'), h('small', null, 'Akhiri Sesi Kerja Hari Ini')], { variant: 'primary', icon: 'power', full: true, onClick: (_event, target) => { void setStatus('OFF_BID', target).then(() => sheet.close()); } }),
        button([h('strong', null, 'Break (Istirahat Sejenak)'), h('small', null, 'Status Menjadi BREAK')], { icon: 'coffee', full: true, onClick: (_event, target) => { void setStatus('BREAK', target).then(() => sheet.close()); } }),
        button('Batal / Tetap ON BID', { variant: 'ghost', full: true, onClick: () => sheet.close() }),
      ],
    });
  }

  function draw(data: Home, activeOrders: OrderRow[], score: number | null, announcements: Announcement[], queue: StayQueue | null, wallet: Wallet | null): void {
    const { driver, attendance, geofence } = data;
    const minBalance = data.min_on_bid_balance;
    const warnAt = Math.max(LOW_BALANCE_WARNING, minBalance);
    locationReporter.sync(driver.bid_status);
    const hour = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Jakarta' }).format(new Date()));
    const hello = hour < 11 ? 'Selamat Pagi' : hour < 15 ? 'Selamat Siang' : hour < 18 ? 'Selamat Sore' : 'Selamat Malam';
    const unread = announcements.filter((item) => !item.read).length;

    function onToggle(control: HTMLButtonElement): void {
      if (driver.bid_status !== 'ON_BID' && driver.balance < minBalance) {
        toast('Saldo Anda ' + rupiah(driver.balance) + ' — Saldo Minimal ON BID ' + rupiah(minBalance) + '. Top-up Dulu Sampai Diverifikasi.', 'error');
        return;
      }
      if (driver.bid_status === 'OFF_BID') {
        // Legacy rule: no check-in, no ON BID. The attendance sheet opens first and ON BID follows it.
        // Cak Ed, 29 Nov 2026: ON BID needs the camera and location permissions on; the sheet lets the driver switch them on right there.
        void ensureDevicePermissions().then((ready) => {
          if (!ready) return;
          if (!attendance.checked_in) { openAttendanceDialog({ type: 'CHECK_IN', geofence, onDone: () => { void setStatus('ON_BID', null); } }); return; }
          void setStatus('ON_BID', control);
        });
      } else if (driver.bid_status === 'BREAK') void ensureDevicePermissions().then((ready) => { if (ready) void setStatus('ON_BID', control); });
      else openOffBreakSheet();
    }

    // Owner, 27 Okt 2026: saldo and rating are compact icon + number buttons beside the bell; the bell opens the information list.
    const header = h('header', { class: 'ce-dh-header' },
      h('div', null, h('small', null, hello), driver.gacor ? h('h1', { class: 'has-badge' }, h('span', { class: 'ce-gold-name' }, driver.full_name), gacorBadge(28)) : h('h1', null, driver.full_name), h('small', { class: 'ce-dh-code' }, driver.driver_code + ' · ' + driver.area_name + (driver.vehicle ? ' · ' + driver.vehicle.brand_model : ''))),
      h('div', { class: 'ce-dh-actions' },
        h('button', { type: 'button', class: 'ce-dh-chip' + (driver.balance <= warnAt ? ' is-low' : ''), 'aria-label': 'Saldo ' + rupiah(driver.balance), onClick: () => navigate('/saldo') }, icon('wallet', { size: 18 }), (() => { const value = h('strong', null, rupiah(driver.balance)); countUp(value, 'driver-balance', driver.balance, rupiah); return value; })()),
        h('button', { type: 'button', class: 'ce-dh-chip', 'aria-label': score === null ? 'Rating Saya, Belum Ada Rating' : 'Rating Saya ' + score.toFixed(1) + ' Dari 5', onClick: () => openRatingDialog() }, icon('star', { size: 18 }), h('strong', null, score === null ? '–' : score.toFixed(1))),
        h('button', { type: 'button', class: 'ce-dh-bell', 'aria-label': unread ? 'Informasi, ' + unread + ' Belum Dibaca' : 'Informasi', onClick: () => openInformation(announcements) },
          icon('bell', { size: 20 }), unread ? h('span', { class: 'ce-dh-dot' }) : null)));

    const onBid = driver.bid_status === 'ON_BID';
    const statusCard = h('section', { class: 'ce-dh-status', 'aria-label': 'Status ON/OFF BID' },
      h('div', null, h('small', null, 'Status'), h('strong', null, driver.bid_status === 'ON_BID' ? 'ON BID' : driver.bid_status === 'BREAK' ? 'BREAK' : 'OFF BID'),
        h('small', null, onBid ? 'Siap Menerima Order' + (driver.active_order_count > 0 ? ' · ' + driver.active_order_count + ' Order Aktif' : '') : driver.bid_status === 'BREAK' ? 'Sedang Istirahat' : 'Belum Menerima Order')),
      // Owner, 28 Okt 2026: an ON/OFF BID switch (neon orange when ON, grey when OFF) instead of the Aktifkan/Matikan button.
      h('button', { type: 'button', role: 'switch', class: 'ce-dh-switch', 'aria-checked': String(onBid), 'aria-label': 'Status ON BID', onClick: (event: MouseEvent) => onToggle(event.currentTarget as HTMLButtonElement) }, h('span', { class: 'ce-dh-switch-knob' })));

    const lowBalanceWarning = driver.balance > warnAt ? null : h('div', { class: 'ce-inline-notice ce-inline-notice-' + (driver.balance < minBalance ? 'danger' : 'warning'), role: 'alert' },
      icon('alert', { size: 18 }),
      h('span', null, driver.balance < minBalance
        ? 'Saldo Anda ' + rupiah(driver.balance) + ' — ON BID Dinonaktifkan Sampai Top-up Diverifikasi. Segera Top-up Saldo.'
        : 'Saldo Anda Tinggal ' + rupiah(driver.balance) + '. Segera top-up; saat saldo di bawah ' + rupiah(minBalance) + ', ON BID otomatis berhenti (BREAK).'));

    const firstOrder = activeOrders[0];
    const orderCardNode = h('section', { class: 'ce-dh-card ce-dh-order', 'aria-label': 'Order Aktif' },
      h('div', { class: 'ce-row-between' }, h('strong', null, 'Order Aktif'),
        firstOrder ? h('span', { class: 'ce-dh-pill' }, STATUS_LABEL[firstOrder.status] ?? firstOrder.status) : null,
        !firstOrder ? h('span', { class: 'ce-dh-pill is-off' }, onBid ? 'Menunggu Order' : 'Tidak Ada') : null),
      firstOrder
        ? [
          h('div', { class: 'ce-dh-route' },
            h('div', null, h('i', { class: 'ce-dh-dot-a' }), h('span', null, h('small', null, 'Pelanggan'), h('strong', null, firstOrder.customer_name))),
            h('div', null, h('i', { class: 'ce-dh-dot-b' }), h('span', null, h('small', null, 'Antar'), h('strong', null, firstOrder.destination.address)))),
          h('div', { class: 'ce-dh-total' }, h('small', null, firstOrder.order_code), h('strong', null, rupiah(firstOrder.total_amount))),
          h('button', { type: 'button', class: 'ce-dh-primary', onClick: () => navigate('/order/' + firstOrder.id) }, firstOrder.next_progress ? 'Lanjutkan Order' : 'Lihat Order'),
          activeOrders.length > 1 ? h('button', { type: 'button', class: 'ce-dh-link', onClick: () => navigate('/riwayat') }, 'Lihat Semua Order Aktif (' + driver.active_order_count + ')') : null,
        ]
        : h('p', { class: 'ce-muted' }, onBid ? 'Belum Ada Order Aktif.' : 'Aktifkan ON BID Untuk Mulai Menerima Order.'));

    // Orders saved on this phone while there was no signal, until they are sent.
    const waitingOrders = queuedOrderRows(navigate);
    if (waitingOrders.length) orderCardNode.append(h('strong', null, 'Menunggu Sinkron (' + waitingOrders.length + ')'), h('div', { class: 'ce-list' }, waitingOrders));
    if (homeFromCache) orderCardNode.append(h('small', { class: 'ce-hint' }, 'Tidak Ada Sinyal. Data Terakhir Yang Tersimpan Di HP.'));

    const today = h('section', { class: 'ce-dh-today', 'aria-label': 'Hari Ini' },
      h('div', { class: 'ce-dh-card' }, h('small', null, 'Order Selesai Hari Ini'), h('strong', null, String(wallet ? wallet.today.completed_orders : driver.completed_order_count))),
      h('button', { type: 'button', class: 'ce-dh-card', onClick: () => navigate('/saldo') }, h('small', null, wallet ? 'Omset Hari Ini' : 'Saldo'), h('strong', null, rupiah(wallet ? wallet.today.omset : driver.balance))));

    // Owner, 21 Okt 2026 (poin 23): only drivers an Admin designated see the Collect data outlet entry.
    const collect = driver.data_collector
      ? h('button', { type: 'button', class: 'ce-dh-card ce-dh-rowbtn', onClick: () => navigate('/collect') }, icon('pin', { size: 20 }), h('span', null, h('strong', null, 'Collect Data Outlet'), h('small', null, 'Catat Outlet Food Dan Shop Baru')), icon('chevron', { size: 18 }))
      : null;
    const partnerCard = hasPartner
      ? h('button', { type: 'button', class: 'ce-dh-card ce-dh-rowbtn', onClick: () => navigate('/mitra') }, icon('shop', { size: 20 }), h('span', null, h('strong', null, 'Order Mitra'), h('small', null, 'Rumah Sakit Dan Laboratorium')))
      : null;
    mount(host, h('div', { class: 'ce-stack ce-dh' }, header, statusCard, lowBalanceWarning, orderCardNode, today, partnerCard, collect, stayQueueCard(queue)));
  }

  void load();
  void loadRating();
  // Balance, status and the Stay queue change outside this screen (a top-up verified by Finance, an Admin override, another driver
  // joining or leaving the queue). The server signals each change, so this reloads at once; the 5 s timer only runs while the stream is down.
  const stopLive = liveRefresh(host, ['wallet', 'queue', 'orders'], load, 5_000);
  // Same 60s cadence as other slow-changing admin summaries in this app (e.g. the topbar's 20s and Live Tracking's
  // 30s are for genuinely live data; a rating average has no such need).
  const ratingRefresh = window.setInterval(() => { if (!host.isConnected) { window.clearInterval(ratingRefresh); stopLive(); document.removeEventListener('visibilitychange', onVisible); return; } if (!document.hidden) void loadRating(); }, 60_000);
  const onVisible = (): void => { if (!document.hidden && host.isConnected) void loadRating(); };
  document.addEventListener('visibilitychange', onVisible);
}
