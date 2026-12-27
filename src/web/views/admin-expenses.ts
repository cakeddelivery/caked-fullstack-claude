import type { AppContext } from '../session.js';
import { ApiError, get, post, put } from '../ui/api.js';
import { badge, button, confirmDialog, dataTable, emptyState, errorState, field, formDialog, hubHead, skeleton } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { rupiah } from '../ui/format.js';
import type { DateRange } from '../ui/period-filter.js';

type Expense = { id: string; category: string; amount: number; expense_date: string; description: string | null; fund_source: 'UMUM' | 'DANA_DENDA'; created_by: string | null; created_at: string; voided: boolean; void_reason: string | null };

/** Same fixed list as src/modules/accounting/coa.ts EXPENSE_CATEGORIES (kategori terkunci, audit A3), minus Setoran Pajak: itu wajib punya Masa Pajak dan NTPN, jadi dicatat di Laporan > Pajak. */
const CATEGORIES = ['Gaji', 'BPJSTK Staf', 'Setoran BPJS Driver', 'Sewa', 'Listrik & Air', 'Internet', 'Server & Aplikasi', 'Marketing', 'Perlengkapan', 'Transportasi', 'Biaya Bank', 'Santunan Driver', 'Lainnya'];

const shortDate = (date: string): string => new Date(date + 'T12:00:00+07:00').toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Jakarta' });

/**
 * Manual bookkeeping for company overhead (gaji, sewa, dll.). The list shows one row per expense; the form only opens
 * in a drawer from the "Catat biaya" button, so nothing editable sits on the page by default.
 */
export function renderAdminExpenses(host: HTMLElement, _app: AppContext, embedded = false, options: { period?: DateRange | null; onChange?: () => void } = {}): void {
  const query = options.period ? 'limit=200&since=' + options.period.from + '&until=' + options.period.to : 'limit=100';
  const changed = async (): Promise<void> => { options.onChange?.(); await load(); };
  const list = h('div', { class: 'ce-stack' });
  const lockLine = h('div', { class: 'ce-inline-notice' });

  /** Tutup Buku (audit B7): Owner closes every day up to a date; Pengeluaran/Pemasukan in that period can no longer be added or voided. */
  async function loadLock(): Promise<void> {
    try {
      const { data } = await get<{ locked_through: string | null }>('admin/period-lock');
      mount(lockLine, h('span', null, data.locked_through ? 'Buku Ditutup Sampai ' + shortDate(data.locked_through) + '. Pengeluaran Dan Pemasukan Bertanggal Sampai Hari Itu Tidak Bisa Ditambah Atau Dibatalkan.' : 'Tutup Buku Belum Diatur. Pengeluaran Dan Pemasukan Bulan Lalu Masih Bisa Diubah.'),
        ' ', button('Atur Tutup Buku', { size: 'sm', onClick: () => setLock(data.locked_through) }));
    } catch { lockLine.hidden = true; }
  }

  function setLock(current: string | null): void {
    const now = new Date();
    const lastMonthEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0)).toISOString().slice(0, 10);
    const date = field({ name: 'locked_through', label: 'Tutup Buku Sampai Tanggal', type: 'date', value: current ?? lastMonthEnd, hint: 'Biasanya Akhir Bulan Lalu, Setelah Laporan Bulan Itu Dicek. Kosongkan Untuk Membuka Kembali. Hanya Owner.' });
    formDialog({ title: 'Tutup Buku', fields: [date], submitLabel: 'Simpan', successMessage: 'Tutup Buku Tersimpan.', variant: 'drawer',
      onSubmit: async () => {
        const locked_through = date.value() || null;
        try { await put('admin/period-lock', { locked_through }); }
        catch (error) {
          // Tutup Buku sebaiknya didahului Crosscheck saldo bank (audit alokasi dana, 21 Des 2026): peringatan, Owner boleh melanjutkan.
          if (!(error instanceof ApiError) || error.code !== 'CROSSCHECK_MISSING') throw error;
          if (!await confirmDialog('Belum Ada Crosscheck', error.message, 'Tetap Tutup Buku')) throw new ApiError('Tutup Buku Dibatalkan. Lakukan Crosscheck Di Keuangan > Rekening Dengan Tanggal Potong Yang Sama.', 422, 'CANCELLED');
          await put('admin/period-lock', { locked_through, confirm_without_crosscheck: true });
        }
        await loadLock();
      } });
  }

  function addExpense(): void {
    const category = field({ name: 'category', label: 'Kategori', required: true, options: CATEGORIES.map((c) => ({ value: c, label: c })), hint: 'Setoran BPJS Driver Bukan Biaya: Mengurangi Utang BPJS Driver. Setoran Pajak Dicatat Lewat Laporan > Pajak.' });
    const fund = field({ name: 'fund_source', label: 'Sumber Dana', required: true, value: 'UMUM', options: [{ value: 'UMUM', label: 'Dana Umum Perusahaan' }, { value: 'DANA_DENDA', label: 'Dana Denda (Santunan Driver)' }], hint: 'Santunan Driver Otomatis Memakai Dana Denda. Dana Denda Adalah Uang Denda Yang Diniatkan Untuk Santunan, Saldonya Ada Di Keuangan > Rekening.' });
    category.input.addEventListener('change', () => { fund.input.value = category.value() === 'Santunan Driver' ? 'DANA_DENDA' : 'UMUM'; });
    const amount = field({ name: 'amount', label: 'Nominal (Rp)', type: 'number', required: true, min: 1 });
    const date = field({ name: 'expense_date', label: 'Tanggal', type: 'date', required: true, value: new Date().toISOString().slice(0, 10) });
    const description = field({ name: 'description', label: 'Deskripsi (Opsional)', multiline: true, capitalize: true });

    formDialog({ title: 'Catat Pengeluaran Baru', fields: [category, fund, amount, date, description], submitLabel: 'Simpan Pengeluaran', successMessage: 'Pengeluaran Tersimpan.', variant: 'drawer',
      onSubmit: async () => {
        const value = Number(amount.value());
        if (!category.value() || !value || value <= 0 || !date.value()) throw new ApiError('Lengkapi Kategori, Nominal, Dan Tanggal.', 422, 'VALIDATION');
        // Peringatan Uang Bebas (Cak Ed, 21 Des 2026): biaya lebih besar dari uang bebas boleh dicatat, tetapi harus dikonfirmasi.
        const warning = await get<{ over_free_money: boolean; over_fund: boolean; message: string | null }>('admin/expenses/check?category=' + encodeURIComponent(category.value()) + '&amount=' + value + '&fund_source=' + fund.value()).then((result) => result.data, () => null);
        if ((warning?.over_free_money || warning?.over_fund) && !await confirmDialog(warning.over_fund ? 'Dana Denda Tidak Cukup' : 'Uang Bebas Tidak Cukup', warning.message ?? '', 'Tetap Catat')) throw new ApiError('Pencatatan Dibatalkan. Ubah Nominal Atau Isi Saldo Rekening Dulu.', 422, 'CANCELLED');
        await post('admin/expenses', { category: category.value(), amount: value, fund_source: fund.value(), expense_date: date.value(), description: description.value() || undefined });
        await changed();
      } });
  }

  /** VOID (AGENTS.md §8.2): the entry stays on record with its reason; the Saldo mutation is reversed; reports skip it. */
  function voidExpense(row: Expense): void {
    const reason = field({ name: 'reason', label: 'Alasan Pembatalan', required: true, multiline: true, minlength: 3, maxlength: 300, capitalize: true, hint: 'Tercatat Permanen Di Riwayat. Saldo Dikembalikan Otomatis.' });
    formDialog({ title: 'Batalkan Pengeluaran', fields: [reason], submitLabel: 'Batalkan Pengeluaran', successMessage: 'Pengeluaran Dibatalkan (VOID).', variant: 'drawer',
      intro: 'Pengeluaran "' + row.category + '" ' + rupiah(row.amount) + ' Akan Dibatalkan. Data Tetap Tersimpan, Tidak Dihitung Di Laporan, Dan Tidak Bisa Dibatalkan Kembali.',
      onSubmit: async () => { await post('admin/expenses/' + row.id + '/void', { reason: reason.value() }); await changed(); } });
  }

  async function load(): Promise<void> {
    mount(list, skeleton(3));
    try {
      const { data } = await get<Expense[]>('admin/expenses?' + query);
      if (!data.length) { mount(list, options.period ? emptyState('file', 'Tidak Ada Pengeluaran', 'Tidak Ada Pengeluaran Pada Periode Ini.') : emptyState('file', 'Belum Ada Pengeluaran', 'Catat Pengeluaran Pertama Agar Laporan Laba Rugi Dan Arus Kas Lengkap.', button('Catat Pengeluaran', { variant: 'primary', icon: 'plus', onClick: addExpense }))); return; }
      mount(list, dataTable(
        [{ label: 'Kategori', title: true }, { label: 'Tanggal' }, { label: 'Deskripsi' }, { label: 'Nominal', num: true }, { label: 'Status' }, { label: 'Dicatat Oleh' }, { label: 'Aksi', action: true }],
        data.map((row) => [
          h('div', null, h('strong', null, row.category), row.fund_source === 'DANA_DENDA' ? h('small', { class: 'ce-hint ce-block' }, 'Sumber: Dana Denda') : null),
          shortDate(row.expense_date),
          row.voided ? h('div', null, row.description ?? '—', h('small', { class: 'ce-hint ce-block' }, 'Alasan: ' + (row.void_reason ?? '—'))) : (row.description ?? '—'),
          h('span', { class: row.voided ? 'ce-money-out' : undefined }, rupiah(row.amount)),
          row.voided ? badge('Dibatalkan (VOID)', 'neutral') : badge('Tercatat', 'success'),
          row.created_by ?? '—',
          row.voided ? '—' : button('Batalkan', { size: 'sm', variant: 'danger', onClick: () => voidExpense(row) }),
        ]),
      ));
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Data Tidak Dapat Dimuat.', () => { void load(); })); }
  }

  mount(host, h('div', { class: 'ce-stack' },
    embedded ? null : h('h1', { class: 'ce-page-title' }, 'Pengeluaran'),
    hubHead('Catat Manual Pengeluaran Perusahaan (Gaji, Sewa, Listrik, Dll.), Dipakai Untuk Laporan Laba Rugi, Arus Kas, Dan Neraca.', button('Catat Pengeluaran', { variant: 'primary', icon: 'plus', onClick: addExpense })),
    lockLine,
    list));
  void loadLock();
  void load();
}
