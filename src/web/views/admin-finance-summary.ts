import { get } from '../ui/api.js';
import { card, skeleton } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { dateTime, dayKey, rupiah } from '../ui/format.js';
import { cols, compactRows, compactRp, miniTiles, shareRows } from '../ui/layout-rows.js';
import { createListLoader } from '../ui/list-loader.js';
import { liveRefresh } from '../ui/realtime.js';
import { columnChart } from '../ui/report-charts.js';

/**
 * Keuangan, tata letak padat (Cak Ed, 21 Des 2026): submenu "Ringkasan" memuat semua angka dan grafik gambaran keuangan,
 * sedangkan submenu lain hanya menampilkan tiga kartu mini milik halamannya sendiri lalu tabelnya.
 */

type MoneyMap = { reference_balance: number; company_free_money: number; shortfall: boolean; components: { key: string; label: string; amount: number }[] };
type Monthly = { series: { year: number; month: number; revenue: number; reward_expense: number; operating_expense: number; net: number }[] };
type ExpenseRow = { category: string; amount: number; expense_date: string; voided: boolean };
type IncomeRow = { amount: number; income_date: string; voided: boolean };
type Pending = { type: 'Top-up' | 'Klaim' | 'Refund'; section: string; name: string; at: string; amount: number };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const monthPrefix = (): string => dayKey().slice(0, 7);

/** Satu kartu yang isinya dimuat sendiri: kegagalan satu kartu tidak menjatuhkan kartu lain. */
function lazyCard(title: string, load: () => Promise<HTMLElement | null>): HTMLElement {
  const body = h('div', { class: 'ce-stack' }, skeleton(2));
  const box = h('div', { class: 'ce-lazy' }, card(title, body));
  void load().then((node) => { if (node) mount(body, node); else box.remove(); }).catch(() => { mount(body, h('p', { class: 'ce-muted ce-keep' }, 'Data Tidak Dapat Dimuat. Muat Ulang Halaman.')); });
  return box;
}

const centeredSum = (rows: { amount: number; voided: boolean }[]): number => rows.reduce((total, row) => total + (row.voided ? 0 : row.amount), 0);

export function financeSummary(host: HTMLElement, open: (section: string) => void): void {
  const chart = lazyCard('Laba Bersih 6 Bulan Terakhir', async () => {
    const { data } = await get<Monthly>('admin/reports/bulanan?months=6');
    const points = data.series.slice(-6).filter((point) => point.revenue !== 0 || point.net !== 0 || point.operating_expense !== 0);
    if (!points.length) return h('p', { class: 'ce-muted ce-keep' }, 'Belum Ada Data Bulanan.');
    return h('div', { class: 'ce-stack' },
      columnChart(points.map((point) => ({ key: point.year + '-' + point.month, label: MONTHS[point.month - 1]!, value: point.net, valueLabel: (point.net < 0 ? '−' : '') + compactRp(Math.abs(point.net)), tip: MONTHS[point.month - 1] + ' ' + point.year + ': ' + rupiah(point.net) })), { ariaLabel: 'Laba Bersih Per Bulan', signed: true, minHeight: 250 }),
      h('p', { class: 'ce-muted ce-desc-hide' }, 'Merah = Rugi. Buka Laporan > Ringkasan Untuk Rincian Tiap Bulan.'));
  });
  const money = lazyCard('Uang Di Rekening', async () => {
    const { data } = await get<MoneyMap>('admin/accounts/money-map');
    const top = Math.max(1, data.reference_balance, Math.abs(data.company_free_money), ...data.components.map((part) => part.amount));
    const rows = [...data.components.map((part) => ({ label: part.label.replace(/ \(.*\)$/, ''), value: rupiah(part.amount), percent: (Math.max(part.amount, 0) / top) * 100 })),
      { label: data.shortfall ? 'Uang Rekening Kurang' : 'Uang Bebas Perusahaan', value: rupiah(Math.abs(data.company_free_money)), percent: (Math.abs(data.company_free_money) / top) * 100 }];
    return h('div', { class: 'ce-stack' }, h('p', { class: 'ce-fin-total' }, h('small', null, 'Saldo Acuan Rekening'), h('strong', null, rupiah(data.reference_balance))),
      shareRows(rows.map((row) => ({ ...row, onClick: () => { open('accounts'); } }))));
  });
  const spending = lazyCard('Pengeluaran Bulan Ini', async () => {
    let rows: ExpenseRow[];
    try { rows = (await get<ExpenseRow[]>('admin/expenses?limit=100')).data; } catch { return null; }
    const mine = rows.filter((row) => !row.voided && row.expense_date.startsWith(monthPrefix()));
    if (!mine.length) return h('p', { class: 'ce-muted ce-keep' }, 'Belum Ada Pengeluaran Bulan Ini.');
    const byCategory = new Map<string, number>();
    for (const row of mine) byCategory.set(row.category, (byCategory.get(row.category) ?? 0) + row.amount);
    const sorted = [...byCategory.entries()].sort((a, b) => b[1] - a[1]);
    const total = sorted.reduce((sum, [, value]) => sum + value, 0);
    return h('div', { class: 'ce-stack' }, h('p', { class: 'ce-fin-total' }, h('small', null, 'Total Bulan Ini'), h('strong', null, rupiah(total))),
      shareRows(sorted.slice(0, 6).map(([label, value]) => ({ label, value: rupiah(value), percent: (value / sorted[0]![1]) * 100, onClick: () => { open('transactions'); } }))));
  });
  /** What waits for Finance, oldest first; read again at once when a driver files or a colleague decides something. The lists answer newest first, so all of them are read: with only the first few, the oldest one would be missing. */
  const readQueue = async (): Promise<Pending[]> => {
    const [deposits, claims, refunds] = await Promise.all([
      get<{ full_name: string; submitted_at: string; amount: number }[]>('admin/finance/deposits?status=PENDING_REVIEW&limit=100').then((res) => res.data),
      get<{ full_name: string; submitted_at: string; total_amount: number }[]>('admin/finance/claims?status=SUBMITTED&limit=100').then((res) => res.data),
      get<{ full_name: string; submitted_at: string; amount: number }[]>('admin/finance/refund-requests?status=SUBMITTED&limit=100').then((res) => res.data),
    ]);
    return [
      ...deposits.map((row) => ({ type: 'Top-up' as const, section: 'deposits', name: row.full_name, at: row.submitted_at, amount: row.amount })),
      ...claims.map((row) => ({ type: 'Klaim' as const, section: 'claims', name: row.full_name, at: row.submitted_at, amount: row.total_amount })),
      ...refunds.map((row) => ({ type: 'Refund' as const, section: 'refunds', name: row.full_name, at: row.submitted_at, amount: row.amount })),
    ].sort((a, b) => a.at.localeCompare(b.at)).slice(0, 6);
  };
  const queueBody = h('div', { class: 'ce-stack' });
  const loadQueue = createListLoader<Pending[]>({
    read: readQueue,
    wait: () => { mount(queueBody, skeleton(2)); },
    draw: (all) => {
      mount(queueBody, all.length
        ? compactRows(all.map((row) => ({ name: row.type + ' · ' + row.name, sub: dateTime(row.at), value: rupiah(row.amount), ariaLabel: 'Buka ' + row.type + ' ' + row.name, onClick: () => { open(row.section); } })))
        : h('p', { class: 'ce-muted ce-keep' }, 'Semua Antrean Sudah Diproses.'));
    },
    fail: () => { mount(queueBody, h('p', { class: 'ce-muted ce-keep' }, 'Data Tidak Dapat Dimuat. Muat Ulang Halaman.')); },
  });
  const queue = h('div', { class: 'ce-lazy' }, card('Antrean Verifikasi', queueBody));
  void loadQueue();
  liveRefresh(queue, ['finance'], () => loadQueue('quiet'), 60_000);
  const fill = (row: HTMLElement): HTMLElement => { row.classList.add('ce-cols-fill'); return row; };
  mount(host, h('div', { class: 'ce-stack' }, fill(cols([chart, money], true)), fill(cols([spending, queue]))));
}

// ---- Kartu mini di submenu lain ---------------------------------------------------------------------------------

type Mini = { label: string; value: string; hot?: boolean };

const oldest = (dates: string[]): string => (dates.length ? dateTime([...dates].sort()[0]) : '—');

const MINI: Record<string, () => Promise<Mini[]>> = {
  deposits: async () => {
    const { data } = await get<{ amount: number; submitted_at: string }[]>('admin/finance/deposits?status=PENDING_REVIEW&limit=100');
    return [{ label: 'Menunggu', value: String(data.length), hot: data.length > 0 }, { label: 'Total Nominal', value: rupiah(data.reduce((sum, row) => sum + row.amount, 0)) }, { label: 'Terlama', value: oldest(data.map((row) => row.submitted_at)) }];
  },
  claims: async () => {
    const { data } = await get<{ total_amount: number; submitted_at: string; items: unknown[] }[]>('admin/finance/claims?status=SUBMITTED&limit=100');
    return [{ label: 'Menunggu', value: String(data.length), hot: data.length > 0 }, { label: 'Total Klaim', value: rupiah(data.reduce((sum, row) => sum + row.total_amount, 0)) }, { label: 'Order Terklaim', value: String(data.reduce((sum, row) => sum + row.items.length, 0)) }];
  },
  refunds: async () => {
    const { data } = await get<{ amount: number; submitted_at: string }[]>('admin/finance/refund-requests?status=SUBMITTED&limit=100');
    return [{ label: 'Menunggu', value: String(data.length), hot: data.length > 0 }, { label: 'Total Refund', value: rupiah(data.reduce((sum, row) => sum + row.amount, 0)) }, { label: 'Terlama', value: oldest(data.map((row) => row.submitted_at)) }];
  },
  merchants: async () => {
    const { data } = await get<{ name: string; balance_amount: number }[]>('admin/finance/merchants?limit=100');
    const biggest = [...data].sort((a, b) => Math.abs(b.balance_amount) - Math.abs(a.balance_amount))[0];
    return [{ label: 'Merchant', value: String(data.length) }, { label: 'Total Saldo', value: rupiah(data.reduce((sum, row) => sum + row.balance_amount, 0)) }, { label: 'Terbesar', value: biggest ? biggest.name : '—' }];
  },
  transactions: async () => {
    const [expenses, incomes] = await Promise.all([get<ExpenseRow[]>('admin/expenses?limit=100').then((res) => res.data), get<IncomeRow[]>('admin/incomes?limit=100').then((res) => res.data)]);
    const out = centeredSum(expenses.filter((row) => row.expense_date.startsWith(monthPrefix())));
    const income = centeredSum(incomes.filter((row) => row.income_date.startsWith(monthPrefix())));
    const diff = income - out;
    return [{ label: 'Pemasukan Bulan Ini', value: rupiah(income) }, { label: 'Pengeluaran Bulan Ini', value: rupiah(out) }, { label: 'Selisih', value: (diff < 0 ? '−' : '') + rupiah(Math.abs(diff)), hot: diff < 0 }];
  },
  close: async () => {
    const { data } = await get<{ business_date: string; trigger: string; summary: { drivers_processed?: number } }[]>('admin/finance/daily-close');
    const last = data[0];
    return last ? [{ label: 'Penutupan Terakhir', value: last.business_date }, { label: 'Pemicu', value: last.trigger === 'SCHEDULE' ? 'Otomatis' : 'Manual' }, { label: 'Driver Diproses', value: String(last.summary.drivers_processed ?? 0) }] : [];
  },
};

/** Submenu yang angkanya berubah begitu driver mengajukan atau staf memutuskan; kartunya ikut berubah saat itu juga. */
const LIVE_MINI: ReadonlySet<string> = new Set(['deposits', 'claims', 'refunds']);

/** Tiga kartu mini rata tengah di atas tabel sebuah submenu; kosong (tanpa kartu) bila datanya tidak tersedia. */
export function financeMiniStats(section: string): HTMLElement | null {
  const load = MINI[section];
  if (!load) return null;
  const box = h('div', null);
  box.hidden = true;
  const refresh = createListLoader<Mini[]>({
    read: load,
    wait: () => undefined,
    draw: (items) => {
      if (!items.length) return;
      mount(box, miniTiles(items));
      box.hidden = false;
    },
    fail: () => undefined, // kartu mini hanya pelengkap; tabel di bawahnya tetap tampil
  });
  void refresh();
  if (LIVE_MINI.has(section)) liveRefresh(box, ['finance'], () => refresh('quiet'), 60_000);
  return box;
}
