/**
 * One printable document per report: the same content feeds the Excel file (server) and the JPG (browser), so the
 * two never disagree. Amounts stay numeric here; each side formats them for its own output.
 */

export const REPORT_TYPES = ['laba-rugi', 'arus-kas', 'neraca', 'topup-klaim'] as const;
export type ReportType = (typeof REPORT_TYPES)[number];

export type ReportCell = string | number;
export type ReportColumn = { label: string; kind: 'text' | 'idr' | 'count' };
export type ReportRow = { cells: ReportCell[]; strong?: boolean };
export type ReportTable = { title: string; columns: ReportColumn[]; rows: ReportRow[] };
export type ReportDocument = {
  type: ReportType; title: string; period: string; generated_at: string;
  company: { name: string; address: string | null; phone: string | null; logo_url: string | null };
  tables: ReportTable[];
};

export type LabaRugiData = { period?: { from: string; to: string }; revenue: number; merchant_revenue?: number; other_revenue?: number; reward_expense: number; operating_expense: number; net: number; operating_expense_by_category: { category: string; amount: number }[]; components?: { key: string; label: string; kind: 'income' | 'expense'; amount: number }[] };
export type ArusKasData = { period?: { from: string; to: string }; opening_cash?: number; closing_cash?: number; other_movement?: number; operating: { cash_in: { driver_topup: number; other_income?: number }; cash_out: { operating_expense: number; driver_refund?: number } }; financing?: { capital: number }; reallocation?: { reward_to_driver_balance: number; collector_fee_to_driver_balance: number }; net_cash_flow: number };
export type NeracaData = {
  as_of: string; assets: { cash: number; pass_through_cash?: number; claim_money_pending?: number; receivable_from_drivers: number; receivable_from_merchants?: number; total: number };
  liabilities: { payable_to_drivers: number; payable_transfer_claims: number; payable_bpjs_drivers?: number; payable_salary?: number; payable_tax?: number; total: number };
  equity: { paid_in_capital?: number; prive?: number; retained_earnings: number; unclassified_corrections?: number; total?: number }; unreconciled_difference: number; pass_through_accounts: { name: string; balance: number }[];
};
export type TopupKlaimData = { deposits: Record<string, { count: number; amount: number }>; claims: Record<string, { count: number; amount: number }> };

const DEPOSIT_LABEL: Record<string, string> = { PENDING_REVIEW: 'Menunggu verifikasi', APPROVED: 'Terverifikasi', REJECTED: 'Ditolak' };
const CLAIM_LABEL: Record<string, string> = { SUBMITTED: 'Diajukan', PAID_OUT: 'Dibayar', REJECTED: 'Ditolak' };
const TITLES: Record<ReportType, string> = { 'laba-rugi': 'Laporan Laba Rugi', 'arus-kas': 'Laporan Arus Kas', neraca: 'Neraca', 'topup-klaim': 'Laporan Top-up dan Klaim Transfer' };

type Meta = { days: number; company: ReportDocument['company']; generatedAt: string; asOf: string };
export type ReportData = { 'laba-rugi'?: LabaRugiData; 'arus-kas'?: ArusKasData; neraca?: NeracaData; 'topup-klaim'?: TopupKlaimData };

const periodOf = (days: number, asOf: string, range?: { from: string; to: string }): string => (range ? range.from + ' s.d. ' + range.to : days + ' hari terakhir, s.d. ' + asOf);

export function composeReportDocument(type: ReportType, data: ReportData, meta: Meta): ReportDocument {
  const base = { type, title: TITLES[type], generated_at: meta.generatedAt, company: meta.company };
  if (type === 'laba-rugi') {
    const d = data['laba-rugi']!;
    return { ...base, period: periodOf(meta.days, meta.asOf, d.period), tables: [{
      title: 'Laba rugi', columns: [{ label: 'Keterangan', kind: 'text' }, { label: 'Jumlah (Rp)', kind: 'idr' }],
      rows: d.components?.length
        ? [
          ...d.components.filter((row) => row.kind === 'income' && row.key !== 'KOREKSI_POTONGAN').filter((row) => row.amount).map((row) => ({ cells: [row.label, row.amount] })),
          ...d.components.filter((row) => row.key === 'KOREKSI_POTONGAN' && row.amount).map((row) => ({ cells: [row.label, row.amount] })),
          ...d.components.filter((row) => row.kind === 'expense' && row.key !== 'BIAYA_OPERASIONAL').filter((row) => row.amount).map((row) => ({ cells: [row.label, -row.amount] })),
          ...d.operating_expense_by_category.map((row) => ({ cells: ['   Biaya operasional: ' + row.category, -row.amount] })),
          { cells: ['Total biaya operasional', -d.operating_expense], strong: true },
          { cells: ['Laba bersih', d.net], strong: true },
        ]
        : [
          { cells: ['Pendapatan (komisi + iuran + denda)', d.revenue] },
          ...(d.merchant_revenue ? [{ cells: ['Biaya admin Merchant', d.merchant_revenue] }] : []),
          ...(d.other_revenue ? [{ cells: ['Iklan banner, bunga bank dan pendapatan lain', d.other_revenue] }] : []),
          { cells: ['Biaya reward', -d.reward_expense] },
          ...d.operating_expense_by_category.map((row) => ({ cells: ['   Biaya operasional: ' + row.category, -row.amount] })),
          { cells: ['Total biaya operasional', -d.operating_expense], strong: true },
          { cells: ['Laba bersih', d.net], strong: true },
        ],
    }] };
  }
  if (type === 'arus-kas') {
    const d = data['arus-kas']!;
    return { ...base, period: periodOf(meta.days, meta.asOf, d.period), tables: [{
      title: 'Arus kas operasi', columns: [{ label: 'Keterangan', kind: 'text' }, { label: 'Jumlah (Rp)', kind: 'idr' }],
      rows: [
        ...(d.opening_cash !== undefined ? [{ cells: ['Kas awal periode', d.opening_cash] }] : []),
        { cells: ['Kas masuk (top-up driver)', d.operating.cash_in.driver_topup] },
        ...(d.operating.cash_in.other_income ? [{ cells: ['Kas masuk (bunga bank dan pendapatan lain)', d.operating.cash_in.other_income] }] : []),
        { cells: ['Kas keluar (biaya operasional)', -d.operating.cash_out.operating_expense] },
        ...(d.operating.cash_out.driver_refund ? [{ cells: ['Kas keluar (refund saldo driver resign)', -d.operating.cash_out.driver_refund] }] : []),
        ...(d.financing?.capital ? [{ cells: ['Pendanaan: modal masuk', d.financing.capital] }] : []),
        { cells: ['Arus kas bersih', d.net_cash_flow], strong: true },
        ...(d.other_movement ? [{ cells: ['Mutasi lain (koreksi manual, pembatalan lintas periode)', d.other_movement] }] : []),
        ...(d.closing_cash !== undefined ? [{ cells: ['Kas akhir periode', d.closing_cash], strong: true }] : []),
        ...(d.reallocation ? [
          { cells: ['Pindah ke saldo driver (uang tetap di rekening): reward harian dan bulanan', d.reallocation.reward_to_driver_balance] },
          { cells: ['Pindah ke saldo driver (uang tetap di rekening): biaya collector', d.reallocation.collector_fee_to_driver_balance] },
        ] : []),
      ],
    }] };
  }
  if (type === 'neraca') {
    const d = data.neraca!;
    return { ...base, period: 'Per ' + d.as_of, tables: [
      { title: 'Aset', columns: [{ label: 'Keterangan', kind: 'text' }, { label: 'Jumlah (Rp)', kind: 'idr' }], rows: [
        { cells: ['Kas rekening Saldo', d.assets.cash] }, { cells: ['Kas rekening penampung', d.assets.pass_through_cash ?? 0] }, { cells: ['Uang klaim TF di rekening', d.assets.claim_money_pending ?? 0] },
        { cells: ['Piutang driver', d.assets.receivable_from_drivers] }, { cells: ['Piutang Merchant', d.assets.receivable_from_merchants ?? 0] }, { cells: ['Total aset', d.assets.total], strong: true },
      ] },
      { title: 'Kewajiban dan ekuitas', columns: [{ label: 'Keterangan', kind: 'text' }, { label: 'Jumlah (Rp)', kind: 'idr' }], rows: [
        { cells: ['Utang ke driver', d.liabilities.payable_to_drivers] }, { cells: ['Utang klaim TF', d.liabilities.payable_transfer_claims] }, { cells: ['Utang BPJS driver', d.liabilities.payable_bpjs_drivers ?? 0] }, { cells: ['Utang gaji', d.liabilities.payable_salary ?? 0] }, { cells: ['Utang pajak', d.liabilities.payable_tax ?? 0] },
        { cells: ['Total kewajiban', d.liabilities.total], strong: true },
        { cells: ['Modal disetor (termasuk saldo awal)', d.equity.paid_in_capital ?? 0] }, ...(d.equity.prive ? [{ cells: ['Prive', d.equity.prive] }] : []), { cells: ['Laba ditahan', d.equity.retained_earnings] },
        ...(d.equity.unclassified_corrections ? [{ cells: ['Koreksi lama belum berjenis', d.equity.unclassified_corrections] }] : []),
        { cells: ['Selisih', d.unreconciled_difference], strong: true },
      ] },
      { title: 'Rekening Klaim TF (pass-through)', columns: [{ label: 'Rekening', kind: 'text' }, { label: 'Saldo (Rp)', kind: 'idr' }], rows: d.pass_through_accounts.length
        ? d.pass_through_accounts.map((row) => ({ cells: [row.name, row.balance] }))
        : [{ cells: ['Belum ada rekening Klaim TF', 0] }] },
    ] };
  }
  const d = data['topup-klaim']!;
  const table = (title: string, labels: Record<string, string>, entries: Record<string, { count: number; amount: number }>): ReportTable => ({
    title, columns: [{ label: 'Status', kind: 'text' }, { label: 'Jumlah', kind: 'count' }, { label: 'Nominal (Rp)', kind: 'idr' }],
    rows: Object.entries(entries).map(([status, value]) => ({ cells: [labels[status] ?? status, value.count, value.amount] })),
  });
  return { ...base, period: periodOf(meta.days, meta.asOf), tables: [
    table('Top-up saldo driver', DEPOSIT_LABEL, d.deposits),
    table('Klaim transfer', CLAIM_LABEL, d.claims),
  ] };
}
