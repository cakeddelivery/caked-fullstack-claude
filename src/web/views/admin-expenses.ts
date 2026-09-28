import type { AppContext } from '../session.js';
import { get, post, request } from '../ui/api.js';
import { button, card, confirmDialog, emptyState, errorState, field, friendlyError, skeleton, toast, withBusy } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { rupiah } from '../ui/format.js';

type Expense = { id: string; category: string; amount: number; expense_date: string; description: string | null; created_by: string | null; created_at: string };

const CATEGORIES = ['Gaji', 'Sewa', 'Listrik & Air', 'Internet', 'Marketing', 'Perlengkapan', 'Lainnya'];

const shortDate = (date: string): string => new Date(date + 'T12:00:00+07:00').toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Jakarta' });

/** Manual bookkeeping for company overhead (gaji, sewa, dll.) — nothing else in the system tracks it, and Laba Rugi/Neraca/Arus Kas depend on it. */
export function renderAdminExpenses(host: HTMLElement, _app: AppContext, embedded = false): void {
  const list = h('div', { class: 'ce-list' });
  const categoryField = field({ name: 'category', label: 'Kategori', required: true, placeholder: 'Pilih atau ketik kategori', capitalize: true });
  categoryField.input.setAttribute('list', 'expense-categories');
  const datalist = h('datalist', { id: 'expense-categories' }, CATEGORIES.map((c) => h('option', { value: c })));
  const amountField = field({ name: 'amount', label: 'Nominal (Rp)', type: 'number', required: true, min: 1 });
  const dateField = field({ name: 'expense_date', label: 'Tanggal', type: 'date', required: true, value: new Date().toISOString().slice(0, 10) });
  const descriptionField = field({ name: 'description', label: 'Deskripsi (opsional)', multiline: true, capitalize: true });

  const submit = button('Simpan biaya', {
    variant: 'primary',
    onClick: async (_event, target) => {
      const amount = Number(amountField.value());
      if (!categoryField.value() || !amount || amount <= 0 || !dateField.value()) { toast('Lengkapi kategori, nominal, dan tanggal.', 'error'); return; }
      await withBusy(target, async () => {
        await post('admin/expenses', { category: categoryField.value(), amount, expense_date: dateField.value(), description: descriptionField.value() || undefined });
        categoryField.input.value = ''; amountField.input.value = ''; descriptionField.input.value = '';
        toast('Biaya operasional tersimpan.', 'success');
        await load();
      }, (error) => toast(friendlyError(error), 'error'));
    },
  });

  async function load(): Promise<void> {
    mount(list, skeleton(3));
    try {
      const { data } = await get<Expense[]>('admin/expenses?limit=100');
      if (!data.length) { mount(list, emptyState('file', 'Belum ada biaya', 'Catat biaya operasional pertama menggunakan formulir di atas.')); return; }
      mount(list, data.map((row) => h('article', { class: 'ce-list-item' },
        h('div', null, h('strong', null, row.category), h('small', null, shortDate(row.expense_date) + (row.created_by ? ' · ' + row.created_by : ''))),
        row.description ? h('small', { class: 'ce-hint' }, row.description) : null,
        h('div', { class: 'ce-row-between' }, h('strong', null, rupiah(row.amount)),
          button('Hapus', { size: 'sm', onClick: (_event, target) => {
            void (async () => {
              if (!(await confirmDialog('Hapus biaya', 'Hapus catatan biaya "' + row.category + '" ' + rupiah(row.amount) + '?', 'Hapus', true))) return;
              await withBusy(target, async () => { await request('DELETE', 'admin/expenses/' + row.id); toast('Biaya dihapus.', 'success'); await load(); }, (error) => toast(friendlyError(error), 'error'));
            })();
          } })))));
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Data tidak dapat dimuat.', () => { void load(); })); }
  }

  mount(host, h('div', { class: 'ce-stack' },
    embedded ? null : h('h1', { class: 'ce-page-title' }, 'Biaya Operasional'),
    h('p', { class: 'ce-muted' }, 'Catat manual biaya perusahaan (gaji, sewa, listrik, dll.) — dipakai untuk laporan Laba Rugi, Arus Kas, dan Neraca.'),
    card('Catat biaya baru', h('div', { class: 'ce-stack' }, datalist, categoryField.root, amountField.root, dateField.root, descriptionField.root, submit)),
    h('h2', { class: 'ce-section-title' }, 'Riwayat'),
    list));
  void load();
}
