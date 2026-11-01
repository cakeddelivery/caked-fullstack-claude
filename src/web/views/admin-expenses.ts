import type { AppContext } from '../session.js';
import { ApiError, get, post } from '../ui/api.js';
import { badge, button, dataTable, emptyState, errorState, field, formDialog, pageHead, skeleton } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { rupiah } from '../ui/format.js';

type Expense = { id: string; category: string; amount: number; expense_date: string; description: string | null; created_by: string | null; created_at: string; voided: boolean; void_reason: string | null };

const CATEGORIES = ['Gaji', 'Sewa', 'Listrik & Air', 'Internet', 'Marketing', 'Perlengkapan', 'Lainnya'];

const shortDate = (date: string): string => new Date(date + 'T12:00:00+07:00').toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Jakarta' });

/**
 * Manual bookkeeping for company overhead (gaji, sewa, dll.). The list shows one row per expense; the form only opens
 * in a drawer from the "Catat biaya" button, so nothing editable sits on the page by default.
 */
export function renderAdminExpenses(host: HTMLElement, _app: AppContext, embedded = false): void {
  const list = h('div', { class: 'ce-stack' });

  function addExpense(): void {
    const category = field({ name: 'category', label: 'Kategori', required: true, placeholder: 'Pilih atau ketik kategori', capitalize: true });
    category.input.setAttribute('list', 'expense-categories');
    category.root.append(h('datalist', { id: 'expense-categories' }, CATEGORIES.map((c) => h('option', { value: c }))));
    const amount = field({ name: 'amount', label: 'Nominal (Rp)', type: 'number', required: true, min: 1 });
    const date = field({ name: 'expense_date', label: 'Tanggal', type: 'date', required: true, value: new Date().toISOString().slice(0, 10) });
    const description = field({ name: 'description', label: 'Deskripsi (opsional)', multiline: true, capitalize: true });

    formDialog({ title: 'Catat pengeluaran baru', fields: [category, amount, date, description], submitLabel: 'Simpan pengeluaran', successMessage: 'Pengeluaran tersimpan.', variant: 'drawer',
      onSubmit: async () => {
        const value = Number(amount.value());
        if (!category.value() || !value || value <= 0 || !date.value()) throw new ApiError('Lengkapi kategori, nominal, dan tanggal.', 422, 'VALIDATION');
        await post('admin/expenses', { category: category.value(), amount: value, expense_date: date.value(), description: description.value() || undefined });
        await load();
      } });
  }

  /** VOID (AGENTS.md §8.2): the entry stays on record with its reason; the Saldo mutation is reversed; reports skip it. */
  function voidExpense(row: Expense): void {
    const reason = field({ name: 'reason', label: 'Alasan pembatalan', required: true, multiline: true, minlength: 3, maxlength: 300, capitalize: true, hint: 'Tercatat permanen di riwayat. Saldo dikembalikan otomatis.' });
    formDialog({ title: 'Batalkan pengeluaran', fields: [reason], submitLabel: 'Batalkan pengeluaran', successMessage: 'Pengeluaran dibatalkan (VOID).', variant: 'drawer',
      intro: 'Pengeluaran "' + row.category + '" ' + rupiah(row.amount) + ' akan dibatalkan. Data tetap tersimpan, tidak dihitung di laporan, dan tidak bisa dibatalkan kembali.',
      onSubmit: async () => { await post('admin/expenses/' + row.id + '/void', { reason: reason.value() }); await load(); } });
  }

  async function load(): Promise<void> {
    mount(list, skeleton(3));
    try {
      const { data } = await get<Expense[]>('admin/expenses?limit=100');
      if (!data.length) { mount(list, emptyState('file', 'Belum ada pengeluaran', 'Catat pengeluaran pertama agar laporan Laba Rugi dan Arus Kas lengkap.', button('Catat pengeluaran', { variant: 'primary', icon: 'plus', onClick: addExpense }))); return; }
      mount(list, dataTable(
        [{ label: 'Kategori', title: true }, { label: 'Tanggal' }, { label: 'Deskripsi' }, { label: 'Nominal', num: true }, { label: 'Status' }, { label: 'Dicatat oleh' }, { label: 'Aksi', action: true }],
        data.map((row) => [
          h('strong', null, row.category),
          shortDate(row.expense_date),
          row.voided ? h('div', null, row.description ?? '—', h('small', { class: 'ce-hint ce-block' }, 'Alasan: ' + (row.void_reason ?? '—'))) : (row.description ?? '—'),
          h('span', { class: row.voided ? 'ce-money-out' : undefined }, rupiah(row.amount)),
          row.voided ? badge('Dibatalkan (VOID)', 'neutral') : badge('Tercatat', 'success'),
          row.created_by ?? '—',
          row.voided ? '—' : button('Batalkan', { size: 'sm', variant: 'danger', onClick: () => voidExpense(row) }),
        ]),
      ));
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Data tidak dapat dimuat.', () => { void load(); })); }
  }

  mount(host, h('div', { class: 'ce-stack' },
    embedded ? null : h('h1', { class: 'ce-page-title' }, 'Pengeluaran'),
    pageHead('Pengeluaran', 'Catat manual pengeluaran perusahaan (gaji, sewa, listrik, dll.), dipakai untuk laporan Laba Rugi, Arus Kas, dan Neraca.', button('Catat pengeluaran', { variant: 'primary', icon: 'plus', onClick: addExpense })),
    list));
  void load();
}
