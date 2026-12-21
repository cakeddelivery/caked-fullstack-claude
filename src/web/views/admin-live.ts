import type { AppContext } from '../session.js';
import { liveRefresh } from '../ui/realtime.js';
import { get } from '../ui/api.js';
import { badge, button, card, dataTable, emptyState, errorState, field, skeleton, stat } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { clock } from '../ui/format.js';
import { gacorBadge } from '../ui/gacor-badge.js';
import { icon } from '../ui/icons.js';
import { createLiveMap, type LiveMap, type MapConfig, type MapPin } from '../ui/live-map.js';
import { STATUS_LABEL } from './order-meta.js';
import { openOrder, type Row } from './admin-orders.js';

type Location = { latitude: number; longitude: number; accuracy_m: number | null; recorded_at: string; age_seconds: number | null; stale: boolean };
export type LiveDriver = {
  id: string; driver_code: string; full_name: string; username?: string | null; whatsapp_number: string; area_name: string; bid_status: 'ON_BID' | 'BREAK'; operational_state: 'STAY' | 'ON_PROGRESS' | 'BREAK' | null;
  queue_position: number | null; gacor?: boolean; group_position?: number | null; low_balance: boolean; stay_minutes: number | null; break_minutes: number | null; avatar_file_id: string | null;
  orders?: { id: string; order_code: string; status: string; customer_name: string; minutes_in_status: number; pickup_address: string | null; destination_address: string | null }[];
  order: { order_code: string; status: string; customer_name: string; minutes_in_status: number; pickup_address: string | null; destination_address: string | null } | null;
  location: Location | null;
};
export type Live = {
  generated_at: string; refresh_seconds: number; stale_after_seconds: number; areas: { id: string; name: string; code: string }[];
  center: { name: string; latitude: number; longitude: number; radius_m: number } | null; map: MapConfig | null;
  counts: { on_bid: number; stay: number; on_progress: number; on_break: number; with_location: number }; stages: Record<string, number>; drivers: LiveDriver[];
};

const NS = 'http://www.w3.org/2000/svg';
const STAGES = ['ASSIGNED', 'GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'PICKED_UP', 'GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER'] as const;
const VIEW_W = 640; const VIEW_H = 360;

function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}, ...children: (Node | string)[]): SVGElementTagNameMap[K] {
  const node = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  for (const child of children) node.append(child);
  return node;
}
const minutes = (value: number | null): string => (value === null ? '-' : value < 1 ? 'Baru Saja' : value < 60 ? value + ' menit' : Math.floor(value / 60) + ' jam ' + (value % 60) + ' menit');
const ageText = (location: Location | null): string => {
  if (!location || location.age_seconds === null) return 'Belum Ada Posisi';
  const seconds = location.age_seconds;
  return (seconds < 60 ? seconds + ' detik' : seconds < 3600 ? Math.round(seconds / 60) + ' menit' : Math.round(seconds / 3600) + ' jam') + ' lalu';
};
const mapsLink = (location: Location): string => 'https://www.google.com/maps?q=' + location.latitude.toFixed(6) + ',' + location.longitude.toFixed(6);
const stateBadge = (driver: LiveDriver): HTMLElement => driver.bid_status === 'BREAK' ? badge('BREAK', 'warning', 'coffee') : driver.operational_state === 'ON_PROGRESS' ? badge('ON PROGRESS', 'info', 'progress') : badge('STAY', 'success', 'stay');

/** One pin per driver that has a position; shared by Live Tracking and the dashboard's live map. */
export function livePins(data: Live): MapPin[] {
  return data.drivers.filter((driver) => driver.location).map((driver) => ({
    id: driver.id, kind: driver.bid_status === 'BREAK' ? 'break' : driver.operational_state === 'ON_PROGRESS' ? 'progress' : 'stay',
    // The number on the photo is how many orders the driver is working on (0 for a STAY driver with none); BREAK stays 'B' (Cak Ed, 23 Nov 2026).
    text: driver.bid_status === 'BREAK' ? 'B' : String(driver.orders?.length ?? (driver.order ? 1 : 0)), title: driver.full_name + ' (' + driver.driver_code + ')',
    // The nickname (username) is what the pin shows, the full name when none is set (Owner, 6 Okt 2026).
    name: driver.username || driver.full_name, photo_file_id: driver.avatar_file_id, gacor: Boolean(driver.gacor),
    detail: (driver.bid_status === 'BREAK' ? 'BREAK' : driver.operational_state === 'ON_PROGRESS' ? 'ON PROGRESS' : 'STAY') + ' · ' + ageText(driver.location),
    orders: (driver.orders ?? []).map((item) => ({ id: item.id, code: item.order_code, status: STATUS_LABEL[item.status] ?? item.status, route: (item.pickup_address ?? '-') + ' → ' + (item.destination_address ?? '-') })),
    latitude: driver.location!.latitude, longitude: driver.location!.longitude, stale: driver.location!.stale, link: mapsLink(driver.location!),
  }));
}

/**
 * A plot of the drivers around the area centre, drawn locally: no map tiles and no third-party requests.
 * Distances are true (metres), so rings and the geofence read correctly; roads and names of places arrive when a map provider is chosen.
 */
export function plot(data: Live): SVGSVGElement {
  const located = data.drivers.filter((driver) => driver.location);
  const centre = data.center ?? (located.length ? { latitude: located.reduce((sum, d) => sum + d.location!.latitude, 0) / located.length, longitude: located.reduce((sum, d) => sum + d.location!.longitude, 0) / located.length, radius_m: 0, name: 'Pusat' } : null);
  const chart = svg('svg', { viewBox: '0 0 ' + VIEW_W + ' ' + VIEW_H, class: 'ce-map', role: 'img', 'aria-label': 'Denah Posisi ' + located.length + ' Driver Terhadap Titik Pusat Area' });
  chart.append(svg('rect', { class: 'ce-map-bg', width: VIEW_W, height: VIEW_H, rx: 10 }));
  if (!centre) { chart.append(svg('text', { class: 'ce-map-empty', x: VIEW_W / 2, y: VIEW_H / 2 }, 'Belum Ada Posisi Driver')); return chart; }
  const metersPerLat = 110_540; const metersPerLng = 111_320 * Math.cos((centre.latitude * Math.PI) / 180);
  const offset = (location: Location) => ({ x: (location.longitude - centre.longitude) * metersPerLng, y: -(location.latitude - centre.latitude) * metersPerLat });
  const far = Math.max(centre.radius_m, ...located.map((driver) => Math.hypot(offset(driver.location!).x, offset(driver.location!).y)), 500);
  const reach = far * 1.15;
  const scale = Math.min(VIEW_W, VIEW_H) / 2 / reach * 0.92;
  const cx = VIEW_W / 2; const cy = VIEW_H / 2;
  const ringLabel = (meters: number) => (meters >= 1000 ? (meters / 1000).toFixed(meters % 1000 ? 1 : 0).replace('.', ',') + ' km' : Math.round(meters) + ' m');
  for (const fraction of [0.5, 1]) {
    const meters = (far * fraction);
    chart.append(svg('circle', { class: 'ce-map-ring', cx, cy, r: meters * scale }), svg('text', { class: 'ce-map-label', x: cx + meters * scale * 0.72 + 4, y: cy - meters * scale * 0.72 - 4 }, ringLabel(meters)));
  }
  if (data.center) chart.append(svg('circle', { class: 'ce-map-fence', cx, cy, r: data.center.radius_m * scale }));
  chart.append(svg('circle', { class: 'ce-map-center', cx, cy, r: 5 }), svg('text', { class: 'ce-map-label', x: cx + 9, y: cy + 4 }, centre.name));
  for (const driver of located) {
    const { x, y } = offset(driver.location!);
    const kind = driver.bid_status === 'BREAK' ? 'break' : driver.operational_state === 'ON_PROGRESS' ? 'progress' : 'stay';
    const text = kind === 'break' ? 'B' : String(driver.orders?.length ?? (driver.order ? 1 : 0));
    const pin = svg('g', { class: 'ce-pin ce-pin-' + kind + (driver.location!.stale ? ' is-stale' : ''), transform: 'translate(' + (cx + x * scale).toFixed(1) + ' ' + (cy + y * scale).toFixed(1) + ')' },
      svg('title', {}, driver.full_name + ' · ' + driver.driver_code + ' · ' + ageText(driver.location)), svg('circle', { r: 14 }), svg('text', { y: 4 }, text));
    chart.append(pin);
  }
  return chart;
}

/** Live view for the operations admin. Refreshes itself while the page is open. */
export function renderAdminLive(host: HTMLElement, app: AppContext): void {
  const root = h('div', { class: 'ce-stack' });
  mount(host, root);
  let areaId = ''; let query = ''; let restTab = 0;
  const area = field({ name: 'area', label: 'Area', options: [{ value: '', label: 'Semua Area' }] });
  const search = field({ name: 'q', label: 'Cari Driver', type: 'search', placeholder: 'Nama Atau Kode Driver', maxlength: 80 });
  const stamp = h('span', { class: 'ce-muted', role: 'status' }, 'Memuat…');
  const statsHost = h('div', null, skeleton(2));
  const queueHost = h('div', null);
  const restHost = h('div', { class: 'ce-stack' });
  const canvas = h('div', { class: 'ce-livemap-canvas is-loading', role: 'region', 'aria-label': 'Peta Posisi Driver ON BID' });
  const fallback = h('div', { class: 'ce-stack' });
  const legend = h('div', { class: 'ce-badges' }, badge('Angka = Jumlah Order Yang Sedang Dikerjakan', 'info', 'progress'), badge('Hijau = STAY (0 = Belum Ada Order)', 'success', 'stay'), badge('B = BREAK (Saldo Minim)', 'warning', 'coffee'));
  const note = h('p', { class: 'ce-muted' });
  const recenter = button('Pusatkan Peta', { icon: 'pin', onClick: () => controller?.recenter() });
  // Full screen (desktop only): the map stage fills the screen and keeps the STAY queue one tap away in a side panel (Cak Ed, 23 Nov 2026).
  const queuePanelBody = h('div', null);
  const queuePanel = h('aside', { class: 'ce-livemap-queue', hidden: true, 'aria-label': 'Antrean STAY' }, h('h3', null, 'Antrean STAY (Siapa Duluan)'), queuePanelBody);
  const queueToggle = button('Antrean STAY', { icon: 'stay', onClick: () => { queuePanel.hidden = !queuePanel.hidden; } });
  const exitFull = button('Keluar Layar Penuh', { icon: 'x', onClick: () => { void document.exitFullscreen?.(); } });
  const stageTools = h('div', { class: 'ce-livemap-tools' }, queueToggle, exitFull);
  const stage = h('div', { class: 'ce-livemap-stage' }, canvas, stageTools, queuePanel);
  const desktop = window.matchMedia('(min-width: 1024px) and (hover: hover)');
  const fullscreenBtn = button('Layar Penuh', { icon: 'expand', onClick: () => { void stage.requestFullscreen?.(); } });
  const syncFull = () => {
    const on = document.fullscreenElement === stage;
    stage.classList.toggle('is-fs', on); queuePanel.hidden = !on;
    window.setTimeout(() => controller?.resize(), 50);
  };
  document.addEventListener('fullscreenchange', syncFull);
  const syncDesktop = () => { fullscreenBtn.hidden = !desktop.matches || !document.fullscreenEnabled; };
  desktop.addEventListener('change', syncDesktop); syncDesktop();
  const mapCard = card('Peta Posisi Driver', h('div', { class: 'ce-stack' }, stage, fallback, legend, note), { action: h('div', { class: 'ce-import-actions' }, fullscreenBtn, recenter) });
  let controller: LiveMap | null = null; let mapState: 'idle' | 'loading' | 'ready' | 'fallback' = 'idle';
  let timer = 0; let busy = false; let areasReady = false; let lastArea = ''; let baseNote = '';

  async function ensureMap(data: Live): Promise<void> {
    if (mapState !== 'idle') return;
    mapState = 'loading';
    const result = data.map ? await createLiveMap(canvas, data.map, data.center) : { map: null, reason: 'Admin Belum Mengatur Server Peta.' };
    controller = result.map;
    mapState = controller ? 'ready' : 'fallback';
    canvas.classList.remove('is-loading');
    canvas.hidden = !controller; recenter.hidden = !controller;
    const stale = ' Pin Pudar Berarti Posisi Belum Diperbarui Lebih Dari ' + Math.round(data.stale_after_seconds / 60) + ' menit.';
    if (controller) {
      baseNote = 'Geser Dan Zoom Dengan Bebas; Ketuk Pin Untuk Melihat Detail.' + stale;
      note.textContent = baseNote;
      // A tile fetch failing AFTER the map is already showing (flaky connection — tiles are never cached by the
      // PWA service worker) used to leave a silent blank canvas with no clue it was a network hiccup, not the
      // server (Owner report, 13 Okt 2026). Swap the note in and back out instead of guessing a fallback.
      controller.onOrderClick((orderId) => { openOrder({ id: orderId, order_code: '…' } as Row, app, () => { void load(); }); });
      controller.onTileError((message) => { note.textContent = message ?? baseNote; });
    } else {
      // The specific reason is shown on-screen (not just console.error) so a failure on a device nobody can attach
      // devtools to (Owner's phone, 12 Okt 2026) can still be read and reported back.
      note.textContent = 'Peta Jalan Tidak Dapat Dimuat, Jadi Ditampilkan Denah Jarak Dari Titik Pusat. Detail: ' + result.reason + stale;
    }
  }

  async function load(): Promise<void> {
    if (busy) return;
    busy = true;
    try {
      const params = new URLSearchParams(); if (areaId) params.set('area_id', areaId); if (query) params.set('q', query);
      const { data } = await get<Live>('admin/operations/live' + (params.size ? '?' + params : ''));
      if (!areasReady) {
        areasReady = true;
        (area.input as HTMLSelectElement).replaceChildren(...[{ id: '', name: 'Semua area' }, ...data.areas].map((item) => h('option', { value: item.id }, item.name)));
      }
      stamp.textContent = 'Diperbarui ' + clock(data.generated_at) + ' · Otomatis Tiap ' + data.refresh_seconds + ' detik';
      await ensureMap(data);
      draw(data);
      if (controller && lastArea !== areaId) { lastArea = areaId; controller.recenter(); }
    } catch (error) { mount(statsHost, errorState(error instanceof Error ? error.message : 'Live Tracking Tidak Dapat Dimuat.', () => { void load(); })); }
    finally { busy = false; }
  }

  function draw(data: Live): void {
    const queue = data.drivers.filter((driver) => driver.operational_state === 'STAY');
    const working = data.drivers.filter((driver) => driver.operational_state === 'ON_PROGRESS');
    const resting = data.drivers.filter((driver) => driver.bid_status === 'BREAK');
    // Saldo at or below the block threshold pushes the driver to the bottom of the queue, red with an X, until top-up.
    const blocked = data.drivers.filter((driver) => driver.low_balance && driver.bid_status === 'BREAK');
    const mapAction = (driver: LiveDriver): HTMLElement | string => driver.location
      ? h('a', { class: 'ce-btn ce-btn-sm', href: mapsLink(driver.location), target: '_blank', rel: 'noopener noreferrer' }, icon('pin', { size: 16 }), 'Peta')
      : h('span', { class: 'ce-muted' }, 'Belum Ada Posisi');

    mount(statsHost, h('div', { class: 'ce-stat-grid' }, stat('Total Driver ON', String(data.counts.on_bid), 'STAY + ON PROGRESS'), stat('STAY', String(data.counts.stay), 'Antrean'), stat('ON PROGRESS', String(data.counts.on_progress), 'Mengantar'), ...(data.counts.on_break > 0 ? [stat('BREAK', String(data.counts.on_break), 'Saldo Minim')] : []), stat('Posisi Terbaru', String(data.counts.with_location), 'dari ' + data.drivers.length + ' driver')));

    const pins = livePins(data);
    if (controller) controller.update(pins, data.center);
    else mount(fallback, plot(data));

    // Two queues (Cak Ed, 1 Dec 2026): Gacor drivers are offered orders first, then the regular STAY drivers; each group counts from 1.
    const blockedRows = (): HTMLElement[] => blocked.map((driver) => h('li', { class: 'is-blocked' },
      h('span', { class: 'ce-queue-no' }, icon('x', { size: 14 })), h('span', { class: 'ce-queue-who' }, h('strong', null, driver.full_name + ' ✕'), h('span', null, driver.driver_code + ' · Saldo Minim, Top-up Dulu'))));
    const groupView = (title: string, rows: LiveDriver[], gacor: boolean): HTMLElement => h('section', { class: 'ce-queue-group' + (gacor ? ' is-gacor' : '') },
      h('h4', { class: 'ce-queue-group-title' }, gacor ? gacorBadge(26) : null, h('span', null, title + ' (' + rows.length + ')')),
      rows.length
        ? h('ol', { class: 'ce-queue-list' }, rows.map((driver) => h('li', { class: driver.group_position === 1 ? 'is-first' : '' },
          h('span', { class: 'ce-queue-no' }, String(driver.group_position ?? driver.queue_position)), h('span', { class: 'ce-queue-who' }, h('strong', null, driver.full_name), h('span', null, driver.driver_code + ' · STAY ' + minutes(driver.stay_minutes))), driver.group_position === 1 ? badge('Berikutnya', 'brand') : null)))
        : h('p', { class: 'ce-muted ce-queue-group-empty' }, gacor ? 'Tidak Ada Driver Gacor Yang STAY.' : 'Tidak Ada Driver Reguler Yang STAY.'));
    const queueView = (): HTMLElement | string => queue.length || blocked.length
      ? h('div', { class: 'ce-stack' }, queue.length ? [groupView('Antrean Gacor', queue.filter((driver) => driver.gacor), true), groupView('Antrean Reguler', queue.filter((driver) => !driver.gacor), false)] : null, blocked.length ? h('ol', { class: 'ce-queue-list' }, blockedRows()) : null)
      : emptyState('stay', 'Tidak Ada Driver STAY', 'Driver Yang ON BID Dan Tidak Sedang Mengantar Muncul Di Sini; Yang Paling Lama Menunggu Di Urutan Pertama.');
    mount(queueHost, card('Antrean STAY (Siapa Duluan)', queueView()));
    mount(queuePanelBody, queueView());

    mount(restHost,
      card('Driver Berdasarkan Progres Order', h('div', { class: 'ce-stack' },
        h('div', { class: 'ce-stat-grid' }, STAGES.map((stage) => stat(STATUS_LABEL[stage] ?? stage, String(data.stages[stage] ?? 0)))),
        working.length
          ? dataTable([{ label: 'Driver', title: true }, { label: 'Order' }, { label: 'Rute' }, { label: 'Status Order' }, { label: 'Sudah Di Status Ini', num: true }, { label: 'Aksi', action: true }],
            working.map((driver) => [
              h('strong', null, driver.full_name),
              driver.order?.order_code ?? '-',
              driver.order ? (driver.order.pickup_address ?? '-') + ' → ' + (driver.order.destination_address ?? '-') : 'Order Tidak Ditemukan',
              driver.order ? badge(STATUS_LABEL[driver.order.status] ?? driver.order.status, 'info', 'route') : '-',
              driver.order ? minutes(driver.order.minutes_in_status) : '-',
              mapAction(driver),
            ]))
          : h('p', { class: 'ce-muted ce-keep' }, 'Tidak Ada Driver Yang Sedang Mengantar.'))),
      card('Driver BREAK (Saldo Minim)', resting.length
        ? dataTable([{ label: 'Driver', title: true }, { label: 'Kode' }, { label: 'Lama BREAK', num: true }, { label: 'Aksi', action: true }],
          resting.map((driver) => [
            h('strong', null, driver.full_name),
            driver.driver_code,
            minutes(driver.break_minutes),
            h('a', { class: 'ce-btn ce-btn-sm', href: 'https://wa.me/' + driver.whatsapp_number.replace(/^\+/, ''), target: '_blank', rel: 'noopener noreferrer' }, icon('phone', { size: 16 }), 'WhatsApp'),
          ]))
        : h('p', { class: 'ce-muted ce-keep' }, 'Tidak Ada Driver BREAK Karena Saldo Minim.')),
      card('Semua Driver ON', data.drivers.length
        ? dataTable([{ label: 'Driver', title: true }, { label: 'Kode' }, { label: 'Status' }, { label: 'Posisi Terakhir' }, { label: 'Aksi', action: true }],
          data.drivers.map((driver) => [
            h('strong', null, driver.full_name),
            driver.driver_code,
            h('div', { class: 'ce-badges' }, stateBadge(driver), driver.location?.stale ? badge('Belum Diperbarui', 'warning') : null),
            ageText(driver.location),
            mapAction(driver),
          ]))
        : emptyState('users', 'Belum Ada Driver ON', 'Driver Yang ON BID Tampil Di Sini. Posisi Muncul Bila Aplikasi Driver Terbuka Dan Izin Lokasi Diberikan.')));
    // Cak Ed, 29 Nov 2026: three lists as one switch (one shown at a time) instead of three long cards under the map.
    // Break by hand is gone (Cak Ed, 29 Nov 2026); only the automatic BREAK of a minimum saldo remains, so its list shows only when a driver is in it.
    const allCards = Array.from(restHost.children) as HTMLElement[];
    const shown = resting.length ? [0, 1, 2] : [0, 2];
    const restCards = shown.map((index) => allCards[index]!);
    allCards.forEach((node) => { if (!restCards.includes(node)) node.hidden = true; });
    if (restTab >= restCards.length) restTab = 0;
    const restLabels = shown.map((index) => ['Sedang Mengantar (' + working.length + ')', 'BREAK Saldo Minim (' + resting.length + ')', 'Semua Driver ON (' + data.drivers.length + ')'][index]!);
    const paintRest = (): void => { restCards.forEach((node, index) => { node.hidden = index !== restTab; }); Array.from(restSwitch.children).forEach((node, index) => node.setAttribute('aria-pressed', String(index === restTab))); };
    const restSwitch = h('div', { class: 'ce-pills', role: 'group', 'aria-label': 'Daftar Driver' }, restLabels.map((label, index) => h('button', { type: 'button', class: 'ce-pill', 'aria-pressed': 'false', onClick: () => { restTab = index; paintRest(); } }, label)));
    restHost.prepend(restSwitch);
    paintRest();
  }

  mount(root,
    h('div', { class: 'ce-row-between' }, h('h1', { class: 'ce-page-title' }, 'Live Tracking Driver'), h('div', { class: 'ce-import-actions' }, stamp, button('Muat Ulang', { icon: 'refresh', onClick: () => { void load(); } }))),
    h('p', { class: 'ce-inline-notice' }, 'Posisi Hanya Tampil Untuk Driver Yang ON BID, Saat Aplikasi Driver Terbuka Dan Izin Lokasi Diberikan. Tidak Ada Riwayat Perjalanan Yang Disimpan; Posisi Dihapus Saat Driver OFF BID.'),
    h('div', { class: 'ce-filters' }, area.root, search.root), statsHost, h('div', { class: 'ce-split' }, mapCard, queueHost), restHost);
  area.input.addEventListener('change', () => { areaId = area.value(); void load(); });
  let typing = 0;
  search.input.addEventListener('input', () => { window.clearTimeout(typing); typing = window.setTimeout(() => { query = search.value(); void load(); }, 350); });

  void load();
  // The page refreshes itself, and stops (and frees the map) as soon as the admin leaves it.
  // Pins, numbers and the Stay queue update at once on a server signal; the 30 s timer is the fallback while the stream is down.
  liveRefresh(root, ['queue', 'orders', 'location'], load, 30_000);
  timer = window.setInterval(() => { if (!root.isConnected) { window.clearInterval(timer); controller?.destroy(); controller = null; document.removeEventListener('fullscreenchange', syncFull); } }, 3_000);
}
