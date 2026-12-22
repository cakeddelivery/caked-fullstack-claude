import { get } from '../ui/api.js';
import { badge, card, errorState, openDialog, skeleton } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { dateOnly, rupiah } from '../ui/format.js';
import { rangePicker } from '../ui/range-picker.js';
import { kpiCard, kpiGrid } from './admin-kpi.js';

type Line = { account: string; debit: number; credit: number };
type Entry = { date: string; source: string; description: string; lines: Line[] };
type Account = { code: string; name: string; type: string };
type TrialRow = Account & { opening: number; debit: number; credit: number; closing: number };
type Trial = { period: { from: string; to: string }; accounts: TrialRow[]; totals: { debit: number; credit: number; balanced: boolean }; profit_and_loss: { income: number; expense: number; net_income: number } };
type Journal = { period: { from: string; to: string }; entries: Entry[]; total_entries: number; totals: { debit: number; credit: number; balanced: boolean } };
type Ledger = { account: Account; opening: number; closing: number; rows: { date: string; description: string; debit: number; credit: number; balance: number }[] };

const TYPE_LABEL: Record<string, string> = { ASSET: 'Aset', LIABILITY: 'Kewajiban', EQUITY: 'Ekuitas', INCOME: 'Pendapatan', EXPENSE: 'Beban' };

const monthOf = (offset: number): { from: string; to: string } => {
  const today = new Date(Date.now() + 7 * 3_600_000); // WIB
  const first = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + offset, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0));
  return { from: first.toISOString().slice(0, 10), to: last.toISOString().slice(0, 10) };
};

let period = monthOf(0);
let showAll = false;

async function openLedger(account: Account): Promise<void> {
  const body = h('div', { class: 'ce-stack ce-ledger' }, skeleton(3));
  openDialog({ title: account.code + ' ' + account.name, variant: 'drawer', guard: false, body });
  try {
    const { data } = await get<Ledger>('admin/accounting/ledger/' + account.code + '?date_from=' + period.from + '&date_to=' + period.to);
    mount(body, h('div', { class: 'ce-stack ce-ledger' },
      h('p', { class: 'ce-muted ce-keep' }, 'Buku Besar ' + dateOnly(period.from) + ' – ' + dateOnly(period.to) + ' · Saldo Awal ' + rupiah(data.opening) + ' · Saldo Akhir ' + rupiah(data.closing)),
      data.rows.length
        ? h('div', { class: 'ce-list' }, data.rows.slice().reverse().map((row) => h('div', { class: 'ce-list-item' },
          h('div', null, h('strong', null, row.description), h('small', { class: 'ce-muted' }, dateOnly(row.date) + ' · Saldo ' + rupiah(row.balance))),
          h('strong', { class: row.credit ? 'ce-money-out' : undefined }, (row.debit ? 'D ' + rupiah(row.debit) : 'K ' + rupiah(row.credit))))))
        : h('p', { class: 'ce-muted ce-keep' }, 'Tidak Ada Transaksi Di Akun Ini Pada Periode Ini.')));
  } catch (error) { mount(body, errorState(error instanceof Error ? error.message : 'Buku Besar Tidak Dapat Dimuat.')); }
}

/**
 * Jurnal Dan Buku Besar (audit A3, PR 4): debit-kredit entries generated from every transaction the app records,
 * the trial balance (Neraca Saldo), and one account's ledger on tap. Read-only.
 */
export async function journalTab(host: HTMLElement): Promise<void> {
  mount(host, skeleton(3));
  const rerun = () => { void journalTab(host); };
  const same = (range: { from: string; to: string }): boolean => period.from === range.from && period.to === range.to;
  const picker = rangePicker({ label: 'Rentang Tanggal Jurnal', value: { ...period }, onChange: (range) => { if (range) { period = range; rerun(); } } });
  const bar = h('div', { class: 'ce-periodbar' }, h('div', { class: 'ce-pqs ce-pqs-two', role: 'group', 'aria-label': 'Periode' },
    ([['Bulan Ini', monthOf(0)], ['Bulan Lalu', monthOf(-1)]] as const).map(([label, range]) => h('button', { type: 'button', class: 'ce-pq', 'aria-pressed': String(same(range)), onClick: () => { period = range; rerun(); } }, label))), picker.root);
  try {
    const query = '?date_from=' + period.from + '&date_to=' + period.to;
    const [{ data: trial }, { data: journal }] = await Promise.all([get<Trial>('admin/accounting/trial-balance' + query), get<Journal>('admin/accounting/journal' + query)]);
    const used = trial.accounts.filter((row) => showAll || row.opening || row.debit || row.credit || row.closing);
    const nameOf = (code: string) => trial.accounts.find((row) => row.code === code)?.name ?? code;
    mount(host, h('div', { class: 'ce-stack' },
      bar,
      h('p', { class: 'ce-muted ce-desc-hide' }, 'Jurnal Dibuat Otomatis Dari Semua Transaksi Di Aplikasi (Saldo Driver, Rekening, Pengeluaran, Pemasukan, Gaji, Order Marketplace), Jadi Debit Dan Kredit Selalu Sama. Ketuk Satu Akun Untuk Melihat Buku Besarnya.'),
      kpiGrid([
        kpiCard('purple', 'chart', 'Total Debit', rupiah(trial.totals.debit)),
        kpiCard('orange', 'file', 'Total Kredit', rupiah(trial.totals.credit)),
        kpiCard('mint', 'shield', 'Status', trial.totals.balanced ? 'Seimbang' : 'Tidak Seimbang', 'Laba Periode ' + rupiah(trial.profit_and_loss.net_income))]),
      card('Neraca Saldo · ' + dateOnly(trial.period.from) + ' – ' + dateOnly(trial.period.to), h('div', { class: 'ce-stack' },
        h('button', { type: 'button', class: 'ce-pq', 'aria-pressed': String(showAll), onClick: () => { showAll = !showAll; rerun(); } }, showAll ? 'Hanya Akun Yang Ada Transaksi' : 'Tampilkan Semua Akun (' + trial.accounts.length + ')'),
        used.length
          ? h('div', { class: 'ce-list' }, used.map((row) => h('button', { type: 'button', class: 'ce-list-item ce-tappable-row ce-account-row', 'aria-label': 'Buku Besar ' + row.code + ' ' + row.name, onClick: () => { void openLedger(row); } },
            h('div', null, h('strong', null, row.code + ' ' + row.name), h('small', { class: 'ce-muted' }, TYPE_LABEL[row.type] + ' · D ' + rupiah(row.debit) + ' · K ' + rupiah(row.credit))),
            h('span', { class: 'ce-acct-amount' }, rupiah(row.closing)))))
          : h('p', { class: 'ce-muted ce-keep' }, 'Belum Ada Transaksi Pada Periode Ini.'))),
      card('Jurnal Umum', h('div', { class: 'ce-stack' },
        journal.total_entries > journal.entries.length ? h('p', { class: 'ce-muted ce-keep' }, 'Menampilkan ' + journal.entries.length + ' Jurnal Terbaru Dari ' + journal.total_entries + '. Persempit Rentang Tanggal Untuk Melihat Semuanya.') : null,
        journal.entries.length
          ? h('div', { class: 'ce-list' }, journal.entries.map((entry) => h('div', { class: 'ce-list-item' },
            h('div', null, h('strong', null, entry.description), h('small', { class: 'ce-muted' }, dateOnly(entry.date)),
              ...entry.lines.map((line) => h('small', { class: 'ce-block' }, (line.debit ? 'D ' : '    K ') + line.account + ' ' + nameOf(line.account) + ' · ' + rupiah(line.debit || line.credit)))),
            badge(entry.source.replace(/_/g, ' '), 'neutral'))))
          : h('p', { class: 'ce-muted ce-keep' }, 'Belum Ada Jurnal Pada Periode Ini.')))));
  } catch (error) { mount(host, h('div', { class: 'ce-stack' }, bar, errorState(error instanceof Error ? error.message : 'Jurnal Tidak Dapat Dimuat.', rerun))); }
}
