import type { AppContext } from '../session.js';
import { get, post, put } from '../ui/api.js';
import { badge, button, dataTable, emptyState, errorState, field, formDialog, openDialog, pageHead, skeleton, type Tone } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { rupiah } from '../ui/format.js';

type Account = { id: string; name: string; type: 'SALDO' | 'PASS_THROUGH'; bank_name: string | null; account_number: string | null; opening_balance: number; status: 'ACTIVE' | 'INACTIVE'; balance: number };
type AccountTx = { id: string; direction: 'IN' | 'OUT'; amount: number; source: string; business_date: string; description: string | null; created_by: string | null; created_at: string };

const TYPE_LABEL: Record<string, string> = { SALDO: 'Saldo (kas perusahaan)', PASS_THROUGH: 'Klaim TF (pass-through)' };
const SOURCE_LABEL: Record<string, string> = {
  OPENING_BALANCE: 'Saldo awal', DRIVER_DEPOSIT: 'Top-up driver', OPERATING_EXPENSE: 'Biaya operasional', OPERATING_EXPENSE_REVERSAL: 'Pembatalan biaya',
  CLAIM_RECEIVED: 'Transfer pelanggan (klaim TF)', CLAIM_PAYOUT: 'Bayar klaim TF ke driver', MANUAL: 'Koreksi manual',
};
/** Add and edit forms open as a drawer so the list stays the main thing on the page. */
const drawerForm = (options: Parameters<typeof formDialog>[0]) => formDialog({ ...options, variant: 'drawer' });

function openAccountDialog(onSaved: () => void): void {
  const name = field({ name: 'name', label: 'Nama rekening', required: true, placeholder: 'mis. BRI CV Pradipta', capitalize: true });
  const type = field({ name: 'type', label: 'Tipe', required: true, options: [{ value: 'SALDO', label: 'Saldo (kas perusahaan)' }, { value: 'PASS_THROUGH', label: 'Klaim TF (pass-through)' }] });
  const bankName = field({ name: 'bank_name', label: 'Nama bank', placeholder: 'mis. BRI', capitalize: true });
  const accountNumber = field({ name: 'account_number', label: 'Nomor rekening' });
  const openingBalance = field({ name: 'opening_balance', label: 'Saldo awal (Rp)', type: 'number', min: 0, value: '0' });
  drawerForm({
    title: 'Tambah rekening', fields: [name, type, bankName, accountNumber, openingBalance], submitLabel: 'Simpan', successMessage: 'Rekening ditambahkan.',
    intro: 'Rekening Saldo hanya boleh satu aktif — dipakai untuk top-up driver dan biaya operasional. Rekening Klaim TF bisa lebih dari satu, dipakai untuk lacak transfer pelanggan yang diteruskan ke driver.',
    onSubmit: async () => {
      await post('admin/accounts', { name: name.value(), type: type.value(), bank_name: bankName.value() || undefined, account_number: accountNumber.value() || undefined, opening_balance: Number(openingBalance.value()) || 0 });
      onSaved();
    },
  });
}

function openEditDialog(account: Account, onSaved: () => void): void {
  const name = field({ name: 'name', label: 'Nama rekening', required: true, value: account.name, capitalize: true });
  const bankName = field({ name: 'bank_name', label: 'Nama bank', value: account.bank_name ?? '', capitalize: true });
  const accountNumber = field({ name: 'account_number', label: 'Nomor rekening', value: account.account_number ?? '' });
  const openingBalance = field({ name: 'opening_balance', label: 'Saldo awal (Rp)', type: 'number', min: 0, value: String(account.opening_balance) });
  const status = field({ name: 'status', label: 'Status', required: true, options: [{ value: 'ACTIVE', label: 'Aktif' }, { value: 'INACTIVE', label: 'Nonaktif' }] });
  status.input.value = account.status;
  drawerForm({
    title: 'Ubah rekening', fields: [name, bankName, accountNumber, openingBalance, status], submitLabel: 'Simpan', successMessage: 'Rekening diperbarui.',
    onSubmit: async () => {
      await put('admin/accounts/' + account.id, { name: name.value(), bank_name: bankName.value() || null, account_number: accountNumber.value() || null, opening_balance: Number(openingBalance.value()) || 0, status: status.value() });
      onSaved();
    },
  });
}

function openManualEntryDialog(account: Account, onSaved: () => void): void {
  const direction = field({ name: 'direction', label: 'Arah', required: true, options: [{ value: 'IN', label: 'Masuk' }, { value: 'OUT', label: 'Keluar' }] });
  const amount = field({ name: 'amount', label: 'Nominal (Rp)', type: 'number', required: true, min: 1 });
  const reason = field({ name: 'reason', label: 'Alasan', required: true, multiline: true, placeholder: 'mis. biaya admin bank, koreksi selisih', capitalize: true });
  drawerForm({
    title: 'Koreksi manual — ' + account.name, fields: [direction, amount, reason], submitLabel: 'Simpan', successMessage: 'Koreksi tercatat.',
    onSubmit: async () => {
      await post('admin/accounts/' + account.id + '/manual-entry', { direction: direction.value(), amount: Number(amount.value()), reason: reason.value() });
      onSaved();
    },
  });
}

/** Mutasi of one account, opened from its row so the account table stays one row per account. */
function openHistory(account: Account): void {
  const body = h('div', { class: 'ce-stack' }, skeleton(3));
  openDialog({ title: 'Mutasi · ' + account.name, body, variant: 'drawer' });
  async function load(): Promise<void> {
    mount(body, skeleton(3));
    try {
      const { data } = await get<AccountTx[]>('admin/accounts/' + account.id + '/transactions?limit=50');
      if (!data.length) { mount(body, emptyState('history', 'Belum ada mutasi', 'Mutasi otomatis muncul saat ada top-up, biaya operasional, atau klaim TF yang melibatkan rekening ini.')); return; }
      mount(body, dataTable([{ label: 'Keterangan', title: true }, { label: 'Tanggal' }, { label: 'Jumlah', num: true }],
        data.map((row) => [
          h('div', null, h('strong', null, SOURCE_LABEL[row.source] ?? row.source), row.description ? h('small', { class: 'ce-hint ce-block' }, row.description) : null, row.created_by ? h('small', { class: 'ce-hint ce-block' }, row.created_by) : null),
          row.business_date,
          h('strong', { class: row.direction === 'IN' ? 'ce-money-in' : 'ce-money-out' }, (row.direction === 'IN' ? '+ ' : '- ') + rupiah(row.amount)),
        ])));
    } catch (error) { mount(body, errorState(error instanceof Error ? error.message : 'Riwayat tidak dapat dimuat.', () => { void load(); })); }
  }
  void load();
}

/** Owner/Finance view of the real company bank accounts — the Saldo account (driver top-ups, opex) and Klaim TF pass-through accounts, kept separate per the Owner's actual business model. */
export function renderAdminAccounts(host: HTMLElement, app: AppContext, embedded = false): void {
  const canManage = app.identity.permissions.includes('settlements.adjust');
  const list = h('div', { class: 'ce-stack' });

  async function load(): Promise<void> {
    mount(list, skeleton(3));
    try {
      const { data } = await get<Account[]>('admin/accounts');
      if (!data.length) { mount(list, emptyState('wallet', 'Belum ada rekening', 'Tambah rekening Saldo dan/atau rekening Klaim TF untuk mulai mencatat mutasi.')); return; }
      mount(list, dataTable([{ label: 'Rekening', title: true }, { label: 'Tipe' }, { label: 'Bank dan nomor' }, { label: 'Saldo berjalan', num: true }, { label: 'Status' }, { label: 'Aksi', action: true }],
        data.map((account) => [
          h('strong', null, account.name),
          badge(TYPE_LABEL[account.type] ?? account.type, account.type === 'SALDO' ? 'brand' : 'info' as Tone),
          [account.bank_name, account.account_number].filter(Boolean).join(' · ') || h('span', { class: 'ce-muted' }, 'Belum ada info bank'),
          h('strong', null, rupiah(account.balance)),
          account.status === 'ACTIVE' ? badge('Aktif', 'success') : badge('Nonaktif', 'neutral'),
          h('div', { class: 'ce-actions' },
            button('Riwayat', { size: 'sm', icon: 'history', onClick: () => openHistory(account) }),
            canManage ? button('Ubah', { size: 'sm', icon: 'sliders', onClick: () => openEditDialog(account, () => { void load(); }) }) : null,
            canManage ? button('Koreksi', { size: 'sm', icon: 'file', onClick: () => openManualEntryDialog(account, () => { void load(); }) }) : null),
        ])));
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Data tidak dapat dimuat.', () => { void load(); })); }
  }

  mount(host, h('div', { class: 'ce-stack' },
    embedded ? null : h('h1', { class: 'ce-page-title' }, 'Rekening'),
    pageHead('Rekening', 'Rekening Saldo adalah kas riil perusahaan (top-up driver masuk, biaya operasional keluar). Rekening Klaim TF hanya tempat lewat uang pelanggan sebelum diteruskan ke driver — bukan uang perusahaan.',
      canManage ? button('Tambah rekening', { variant: 'primary', icon: 'plus', onClick: () => openAccountDialog(() => { void load(); }) }) : null),
    list));
  void load();
}
