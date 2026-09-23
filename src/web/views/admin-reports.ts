import type { AppContext } from '../session.js';
import { get } from '../ui/api.js';
import { badge, card, errorState, keyValues, skeleton, stat, type Tone } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { rupiah } from '../ui/format.js';

type Omset = {
  days: number; total: { completed: number; omset: number; commission: number; revenue: number };
  by_payment: { method: string; count: number; amount: number }[];
  trend: { date: string; completed: number; omset: number }[];
};
type SetoranDriver = { driver_id: string; driver_code: string; full_name: string; dues: number; penalty: number; bpjstk: number; reward: number; net: number };
type Setoran = { days: number; drivers: SetoranDriver[]; negative_balance_drivers: { driver_id: string; driver_code: string; full_name: string; balance: number }[] };
type StatusCount = { count: number; amount: number };
type TopupKlaim = { days: number; deposits: Record<string, StatusCount>; claims: Record<string, StatusCount> };
type PerformaDriver = { driver_id: string; driver_code: string; full_name: string; completed: number; omset: number; rating_average: number; rating_count: number };
type Performa = { days: number; drivers: PerformaDriver[] };

const PAYMENT_LABEL: Record<string, string> = { CASH_COD: 'Tunai (COD)', BANK_TRANSFER: 'Transfer', QRIS: 'QRIS' };
const DEPOSIT_LABEL: Record<string, { label: string; tone: Tone }> = { PENDING_REVIEW: { label: 'Menunggu verifikasi', tone: 'warning' }, APPROVED: { label: 'Terverifikasi', tone: 'success' }, REJECTED: { label: 'Ditolak', tone: 'danger' } };
const CLAIM_LABEL: Record<string, { label: string; tone: Tone }> = { SUBMITTED: { label: 'Diajukan', tone: 'warning' }, PAID_OUT: { label: 'Dibayar', tone: 'success' }, REJECTED: { label: 'Ditolak', tone: 'danger' } };

const shortDay = (date: string): string => new Date(date + 'T12:00:00+07:00').toLocaleDateString('id-ID', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Asia/Jakarta' });

function periodPicker(days: number, onChange: (value: number) => void): HTMLElement {
  return h('div', { class: 'ce-tabs', role: 'group', 'aria-label': 'Periode laporan' },
    ([7, 30, 90] as const).map((value) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(days === value), onClick: () => onChange(value) }, value + ' hari')));
}

async function omsetTab(host: HTMLElement, days: number): Promise<void> {
  mount(host, skeleton(3));
  try {
    const { data } = await get<Omset>('admin/reports?type=omset&days=' + days);
    mount(host, h('div', { class: 'ce-stack' },
      card('Ringkasan ' + data.days + ' hari terakhir', h('div', { class: 'ce-stat-grid' },
        stat('Order selesai', String(data.total.completed)), stat('Omset (ongkir + charge)', rupiah(data.total.omset)), stat('Komisi', rupiah(data.total.commission)), stat('Total nilai order', rupiah(data.total.revenue)))),
      card('Komposisi cara bayar', data.by_payment.length
        ? h('div', { class: 'ce-list' }, data.by_payment.map((row) => h('div', { class: 'ce-row-between' }, h('span', null, PAYMENT_LABEL[row.method] ?? row.method), h('strong', null, row.count + ' order · ' + rupiah(row.amount)))))
        : h('p', { class: 'ce-muted' }, 'Belum ada order selesai pada periode ini.')),
      card('Tren harian', data.trend.length
        ? h('div', { class: 'ce-list' }, data.trend.map((row) => h('div', { class: 'ce-row-between' }, h('span', null, shortDay(row.date)), h('strong', null, row.completed + ' order · ' + rupiah(row.omset)))))
        : h('p', { class: 'ce-muted' }, 'Belum ada data.'))));
  } catch (error) { mount(host, errorState(error instanceof Error ? error.message : 'Laporan omset tidak dapat dimuat.', () => { void omsetTab(host, days); })); }
}

async function setoranTab(host: HTMLElement, days: number): Promise<void> {
  mount(host, skeleton(3));
  try {
    const { data } = await get<Setoran>('admin/reports?type=setoran&days=' + days);
    mount(host, h('div', { class: 'ce-stack' },
      card('Setoran per driver · ' + data.days + ' hari terakhir', data.drivers.length
        ? h('div', { class: 'ce-list' }, data.drivers.map((row) => h('article', { class: 'ce-list-item' },
            h('div', null, h('strong', null, row.full_name), h('small', null, row.driver_code)),
            keyValues([['Iuran', rupiah(row.dues)], ['Denda', rupiah(row.penalty)], ['BPJSTK', rupiah(row.bpjstk)], ['Reward', rupiah(row.reward)], ['Net', rupiah(row.net)]]))))
        : h('p', { class: 'ce-muted' }, 'Belum ada setoran tercatat pada periode ini.')),
      card('Driver bersaldo minus (risiko)', data.negative_balance_drivers.length
        ? h('div', { class: 'ce-list' }, data.negative_balance_drivers.map((row) => h('div', { class: 'ce-row-between' }, h('span', null, row.full_name + ' · ' + row.driver_code), h('strong', { class: 'ce-money-out' }, rupiah(row.balance)))))
        : h('p', { class: 'ce-muted' }, 'Tidak ada driver bersaldo minus.'))));
  } catch (error) { mount(host, errorState(error instanceof Error ? error.message : 'Laporan setoran tidak dapat dimuat.', () => { void setoranTab(host, days); })); }
}

async function topupKlaimTab(host: HTMLElement, days: number): Promise<void> {
  mount(host, skeleton(3));
  try {
    const { data } = await get<TopupKlaim>('admin/reports?type=topup-klaim&days=' + days);
    const row = (label: Record<string, { label: string; tone: Tone }>, entries: Record<string, StatusCount>) =>
      Object.entries(entries).map(([status, value]) => h('div', { class: 'ce-row-between' }, badge(label[status]?.label ?? status, label[status]?.tone ?? 'neutral'), h('strong', null, value.count + ' · ' + rupiah(value.amount))));
    mount(host, h('div', { class: 'ce-stack' },
      card('Top-up saldo · ' + data.days + ' hari terakhir', h('div', { class: 'ce-list' }, row(DEPOSIT_LABEL, data.deposits))),
      card('Klaim transfer · ' + data.days + ' hari terakhir', h('div', { class: 'ce-list' }, row(CLAIM_LABEL, data.claims)))));
  } catch (error) { mount(host, errorState(error instanceof Error ? error.message : 'Laporan top-up/klaim tidak dapat dimuat.', () => { void topupKlaimTab(host, days); })); }
}

async function performaTab(host: HTMLElement, days: number): Promise<void> {
  mount(host, skeleton(3));
  try {
    const { data } = await get<Performa>('admin/reports?type=performa&days=' + days);
    mount(host, card('Performa driver · ' + data.days + ' hari terakhir', data.drivers.length
      ? h('div', { class: 'ce-list' }, data.drivers.map((row) => h('article', { class: 'ce-list-item' },
          h('div', null, h('strong', null, row.full_name), h('small', null, row.driver_code)),
          keyValues([['Order selesai', String(row.completed)], ['Omset', rupiah(row.omset)], ['Rating', row.rating_count ? row.rating_average.toFixed(1) + ' (' + row.rating_count + ')' : 'Belum ada rating']]))))
      : h('p', { class: 'ce-muted' }, 'Belum ada driver dengan order selesai pada periode ini.')));
  } catch (error) { mount(host, errorState(error instanceof Error ? error.message : 'Laporan performa tidak dapat dimuat.', () => { void performaTab(host, days); })); }
}

type TabId = 'omset' | 'setoran' | 'topup-klaim' | 'performa';
const TABS: { id: TabId; label: string; render: (host: HTMLElement, days: number) => Promise<void> }[] = [
  { id: 'omset', label: 'Omset & Pendapatan', render: omsetTab },
  { id: 'setoran', label: 'Setoran & Saldo Driver', render: setoranTab },
  { id: 'topup-klaim', label: 'Top-up & Klaim TF', render: topupKlaimTab },
  { id: 'performa', label: 'Performa Driver', render: performaTab },
];

/** Owner/Finance view of business health: revenue, driver dues/settlement, cash reconciliation, and driver ranking. */
export function renderAdminReports(host: HTMLElement, _app: AppContext): void {
  let activeTab: TabId = TABS[0]!.id;
  let days = 7;
  const tabs = h('div', { class: 'ce-tabs', role: 'group', 'aria-label': 'Jenis laporan' });
  const period = h('div', null);
  const panel = h('div', { class: 'ce-stack' });

  const draw = () => {
    mount(tabs, TABS.map((item) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(activeTab === item.id), onClick: () => { activeTab = item.id; draw(); } }, item.label)));
    mount(period, periodPicker(days, (value) => { days = value; draw(); }));
    void TABS.find((item) => item.id === activeTab)!.render(panel, days);
  };

  mount(host, h('div', { class: 'ce-stack' }, h('h1', { class: 'ce-page-title' }, 'Laporan'), tabs, period, panel));
  draw();
}
