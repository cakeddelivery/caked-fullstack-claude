import type { AppContext } from '../session.js';
import { ApiError, get, post, put } from '../ui/api.js';
import { badge, button, capitalizeWords, card, dataTable, errorState, field, formDialog, openDialog, progressBar, skeleton, toast, withBusy, type Tone } from '../ui/components.js';
import { exportBar } from './report-export.js';
import { journalTab } from './admin-journal.js';
import { renderHub, type HubSection } from './admin-hub.js';
import { kpiCard, kpiGrid } from './admin-kpi.js';
import { cols, compactRows, compactRp, shareRows } from '../ui/layout-rows.js';
import { openOrder, type Row } from './admin-orders.js';
import { STATUS_LABEL, statusTone } from './order-meta.js';
import { columnChart, lineChart, type ChartPoint } from '../ui/report-charts.js';
import { h, mount } from '../ui/dom.js';
import { rangePicker } from '../ui/range-picker.js';
import { scoreText } from '../ui/rating-text.js';
import type { IconName } from '../ui/icons.js';
import { dateOnly, dateTime, rupiah } from '../ui/format.js';

type Omset = {
  days: number; total: { completed: number; omset: number; commission: number; revenue: number };
  by_category: { driver: { completed: number; omset: number }; marketplace: { completed: number; omset: number } };
  by_payment: { method: string; count: number; amount: number }[];
  trend: { date: string; completed: number; omset: number }[];
  hourly?: { hour: number; completed: number; omset: number }[];
};
type SetoranDriver = { driver_id: string; driver_code: string; full_name: string; dues: number; penalty: number; bpjstk: number; reward: number; net: number };
type Setoran = { days: number; drivers: SetoranDriver[]; negative_balance_drivers: { driver_id: string; driver_code: string; full_name: string; balance: number }[] };
type StatusCount = { count: number; amount: number };
type TopupKlaim = { days: number; deposits: Record<string, StatusCount>; claims: Record<string, StatusCount> };
type PerformaDriver = { driver_id: string; driver_code: string; full_name: string; completed: number; omset: number; rating_average: number; rating_count: number };
type Performa = { days: number; drivers: PerformaDriver[] };
type LabaRugiComponent = { key: string; label: string; kind: 'income' | 'expense'; amount: number };
type LabaRugiDetail = { label: string; kind: 'income' | 'expense'; rows: { date: string; reference: string; party: string; description: string; amount: number }[]; total_rows: number; total_amount: number };
type LabaRugi = { days: number; period?: { from: string; to: string }; revenue: number; merchant_revenue: number; reward_expense: number; operating_expense: number; net: number; operating_expense_by_category: { category: string; amount: number }[]; components: LabaRugiComponent[] };
type ArusKas = { days: number; period?: { from: string; to: string }; opening_cash?: number; closing_cash?: number; other_movement?: number; operating: { cash_in: { driver_topup: number; other_income?: number }; cash_out: { operating_expense: number; kasbon?: number }; net: number }; financing?: { capital: number }; reallocation: { reward_to_driver_balance: number; collector_fee_to_driver_balance: number; promo_to_driver_balance: number }; net_cash_flow: number };
type Neraca = {
  as_of: string; assets: { cash: number; pass_through_cash: number; claim_money_pending: number; receivable_from_drivers: number; receivable_from_merchants: number; receivable_from_kasbon: number; total: number };
  liabilities: { payable_to_drivers: number; payable_transfer_claims: number; payable_bpjs_drivers: number; payable_salary: number; payable_tax: number; total: number };
  equity: { paid_in_capital: number; prive: number; retained_earnings: number; unclassified_corrections: number; total: number }; unreconciled_difference: number;
  cash_check: { journal: number; ledger: number; difference: number }; pass_through_accounts: { name: string; balance: number }[]; note: string;
};
type CompanyProfile = { name: string; npwp: string | null };
type TaxStatus = 'TIDAK_BERLAKU' | 'NIHIL' | 'BERJALAN' | 'BELUM_BAYAR' | 'TELAT' | 'LUNAS';
type PajakRekap = {
  year: number; scheme: 'FINAL' | 'UMUM'; final_until_year: number | null; rate: number;
  estimate: { pretax_income: number; turnover: number; effective_rate: number; tax_ytd: number; monthly_average: number; months: number } | null; company: CompanyProfile; unassigned_paid: number; payable_total: number;
  months: { month: string; label: string; turnover: number; breakdown: { driver: number; merchant: number; other: number }; tax_due: number; paid: number; remaining: number; due_date: string; status: TaxStatus }[];
  totals: { turnover: number; tax_due: number; paid: number; remaining: number };
  settlements: { id: string; tax_period: string | null; amount: number; expense_date: string; ntpn: string | null; description: string | null }[];
};
type MonthlyPoint = { year: number; month: number; revenue: number; reward_expense: number; operating_expense: number; net: number };
type YearFigures = { revenue: number; merchant_revenue: number; other_revenue: number; reward_expense: number; operating_expense: number; net: number };
type RingkasanTahunan = { year: number; months: (YearFigures & { year: number; month: number; reached: boolean })[]; total: YearFigures; previous: (YearFigures & { year: number }) | null; delta: number | null; delta_percent: number | null; status: 'LABA' | 'RUGI' | 'IMPAS' };
type RingkasanBulanan = { current: MonthlyPoint; previous: MonthlyPoint | null; delta: number | null; delta_percent: number | null; status: 'LABA' | 'RUGI' | 'IMPAS'; series: MonthlyPoint[] };


/** Konteks aplikasi dan pembuka tab, diisi renderAdminReports, supaya klik grafik bisa membuka rincian order dan berpindah tab. */
let appContext: AppContext | null = null;
let selectTab: ((id: string) => void) | null = null;

type OrderListRow = { id: string; order_code: string; status: string; at: string; driver_name: string | null; driver_code: string | null; region: string; omset: number; total_amount: number; commission_amount: number; payment_method: string };
type OrderList = { basis: 'completed' | 'created'; total_rows: number; total_omset: number; total_commission: number; total_value: number; limit: number; rows: OrderListRow[] };
const DAY_NAMES = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const dayTitle = (date: string): string => DAY_NAMES[new Date(date + 'T12:00:00+07:00').getDay()] + ', ' + dateOnly(date);
const wibToday = (): string => new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);

/** Drawer berisi order di balik satu angka atau titik grafik; `query` memakai filter yang sama dengan angka yang diklik, `about` mengawali baris ringkasannya. */
function openOrderList(title: string, query: string, about = ''): void {
  const body = h('div', { class: 'ce-stack' }, skeleton(3));
  openDialog({ title, variant: 'drawer', guard: false, body });
  void (async () => {
    try {
      const { data } = await get<OrderList>('admin/reports/orders?' + query);
      const created = data.basis === 'created';
      mount(body, h('div', { class: 'ce-stack' },
        h('p', { class: 'ce-muted ce-keep' }, (about ? about + ' · ' : '') + data.total_rows + (created ? ' Order Masuk' : ' Order Selesai') + (created ? '' : ' · Omset ' + rupiah(data.total_omset) + ' · Komisi ' + rupiah(data.total_commission))),
        data.rows.length
          ? h('div', { class: 'ce-list' }, data.rows.map((row) => h('button', { type: 'button', class: 'ce-list-item ce-tappable-row', 'aria-label': 'Buka Order ' + row.order_code, onClick: () => { if (appContext) openOrder({ id: row.id, order_code: row.order_code } as Row, appContext, () => undefined); } },
            h('div', null, h('strong', null, row.order_code), h('small', { class: 'ce-muted' }, dateTime(row.at) + ' · ' + row.region), h('small', null, row.driver_name ? row.driver_name + ' (' + (row.driver_code ?? '-') + ')' : 'Belum Ada Driver')),
            h('div', { class: 'ce-stack-end' }, h('strong', null, rupiah(created ? row.total_amount : row.omset)), badge(STATUS_LABEL[row.status] ?? row.status, statusTone(row.status))))))
          : h('p', { class: 'ce-muted ce-keep' }, 'Tidak Ada Order Pada Filter Ini.'),
        data.total_rows > data.rows.length ? h('p', { class: 'ce-muted ce-keep' }, 'Menampilkan ' + data.rows.length + ' Order Terbaru Dari ' + data.total_rows + '.') : null));
    } catch (error) { mount(body, errorState(error instanceof Error ? error.message : 'Daftar Order Tidak Dapat Dimuat.')); }
  })();
}
const monthRangeOf = (year: number, month: number): { from: string; to: string } => ({ from: year + '-' + String(month).padStart(2, '0') + '-01', to: new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10) });

/** Tempat tombol rentang tanggal di baris periode halaman Laporan; diisi tab yang mendukung rentang bebas dan dikosongkan tab lain. */
let rangeSlot: HTMLElement = h('span', { class: 'ce-range-slot' });
const SHORT_DAY = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];
/** Rincian per hari: satu baris pendek per hari (hari, tanggal, order, omset), bukan kartu tinggi per hari. Hari tanpa order diredupkan. */
function dayRows(trend: readonly { date: string; completed: number; omset: number }[], open: (date: string) => void): HTMLElement {
  const peak = Math.max(1, ...trend.map((row) => row.omset));
  return h('details', { class: 'ce-fold ce-fold-card ce-dayrows', open: true }, h('summary', null, 'Rincian Per Hari'),
    trend.length
      ? h('div', { class: 'ce-dayrows-list' },
        h('div', { class: 'ce-dayrow ce-dayrow-head', 'aria-hidden': 'true' }, h('span', null, 'Tanggal'), h('span', null, 'Order'), h('span', null, 'Omset')),
        [...trend].reverse().map((row) => {
          const date = new Date(row.date + 'T12:00:00+07:00');
          return h('button', { type: 'button', class: 'ce-dayrow' + (row.completed === 0 ? ' is-zero' : ''), 'aria-label': dayTitle(row.date) + ': ' + row.completed + ' order, omset ' + rupiah(row.omset), onClick: () => open(row.date) },
            h('span', { class: 'ce-dayrow-date' }, h('b', null, SHORT_DAY[date.getDay()]), ' ' + Number(row.date.slice(8)) + '/' + Number(row.date.slice(5, 7))),
            h('span', { class: 'ce-dayrow-n' }, String(row.completed)),
            h('strong', { class: 'ce-dayrow-v' }, rupiah(row.omset)),
            progressBar((row.omset / peak) * 100, dayTitle(row.date)));
        }))
      : h('p', { class: 'ce-muted ce-keep' }, 'Belum Ada Data.'));
}

const daysLabel = (days: number): string => (days === 1 ? 'Hari Ini' : days + ' Hari Terakhir');
const hourName = (hour: number): string => String(hour).padStart(2, '0') + '.00';
/** Jam yang digambar untuk satu hari: dari pukul 06.00 (atau order pertama) sampai jam berjalan, atau sampai order terakhir (minimal 21.00) untuk hari yang sudah lewat. */
function shownHours(hourly: NonNullable<Omset['hourly']>, isToday: boolean): NonNullable<Omset['hourly']> {
  const busy = hourly.filter((row) => row.completed > 0).map((row) => row.hour);
  const now = new Date(Date.now() + 7 * 3_600_000).getUTCHours();
  const last = Math.max(isToday ? now : 21, ...busy);
  const first = Math.min(6, last, ...busy);
  return hourly.filter((row) => row.hour >= first && row.hour <= last);
}
/** Rincian per jam untuk satu hari; hanya jam yang ada ordernya. */
function hourRows(hourly: NonNullable<Omset['hourly']>, open: (hour: number) => void): HTMLElement {
  const busy = hourly.filter((row) => row.completed > 0);
  const peak = Math.max(1, ...busy.map((row) => row.omset));
  return h('details', { class: 'ce-fold ce-fold-card ce-dayrows', open: true }, h('summary', null, 'Rincian Per Jam'),
    busy.length
      ? h('div', { class: 'ce-dayrows-list' },
        h('div', { class: 'ce-dayrow ce-dayrow-head', 'aria-hidden': 'true' }, h('span', null, 'Jam'), h('span', null, 'Order'), h('span', null, 'Omset')),
        [...busy].reverse().map((row) => h('button', { type: 'button', class: 'ce-dayrow', 'aria-label': 'Jam ' + hourName(row.hour) + ': ' + row.completed + ' order, omset ' + rupiah(row.omset), onClick: () => open(row.hour) },
          h('span', { class: 'ce-dayrow-date' }, h('b', null, hourName(row.hour))),
          h('span', { class: 'ce-dayrow-n' }, String(row.completed)),
          h('strong', { class: 'ce-dayrow-v' }, rupiah(row.omset)),
          progressBar((row.omset / peak) * 100, 'Jam ' + hourName(row.hour)))))
      : h('p', { class: 'ce-muted ce-keep' }, 'Belum Ada Order Selesai.'));
}

const PAYMENT_LABEL: Record<string, string> = { CASH_COD: 'Tunai (COD)', BANK_TRANSFER: 'Transfer', QRIS: 'QRIS' };
const DEPOSIT_LABEL: Record<string, { label: string; tone: Tone }> = { PENDING_REVIEW: { label: 'Menunggu Verifikasi', tone: 'warning' }, APPROVED: { label: 'Terverifikasi', tone: 'success' }, REJECTED: { label: 'Ditolak', tone: 'danger' } };
const CLAIM_LABEL: Record<string, { label: string; tone: Tone }> = { SUBMITTED: { label: 'Diajukan', tone: 'warning' }, PAID_OUT: { label: 'Dibayar', tone: 'success' }, REJECTED: { label: 'Ditolak', tone: 'danger' } };


/** Owner, 11 Okt 2026: omset per hari persis (bukan cuma dibaca dari grafik), dan rentang tanggal bebas — bukan
 * cuma pilihan 7/30/90 hari yang selalu berakhir hari ini. Rentang kustom di sini menggantikan pilihan hari
 * global hanya untuk tab ini; mengganti pilihan 7/30/90 hari di luar tab ini mengembalikannya ke situ. */
async function omsetTab(host: HTMLElement, days: number): Promise<void> {
  let custom: { from: string; to: string } | null = null;
  let metric: 'order' | 'omset' = 'order';
  const rangeQuery = (): string => (custom ? 'date_from=' + custom.from + '&date_to=' + custom.to : 'days=' + days);

  async function run(): Promise<void> {
    mount(host, skeleton(3));
    try {
      const { data } = await get<Omset>('admin/reports?type=omset&' + rangeQuery());
      const periodLabel = custom ? (custom.from === custom.to ? dateOnly(custom.from) : dateOnly(custom.from) + ' – ' + dateOnly(custom.to)) : daysLabel(data.days);
      const openPeriod = (title: string, extra = ''): void => openOrderList(title + ' · ' + periodLabel, 'basis=completed&' + rangeQuery() + extra);
      const today = wibToday();
      const categoryTotal = Math.max(1, data.by_category.driver.omset + data.by_category.marketplace.omset);
      const body = h('div', { class: 'ce-stack' });
      const day = data.trend[0]?.date ?? today;
      const openHour = (hour: number): void => openOrderList('Jam ' + hourName(hour), 'basis=completed&date_from=' + day + '&date_to=' + day + '&hour_from=' + hour + '&hour_to=' + hour, dayTitle(day));
      const draw = (): void => {
        const measure = h('div', { class: 'ce-tabs ce-seg', role: 'group', 'aria-label': 'Ukuran' },
          ...([['order', 'Order'], ['omset', 'Omset']] as const).map(([value, label]) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(metric === value), onClick: () => { metric = value; draw(); } }, label)));
        const axisLabel = (value: number): string => (metric === 'omset' ? compactRp(value) : String(Math.round(value)));
        if (data.hourly) {
          const nowHour = new Date(Date.now() + 7 * 3_600_000).getUTCHours();
          const hourPoints: ChartPoint[] = shownHours(data.hourly, day === today).map((row) => ({ key: String(row.hour), label: String(row.hour).padStart(2, '0'),
            value: metric === 'order' ? row.completed : row.omset, valueLabel: metric === 'order' ? String(row.completed) : compactRp(row.omset), partial: day === today && row.hour === nowHour,
            tip: 'Jam ' + hourName(row.hour) + ': ' + row.completed + ' order, omset ' + rupiah(row.omset) + '. Ketuk untuk melihat order.' }));
          mount(body, h('div', { class: 'ce-stack' },
            h('div', { class: 'ce-row-between' }, h('strong', null, 'Tren Per Jam'), measure),
            lineChart(hourPoints, { ariaLabel: 'Tren Order Selesai Per Jam', axisLabel, onSelect: (point) => openHour(Number(point.key)) })));
          return;
        }
        const points: ChartPoint[] = data.trend.map((row) => ({ key: row.date, label: data.trend.length <= 10 ? DAY_NAMES[new Date(row.date + 'T12:00:00+07:00').getDay()]!.slice(0, 3) : Number(row.date.slice(8)) + '/' + Number(row.date.slice(5, 7)),
          value: metric === 'order' ? row.completed : row.omset, valueLabel: metric === 'order' ? String(row.completed) : compactRp(row.omset), partial: row.date === today,
          tip: dayTitle(row.date) + ': ' + row.completed + ' order, omset ' + rupiah(row.omset) + (row.date === today ? ' (hari berjalan)' : '') + '. Ketuk untuk melihat order.' }));
        mount(body, data.trend.length ? h('div', { class: 'ce-stack' },
          h('div', { class: 'ce-row-between' }, h('strong', null, 'Tren ' + data.trend.length + ' Hari'), measure),
          lineChart(points, { ariaLabel: 'Tren Order Selesai ' + data.trend.length + ' Hari', axisLabel, onSelect: (point) => openPeriodDay(point.key) }),
          h('p', { class: 'ce-muted ce-desc-hide' }, 'Ketuk Titik Atau Hari Untuk Melihat Order Hari Itu. Titik Putus-Putus Adalah Hari Berjalan.'))
          : h('p', { class: 'ce-muted ce-keep' }, 'Belum Ada Data.'));
      };
      const openPeriodDay = (date: string): void => openOrderList('Omset Harian', 'basis=completed&date_from=' + date + '&date_to=' + date, dayTitle(date));
      draw();
      // Satu tombol rentang di baris periode (di samping pilihan 7/30/90 hari), bukan lipatan filter di bawah halaman (Cak Ed, 21 Des 2026).
      const picker = rangePicker({ label: 'Rentang Tanggal Omset', value: custom ? { ...custom } : null, placeholder: 'Rentang Tanggal', clearable: true, onChange: (range) => { custom = range; void run(); } });
      rangeSlot.replaceChildren(picker.root);
      mount(host, h('div', { class: 'ce-stack' },
        kpiGrid([
          kpiCard('purple', 'check', 'Order Selesai', String(data.total.completed), periodLabel, () => openPeriod('Order Selesai')),
          kpiCard('mint', 'chart', 'Omset (Ongkir + Charge)', rupiah(data.total.omset), undefined, () => openPeriod('Omset')),
          kpiCard('orange', 'wallet', 'Komisi', rupiah(data.total.commission), 'Dari Ongkos Kirim', () => openPeriod('Komisi')),
          kpiCard('skin', 'package', 'Total Nilai Order', rupiah(data.total.revenue), undefined, () => openPeriod('Nilai Order'))]),
        card('Omset ' + periodLabel, body),
        cols([
          card('Per Kategori', shareRows(([['driver', 'Driver (Ed Bike/Send/Car)'], ['marketplace', 'Marketplace (Merchant)']] as const).map(([key, label]) => ({ label, value: data.by_category[key].completed + ' Order · ' + rupiah(data.by_category[key].omset), percent: (data.by_category[key].omset / categoryTotal) * 100, onClick: () => openPeriod(label, '&category=' + key) })))),
          card('Cara Bayar', data.by_payment.length
            ? shareRows(data.by_payment.map((row) => ({ label: PAYMENT_LABEL[row.method] ?? row.method, value: row.count + ' Order · ' + rupiah(row.amount), percent: (row.amount / Math.max(1, ...data.by_payment.map((item) => item.amount))) * 100, onClick: () => openPeriod(PAYMENT_LABEL[row.method] ?? row.method, '&payment_method=' + encodeURIComponent(row.method)) })))
            : h('p', { class: 'ce-muted ce-keep' }, 'Belum Ada Order Selesai Pada Periode Ini.'))]),
        data.hourly ? hourRows(data.hourly, openHour) : dayRows(data.trend, openPeriodDay)));
    } catch (error) { mount(host, errorState(error instanceof Error ? error.message : 'Laporan Omset Tidak Dapat Dimuat.', () => { void run(); })); }
  }
  await run();
}

async function setoranTab(host: HTMLElement, days: number): Promise<void> {
  mount(host, skeleton(3));
  try {
    const { data } = await get<Setoran>('admin/reports?type=setoran&days=' + days);
    mount(host, h('div', { class: 'ce-stack' }, cols([
      card('Setoran Per Driver · ' + data.days + ' Hari Terakhir', data.drivers.length
        ? dataTable([{ label: 'Driver', title: true }, { label: 'Kode' }, { label: 'Iuran', num: true }, { label: 'Denda', num: true }, { label: 'BPJSTK', num: true }, { label: 'Reward', num: true }, { label: 'Net', num: true }],
          data.drivers.map((row) => [h('strong', null, row.full_name), row.driver_code, rupiah(row.dues), rupiah(row.penalty), rupiah(row.bpjstk), rupiah(row.reward), rupiah(row.net)]))
        : h('p', { class: 'ce-muted ce-keep' }, 'Belum Ada Setoran Tercatat Pada Periode Ini.')),
      card('Driver Bersaldo Minus (Risiko)', data.negative_balance_drivers.length
        ? dataTable([{ label: 'Driver', title: true }, { label: 'Kode' }, { label: 'Saldo', num: true }],
          data.negative_balance_drivers.map((row) => [h('strong', null, row.full_name), row.driver_code, h('strong', { class: 'ce-money-out' }, rupiah(row.balance))]))
        : h('p', { class: 'ce-muted ce-keep' }, 'Tidak Ada Driver Bersaldo Minus.'))], true)));
  } catch (error) { mount(host, errorState(error instanceof Error ? error.message : 'Laporan Setoran Tidak Dapat Dimuat.', () => { void setoranTab(host, days); })); }
}

async function topupKlaimTab(host: HTMLElement, days: number): Promise<void> {
  mount(host, skeleton(3));
  try {
    const { data } = await get<TopupKlaim>('admin/reports?type=topup-klaim&days=' + days);
    const table = (labels: Record<string, { label: string; tone: Tone }>, entries: Record<string, StatusCount>) => dataTable(
      [{ label: 'Status', title: true }, { label: 'Jumlah', num: true }, { label: 'Nominal', num: true }],
      Object.entries(entries).map(([status, value]) => [badge(labels[status]?.label ?? status, labels[status]?.tone ?? 'neutral'), String(value.count), rupiah(value.amount)]),
    );
    mount(host, h('div', { class: 'ce-stack' }, exportBar('topup-klaim', days), cols([card('Top-up Saldo · ' + daysLabel(data.days), table(DEPOSIT_LABEL, data.deposits)), card('Klaim Transfer · ' + daysLabel(data.days), table(CLAIM_LABEL, data.claims))])));
  } catch (error) { mount(host, errorState(error instanceof Error ? error.message : 'Laporan Top-up/Klaim Tidak Dapat Dimuat.', () => { void topupKlaimTab(host, days); })); }
}

async function performaTab(host: HTMLElement, days: number): Promise<void> {
  mount(host, skeleton(3));
  try {
    const { data } = await get<Performa>('admin/reports?type=performa&days=' + days);
    const peak = Math.max(1, ...data.drivers.map((row) => row.completed));
    mount(host, card('Performa Driver · ' + data.days + ' Hari Terakhir', data.drivers.length
      ? dataTable([{ label: 'Peringkat', title: true }, { label: 'Kode' }, { label: 'Rating' }, { label: 'Order', num: true }, { label: 'Omset', num: true }, { label: 'Dibandingkan Driver Teratas' }],
        data.drivers.map((row, index) => [
          h('strong', null, (index + 1) + '. ' + row.full_name),
          row.driver_code,
          row.rating_count ? '★ ' + scoreText(row.rating_average) + ' (' + row.rating_count + ')' : 'Belum Ada Rating',
          String(row.completed),
          rupiah(row.omset),
          progressBar((row.completed / peak) * 100, row.full_name + ' ' + row.completed + ' order'),
        ]))
      : h('p', { class: 'ce-muted ce-keep' }, 'Belum Ada Driver Dengan Order Selesai Pada Periode Ini.')));
  } catch (error) { mount(host, errorState(error instanceof Error ? error.message : 'Laporan Performa Tidak Dapat Dimuat.', () => { void performaTab(host, days); })); }
}


/** Periode Laba Rugi dan Arus Kas (Owner, 11 Nov 2026): bulan kalender atau rentang bebas; kosong = pilihan hari terakhir global. */
let financePeriod: { from: string; to: string } | null = null;
const MONTH_NAMES = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

/** Owner, 12 Nov 2026: laporan tahunan — laba bersih tiap bulan dalam satu tahun, total tahun itu, dan bandingannya dengan tahun sebelumnya. */
async function tahunanTab(host: HTMLElement, year = new Date(Date.now() + 7 * 3_600_000).getUTCFullYear()): Promise<void> {
  mount(host, skeleton(3));
  try {
    const { data } = await get<RingkasanTahunan>('admin/reports/tahunan?year=' + year);
    const reached = data.months.filter((point) => point.reached);
    const openMonth = (month: number): void => { financePeriod = monthRangeOf(year, month); selectTab?.('laba-rugi'); };
    const yearBar = h('div', { class: 'ce-row-between' },
      button('‹ ' + (year - 1), { variant: 'ghost', onClick: () => { void tahunanTab(host, year - 1); } }),
      h('strong', null, 'Tahun ' + year),
      button(String(year + 1) + ' ›', { variant: 'ghost', onClick: () => { void tahunanTab(host, year + 1); } }));
    mount(host, h('div', { class: 'ce-stack' },
      card('Periode', yearBar),
      card('Laba Rugi Tahun ' + year, h('div', { class: 'ce-stack' },
        kpiGrid([
          kpiCard('purple', 'gauge', 'Laba Bersih ' + year, rupiah(data.total.net), data.status === 'LABA' ? 'Laba' : data.status === 'RUGI' ? 'Rugi' : 'Impas'),
          kpiCard('mint', 'chart', 'Pendapatan ' + year, rupiah(data.total.revenue + data.total.merchant_revenue + data.total.other_revenue)),
          kpiCard('orange', 'wallet', 'Biaya Operasional', rupiah(data.total.operating_expense)),
          kpiCard('skin', 'star', 'Reward Dan Promo', rupiah(data.total.reward_expense))]),
        data.previous && data.delta !== null
          ? h('p', { class: 'ce-muted ce-keep' }, (data.delta >= 0 ? 'Naik ' : 'Turun ') + rupiah(Math.abs(data.delta)) + (data.delta_percent !== null ? ' (' + Math.abs(data.delta_percent) + '%)' : '') + ' Dari Tahun ' + data.previous.year + ' (' + rupiah(data.previous.net) + ').')
          : h('p', { class: 'ce-muted ce-keep' }, 'Belum Ada Data Tahun ' + (year - 1) + ' Untuk Dibandingkan.'))),
      cols([reached.length
        ? card('Laba Bersih Per Bulan', h('div', { class: 'ce-stack' }, columnChart(reached.map((point) => ({ key: String(point.month), label: MONTH_NAMES[point.month - 1]!.slice(0, 3), value: point.net, valueLabel: (point.net < 0 ? '−' : '') + compactRp(Math.abs(point.net)), tip: MONTH_NAMES[point.month - 1] + ' ' + year + ': ' + rupiah(point.net) + '. Ketuk untuk melihat Laba Rugi bulan ini.' })), { signed: true, ariaLabel: 'Laba Bersih Per Bulan ' + year, onSelect: (point) => openMonth(Number(point.key)) }),
          h('p', { class: 'ce-muted ce-desc-hide' }, 'Ketuk Satu Bulan Untuk Membuka Laba Rugi Bulan Itu. Bulan Tanpa Data Tidak Digambar.')))
        : card('Laba Bersih Per Bulan', h('p', { class: 'ce-muted ce-keep' }, 'Belum Ada Data Di Tahun Ini.')),
      card('Pendapatan Vs Biaya', shareRows((() => {
        const income = data.total.revenue + data.total.merchant_revenue + data.total.other_revenue;
        const cost = data.total.reward_expense + data.total.operating_expense;
        const top = Math.max(1, income, cost);
        return [{ label: 'Pendapatan', value: rupiah(income), percent: (income / top) * 100 }, { label: 'Reward Dan Promo', value: rupiah(data.total.reward_expense), percent: (data.total.reward_expense / top) * 100 }, { label: 'Biaya Operasional', value: rupiah(data.total.operating_expense), percent: (data.total.operating_expense / top) * 100 }];
      })()))], true),
      card('Rincian Per Bulan', h('div', { class: 'ce-list' }, reached.map((point) => h('button', { type: 'button', class: 'ce-row-between ce-link-row', onClick: () => openMonth(point.month) },
        h('span', null, MONTH_NAMES[point.month - 1]),
        h('strong', { class: point.net < 0 ? 'ce-money-out' : undefined }, rupiah(point.net)))))),
      h('p', { class: 'ce-muted ce-desc-hide' }, 'Untuk Rincian Per Komponen Satu Tahun Penuh, Buka Laba Rugi Atau Arus Kas Lalu Pilih Tahun Ini Atau Tahun Lalu.')));
  } catch (error) { mount(host, errorState(error instanceof Error ? error.message : 'Ringkasan Tahunan Tidak Dapat Dimuat.', () => { void tahunanTab(host, year); })); }
}

type Kepadatan = { generated_at: string; days: number; total: number; peak_hour: number | null; peak_weekday: number | null; peak_cell: number; by_hour: number[]; by_weekday: number[]; regions: { region: string; total: number; cancelled: number; hours: number[] }[] };
const HOUR_BANDS: { label: string; from: number; to: number }[] = [
  { label: '00-02', from: 0, to: 2 }, { label: '03-05', from: 3, to: 5 }, { label: '06-08', from: 6, to: 8 }, { label: '09-11', from: 9, to: 11 },
  { label: '12-14', from: 12, to: 14 }, { label: '15-17', from: 15, to: 17 }, { label: '18-20', from: 18, to: 20 }, { label: '21-23', from: 21, to: 23 },
];
const WEEKDAYS = ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Minggu'];

/** Kepadatan order (Cak Ed, 12 Nov 2026): wilayah tujuan × jam (WIB). Koordinat order tidak disimpan, jadi berupa kisi berwarna, bukan titik di peta. */
async function kepadatanTab(host: HTMLElement, days: number): Promise<void> {
  mount(host, skeleton(3));
  try {
    const { data } = await get<Kepadatan>('admin/reports/kepadatan?days=' + days);
    if (!data.total) { mount(host, card('Kepadatan Order', h('p', { class: 'ce-muted ce-keep' }, 'Belum Ada Order Pada ' + days + ' Hari Terakhir.'))); return; }
    const band = (hours: number[], range: { from: number; to: number }) => hours.slice(range.from, range.to + 1).reduce((sum, value) => sum + value, 0);
    const bandMax = Math.max(1, ...data.regions.flatMap((row) => HOUR_BANDS.map((range) => band(row.hours, range))));
    const busiestRegion = data.regions[0]!;
    const openCreated = (title: string, extra: string): void => openOrderList(title + ' · ' + days + ' Hari Terakhir', 'basis=created&days=' + days + extra);
    const openHour = (hour: number): void => openCreated('Jam ' + String(hour).padStart(2, '0') + '.00', '&hour_from=' + hour + '&hour_to=' + hour);
    const openWeekday = (weekday: number): void => openCreated('Hari ' + WEEKDAYS[weekday - 1], '&weekday=' + weekday);
    const peakBand = HOUR_BANDS.reduce((best, range) => (band(data.by_hour, range) > band(data.by_hour, best) ? range : best), HOUR_BANDS[0]!);
    mount(host, h('div', { class: 'ce-stack' },
      kpiGrid([
        kpiCard('purple', 'package', 'Total Order Masuk', String(data.total), days + ' Hari Terakhir', () => openCreated('Semua Order Masuk', '')),
        kpiCard('mint', 'history', 'Jam Tersibuk', String(data.peak_hour).padStart(2, '0') + ':00', 'Jam ' + peakBand.label + ' Paling Padat', () => openHour(data.peak_hour ?? 0)),
        kpiCard('orange', 'chart', 'Hari Tersibuk', WEEKDAYS[(data.peak_weekday ?? 1) - 1]!, String(data.by_weekday[(data.peak_weekday ?? 1) - 1]) + ' Order', () => openWeekday(data.peak_weekday ?? 1)),
        kpiCard('skin', 'pin', 'Wilayah Tersibuk', busiestRegion.region, busiestRegion.total + ' Order', () => openCreated('Wilayah ' + busiestRegion.region, '&region=' + encodeURIComponent(busiestRegion.region)))]),
      card('Order Per Jam (WIB)', h('div', { class: 'ce-stack' }, columnChart(data.by_hour.map((value, hour) => ({ key: String(hour), label: String(hour).padStart(2, '0'), value, valueLabel: String(value), tip: 'Jam ' + String(hour).padStart(2, '0') + '.00: ' + value + ' order. Ketuk untuk melihat order.' })), { ariaLabel: 'Order Per Jam WIB', highlightTop: 3, minHeight: 210, onSelect: (point) => openHour(Number(point.key)) }), h('p', { class: 'ce-muted ce-desc-hide' }, 'Batang Ungu Tua Adalah 3 Jam Teratas. Ketuk Batang Untuk Melihat Order Jam Itu.'))),
      cols([
      card('Kepadatan Per Wilayah Dan Jam', h('div', { class: 'ce-stack' },
        h('div', { class: 'ce-heat', role: 'table', 'aria-label': 'Kepadatan Order Per Wilayah Dan Jam' },
          h('div', { class: 'ce-heat-row ce-heat-head', role: 'row' }, h('span', { role: 'columnheader' }, 'Wilayah'), ...HOUR_BANDS.map((range) => h('span', { role: 'columnheader', 'aria-label': 'Jam ' + range.label, 'data-hour': String(range.from).padStart(2, '0') }, h('b', { 'aria-hidden': 'true' }, range.label)))),
          ...data.regions.map((row) => h('div', { class: 'ce-heat-row', role: 'row' },
            h('span', { class: 'ce-heat-name', role: 'rowheader', title: row.region }, row.region + ' (' + row.total + ')'),
            ...HOUR_BANDS.map((range) => {
              const value = band(row.hours, range);
              return value
                ? h('button', { type: 'button', class: 'ce-heat-cell ce-heat-l' + Math.max(1, Math.ceil((value / bandMax) * 5)), role: 'cell', title: row.region + ' · ' + range.label + ': ' + value + ' order', 'aria-label': row.region + ' jam ' + range.label + ': ' + value + ' order. Ketuk untuk melihat order.', onClick: () => openCreated(row.region + ' · ' + range.label, '&region=' + encodeURIComponent(row.region) + '&hour_from=' + range.from + '&hour_to=' + range.to) }, String(value))
                : h('span', { class: 'ce-heat-cell ce-heat-l0', role: 'cell' }, '');
            })))),
        h('p', { class: 'ce-muted ce-desc-hide' }, 'Jam Dikelompokkan Per 3 Jam (WIB), Dihitung Dari Waktu Order Dibuat. Makin Pekat Warnanya, Makin Banyak Order. Menampilkan ' + data.regions.length + ' Wilayah Teratas.'))),
      card('Order Per Hari', h('div', { class: 'ce-stack' }, columnChart(data.by_weekday.map((value, index) => ({ key: String(index + 1), label: WEEKDAYS[index]!.slice(0, 3), value, valueLabel: String(value), tip: WEEKDAYS[index] + ': ' + value + ' order. Ketuk untuk melihat order.' })), { ariaLabel: 'Order Per Hari Dalam Seminggu', highlightTop: 1, onSelect: (point) => openWeekday(Number(point.key)) }), h('p', { class: 'ce-muted ce-desc-hide' }, 'Ketuk Batang Untuk Melihat Order Hari Itu.')))
])));
  } catch (error) { mount(host, errorState(error instanceof Error ? error.message : 'Kepadatan Order Tidak Dapat Dimuat.', () => { void kepadatanTab(host, days); })); }
}

const periodQuery = (days: number): string => (financePeriod ? 'date_from=' + financePeriod.from + '&date_to=' + financePeriod.to : 'days=' + days);
const monthBounds = (offset: number): { from: string; to: string } => {
  const today = new Date(Date.now() + 7 * 3_600_000); // WIB
  const first = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + offset, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0));
  return { from: first.toISOString().slice(0, 10), to: last.toISOString().slice(0, 10) };
};
const yearBounds = (offset: number): { from: string; to: string } => {
  const year = new Date(Date.now() + 7 * 3_600_000).getUTCFullYear() + offset;
  return { from: year + '-01-01', to: year + '-12-31' };
};
/** Satu kartu ramping: empat pilihan cepat dalam satu baris, lalu satu tombol rentang tanggal (Cak Ed, 21 Des 2026). */
function periodBar(rerun: () => void, days: number): HTMLElement {
  const pick = (range: { from: string; to: string } | null) => { financePeriod = range; rerun(); };
  const same = (range: { from: string; to: string }): boolean => !!financePeriod && financePeriod.from === range.from && financePeriod.to === range.to;
  const chips = ([['Bulan Ini', monthBounds(0)], ['Bulan Lalu', monthBounds(-1)], ['Tahun Ini', yearBounds(0)], ['Tahun Lalu', yearBounds(-1)]] as const)
    .map(([label, range]) => h('button', { type: 'button', class: 'ce-pq', 'aria-pressed': String(same(range)), onClick: () => pick(range) }, label));
  const picker = rangePicker({ label: 'Rentang Tanggal', value: financePeriod ? { ...financePeriod } : null, placeholder: 'Rentang Tanggal ' + days + ' Hari Terakhir', clearable: true, onChange: (range) => pick(range) });
  return h('div', { class: 'ce-periodbar' }, h('div', { class: 'ce-pqs', role: 'group', 'aria-label': 'Periode' }, chips), picker.root);
}
const periodLabel = (data: { days: number; period?: { from: string; to: string } }): string => (financePeriod && data.period ? dateOnly(data.period.from) + ' – ' + dateOnly(data.period.to) : data.days + ' Hari Terakhir');

/** Drawer with the individual transactions behind one Laba Rugi line (Owner, 21 Okt 2026: Laba Rugi bisa diklik per komponen). */
async function openComponentDetail(component: LabaRugiComponent, days: number): Promise<void> {
  const body = h('div', { class: 'ce-stack' }, skeleton(3));
  openDialog({ title: component.label, variant: 'drawer', guard: false, body });
  try {
    const { data } = await get<LabaRugiDetail>('admin/reports/laba-rugi/detail?component=' + component.key + '&' + periodQuery(days));
    mount(body, h('div', { class: 'ce-stack' },
      h('p', { class: 'ce-muted ce-keep' }, data.total_rows + ' Transaksi · Total ' + rupiah(data.total_amount) + ' · ' + (financePeriod ? dateOnly(financePeriod.from) + ' – ' + dateOnly(financePeriod.to) : days + ' Hari Terakhir')),
      data.rows.length
        ? h('div', { class: 'ce-list' }, data.rows.map((row) => h('div', { class: 'ce-list-item' },
          h('div', null, h('strong', null, row.party), h('small', { class: 'ce-muted' }, dateOnly(row.date) + (row.reference && row.reference !== '-' ? ' · ' + row.reference : '')), h('small', null, row.description)),
          h('strong', null, rupiah(row.amount)))))
        : h('p', { class: 'ce-muted ce-keep' }, 'Belum Ada Transaksi Pada Periode Ini.'),
      data.total_rows > data.rows.length ? h('p', { class: 'ce-muted ce-keep' }, 'Menampilkan ' + data.rows.length + ' Transaksi Terbaru Dari ' + data.total_rows + '.') : null));
  } catch (error) { mount(body, errorState(error instanceof Error ? error.message : 'Rincian Tidak Dapat Dimuat.')); }
}

async function labaRugiTab(host: HTMLElement, days: number): Promise<void> {
  mount(host, skeleton(3));
  try {
    const { data } = await get<LabaRugi>('admin/reports?type=laba-rugi&' + periodQuery(days));
    mount(host, h('div', { class: 'ce-stack' },
      periodBar(() => { void labaRugiTab(host, days); }, days),
      exportBar('laba-rugi', days, financePeriod),
      h('p', { class: 'ce-muted ce-desc-hide' }, 'Model Akuntansi Sederhana Dari Data Sistem, Bukan Pembukuan Bersertifikat Akuntan.'),
      card('Laba Rugi · ' + periodLabel(data), kpiGrid([
        kpiCard('purple', 'chart', 'Pendapatan Driver', rupiah(data.revenue), 'Komisi + Iuran + Denda'),
        kpiCard('purple', 'shop', 'Pendapatan Marketplace', rupiah(data.merchant_revenue), 'Biaya Admin Merchant'),
        kpiCard('orange', 'wallet', 'Reward Dan Promo', rupiah(data.reward_expense)),
        kpiCard('orange', 'file', 'Biaya Operasional', rupiah(data.operating_expense)),
        kpiCard('mint', 'gauge', 'Laba Bersih', rupiah(data.net))])),
      cols([
        card('Rincian Per Komponen', h('div', { class: 'ce-stack' },
          h('p', { class: 'ce-muted ce-desc-hide' }, 'Ketuk Nama Komponen Untuk Melihat Transaksi Di Baliknya.'),
          compactRows(data.components.map((row) => ({ name: row.label, sub: row.kind === 'income' ? 'Pendapatan' : 'Biaya', value: rupiah(row.amount), ariaLabel: 'Lihat Transaksi ' + row.label, onClick: () => { void openComponentDetail(row, days); } }))))),
        card('Biaya Operasional Per Kategori', data.operating_expense_by_category.length
          ? shareRows(data.operating_expense_by_category.map((row) => ({ label: row.category, value: rupiah(row.amount), percent: (row.amount / Math.max(1, ...data.operating_expense_by_category.map((item) => item.amount))) * 100 })))
          : h('p', { class: 'ce-muted ce-keep' }, 'Belum Ada Biaya Operasional Tercatat Pada Periode Ini.'))], true)));
  } catch (error) { mount(host, errorState(error instanceof Error ? error.message : 'Laporan Laba Rugi Tidak Dapat Dimuat.', () => { void labaRugiTab(host, days); })); }
}

async function arusKasTab(host: HTMLElement, days: number): Promise<void> {
  mount(host, skeleton(3));
  try {
    const { data } = await get<ArusKas>('admin/reports?type=arus-kas&' + periodQuery(days));
    mount(host, h('div', { class: 'ce-stack' },
      periodBar(() => { void arusKasTab(host, days); }, days),
      exportBar('arus-kas', days, financePeriod),
      card('Arus Kas Operasi · ' + periodLabel(data), kpiGrid([
        kpiCard('purple', 'wallet', 'Kas Masuk', rupiah(data.operating.cash_in.driver_topup + (data.operating.cash_in.other_income ?? 0)), (data.operating.cash_in.other_income ?? 0) > 0 ? 'Top-up Driver + Bunga/Pendapatan Lain' : 'Top-up Driver'),
        kpiCard('orange', 'file', 'Kas Keluar', rupiah(data.operating.cash_out.operating_expense), 'Biaya Operasional'),
        ...(data.operating.cash_out.kasbon ? [kpiCard('orange', 'wallet', 'Kasbon (Bersih)', rupiah(data.operating.cash_out.kasbon), 'Dicairkan Dikurangi Pelunasan')] : []),
        ...((data.financing?.capital ?? 0) > 0 ? [kpiCard('skin', 'wallet', 'Modal Masuk', rupiah(data.financing!.capital), 'Pendanaan (Menu Pemasukan)')] : []),
        kpiCard('mint', 'chart', 'Arus Kas Bersih', rupiah(data.net_cash_flow))])),
      cols([data.opening_cash !== undefined && data.closing_cash !== undefined ? card('Kas Awal Dan Kas Akhir Rekening Saldo', [
        kpiGrid([
          kpiCard('purple', 'wallet', 'Kas Awal Periode', rupiah(data.opening_cash)),
          kpiCard('skin', 'wallet', 'Koreksi Manual Dan Lainnya', rupiah(data.other_movement ?? 0), 'Tidak Termasuk Arus Di Atas'),
          kpiCard('mint', 'wallet', 'Kas Akhir Periode', rupiah(data.closing_cash))]),
        h('p', { class: 'ce-muted ce-desc-hide' }, 'Kas Akhir = Kas Awal + Arus Kas Bersih + Koreksi Manual Dan Lainnya. Cocokkan Dengan Mutasi Bank Pada Tanggal Yang Sama.')]) : null,
      card('Pindah Ke Saldo Driver · Uang Tetap Di Rekening', [
        h('p', { class: 'ce-muted ce-desc-hide' }, 'Reward, Biaya Collector, Dan Ganti Potongan Ongkir Menambah Saldo Driver. Uangnya Belum Keluar Dari Rekening, Tetapi Sudah Menjadi Hak Driver Dan Berkurang Dari Uang Bebas Perusahaan. Semuanya Sudah Dihitung Sebagai Pengeluaran Di Laba Rugi.'),
        kpiGrid([
          kpiCard('orange', 'wallet', 'Reward Driver', rupiah(data.reallocation.reward_to_driver_balance), 'Masuk Saldo Driver'),
          kpiCard('skin', 'wallet', 'Biaya Collector', rupiah(data.reallocation.collector_fee_to_driver_balance), 'Masuk Saldo Driver'),
          kpiCard('mint', 'wallet', 'Promosi Ongkir', rupiah(data.reallocation.promo_to_driver_balance), 'Masuk Saldo Driver')])])]),
      h('p', { class: 'ce-muted ce-desc-hide' }, 'Klaim TF Tidak Masuk Di Sini Karena Uangnya Lewat Rekening Klaim TF Terpisah, Bukan Rekening Kas Perusahaan. Tidak Ada Data Aktivitas Investasi Atau Pendanaan Di Sistem Ini.')));
  } catch (error) { mount(host, errorState(error instanceof Error ? error.message : 'Laporan Arus Kas Tidak Dapat Dimuat.', () => { void arusKasTab(host, days); })); }
}

async function neracaTab(host: HTMLElement): Promise<void> {
  mount(host, skeleton(3));
  try {
    const { data } = await get<Neraca>('admin/reports?type=neraca');
    const line = (label: string, amount: number, strong = false) => h('div', { class: 'ce-row-between' }, strong ? h('strong', null, label) : h('span', null, label), strong ? h('strong', null, rupiah(amount)) : h('span', null, rupiah(amount)));
    mount(host, h('div', { class: 'ce-stack' },
      exportBar('neraca', 7),
      h('p', { class: 'ce-muted' }, data.note),
      kpiGrid([
        kpiCard('purple', 'chart', 'Total Aset', rupiah(data.assets.total)),
        kpiCard('orange', 'file', 'Total Kewajiban', rupiah(data.liabilities.total)),
        kpiCard('mint', 'shield', 'Laba Ditahan', rupiah(data.equity.retained_earnings)),
        kpiCard('skin', 'alert', 'Selisih Belum Terekonsiliasi', rupiah(data.unreconciled_difference), data.unreconciled_difference === 0 ? 'Sudah Cocok' : 'Perlu Dicek')]),
      cols([
        card('Aset', h('div', { class: 'ce-list' },
          line('Kas Rekening Saldo', data.assets.cash),
          data.assets.pass_through_cash ? line('Kas Rekening Penampung', data.assets.pass_through_cash) : null,
          data.assets.claim_money_pending ? line('Uang Klaim TF Di Rekening (Belum Dibayar Ke Driver)', data.assets.claim_money_pending) : null,
          line('Piutang Driver (Saldo Minus)', data.assets.receivable_from_drivers),
          data.assets.receivable_from_merchants ? line('Piutang Merchant (Biaya Admin)', data.assets.receivable_from_merchants) : null,
          data.assets.receivable_from_kasbon ? line('Piutang Kasbon (Karyawan Dan Driver)', data.assets.receivable_from_kasbon) : null,
          line('Total Aset', data.assets.total, true))),
        card('Kewajiban', h('div', { class: 'ce-list' },
          line('Utang Saldo Driver', data.liabilities.payable_to_drivers),
          line('Utang Klaim TF', data.liabilities.payable_transfer_claims),
          line('Utang BPJS Driver (Belum Disetor)', data.liabilities.payable_bpjs_drivers),
          line('Utang Gaji', data.liabilities.payable_salary),
          line('Utang Pajak', data.liabilities.payable_tax),
          line('Total Kewajiban', data.liabilities.total, true))),
        card('Ekuitas · Per ' + data.as_of, h('div', { class: 'ce-list' },
          line('Modal Disetor (Termasuk Saldo Awal)', data.equity.paid_in_capital),
          data.equity.prive ? line('Prive (Ambil Pribadi Owner)', data.equity.prive) : null,
          line('Laba Ditahan', data.equity.retained_earnings),
          data.equity.unclassified_corrections ? line('Koreksi Lama Belum Berjenis', data.equity.unclassified_corrections) : null,
          line('Total Ekuitas', data.equity.total, true),
          line('Selisih', data.unreconciled_difference, true),
          data.cash_check.difference ? h('p', { class: 'ce-hint ce-keep' }, 'Kas Di Jurnal ' + rupiah(data.cash_check.journal) + ', Kas Di Mutasi Rekening ' + rupiah(data.cash_check.ledger) + '. Selisih ' + rupiah(data.cash_check.difference) + ' Berasal Dari Transaksi Lama Yang Tidak Tercatat Di Rekening.') : null))]),
      card('Rekening Klaim TF (Pass-through)', data.pass_through_accounts.length
        ? h('div', { class: 'ce-list' }, data.pass_through_accounts.map((row) => h('div', { class: 'ce-row-between' }, h('span', null, row.name), h('strong', null, rupiah(row.balance)))))
        : h('p', { class: 'ce-muted ce-keep' }, 'Belum Ada Rekening Klaim TF.'))));
  } catch (error) { mount(host, errorState(error instanceof Error ? error.message : 'Neraca Tidak Dapat Dimuat.', () => { void neracaTab(host); })); }
}

const taxShortDate = (date: string): string => new Date(date + 'T12:00:00+07:00').toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Jakarta' });
const taxMonthLabel = (month: string): string => new Date(month + '-15T12:00:00+07:00').toLocaleDateString('id-ID', { month: 'long', year: 'numeric', timeZone: 'Asia/Jakarta' });
const TAX_STATUS: Record<TaxStatus, { label: string; tone: Tone }> = {
  TIDAK_BERLAKU: { label: '-', tone: 'neutral' }, NIHIL: { label: 'Nihil', tone: 'neutral' }, BERJALAN: { label: 'Bulan Berjalan', tone: 'info' },
  BELUM_BAYAR: { label: 'Belum Disetor', tone: 'warning' }, TELAT: { label: 'Telat', tone: 'danger' }, LUNAS: { label: 'Lunas', tone: 'success' },
};

/**
 * Pajak (Cak Ed, 21 Des 2026): rekap PPh Final setahun. Finance membuat kode billing di Coretax (KAP 411128, KJS 420) dari angka di sini, lalu mencatat
 * setoran dengan Masa Pajak dan NTPN. Setoran yang valid di Coretax dianggap sekaligus lapor; rekap ini juga dasar SPT Tahunan.
 */
async function pajakTab(host: HTMLElement, year: number): Promise<void> {
  mount(host, skeleton(3));
  try {
    const { data } = await get<PajakRekap>('admin/reports/pajak/rekap?year=' + year);
    const nameInput = h('input', { class: 'ce-input', value: data.company.name, placeholder: 'Nama Wajib Pajak' }) as HTMLInputElement;
    nameInput.addEventListener('blur', () => { const capped = capitalizeWords(nameInput.value); if (capped !== nameInput.value) nameInput.value = capped; });
    const npwpInput = h('input', { class: 'ce-input', value: data.company.npwp ?? '', placeholder: 'NPWP' }) as HTMLInputElement;
    const saveProfile = async () => {
      await put('admin/reports/company-profile', { name: nameInput.value, npwp: npwpInput.value.trim() || null });
      void pajakTab(host, year);
    };
    const yearStep = h('div', { class: 'ce-pstep', role: 'group', 'aria-label': 'Tahun Pajak' },
      h('button', { type: 'button', class: 'ce-pstep-btn', 'aria-label': 'Tahun ' + (year - 1), onClick: () => { void pajakTab(host, year - 1); } }, '‹'),
      h('strong', null, 'Tahun ' + year),
      h('button', { type: 'button', class: 'ce-pstep-btn', 'aria-label': 'Tahun ' + (year + 1), onClick: () => { void pajakTab(host, year + 1); } }, '›'));

    const recordPayment = (preset?: { month: string; amount: number }): void => {
      const open = data.months.filter((row) => row.status !== 'TIDAK_BERLAKU');
      const firstDueMonth = (): string => preset?.month ?? open.find((row) => row.remaining > 0 && row.status !== 'BERJALAN')?.month ?? '';
      const period = field({ name: 'tax_period', label: 'Masa Pajak', required: true, value: firstDueMonth(), options: open.map((row) => ({ value: row.month, label: row.label + ' ' + year })), hint: 'Bulan Peredaran Yang Dibayar. Jatuh Tempo Tanggal 15 Bulan Berikutnya.' });
      const firstDue = preset ?? open.filter((row) => row.remaining > 0 && row.status !== 'BERJALAN').map((row) => ({ month: row.month, amount: row.remaining }))[0];
      const amount = field({ name: 'amount', label: 'Nominal Disetor (Rp)', type: 'number', required: true, min: 1, value: firstDue ? String(firstDue.amount) : '' });
      const date = field({ name: 'expense_date', label: 'Tanggal Setor', type: 'date', required: true, value: new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10) });
      const ntpn = field({ name: 'tax_ntpn', label: 'NTPN (Dari Bukti Penerimaan Negara)', maxlength: 20, hint: 'Boleh Dikosongkan Dulu, Tapi Isi Setelah Bukti Setor Terbit.' });
      period.input.addEventListener('change', () => { const row = open.find((item) => item.month === period.value()); if (row && row.remaining > 0) amount.input.value = String(row.remaining); });
      formDialog({ title: 'Catat Setoran Pajak', fields: [period, amount, date, ntpn], submitLabel: 'Simpan Setoran', successMessage: 'Setoran Pajak Tersimpan.', variant: 'drawer',
        about: 'Catat Setelah Pembayaran Di Coretax Berhasil. Setoran Mengurangi Utang Pajak Dan Tercatat Sebagai Pengeluaran Dari Rekening Saldo.',
        onSubmit: async () => {
          const value = Number(amount.value());
          if (!period.value() || !value || value <= 0 || !date.value()) throw new ApiError('Lengkapi Masa Pajak, Nominal, Dan Tanggal Setor.', 422, 'VALIDATION');
          await post('admin/expenses', { category: 'Setoran Pajak', amount: value, expense_date: date.value(), tax_period: period.value(), ...(ntpn.value().trim() ? { tax_ntpn: ntpn.value().trim() } : {}), description: 'Setoran PPh Final Masa ' + period.value() });
          void pajakTab(host, year);
        } });
    };

    const umum = data.scheme === 'UMUM';
    const ratePct = (value: number): string => (value * 100).toLocaleString('id-ID', { maximumFractionDigits: 2 });
    const schemeSelect = h('select', { class: 'ce-input', 'aria-label': 'Tahun Terakhir PPh Final 0,5%' },
      h('option', { value: '', selected: data.final_until_year === null ? '' : undefined }, 'Belum Diisi (0,5% Terus)'),
      [...new Set([...Array.from({ length: 6 }, (_, i) => 2026 + i), ...(data.final_until_year === null ? [] : [data.final_until_year])])].sort().map((y) => h('option', { value: String(y), selected: y === data.final_until_year ? '' : undefined }, 'Sampai Tahun Pajak ' + y)));
    const saveScheme = (): void => { void (async () => {
      try { await put('admin/reports/tax-scheme', { final_until_year: schemeSelect.value ? Number(schemeSelect.value) : null }); toast('Skema Pajak Tersimpan.', 'success'); void pajakTab(host, year); } catch (error) { toast(error instanceof Error ? error.message : 'Skema Pajak Gagal Disimpan.', 'error'); }
    })(); };

    const shownMonths = data.months.filter((row) => row.status !== 'TIDAK_BERLAKU');
    const late = shownMonths.filter((row) => row.status === 'TELAT');
    const due = shownMonths.find((row) => row.status === 'BELUM_BAYAR');
    const alert = late.length > 0
      ? h('p', null, badge('Telat Setor', 'danger'), ' ', late.map((row) => row.label).join(', ') + ' Sudah Lewat Jatuh Tempo. Setor Sekarang Dan Catat NTPN.')
      : due ? h('p', null, badge('Segera Setor', 'warning'), ' ' + due.label + ' ' + year + ': ' + rupiah(due.remaining) + ', Batas ' + taxShortDate(due.due_date) + '.')
      : h('p', null, badge('Tidak Ada Tunggakan', 'success'), ' Semua Masa Pajak Yang Sudah Berakhir Sudah Lunas Atau Nihil.');

    const monthRows = shownMonths.map((row) => [
      row.label, rupiah(row.turnover), rupiah(row.tax_due), rupiah(row.paid), rupiah(row.remaining), taxShortDate(row.due_date), badge(TAX_STATUS[row.status].label, TAX_STATUS[row.status].tone),
      row.remaining > 0 && row.status !== 'BERJALAN' ? button('Catat Setoran', { size: 'sm', variant: 'secondary', onClick: () => recordPayment({ month: row.month, amount: row.remaining }) }) : '',
    ]);
    const settlementRows = data.settlements.map((row) => [row.tax_period ? taxMonthLabel(row.tax_period) : 'Tanpa Masa Pajak', taxShortDate(row.expense_date), row.ntpn ?? '-', rupiah(row.amount)]);

    mount(host, h('div', { class: 'ce-stack' },
      h('div', { class: 'ce-warnc', role: 'note' }, badge('Rekap Internal, Bukan Formulir DJP', 'warning'), h('p', { class: 'ce-desc-hide' }, umum
        ? 'Tahun ' + year + ' Memakai Tarif Umum PPh Badan (22% Dengan Fasilitas Pasal 31E, Tarif Efektif ' + ratePct(data.rate) + '%). Angka Adalah Estimasi Dari Laba Pembukuan Tanpa Koreksi Fiskal. Cek Ke Konsultan Pajak Atau KPP Sebelum Setor Dan Melapor.'
        : 'Angka Dihitung Dari Pembukuan Aplikasi (PPh Final UMKM ' + ratePct(data.rate) + '% Dari Peredaran Bruto). Tarif Ini Hanya Berlaku Selama CV Masih Dalam Masa Fasilitas PP 55/2022 (PP 20/2026 Mencabutnya Untuk CV Baru). Cek Ke Konsultan Pajak Atau KPP Sebelum Setor Dan Melapor.')),
      card('Skema Pajak', h('div', { class: 'ce-stack' },
        data.final_until_year === null ? h('p', null, badge('Belum Diisi', 'warning'), h('span', { class: 'ce-desc-hide' }, ' Sistem Memakai PPh Final 0,5% Untuk Semua Tahun. Cek Di Coretax Atau KPP Tahun Terakhir CV Boleh 0,5%, Lalu Isi Di Sini. Tahun Sesudahnya Otomatis Memakai Tarif Umum PPh Badan.'))
          : h('p', null, 'PPh Final 0,5% Sampai Tahun Pajak ' + data.final_until_year + '.', h('span', { class: 'ce-desc-hide' }, ' Tahun Sesudahnya Memakai Tarif Umum PPh Badan (Estimasi).')),
        h('div', { class: 'ce-row ce-pajak-scheme' }, schemeSelect, button('Simpan Skema', { variant: 'secondary', onClick: saveScheme })),
        h('p', { class: 'ce-hint ce-desc-hide' }, 'Mengubah Skema Menggeser Beban Pajak Di Laba Rugi, Jurnal, Dan Neraca Untuk Tahun Yang Berubah. Hanya Owner Dan Admin Keuangan.'))),
      card('Status Setoran', h('div', { class: 'ce-stack' }, alert)),
      h('div', { class: 'ce-row ce-pajak-bar' }, yearStep, exportBar('pajak', 7, null, year), button('Catat Setoran', { icon: 'wallet', onClick: () => recordPayment() })),
      cols([kpiGrid([
        kpiCard('purple', 'chart', 'Peredaran Bruto ' + year, rupiah(data.totals.turnover), 'Komisi, Iuran, Denda, Biaya Admin Merchant, Iklan, Pendapatan Lain'),
        kpiCard('orange', 'wallet', (umum ? 'Beban PPh Badan ' : 'PPh Terutang ') + year, rupiah(data.totals.tax_due), umum ? 'Estimasi, Tarif Efektif ' + ratePct(data.rate) + '%' : 'Tarif ' + ratePct(data.rate) + '%'),
        kpiCard('mint', 'check', 'Sudah Disetor ' + year, rupiah(data.totals.paid), 'Setoran Dengan Masa Pajak ' + year),
        kpiCard('skin', 'shield', 'Utang Pajak Total', rupiah(data.payable_total), 'Sama Dengan Utang Pajak Di Neraca'),
      ]),
      card('Profil Wajib Pajak', h('div', { class: 'ce-stack' }, nameInput, npwpInput, h('button', { type: 'button', class: 'ce-btn ce-btn-secondary', onClick: () => { void saveProfile(); } }, 'Simpan Profil')))], true),
      card('Rekap Per Masa Pajak', h('div', { class: 'ce-stack' },
        dataTable([{ label: 'Masa', title: true }, { label: 'Peredaran Bruto', num: true }, { label: umum ? 'Beban Estimasi' : 'PPh Terutang', num: true }, { label: 'Disetor', num: true }, { label: 'Sisa', num: true }, { label: 'Jatuh Tempo' }, { label: 'Status' }, { label: '', action: true }], monthRows),
        data.unassigned_paid > 0 ? h('p', { class: 'ce-hint ce-keep' }, 'Setoran Lama Tanpa Masa Pajak ' + rupiah(data.unassigned_paid) + ' Tidak Dibagi Ke Bulan Mana Pun, Tapi Sudah Mengurangi Utang Pajak Total. Batalkan Dan Catat Ulang Dengan Masa Pajak Bila Mau Dirinci.') : null)),
      umum && data.estimate ? card('Estimasi PPh Badan ' + year, h('div', { class: 'ce-stack' },
        kpiGrid([
          kpiCard('purple', 'chart', 'Laba Sebelum Pajak', rupiah(data.estimate.pretax_income), 'Dari Laba Rugi, Tanpa Koreksi Fiskal'),
          kpiCard('orange', 'wallet', 'Estimasi PPh Badan', rupiah(data.estimate.tax_ytd), 'Tarif Efektif ' + ratePct(data.estimate.effective_rate) + '%'),
          kpiCard('mint', 'check', 'Rata-Rata Angsuran/Bulan', rupiah(data.estimate.monthly_average), 'Taksiran, Angsuran Pasal 25 Mengikuti SPT Tahun Lalu'),
        ]),
        h('p', { class: 'ce-hint ce-desc-hide' }, 'Tarif 22% Dengan Pengurangan 50% (Pasal 31E) Atas Bagian Laba Dari Peredaran Sampai Rp4,8 Miliar. Kekurangan Dilunasi Lewat Pasal 29 Saat SPT Tahunan Badan (Batas 30 April).'))) : null,
      card('Catatan Setoran (NTPN)', settlementRows.length ? dataTable([{ label: 'Masa Pajak', title: true }, { label: 'Tanggal Setor' }, { label: 'NTPN' }, { label: 'Nominal', num: true }], settlementRows) : h('p', { class: 'ce-muted ce-keep' }, 'Belum Ada Setoran Tercatat.')),
      card('Cara Setor Di Coretax', h('ol', { class: 'ce-steps' }, umum ? [
        h('li', null, '1. Tarif Umum: Angsuran Bulanan PPh Pasal 25 Badan Dibayar Lewat Coretax, Menu Pembayaran, Mandiri Kode Billing.'),
        h('li', null, '2. Besar Angsuran Mengikuti SPT Tahunan Tahun Lalu (Tanya Konsultan Pajak). Angka Di Atas Hanya Taksiran.'),
        h('li', null, '3. Bayar Paling Lambat Tanggal 15 Bulan Berikutnya, Lalu Tekan Catat Setoran Dan Isi NTPN.'),
        h('li', null, '4. Kekurangan Dilunasi Lewat Pasal 29 Saat SPT Tahunan Badan. Unduh Rekap Ini Untuk Bahan Konsultan.'),
      ] : [
        h('li', null, '1. Masuk Coretax, Menu Pembayaran, Layanan Mandiri Kode Billing.'),
        h('li', null, '2. Isi KAP 411128 Dan KJS 420 (PPh Final UMKM Setor Sendiri), Masa Pajak, Dan Jumlah PPh Terutang Dari Tabel Di Atas.'),
        h('li', null, '3. Bayar Paling Lambat Tanggal 15 Bulan Berikutnya. Setoran Yang Tervalidasi (NTPN) Dianggap Sekaligus Lapor, Jadi Tidak Ada SPT Masa Untuk PPh Final UMKM.'),
        h('li', null, '4. Kembali Ke Sini, Tekan Catat Setoran, Isi NTPN. Akhir Tahun, Unduh Rekap Ini Untuk Dasar SPT Tahunan Badan.'),
      ])),
    ));
  } catch (error) { mount(host, errorState(error instanceof Error ? error.message : 'Laporan Pajak Tidak Dapat Dimuat.', () => { void pajakTab(host, year); })); }
}

async function bulananTab(host: HTMLElement): Promise<void> {
  mount(host, skeleton(3));
  try {
    const { data } = await get<RingkasanBulanan>('admin/reports/bulanan?months=12');
    const monthLabel = (point: MonthlyPoint) => String(point.month).padStart(2, '0') + '/' + point.year;
    mount(host, h('div', { class: 'ce-stack' },
      card('Bulan Ini (' + monthLabel(data.current) + ')', h('div', { class: 'ce-stack' },
        kpiGrid([kpiCard('purple', 'gauge', 'Laba Bersih Bulan Ini', rupiah(data.current.net), data.status === 'LABA' ? 'Laba' : data.status === 'RUGI' ? 'Rugi' : 'Impas'), kpiCard('mint', 'chart', 'Pendapatan Bulan Ini', rupiah(data.current.revenue))]),
        data.previous && data.delta !== null
          ? h('p', { class: 'ce-muted ce-keep' }, (data.delta >= 0 ? 'Naik ' : 'Turun ') + rupiah(Math.abs(data.delta)) + (data.delta_percent !== null ? ' (' + Math.abs(data.delta_percent) + '%)' : '') + ' Dari Bulan Lalu (' + rupiah(data.previous.net) + ').')
          : h('p', { class: 'ce-muted ce-keep' }, 'Belum Ada Data Bulan Lalu Untuk Dibandingkan.'))),
      cols([
        card('Tren 12 Bulan Terakhir', columnChart(data.series.map((point) => ({ key: monthLabel(point), label: String(point.month).padStart(2, '0'), value: point.net, valueLabel: (point.net < 0 ? '−' : '') + compactRp(Math.abs(point.net)), tip: monthLabel(point) + ': ' + rupiah(point.net) + '.' })), { signed: true, ariaLabel: 'Laba Bersih 12 Bulan Terakhir', onSelect: (point) => { financePeriod = monthRangeOf(Number(point.key.slice(3)), Number(point.key.slice(0, 2))); selectTab?.('laba-rugi'); } })),
        card('Rincian Per Bulan', h('div', { class: 'ce-list' }, data.series.map((point) => h('button', { type: 'button', class: 'ce-row-between ce-link-row', onClick: () => { financePeriod = monthRangeOf(point.year, point.month); selectTab?.('laba-rugi'); } }, h('span', null, monthLabel(point)), h('strong', { class: point.net < 0 ? 'ce-money-out' : undefined }, rupiah(point.net))))))], true)));
  } catch (error) { mount(host, errorState(error instanceof Error ? error.message : 'Ringkasan Bulanan Tidak Dapat Dimuat.', () => { void bulananTab(host); })); }
}

type Delta = { current: number; previous: number; change: number; change_percent: number | null };
type Ringkasan = {
  period: 'harian' | 'mingguan'; anchor: string; from: string; to: string; previous_from: string; previous_to: string;
  comparison: Record<'orders_created' | 'completed' | 'cancelled' | 'omset' | 'commission' | 'average_per_order' | 'active_drivers' | 'new_customers' | 'complaints' | 'reward_discount', Delta>;
  cancel_rate: { current: number | null; previous: number | null }; rating: { current: number | null; previous: number | null; count: number };
  services: { name: string; total: number; omset: number }[]; top_drivers: { code: string; name: string; total: number; omset: number }[]; series: { from: string; to: string; completed: number; omset: number }[];
};
type RewardStats = {
  days: number; program: { name: string; min_orders: number; window_days: number; reward_percent: number; validity_days: number | null } | null;
  invoices: { sent: number; opened: number; open_rate: number | null; visits: number };
  rewards: { earned: number; earned_amount: number; claimed: number; claimed_amount: number; redeemed: number; redeemed_amount: number; expired: number; expired_amount: number; claim_rate: number | null; average_hours_to_claim: number | null };
  outstanding: { available: { total: number; amount: number }; claimed_waiting_order: { total: number; amount: number } };
  progress: { orders: number; customers: number }[]; weekly: { from: string; to: string; earned: number; claimed: number; redeemed: number; discount: number }[];
};

/** "naik 12%" / "turun 3%" next to a figure, against the period before; `goodWhenDown` flips the colour for things like cancellations. */
function changeNote(delta: Delta, format: (value: number) => string = String): string {
  if (delta.change === 0) return 'Sama Dengan Sebelumnya (' + format(delta.previous) + ')';
  return (delta.change > 0 ? 'Naik ' : 'Turun ') + format(Math.abs(delta.change)) + (delta.change_percent !== null ? ' (' + Math.abs(delta.change_percent) + '%)' : '') + ' dari ' + format(delta.previous);
}
const percentText = (value: number | null): string => (value === null ? '—' : String(value).replace('.', ',') + '%');

/** Owner, 25 Okt 2026: one place to read yesterday or last week against the period before, instead of adding up several reports by hand. */
async function ringkasanTab(host: HTMLElement): Promise<void> {
  let mode: 'harian' | 'mingguan' | 'bulanan' | 'tahunan' = 'harian';
  let date = '';
  const picker = rangePicker({ label: 'Berakhir Pada Tanggal', mode: 'single', placeholder: 'Berakhir Hari Ini', value: { from: wibToday(), to: wibToday() }, onChange: (range) => { date = range?.from ?? ''; void load(); } });
  const dateRow = h('div', { class: 'ce-dateend' }, h('span', null, 'Berakhir Pada'), picker.root);
  const tabs = h('div', { class: 'ce-tabs ce-tabs-four', role: 'group', 'aria-label': 'Jenis Ringkasan' });
  const body = h('div', { class: 'ce-stack' });

  async function load(): Promise<void> {
    mount(tabs, (['harian', 'mingguan', 'bulanan', 'tahunan'] as const).map((value) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(mode === value), onClick: () => { mode = value; void load(); } }, { harian: 'Hari Ini', mingguan: 'Mingguan', bulanan: 'Bulanan', tahunan: 'Tahunan' }[value])));
    dateRow.hidden = mode === 'bulanan' || mode === 'tahunan';
    if (mode === 'bulanan') { await bulananTab(body); return; }
    if (mode === 'tahunan') { await tahunanTab(body); return; }
    mount(body, skeleton(3));
    try {
      const { data } = await get<Ringkasan>('admin/reports/ringkasan?period=' + mode + (date ? '&date=' + date : ''));
      const c = data.comparison;
      const label = data.from === data.to ? dateOnly(data.from) : dateOnly(data.from) + ' – ' + dateOnly(data.to);
      mount(body,
        card('Periode ' + label, h('div', { class: 'ce-stack' },
          kpiGrid([
            kpiCard('purple', 'package', 'Order Selesai', String(c.completed.current), changeNote(c.completed)),
            kpiCard('mint', 'chart', 'Omset', rupiah(c.omset.current), changeNote(c.omset, rupiah)),
            kpiCard('skin', 'wallet', 'Komisi', rupiah(c.commission.current), changeNote(c.commission, rupiah)),
            kpiCard('orange', 'alert', 'Dibatalkan', String(c.cancelled.current), 'Tingkat Batal ' + percentText(data.cancel_rate.current) + ' (sebelumnya ' + percentText(data.cancel_rate.previous) + ')'),
          ]),
          h('p', { class: 'ce-muted ce-keep' }, 'Dibanding ' + (data.previous_from === data.previous_to ? dateOnly(data.previous_from) : dateOnly(data.previous_from) + ' – ' + dateOnly(data.previous_to)) + '.'))),
        cols([
        card('Rincian', compactRows([
          ['Order Masuk', c.orders_created, String], ['Order Selesai', c.completed, String], ['Rata-rata Omset Per Order', c.average_per_order, rupiah], ['Driver Yang Menyelesaikan Order', c.active_drivers, String],
          ['Pelanggan Baru', c.new_customers, String], ['Keluhan Pelanggan', c.complaints, String], ['Potongan Reward Gratis Ongkir', c.reward_discount, rupiah],
        ].map(([name, delta, format]) => {
          const d = delta as Delta; const f = format as (value: number) => string;
          return { name: String(name), value: f(d.current), sub: 'Sebelumnya ' + f(d.previous) + (d.change === 0 ? '' : ' · ' + (d.change > 0 ? '+' : '−') + f(Math.abs(d.change)) + (d.change_percent !== null ? ' (' + Math.abs(d.change_percent) + '%)' : '')) };
        }).concat([{ name: 'Rating Driver (Rata-rata)', value: data.rating.current === null ? '—' : scoreText(data.rating.current), sub: 'Dari ' + data.rating.count + ' ulasan · Sebelumnya ' + (data.rating.previous === null ? '—' : scoreText(data.rating.previous)) }]))),
        card(mode === 'harian' ? 'Order Selesai 7 Hari Terakhir' : 'Order Selesai 8 Minggu Terakhir', h('div', { class: 'ce-stack' }, (() => {
          const peak = Math.max(1, ...data.series.map((point) => point.completed));
          return data.series.map((point) => { const text = (mode === 'harian' ? dateOnly(point.from) : dateOnly(point.from) + ' – ' + dateOnly(point.to)) + ' · ' + point.completed + ' Order · ' + rupiah(point.omset); return h('div', null, h('small', null, text), progressBar(Math.round((point.completed / peak) * 100), text)); });
        })()))], true),
        cols([
        card('Layanan', data.services.length ? shareRows(data.services.map((row) => ({ label: row.name, value: row.total + ' Order · ' + rupiah(row.omset), percent: (row.omset / Math.max(1, ...data.services.map((item) => item.omset))) * 100 }))) : h('p', { class: 'ce-muted ce-keep' }, 'Belum Ada Order Selesai Pada Periode Ini.')),
        card('Driver Teratas', data.top_drivers.length ? dataTable([{ label: 'Driver', title: true }, { label: 'Order', num: true }, { label: 'Omset', num: true }], data.top_drivers.map((row) => [row.name + ' (' + row.code + ')', String(row.total), rupiah(row.omset)])) : h('p', { class: 'ce-muted ce-keep' }, 'Belum Ada Order Selesai Pada Periode Ini.'))]));
    } catch (error) { mount(body, errorState(error instanceof Error ? error.message : 'Ringkasan Tidak Dapat Dimuat.', () => { void load(); })); }
  }
  mount(host, h('div', { class: 'ce-stack' }, h('div', { class: 'ce-toolbar ce-toolbar-tight' }, tabs, dateRow), body));
  await load();
}

/** How the free-shipping programme performs: invoices opened, rewards earned, claimed and spent, and what is still owed to customers. */
async function rewardTab(host: HTMLElement, days: number): Promise<void> {
  mount(host, skeleton(3));
  try {
    const { data } = await get<RewardStats>('admin/reports/reward-stats?days=' + Math.max(7, days));
    const r = data.rewards;
    const nearest = data.program ? data.progress.filter((row) => row.orders >= data.program!.min_orders - 2) : [];
    mount(host, h('div', { class: 'ce-stack' },
      data.program ? h('p', { class: 'ce-muted ce-desc-hide' }, data.program.name + ': ' + data.program.min_orders + ' Order Dalam ' + data.program.window_days + ' Hari Memberi Potongan ' + data.program.reward_percent + '% Dari Ongkir' + (data.program.validity_days ? ', Berlaku ' + data.program.validity_days + ' hari' : '') + '. Periode ' + data.days + ' Hari Terakhir.') : h('p', { class: 'ce-muted ce-keep' }, 'Program Reward Gratis Ongkir Sedang Tidak Aktif.'),
      kpiGrid([
        kpiCard('purple', 'file', 'Invoice Dibuka', percentText(data.invoices.open_rate), data.invoices.opened + ' dari ' + data.invoices.sent + ' Invoice · ' + data.invoices.visits + ' kunjungan'),
        kpiCard('mint', 'star', 'Reward Didapat', String(r.earned), rupiah(r.earned_amount)),
        kpiCard('skin', 'check', 'Reward Diklaim', percentText(r.claim_rate), r.claimed + ' diklaim' + (r.average_hours_to_claim === null ? '' : ' · Rata-rata ' + r.average_hours_to_claim + ' Jam Setelah Didapat')),
        kpiCard('orange', 'wallet', 'Potongan Terpakai', rupiah(r.redeemed_amount), r.redeemed + ' Order Memakai Reward'),
      ]),
      cols([card('Kewajiban Saat Ini', h('dl', { class: 'ce-kv' },
        h('div', null, h('dt', null, 'Reward Belum Diklaim Pelanggan'), h('dd', null, data.outstanding.available.total + ' Reward · ' + rupiah(data.outstanding.available.amount))),
        h('div', null, h('dt', null, 'Sudah Diklaim, Menunggu Dipakai Di Order Berikutnya'), h('dd', null, data.outstanding.claimed_waiting_order.total + ' Reward · ' + rupiah(data.outstanding.claimed_waiting_order.amount))),
        h('div', null, h('dt', null, 'Kedaluwarsa Pada Periode Ini'), h('dd', null, r.expired + ' Reward · ' + rupiah(r.expired_amount))))),
      card('Per Minggu', dataTable([{ label: 'Minggu', title: true }, { label: 'Didapat', num: true }, { label: 'Diklaim', num: true }, { label: 'Dipakai', num: true }, { label: 'Potongan', num: true }],
        data.weekly.map((week) => [dateOnly(week.from) + ' – ' + dateOnly(week.to), String(week.earned), String(week.claimed), String(week.redeemed), rupiah(week.discount)]))),
      data.program ? card('Pelanggan Menuju Reward', nearest.length
        ? h('div', { class: 'ce-stack' }, h('p', { class: 'ce-muted ce-desc-hide' }, 'Pelanggan Yang Tinggal 2 Order Lagi Atau Kurang Dari Reward. Cocok Untuk Diingatkan Lewat Promo Atau Kabar Dari Admin.'),
          dataTable([{ label: 'Order Siklus Ini', title: true }, { label: 'Pelanggan', num: true }, { label: 'Kurang', num: true }], nearest.map((row) => [row.orders + ' dari ' + data.program!.min_orders, String(row.customers), row.orders >= data.program!.min_orders ? '0' : String(data.program!.min_orders - row.orders) + ' order'])))
        : h('p', { class: 'ce-muted ce-keep' }, 'Belum Ada Pelanggan Yang Mendekati Reward.')) : null])));
  } catch (error) { mount(host, errorState(error instanceof Error ? error.message : 'Statistik Reward Tidak Dapat Dimuat.', () => { void rewardTab(host, days); })); }
}

const ADVISOR_SAMPLES = ['Kenapa Laba Bulan Ini Turun Dibanding Bulan Lalu?', 'Biaya Apa Yang Paling Besar Bulan Ini?', 'Bagaimana Omset Dan Komisi Minggu Ini?', 'Layanan Mana Yang Paling Menguntungkan?'];

/** Advisor AI sebagai obrolan (Cak Ed, 21 Des 2026): pertanyaan di kanan, jawaban di kiri, kolom tulis di bawah, dan contoh pertanyaan di samping. */
async function advisorTab(host: HTMLElement): Promise<void> {
  const log = h('div', { class: 'ce-chat-log', role: 'log', 'aria-live': 'polite' });
  const question = h('textarea', { class: 'ce-input', rows: 2, placeholder: 'Tulis Pertanyaan, Mis. Kenapa Laba Bulan Ini Turun?', 'aria-label': 'Pertanyaan Untuk Advisor AI' }) as HTMLTextAreaElement;
  const bubble = (who: 'me' | 'bot', content: Node | string): HTMLElement => h('div', { class: 'ce-cm ce-cm-' + who }, who === 'bot' ? h('span', { class: 'ce-cm-av', 'aria-hidden': 'true' }, 'AI') : null, h('div', { class: 'ce-cm-text' }, content));
  const scroll = (): void => { log.scrollTop = log.scrollHeight; };
  log.append(bubble('bot', 'Halo, Saya Advisor AI. Tanyakan Apa Saja Soal Omset, Komisi, Biaya, Dan Laba Bulan Berjalan; Saya Menjawab Dari Data Laporan.'));
  let busy = false;
  const send = async (text: string, target?: HTMLButtonElement): Promise<void> => {
    const asked = text.trim();
    if (!asked || busy) return;
    busy = true;
    question.value = '';
    log.append(bubble('me', asked));
    const waiting = bubble('bot', 'Sedang Menganalisis…');
    log.append(waiting); scroll();
    const run = async (): Promise<void> => {
      try {
        const { data } = await post<{ answer: string }>('admin/reports/advisor', { question: asked }, { timeoutMs: 45_000 });
        waiting.replaceWith(bubble('bot', data.answer));
      } catch (error) {
        waiting.replaceWith(bubble('bot', error instanceof Error ? error.message : 'Advisor Tidak Dapat Menjawab Saat Ini.'));
      }
      busy = false; scroll();
    };
    if (target) await withBusy(target, run); else await run();
  };
  const ask = button('Tanya', { variant: 'primary', onClick: (_event, target) => { void send(question.value, target); } });
  question.addEventListener('keydown', (event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void send(question.value); } });
  mount(host, h('div', { class: 'ce-stack' }, cols([
    card(null, h('div', { class: 'ce-chat' }, log, h('div', { class: 'ce-chat-compose' }, question, ask))),
    h('div', { class: 'ce-stack' },
      card('Contoh Pertanyaan', h('div', { class: 'ce-chat-sug' }, ADVISOR_SAMPLES.map((text) => h('button', { type: 'button', class: 'ce-chat-chip', onClick: () => { void send(text); } }, text)))),
      card('Data Yang Dipakai', h('p', { class: 'ce-muted' }, 'Omset, komisi, biaya, dan laba bulan berjalan dari laporan di menu ini.'), { className: 'ce-desc-hide' }))], true),
    h('p', { class: 'ce-muted ce-desc-hide' }, 'Jawaban Dihasilkan AI Dari Data Laporan Bulan Berjalan — Bukan Nasihat Keuangan/Pajak Resmi, Selalu Verifikasi Angka Penting Sebelum Dipakai Untuk Keputusan.')));
}

/** Owner/Finance view of business health, grouped by what the reader wants to know: how the business does, the money, and tax/analysis. */
/** The sections of the Laporan hub as sidebar submenus (ids and labels match the sections below; the smoke test checks that). */
export function reportSectionLinks(app: AppContext): { id: string; label: string; icon: IconName }[] {
  const canAdvise = app.identity.roles.some((grant) => grant.role === 'OWNER' || grant.role === 'FINANCE_ADMIN');
  return [
    { id: 'omset', label: 'Omset Dan Pendapatan', icon: 'chart' }, { id: 'performa', label: 'Performa Driver', icon: 'star' },
    { id: 'ringkasan', label: 'Ringkasan Bisnis', icon: 'gauge' }, { id: 'reward', label: 'Statistik Reward Gratis Ongkir', icon: 'star' },
    { id: 'kepadatan', label: 'Kepadatan Order', icon: 'pin' }, { id: 'setoran', label: 'Setoran Dan Saldo Driver', icon: 'bike' },
    { id: 'topup-klaim', label: 'Top-up Dan Klaim Transfer', icon: 'upload' }, { id: 'laba-rugi', label: 'Laba Rugi', icon: 'file' },
    { id: 'arus-kas', label: 'Arus Kas', icon: 'wallet' }, { id: 'neraca', label: 'Neraca', icon: 'shield' }, { id: 'jurnal', label: 'Jurnal Dan Buku Besar', icon: 'file' }, { id: 'pajak', label: 'Pajak', icon: 'key' },
    ...(canAdvise ? [{ id: 'advisor', label: 'Advisor AI', icon: 'star' as IconName }] : []),
  ];
}

export function renderAdminReports(host: HTMLElement, app: AppContext): void {
  const canAdvise = app.identity.roles.some((grant) => grant.role === 'OWNER' || grant.role === 'FINANCE_ADMIN');
  let days = 7;
  const now = new Date();
  let year = now.getFullYear();
  let hub: { select: (id: string) => void; refresh: () => void } | null = null;
  appContext = app;
  selectTab = (id) => { hub?.select(id); };

  const period = (run: (panel: HTMLElement, days: number) => Promise<void>) => async (panel: HTMLElement) => { await run(panel, days); };
  const sections: HubSection[] = [
    // Owner, 11 Okt 2026: "Keuangan" di sini dulu bentrok nama dengan halaman "Keuangan" terpisah (sekarang
    // "Verifikasi & Saldo") dan dengan nama grup sidebar — tiga arti beda, satu kata. Dipecah: Pembukuan untuk
    // laporan akuntansi formal, sisanya (ringkasan operasional) gabung ke Bisnis bersama Omset/Performa/Bulanan.
    { id: 'omset', label: 'Omset Dan Pendapatan', group: 'Bisnis', icon: 'chart', render: period(omsetTab) },
    { id: 'performa', label: 'Performa Driver', group: 'Bisnis', icon: 'star', render: period(performaTab) },
    { id: 'ringkasan', label: 'Ringkasan Bisnis', group: 'Bisnis', icon: 'gauge', aliases: ['bulanan', 'tahunan'], render: (panel) => ringkasanTab(panel) },
    { id: 'reward', label: 'Statistik Reward Gratis Ongkir', group: 'Bisnis', icon: 'star', render: period(rewardTab) },
    { id: 'kepadatan', label: 'Kepadatan Order', group: 'Bisnis', icon: 'pin', render: period(kepadatanTab) },
    { id: 'setoran', label: 'Setoran Dan Saldo Driver', group: 'Bisnis', icon: 'bike', render: period(setoranTab) },
    { id: 'topup-klaim', label: 'Top-up Dan Klaim Transfer', group: 'Bisnis', icon: 'upload', render: period(topupKlaimTab) },
    { id: 'laba-rugi', label: 'Laba Rugi', group: 'Pembukuan', icon: 'file', render: period(labaRugiTab) },
    { id: 'arus-kas', label: 'Arus Kas', group: 'Pembukuan', icon: 'wallet', render: period(arusKasTab) },
    { id: 'neraca', label: 'Neraca', group: 'Pembukuan', icon: 'shield', render: (panel) => neracaTab(panel) },
    { id: 'jurnal', label: 'Jurnal Dan Buku Besar', group: 'Pembukuan', icon: 'file', render: (panel) => journalTab(panel) },
    { id: 'pajak', label: 'Pajak', group: 'Pajak dan analisis', icon: 'key', render: async (panel) => {
      const body = h('div', { class: 'ce-stack' });
      mount(panel, body);
      void pajakTab(body, year);
    } },
    ...(canAdvise ? [{ id: 'advisor', label: 'Advisor AI', group: 'Pajak dan analisis', icon: 'star' as const, render: (panel: HTMLElement) => advisorTab(panel) }] : []),
  ];

  const pillGroup = h('div', { class: 'ce-pills', role: 'group', 'aria-label': 'Periode Laporan' });
  rangeSlot = h('span', { class: 'ce-range-slot' });
  const pills = h('div', { class: 'ce-periodrow' }, pillGroup, rangeSlot);
  // "Hari Ini" hanya di Omset (tren per jam) dan Top-up Dan Klaim (Cak Ed, 23 Des 2026); laporan lain kembali ke 7 hari.
  let daily = false;
  const paintPills = () => mount(pillGroup, (daily ? [1, 7, 30, 90] : [7, 30, 90]).map((value) => h('button', { type: 'button', class: 'ce-pill', 'aria-pressed': String(days === value), onClick: () => { days = value; paintPills(); hub?.refresh(); } }, value === 1 ? 'Hari Ini' : value + ' hari')));
  paintPills();

  const kpis = async (): Promise<HTMLElement | null> => {
    const [{ data: omset }, { data: profit }] = await Promise.all([get<Omset>('admin/reports?type=omset&days=' + days), get<LabaRugi>('admin/reports?type=laba-rugi&days=' + days)]);
    return kpiGrid([
      kpiCard('purple', 'package', 'Order Selesai', String(omset.total.completed), daysLabel(days), () => openOrderList('Order Selesai · ' + daysLabel(days), 'basis=completed&days=' + days)),
      kpiCard('mint', 'chart', 'Omset (Ongkir + Charge)', rupiah(omset.total.omset), 'Nilai Order ' + rupiah(omset.total.revenue), () => hub?.select('omset')),
      kpiCard('orange', 'wallet', 'Komisi', rupiah(omset.total.commission), 'Dari Ongkos Kirim', () => openOrderList('Komisi · ' + daysLabel(days), 'basis=completed&days=' + days)),
      kpiCard('skin', 'gauge', 'Laba Bersih', rupiah(profit.net), 'Pendapatan Dikurangi Biaya', () => hub?.select('laba-rugi')),
    ]);
  };
  // Tombol rentang tanggal hanya ada di tab yang mendukungnya; tab lain mengosongkannya.
  const sectionsWithSlot: HubSection[] = sections.map((section) => ({ ...section, render: (panel, refresh) => {
    rangeSlot.replaceChildren();
    daily = section.id === 'omset' || section.id === 'topup-klaim';
    if (!daily && days === 1) { days = 7; paintPills(); hub?.refresh(); return; }
    paintPills();
    return section.render(panel, refresh);
  } }));
  hub = renderHub(host, { title: 'Laporan', titleFollowsSection: true, subtitle: 'Kondisi Bisnis, Keuangan, Dan Pajak Cak Ed. Periode Berlaku Untuk Laporan Berperiode.', sections: sectionsWithSlot, toolbar: pills, kpis, toolbarHiddenOn: ['ringkasan', 'laba-rugi', 'arus-kas', 'neraca', 'jurnal', 'pajak', 'advisor'], kpiHiddenOn: ['omset', 'ringkasan', 'reward', 'kepadatan', 'laba-rugi', 'arus-kas', 'neraca', 'jurnal', 'pajak'], phoneMenu: true, inSidebar: true });
  // Kartu angka di Laporan rata tengah tanpa ikon (Cak Ed, 21 Des 2026); hanya Beranda yang memakai ikon dan rata kiri.
  host.querySelector('.ce-hub')?.classList.add('ce-ctr');
}
