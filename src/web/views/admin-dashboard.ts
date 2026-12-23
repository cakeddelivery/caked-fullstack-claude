import type { AppContext } from '../session.js';
import { get } from '../ui/api.js';
import { badge, button, card, emptyState, errorState, skeleton, type Tone } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { dateOnly, dateTime, rupiah } from '../ui/format.js';
import { icon, type IconName } from '../ui/icons.js';
import { liveRefresh } from '../ui/realtime.js';
import { onWaiting } from '../ui/waiting.js';
import { renderHub, type HubSection } from './admin-hub.js';
import { kpiCard, kpiGrid } from './admin-kpi.js';
import { renderAdminLive, type Live } from './admin-live.js';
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
  { key: 'driver_applications', label: 'Pendaftaran Driver Menunggu', icon: 'users', path: '/driver/verifikasi' },
  { key: 'driver_changes', label: 'Perubahan Data Driver Menunggu', icon: 'shield', path: '/driver/perubahan' },
  { key: 'driver_leaves', label: 'Izin Driver Menunggu Verifikasi', icon: 'file', path: '/driver/izin' },
  { key: 'staff_applications', label: 'Pendaftaran Staf Menunggu', icon: 'users', path: '/pendaftaran-staf' },
  { key: 'deposits', label: 'Top-up Saldo Menunggu Verifikasi', icon: 'wallet', path: '/keuangan?tab=deposits' },
  { key: 'claims', label: 'Klaim Transfer Menunggu', icon: 'file', path: '/keuangan?tab=claims' },
  { key: 'refunds', label: 'Resign Driver Menunggu Refund', icon: 'wallet', path: '/keuangan?tab=refunds' },
  { key: 'reward_claims', label: 'Klaim Hadiah Klasemen Menunggu', icon: 'star', path: '/driver/klasemen?tab=klaim' },
  { key: 'voucher_approvals', label: 'Voucher Menunggu Persetujuan Owner', icon: 'tag', path: '/voucher' },
  { key: 'merchant_applications', label: 'Pendaftaran Merchant Menunggu', icon: 'shop', path: '/merchant/pendaftaran' },
  { key: 'banner_submissions', label: 'Pengajuan Banner Merchant Menunggu', icon: 'shop', path: '/master?tab=banner-submissions' },
  { key: 'outlet_submissions', label: 'Outlet Collector Menunggu', icon: 'pin', path: '/driver/collector' },
  { key: 'support_open', label: 'Keluhan Pelanggan Belum Selesai', icon: 'chat', path: '/bantuan' },
  { key: 'messages_failed', label: 'Pesan WhatsApp Gagal Terkirim', icon: 'bell', path: '/pesan' },
];
// Monokrom: satu keluarga ungu dari gelap ke terang, dibedakan lewat legenda bertulisan.
const FINANCE_QUEUES = ['deposits', 'claims', 'refunds', 'driver_leaves', 'reward_claims', 'messages_failed'];
const SERVICE_COLORS = ['#51159b', '#7a4fb5', '#a48bcf', '#cbbde6', '#6b6478'];
const TABS: { key: string; label: string; match: (status: string) => boolean }[] = [
  { key: 'all', label: 'Semua', match: () => true },
  { key: 'waiting', label: 'Menunggu Admin', match: (status) => status === 'WAITING_ADMIN' },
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
  return hour < 11 ? 'Selamat Pagi' : hour < 15 ? 'Selamat Siang' : hour < 18 ? 'Selamat Sore' : 'Selamat Malam';
};
const minutesText = (value: number): string => (value < 1 ? 'Baru Saja' : value < 60 ? value + ' menit' : Math.floor(value / 60) + ' jam ' + (value % 60) + ' menit');

/** Orders per day as an area chart; the last point is highlighted. */
export function trendChart(trend: NonNullable<Overview['trend']>): SVGSVGElement {
  const W = 520; const H = 190; const left = 24; const right = W - 20; const top = 24; const bottom = 156;
  const peak = Math.max(4, ...trend.map((row) => row.completed));
  const step = trend.length > 1 ? (right - left) / (trend.length - 1) : 0;
  const points = trend.map((row, index) => ({ x: left + index * step, y: bottom - (row.completed / peak) * (bottom - top), row }));
  const chart = svg('svg', { viewBox: '0 0 ' + W + ' ' + H, class: 'ce-chart', role: 'img', 'aria-label': 'Order Selesai ' + trend.length + ' Hari Terakhir, Hari Ini ' + (trend[trend.length - 1]?.completed ?? 0) });
  for (const y of [top, (top + bottom) / 2, bottom]) chart.append(svg('line', { x1: left, x2: right, y1: y, y2: y, class: 'ce-chart-grid' }));
  if (points.length) {
    const line = points.map((point, index) => (index ? 'L' : 'M') + point.x.toFixed(1) + ' ' + point.y.toFixed(1)).join(' ');
    chart.append(svg('path', { d: line + ' L' + points[points.length - 1]!.x.toFixed(1) + ' ' + bottom + ' L' + points[0]!.x.toFixed(1) + ' ' + bottom + ' Z', class: 'ce-chart-area' }), svg('path', { d: line, class: 'ce-chart-line' }));
    // Long periods (30 or 90 days) would crowd the axis, so only every few days get a label and a dot.
    const step = Math.max(1, Math.ceil(points.length / 8));
    points.forEach((point, index) => {
      const last = index === points.length - 1;
      const marked = last || index % step === 0;
      if (points.length <= 14 || marked) chart.append(svg('circle', { cx: point.x, cy: point.y, r: last ? 6 : 4.5, class: last ? 'ce-chart-dot is-last' : 'ce-chart-dot' }, svg('title', {}, shortDay(point.row.date) + ': ' + point.row.completed + ' Selesai · ' + rupiah(point.row.omset))));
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
  const chart = svg('svg', { viewBox: '0 0 ' + W + ' ' + H, class: 'ce-chart', role: 'img', 'aria-label': 'Order Masuk Per Jam Hari Ini, Puncak Jam ' + String(peakHour.hour).padStart(2, '0') + ' dengan ' + peakHour.total + ' order' });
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

/** The name to greet: the first word, or the first two when it opens with a form of address ("Cak Ed", "Mbak Sari"). */
export function greetingName(name: string): string {
  const [first, second] = name.trim().split(/\s+/);
  if (!first) return 'Admin';
  return second && /^(cak|ning|mas|mbak|pak|bu|bapak|ibu|abah|gus|haji|hajah)$/i.test(first) ? first + ' ' + second : first;
}

function donut(rows: { name: string; total: number }[]): { chart: SVGSVGElement; legend: HTMLElement } {
  const total = rows.reduce((sum, row) => sum + row.total, 0);
  const R = 46; const C = 2 * Math.PI * R;
  const chart = svg('svg', { viewBox: '0 0 132 132', class: 'ce-donut', role: 'img', 'aria-label': 'Komposisi ' + total + ' Order Hari Ini Per Layanan' });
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
  const firstName = greetingName(app.identity.display_name ?? '');
  const title = h('div', { class: 'ce-dash-head' }, h('div', null, h('h1', { class: 'ce-page-title' }, greeting() + ', ' + firstName), h('p', { class: 'ce-muted ce-desc-hide' }, 'Ringkasan Operasional Cak Ed Hari Ini.')));
  mount(host, h('div', { class: 'ce-stack' }, title, skeleton(5)));

  void (async () => {
    try {
      const wantsLive = can('operations.read');
      // Admin Keuangan: ringkasan berpusat pada antrean verifikasi, omset, dan saldo kas (bukan operasional driver).
      const financeMode = can('settlements.verify') && !wantsLive;
      const [{ data }, live, orders] = await Promise.all([
        get<Overview>('admin/dashboard?days=7'),
        wantsLive ? get<Live>('admin/operations/live').then((result) => result.data, () => null) : Promise.resolve(null),
        can('orders.read.all') ? get<OrderRow[]>('admin/orders?limit=30').then((result) => result.data, () => [] as OrderRow[]) : Promise.resolve(null),
      ]);

      // ---- KPI cards (always visible, above the collapsed sections below) -------------------------------
      let saldoKas: number | null = null;
      if (financeMode) saldoKas = await get<{ type: 'SALDO' | 'PASS_THROUGH'; balance: number }[]>('admin/accounts').then((res) => res.data.find((account) => account.type === 'SALDO')?.balance ?? null).catch(() => null);
      const kpi = (tone: 'purple' | 'orange' | 'mint' | 'skin', iconName: IconName, label: string, value: string, note: string, path?: string) => kpiCard(tone, iconName, label, value, note, path ? () => navigate(path) : undefined);
      const buildKpis = (): HTMLElement[] => {
        const kpis: HTMLElement[] = [];
        if (financeMode) {
          const verify = (data.queues.deposits ?? 0) + (data.queues.claims ?? 0) + (data.queues.refunds ?? 0);
          kpis.push(kpi('orange', 'upload', 'Antrean Verifikasi', String(verify), 'Top-up, Klaim, Refund', '/keuangan'));
          kpis.push(kpi('skin', 'chart', 'Omset Hari Ini', rupiah(data.today?.omset ?? 0), data.today?.commission === undefined ? (data.today?.completed ?? 0) + ' Order Selesai' : 'Komisi ' + rupiah(data.today.commission), '/laporan'));
          kpis.push(kpi('purple', 'wallet', 'Saldo Kas Rekening', saldoKas === null ? '—' : rupiah(saldoKas), 'Realtime Dari Rekening', '/keuangan'));
        } else {
        if (data.today) {
          const t = data.today;
          kpis.push(kpi('purple', 'package', 'Order Hari Ini', String(t.orders_created), t.completed + ' Selesai · ' + t.cancelled + ' dibatalkan', can('orders.read.all') ? '/order' : undefined));
        }
        if (data.drivers) kpis.push(kpi('mint', 'bike', 'Driver ON BID', String(data.drivers.on_bid), data.drivers.stay + ' STAY · ' + data.drivers.on_progress + ' ON PROGRESS', can('operations.read') ? '/live' : undefined));
        if (data.today) {
          const t = data.today;
          kpis.push(kpi('skin', 'check', 'Order Selesai', String(t.completed), (t.orders_created ? Math.round((t.completed / t.orders_created) * 100) : 0) + '% Dari Order Masuk', can('orders.read.all') ? '/order' : undefined));
        }
        // SIM/STNK driver mendekati atau sudah kedaluwarsa (Owner, 11 Okt 2026) — supaya Admin bisa ingatkan driver
        // memperpanjang sebelum dokumennya habis, bukan baru tahu sesudahnya.
        if (data.documents_expiring) {
          const expiredCount = data.queues.documents_expired ?? 0;
          kpis.push(kpi('orange', 'alert', 'Dokumen ≤30 Hari', String(data.queues.documents_expiring ?? 0), expiredCount > 0 ? expiredCount + ' Sudah Kedaluwarsa' : 'SIM/STNK Driver', can('drivers.read.all') ? '/driver' : undefined));
        }
        }
        return kpis;
      };

      // ---- Alerts (shared by the "live" section's body and its hub-row badge count) ---------------------
      const buildAlerts = (): Alert[] => {
        const alerts: Alert[] = [];
        if (!financeMode && data.today && data.today.waiting_admin > 0) alerts.push({ tone: 'warning', icon: 'stay', title: data.today.waiting_admin + ' Order Menunggu Admin', note: data.today.oldest_waiting_minutes !== null ? 'Terlama ' + minutesText(data.today.oldest_waiting_minutes) : 'Segera Tugaskan Driver', path: '/order' });
        const slow = live ? live.drivers.filter((driver) => driver.order && driver.order.minutes_in_status >= SLOW_ORDER_MINUTES) : [];
        if (slow.length) alerts.push({ tone: 'danger', icon: 'alert', title: slow.length + ' Order Tersendat', note: 'Tidak Berubah Lebih Dari ' + SLOW_ORDER_MINUTES + ' Menit. Terlama ' + slow[0]!.order!.order_code + '.', path: '/live' });
        const lowBalance = live ? live.drivers.filter((driver) => driver.low_balance) : [];
        if (lowBalance.length) alerts.push({ tone: 'danger', icon: 'wallet', title: lowBalance.length + ' Driver Saldo Minim', note: 'Otomatis BREAK Dan Di Dasar Antrean Sampai Top-up.', path: '/live' });
        else if ((data.queues.low_balances ?? 0) > 0) alerts.push({ tone: 'danger', icon: 'wallet', title: data.queues.low_balances + ' Driver Saldo Minim', note: 'Tidak Dapat ON BID Sampai Top-up Terverifikasi.', path: '/keuangan' });
        const docsExpired = data.queues.documents_expired ?? 0;
        const docsExpiring = (data.queues.documents_expiring ?? 0) + docsExpired;
        if (!financeMode && docsExpiring > 0) alerts.push({ tone: docsExpired > 0 ? 'danger' : 'warning', icon: 'alert', title: docsExpiring + ' Dokumen SIM/STNK Driver Perlu Diperpanjang', note: docsExpired > 0 ? docsExpired + ' Sudah Kedaluwarsa' : 'Kedaluwarsa Dalam 30 Hari Ke Depan', path: '/driver' });
        for (const queue of QUEUES) {
          if (financeMode && !FINANCE_QUEUES.includes(queue.key)) continue;
          const total = data.queues[queue.key] ?? 0;
          if (total > 0) alerts.push({ tone: 'info', icon: queue.icon, title: total + ' ' + queue.label.toLowerCase(), note: 'Buka Untuk Meninjau.', path: queue.path });
        }
        return alerts;
      };
      let alerts = buildAlerts();
      let drawAlerts: () => void = () => undefined;

      // ---- Ringkasan: Order Terbaru + Perlu Perhatian + Operasional Langsung (tanpa peta; peta ada di tab Peta Live) --
      function alertCardEl(): HTMLElement {
        const list = h('div', { class: 'ce-alert-list' });
        drawAlerts = () => mount(list, alerts.length
          ? alerts.map((item) => h('button', { type: 'button', class: 'ce-alert ce-alert-' + item.tone, onClick: () => navigate(item.path) }, h('span', { class: 'ce-alert-icon' }, icon(item.icon, { size: 20 })), h('span', { class: 'ce-alert-text' }, h('strong', null, item.title), h('small', null, item.note))))
          : [h('div', { class: 'ce-alert ce-alert-success' }, h('span', { class: 'ce-alert-icon' }, icon('check', { size: 20 })), h('span', { class: 'ce-alert-text' }, h('strong', null, 'Semua Aman'), h('small', null, 'Tidak Ada Yang Perlu Ditangani Saat Ini.')))]);
        drawAlerts();
        return card('Perlu Perhatian', list,
        { footer: financeMode ? button('Buka Keuangan', { variant: 'primary', icon: 'wallet', onClick: () => navigate('/keuangan') }) : wantsLive ? button('Buka Live Tracking', { variant: 'primary', icon: 'radar', onClick: () => navigate('/live') }) : null });
      }
      function progressCardEl(): HTMLElement | null {
        if (!data.today || financeMode) return null;
        const t = data.today;
        const pct = t.orders_created ? Math.round((t.completed / t.orders_created) * 100) : 0;
        const progress = h('span', { class: 'ce-progress-bar' }, h('span', { class: 'ce-progress-fill', 'data-pct': String(pct) }));
        (progress.firstElementChild as HTMLElement).style.width = pct + '%';
        return card('Operasional Langsung', h('div', { class: 'ce-stack' },
          h('div', { class: 'ce-progress-head' }, h('div', null, h('small', null, 'Progres Order Hari Ini'), h('strong', { class: 'ce-progress-value' }, pct + '%')), progress),
          h('div', { class: 'ce-mini-grid' },
            h('div', { class: 'ce-mini' }, h('span', { class: 'ce-mini-icon ce-mini-mint' }, icon('check', { size: 18 })), h('span', null, h('small', null, 'Selesai'), h('strong', null, String(t.completed)))),
            h('div', { class: 'ce-mini' }, h('span', { class: 'ce-mini-icon ce-mini-purple' }, icon('route', { size: 18 })), h('span', null, h('small', null, 'Berjalan'), h('strong', null, String(t.active)))),
            h('div', { class: 'ce-mini' }, h('span', { class: 'ce-mini-icon ce-mini-red' }, icon('x', { size: 18 })), h('span', null, h('small', null, 'Dibatalkan'), h('strong', null, String(t.cancelled)))))));
      }
      function ordersCardEl(): HTMLElement | null {
        if (!orders) return null;
        let tab = TABS[0]!.key;
        const tabs = h('div', { class: 'ce-pills', role: 'group', 'aria-label': 'Saring Order' });
        const list = h('div', { class: 'ce-dash-orders' });
        const phone = window.matchMedia('(max-width: 767px)');
        const drawOrders = () => {
          const active = TABS.find((item) => item.key === tab)!;
          mount(tabs, TABS.map((item) => h('button', { type: 'button', class: 'ce-pill', 'aria-pressed': String(item.key === tab), onClick: () => { tab = item.key; drawOrders(); } }, item.label)));
          const rows = orders.filter((row) => active.match(row.status)).slice(0, phone.matches ? 5 : 7);
          mount(list, rows.length
            ? rows.map((row) => h('button', { type: 'button', class: 'ce-dash-order', onClick: () => navigate('/order') },
              h('span', { class: 'ce-dash-order-main' }, h('strong', null, row.order_code), h('small', null, row.customer_name + ' · ' + (row.destination.region_name ?? row.destination.address))),
              h('span', { class: 'ce-dash-order-service' }, row.service_name),
              badge(STATUS_LABEL[row.status] ?? row.status, statusTone(row.status)),
              h('strong', { class: 'ce-dash-order-total' }, rupiah(row.total_amount))))
            : [emptyState('package', 'Belum Ada Order', 'Order Yang Cocok Dengan Saringan Ini Akan Tampil Di Sini.')]);
        };
        drawOrders();
        return card('Order Terbaru', h('div', { class: 'ce-stack' }, tabs, list), { action: button('Semua Order', { variant: 'ghost', onClick: () => navigate('/order') }) });
      }
      function renderSummarySection(container: HTMLElement): void {
        const left = ordersCardEl();
        const side = h('div', { class: 'ce-dash-side' }, alertCardEl(), progressCardEl());
        const charts: HTMLElement[] = [];
        if (data.trend) charts.push(card('Order Selesai ' + data.days + ' Hari Terakhir', trendChart(data.trend)));
        if (data.hourly?.some((row) => row.total > 0)) charts.push(card('Jam Sibuk Hari Ini', hourlyChart(data.hourly)));
        mount(container, h('div', { class: 'ce-stack' },
          h('div', { class: 'ce-dash-main' }, left ?? h('div'), side),
          charts.length ? h('div', { class: 'ce-dash-charts' }, charts) : null));
      }

      // ---- Section: Order terbaru + Antrean STAY ---------------------------------------------------------
      function renderOrdersSection(container: HTMLElement): void {
        const parts: HTMLElement[] = [];
        if (live) {
          // The queue is redrawn from a fresh read whenever the server signals a change (a driver going ON BID, finishing, going BREAK...).
          const queueBody = h('div');
          const drawQueue = (state: Live): void => {
            const queueRows = state.drivers.filter((driver) => driver.operational_state === 'STAY').sort((a, b) => (a.queue_position ?? 999) - (b.queue_position ?? 999));
            const blocked = state.drivers.filter((driver) => driver.low_balance && driver.bid_status === 'BREAK');
            const rows = [...queueRows.slice(0, 5).map((driver) => h('li', { class: driver.queue_position === 1 ? 'is-first' : '' },
              h('span', { class: 'ce-queue-no' }, String(driver.queue_position ?? '-')), h('span', { class: 'ce-queue-who' }, h('strong', null, driver.full_name), h('span', null, driver.driver_code + ' · STAY ' + (driver.stay_minutes === null ? '-' : minutesText(driver.stay_minutes)))))),
            ...blocked.slice(0, 3).map((driver) => h('li', { class: 'is-blocked' }, h('span', { class: 'ce-queue-no' }, icon('x', { size: 14 })), h('span', { class: 'ce-queue-who' }, h('strong', null, driver.full_name + ' ✕'), h('span', null, driver.driver_code + ' · Saldo Minim, Top-up Dulu'))))];
            mount(queueBody, rows.length ? h('ol', { class: 'ce-queue-list' }, rows) : emptyState('stay', 'Tidak Ada Driver STAY', 'Driver Yang ON BID Dan Menunggu Order Muncul Di Sini.'));
          };
          drawQueue(live);
          parts.push(card('Antrean STAY', queueBody, { action: button('Detail', { variant: 'ghost', onClick: () => navigate('/live') }) }));
          liveRefresh(queueBody, ['queue'], async () => { try { drawQueue((await get<Live>('admin/operations/live')).data); } catch { /* keep the last queue on a failed read */ } }, 30_000);
        }
        mount(container, parts.length ? h('div', { class: 'ce-dash-two' }, parts) : emptyState('package', 'Belum Ada Data', 'Order Dan Antrean Driver Akan Tampil Di Sini.'));
      }

      // ---- Section: Grafik & analitik --------------------------------------------------------------------
      function renderChartsSection(container: HTMLElement): void {
        const charts: HTMLElement[] = [];
        if (data.trend) charts.push(card('Order Selesai ' + data.days + ' Hari Terakhir', trendChart(data.trend)));
        if (data.hourly?.some((row) => row.total > 0)) charts.push(card('Jam Sibuk Hari Ini', hourlyChart(data.hourly)));
        if (data.services?.length) {
          const { chart, legend } = donut(data.services);
          charts.push(card('Order Per Layanan (Hari Ini)', h('div', { class: 'ce-donut-wrap' }, chart, legend)));
        }
        if (data.drivers) {
          const d = data.drivers;
          const share = d.total ? Math.round((d.on_bid / d.total) * 100) : 0;
          const bar = h('span', { class: 'ce-progress-bar' }, h('span', { class: 'ce-progress-fill' }));
          (bar.firstElementChild as HTMLElement).style.width = share + '%';
          charts.push(card('Kapasitas Driver', h('div', { class: 'ce-stack' },
            h('div', { class: 'ce-capacity' }, h('strong', null, String(d.on_bid)), h('span', null, 'dari ' + d.total + ' Driver Aktif Sedang ON BID')), bar,
            h('div', { class: 'ce-state-grid' },
              h('div', { class: 'ce-state ce-state-mint' }, h('small', null, 'STAY'), h('strong', null, String(d.stay))),
              h('div', { class: 'ce-state ce-state-purple' }, h('small', null, 'ON PROGRESS'), h('strong', null, String(d.on_progress))),
              h('div', { class: 'ce-state ce-state-orange' }, h('small', null, 'BREAK'), h('strong', null, String(d.on_break)))),
            h('small', { class: 'ce-muted' }, d.off_bid + ' Driver OFF BID'))));
        }
        mount(container, charts.length ? h('div', { class: 'ce-dash-three' }, charts) : emptyState('chart', 'Belum Ada Data', 'Grafik Muncul Begitu Ada Aktivitas Hari Ini.'));
      }

      // ---- Section: Keuangan, driver teratas, dokumen, penutupan harian ----------------------------------
      function renderFinanceSection(container: HTMLElement): void {
        const extra: HTMLElement[] = [];
        if (data.today && data.today.commission !== undefined) extra.push(card('Keuangan Hari Ini', h('dl', { class: 'ce-kv' },
          h('div', null, h('dt', null, 'Omset (Ongkir + Charge)'), h('dd', null, rupiah(data.today.omset))), h('div', null, h('dt', null, 'Komisi'), h('dd', null, rupiah(data.today.commission))))));
        else if (data.today) extra.push(card('Omset Hari Ini', h('strong', { class: 'ce-money' }, rupiah(data.today.omset))));
        if (data.top_drivers?.length) extra.push(card('Driver Teratas', h('div', { class: 'ce-list' }, data.top_drivers.map((row, index) =>
          h('article', { class: 'ce-list-item' }, h('div', null, h('strong', null, (index + 1) + '. ' + row.full_name), h('small', null, row.driver_code)), h('div', { class: 'ce-ledger-amount' }, h('strong', null, row.completed + ' order'), h('small', null, rupiah(row.omset))))))));
        if (data.documents_expiring?.length) {
          const docRows: HTMLElement[] = data.documents_expiring.slice(0, 8).map((row) =>
            h('button', { type: 'button', class: 'ce-list-item', onClick: () => navigate('/driver?q=' + encodeURIComponent(row.driver_code)) },
              h('div', null, h('strong', null, row.full_name), h('small', null, row.driver_code)),
              h('div', { class: 'ce-ledger-amount' }, badge(row.document, row.expired ? 'danger' : 'warning'), h('small', null, (row.expired ? 'Expired ' : 'Sampai ') + dateOnly(row.expires_on)))));
          if (data.documents_expiring.length > 8) docRows.push(h('small', { class: 'ce-muted' }, '+' + (data.documents_expiring.length - 8) + ' Lagi — Buka Data Driver Untuk Daftar Lengkap.'));
          extra.push(card('Dokumen SIM/STNK Perlu Diperpanjang', h('div', { class: 'ce-list' }, docRows)));
        }
        if (data.last_close !== undefined) extra.push(card('Penutupan Harian 23:59', data.last_close
          ? h('div', { class: 'ce-row-between' }, h('span', { class: 'ce-truncate' }, data.last_close.business_date + ' · ' + (data.last_close.trigger === 'SCHEDULE' ? 'otomatis' : 'manual') + ' · ' + dateTime(data.last_close.finished_at)), data.last_close.status === 'COMPLETED' ? badge('Selesai', 'success') : badge(data.last_close.status, 'danger'))
          : h('p', { class: 'ce-muted ce-keep' }, 'Belum Ada Penutupan Harian.')));
        mount(container, extra.length ? h('div', { class: 'ce-dash-three' }, extra) : emptyState('wallet', 'Belum Ada Data', 'Ringkasan Keuangan Dan Dokumen Muncul Di Sini.'));
      }

      // ---- Collapsed-by-default sections (Owner, 12 Okt 2026: Dashboard mobile was one long scroll of up to
      // 13 stacked cards; grouped into the same hub pattern already used for Keuangan/Laporan/Master Data). ----
      const sections: HubSection[] = [
        // Cak Ed, 29 Nov 2026: Operasional Langsung and Dashboard Operasional were nearly the same; one tab "Ringkasan" holds both (old ?tab=ops links still open it).
        { id: 'live', label: 'Ringkasan', heading: greeting() + ', ' + firstName, group: 'Ringkasan', icon: 'radar', aliases: ['ops'], badge: () => alerts.length, render: (panel) => { renderSummarySection(panel); } },
        ...(can('operations.read') ? [
          { id: 'tracking', label: 'Peta Live', heading: 'Live Tracking', group: 'Ringkasan', icon: 'radar' as const, render: (panel: HTMLElement) => { renderAdminLive(panel, app); } },
        ] : []),
        { id: 'orders', label: 'Order & Antrean', group: 'Order', icon: 'package', render: (panel) => {
          renderOrdersSection(panel);
          if (can('operations.read')) { const opsHost = h('div', { class: 'ce-stack' }); panel.append(opsHost); renderAdminOperations(opsHost, app, navigate); }
        } },
        { id: 'charts', label: 'Grafik & Analitik', group: 'Analitik', icon: 'chart', render: (panel) => { renderChartsSection(panel); } },
        { id: 'finance', label: 'Keuangan & Lainnya', group: 'Lainnya', icon: 'wallet', render: (panel) => { renderFinanceSection(panel); } },
      ];

      const hub = renderHub(host, { title: greeting() + ', ' + firstName, titleFollowsSection: true, kpiHiddenOn: ['tracking'], subtitle: 'Ringkasan Operasional Cak Ed Hari Ini.', sections, kpis: async () => { const kpis = buildKpis(); return kpis.length ? kpiGrid(kpis) : null; } });
      // What waits for this account comes from the same counts as the menu, so a decision made anywhere shows here at once.
      onWaiting(host.firstElementChild ?? host, (counts) => {
        if (Object.entries(counts).every(([key, total]) => data.queues[key] === total)) return;
        Object.assign(data.queues, counts);
        alerts = buildAlerts();
        drawAlerts();
        hub.refreshCounts();
      });
    } catch (error) { mount(host, errorState(error instanceof Error ? error.message : 'Dashboard Tidak Dapat Dimuat.', () => renderAdminDashboard(host, app, navigate))); }
  })();
}
