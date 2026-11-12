/** Aturan gaji yang tidak butuh database, dipisah supaya laporan keuangan bisa memakainya tanpa mengimpor modul gaji (menghindari impor melingkar). */
export const DEFAULTS = { baseSalary: 700_000, incentiveBps: 300, bpjstkMonthly: 28_400, bpjstkCompanyBps: 6000 } as const;

/** Splits a BPJSTK total into the company's share and the part deducted from the salary; the Owner's is fully company-paid. */
export function bpjstkSplit(total: number, companyBps: number, isOwner: boolean): { company: number; employee: number } {
  const employee = isOwner ? 0 : Math.round((total * (10_000 - companyBps)) / 10_000);
  return { company: total - employee, employee };
}

/** Tanggal terakhir bulan kerja 'YYYY-MM' (tanggal pencatatan biaya gaji di Laba Rugi). */
export function monthEndOf(periodMonth: string): string {
  const [year, month] = periodMonth.split('-').map(Number) as [number, number];
  return periodMonth + '-' + String(new Date(Date.UTC(year, month, 0)).getUTCDate()).padStart(2, '0');
}
