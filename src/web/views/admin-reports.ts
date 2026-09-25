import type { AppContext } from '../session.js';
import { get, post, put } from '../ui/api.js';
import { badge, button, capitalizeWords, card, errorState, keyValues, skeleton, stat, withBusy, type Tone } from '../ui/components.js';
import { barChart } from '../ui/chart.js';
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
type LabaRugi = { days: number; revenue: number; reward_expense: number; operating_expense: number; net: number; operating_expense_by_category: { category: string; amount: number }[] };
type ArusKas = { days: number; operating: { cash_in: { driver_topup: number }; cash_out: { operating_expense: number }; net: number }; net_cash_flow: number };
type Neraca = {
  as_of: string; assets: { cash: number; receivable_from_drivers: number; total: number }; liabilities: { payable_to_drivers: number; payable_transfer_claims: number; total: number };
  equity: { retained_earnings: number; total: number }; unreconciled_difference: number; pass_through_accounts: { name: string; balance: number }[]; note: string;
};
type CompanyProfile = { name: string; npwp: string | null };
type Pajak = { month: number; year: number; company: CompanyProfile; gross_turnover: number; rate: number; tax_due: number };
type MonthlyPoint = { year: number; month: number; revenue: number; reward_expense: number; operating_expense: number; net: number };
type RingkasanBulanan = { current: MonthlyPoint; previous: MonthlyPoint | null; delta: number | null; delta_percent: number | null; status: 'LABA' | 'RUGI' | 'IMPAS'; series: MonthlyPoint[] };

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

async function labaRugiTab(host: HTMLElement, days: number): Promise<void> {
  mount(host, skeleton(3));
  try {
    const { data } = await get<LabaRugi>('admin/reports?type=laba-rugi&days=' + days);
    mount(host, h('div', { class: 'ce-stack' },
      h('p', { class: 'ce-muted' }, 'Model akuntansi sederhana dari data sistem, bukan pembukuan bersertifikat akuntan.'),
      card('Laba Rugi · ' + data.days + ' hari terakhir', h('div', { class: 'ce-stat-grid' },
        stat('Pendapatan (komisi + iuran + denda)', rupiah(data.revenue)), stat('Biaya reward', rupiah(data.reward_expense)), stat('Biaya operasional', rupiah(data.operating_expense)), stat('Laba bersih', rupiah(data.net)))),
      card('Biaya operasional per kategori', data.operating_expense_by_category.length
        ? h('div', { class: 'ce-list' }, data.operating_expense_by_category.map((row) => h('div', { class: 'ce-row-between' }, h('span', null, row.category), h('strong', null, rupiah(row.amount)))))
        : h('p', { class: 'ce-muted' }, 'Belum ada biaya operasional tercatat pada periode ini.'))));
  } catch (error) { mount(host, errorState(error instanceof Error ? error.message : 'Laporan laba rugi tidak dapat dimuat.', () => { void labaRugiTab(host, days); })); }
}

async function arusKasTab(host: HTMLElement, days: number): Promise<void> {
  mount(host, skeleton(3));
  try {
    const { data } = await get<ArusKas>('admin/reports?type=arus-kas&days=' + days);
    mount(host, h('div', { class: 'ce-stack' },
      card('Arus Kas Operasi · ' + data.days + ' hari terakhir', h('div', { class: 'ce-list' },
        h('div', { class: 'ce-row-between' }, h('span', null, 'Kas masuk (top-up driver)'), h('strong', null, rupiah(data.operating.cash_in.driver_topup))),
        h('div', { class: 'ce-row-between' }, h('span', null, 'Kas keluar (biaya operasional)'), h('strong', { class: 'ce-money-out' }, rupiah(data.operating.cash_out.operating_expense))),
        h('div', { class: 'ce-row-between' }, h('strong', null, 'Arus kas bersih'), h('strong', null, rupiah(data.net_cash_flow))))),
      h('p', { class: 'ce-muted' }, 'Klaim TF tidak masuk di sini karena uangnya lewat rekening Klaim TF terpisah, bukan rekening kas perusahaan. Tidak ada data aktivitas investasi atau pendanaan di sistem ini.')));
  } catch (error) { mount(host, errorState(error instanceof Error ? error.message : 'Laporan arus kas tidak dapat dimuat.', () => { void arusKasTab(host, days); })); }
}

async function neracaTab(host: HTMLElement): Promise<void> {
  mount(host, skeleton(3));
  try {
    const { data } = await get<Neraca>('admin/reports?type=neraca');
    mount(host, h('div', { class: 'ce-stack' },
      h('p', { class: 'ce-muted' }, data.note),
      card('Neraca per ' + data.as_of, h('div', { class: 'ce-list' },
        h('div', { class: 'ce-row-between' }, h('strong', null, 'Aset')),
        h('div', { class: 'ce-row-between' }, h('span', null, 'Kas'), h('span', null, rupiah(data.assets.cash))),
        h('div', { class: 'ce-row-between' }, h('span', null, 'Piutang driver'), h('span', null, rupiah(data.assets.receivable_from_drivers))),
        h('div', { class: 'ce-row-between' }, h('strong', null, 'Total aset'), h('strong', null, rupiah(data.assets.total))),
        h('div', { class: 'ce-row-between' }, h('strong', null, 'Kewajiban')),
        h('div', { class: 'ce-row-between' }, h('span', null, 'Utang ke driver'), h('span', null, rupiah(data.liabilities.payable_to_drivers))),
        h('div', { class: 'ce-row-between' }, h('span', null, 'Utang klaim TF'), h('span', null, rupiah(data.liabilities.payable_transfer_claims))),
        h('div', { class: 'ce-row-between' }, h('strong', null, 'Total kewajiban'), h('strong', null, rupiah(data.liabilities.total))),
        h('div', { class: 'ce-row-between' }, h('span', null, 'Laba ditahan (ekuitas)'), h('span', null, rupiah(data.equity.retained_earnings))),
        h('div', { class: 'ce-row-between' }, h('strong', null, 'Selisih belum terekonsiliasi'), h('strong', { class: data.unreconciled_difference === 0 ? undefined : 'ce-money-out' }, rupiah(data.unreconciled_difference))))),
      card('Rekening Klaim TF (pass-through)', data.pass_through_accounts.length
        ? h('div', { class: 'ce-list' }, data.pass_through_accounts.map((row) => h('div', { class: 'ce-row-between' }, h('span', null, row.name), h('strong', null, rupiah(row.balance)))))
        : h('p', { class: 'ce-muted' }, 'Belum ada rekening Klaim TF.'))));
  } catch (error) { mount(host, errorState(error instanceof Error ? error.message : 'Neraca tidak dapat dimuat.', () => { void neracaTab(host); })); }
}

function monthYearPicker(month: number, year: number, onChange: (month: number, year: number) => void): HTMLElement {
  const monthSelect = h('select', { class: 'ce-input', onChange: (e: Event) => onChange(Number((e.target as HTMLSelectElement).value), year) },
    Array.from({ length: 12 }, (_, i) => h('option', { value: String(i + 1), selected: i + 1 === month ? '' : undefined }, String(i + 1).padStart(2, '0'))));
  const yearSelect = h('select', { class: 'ce-input', onChange: (e: Event) => onChange(month, Number((e.target as HTMLSelectElement).value)) },
    Array.from({ length: 6 }, (_, i) => year - 3 + i).map((y) => h('option', { value: String(y), selected: y === year ? '' : undefined }, String(y))));
  return h('div', { class: 'ce-row', style: 'gap: 8px' }, monthSelect, yearSelect);
}

async function pajakTab(host: HTMLElement, month: number, year: number): Promise<void> {
  mount(host, skeleton(3));
  try {
    const { data } = await get<Pajak>('admin/reports/pajak?month=' + month + '&year=' + year);
    const nameInput = h('input', { class: 'ce-input', value: data.company.name, placeholder: 'Nama Wajib Pajak' }) as HTMLInputElement;
    nameInput.addEventListener('blur', () => { const capped = capitalizeWords(nameInput.value); if (capped !== nameInput.value) nameInput.value = capped; });
    const npwpInput = h('input', { class: 'ce-input', value: data.company.npwp ?? '', placeholder: 'NPWP' }) as HTMLInputElement;
    const saveProfile = async () => {
      await put('admin/reports/company-profile', { name: nameInput.value, npwp: npwpInput.value.trim() || null });
      void pajakTab(host, month, year);
    };
    mount(host, h('div', { class: 'ce-stack' },
      card('Peringatan', h('p', null, badge('Estimasi, bukan nasihat pajak resmi', 'danger'), h('br'), 'Dihitung berdasarkan struktur umum SPT Masa PPh Final PP 23/2018 (tarif 0,5% dari peredaran bruto). WAJIB diverifikasi konsultan pajak atau aplikasi Coretax resmi sebelum diunggah/dibayarkan.')),
      card('Profil Wajib Pajak', h('div', { class: 'ce-stack' }, nameInput, npwpInput, h('button', { type: 'button', class: 'ce-btn ce-btn-secondary', onClick: () => { void saveProfile(); } }, 'Simpan profil'))),
      card('Pajak PPh Final UMKM', h('div', { class: 'ce-stack' },
        h('div', { class: 'ce-list' },
          h('div', { class: 'ce-row-between' }, h('span', null, 'Peredaran bruto (komisi + iuran + denda)'), h('strong', null, rupiah(data.gross_turnover))),
          h('div', { class: 'ce-row-between' }, h('span', null, 'Tarif'), h('span', null, (data.rate * 100).toFixed(2) + '%')),
          h('div', { class: 'ce-row-between' }, h('strong', null, 'PPh terutang'), h('strong', null, rupiah(data.tax_due)))),
        h('a', { class: 'ce-btn ce-btn-secondary', href: '/api/v1/admin/reports/pajak/export?month=' + month + '&year=' + year, target: '_blank', rel: 'noopener' }, 'Unduh CSV untuk Coretax')))));
  } catch (error) { mount(host, errorState(error instanceof Error ? error.message : 'Laporan pajak tidak dapat dimuat.', () => { void pajakTab(host, month, year); })); }
}

async function bulananTab(host: HTMLElement): Promise<void> {
  mount(host, skeleton(3));
  try {
    const { data } = await get<RingkasanBulanan>('admin/reports/bulanan?months=12');
    const statusTone: Tone = data.status === 'LABA' ? 'success' : data.status === 'RUGI' ? 'danger' : 'neutral';
    const monthLabel = (point: MonthlyPoint) => String(point.month).padStart(2, '0') + '/' + point.year;
    mount(host, h('div', { class: 'ce-stack' },
      card('Bulan ini (' + monthLabel(data.current) + ')', h('div', { class: 'ce-stack' },
        h('div', { class: 'ce-row-between' }, badge(data.status, statusTone), h('strong', null, rupiah(data.current.net))),
        data.previous && data.delta !== null
          ? h('p', { class: 'ce-muted' }, (data.delta >= 0 ? 'Naik ' : 'Turun ') + rupiah(Math.abs(data.delta)) + (data.delta_percent !== null ? ' (' + Math.abs(data.delta_percent) + '%)' : '') + ' dari bulan lalu (' + rupiah(data.previous.net) + ').')
          : h('p', { class: 'ce-muted' }, 'Belum ada data bulan lalu untuk dibandingkan.'))),
      card('Tren 12 bulan terakhir', barChart(data.series.map((point) => ({ label: monthLabel(point), value: point.net })), { formatValue: rupiah })),
      card('Rincian per bulan', h('div', { class: 'ce-list' }, data.series.map((point) => h('div', { class: 'ce-row-between' }, h('span', null, monthLabel(point)), h('strong', { class: point.net < 0 ? 'ce-money-out' : undefined }, rupiah(point.net))))))));
  } catch (error) { mount(host, errorState(error instanceof Error ? error.message : 'Ringkasan bulanan tidak dapat dimuat.', () => { void bulananTab(host); })); }
}

async function advisorTab(host: HTMLElement): Promise<void> {
  const question = h('textarea', { class: 'ce-input', rows: 3, placeholder: 'mis. Kenapa laba bulan ini turun dibanding bulan lalu?' }) as HTMLTextAreaElement;
  const answer = h('div', { class: 'ce-stack' });
  const ask = button('Tanya', { variant: 'primary', onClick: (_event, target) => {
    if (!question.value.trim()) return;
    void withBusy(target, async () => {
      mount(answer, skeleton(2));
      try {
        const { data } = await post<{ answer: string }>('admin/reports/advisor', { question: question.value.trim() }, { timeoutMs: 45_000 });
        mount(answer, h('p', null, data.answer));
      } catch (error) {
        mount(answer, h('p', { class: 'ce-muted' }, error instanceof Error ? error.message : 'Advisor tidak dapat menjawab saat ini.'));
      }
    });
  } });
  mount(host, h('div', { class: 'ce-stack' },
    card('Advisor AI', h('div', { class: 'ce-stack' }, question, ask, answer)),
    h('p', { class: 'ce-muted' }, 'Jawaban dihasilkan AI dari data laporan bulan berjalan — bukan nasihat keuangan/pajak resmi, selalu verifikasi angka penting sebelum dipakai untuk keputusan.')));
}

type TabId = 'omset' | 'setoran' | 'topup-klaim' | 'performa' | 'laba-rugi' | 'arus-kas' | 'neraca' | 'pajak' | 'bulanan' | 'advisor';
const PERIOD_TABS: TabId[] = ['omset', 'setoran', 'topup-klaim', 'performa', 'laba-rugi', 'arus-kas'];
const TABS: { id: TabId; label: string; render: (host: HTMLElement, days: number) => Promise<void> }[] = [
  { id: 'omset', label: 'Omset & Pendapatan', render: omsetTab },
  { id: 'setoran', label: 'Setoran & Saldo Driver', render: setoranTab },
  { id: 'topup-klaim', label: 'Top-up & Klaim TF', render: topupKlaimTab },
  { id: 'performa', label: 'Performa Driver', render: performaTab },
  { id: 'laba-rugi', label: 'Laba Rugi', render: labaRugiTab },
  { id: 'arus-kas', label: 'Arus Kas', render: arusKasTab },
  { id: 'neraca', label: 'Neraca', render: (host) => neracaTab(host) },
  { id: 'pajak', label: 'Pajak', render: () => Promise.resolve() },
  { id: 'bulanan', label: 'Ringkasan Bulanan', render: (host) => bulananTab(host) },
  { id: 'advisor', label: 'Advisor AI', render: (host) => advisorTab(host) },
];

/** Owner/Finance view of business health: revenue, driver dues/settlement, cash reconciliation, and driver ranking. */
export function renderAdminReports(host: HTMLElement, app: AppContext): void {
  const canAdvise = app.identity.roles.some((grant) => grant.role === 'OWNER' || grant.role === 'FINANCE_ADMIN');
  const visibleTabs = canAdvise ? TABS : TABS.filter((item) => item.id !== 'advisor');
  let activeTab: TabId = visibleTabs[0]!.id;
  let days = 7;
  const now = new Date();
  let month = now.getMonth() + 1;
  let year = now.getFullYear();
  const tabs = h('div', { class: 'ce-tabs', role: 'group', 'aria-label': 'Jenis laporan' });
  const period = h('div', null);
  const panel = h('div', { class: 'ce-stack' });

  const draw = () => {
    mount(tabs, visibleTabs.map((item) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(activeTab === item.id), onClick: () => { activeTab = item.id; draw(); } }, item.label)));
    if (PERIOD_TABS.includes(activeTab)) {
      mount(period, periodPicker(days, (value) => { days = value; draw(); }));
      void visibleTabs.find((item) => item.id === activeTab)!.render(panel, days);
    } else if (activeTab === 'pajak') {
      mount(period, monthYearPicker(month, year, (m, y) => { month = m; year = y; draw(); }));
      void pajakTab(panel, month, year);
    } else {
      mount(period, h('div', null));
      void visibleTabs.find((item) => item.id === activeTab)!.render(panel, days);
    }
  };

  mount(host, h('div', { class: 'ce-stack' }, h('h1', { class: 'ce-page-title' }, 'Laporan'), tabs, period, panel));
  draw();
}
