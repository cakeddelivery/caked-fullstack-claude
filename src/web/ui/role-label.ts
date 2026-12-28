/** One Indonesian name per role, so no screen shows the stored code (audit 28 Des 2026). */
export const ROLE_LABEL: Record<string, string> = {
  OWNER: 'Owner', OPS_ADMIN: 'Admin OPS', HRD: 'HRD', FINANCE_ADMIN: 'Admin Keuangan', DRIVER: 'Driver', MERCHANT: 'Merchant', CUSTOMER: 'Pelanggan', DUTY_PHONE: 'HP Cak Ed', REPORT_READER: 'Pembaca Laporan',
};
export const roleLabel = (code: string): string => ROLE_LABEL[code] ?? code;
