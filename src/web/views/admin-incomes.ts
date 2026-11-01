import { ApiError, get, post } from '../ui/api.js';
import { badge, button, dataTable, emptyState, errorState, field, formDialog, pageHead, skeleton } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { rupiah } from '../ui/format.js';

type Income = { id: string; kind: string; amount: number; income_date: string; description: string | null; created_by: string | null; created_at: string; voided: boolean; void_reason: string | null };

const KIND_LABEL: Record<string, string> = { MODAL: 'Modal', BUNGA_BANK: 'Bunga bank', LAIN: 'Pendapatan lain' };

const shortDate = (date: string): string => new Date(date + 'T12:00:00+07:00').toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Jakarta' });

/**
 * Pemasukan (Owner, 1 Nov 2026): money that comes in outside the order flow, recorded by hand. Modal is equity (Arus Kas pendanaan,
 * Neraca modal disetor); Bunga bank and Pendapatan lain are income in Laba Rugi. The form opens in a drawer, a wrong entry is VOID-ed.
 */
export function renderAdminIncomes(host: HTMLElement): void {
  const list = h('div', { class: 'ce-stack' });

  function addIncome(): void {
    const kind = field({ name: 'kind', label: 'Jenis pemasukan', required: true, options: Object.entries(KIND_LABEL).map(([value, label]) => ({ value, label })), hint: 'Modal masuk ke ekuitas (bukan laba). Bunga bank dan pendapatan lain masuk Laba Rugi.' });
    const amount = field({ name: 'amount', label: 'Nominal (Rp)', type: 'number', required: true, min: 1 });
    const date = field({ name: 'income_date', label: 'Tanggal', type: 'date', required: true, value: new Date().toISOString().slice(0, 10) });
    const description = field({ name: 'description', label: 'Deskripsi (opsional)', multiline: true, capitalize: true });
    formDialog({ title: 'Catat pemasukan baru', fields: [kind, amount, date, description], submitLabel: 'Simpan pemasukan', successMessage: 'Pemasukan tersimpan.', variant: 'drawer',
      onSubmit: async () => {
        const value = Number(amount.value());
        if (!kind.value() || !value || value <= 0 || !date.value()) throw new ApiError('Lengkapi jenis, nominal, dan tanggal.', 422, 'VALIDATION');
        await post('admin/incomes', { kind: kind.value(), amount: value, income_date: date.value(), description: description.value() || undefined });
        await load();
      } });
  }

  function voidIncome(row: Income): void {
    const reason = field({ name: 'reason', label: 'Alasan pembatalan', required: true, multiline: true, minlength: 3, maxlength: 300, capitalize: true, hint: 'Tercatat permanen di riwayat. Saldo rekening dikurangi otomatis.' });
    formDialog({ title: 'Batalkan pemasukan', fields: [reason], submitLabel: 'Batalkan pemasukan', successMessage: 'Pemasukan dibatalkan (VOID).', variant: 'drawer',
      intro: 'Pemasukan "' + (KIND_LABEL[row.kind] ?? row.kind) + '" ' + rupiah(row.amount) + ' akan dibatalkan. Data tetap tersimpan, tidak dihitung di laporan, dan tidak bisa dibatalkan kembali.',
      onSubmit: async () => { await post('admin/incomes/' + row.id + '/void', { reason: reason.value() }); await load(); } });
  }

  async function load(): Promise<void> {
    mount(list, skeleton(3));
    try {
      const { data } = await get<Income[]>('admin/incomes?limit=100');
      if (!data.length) { mount(list, emptyState('upload', 'Belum ada pemasukan', 'Catat modal, bunga bank, atau pendapatan lain agar saldo rekening dan laporan lengkap.', button('Catat pemasukan', { variant: 'primary', icon: 'plus', onClick: addIncome }))); return; }
      mount(list, dataTable(
        [{ label: 'Jenis', title: true }, { label: 'Tanggal' }, { label: 'Deskripsi' }, { label: 'Nominal', num: true }, { label: 'Status' }, { label: 'Dicatat oleh' }, { label: 'Aksi', action: true }],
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
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Data tidak dapat dimuat.', () => { void load(); })); }
  }

  mount(host, h('div', { class: 'ce-stack' },
    pageHead('Pemasukan', 'Catat manual modal, bunga bank, dan pendapatan lain di luar order. Masuk ke saldo rekening dan laporan Laba Rugi, Arus Kas, dan Neraca.', button('Catat pemasukan', { variant: 'primary', icon: 'plus', onClick: addIncome })),
    list));
  void load();
}
