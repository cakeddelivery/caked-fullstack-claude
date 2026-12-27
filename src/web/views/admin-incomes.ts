import { ApiError, get, post } from '../ui/api.js';
import { badge, button, dataTable, emptyState, errorState, field, formDialog, hubHead, skeleton } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { rupiah } from '../ui/format.js';
import type { DateRange } from '../ui/period-filter.js';

type Income = { id: string; kind: string; amount: number; income_date: string; description: string | null; created_by: string | null; created_at: string; voided: boolean; void_reason: string | null };

const KIND_LABEL: Record<string, string> = { MODAL: 'Modal', BUNGA_BANK: 'Bunga Bank', LAIN: 'Pendapatan Lain', IKLAN_BANNER: 'Iklan Banner' };

const shortDate = (date: string): string => new Date(date + 'T12:00:00+07:00').toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Jakarta' });

/**
 * Pemasukan (Owner, 1 Nov 2026): money that comes in outside the order flow, recorded by hand. Modal is equity (Arus Kas pendanaan,
 * Neraca modal disetor); Bunga bank and Pendapatan lain are income in Laba Rugi. The form opens in a drawer, a wrong entry is VOID-ed.
 */
export function renderAdminIncomes(host: HTMLElement, options: { period?: DateRange | null; onChange?: () => void } = {}): void {
  const query = options.period ? 'limit=200&since=' + options.period.from + '&until=' + options.period.to : 'limit=100';
  const changed = async (): Promise<void> => { options.onChange?.(); await load(); };
  const list = h('div', { class: 'ce-stack' });

  function addIncome(): void {
    const kind = field({ name: 'kind', label: 'Jenis Pemasukan', required: true, options: Object.entries(KIND_LABEL).map(([value, label]) => ({ value, label })), hint: 'Modal Masuk Ke Ekuitas (Bukan Laba). Bunga Bank Dan Pendapatan Lain Masuk Laba Rugi.' });
    const amount = field({ name: 'amount', label: 'Nominal (Rp)', type: 'number', required: true, min: 1 });
    const date = field({ name: 'income_date', label: 'Tanggal', type: 'date', required: true, value: new Date().toISOString().slice(0, 10) });
    const description = field({ name: 'description', label: 'Deskripsi (Opsional)', multiline: true, capitalize: true });
    formDialog({ title: 'Catat Pemasukan Baru', fields: [kind, amount, date, description], submitLabel: 'Simpan Pemasukan', successMessage: 'Pemasukan Tersimpan.', variant: 'drawer',
      onSubmit: async () => {
        const value = Number(amount.value());
        if (!kind.value() || !value || value <= 0 || !date.value()) throw new ApiError('Lengkapi Jenis, Nominal, Dan Tanggal.', 422, 'VALIDATION');
        await post('admin/incomes', { kind: kind.value(), amount: value, income_date: date.value(), description: description.value() || undefined });
        await changed();
      } });
  }

  function voidIncome(row: Income): void {
    const reason = field({ name: 'reason', label: 'Alasan Pembatalan', required: true, multiline: true, minlength: 3, maxlength: 300, capitalize: true, hint: 'Tercatat Permanen Di Riwayat. Saldo Rekening Dikurangi Otomatis.' });
    formDialog({ title: 'Batalkan Pemasukan', fields: [reason], submitLabel: 'Batalkan Pemasukan', successMessage: 'Pemasukan Dibatalkan (VOID).', variant: 'drawer',
      intro: 'Pemasukan "' + (KIND_LABEL[row.kind] ?? row.kind) + '" ' + rupiah(row.amount) + ' Akan Dibatalkan. Data Tetap Tersimpan, Tidak Dihitung Di Laporan, Dan Tidak Bisa Dibatalkan Kembali.',
      onSubmit: async () => { await post('admin/incomes/' + row.id + '/void', { reason: reason.value() }); await changed(); } });
  }

  async function load(): Promise<void> {
    mount(list, skeleton(3));
    try {
      const { data } = await get<Income[]>('admin/incomes?' + query);
      if (!data.length) { mount(list, options.period ? emptyState('upload', 'Tidak Ada Pemasukan', 'Tidak Ada Pemasukan Pada Periode Ini.') : emptyState('upload', 'Belum Ada Pemasukan', 'Catat Modal, Bunga Bank, Atau Pendapatan Lain Agar Saldo Rekening Dan Laporan Lengkap.', button('Catat Pemasukan', { variant: 'primary', icon: 'plus', onClick: addIncome }))); return; }
      mount(list, dataTable(
        [{ label: 'Jenis', title: true }, { label: 'Tanggal' }, { label: 'Deskripsi' }, { label: 'Nominal', num: true }, { label: 'Status' }, { label: 'Dicatat Oleh' }, { label: 'Aksi', action: true }],
        data.map((row) => [
          h('strong', null, KIND_LABEL[row.kind] ?? row.kind),
          shortDate(row.income_date),
          row.voided ? h('div', null, row.description ?? '—', h('small', { class: 'ce-hint ce-block' }, 'Alasan: ' + (row.void_reason ?? '—'))) : (row.description ?? '—'),
          h('span', { class: row.voided ? 'ce-money-out' : undefined }, rupiah(row.amount)),
          row.voided ? badge('Dibatalkan (VOID)', 'neutral') : badge('Tercatat', 'success'),
          row.created_by ?? '—',
          row.voided ? '—' : button('Batalkan', { size: 'sm', variant: 'danger', onClick: () => voidIncome(row) }),
        ]),
      ));
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Data Tidak Dapat Dimuat.', () => { void load(); })); }
  }

  mount(host, h('div', { class: 'ce-stack' },
    hubHead('Catat Manual Modal, Bunga Bank, Dan Pendapatan Lain Di Luar Order. Masuk Ke Saldo Rekening Dan Laporan Laba Rugi, Arus Kas, Dan Neraca.', button('Catat Pemasukan', { variant: 'primary', icon: 'plus', onClick: addIncome })),
    list));
  void load();
}
