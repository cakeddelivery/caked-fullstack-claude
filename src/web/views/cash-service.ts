import { CASH_KIND_LABEL, cashAccountText, cashCustomerTotal, type CashDetail, type CashKind } from '../../shared/cash-service.js';
import type { CashRequest } from '../../modules/orders/contracts.js';
import { get } from '../ui/api.js';
import { button, field, toast, type Field, keyValues } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { rupiah } from '../ui/format.js';

/** Tarik/Setor Tunai on screen (Cak Ed, 23 Des 2026): the order form's money fields, and the card every role reads. */
export type CashOptions = { admin_fee: number; accounts: { id: string; bank_name: string | null; account_number: string | null; account_holder: string | null }[] };

export type CashFields = {
  kind: () => CashKind | null;
  root: HTMLElement;
  /** Fields to check before sending, for the chosen kind. */
  fields: () => Field[];
  /** Null until Setor or Tarik is chosen and its fields are filled. */
  value: () => CashRequest | null;
  onChange: (listener: () => void) => void;
};

/** `driverAccount`: only Admin's Order Manual may send the transfer to the Driver; the customer sees the rekening TF Cak Ed alone. */
export function cashFields({ driverAccount = false }: { driverAccount?: boolean } = {}): CashFields {
  const kind = field({ name: 'cash_kind', label: 'Jenis Transaksi', required: true, buttons: true, options: [{ value: 'SETOR', label: 'Setor Tunai' }, { value: 'TARIK', label: 'Tarik Tunai' }] });
  const amount = field({ name: 'cash_amount', label: 'Nominal Uang (Rp)', required: true, type: 'number', inputmode: 'numeric', min: 1000, placeholder: '500000' });
  const bank = field({ name: 'cash_bank', label: 'Bank / E-Wallet Tujuan', required: true, maxlength: 60, placeholder: 'BCA, BRI, Dana…' });
  const number = field({ name: 'cash_account', label: 'Nomor Rekening Tujuan', required: true, inputmode: 'numeric', maxlength: 30 });
  const holder = field({ name: 'cash_holder', label: 'Atas Nama', required: true, maxlength: 120, capitalize: true });
  const payTo = field({ name: 'cash_pay_to', label: 'Transfer Ke Rekening', required: true, options: driverAccount ? [{ value: 'DRIVER', label: 'Rekening Driver' }] : [] });
  const note = h('small', { class: 'ce-hint ce-keep' });
  const setor = h('div', { class: 'ce-stack' }, bank.root, number.root, holder.root);
  const tarik = h('div', { class: 'ce-stack' }, payTo.root);
  const root = h('div', { class: 'ce-stack' }, kind.root, amount.root, setor, tarik, note);
  const chosen = (): CashKind | null => (kind.value() === 'SETOR' || kind.value() === 'TARIK' ? (kind.value() as CashKind) : null);
  const sync = (): void => {
    const now = chosen();
    setor.hidden = now !== 'SETOR'; tarik.hidden = now !== 'TARIK';
    for (const part of [bank, number, holder]) part.input.required = now === 'SETOR';
    payTo.input.required = now === 'TARIK';
    note.textContent = now === 'SETOR' ? 'Alamat di atas adalah tempat Driver mengambil uang. Bayar tunai ke Driver: Nominal, Ongkir, dan Biaya Admin. Bukti transfer dikirim ke invoice.'
      : now === 'TARIK' ? 'Alamat di atas adalah tempat uang diantar. Transfer Nominal, Ongkir, dan Biaya Admin ke rekening yang dipilih, lalu kirim buktinya ke Driver.' : '';
  };
  kind.input.addEventListener('change', sync);
  sync();
  // The rekening TF Cak Ed are read from the server; the Driver's own account is shown once a driver has the order.
  void get<CashOptions>('marketplace/cash-options', { anonymous: true }).then(({ data }) => {
    for (const account of data.accounts) payTo.input.append(h('option', { value: account.id }, 'Rekening TF Cak Ed · ' + cashAccountText(account)));
  }, () => { toast('Daftar Rekening TF Gagal Dimuat. Muat Ulang Halaman.', 'error'); });
  return {
    kind: chosen,
    root,
    fields: () => [kind, amount, ...(chosen() === 'SETOR' ? [bank, number, holder] : chosen() === 'TARIK' ? [payTo] : [])],
    value: () => {
      const now = chosen(); const money = Number(amount.value());
      if (!now || !Number.isInteger(money) || money < 1000) return null;
      if (now === 'SETOR') return { kind: 'SETOR', amount: money, bank_name: bank.value(), account_number: number.value(), account_holder: holder.value() };
      return { kind: 'TARIK', amount: money, pay_to: payTo.value() };
    },
    onChange: (listener) => { for (const part of [kind, amount]) part.input.addEventListener('change', listener); },
  };
}

async function copyText(text: string): Promise<void> {
  try { await navigator.clipboard.writeText(text); toast('Nomor Rekening Disalin.', 'success'); }
  catch { toast('Salin Manual: Tekan Lama Pada Nomor Rekening.', 'info'); }
}

/** The message a driver (or customer) sends with the account and the amount of a Tarik transfer. */
export function cashAccountMessage(cash: CashDetail, total: number, orderCode: string): string {
  return 'Order ' + orderCode + ' — Tarik Tunai ' + rupiah(cash.amount) + '.\nSilakan transfer ' + rupiah(cashCustomerTotal(cash, total)) + ' (Nominal + Ongkir + Biaya Admin) ke ' + cashAccountText(cash) + '.\nLalu kirim bukti transfernya di chat ini.';
}

export type CashReader = 'DRIVER' | 'CUSTOMER' | 'ADMIN';

/** The money of the order for one reader: the Nominal, what is collected or transferred in all, and the account. */
export function cashBlock(cash: CashDetail, total: number, reader: CashReader): HTMLElement {
  const account = cashAccountText(cash);
  const waiting = cash.channel === 'DRIVER' && !account;
  const totalLabel = cash.kind === 'SETOR' ? (reader === 'DRIVER' ? 'Uang Yang Diterima Dari Pelanggan' : 'Bayar Tunai Ke Driver') : (reader === 'DRIVER' ? 'Pelanggan Transfer' : 'Total Transfer');
  const block = h('div', { class: 'ce-stack' });
  mount(block,
    keyValues([
      ['Jenis', CASH_KIND_LABEL[cash.kind]],
      ...(reader !== 'CUSTOMER' ? [['Uang Ditangani', cash.handler === 'ADMIN' ? 'Admin (Biaya Admin Masuk Cak Ed)' : cash.handler === 'DRIVER' ? 'Driver (Biaya Admin Hak Driver)' : 'Belum Dipilih'] as const] : []),
      ['Nominal', rupiah(cash.amount)], ['Ongkir + Biaya Admin', rupiah(total)], [totalLabel, h('strong', null, rupiah(cashCustomerTotal(cash, total)))],
      [cash.kind === 'SETOR' ? 'Setor Ke Rekening' : cash.channel === 'DRIVER' ? 'Rekening Driver' : 'Rekening Cak Ed', waiting ? (reader === 'ADMIN' ? 'Driver Belum Ditugaskan Atau Belum Punya Rekening' : 'Tampil Setelah Driver Ditugaskan') : account],
      ...(cash.kind === 'SETOR' && reader === 'DRIVER' ? [['Uang Yang Ditransfer Driver', rupiah(cash.amount)] as const] : []),
      ...(cash.deposit_account && reader !== 'CUSTOMER' ? [['Driver Setor Ke', cash.deposit_account] as const] : []),
      ...(cash.handler === 'ADMIN' && reader !== 'CUSTOMER' ? [['Transfer Admin', cash.admin_proof_file_id ? 'Sudah Ditransfer' : cash.kind === 'TARIK' ? 'Menunggu, Ke Rekening Driver' : 'Menunggu, Ke Rekening Tujuan'] as const] : []),
    ]),
    cash.account_number ? h('div', { class: 'ce-actions ce-actions-row' }, button('Salin No. Rekening', { size: 'sm', icon: 'file', onClick: () => { void copyText(cash.account_number!); } })) : null);
  return block;
}
