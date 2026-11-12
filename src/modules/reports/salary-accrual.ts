import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { payrollSlips, roles, salaryWithdrawals, staffProfiles, userRoles, users } from '../../db/schema.js';
import { DEFAULTS, bpjstkSplit, monthEndOf } from '../hr/payroll-rules.js';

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

  const drafts = await db.select({ name: users.displayName, period: payrollSlips.periodMonth, total: payrollSlips.totalAmount }).from(payrollSlips)
    .innerJoin(users, eq(users.id, payrollSlips.userId)).where(eq(payrollSlips.status, 'DRAFT'));
  for (const slip of drafts) {
    if (slip.period < SALARY_ACCRUAL_FROM || slip.period > currentMonth || slip.total <= 0) continue;
    found.push({ date: clampToToday(monthEndOf(slip.period), today), party: slip.name, description: 'Slip gaji ' + slip.period + ' belum dibayar', amount: slip.total });
  }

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
    for (let period = SALARY_ACCRUAL_FROM; period <= currentMonth; period = nextMonth(period)) {
      for (const [userId, person] of byUser) {
        const remaining = Math.max(person.net - (takenMap.get(userId + '|' + period) ?? 0), 0);
        if (remaining > 0) found.push({ date: clampToToday(monthEndOf(period), today), party: person.name, description: 'Sisa kuota gaji ' + period + ' belum diambil', amount: remaining });
      }
    }
  }
  return found;
}

function nextMonth(period: string): string {
  const [year, month] = period.split('-').map(Number) as [number, number];
  return month === 12 ? (year + 1) + '-01' : year + '-' + String(month + 1).padStart(2, '0');
}
