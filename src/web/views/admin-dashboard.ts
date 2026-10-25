import type { AppContext } from '../session.js';
import { get } from '../ui/api.js';
import { badge, button, card, emptyState, errorState, skeleton, type Tone } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { clock, dateOnly, dateTime, rupiah } from '../ui/format.js';
import { icon, type IconName } from '../ui/icons.js';
import { createLiveMap, type LiveMap } from '../ui/live-map.js';
import { renderHub, type HubSection } from './admin-hub.js';
import { kpiCard, kpiGrid } from './admin-kpi.js';
import { livePins, plot, renderAdminLive, type Live } from './admin-live.js';
import { renderAdminOperations } from './admin-operations.js';
import { STATUS_LABEL, statusTone } from './order-meta.js';

type Overview = {
  business_date: string; days: number;
  today?: { orders_created: number; completed: number; cancelled: number; active: number; waiting_admin: number; oldest_waiting_minutes: number | null; omset: number; commission?: number };
  services?: { code: string; name: string; total: number }[];
  trend?: { date: string; completed: number; omset: number }[];
  hourly?: { hour: number; total: number }[];
  top_drivers?: { driver_id: string; driver_code: string; full_name: string; completed: number; omset: number }[];
  drivers?: { total: number; on_bid: number; stay: number; on_progress: number; on_break: number; off_bid: number };
  documents_expiring?: { driver_id: string; driver_code: string; full_name: string; document: 'SIM' | 'STNK'; expires_on: string; expired: boolean }[];
  queues: Record<string, number>;
  last_close?: { business_date: string; status: string; trigger: string; finished_at: string | null } | null;
};
type OrderRow = { id: string; order_code: string; status: string; customer_name: string; destination: { address: string; region_name: string | null }; total_amount: number; service_name: string; created_at: string };
type Alert = { tone: Tone; icon: IconName; title: string; note: string; path: string };

const NS = 'http://www.w3.org/2000/svg';
const SLOW_ORDER_MINUTES = 30;
const QUEUES: { key: string; label: string; icon: IconName; path: string }[] = [
  { key: 'driver_applications', label: 'Pendaftaran driver menunggu', icon: 'users', path: '/driver/verifikasi' },
  { key: 'driver_changes', label: 'Perubahan data driver menunggu', icon: 'shield', path: '/driver/perubahan' },
  { key: 'deposits', label: 'Top-up saldo menunggu verifikasi', icon: 'wallet', path: '/keuangan' },
  { key: 'claims', label: 'Klaim transfer menunggu', icon: 'file', path: '/keuangan' },
  { key: 'refunds', label: 'Resign driver menunggu refund', icon: 'wallet', path: '/keuangan' },
  { key: 'support_open', label: 'Keluhan pelanggan belum selesai', icon: 'chat', path: '/bantuan' },
  { key: 'messages_failed', label: 'Pesan WhatsApp gagal terkirim', icon: 'bell', path: '/pesan' },
];
// Monokrom: satu keluarga ungu dari gelap ke terang, dibedakan lewat legenda bertulisan.
const SERVICE_COLORS = ['#51159b', '#7a4fb5', '#a48bcf', '#cbbde6', '#6b6478'];
const TABS: { key: string; label: string; match: (status: string) => boolean }[] = [
  { key: 'all', label: 'Semua', match: () => true },
  { key: 'waiting', label: 'Menunggu admin', match: (status) => status === 'WAITING_ADMIN' },
  { key: 'running', label: 'Berjalan', match: (status) => !['WAITING_ADMIN', 'COMPLETED', 'CANCELLED', 'FAILED'].includes(status) },
  { key: 'done', label: 'Selesai', match: (status) => status === 'COMPLETED' },
];

function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}, ...children: (Node | string)[]): SVGElementTagNameMap[K] {
  const node = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  for (const child of children) node.append(child);
  return node;
}
const shortDay = (date: string): string => new Date(date + 'T12:00:00+07:00').toLocaleDateString('id-ID', { weekday: 'short', timeZone: 'Asia/Jakarta' });
const greeting = (): string => {
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jakarta', hour: '2-digit', hour12: false }).format(new Date()));
  return hour < 11 ? 'Selamat pagi' : hour < 15 ? 'Selamat siang' : hour < 18 ? 'Selamat sore' : 'Selamat malam';
};
const minutesText = (value: number): string => (value < 1 ? 'baru saja' : value < 60 ? value + ' menit' : Math.floor(value / 60) + ' jam ' + (value % 60) + ' menit');

/** Orders per day as an area chart; the last point is highlighted. */
export function trendChart(trend: NonNullable<Overview['trend']>): SVGSVGElement {
  const W = 520; const H = 190; const left = 24; const right = W - 20; const top = 24; const bottom = 156;
  const peak = Math.max(4, ...trend.map((row) => row.completed));
  const step = trend.length > 1 ? (right - left) / (trend.length - 1) : 0;
  const points = trend.map((row, index) => ({ x: left + index * step, y: bottom - (row.completed / peak) * (bottom - top), row }));
  const chart = svg('svg', { viewBox: '0 0 ' + W + ' ' + H, class: 'ce-chart', role: 'img', 'aria-label': 'Order selesai ' + trend.length + ' hari terakhir, hari ini ' + (trend[trend.length - 1]?.completed ?? 0) });
  for (const y of [top, (top + bottom) / 2, bottom]) chart.append(svg('line', { x1: left, x2: right, y1: y, y2: y, class: 'ce-chart-grid' }));
  if (points.length) {
    const line = points.map((point, index) => (index ? 'L' : 'M') + point.x.toFixed(1) + ' ' + point.y.toFixed(1)).join(' ');
    chart.append(svg('path', { d: line + ' L' + points[points.length - 1]!.x.toFixed(1) + ' ' + bottom + ' L' + points[0]!.x.toFixed(1) + ' ' + bottom + ' Z', class: 'ce-chart-area' }), svg('path', { d: line, class: 'ce-chart-line' }));
    // Long periods (30 or 90 days) would crowd the axis, so only every few days get a label and a dot.
    const step = Math.max(1, Math.ceil(points.length / 8));
    points.forEach((point, index) => {
      const last = index === points.length - 1;
      const marked = last || index % step === 0;
      if (points.length <= 14 || marked) chart.append(svg('circle', { cx: point.x, cy: point.y, r: last ? 6 : 4.5, class: last ? 'ce-chart-dot is-last' : 'ce-chart-dot' }, svg('title', {}, shortDay(point.row.date) + ': ' + point.row.completed + ' selesai · ' + rupiah(point.row.omset))));
      if (marked && (last || points.length - 1 - index >= step / 2)) chart.append(svg('text', { x: point.x, y: H - 10, class: 'ce-chart-label', 'text-anchor': 'middle' }, points.length > 10 ? new Date(point.row.date + 'T12:00:00+07:00').toLocaleDateString('id-ID', { day: 'numeric', month: 'short', timeZone: 'Asia/Jakarta' }) : shortDay(point.row.date)));
    });
    const lastPoint = points[points.length - 1]!;
    chart.append(svg('text', { x: lastPoint.x, y: Math.max(14, lastPoint.y - 12), class: 'ce-chart-value', 'text-anchor': 'middle' }, String(lastPoint.row.completed)));
  }
  return chart;
}

/** Order masuk per jam hari ini, sebagai bar chart — jam dengan order terbanyak ditonjolkan. */
export function hourlyChart(hourly: NonNullable<Overview['hourly']>): SVGSVGElement {
  const W = 520; const H = 190; const left = 24; const right = W - 10; const top = 24; const bottom = 156;
  const peak = Math.max(4, ...hourly.map((row) => row.total));
  const slot = (right - left) / hourly.length;
  const barWidth = Math.min(14, slot * 0.6);
  const peakHour = hourly.reduce((best, row) => (row.total > best.total ? row : best), hourly[0]!);
  const chart = svg('svg', { viewBox: '0 0 ' + W + ' ' + H, class: 'ce-chart', role: 'img', 'aria-label': 'Order masuk per jam hari ini, puncak jam ' + String(peakHour.hour).padStart(2, '0') + ' dengan ' + peakHour.total + ' order' });
  for (const y of [top, (top + bottom) / 2, bottom]) chart.append(svg('line', { x1: left, x2: right, y1: y, y2: y, class: 'ce-chart-grid' }));
  hourly.forEach((row) => {
    const index = row.hour;
    const x = left + index * slot + (slot - barWidth) / 2;
    const barHeight = (row.total / peak) * (bottom - top);
    const y = bottom - barHeight;
    const isPeak = row.total > 0 && row.total === peakHour.total;
    chart.append(
      svg('rect', { x, y, width: barWidth, height: row.total > 0 ? Math.max(barHeight, 2) : 0, rx: 2, class: 'ce-chart-bar' + (isPeak ? ' is-peak' : '') }, svg('title', {}, String(row.hour).padStart(2, '0') + '.00: ' + row.total + ' order')),
    );
    if (row.hour % 3 === 0) chart.append(svg('text', { x: x + barWidth / 2, y: H - 10, class: 'ce-chart-label', 'text-anchor': 'middle' }, String(row.hour).padStart(2, '0')));
  });
  return chart;
}

function donut(rows: { name: string; total: number }[]): { chart: SVGSVGElement; legend: HTMLElement } {
  const total = rows.reduce((sum, row) => sum + row.total, 0);
  const R = 46; const C = 2 * Math.PI * R;
  const chart = svg('svg', { viewBox: '0 0 132 132', class: 'ce-donut', role: 'img', 'aria-label': 'Komposisi ' + total + ' order hari ini per layanan' });
  const ring = svg('g', { transform: 'rotate(-90 66 66)', fill: 'none', 'stroke-width': 20 });
  chart.append(svg('circle', { cx: 66, cy: 66, r: R, fill: 'none', stroke: '#eee8f8', 'stroke-width': 20 }), ring);
  let offset = 0;
  rows.forEach((row, index) => {
    const length = total ? (row.total / total) * C : 0;
    ring.append(svg('circle', { cx: 66, cy: 66, r: R, stroke: SERVICE_COLORS[index % SERVICE_COLORS.length]!, 'stroke-dasharray': length.toFixed(1) + ' ' + C.toFixed(1), 'stroke-dashoffset': (-offset).toFixed(1) }));
    offset += length;
  });
  chart.append(svg('text', { x: 66, y: 66, class: 'ce-donut-total', 'text-anchor': 'middle' }, String(total)), svg('text', { x: 66, y: 82, class: 'ce-donut-caption', 'text-anchor': 'middle' }, 'order'));
  const legend = h('div', { class: 'ce-legend' }, rows.map((row, index) => h('div', { class: 'ce-legend-row' },
    h('span', { class: 'ce-legend-dot', 'data-color': String(index % SERVICE_COLORS.length) }), h('span', null, row.name), h('strong', null, total ? Math.round((row.total / total) * 100) + '%' : '0%'))));
  return { chart, legend };
}

export function renderAdminDashboard(host: HTMLElement, app: AppContext, navigate: (path: string) => void): void {
  const can = (permission: string) => app.identity.permissions.includes(permission);
  const firstName = (app.identity.display_name ?? '').trim().split(/\s+/)[0] || 'Admin';
  const title = h('div', { class: 'ce-dash-head' }, h('div', null, h('h1', { class: 'ce-page-title' }, greeting() + ', ' + firstName), h('p', { class: 'ce-muted' }, 'Ringkasan operasional Cak Ed hari ini.')));
  mount(host, h('div', { class: 'ce-stack' }, title, skeleton(5)));

  void (async () => {
    try {
      const wantsLive = can('operations.read');
      const [{ data }, live, orders] = await Promise.all([
        get<Overview>('admin/dashboard?days=7'),
        wantsLive ? get<Live>('admin/operations/live').then((result) => result.data, () => null) : Promise.resolve(null),
        can('orders.read.all') ? get<OrderRow[]>('admin/orders?limit=30').then((result) => result.data, () => [] as OrderRow[]) : Promise.resolve(null),
      ]);

      // ---- KPI cards (always visible, above the collapsed sections below) -------------------------------
      const kpis: HTMLElement[] = [];
      const kpi = (tone: 'purple' | 'orange' | 'mint' | 'skin', iconName: IconName, label: string, value: string, note: string, path?: string) => kpiCard(tone, iconName, label, value, note, path ? () => navigate(path) : undefined);
      if (data.today) {
        const t = data.today;
        kpis.push(kpi('purple', 'package', 'Order hari ini', String(t.orders_created), t.completed + ' selesai · ' + t.cancelled + ' dibatalkan', can('orders.read.all') ? '/order' : undefined));
        kpis.push(kpi('orange', 'stay', 'Menunggu admin', String(t.waiting_admin), t.waiting_admin > 0 && t.oldest_waiting_minutes !== null ? 'Terlama ' + minutesText(t.oldest_waiting_minutes) : 'Tidak ada antrean', can('orders.read.all') ? '/order' : undefined));
      }
      if (data.drivers) kpis.push(kpi('mint', 'bike', 'Driver ON BID', String(data.drivers.on_bid), data.drivers.stay + ' STAY · ' + data.drivers.on_progress + ' ON PROGRESS', can('operations.read') ? '/live' : undefined));
      if (data.today) {
        const t = data.today;
        kpis.push(kpi('skin', 'check', 'Order selesai', String(t.completed), (t.orders_created ? Math.round((t.completed / t.orders_created) * 100) : 0) + '% dari order masuk', can('orders.read.all') ? '/order' : undefined));
      }
      // SIM/STNK driver mendekati atau sudah kedaluwarsa (Owner, 11 Okt 2026) — supaya Admin bisa ingatkan driver
      // memperpanjang sebelum dokumennya habis, bukan baru tahu sesudahnya.
      if (data.documents_expiring) {
        const expiredCount = data.queues.documents_expired ?? 0;
        kpis.push(kpi('orange', 'alert', 'Dokumen ≤30 hari', String(data.queues.documents_expiring ?? 0), expiredCount > 0 ? expiredCount + ' sudah kedaluwarsa' : 'SIM/STNK driver', can('drivers.read.all') ? '/driver' : undefined));
      }

      // ---- Alerts (shared by the "live" section's body and its hub-row badge count) ---------------------
      const alerts: Alert[] = [];
      if (data.today && data.today.waiting_admin > 0) alerts.push({ tone: 'warning', icon: 'stay', title: data.today.waiting_admin + ' order menunggu admin', note: data.today.oldest_waiting_minutes !== null ? 'Terlama ' + minutesText(data.today.oldest_waiting_minutes) : 'Segera tugaskan driver', path: '/order' });
      const slow = live ? live.drivers.filter((driver) => driver.order && driver.order.minutes_in_status >= SLOW_ORDER_MINUTES) : [];
      if (slow.length) alerts.push({ tone: 'danger', icon: 'alert', title: slow.length + ' order tersendat', note: 'Tidak berubah lebih dari ' + SLOW_ORDER_MINUTES + ' menit. Terlama ' + slow[0]!.order!.order_code + '.', path: '/live' });
      const lowBalance = live ? live.drivers.filter((driver) => driver.low_balance) : [];
      if (lowBalance.length) alerts.push({ tone: 'danger', icon: 'wallet', title: lowBalance.length + ' driver saldo minim', note: 'Otomatis BREAK dan di dasar antrean sampai top-up.', path: '/live' });
      else if ((data.queues.low_balances ?? 0) > 0) alerts.push({ tone: 'danger', icon: 'wallet', title: data.queues.low_balances + ' driver saldo minim', note: 'Tidak dapat ON BID sampai top-up terverifikasi.', path: '/keuangan' });
      const docsExpired = data.queues.documents_expired ?? 0;
      const docsExpiring = (data.queues.documents_expiring ?? 0) + docsExpired;
      if (docsExpiring > 0) alerts.push({ tone: docsExpired > 0 ? 'danger' : 'warning', icon: 'alert', title: docsExpiring + ' dokumen SIM/STNK driver perlu diperpanjang', note: docsExpired > 0 ? docsExpired + ' sudah kedaluwarsa' : 'Kedaluwarsa dalam 30 hari ke depan', path: '/driver' });
      for (const queue of QUEUES) {
        const total = data.queues[queue.key] ?? 0;
        if (total > 0) alerts.push({ tone: 'info', icon: queue.icon, title: total + ' ' + queue.label.toLowerCase(), note: 'Buka untuk meninjau.', path: queue.path });
      }

      // ---- Section: Operasional langsung (live map + Perlu perhatian) ------------------------------------
      function renderLiveSection(container: HTMLElement): void {
        const alertCard = card('Perlu perhatian', h('div', { class: 'ce-alert-list' }, alerts.length
          ? alerts.map((item) => h('button', { type: 'button', class: 'ce-alert ce-alert-' + item.tone, onClick: () => navigate(item.path) }, h('span', { class: 'ce-alert-icon' }, icon(item.icon, { size: 20 })), h('span', { class: 'ce-alert-text' }, h('strong', null, item.title), h('small', null, item.note))))
          : [h('div', { class: 'ce-alert ce-alert-success' }, h('span', { class: 'ce-alert-icon' }, icon('check', { size: 20 })), h('span', { class: 'ce-alert-text' }, h('strong', null, 'Semua aman'), h('small', null, 'Tidak ada yang perlu ditangani saat ini.')))]),
        { footer: wantsLive ? button('Buka Live Tracking', { variant: 'primary', icon: 'radar', onClick: () => navigate('/live') }) : null });

        if (!live || !data.today) { mount(container, alertCard); return; }
        const t = data.today;
        const pct = t.orders_created ? Math.round((t.completed / t.orders_created) * 100) : 0;
        const canvas = h('div', { class: 'ce-livemap-canvas ce-dash-map', role: 'region', 'aria-label': 'Peta posisi driver ON BID dan BREAK' });
        const fallback = h('div', { class: 'ce-dash-plot', hidden: true });
        const mapNote = h('small', { class: 'ce-muted', hidden: true });
        const stamp = h('small', { class: 'ce-muted', role: 'status' }, 'Diperbarui ' + clock(live.generated_at));
        const progress = h('span', { class: 'ce-progress-bar' }, h('span', { class: 'ce-progress-fill', 'data-pct': String(pct) }));
        (progress.firstElementChild as HTMLElement).style.width = pct + '%';
        let controller: LiveMap | null = null;
        const paint = (state: Live) => {
          stamp.textContent = 'Diperbarui ' + clock(state.generated_at) + ' · otomatis tiap ' + state.refresh_seconds + ' detik';
          if (controller) controller.update(livePins(state), state.center);
          else mount(fallback, plot(state));
        };
        const liveCard = card('Operasional langsung', h('div', { class: 'ce-stack' },
          h('div', { class: 'ce-progress-head' }, h('div', null, h('small', null, 'Progres order hari ini'), h('strong', { class: 'ce-progress-value' }, pct + '%')), progress),
          h('div', { class: 'ce-mini-grid' },
            h('div', { class: 'ce-mini' }, h('span', { class: 'ce-mini-icon ce-mini-mint' }, icon('check', { size: 18 })), h('span', null, h('small', null, 'Selesai'), h('strong', null, String(t.completed)))),
            h('div', { class: 'ce-mini' }, h('span', { class: 'ce-mini-icon ce-mini-purple' }, icon('route', { size: 18 })), h('span', null, h('small', null, 'Berjalan'), h('strong', null, String(t.active)))),
            h('div', { class: 'ce-mini' }, h('span', { class: 'ce-mini-icon ce-mini-red' }, icon('x', { size: 18 })), h('span', null, h('small', null, 'Dibatalkan'), h('strong', null, String(t.cancelled))))),
          canvas, fallback, mapNote,
          h('div', { class: 'ce-badges' }, badge('Angka = urutan antrean STAY', 'success', 'stay'), badge('P = ON PROGRESS', 'info', 'progress'), badge('B = BREAK', 'warning', 'coffee'), stamp)));
        mount(container, h('div', { class: 'ce-dash-live' }, liveCard, alertCard));
        // The map library loads after the section is on screen; the denah fallback covers devices that cannot run
        // it. Checking canvas.isConnected (not a page-level flag) lets this self-stop both when the admin leaves
        // the page AND when they just switch to a different hub section — either way `canvas` is detached once
        // renderHub replaces this section's body with another one's.
        void (async () => {
          const result = live.map ? await createLiveMap(canvas, live.map, live.center) : { map: null, reason: 'Admin belum mengatur server peta.' };
          controller = result.map;
          canvas.hidden = !controller; fallback.hidden = Boolean(controller);
          mapNote.hidden = Boolean(controller);
          mapNote.textContent = controller ? '' : 'Peta jalan tidak dapat dimuat. Detail: ' + result.reason;
          // A tile fetch failing AFTER the map is already showing (flaky connection — tiles are never cached by
          // the PWA service worker) used to leave a silent blank canvas with no clue it was a network hiccup, not
          // the server (Owner report, 13 Okt 2026).
          controller?.onTileError((message) => { mapNote.hidden = !message; mapNote.textContent = message ?? ''; });
          paint(live);
          const timer = window.setInterval(() => {
            if (!canvas.isConnected) { window.clearInterval(timer); controller?.destroy(); controller = null; return; }
            void get<Live>('admin/operations/live').then((result) => { if (canvas.isConnected) paint(result.data); }, () => undefined);
          }, Math.max(15, live.refresh_seconds) * 1000);
        })();
      }

      // ---- Section: Order terbaru + Antrean STAY ---------------------------------------------------------
      function renderOrdersSection(container: HTMLElement): void {
        const parts: HTMLElement[] = [];
        if (orders) {
          let tab = TABS[0]!.key;
          const tabs = h('div', { class: 'ce-pills', role: 'group', 'aria-label': 'Saring order' });
          const list = h('div', { class: 'ce-dash-orders' });
          const drawOrders = () => {
            const active = TABS.find((item) => item.key === tab)!;
            mount(tabs, TABS.map((item) => h('button', { type: 'button', class: 'ce-pill', 'aria-pressed': String(item.key === tab), onClick: () => { tab = item.key; drawOrders(); } }, item.label)));
            const rows = orders.filter((row) => active.match(row.status)).slice(0, 6);
            mount(list, rows.length
              ? rows.map((row) => h('button', { type: 'button', class: 'ce-dash-order', onClick: () => navigate('/order') },
                h('span', { class: 'ce-dash-order-main' }, h('strong', null, row.order_code), h('small', null, row.customer_name + ' · ' + (row.destination.region_name ?? row.destination.address))),
                h('span', { class: 'ce-dash-order-service' }, row.service_name),
                badge(STATUS_LABEL[row.status] ?? row.status, statusTone(row.status)),
                h('strong', { class: 'ce-dash-order-total' }, rupiah(row.total_amount))))
              : [emptyState('package', 'Belum ada order', 'Order yang cocok dengan saringan ini akan tampil di sini.')]);
          };
          drawOrders();
          parts.push(card('Order terbaru', h('div', { class: 'ce-stack' }, tabs, list), { action: button('Semua order', { variant: 'ghost', onClick: () => navigate('/order') }) }));
        }
        const queueRows = live ? live.drivers.filter((driver) => driver.operational_state === 'STAY').sort((a, b) => (a.queue_position ?? 999) - (b.queue_position ?? 999)) : [];
        const blocked = live ? live.drivers.filter((driver) => driver.low_balance && driver.bid_status === 'BREAK') : [];
        if (live) {
          const rows = [...queueRows.slice(0, 5).map((driver) => h('li', { class: driver.queue_position === 1 ? 'is-first' : '' },
            h('span', { class: 'ce-queue-no' }, String(driver.queue_position ?? '-')), h('span', { class: 'ce-queue-who' }, h('strong', null, driver.full_name), h('span', null, driver.driver_code + ' · STAY ' + (driver.stay_minutes === null ? '-' : minutesText(driver.stay_minutes)))))),
          ...blocked.slice(0, 3).map((driver) => h('li', { class: 'is-blocked' }, h('span', { class: 'ce-queue-no' }, icon('x', { size: 14 })), h('span', { class: 'ce-queue-who' }, h('strong', null, driver.full_name + ' ✕'), h('span', null, driver.driver_code + ' · saldo minim, top-up dulu'))))];
          parts.push(card('Antrean STAY', rows.length ? h('ol', { class: 'ce-queue-list' }, rows) : emptyState('stay', 'Tidak ada driver STAY', 'Driver yang ON BID dan menunggu order muncul di sini.'), { action: button('Detail', { variant: 'ghost', onClick: () => navigate('/live') }) }));
        }
        mount(container, parts.length ? h('div', { class: 'ce-dash-two' }, parts) : emptyState('package', 'Belum ada data', 'Order dan antrean driver akan tampil di sini.'));
      }

      // ---- Section: Grafik & analitik --------------------------------------------------------------------
      function renderChartsSection(container: HTMLElement): void {
        const charts: HTMLElement[] = [];
        if (data.trend) charts.push(card('Order selesai ' + data.days + ' hari terakhir', trendChart(data.trend)));
        if (data.hourly?.some((row) => row.total > 0)) charts.push(card('Jam sibuk hari ini', hourlyChart(data.hourly)));
        if (data.services?.length) {
          const { chart, legend } = donut(data.services);
          charts.push(card('Order per layanan (hari ini)', h('div', { class: 'ce-donut-wrap' }, chart, legend)));
        }
        if (data.drivers) {
          const d = data.drivers;
          const share = d.total ? Math.round((d.on_bid / d.total) * 100) : 0;
          const bar = h('span', { class: 'ce-progress-bar' }, h('span', { class: 'ce-progress-fill' }));
          (bar.firstElementChild as HTMLElement).style.width = share + '%';
          charts.push(card('Kapasitas driver', h('div', { class: 'ce-stack' },
            h('div', { class: 'ce-capacity' }, h('strong', null, String(d.on_bid)), h('span', null, 'dari ' + d.total + ' driver aktif sedang ON BID')), bar,
            h('div', { class: 'ce-state-grid' },
              h('div', { class: 'ce-state ce-state-mint' }, h('small', null, 'STAY'), h('strong', null, String(d.stay))),
              h('div', { class: 'ce-state ce-state-purple' }, h('small', null, 'ON PROGRESS'), h('strong', null, String(d.on_progress))),
              h('div', { class: 'ce-state ce-state-orange' }, h('small', null, 'BREAK'), h('strong', null, String(d.on_break)))),
            h('small', { class: 'ce-muted' }, d.off_bid + ' driver OFF BID'))));
        }
        mount(container, charts.length ? h('div', { class: 'ce-dash-three' }, charts) : emptyState('chart', 'Belum ada data', 'Grafik muncul begitu ada aktivitas hari ini.'));
      }

      // ---- Section: Keuangan, driver teratas, dokumen, penutupan harian ----------------------------------
      function renderFinanceSection(container: HTMLElement): void {
        const extra: HTMLElement[] = [];
        if (data.today && data.today.commission !== undefined) extra.push(card('Keuangan hari ini', h('dl', { class: 'ce-kv' },
          h('div', null, h('dt', null, 'Omset (ongkir + charge)'), h('dd', null, rupiah(data.today.omset))), h('div', null, h('dt', null, 'Komisi'), h('dd', null, rupiah(data.today.commission))))));
        else if (data.today) extra.push(card('Omset hari ini', h('strong', { class: 'ce-money' }, rupiah(data.today.omset))));
        if (data.top_drivers?.length) extra.push(card('Driver teratas', h('div', { class: 'ce-list' }, data.top_drivers.map((row, index) =>
          h('article', { class: 'ce-list-item' }, h('div', null, h('strong', null, (index + 1) + '. ' + row.full_name), h('small', null, row.driver_code)), h('div', { class: 'ce-ledger-amount' }, h('strong', null, row.completed + ' order'), h('small', null, rupiah(row.omset))))))));
        if (data.documents_expiring?.length) {
          const docRows: HTMLElement[] = data.documents_expiring.slice(0, 8).map((row) =>
            h('button', { type: 'button', class: 'ce-list-item', onClick: () => navigate('/driver?q=' + encodeURIComponent(row.driver_code)) },
              h('div', null, h('strong', null, row.full_name), h('small', null, row.driver_code)),
              h('div', { class: 'ce-ledger-amount' }, badge(row.document, row.expired ? 'danger' : 'warning'), h('small', null, (row.expired ? 'Expired ' : 'Sampai ') + dateOnly(row.expires_on)))));
          if (data.documents_expiring.length > 8) docRows.push(h('small', { class: 'ce-muted' }, '+' + (data.documents_expiring.length - 8) + ' lagi — buka Data Driver untuk daftar lengkap.'));
          extra.push(card('Dokumen SIM/STNK perlu diperpanjang', h('div', { class: 'ce-list' }, docRows)));
        }
        if (data.last_close !== undefined) extra.push(card('Penutupan harian 23:59', data.last_close
          ? h('div', { class: 'ce-row-between' }, h('span', { class: 'ce-truncate' }, data.last_close.business_date + ' · ' + (data.last_close.trigger === 'SCHEDULE' ? 'otomatis' : 'manual') + ' · ' + dateTime(data.last_close.finished_at)), data.last_close.status === 'COMPLETED' ? badge('Selesai', 'success') : badge(data.last_close.status, 'danger'))
          : h('p', { class: 'ce-muted' }, 'Belum ada penutupan harian.')));
        mount(container, extra.length ? h('div', { class: 'ce-dash-three' }, extra) : emptyState('wallet', 'Belum ada data', 'Ringkasan keuangan dan dokumen muncul di sini.'));
      }

      // ---- Collapsed-by-default sections (Owner, 12 Okt 2026: Dashboard mobile was one long scroll of up to
      // 13 stacked cards; grouped into the same hub pattern already used for Keuangan/Laporan/Master Data). ----
      const sections: HubSection[] = [
        { id: 'live', label: 'Operasional langsung', group: 'Ringkasan', icon: 'radar', badge: () => alerts.length, render: (panel) => { renderLiveSection(panel); } },
        // Owner, 20 Okt 2026: the former Dashboard Operasional and Live Tracking pages now live in this group.
        ...(can('operations.read') ? [
          { id: 'ops', label: 'Dashboard Operasional', group: 'Ringkasan', icon: 'gauge' as const, render: (panel: HTMLElement) => { renderAdminOperations(panel, app, navigate); } },
          { id: 'tracking', label: 'Live Tracking', group: 'Ringkasan', icon: 'radar' as const, render: (panel: HTMLElement) => { renderAdminLive(panel, app); } },
        ] : []),
        { id: 'orders', label: 'Order & antrean', group: 'Order', icon: 'package', render: (panel) => { renderOrdersSection(panel); } },
        { id: 'charts', label: 'Grafik & analitik', group: 'Analitik', icon: 'chart', render: (panel) => { renderChartsSection(panel); } },
        { id: 'finance', label: 'Keuangan & lainnya', group: 'Lainnya', icon: 'wallet', render: (panel) => { renderFinanceSection(panel); } },
      ];

      renderHub(host, { title: greeting() + ', ' + firstName, subtitle: 'Ringkasan operasional Cak Ed hari ini.', sections, kpis: async () => (kpis.length ? kpiGrid(kpis) : null) });
    } catch (error) { mount(host, errorState(error instanceof Error ? error.message : 'Dashboard tidak dapat dimuat.', () => renderAdminDashboard(host, app, navigate))); }
  })();
}
