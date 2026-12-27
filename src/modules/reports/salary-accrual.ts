import { and, eq, gte, inArray, isNull, like, lte, ne, sql } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { driverBalanceEntries, operatingExpenses, payrollSlips, roles, salaryWithdrawals, staffAttendance, staffProfiles, userRoles, users } from '../../db/schema.js';
import { DEFAULTS, bpjstkSplit, monthEndOf } from '../hr/payroll-rules.js';
import { commissionCorrectionOf } from './accounting.js';
import { firstMonthFor } from '../finance/books-start.js';

/** Gaji dicatat per bulan kerja (Owner, 11 Nov 2026): biaya gaji masuk Laba Rugi di bulan orang itu bekerja, bukan bulan dibayar.
 * Gaji yang sudah dibayar membawa `accrual_date` di baris biayanya; gaji yang belum dibayar dihitung di sini sebagai
 * "Gaji (Belum Dibayar)" dan muncul di Neraca sebagai Utang Gaji. Dihitung mulai bulan uji coba (Nov 2026). */
export const SALARY_ACCRUAL_FROM = '2026-11';
export const UNPAID_SALARY_CATEGORY = 'Gaji (Belum Dibayar)';

export type UnpaidSalary = { date: string; party: string; description: string; amount: number };

const clampToToday = (date: string, today: string): string => (date > today ? today : date);

/** Slip gaji yang sudah dibuat tetapi belum dibayar, ditambah sisa kuota gaji Finance/Owner tiap bulan kerja yang belum diambil. */
export async function unpaidSalaryOf(db: Database, today: string): Promise<UnpaidSalary[]> {
  const found: UnpaidSalary[] = [];
  const currentMonth = today.slice(0, 7);
  const accrualFrom = await firstMonthFor(db, SALARY_ACCRUAL_FROM);

  const drafts = await db.select({ name: users.displayName, period: payrollSlips.periodMonth, total: sql<number>`${payrollSlips.totalAmount} + ${payrollSlips.kasbonDeduction}` }).from(payrollSlips)
    .innerJoin(users, eq(users.id, payrollSlips.userId)).where(eq(payrollSlips.status, 'DRAFT'));
  for (const slip of drafts) {
    if (slip.period < accrualFrom || slip.period > currentMonth || slip.total <= 0) continue;
    found.push({ date: clampToToday(monthEndOf(slip.period), today), party: slip.name, description: 'Slip gaji ' + slip.period + ' belum dibayar', amount: slip.total });
  }

  found.push(...await estimatedStaffSalary(db, today));

  const people = await db.select({ user_id: users.id, name: users.displayName, role: roles.code, quota: staffProfiles.monthlyQuota, bpjstk: staffProfiles.bpjstkMonthly, company_bps: staffProfiles.bpjstkCompanyBps }).from(users)
    .innerJoin(userRoles, eq(userRoles.userId, users.id)).innerJoin(roles, eq(roles.id, userRoles.roleId)).leftJoin(staffProfiles, eq(staffProfiles.userId, users.id))
    .where(and(inArray(roles.code, ['FINANCE_ADMIN', 'OWNER']), eq(userRoles.scopeType, 'GLOBAL'), eq(userRoles.status, 'ACTIVE'), isNull(userRoles.deletedAt), isNull(users.deletedAt), eq(users.status, 'ACTIVE')));
  const byUser = new Map<string, { name: string; quota: number; net: number }>();
  for (const person of people) {
    const quota = person.quota ?? 0;
    if (quota <= 0) continue;
    const isOwner = people.some((row) => row.user_id === person.user_id && row.role === 'OWNER');
    const split = bpjstkSplit(person.bpjstk ?? DEFAULTS.bpjstkMonthly, isOwner ? 10_000 : person.company_bps ?? DEFAULTS.bpjstkCompanyBps, isOwner);
    byUser.set(person.user_id, { name: person.name, quota, net: Math.max(quota - split.employee, 0) });
  }
  if (byUser.size) {
    const taken = await db.select({ user_id: salaryWithdrawals.userId, period: salaryWithdrawals.periodMonth, total: sql<number>`coalesce(sum(${salaryWithdrawals.amount}), 0)::int` }).from(salaryWithdrawals)
      .where(and(inArray(salaryWithdrawals.userId, [...byUser.keys()]), isNull(salaryWithdrawals.voidedAt))).groupBy(salaryWithdrawals.userId, salaryWithdrawals.periodMonth);
    const takenMap = new Map(taken.map((row) => [row.user_id + '|' + row.period, row.total]));
    for (let period = accrualFrom; period <= currentMonth; period = nextMonth(period)) {
      for (const [userId, person] of byUser) {
        const remaining = Math.max(person.net - (takenMap.get(userId + '|' + period) ?? 0), 0);
        if (remaining > 0) found.push({ date: clampToToday(monthEndOf(period), today), party: person.name, description: 'Sisa kuota gaji ' + period + ' belum diambil', amount: remaining });
      }
    }
  }
  return found;
}

const MONTH_NAMES = ['januari', 'februari', 'maret', 'april', 'mei', 'juni', 'juli', 'agustus', 'september', 'oktober', 'november', 'desember'];
/** Bulan kerja sebuah biaya "Gaji" yang dicatat manual: periode yang ditulis di keterangan ("2026-11" atau "November 2026");
 * bila tidak ada, gaji yang dibayar tanggal 1-10 dianggap gaji bulan sebelumnya (gajian tanggal 2), selain itu bulan tanggalnya. */
export function manualPeriodOf(description: string, date: string): string {
  const text = description.toLowerCase();
  const iso = /\b(20\d{2})-(0[1-9]|1[0-2])\b/.exec(text);
  if (iso) return iso[1] + '-' + iso[2];
  const named = new RegExp('\\b(' + MONTH_NAMES.join('|') + ')\\s+(20\\d{2})\\b').exec(text);
  if (named) return named[2] + '-' + String(MONTH_NAMES.indexOf(named[1]!) + 1).padStart(2, '0');
  const month = date.slice(0, 7);
  return Number(date.slice(8, 10)) <= 10 ? previousMonth(month) : month;
}

function previousMonth(period: string): string {
  const [year, month] = period.split('-').map(Number) as [number, number];
  return month === 1 ? (year - 1) + '-12' : year + '-' + String(month - 1).padStart(2, '0');
}

function nextMonth(period: string): string {
  const [year, month] = period.split('-').map(Number) as [number, number];
  return month === 12 ? (year + 1) + '-01' : year + '-' + String(month + 1).padStart(2, '0');
}

/**
 * Estimasi gaji Admin Ops dan HRD yang belum punya slip (Owner, 13 Nov 2026): tanpa ini biaya gaji mereka baru tampil
 * setelah slip dibuat. Admin Ops = hari hadir bulan itu x tarif harian, HRD = gaji pokok + insentif 3 persen dari
 * (komisi driver - reward) bulan itu; keduanya dikurangi bagian karyawan BPJSTK, sama seperti slip. Bulan berjalan
 * dihitung sampai hari ini dan berubah sampai slip dibuat. Slip DRAFT dihitung di atas; slip PAID sudah jadi biaya.
 */
async function estimatedStaffSalary(db: Database, today: string): Promise<UnpaidSalary[]> {
  const currentMonth = today.slice(0, 7);
  const accrualFrom = await firstMonthFor(db, SALARY_ACCRUAL_FROM);
  const rows = await db.select({ user_id: users.id, name: users.displayName, role: roles.code, daily_rate: staffProfiles.dailyRate, base_salary: staffProfiles.baseSalary, incentive_bps: staffProfiles.incentiveBps, bpjstk: staffProfiles.bpjstkMonthly, company_bps: staffProfiles.bpjstkCompanyBps }).from(users)
    .innerJoin(userRoles, eq(userRoles.userId, users.id)).innerJoin(roles, eq(roles.id, userRoles.roleId)).leftJoin(staffProfiles, eq(staffProfiles.userId, users.id))
    .where(and(inArray(roles.code, ['OPS_ADMIN', 'HRD']), eq(userRoles.scopeType, 'GLOBAL'), eq(userRoles.status, 'ACTIVE'), isNull(userRoles.deletedAt), isNull(users.deletedAt), eq(users.status, 'ACTIVE')));
  if (!rows.length) return [];
  const people = new Map<string, { name: string; hrd: boolean; dailyRate: number; baseSalary: number; incentiveBps: number; employeeShare: number }>();
  for (const row of rows) {
    const split = bpjstkSplit(row.bpjstk ?? DEFAULTS.bpjstkMonthly, row.company_bps ?? DEFAULTS.bpjstkCompanyBps, false);
    const known = people.get(row.user_id);
    people.set(row.user_id, { name: row.name, hrd: Boolean(known?.hrd) || row.role === 'HRD', dailyRate: row.daily_rate ?? 0, baseSalary: row.base_salary ?? DEFAULTS.baseSalary, incentiveBps: row.incentive_bps ?? DEFAULTS.incentiveBps, employeeShare: split.employee });
  }
  const ids = [...people.keys()];
  const slips = await db.select({ user_id: payrollSlips.userId, period: payrollSlips.periodMonth }).from(payrollSlips).where(and(inArray(payrollSlips.userId, ids), ne(payrollSlips.status, 'VOID')));
  const hasSlip = new Set(slips.map((slip) => slip.user_id + '|' + slip.period));
  // Gaji yang sudah dicatat manual sebagai biaya "Gaji" (tanpa slip) atas nama orang itu di bulan kerja tersebut tidak boleh diestimasi lagi.
  const manual = await db.select({ description: operatingExpenses.description, accrual: operatingExpenses.accrualDate, date: operatingExpenses.expenseDate }).from(operatingExpenses)
    .where(and(eq(operatingExpenses.category, 'Gaji'), isNull(operatingExpenses.voidedAt)));
  const paidManually = (name: string, period: string) => manual.some((row) => {
    const text = (row.description ?? '').toLowerCase();
    return text.includes(name.toLowerCase()) && manualPeriodOf(text, row.accrual ?? row.date) === period;
  });
  const found: UnpaidSalary[] = [];
  for (let period = accrualFrom; period <= currentMonth; period = nextMonth(period)) {
    const attendance = await db.select({ user_id: staffAttendance.userId, total: sql<number>`count(*)::int` }).from(staffAttendance)
      .where(and(inArray(staffAttendance.userId, ids), eq(staffAttendance.attendanceType, 'CHECK_IN'), like(staffAttendance.businessDate, period + '-%'))).groupBy(staffAttendance.userId);
    const days = new Map(attendance.map((row) => [row.user_id, row.total]));
    let commission: number | null = null;
    for (const [userId, person] of people) {
      if (hasSlip.has(userId + '|' + period) || paidManually(person.name, period)) continue;
      let gross: number;
      if (person.hrd) {
        if (commission === null) {
          const [row] = await db.select({
            commission: sql<string>`coalesce(sum(abs(${driverBalanceEntries.amount})) filter (where ${driverBalanceEntries.entryType} = 'ORDER_COMMISSION'), 0)::bigint`,
            reward: sql<string>`coalesce(sum(abs(${driverBalanceEntries.amount})) filter (where ${driverBalanceEntries.entryType} = 'DAILY_REWARD'), 0)::bigint`,
          }).from(driverBalanceEntries).where(and(gte(driverBalanceEntries.businessDate, period + '-01'), lte(driverBalanceEntries.businessDate, period + '-31')));
          commission = Math.max(Number(row?.commission ?? 0) - await commissionCorrectionOf(db, period + '-01', period + '-31') - Number(row?.reward ?? 0), 0);
        }
        gross = person.baseSalary + Math.round((commission * person.incentiveBps) / 10_000);
      } else {
        gross = (days.get(userId) ?? 0) * person.dailyRate;
      }
      const net = Math.max(gross - person.employeeShare, 0);
      if (gross > 0 && net > 0) found.push({ date: clampToToday(monthEndOf(period), today), party: person.name, description: 'Estimasi gaji ' + period + ' (belum ada slip)', amount: net });
    }
  }
  return found;
}
