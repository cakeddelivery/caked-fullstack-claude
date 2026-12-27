/**
 * Layanan Tarik/Setor Tunai (Cak Ed, 23 Des 2026). One address only. The Nominal is the customer's own money passing through:
 * it is never part of the order total, ongkir, setoran or omzet, which hold only Ongkir and Biaya Admin.
 */
export const CASH_SERVICE_CODE = 'ED_CASH';
export type CashKind = 'SETOR' | 'TARIK';
/** TARIK only: where the customer transfers the money. DRIVER = the assigned driver's own account, COMPANY = a rekening TF Cak Ed. */
export type CashChannel = 'DRIVER' | 'COMPANY';

/** Who handles the money, chosen by the assigned driver (Cak Ed, 27 Des 2026). DRIVER: the Biaya Admin is the driver's (setoran, omset, reward). ADMIN: all of it is Cak Ed's. */
export type CashHandler = 'DRIVER' | 'ADMIN';

export type CashDetail = {
  kind: CashKind;
  handler?: CashHandler;
  /** SETOR handled by Admin: the rekening Cak Ed the driver moves the customer's cash to. */
  deposit_account?: string;
  /** Handled by Admin: the company's own transfer proof. SETOR: to the destination (the customer reads it). TARIK: to the driver's rekening. */
  admin_proof_file_id?: string | null;
  amount: number;
  /** TARIK only. */
  channel?: CashChannel;
  /** COMPANY only: the Cak Ed account chosen at order time. */
  account_id?: string;
  /** SETOR: the account the driver transfers to. TARIK to COMPANY: the Cak Ed account. TARIK to DRIVER: filled from the driver's profile when read. */
  bank_name?: string | null;
  account_number?: string | null;
  account_holder?: string | null;
  /** TARIK only: the customer's own transfer proof. */
  proof_file_id?: string | null;
};

export const CASH_KIND_LABEL: Record<CashKind, string> = { SETOR: 'Setor Tunai', TARIK: 'Tarik Tunai' };

/** Services done at one address: the pickup and the destination are the same place (Ed-Random, Tarik/Setor Tunai). */
export const isOnePlaceService = (code: string | null | undefined): boolean => code === 'ED_RANDOM' || code === CASH_SERVICE_CODE;

const rupiah = (value: number): string => 'Rp' + String(Math.round(value)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');

export const cashAccountText = (detail: Pick<CashDetail, 'bank_name' | 'account_number' | 'account_holder'>): string =>
  detail.account_number ? [detail.bank_name, detail.account_number].filter(Boolean).join(' ') + (detail.account_holder ? ' a.n. ' + detail.account_holder : '') : '';

/** The order's one-line description, so every list, notification and invoice already says what the driver has to do. */
export function cashSummary(detail: CashDetail): string {
  const head = CASH_KIND_LABEL[detail.kind] + ' ' + rupiah(detail.amount);
  if (detail.kind === 'SETOR') return head + ' ke ' + cashAccountText(detail);
  return head + ' (transfer ke ' + (detail.channel === 'DRIVER' ? 'Rekening Driver' : cashAccountText(detail)) + ')';
}

/** What the customer pays in all: the Nominal plus Ongkir and Biaya Admin (the order total). */
export const cashCustomerTotal = (detail: Pick<CashDetail, 'amount'>, orderTotal: number): number => detail.amount + orderTotal;
