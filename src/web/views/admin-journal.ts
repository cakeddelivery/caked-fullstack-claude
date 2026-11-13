import { get } from '../ui/api.js';
import { badge, button, card, errorState, field, openDialog, skeleton, toast } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { dateOnly, rupiah } from '../ui/format.js';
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

async function openLedger(account: Account): Promise<void> {
  const body = h('div', { class: 'ce-stack' }, skeleton(3));
  openDialog({ title: account.code + ' ' + account.name, variant: 'drawer', guard: false, body });
  try {
    const { data } = await get<Ledger>('admin/accounting/ledger/' + account.code + '?date_from=' + period.from + '&date_to=' + period.to);
    mount(body, h('div', { class: 'ce-stack' },
      h('p', { class: 'ce-muted' }, 'Buku Besar ' + dateOnly(period.from) + ' – ' + dateOnly(period.to) + ' · Saldo Awal ' + rupiah(data.opening) + ' · Saldo Akhir ' + rupiah(data.closing)),
      data.rows.length
        ? h('div', { class: 'ce-list' }, data.rows.slice().reverse().map((row) => h('div', { class: 'ce-list-item' },
          h('div', null, h('strong', null, row.description), h('small', { class: 'ce-muted' }, dateOnly(row.date) + ' · Saldo ' + rupiah(row.balance))),
          h('strong', { class: row.credit ? 'ce-money-out' : undefined }, (row.debit ? 'D ' + rupiah(row.debit) : 'K ' + rupiah(row.credit))))))
        : h('p', { class: 'ce-muted' }, 'Tidak Ada Transaksi Di Akun Ini Pada Periode Ini.')));
  } catch (error) { mount(body, errorState(error instanceof Error ? error.message : 'Buku Besar Tidak Dapat Dimuat.')); }
}

/**
 * Jurnal Dan Buku Besar (audit A3, PR 4): debit-kredit entries generated from every transaction the app records,
 * the trial balance (Neraca Saldo), and one account's ledger on tap. Read-only.
 */
export async function journalTab(host: HTMLElement): Promise<void> {
  mount(host, skeleton(3));
  const rerun = () => { void journalTab(host); };
  const from = field({ name: 'date_from', label: 'Dari Tanggal', type: 'date', value: period.from });
  const to = field({ name: 'date_to', label: 'Sampai Tanggal', type: 'date', value: period.to });
  const bar = card('Periode', h('div', { class: 'ce-form' },
    h('div', { class: 'ce-row' },
      button('Bulan Ini', { variant: 'ghost', onClick: () => { period = monthOf(0); rerun(); } }),
      button('Bulan Lalu', { variant: 'ghost', onClick: () => { period = monthOf(-1); rerun(); } })),
    h('div', { class: 'ce-two' }, from.root, to.root),
    button('Terapkan Rentang', { variant: 'primary', icon: 'check', onClick: () => {
      if (!from.value() || !to.value() || from.value() > to.value()) { toast('Isi Tanggal Dari Dan Sampai Dengan Benar.', 'error'); return; }
      period = { from: from.value(), to: to.value() }; rerun();
    } })));
  try {
    const query = '?date_from=' + period.from + '&date_to=' + period.to;
    const [{ data: trial }, { data: journal }] = await Promise.all([get<Trial>('admin/accounting/trial-balance' + query), get<Journal>('admin/accounting/journal' + query)]);
    const used = trial.accounts.filter((row) => row.opening || row.debit || row.credit || row.closing);
    const nameOf = (code: string) => trial.accounts.find((row) => row.code === code)?.name ?? code;
    mount(host, h('div', { class: 'ce-stack' },
      bar,
      h('p', { class: 'ce-muted' }, 'Jurnal Dibuat Otomatis Dari Semua Transaksi Di Aplikasi (Saldo Driver, Rekening, Pengeluaran, Pemasukan, Gaji, Order Marketplace), Jadi Debit Dan Kredit Selalu Sama. Ketuk Satu Akun Untuk Melihat Buku Besarnya.'),
      kpiGrid([
        kpiCard('purple', 'chart', 'Total Debit', rupiah(trial.totals.debit)),
        kpiCard('orange', 'file', 'Total Kredit', rupiah(trial.totals.credit)),
        kpiCard('mint', 'shield', 'Status', trial.totals.balanced ? 'Seimbang' : 'Tidak Seimbang', 'Laba Periode ' + rupiah(trial.profit_and_loss.net_income))]),
      card('Neraca Saldo · ' + dateOnly(trial.period.from) + ' – ' + dateOnly(trial.period.to), used.length
        ? h('div', { class: 'ce-list' }, used.map((row) => h('div', { class: 'ce-list-item' },
          h('div', null, h('strong', null, row.code + ' ' + row.name), h('small', { class: 'ce-muted' }, TYPE_LABEL[row.type] + ' · Debit ' + rupiah(row.debit) + ' · Kredit ' + rupiah(row.credit))),
          h('div', { class: 'ce-row' }, h('strong', null, rupiah(row.closing)), button('Buku Besar', { variant: 'ghost', size: 'sm', onClick: () => { void openLedger(row); } })))))
        : h('p', { class: 'ce-muted' }, 'Belum Ada Transaksi Pada Periode Ini.')),
      card('Jurnal Umum', h('div', { class: 'ce-stack' },
        journal.total_entries > journal.entries.length ? h('p', { class: 'ce-muted' }, 'Menampilkan ' + journal.entries.length + ' Jurnal Terbaru Dari ' + journal.total_entries + '. Persempit Rentang Tanggal Untuk Melihat Semuanya.') : null,
        journal.entries.length
          ? h('div', { class: 'ce-list' }, journal.entries.map((entry) => h('div', { class: 'ce-list-item' },
            h('div', null, h('strong', null, entry.description), h('small', { class: 'ce-muted' }, dateOnly(entry.date)),
              ...entry.lines.map((line) => h('small', { class: 'ce-block' }, (line.debit ? 'D ' : '    K ') + line.account + ' ' + nameOf(line.account) + ' · ' + rupiah(line.debit || line.credit)))),
            badge(entry.source.replace(/_/g, ' '), 'neutral'))))
          : h('p', { class: 'ce-muted' }, 'Belum Ada Jurnal Pada Periode Ini.')))));
  } catch (error) { mount(host, h('div', { class: 'ce-stack' }, bar, errorState(error instanceof Error ? error.message : 'Jurnal Tidak Dapat Dimuat.', rerun))); }
}
