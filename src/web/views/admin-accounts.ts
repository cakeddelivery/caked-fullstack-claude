import type { AppContext } from '../session.js';
import { get, post, put } from '../ui/api.js';
import { badge, button, card, dataTable, emptyState, errorState, field, formDialog, openDialog, hubHead, skeleton, toast, withBusy, type Tone } from '../ui/components.js';
import { h, mount, type Child } from '../ui/dom.js';
import { dateTime, dayKey, rupiah } from '../ui/format.js';
import { kpiCard, kpiGrid } from './admin-kpi.js';

type Account = { id: string; name: string; type: 'SALDO' | 'PASS_THROUGH'; bank_name: string | null; account_number: string | null; account_holder: string | null; opening_balance: number; opening_locked: boolean; status: 'ACTIVE' | 'INACTIVE'; balance: number };
type AccountTx = { id: string; direction: 'IN' | 'OUT'; amount: number; source: string; business_date: string; description: string | null; created_by: string | null; created_at: string };
type Reconciliation = { id: string; business_date: string; ledger_balance: number; actual_balance: number; difference: number; pending_topup_amount: number; qris_unsettled_amount: number; unexplained_difference: number; note: string | null; created_by: string | null; created_at: string };

type MoneyMap = {
  account_id: string | null; ledger_balance: number; reference_balance: number; reference_source: 'ACTUAL' | 'LEDGER'; plotted_total: number; company_free_money: number; shortfall: boolean;
  last_check: { business_date: string; actual_balance: number; difference: number; checked_today: boolean } | null;
  components: { key: string; label: string; amount: number; note: string }[];
  pending_topups: { count: number; amount: number };
  merchant_sales_record: number;
  separate_accounts: { transfer_claims: { name: string; balance: number }[] };
};

type QrisUnsettled = { count: number; amount: number; days: { date: string; count: number; amount: number; ids: string[] }[]; items: { id: string; deposit_number: string; driver_code: string; full_name: string; amount: number; verified_at: string }[]; settled: { settled_at: string; settled_by: string | null; count: number; amount: number }[] };

type DanaDenda = { since: string; income: number; spent: number; balance: number; income_month: number; spent_month: number; recent: { id: string; category: string; amount: number; expense_date: string; description: string | null }[] };

const TYPE_LABEL: Record<string, string> = { SALDO: 'Saldo (Kas Perusahaan)', PASS_THROUGH: 'Klaim TF (Pass-through)' };
const SOURCE_LABEL: Record<string, string> = {
  OPENING_BALANCE: 'Saldo Awal', DRIVER_DEPOSIT: 'Top-up Driver', OPERATING_EXPENSE: 'Biaya Operasional', OPERATING_EXPENSE_REVERSAL: 'Pembatalan Biaya',
  CLAIM_RECEIVED: 'Transfer Pelanggan (Klaim TF)', CLAIM_PAYOUT: 'Bayar Klaim TF Ke Driver', OTHER_INCOME: 'Pemasukan', OTHER_INCOME_REVERSAL: 'Pembatalan Pemasukan', MANUAL: 'Koreksi Manual',
};
/** Add and edit forms open as a drawer so the list stays the main thing on the page. */
const drawerForm = (options: Parameters<typeof formDialog>[0]) => formDialog({ ...options, variant: 'drawer' });

function openAccountDialog(onSaved: () => void): void {
  const name = field({ name: 'name', label: 'Nama Rekening', required: true, placeholder: 'Mis. BRI CV Pradipta', capitalize: true });
  const type = field({ name: 'type', label: 'Tipe', required: true, options: [{ value: 'SALDO', label: 'Saldo (Kas Perusahaan)' }, { value: 'PASS_THROUGH', label: 'Klaim TF (Pass-through)' }] });
  const bankName = field({ name: 'bank_name', label: 'Nama Bank', placeholder: 'Mis. BRI', capitalize: true });
  const accountNumber = field({ name: 'account_number', label: 'Nomor Rekening' });
  const holder = field({ name: 'account_holder', label: 'Atas Nama', placeholder: 'Nama Pemilik Rekening', capitalize: true, hint: 'Untuk Mencocokkan Nama Penerima Di Bukti Transfer Pelanggan.' });
  const openingBalance = field({ name: 'opening_balance', label: 'Saldo Awal (Rp)', type: 'number', min: 0, value: '0' });
  drawerForm({
    title: 'Tambah Rekening', fields: [name, type, bankName, accountNumber, holder, openingBalance], submitLabel: 'Simpan', successMessage: 'Rekening Ditambahkan.',
    about: 'Rekening Saldo Hanya Boleh Satu Aktif — Dipakai Untuk Top-up Driver Dan Biaya Operasional. Rekening Klaim TF Bisa Lebih Dari Satu, Dipakai Untuk Lacak Transfer Pelanggan Yang Diteruskan Ke Driver.',
    onSubmit: async () => {
      await post('admin/accounts', { name: name.value(), type: type.value(), bank_name: bankName.value() || undefined, account_number: accountNumber.value() || undefined, account_holder: holder.value() || undefined, opening_balance: Number(openingBalance.value()) || 0 });
      onSaved();
    },
  });
}

function openEditDialog(account: Account, onSaved: () => void): void {
  const name = field({ name: 'name', label: 'Nama Rekening', required: true, value: account.name, capitalize: true });
  const bankName = field({ name: 'bank_name', label: 'Nama Bank', value: account.bank_name ?? '', capitalize: true });
  const accountNumber = field({ name: 'account_number', label: 'Nomor Rekening', value: account.account_number ?? '' });
  const holder = field({ name: 'account_holder', label: 'Atas Nama', value: account.account_holder ?? '', capitalize: true, hint: 'Untuk Mencocokkan Nama Penerima Di Bukti Transfer Pelanggan.' });
  const openingBalance = field({ name: 'opening_balance', label: account.opening_locked ? 'Saldo Awal (Rp), Terkunci Tutup Buku' : 'Saldo Awal (Rp)', type: 'number', min: 0, value: String(account.opening_balance), ...(account.opening_locked ? { hint: 'Owner Bisa Membukanya Lewat Tutup Buku.' } : {}) });
  openingBalance.input.disabled = account.opening_locked;
  const status = field({ name: 'status', label: 'Status', required: true, options: [{ value: 'ACTIVE', label: 'Aktif' }, { value: 'INACTIVE', label: 'Nonaktif' }] });
  status.input.value = account.status;
  drawerForm({
    title: 'Ubah Rekening', fields: [name, bankName, accountNumber, holder, openingBalance, status], submitLabel: 'Simpan', successMessage: 'Rekening Diperbarui.',
    onSubmit: async () => {
      await put('admin/accounts/' + account.id, { name: name.value(), bank_name: bankName.value() || null, account_number: accountNumber.value() || null, account_holder: holder.value() || null, ...(account.opening_locked ? {} : { opening_balance: Number(openingBalance.value()) || 0 }), status: status.value() });
      onSaved();
    },
  });
}

/** Koreksi Manual wajib berjenis (audit B1): the kind decides where the money lands in Laba Rugi or Neraca. */
const MANUAL_KINDS = [
  { value: 'PENDAPATAN_LAIN', label: 'Pendapatan Lain (Masuk, Ke Laba Rugi)', direction: 'IN' },
  { value: 'MODAL', label: 'Setoran Modal (Masuk, Ke Modal)', direction: 'IN' },
  { value: 'BIAYA_BANK', label: 'Biaya Admin Bank (Keluar, Ke Laba Rugi)', direction: 'OUT' },
  { value: 'BIAYA_LAIN', label: 'Biaya Lain (Keluar, Ke Laba Rugi)', direction: 'OUT' },
  { value: 'PRIVE', label: 'Prive / Ambil Pribadi Owner (Keluar, Mengurangi Modal)', direction: 'OUT' },
  { value: 'SELISIH_IN', label: 'Selisih / Salah Catat (Masuk)', direction: 'IN' },
  { value: 'SELISIH_OUT', label: 'Selisih / Salah Catat (Keluar)', direction: 'OUT' },
] as const;

function openManualEntryDialog(account: Account, onSaved: () => void): void {
  const kinds = account.type === 'SALDO' ? MANUAL_KINDS : MANUAL_KINDS.filter((kind) => kind.value.startsWith('SELISIH'));
  const kind = field({ name: 'kind', label: 'Jenis Koreksi', required: true, options: kinds.map((item) => ({ value: item.value, label: item.label })), hint: 'Pendapatan Dan Biaya Otomatis Tercatat Di Pemasukan/Pengeluaran Dan Laba Rugi.' });
  const amount = field({ name: 'amount', label: 'Nominal (Rp)', type: 'number', required: true, min: 1 });
  const reason = field({ name: 'reason', label: 'Alasan', required: true, multiline: true, placeholder: 'Mis. Biaya Admin Bank Oktober, Selisih Mutasi Bank', capitalize: true });
  drawerForm({
    title: 'Koreksi Manual — ' + account.name, fields: [kind, amount, reason], submitLabel: 'Simpan', successMessage: 'Koreksi Tercatat.',
    onSubmit: async () => {
      const picked = MANUAL_KINDS.find((item) => item.value === kind.value()) ?? MANUAL_KINDS[5];
      await post('admin/accounts/' + account.id + '/manual-entry', { direction: picked.direction, kind: picked.value.startsWith('SELISIH') ? 'SELISIH' : picked.value, amount: Number(amount.value()), reason: reason.value() });
      onSaved();
    },
  });
}

/** Owner, 12 Okt 2026: crosscheck the computed ledger balance against the real bank balance. Admin types what the
 * bank actually shows; the system compares it to the running ledger total and records the difference — it never
 * changes the ledger itself. A real difference is still fixed the existing way, with "Koreksi manual". */
function openReconcile(account: Account, onSaved: () => void): void {
  const history = h('div', { class: 'ce-stack' }, skeleton(2));
  const actualBalance = field({ name: 'actual_balance', label: 'Saldo Riil Di Rekening Bank (Rp)', type: 'number', required: true, min: 0, hint: 'Lihat Langsung Dari Mutasi/Aplikasi Bank, Lalu Masukkan Angkanya Di Sini.' });
  const asOf = field({ name: 'as_of_date', label: 'Tanggal Potong Saldo Bank', type: 'date', required: true, value: dayKey(), hint: 'Tanggal Saldo Bank Yang Diketik. Hari Ini = Saldo Sekarang; Tanggal Lain (Mis. Akhir Bulan) Dibandingkan Dengan Catatan Pada Tanggal Itu.' });
  const note = field({ name: 'note', label: 'Catatan Penjelasan Selisih', multiline: true, maxlength: 300, hint: 'Wajib Diisi Bila Saldo Riil Berbeda Dari Catatan Aplikasi, Mis. Biaya Bank Atau Salah Catat.' });
  const submit = button('Simpan Crosscheck', { variant: 'primary', icon: 'check', type: 'submit' });
  const qrisLine = h('div', { class: 'ce-stack' });
  void get<QrisUnsettled>('admin/finance/qris-unsettled').then(({ data }) => {
    if (data.amount > 0) mount(qrisLine,
      h('div', { class: 'ce-row-between' }, h('span', null, 'QRIS Belum Cair'), h('strong', null, rupiah(data.amount))),
      h('div', { class: 'ce-row-between' }, h('span', null, 'Seharusnya Di Bank Sekarang'), h('strong', { class: 'ce-money' }, rupiah(account.balance - data.amount))));
  }, () => undefined);
  const form = h('form', { class: 'ce-form', novalidate: true,
    onSubmit: (event: Event) => {
      event.preventDefault();
      void withBusy(submit, async () => {
        const value = Number(actualBalance.value());
        if (!Number.isInteger(value) || value < 0) { actualBalance.setError('Masukkan Angka Saldo Yang Valid.'); return; }
        await post('admin/accounts/' + account.id + '/reconciliations', { actual_balance: value, as_of_date: asOf.value() || undefined, note: note.value() || undefined });
        toast('Crosscheck Tersimpan.', 'success');
        actualBalance.input.value = ''; note.input.value = '';
        onSaved();
        void loadHistory();
      });
    },
  }, h('div', { class: 'ce-row-between' }, h('span', null, 'Saldo Ledger Saat Ini (Realtime)'), h('strong', { class: 'ce-money' }, rupiah(account.balance))),
  qrisLine, actualBalance.root, asOf.root, note.root, h('div', { class: 'ce-dialog-foot' }, submit));

  async function loadHistory(): Promise<void> {
    mount(history, skeleton(2));
    try {
      const { data } = await get<Reconciliation[]>('admin/accounts/' + account.id + '/reconciliations?limit=20');
      if (!data.length) { mount(history, emptyState('history', 'Belum Ada Crosscheck', 'Riwayat Crosscheck Saldo Akan Muncul Di Sini Setelah Disimpan.')); return; }
      mount(history, dataTable([{ label: 'Tanggal' }, { label: 'Ledger', num: true }, { label: 'Riil', num: true }, { label: 'Selisih', num: true }, { label: 'Belum Dijelaskan', num: true }, { label: 'Catatan', title: true }],
        data.map((row) => [
          row.business_date,
          rupiah(row.ledger_balance),
          rupiah(row.actual_balance),
          h('strong', { class: row.difference === 0 ? '' : row.difference > 0 ? 'ce-money-in' : 'ce-money-out' }, (row.difference > 0 ? '+ ' : row.difference < 0 ? '- ' : '') + rupiah(Math.abs(row.difference))),
          row.pending_topup_amount > 0 || row.qris_unsettled_amount > 0 ? h('div', null, rupiah(Math.abs(row.unexplained_difference)),
            row.pending_topup_amount > 0 ? h('small', { class: 'ce-hint ce-block' }, 'Top-up Menunggu ' + rupiah(row.pending_topup_amount)) : null,
            row.qris_unsettled_amount > 0 ? h('small', { class: 'ce-hint ce-block' }, 'QRIS Belum Cair ' + rupiah(row.qris_unsettled_amount)) : null) : rupiah(Math.abs(row.unexplained_difference)),
          h('div', null, row.note ?? '—', row.created_by ? h('small', { class: 'ce-hint ce-block' }, row.created_by) : null),
        ])));
    } catch (error) { mount(history, errorState(error instanceof Error ? error.message : 'Riwayat Tidak Dapat Dimuat.', () => { void loadHistory(); })); }
  }

  openDialog({ title: 'Crosscheck Saldo — ' + account.name, variant: 'drawer', guard: false,
    body: h('div', { class: 'ce-stack' }, form, h('h3', { class: 'ce-section-title' }, 'Riwayat Crosscheck'), history) });
  void loadHistory();
}

/** Mutasi of one account, opened from its row so the account table stays one row per account. */
function openHistory(account: Account): void {
  const body = h('div', { class: 'ce-stack' }, skeleton(3));
  openDialog({ title: 'Mutasi · ' + account.name, body, variant: 'drawer' });
  async function load(): Promise<void> {
    mount(body, skeleton(3));
    try {
      const { data } = await get<AccountTx[]>('admin/accounts/' + account.id + '/transactions?limit=50');
      if (!data.length) { mount(body, emptyState('history', 'Belum Ada Mutasi', 'Mutasi Otomatis Muncul Saat Ada Top-up, Biaya Operasional, Atau Klaim TF Yang Melibatkan Rekening Ini.')); return; }
      mount(body, dataTable([{ label: 'Keterangan', title: true }, { label: 'Tanggal' }, { label: 'Jumlah', num: true }],
        data.map((row) => [
          h('div', null, h('strong', null, SOURCE_LABEL[row.source] ?? row.source), row.description ? h('small', { class: 'ce-hint ce-block' }, row.description) : null, row.created_by ? h('small', { class: 'ce-hint ce-block' }, row.created_by) : null),
          row.business_date,
          h('strong', { class: row.direction === 'IN' ? 'ce-money-in' : 'ce-money-out' }, (row.direction === 'IN' ? '+ ' : '- ') + rupiah(row.amount)),
        ])));
    } catch (error) { mount(body, errorState(error instanceof Error ? error.message : 'Riwayat Tidak Dapat Dimuat.', () => { void load(); })); }
  }
  void load();
}

/** Baris angka rapat: label di kiri, jumlah di kanan satu baris (HP tidak menumpuk label "Jumlah"); keterangan kecil disembunyikan di HP. */
function amountRow(title: string, note: string | null, amount: Child, strong = false): HTMLElement {
  return h('div', { class: 'ce-amt-row' + (strong ? ' is-total' : '') },
    h('div', null, h('strong', null, title), note ? h('small', { class: 'ce-hint ce-block ce-amt-note' }, note) : null),
    h('span', { class: 'ce-amt-value' }, amount));
}

/** Dana Denda (Cak Ed, 21 Des 2026): denda tetap pendapatan, tetapi diniatkan untuk Santunan Driver. Kartu ini melacak masuk, keluar, dan saldonya. */
async function loadDanaDenda(host: HTMLElement): Promise<void> {
  mount(host, skeleton(2));
  try {
    const { data } = await get<DanaDenda>('admin/accounts/dana-denda');
    mount(host, card('Dana Denda Untuk Santunan Driver', h('div', { class: 'ce-stack' },
      h('p', { class: 'ce-muted ce-desc-hide' }, 'Semua Denda Driver Dihitung Sebagai Dana Santunan Sejak ' + data.since + '. Denda Tetap Pendapatan Di Laba Rugi; Uangnya Hanya Disisihkan Dan Tidak Ikut Uang Bebas. Catat Santunan Lewat Pengeluaran Kategori Santunan Driver.'),
      kpiGrid([
        kpiCard('mint', 'wallet', 'Saldo Dana Denda', rupiah(data.balance), data.balance < 0 ? 'Santunan Melebihi Denda Terkumpul' : 'Siap Dipakai Untuk Santunan'),
        kpiCard('purple', 'file', 'Denda Masuk Bulan Ini', rupiah(data.income_month), 'Total Sejak Awal ' + rupiah(data.income)),
        kpiCard('orange', 'file', 'Santunan Bulan Ini', rupiah(data.spent_month), 'Total Sejak Awal ' + rupiah(data.spent))]),
      data.recent.length ? h('div', { class: 'ce-amt-list' }, data.recent.map((row) => amountRow(row.category, row.expense_date + (row.description ? ' · ' + row.description : ''), h('strong', { class: 'ce-money-out' }, '- ' + rupiah(row.amount)))))
        : h('p', { class: 'ce-muted ce-keep' }, 'Belum Ada Santunan Yang Dicatat.'))));
  } catch (error) { mount(host, errorState(error instanceof Error ? error.message : 'Dana Denda Tidak Dapat Dimuat.', () => { void loadDanaDenda(host); })); }
}

/** Owner, 25 Okt 2026: the real bank money split into what already belongs to drivers, Merchants, BPJS and salary quotas, and what is left for the company. */
async function loadMoneyMap(host: HTMLElement, accounts: Account[], canManage: boolean, reload: () => void): Promise<void> {
  mount(host, skeleton(2));
  try {
    const { data } = await get<MoneyMap>('admin/accounts/money-map');
    const saldo = accounts.find((account) => account.type === 'SALDO' && account.status === 'ACTIVE');
    const check = data.last_check;
    mount(host, card('Peta Uang Di Rekening', h('div', { class: 'ce-stack' },
      h('p', { class: 'ce-muted ce-desc-hide' }, 'Uang Di Rekening Saldo Dibagi Menurut Pemiliknya. Angka Acuan Memakai Saldo Riil Bank Bila Sudah Dicek Hari Ini, Kalau Belum Memakai Saldo Catatan Aplikasi.'),
      kpiGrid([
        kpiCard('purple', 'wallet', data.reference_source === 'ACTUAL' ? 'Saldo Riil Rekening (Dicek Hari Ini)' : 'Saldo Catatan Aplikasi', rupiah(data.reference_balance), data.reference_source === 'ACTUAL' ? 'Dari Mutasi Bank' : 'Belum Dicek Dengan Bank Hari Ini'),
        kpiCard('orange', 'file', 'Sudah Ada Pemiliknya', rupiah(data.plotted_total), 'Titipan Driver, BPJS, Gaji, Pajak'),
        kpiCard(data.shortfall ? 'skin' : 'mint', data.shortfall ? 'alert' : 'shield', data.shortfall ? 'Uang Rekening KURANG' : 'Uang Bebas Milik Perusahaan', rupiah(Math.abs(data.company_free_money)), data.shortfall ? 'Kewajiban Lebih Besar Dari Saldo Rekening' : 'Sisa Setelah Kewajiban')]),
      h('div', { class: 'ce-amt-list' },
        ...data.components.map((part) => amountRow(part.label, part.note, rupiah(part.amount))),
        amountRow('Uang Bebas Milik Perusahaan', null, h('strong', { class: data.shortfall ? 'ce-money-out' : '' }, (data.shortfall ? '- ' : '') + rupiah(Math.abs(data.company_free_money))), true)),
      data.merchant_sales_record > 0 ? h('p', { class: 'ce-muted ce-desc-hide' }, 'Catatan Penjualan Merchant Yang Belum Diselesaikan ' + rupiah(data.merchant_sales_record) + ' Hanya Data Penjualan; Uangnya Tidak Ada Di Rekening CV, Jadi Tidak Mengurangi Uang Bebas.') : null,
      data.pending_topups.count > 0 ? h('p', { class: 'ce-muted ce-keep' }, 'Ada ' + data.pending_topups.count + ' Top-up Driver Menunggu Verifikasi (' + rupiah(data.pending_topups.amount) + '). Uangnya Mungkin Sudah Masuk Bank Tetapi Belum Ada Di Catatan Aplikasi, Jadi Bisa Menjelaskan Selisih Saat Crosscheck.') : null,
      data.separate_accounts.transfer_claims.length ? h('p', { class: 'ce-muted ce-desc-hide' }, 'Dana Titipan Klaim TF Ada Di Rekening Terpisah Dan Tidak Termasuk Hitungan Di Atas: ' + data.separate_accounts.transfer_claims.map((item) => item.name + ' ' + rupiah(item.balance)).join(', ') + '.') : null,
      check ? h('p', { class: check.difference === 0 ? 'ce-muted' : 'ce-money-out' }, 'Pengecekan Terakhir ' + check.business_date + ': Saldo Riil ' + rupiah(check.actual_balance) + (check.difference === 0 ? ', Cocok Dengan Catatan Aplikasi.' : ', Selisih ' + (check.difference > 0 ? '+ ' : '- ') + rupiah(Math.abs(check.difference)) + ' Dari Catatan Aplikasi. Periksa Mutasi, Lalu Gunakan Koreksi Bila Perlu.')) : h('p', { class: 'ce-muted ce-keep' }, 'Belum Pernah Dicek Dengan Saldo Bank.'),
      saldo && canManage ? button('Catat Saldo Riil Bank', { variant: 'primary', icon: 'check', onClick: () => openReconcile(saldo, reload) }) : null)));
  } catch (error) { mount(host, errorState(error instanceof Error ? error.message : 'Peta Uang Tidak Dapat Dimuat.', () => { void loadMoneyMap(host, accounts, canManage, reload); })); }
}

/** Owner/Finance view of the real company bank accounts — the Saldo account (driver top-ups, opex) and Klaim TF pass-through accounts, kept separate per the Owner's actual business model. */
/** QRIS yang sudah diverifikasi tetapi belum masuk bank; Finance menandainya per tanggal setelah melihat mutasi (Cak Ed, 27 Des 2026). */
async function loadQris(host: HTMLElement, accounts: Account[], canManage: boolean, onChanged: () => void): Promise<void> {
  let data: QrisUnsettled;
  try { data = (await get<QrisUnsettled>('admin/finance/qris-unsettled')).data; } catch { mount(host); return; }
  const saldo = accounts.find((account) => account.type === 'SALDO' && account.status === 'ACTIVE');
  if (!data.count && !data.settled.length) { mount(host); return; }
  const dayText = (date: string): string => new Date(date + 'T12:00:00+07:00').toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Jakarta' });
  const openChecklist = (): void => {
    // Tidak ada yang tercentang dari awal: Finance hanya mencentang yang benar-benar ada di mutasi bank.
    const boxes = data.items.map((item) => ({ item, box: h('input', { type: 'checkbox', onChange: () => update() }) as HTMLInputElement }));
    const summary = h('strong', { class: 'ce-money' });
    const submit = button('Tandai Sudah Cair', { variant: 'primary', icon: 'check', onClick: (_event, target) => {
      const ids = boxes.filter((row) => row.box.checked).map((row) => row.item.id);
      void withBusy(target, async () => {
        await post('admin/finance/qris-unsettled/settle', { ids });
        toast(ids.length + ' Top-up QRIS Ditandai Sudah Cair.', 'success');
        dialog.close();
        onChanged();
      });
    } });
    function update(): void {
      const picked = boxes.filter((row) => row.box.checked);
      summary.textContent = picked.length + ' Top-up · ' + rupiah(picked.reduce((sum, row) => sum + row.item.amount, 0));
      submit.disabled = picked.length === 0;
    }
    const dialog = openDialog({
      title: 'Verifikasi QRIS Cair',
      body: h('div', { class: 'ce-stack' },
        h('p', { class: 'ce-hint ce-keep' }, 'Centang Hanya Transaksi Yang Sudah Ada Di Mutasi Bank.'),
        h('div', { class: 'ce-check-list ce-qris-checks' }, boxes.map(({ item, box }) => h('div', { class: 'ce-check-row' },
          h('label', { class: 'ce-check' }, box, h('span', null, h('strong', null, item.full_name), h('small', { class: 'ce-muted ce-block ce-keep' }, item.deposit_number + ' · ' + dateTime(item.verified_at)))),
          h('span', { class: 'ce-check-end' }, rupiah(item.amount))))),
        h('div', { class: 'ce-row-between' }, h('span', null, 'Dicentang'), summary)),
      footer: submit,
    });
    update();
  };
  mount(host, card('QRIS Belum Cair', h('div', { class: 'ce-stack' },
    h('div', { class: 'ce-row-between' }, h('span', null, data.count + ' Top-up'), h('strong', null, rupiah(data.amount))),
    saldo ? h('div', { class: 'ce-row-between' }, h('span', null, 'Seharusnya Di Bank'), h('strong', { class: 'ce-money' }, rupiah(saldo.balance - data.amount))) : null,
    canManage && data.count ? button('Cek Yang Sudah Cair', { variant: 'secondary', icon: 'check', onClick: openChecklist }) : null,
    h('div', { class: 'ce-list' }, data.days.map((day) => h('div', { class: 'ce-list-item' },
      h('div', null, h('strong', null, dayText(day.date)), h('small', { class: 'ce-muted ce-keep' }, day.count + ' Top-up · ' + rupiah(day.amount)))))),
    data.settled.length ? h('strong', null, 'Sudah Cair Terakhir') : null,
    data.settled.length ? h('div', { class: 'ce-list' }, data.settled.map((item) => h('div', { class: 'ce-list-item' },
      h('div', null, h('strong', null, rupiah(item.amount) + ' · ' + item.count + ' Top-up'),
        h('small', { class: 'ce-muted ce-keep' }, 'Ditandai ' + (item.settled_by ?? '—') + ', ' + dateTime(item.settled_at)))))) : null)));
}

export function renderAdminAccounts(host: HTMLElement, app: AppContext, embedded = false): void {
  const canManage = app.identity.permissions.includes('settlements.adjust');
  const list = h('div', { class: 'ce-stack ce-acct' });
  const moneyMap = h('div', { class: 'ce-stack' });
  const danaDenda = h('div', { class: 'ce-stack' });
  const qris = h('div', { class: 'ce-stack' });

  async function load(): Promise<void> {
    mount(list, skeleton(3));
    try {
      const { data } = await get<Account[]>('admin/accounts');
      void loadMoneyMap(moneyMap, data, canManage, () => { void load(); });
      void loadDanaDenda(danaDenda);
      void loadQris(qris, data, canManage, () => { void load(); });
      if (!data.length) { mount(list, emptyState('wallet', 'Belum Ada Rekening', 'Tambah Rekening Saldo Dan/Atau Rekening Klaim TF Untuk Mulai Mencatat Mutasi.')); return; }
      mount(list, dataTable([{ label: 'Rekening', title: true }, { label: 'Tipe' }, { label: 'Bank Dan Nomor' }, { label: 'Saldo Berjalan', num: true }, { label: 'Status' }, { label: 'Aksi', action: true }],
        data.map((account) => [
          h('div', null, h('strong', null, account.name), account.status === 'ACTIVE' ? null : [' ', h('span', { class: 'ce-phone-only' }, badge('Nonaktif', 'neutral'))]),
          badge(TYPE_LABEL[account.type] ?? account.type, account.type === 'SALDO' ? 'brand' : 'info' as Tone),
          [account.bank_name, account.account_number, account.account_holder ? 'a.n. ' + account.account_holder : null].filter(Boolean).join(' · ') || h('span', { class: 'ce-muted' }, 'Belum Ada Info Bank'),
          h('strong', null, rupiah(account.balance)),
          account.status === 'ACTIVE' ? badge('Aktif', 'success') : badge('Nonaktif', 'neutral'),
          h('div', { class: 'ce-actions' },
            button('Riwayat', { size: 'sm', icon: 'history', onClick: () => openHistory(account) }),
            account.type === 'SALDO' && canManage ? button('Crosscheck', { size: 'sm', icon: 'check', onClick: () => openReconcile(account, () => { void load(); }) }) : null,
            canManage ? button('Ubah', { size: 'sm', icon: 'sliders', onClick: () => openEditDialog(account, () => { void load(); }) }) : null,
            canManage ? button('Koreksi', { size: 'sm', icon: 'file', onClick: () => openManualEntryDialog(account, () => { void load(); }) }) : null),
        ]), { actionsBelow: true }));
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Data Tidak Dapat Dimuat.', () => { void load(); })); }
  }

  mount(host, h('div', { class: 'ce-stack' },
    embedded ? null : h('h1', { class: 'ce-page-title' }, 'Rekening'),
    hubHead('Rekening Saldo Adalah Kas Riil Perusahaan (Top-up Driver Masuk, Biaya Operasional Keluar). Rekening Klaim TF Hanya Tempat Lewat Uang Pelanggan Sebelum Diteruskan Ke Driver — Bukan Uang Perusahaan.',
      canManage ? button('Tambah Rekening', { variant: 'primary', icon: 'plus', onClick: () => openAccountDialog(() => { void load(); }) }) : null),
    qris, moneyMap, danaDenda, list));
  void load();
}
