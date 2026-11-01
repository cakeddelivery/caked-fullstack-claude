import type { AppContext } from '../session.js';
import { downloadFile, get, post, put } from '../ui/api.js';
import { badge, button, capitalizeWords, card, dataTable, errorState, field, openDialog, progressBar, skeleton, toast, withBusy, type Tone } from '../ui/components.js';
import { exportBar } from './report-export.js';
import { renderHub, type HubSection } from './admin-hub.js';
import { kpiCard, kpiGrid } from './admin-kpi.js';
import { trendChart } from './admin-dashboard.js';
import { barChart } from '../ui/chart.js';
import { h, mount } from '../ui/dom.js';
import type { IconName } from '../ui/icons.js';
import { dateOnly, rupiah } from '../ui/format.js';

type Omset = {
  days: number; total: { completed: number; omset: number; commission: number; revenue: number };
  by_category: { driver: { completed: number; omset: number }; marketplace: { completed: number; omset: number } };
  by_payment: { method: string; count: number; amount: number }[];
  trend: { date: string; completed: number; omset: number }[];
};
type SetoranDriver = { driver_id: string; driver_code: string; full_name: string; dues: number; penalty: number; bpjstk: number; reward: number; net: number };
type Setoran = { days: number; drivers: SetoranDriver[]; negative_balance_drivers: { driver_id: string; driver_code: string; full_name: string; balance: number }[] };
type StatusCount = { count: number; amount: number };
type TopupKlaim = { days: number; deposits: Record<string, StatusCount>; claims: Record<string, StatusCount> };
type PerformaDriver = { driver_id: string; driver_code: string; full_name: string; completed: number; omset: number; rating_average: number; rating_count: number };
type Performa = { days: number; drivers: PerformaDriver[] };
type LabaRugiComponent = { key: string; label: string; kind: 'income' | 'expense'; amount: number };
type LabaRugiDetail = { label: string; kind: 'income' | 'expense'; rows: { date: string; reference: string; party: string; description: string; amount: number }[]; total_rows: number; total_amount: number };
type LabaRugi = { days: number; revenue: number; merchant_revenue: number; reward_expense: number; operating_expense: number; net: number; operating_expense_by_category: { category: string; amount: number }[]; components: LabaRugiComponent[] };
type ArusKas = { days: number; operating: { cash_in: { driver_topup: number; other_income?: number }; cash_out: { operating_expense: number }; net: number }; financing?: { capital: number }; reallocation: { reward_to_driver_balance: number; collector_fee_to_driver_balance: number }; net_cash_flow: number };
type Neraca = {
  as_of: string; assets: { cash: number; receivable_from_drivers: number; total: number }; liabilities: { payable_to_drivers: number; payable_transfer_claims: number; total: number };
  equity: { paid_in_capital?: number; retained_earnings: number; total: number }; unreconciled_difference: number; pass_through_accounts: { name: string; balance: number }[]; note: string;
};
type CompanyProfile = { name: string; npwp: string | null };
type Pajak = { month: number; year: number; company: CompanyProfile; gross_turnover: number; rate: number; tax_due: number };
type MonthlyPoint = { year: number; month: number; revenue: number; reward_expense: number; operating_expense: number; net: number };
type RingkasanBulanan = { current: MonthlyPoint; previous: MonthlyPoint | null; delta: number | null; delta_percent: number | null; status: 'LABA' | 'RUGI' | 'IMPAS'; series: MonthlyPoint[] };

const PAYMENT_LABEL: Record<string, string> = { CASH_COD: 'Tunai (COD)', BANK_TRANSFER: 'Transfer', QRIS: 'QRIS' };
const DEPOSIT_LABEL: Record<string, { label: string; tone: Tone }> = { PENDING_REVIEW: { label: 'Menunggu verifikasi', tone: 'warning' }, APPROVED: { label: 'Terverifikasi', tone: 'success' }, REJECTED: { label: 'Ditolak', tone: 'danger' } };
const CLAIM_LABEL: Record<string, { label: string; tone: Tone }> = { SUBMITTED: { label: 'Diajukan', tone: 'warning' }, PAID_OUT: { label: 'Dibayar', tone: 'success' }, REJECTED: { label: 'Ditolak', tone: 'danger' } };


/** Owner, 11 Okt 2026: omset per hari persis (bukan cuma dibaca dari grafik), dan rentang tanggal bebas — bukan
 * cuma pilihan 7/30/90 hari yang selalu berakhir hari ini. Rentang kustom di sini menggantikan pilihan hari
 * global hanya untuk tab ini; mengganti pilihan 7/30/90 hari di luar tab ini mengembalikannya ke situ. */
async function omsetTab(host: HTMLElement, days: number): Promise<void> {
  let custom: { from: string; to: string } | null = null;
  const from = field({ name: 'date_from', label: 'Dari tanggal', type: 'date' });
  const to = field({ name: 'date_to', label: 'Sampai tanggal', type: 'date' });

  async function run(): Promise<void> {
    mount(host, skeleton(3));
    try {
      const query = custom ? 'date_from=' + custom.from + '&date_to=' + custom.to : 'days=' + days;
      const { data } = await get<Omset>('admin/reports?type=omset&' + query);
      const periodLabel = custom ? dateOnly(custom.from) + ' – ' + dateOnly(custom.to) : data.days + ' hari terakhir';
      mount(host, h('div', { class: 'ce-stack' },
        card('Filter tanggal', h('div', { class: 'ce-form' },
          h('div', { class: 'ce-two' }, from.root, to.root),
          h('div', { class: 'ce-row' },
            button('Terapkan rentang', { variant: 'primary', icon: 'check', onClick: () => {
              if (!from.value() || !to.value()) { toast('Isi tanggal dari dan sampai.', 'error'); return; }
              if (from.value() > to.value()) { toast('Tanggal dari harus sebelum atau sama dengan tanggal sampai.', 'error'); return; }
              custom = { from: from.value(), to: to.value() }; void run();
            } }),
            custom ? button('Kembali ke ' + days + ' hari terakhir', { variant: 'ghost', onClick: () => { custom = null; void run(); } }) : null))),
        card('Ringkasan ' + periodLabel, kpiGrid([
          kpiCard('purple', 'check', 'Order selesai', String(data.total.completed), periodLabel),
          kpiCard('mint', 'chart', 'Omset (ongkir + charge)', rupiah(data.total.omset)),
          kpiCard('orange', 'wallet', 'Komisi', rupiah(data.total.commission), 'Dari ongkos kirim'),
          kpiCard('skin', 'package', 'Total nilai order', rupiah(data.total.revenue))])),
        card('Omset per kategori', h('div', { class: 'ce-list' },
          [{ label: 'Driver (Ed Bike/Send/Car)', row: data.by_category.driver }, { label: 'Marketplace (Merchant)', row: data.by_category.marketplace }].map(({ label, row }) =>
            h('div', { class: 'ce-stack' }, h('div', { class: 'ce-row-between' }, h('span', null, label), h('strong', null, row.completed + ' order · ' + rupiah(row.omset))),
              progressBar((row.omset / Math.max(1, data.by_category.driver.omset + data.by_category.marketplace.omset)) * 100, label))))),
        card('Komposisi cara bayar', data.by_payment.length
          ? h('div', { class: 'ce-list' }, data.by_payment.map((row) => h('div', { class: 'ce-stack' }, h('div', { class: 'ce-row-between' }, h('span', null, PAYMENT_LABEL[row.method] ?? row.method), h('strong', null, row.count + ' order · ' + rupiah(row.amount))),
            progressBar((row.amount / Math.max(1, ...data.by_payment.map((item) => item.amount))) * 100, PAYMENT_LABEL[row.method] ?? row.method))))
          : h('p', { class: 'ce-muted' }, 'Belum ada order selesai pada periode ini.')),
        card('Tren order selesai', data.trend.length ? trendChart(data.trend) : h('p', { class: 'ce-muted' }, 'Belum ada data.')),
        card('Rincian per hari', data.trend.length
          ? dataTable([{ label: 'Tanggal', title: true }, { label: 'Order selesai', num: true }, { label: 'Omset', num: true }],
            [...data.trend].reverse().map((row) => [dateOnly(row.date), String(row.completed), rupiah(row.omset)]))
          : h('p', { class: 'ce-muted' }, 'Belum ada data.'))));
    } catch (error) { mount(host, errorState(error instanceof Error ? error.message : 'Laporan omset tidak dapat dimuat.', () => { void run(); })); }
  }
  await run();
}

async function setoranTab(host: HTMLElement, days: number): Promise<void> {
  mount(host, skeleton(3));
  try {
    const { data } = await get<Setoran>('admin/reports?type=setoran&days=' + days);
    mount(host, h('div', { class: 'ce-stack' },
      card('Setoran per driver · ' + data.days + ' hari terakhir', data.drivers.length
        ? dataTable([{ label: 'Driver', title: true }, { label: 'Kode' }, { label: 'Iuran', num: true }, { label: 'Denda', num: true }, { label: 'BPJSTK', num: true }, { label: 'Reward', num: true }, { label: 'Net', num: true }],
          data.drivers.map((row) => [h('strong', null, row.full_name), row.driver_code, rupiah(row.dues), rupiah(row.penalty), rupiah(row.bpjstk), rupiah(row.reward), rupiah(row.net)]))
        : h('p', { class: 'ce-muted' }, 'Belum ada setoran tercatat pada periode ini.')),
      card('Driver bersaldo minus (risiko)', data.negative_balance_drivers.length
        ? dataTable([{ label: 'Driver', title: true }, { label: 'Kode' }, { label: 'Saldo', num: true }],
          data.negative_balance_drivers.map((row) => [h('strong', null, row.full_name), row.driver_code, h('strong', { class: 'ce-money-out' }, rupiah(row.balance))]))
        : h('p', { class: 'ce-muted' }, 'Tidak ada driver bersaldo minus.'))));
  } catch (error) { mount(host, errorState(error instanceof Error ? error.message : 'Laporan setoran tidak dapat dimuat.', () => { void setoranTab(host, days); })); }
}

async function topupKlaimTab(host: HTMLElement, days: number): Promise<void> {
  mount(host, skeleton(3));
  try {
    const { data } = await get<TopupKlaim>('admin/reports?type=topup-klaim&days=' + days);
    let view: 'topup' | 'klaim' = 'topup';
    const body = h('div', { class: 'ce-stack' });
    const tabs = h('div', { class: 'ce-tabs ce-seg', role: 'tablist', 'aria-label': 'Jenis laporan' });
    const table = (labels: Record<string, { label: string; tone: Tone }>, entries: Record<string, StatusCount>) => dataTable(
      [{ label: 'Status', title: true }, { label: 'Jumlah', num: true }, { label: 'Nominal', num: true }],
      Object.entries(entries).map(([status, value]) => [badge(labels[status]?.label ?? status, labels[status]?.tone ?? 'neutral'), String(value.count), rupiah(value.amount)]),
    );
    const draw = (): void => {
      mount(tabs, ([['topup', 'Top-up saldo'], ['klaim', 'Klaim transfer']] as const).map(([value, label]) => h('button', { type: 'button', class: 'ce-tab', role: 'tab', 'aria-selected': String(view === value), 'aria-pressed': String(view === value), onClick: () => { view = value; draw(); } }, label)));
      mount(body, view === 'topup'
        ? card('Top-up saldo · ' + data.days + ' hari terakhir', table(DEPOSIT_LABEL, data.deposits))
        : card('Klaim transfer · ' + data.days + ' hari terakhir', table(CLAIM_LABEL, data.claims)));
    };
    draw();
    mount(host, h('div', { class: 'ce-stack' }, exportBar('topup-klaim', days), tabs, body));
  } catch (error) { mount(host, errorState(error instanceof Error ? error.message : 'Laporan top-up/klaim tidak dapat dimuat.', () => { void topupKlaimTab(host, days); })); }
}

async function performaTab(host: HTMLElement, days: number): Promise<void> {
  mount(host, skeleton(3));
  try {
    const { data } = await get<Performa>('admin/reports?type=performa&days=' + days);
    const peak = Math.max(1, ...data.drivers.map((row) => row.completed));
    mount(host, card('Performa driver · ' + data.days + ' hari terakhir', data.drivers.length
      ? dataTable([{ label: 'Peringkat', title: true }, { label: 'Kode' }, { label: 'Rating' }, { label: 'Order', num: true }, { label: 'Omset', num: true }, { label: 'Dibandingkan driver teratas' }],
        data.drivers.map((row, index) => [
          h('strong', null, (index + 1) + '. ' + row.full_name),
          row.driver_code,
          row.rating_count ? '★ ' + row.rating_average.toFixed(1) + ' (' + row.rating_count + ')' : 'Belum ada rating',
          String(row.completed),
          rupiah(row.omset),
          progressBar((row.completed / peak) * 100, row.full_name + ' ' + row.completed + ' order'),
        ]))
      : h('p', { class: 'ce-muted' }, 'Belum ada driver dengan order selesai pada periode ini.')));
  } catch (error) { mount(host, errorState(error instanceof Error ? error.message : 'Laporan performa tidak dapat dimuat.', () => { void performaTab(host, days); })); }
}

/** Drawer with the individual transactions behind one Laba Rugi line (Owner, 21 Okt 2026: Laba Rugi bisa diklik per komponen). */
async function openComponentDetail(component: LabaRugiComponent, days: number): Promise<void> {
  const body = h('div', { class: 'ce-stack' }, skeleton(3));
  openDialog({ title: component.label, variant: 'drawer', guard: false, body });
  try {
    const { data } = await get<LabaRugiDetail>('admin/reports/laba-rugi/detail?component=' + component.key + '&days=' + days);
    mount(body, h('div', { class: 'ce-stack' },
      h('p', { class: 'ce-muted' }, data.total_rows + ' transaksi · total ' + rupiah(data.total_amount) + ' · ' + days + ' hari terakhir'),
      data.rows.length
        ? dataTable([{ label: 'Tanggal', title: true }, { label: 'Referensi' }, { label: 'Pihak' }, { label: 'Keterangan' }, { label: 'Jumlah', num: true }],
          data.rows.map((row) => [dateOnly(row.date), row.reference, row.party, row.description, rupiah(row.amount)]))
        : h('p', { class: 'ce-muted' }, 'Belum ada transaksi pada periode ini.'),
      data.total_rows > data.rows.length ? h('p', { class: 'ce-muted' }, 'Menampilkan ' + data.rows.length + ' transaksi terbaru dari ' + data.total_rows + '.') : null));
  } catch (error) { mount(body, errorState(error instanceof Error ? error.message : 'Rincian tidak dapat dimuat.')); }
}

async function labaRugiTab(host: HTMLElement, days: number): Promise<void> {
  mount(host, skeleton(3));
  try {
    const { data } = await get<LabaRugi>('admin/reports?type=laba-rugi&days=' + days);
    mount(host, h('div', { class: 'ce-stack' },
      exportBar('laba-rugi', days),
      h('p', { class: 'ce-muted' }, 'Model akuntansi sederhana dari data sistem, bukan pembukuan bersertifikat akuntan.'),
      card('Laba Rugi · ' + data.days + ' hari terakhir', kpiGrid([
        kpiCard('purple', 'chart', 'Pendapatan Driver', rupiah(data.revenue), 'Komisi + iuran + denda'),
        kpiCard('purple', 'shop', 'Pendapatan Marketplace', rupiah(data.merchant_revenue), 'Biaya admin Merchant'),
        kpiCard('orange', 'wallet', 'Biaya reward', rupiah(data.reward_expense)),
        kpiCard('orange', 'file', 'Biaya operasional', rupiah(data.operating_expense)),
        kpiCard('mint', 'gauge', 'Laba bersih', rupiah(data.net))])),
      card('Rincian per komponen', h('div', { class: 'ce-stack' },
        h('p', { class: 'ce-muted' }, 'Ketuk satu baris untuk melihat transaksi di baliknya.'),
        dataTable([{ label: 'Komponen', title: true }, { label: 'Jenis' }, { label: 'Jumlah', num: true }, { label: '' }],
          data.components.map((row) => [h('strong', null, row.label), badge(row.kind === 'income' ? 'Pendapatan' : 'Biaya', row.kind === 'income' ? 'success' : 'warning'), rupiah(row.amount),
            button('Lihat transaksi', { variant: 'ghost', onClick: () => { void openComponentDetail(row, days); } })])))),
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
      exportBar('arus-kas', days),
      card('Arus Kas Operasi · ' + data.days + ' hari terakhir', kpiGrid([
        kpiCard('purple', 'wallet', 'Kas masuk', rupiah(data.operating.cash_in.driver_topup + (data.operating.cash_in.other_income ?? 0)), (data.operating.cash_in.other_income ?? 0) > 0 ? 'Top-up driver + bunga/pendapatan lain' : 'Top-up driver'),
        kpiCard('orange', 'file', 'Kas keluar', rupiah(data.operating.cash_out.operating_expense), 'Biaya operasional'),
        ...((data.financing?.capital ?? 0) > 0 ? [kpiCard('skin', 'wallet', 'Modal masuk', rupiah(data.financing!.capital), 'Pendanaan (menu Pemasukan)')] : []),
        kpiCard('mint', 'chart', 'Arus kas bersih', rupiah(data.net_cash_flow))])),
      card('Pindah ke saldo driver · uang tetap di rekening', [
        h('p', { class: 'ce-muted' }, 'Reward dan biaya collector menambah saldo driver. Uangnya belum keluar dari rekening, tetapi sudah menjadi hak driver dan berkurang dari uang bebas perusahaan. Keduanya sudah dihitung sebagai pengeluaran di Laba Rugi.'),
        kpiGrid([
          kpiCard('orange', 'wallet', 'Reward driver', rupiah(data.reallocation.reward_to_driver_balance), 'Masuk saldo driver'),
          kpiCard('skin', 'wallet', 'Biaya collector', rupiah(data.reallocation.collector_fee_to_driver_balance), 'Masuk saldo driver')])]),
      h('p', { class: 'ce-muted' }, 'Klaim TF tidak masuk di sini karena uangnya lewat rekening Klaim TF terpisah, bukan rekening kas perusahaan. Tidak ada data aktivitas investasi atau pendanaan di sistem ini.')));
  } catch (error) { mount(host, errorState(error instanceof Error ? error.message : 'Laporan arus kas tidak dapat dimuat.', () => { void arusKasTab(host, days); })); }
}

async function neracaTab(host: HTMLElement): Promise<void> {
  mount(host, skeleton(3));
  try {
    const { data } = await get<Neraca>('admin/reports?type=neraca');
    mount(host, h('div', { class: 'ce-stack' },
      exportBar('neraca', 7),
      h('p', { class: 'ce-muted' }, data.note),
      kpiGrid([
        kpiCard('purple', 'chart', 'Total aset', rupiah(data.assets.total)),
        kpiCard('orange', 'file', 'Total kewajiban', rupiah(data.liabilities.total)),
        kpiCard('mint', 'shield', 'Laba ditahan', rupiah(data.equity.retained_earnings)),
        kpiCard('skin', 'alert', 'Selisih belum terekonsiliasi', rupiah(data.unreconciled_difference), data.unreconciled_difference === 0 ? 'Sudah cocok' : 'Perlu dicek')]),
      card('Neraca per ' + data.as_of, h('div', { class: 'ce-list' },
        h('div', { class: 'ce-row-between' }, h('strong', null, 'Aset')),
        h('div', { class: 'ce-row-between' }, h('span', null, 'Kas'), h('span', null, rupiah(data.assets.cash))),
        h('div', { class: 'ce-row-between' }, h('span', null, 'Piutang driver'), h('span', null, rupiah(data.assets.receivable_from_drivers))),
        h('div', { class: 'ce-row-between' }, h('strong', null, 'Total aset'), h('strong', null, rupiah(data.assets.total))),
        h('div', { class: 'ce-row-between' }, h('strong', null, 'Kewajiban')),
        h('div', { class: 'ce-row-between' }, h('span', null, 'Utang ke driver'), h('span', null, rupiah(data.liabilities.payable_to_drivers))),
        h('div', { class: 'ce-row-between' }, h('span', null, 'Utang klaim TF'), h('span', null, rupiah(data.liabilities.payable_transfer_claims))),
        h('div', { class: 'ce-row-between' }, h('strong', null, 'Total kewajiban'), h('strong', null, rupiah(data.liabilities.total))),
        data.equity.paid_in_capital ? h('div', { class: 'ce-row-between' }, h('span', null, 'Modal disetor (ekuitas)'), h('span', null, rupiah(data.equity.paid_in_capital))) : null,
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
  return h('div', { class: 'ce-row' }, monthSelect, yearSelect);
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
        kpiGrid([kpiCard('purple', 'chart', 'Peredaran bruto', rupiah(data.gross_turnover), 'Komisi + iuran + denda'), kpiCard('mint', 'key', 'Tarif', (data.rate * 100).toFixed(2) + '%'), kpiCard('orange', 'wallet', 'PPh terutang', rupiah(data.tax_due))]),
        button('Unduh CSV untuk Coretax', { variant: 'secondary', icon: 'download', onClick: (_event, target) => {
          void withBusy(target, () => downloadFile('admin/reports/pajak/export?month=' + month + '&year=' + year, 'pajak-pph-final-' + year + '-' + String(month).padStart(2, '0') + '.csv'), (error) => toast(error.message, 'error'));
        } })))));
  } catch (error) { mount(host, errorState(error instanceof Error ? error.message : 'Laporan pajak tidak dapat dimuat.', () => { void pajakTab(host, month, year); })); }
}

async function bulananTab(host: HTMLElement): Promise<void> {
  mount(host, skeleton(3));
  try {
    const { data } = await get<RingkasanBulanan>('admin/reports/bulanan?months=12');
    const monthLabel = (point: MonthlyPoint) => String(point.month).padStart(2, '0') + '/' + point.year;
    mount(host, h('div', { class: 'ce-stack' },
      card('Bulan ini (' + monthLabel(data.current) + ')', h('div', { class: 'ce-stack' },
        kpiGrid([kpiCard('purple', 'gauge', 'Laba bersih bulan ini', rupiah(data.current.net), data.status === 'LABA' ? 'Laba' : data.status === 'RUGI' ? 'Rugi' : 'Impas'), kpiCard('mint', 'chart', 'Pendapatan bulan ini', rupiah(data.current.revenue))]),
        data.previous && data.delta !== null
          ? h('p', { class: 'ce-muted' }, (data.delta >= 0 ? 'Naik ' : 'Turun ') + rupiah(Math.abs(data.delta)) + (data.delta_percent !== null ? ' (' + Math.abs(data.delta_percent) + '%)' : '') + ' dari bulan lalu (' + rupiah(data.previous.net) + ').')
          : h('p', { class: 'ce-muted' }, 'Belum ada data bulan lalu untuk dibandingkan.'))),
      card('Tren 12 bulan terakhir', barChart(data.series.map((point) => ({ label: monthLabel(point), value: point.net })), { formatValue: rupiah })),
      card('Rincian per bulan', h('div', { class: 'ce-list' }, data.series.map((point) => h('div', { class: 'ce-row-between' }, h('span', null, monthLabel(point)), h('strong', { class: point.net < 0 ? 'ce-money-out' : undefined }, rupiah(point.net))))))));
  } catch (error) { mount(host, errorState(error instanceof Error ? error.message : 'Ringkasan bulanan tidak dapat dimuat.', () => { void bulananTab(host); })); }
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
  if (delta.change === 0) return 'Sama dengan periode sebelumnya (' + format(delta.previous) + ')';
  return (delta.change > 0 ? 'Naik ' : 'Turun ') + format(Math.abs(delta.change)) + (delta.change_percent !== null ? ' (' + Math.abs(delta.change_percent) + '%)' : '') + ' dari ' + format(delta.previous);
}
const percentText = (value: number | null): string => (value === null ? '—' : String(value).replace('.', ',') + '%');

/** Owner, 25 Okt 2026: one place to read yesterday or last week against the period before, instead of adding up several reports by hand. */
async function ringkasanTab(host: HTMLElement): Promise<void> {
  let mode: 'harian' | 'mingguan' = 'harian';
  let date = '';
  const picker = field({ name: 'date', label: 'Berakhir pada tanggal', type: 'date' });
  const tabs = h('div', { class: 'ce-tabs ce-seg', role: 'group', 'aria-label': 'Jenis ringkasan' });
  const body = h('div', { class: 'ce-stack' });

  async function load(): Promise<void> {
    mount(tabs, (['harian', 'mingguan'] as const).map((value) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(mode === value), onClick: () => { mode = value; void load(); } }, value === 'harian' ? 'Harian' : 'Mingguan (7 hari)')));
    mount(body, skeleton(3));
    try {
      const { data } = await get<Ringkasan>('admin/reports/ringkasan?period=' + mode + (date ? '&date=' + date : ''));
      const c = data.comparison;
      const label = data.from === data.to ? dateOnly(data.from) : dateOnly(data.from) + ' – ' + dateOnly(data.to);
      mount(body,
        card('Periode ' + label, h('div', { class: 'ce-stack' },
          kpiGrid([
            kpiCard('purple', 'package', 'Order selesai', String(c.completed.current), changeNote(c.completed)),
            kpiCard('mint', 'chart', 'Omset', rupiah(c.omset.current), changeNote(c.omset, rupiah)),
            kpiCard('skin', 'wallet', 'Komisi', rupiah(c.commission.current), changeNote(c.commission, rupiah)),
            kpiCard('orange', 'alert', 'Dibatalkan', String(c.cancelled.current), 'Tingkat batal ' + percentText(data.cancel_rate.current) + ' (sebelumnya ' + percentText(data.cancel_rate.previous) + ')'),
          ]),
          h('p', { class: 'ce-muted' }, 'Dibandingkan dengan ' + (data.previous_from === data.previous_to ? dateOnly(data.previous_from) : dateOnly(data.previous_from) + ' – ' + dateOnly(data.previous_to)) + '.'))),
        card('Rincian', dataTable([{ label: 'Ukuran', title: true }, { label: 'Periode ini', num: true }, { label: 'Sebelumnya', num: true }, { label: 'Perubahan', num: true }], [
          ['Order masuk', c.orders_created, String], ['Order selesai', c.completed, String], ['Rata-rata omset per order', c.average_per_order, rupiah], ['Driver yang menyelesaikan order', c.active_drivers, String],
          ['Pelanggan baru', c.new_customers, String], ['Keluhan pelanggan', c.complaints, String], ['Potongan reward gratis ongkir', c.reward_discount, rupiah],
        ].map(([name, delta, format]) => {
          const d = delta as Delta; const f = format as (value: number) => string;
          return [String(name), f(d.current), f(d.previous), d.change === 0 ? '—' : (d.change > 0 ? '+' : '−') + f(Math.abs(d.change)) + (d.change_percent !== null ? ' (' + Math.abs(d.change_percent) + '%)' : '')];
        }).concat([['Rating driver (rata-rata)', data.rating.current === null ? '—' : data.rating.current.toFixed(1) + ' dari ' + data.rating.count + ' ulasan', data.rating.previous === null ? '—' : data.rating.previous.toFixed(1), '—']]))),
        card(mode === 'harian' ? 'Order selesai 7 hari terakhir' : 'Order selesai 8 minggu terakhir', h('div', { class: 'ce-stack' }, (() => {
          const peak = Math.max(1, ...data.series.map((point) => point.completed));
          return data.series.map((point) => { const text = (mode === 'harian' ? dateOnly(point.from) : dateOnly(point.from) + ' – ' + dateOnly(point.to)) + ' · ' + point.completed + ' order · ' + rupiah(point.omset); return h('div', null, h('small', null, text), progressBar(Math.round((point.completed / peak) * 100), text)); });
        })())),
        card('Layanan', data.services.length ? dataTable([{ label: 'Layanan', title: true }, { label: 'Order', num: true }, { label: 'Omset', num: true }], data.services.map((row) => [row.name, String(row.total), rupiah(row.omset)])) : h('p', { class: 'ce-muted' }, 'Belum ada order selesai pada periode ini.')),
        card('Driver teratas', data.top_drivers.length ? dataTable([{ label: 'Driver', title: true }, { label: 'Order', num: true }, { label: 'Omset', num: true }], data.top_drivers.map((row) => [row.name + ' (' + row.code + ')', String(row.total), rupiah(row.omset)])) : h('p', { class: 'ce-muted' }, 'Belum ada order selesai pada periode ini.')));
    } catch (error) { mount(body, errorState(error instanceof Error ? error.message : 'Ringkasan tidak dapat dimuat.', () => { void load(); })); }
  }
  picker.input.addEventListener('change', () => { date = picker.value(); void load(); });
  mount(host, h('div', { class: 'ce-stack' }, h('div', { class: 'ce-toolbar' }, tabs, picker.root), body));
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
      data.program ? h('p', { class: 'ce-muted' }, data.program.name + ': ' + data.program.min_orders + ' order dalam ' + data.program.window_days + ' hari memberi potongan ' + data.program.reward_percent + '% dari ongkir' + (data.program.validity_days ? ', berlaku ' + data.program.validity_days + ' hari' : '') + '. Periode ' + data.days + ' hari terakhir.') : h('p', { class: 'ce-muted' }, 'Program reward gratis ongkir sedang tidak aktif.'),
      kpiGrid([
        kpiCard('purple', 'file', 'Invoice dibuka', percentText(data.invoices.open_rate), data.invoices.opened + ' dari ' + data.invoices.sent + ' invoice · ' + data.invoices.visits + ' kunjungan'),
        kpiCard('mint', 'star', 'Reward didapat', String(r.earned), rupiah(r.earned_amount)),
        kpiCard('skin', 'check', 'Reward diklaim', percentText(r.claim_rate), r.claimed + ' diklaim' + (r.average_hours_to_claim === null ? '' : ' · rata-rata ' + r.average_hours_to_claim + ' jam setelah didapat')),
        kpiCard('orange', 'wallet', 'Potongan terpakai', rupiah(r.redeemed_amount), r.redeemed + ' order memakai reward'),
      ]),
      card('Kewajiban saat ini', h('dl', { class: 'ce-kv' },
        h('div', null, h('dt', null, 'Reward belum diklaim pelanggan'), h('dd', null, data.outstanding.available.total + ' reward · ' + rupiah(data.outstanding.available.amount))),
        h('div', null, h('dt', null, 'Sudah diklaim, menunggu dipakai di order berikutnya'), h('dd', null, data.outstanding.claimed_waiting_order.total + ' reward · ' + rupiah(data.outstanding.claimed_waiting_order.amount))),
        h('div', null, h('dt', null, 'Kedaluwarsa pada periode ini'), h('dd', null, r.expired + ' reward · ' + rupiah(r.expired_amount))))),
      card('Per minggu', dataTable([{ label: 'Minggu', title: true }, { label: 'Didapat', num: true }, { label: 'Diklaim', num: true }, { label: 'Dipakai', num: true }, { label: 'Potongan', num: true }],
        data.weekly.map((week) => [dateOnly(week.from) + ' – ' + dateOnly(week.to), String(week.earned), String(week.claimed), String(week.redeemed), rupiah(week.discount)]))),
      data.program ? card('Pelanggan menuju reward', nearest.length
        ? h('div', { class: 'ce-stack' }, h('p', { class: 'ce-muted' }, 'Pelanggan yang tinggal 2 order lagi atau kurang dari reward. Cocok untuk diingatkan lewat promo atau kabar dari admin.'),
          dataTable([{ label: 'Order siklus ini', title: true }, { label: 'Pelanggan', num: true }, { label: 'Kurang', num: true }], nearest.map((row) => [row.orders + ' dari ' + data.program!.min_orders, String(row.customers), row.orders >= data.program!.min_orders ? '0' : String(data.program!.min_orders - row.orders) + ' order'])))
        : h('p', { class: 'ce-muted' }, 'Belum ada pelanggan yang mendekati reward.')) : null));
  } catch (error) { mount(host, errorState(error instanceof Error ? error.message : 'Statistik reward tidak dapat dimuat.', () => { void rewardTab(host, days); })); }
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

/** Owner/Finance view of business health, grouped by what the reader wants to know: how the business does, the money, and tax/analysis. */
/** The sections of the Laporan hub as sidebar submenus (ids and labels match the sections below; the smoke test checks that). */
export function reportSectionLinks(app: AppContext): { id: string; label: string; icon: IconName }[] {
  const canAdvise = app.identity.roles.some((grant) => grant.role === 'OWNER' || grant.role === 'FINANCE_ADMIN');
  return [
    { id: 'omset', label: 'Omset dan pendapatan', icon: 'chart' }, { id: 'performa', label: 'Performa driver', icon: 'star' },
    { id: 'ringkasan', label: 'Ringkasan harian dan mingguan', icon: 'gauge' }, { id: 'reward', label: 'Statistik reward gratis ongkir', icon: 'star' },
    { id: 'bulanan', label: 'Ringkasan bulanan', icon: 'gauge' }, { id: 'setoran', label: 'Setoran dan saldo driver', icon: 'bike' },
    { id: 'topup-klaim', label: 'Top-up dan klaim transfer', icon: 'upload' }, { id: 'laba-rugi', label: 'Laba rugi', icon: 'file' },
    { id: 'arus-kas', label: 'Arus kas', icon: 'wallet' }, { id: 'neraca', label: 'Neraca', icon: 'shield' }, { id: 'pajak', label: 'Pajak', icon: 'key' },
    ...(canAdvise ? [{ id: 'advisor', label: 'Advisor AI', icon: 'star' as IconName }] : []),
  ];
}

export function renderAdminReports(host: HTMLElement, app: AppContext): void {
  const canAdvise = app.identity.roles.some((grant) => grant.role === 'OWNER' || grant.role === 'FINANCE_ADMIN');
  let days = 7;
  const now = new Date();
  let month = now.getMonth() + 1;
  let year = now.getFullYear();
  let hub: { select: (id: string) => void; refresh: () => void } | null = null;

  const period = (run: (panel: HTMLElement, days: number) => Promise<void>) => async (panel: HTMLElement) => { await run(panel, days); };
  const sections: HubSection[] = [
    // Owner, 11 Okt 2026: "Keuangan" di sini dulu bentrok nama dengan halaman "Keuangan" terpisah (sekarang
    // "Verifikasi & Saldo") dan dengan nama grup sidebar — tiga arti beda, satu kata. Dipecah: Pembukuan untuk
    // laporan akuntansi formal, sisanya (ringkasan operasional) gabung ke Bisnis bersama Omset/Performa/Bulanan.
    { id: 'omset', label: 'Omset dan pendapatan', group: 'Bisnis', icon: 'chart', render: period(omsetTab) },
    { id: 'performa', label: 'Performa driver', group: 'Bisnis', icon: 'star', render: period(performaTab) },
    { id: 'ringkasan', label: 'Ringkasan harian dan mingguan', group: 'Bisnis', icon: 'gauge', render: (panel) => ringkasanTab(panel) },
    { id: 'reward', label: 'Statistik reward gratis ongkir', group: 'Bisnis', icon: 'star', render: period(rewardTab) },
    { id: 'bulanan', label: 'Ringkasan bulanan', group: 'Bisnis', icon: 'gauge', render: (panel) => bulananTab(panel) },
    { id: 'setoran', label: 'Setoran dan saldo driver', group: 'Bisnis', icon: 'bike', render: period(setoranTab) },
    { id: 'topup-klaim', label: 'Top-up dan klaim transfer', group: 'Bisnis', icon: 'upload', render: period(topupKlaimTab) },
    { id: 'laba-rugi', label: 'Laba rugi', group: 'Pembukuan', icon: 'file', render: period(labaRugiTab) },
    { id: 'arus-kas', label: 'Arus kas', group: 'Pembukuan', icon: 'wallet', render: period(arusKasTab) },
    { id: 'neraca', label: 'Neraca', group: 'Pembukuan', icon: 'shield', render: (panel) => neracaTab(panel) },
    { id: 'pajak', label: 'Pajak', group: 'Pajak dan analisis', icon: 'key', render: async (panel) => {
      const body = h('div', { class: 'ce-stack' });
      const redraw = (): void => { mount(panel, monthYearPicker(month, year, (m, y) => { month = m; year = y; redraw(); }), body); void pajakTab(body, month, year); };
      redraw();
    } },
    ...(canAdvise ? [{ id: 'advisor', label: 'Advisor AI', group: 'Pajak dan analisis', icon: 'star' as const, render: (panel: HTMLElement) => advisorTab(panel) }] : []),
  ];

  const pills = h('div', { class: 'ce-pills', role: 'group', 'aria-label': 'Periode laporan' });
  const paintPills = () => mount(pills, ([7, 30, 90] as const).map((value) => h('button', { type: 'button', class: 'ce-pill', 'aria-pressed': String(days === value), onClick: () => { days = value; paintPills(); hub?.refresh(); } }, value + ' hari')));
  paintPills();

  const kpis = async (): Promise<HTMLElement | null> => {
    const [{ data: omset }, { data: profit }] = await Promise.all([get<Omset>('admin/reports?type=omset&days=' + days), get<LabaRugi>('admin/reports?type=laba-rugi&days=' + days)]);
    return kpiGrid([
      kpiCard('purple', 'package', 'Order selesai', String(omset.total.completed), days + ' hari terakhir', () => { window.location.hash = '/order'; }),
      kpiCard('mint', 'chart', 'Omset (ongkir + charge)', rupiah(omset.total.omset), 'Nilai order ' + rupiah(omset.total.revenue), () => hub?.select('omset')),
      kpiCard('orange', 'wallet', 'Komisi', rupiah(omset.total.commission), 'Dari ongkos kirim', () => hub?.select('omset')),
      kpiCard('skin', 'gauge', 'Laba bersih', rupiah(profit.net), 'Pendapatan dikurangi biaya', () => hub?.select('laba-rugi')),
    ]);
  };
  hub = renderHub(host, { title: 'Laporan', subtitle: 'Kondisi bisnis, keuangan, dan pajak Cak Ed. Periode berlaku untuk laporan berperiode.', sections, toolbar: pills, kpis, phoneMenu: { path: '/menu/laporan', label: 'Laporan' }, inSidebar: true });
}
