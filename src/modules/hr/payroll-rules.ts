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

/**
 * Aturan gaji harian Admin OPS (Cak Ed, 23 Des 2026): insentif order ramai, lembur per 30 menit penuh, dan potongan
 * telat. Jam kerja mengikuti dua shift tetap (15 Nov 2026): absen masuk sebelum 12.00 = Shift 1, sesudahnya Shift 2.
 * Jam dihitung dalam menit sejak 00.00 WIB.
 */
export const SHIFT_HOURS = 7.5;
const SHIFT_1 = { start: 7 * 60, end: 14 * 60 + 30 };
const SHIFT_2 = { start: 14 * 60 + 30, end: 22 * 60 };
export const LATE_HALF_AFTER_MINUTES = 10;
export const LATE_ABSENT_AFTER_MINUTES = 30;
export const OVERTIME_BLOCK_MINUTES = 30;

export type OpsDayPay = { late_minutes: number; absent: boolean; late_deduction: number; overtime_blocks: number; overtime_amount: number };

/** One day of one admin. More than 10 minutes late takes half the daily rate. More than 30 counts as not present: the
 * day stays in the salary and is cut in full, so the slip shows the loss (Cak Ed, 27 Des 2026), and earns no overtime. */
export function opsDayPay(dailyRate: number, checkInMinute: number, checkOutMinute: number | null): OpsDayPay {
  const shift = checkInMinute < 12 * 60 ? SHIFT_1 : SHIFT_2;
  const late = Math.max(checkInMinute - shift.start, 0);
  if (late > LATE_ABSENT_AFTER_MINUTES) return { late_minutes: late, absent: true, late_deduction: dailyRate, overtime_blocks: 0, overtime_amount: 0 };
  const blocks = checkOutMinute === null ? 0 : Math.floor(Math.max(checkOutMinute - shift.end, 0) / OVERTIME_BLOCK_MINUTES);
  return {
    late_minutes: late, absent: false, late_deduction: late > LATE_HALF_AFTER_MINUTES ? Math.round(dailyRate / 2) : 0,
    overtime_blocks: blocks, overtime_amount: Math.round((blocks * dailyRate * OVERTIME_BLOCK_MINUTES) / (SHIFT_HOURS * 60)),
  };
}

/** Each admin's share of one day's order incentive: every order above the threshold, divided among those on duty. */
export function orderIncentiveShare(completedOrders: number, threshold: number, perOrder: number, adminsOnDuty: number): number {
  return adminsOnDuty > 0 ? Math.floor((Math.max(completedOrders - threshold, 0) * perOrder) / adminsOnDuty) : 0;
}
