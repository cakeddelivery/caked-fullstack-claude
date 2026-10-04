import type { AppContext } from '../session.js';
import { ApiError, get, post, request } from '../ui/api.js';
import { button, confirmDialog, dataTable, emptyState, errorState, field, formDialog, friendlyError, pageHead, skeleton, toast, withBusy } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { rupiah } from '../ui/format.js';

type Expense = { id: string; category: string; amount: number; expense_date: string; description: string | null; created_by: string | null; created_at: string };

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

    formDialog({ title: 'Catat biaya baru', fields: [category, amount, date, description], submitLabel: 'Simpan biaya', successMessage: 'Biaya operasional tersimpan.', variant: 'drawer',
      onSubmit: async () => {
        const value = Number(amount.value());
        if (!category.value() || !value || value <= 0 || !date.value()) throw new ApiError('Lengkapi kategori, nominal, dan tanggal.', 422, 'VALIDATION');
        await post('admin/expenses', { category: category.value(), amount: value, expense_date: date.value(), description: description.value() || undefined });
        await load();
      } });
  }

  async function load(): Promise<void> {
    mount(list, skeleton(3));
    try {
      const { data } = await get<Expense[]>('admin/expenses?limit=100');
      if (!data.length) { mount(list, emptyState('file', 'Belum ada biaya', 'Catat biaya operasional pertama agar laporan Laba Rugi dan Arus Kas lengkap.', button('Catat biaya', { variant: 'primary', icon: 'plus', onClick: addExpense }))); return; }
      mount(list, dataTable(
        [{ label: 'Kategori', title: true }, { label: 'Tanggal' }, { label: 'Deskripsi' }, { label: 'Nominal', num: true }, { label: 'Dicatat oleh' }, { label: 'Aksi', action: true }],
        data.map((row) => [
          h('strong', null, row.category),
          shortDate(row.expense_date),
          row.description ?? '—',
          rupiah(row.amount),
          row.created_by ?? '—',
          button('Hapus', { size: 'sm', variant: 'danger', onClick: (_event, target) => {
            void (async () => {
              if (!(await confirmDialog('Hapus biaya', 'Hapus catatan biaya "' + row.category + '" ' + rupiah(row.amount) + '?', 'Hapus', true))) return;
              await withBusy(target, async () => { await request('DELETE', 'admin/expenses/' + row.id); toast('Biaya dihapus.', 'success'); await load(); }, (error) => toast(friendlyError(error), 'error'));
            })();
          } }),
        ]),
      ));
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Data tidak dapat dimuat.', () => { void load(); })); }
  }

  mount(host, h('div', { class: 'ce-stack' },
    embedded ? null : h('h1', { class: 'ce-page-title' }, 'Biaya Operasional'),
    pageHead('Biaya operasional', 'Catat manual biaya perusahaan (gaji, sewa, listrik, dll.), dipakai untuk laporan Laba Rugi, Arus Kas, dan Neraca.', button('Catat biaya', { variant: 'primary', icon: 'plus', onClick: addExpense })),
    list));
  void load();
}
