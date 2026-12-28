import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, desc, eq, inArray, isNull, like, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { FileStorage } from '../../adapters/storage.js';
import type { Database, Transaction } from '../../db/client.js';
import { fileAssets, operatingExpenses, payrollSlips, roles, salaryWithdrawals, staffAttendance, staffBpjstkPayments, staffProfiles, userRoles, users } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { decodeImageDataUrl } from '../../shared/images.js';
import { businessDate } from '../../shared/time.js';
import type { Principal } from '../auth/service.js';
import { notify, staffWith } from '../notifications/triggers.js';
import { accountBalance, findActiveSaldoAccount, postAccountEntry } from '../finance/accounts.js';
import { authorize } from '../rbac/policy.js';
import { commissionCorrectionOf, sumDriverEntries } from '../reports/accounting.js';
import { opsGross, opsPayOf, type OpsDay } from './ops-pay.js';
import { DEFAULTS, bpjstkSplit, monthEndOf } from './payroll-rules.js';
import { openAmount, repayFromSlip, staffKasbonOpen, undoSlipRepayments } from './kasbon.js';

/**
 * Owner, 12 Okt 2026: a slip's base pay is attendance days that month x dailyRate (both snapshotted at generation
 * time, so a later rate change never rewrites an old slip) plus a manually-entered Insentif — the Owner wants that
 * figure typed fresh each time, not a stored default. "attendance days" counts CHECK_IN rows, not CHECK_OUT, since a
 * day the Admin forgot to clock out of is still a day they worked.
 */
const periodMonth = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const generateSchema = z.object({ user_id: z.string().uuid(), period_month: periodMonth, incentive_amount: z.number().int().min(0).max(1_000_000_000).default(0), note: z.string().trim().max(300).optional(), overtime_amount: z.number().int().min(0).max(1_000_000_000).optional() }).strict();
const paySchema = z.object({ proof: z.string().min(64).max(1_400_000) }).strict();
const voidSchema = z.object({ reason: z.string().trim().min(3).max(300) }).strict();
const rateSchema = z.object({ daily_rate: z.number().int().min(0).max(10_000_000) }).strict();
const quotaSchema = z.object({ monthly_quota: z.number().int().min(0).max(1_000_000_000) }).strict();
const withdrawSchema = z.object({ user_id: z.string().uuid(), amount: z.number().int().min(1).max(1_000_000_000), period_month: periodMonth.optional(), note: z.string().trim().max(300).optional() }).strict();
const compensationSchema = z.object({ base_salary: z.number().int().min(0).max(1_000_000_000).optional(), incentive_bps: z.number().int().min(0).max(10_000).optional(), bpjstk_monthly: z.number().int().min(0).max(100_000_000).optional(), bpjstk_company_bps: z.number().int().min(0).max(10_000).optional() }).strict()
  .refine((value) => Object.keys(value).length > 0, { message: 'Isi minimal satu pengaturan.' });
const bpjstkPaySchema = z.object({ user_id: z.string().uuid(), period_month: periodMonth }).strict();
const summaryQuery = z.object({ period_month: periodMonth.optional() }).strict();
const withdrawalListQuery = z.object({ user_id: z.string().uuid().optional(), period_month: periodMonth.optional(), limit: z.coerce.number().int().min(1).max(100).default(50) }).strict();
const listQuery = z.object({ user_id: z.string().uuid().optional(), period_month: periodMonth.optional(), limit: z.coerce.number().int().min(1).max(100).default(25) }).strict();

async function nextNumber(tx: Transaction, periodMonthValue: string): Promise<string> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('code:SLP'))`);
  const stamp = periodMonthValue.replace('-', '');
  const [row] = await tx.select({ total: sql<number>`count(*)::int` }).from(payrollSlips).where(sql`${payrollSlips.slipNumber} like ${'SLP-' + stamp + '-%'}`);
  return 'SLP-' + stamp + '-' + String((row?.total ?? 0) + 1).padStart(4, '0');
}

/** Payday is the 2nd of the month after the period (Owner, 25 Okt 2026). */
export function payDateOf(periodMonthValue: string): string {
  const [year, month] = periodMonthValue.split('-').map(Number) as [number, number];
  return month === 12 ? (year + 1) + '-01-02' : year + '-' + String(month + 1).padStart(2, '0') + '-02';
}

/** Owner, 2 Nov 2026: BPJSTK is paid by the company for these staff roles. */
export const BPJSTK_ROLES = ['OPS_ADMIN', 'HRD', 'FINANCE_ADMIN', 'OWNER'] as const;
const monthSpan = (periodMonthValue: string) => ({ since: periodMonthValue + '-01', until: periodMonthValue + '-31' });
/** HRD incentive base (Owner, 2 Nov 2026): the month's total driver commission (ORDER_COMMISSION) minus the driver
 * rewards (DAILY_REWARD) paid that month, never below zero. */
export async function monthlyDriverCommission(db: Database | Transaction, periodMonthValue: string): Promise<number> {
  const { since, until } = monthSpan(periodMonthValue);
  const commission = await sumDriverEntries(db as Database, ['ORDER_COMMISSION'], since, until);
  const reward = await sumDriverEntries(db as Database, ['DAILY_REWARD'], since, until);
  const correction = await commissionCorrectionOf(db as Database, since, until);
  return Math.max(commission - correction - reward, 0);
}
export const incentiveOf = (commission: number, bps: number): number => Math.round((commission * bps) / 10_000);
const BPJSTK_CATEGORY = 'BPJSTK Staf';
export { DEFAULTS, bpjstkSplit } from './payroll-rules.js';

export function createPayrollService(db: Database, storage: FileStorage) {
  const slipView = (row: typeof payrollSlips.$inferSelect & { display_name?: string | null }) => ({
    id: row.id, slip_number: row.slipNumber, user_id: row.userId, display_name: row.display_name ?? null, period_month: row.periodMonth,
    attendance_days: row.attendanceDays, daily_rate: row.dailyRate, base_amount: row.baseAmount, incentive_amount: row.incentiveAmount, commission_base: row.commissionBase, late_deduction: row.lateDeduction, overtime_amount: row.overtimeAmount, order_incentive_amount: row.orderIncentiveAmount, day_details: row.dayDetails as OpsDay[], bpjstk_deduction: row.bpjstkDeduction, kasbon_deduction: row.kasbonDeduction, total_amount: row.totalAmount,
    status: row.status, note: row.note, pay_proof_file_id: row.payProofAssetId, paid_at: row.paidAt, void_reason: row.voidReason, created_at: row.createdAt,
  });

  return {
    /** OPS_ADMIN and HRD accounts show up — the staff paid per attendance / fixed salary (Owner, 12 Okt and 2 Nov 2026). */
    async listStaff(principal: Principal) {
      await authorize(db, principal.userId, principal.sessionId, 'staff.attendance.read.all');
      const rows = await db.select({ user_id: users.id, display_name: users.displayName, status: users.status, daily_rate: staffProfiles.dailyRate, base_salary: staffProfiles.baseSalary, incentive_bps: staffProfiles.incentiveBps, bpjstk_monthly: staffProfiles.bpjstkMonthly, bpjstk_company_bps: staffProfiles.bpjstkCompanyBps, is_hrd: sql<boolean>`bool_or(${roles.code} = 'HRD')` })
        .from(users).innerJoin(userRoles, eq(userRoles.userId, users.id)).innerJoin(roles, eq(roles.id, userRoles.roleId))
        .leftJoin(staffProfiles, eq(staffProfiles.userId, users.id))
        .where(and(inArray(roles.code, ['OPS_ADMIN', 'HRD']), eq(userRoles.scopeType, 'GLOBAL'), eq(userRoles.status, 'ACTIVE'), isNull(userRoles.deletedAt), isNull(users.deletedAt)))
        .groupBy(users.id, users.displayName, users.status, staffProfiles.dailyRate, staffProfiles.baseSalary, staffProfiles.incentiveBps, staffProfiles.bpjstkMonthly, staffProfiles.bpjstkCompanyBps).orderBy(users.displayName);
      return rows.map((row) => ({ user_id: row.user_id, display_name: row.display_name, status: row.status, daily_rate: row.daily_rate ?? 0, is_hrd: row.is_hrd, base_salary: row.base_salary ?? DEFAULTS.baseSalary, incentive_bps: row.incentive_bps ?? DEFAULTS.incentiveBps, bpjstk_monthly: row.bpjstk_monthly ?? DEFAULTS.bpjstkMonthly, bpjstk_company_bps: row.bpjstk_company_bps ?? DEFAULTS.bpjstkCompanyBps }));
    },

    /** Owner-only, elevated. Base salary / incentive % apply to HRD accounts; the BPJSTK total and the company's share to
     * any of OPS Admin, HRD, Admin Finance and Owner. */
    async setCompensation(principal: Principal, userId: string, input: z.infer<typeof compensationSchema>, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'payroll.rates.manage', true);
        const held = await tx.select({ code: roles.code }).from(userRoles).innerJoin(roles, eq(roles.id, userRoles.roleId)).innerJoin(users, eq(users.id, userRoles.userId))
          .where(and(eq(userRoles.userId, userId), inArray(roles.code, [...BPJSTK_ROLES]), eq(userRoles.status, 'ACTIVE'), isNull(userRoles.deletedAt), isNull(users.deletedAt)));
        if (!held.length) throw new AppError(404, 'NOT_FOUND', 'Akun staf tidak ditemukan.');
        const isHrd = held.some((row) => row.code === 'HRD');
        if ((input.base_salary !== undefined || input.incentive_bps !== undefined) && !isHrd) throw new AppError(422, 'NOT_HRD', 'Gaji pokok dan persen insentif hanya untuk akun HRD.');
        const [existing] = await tx.select().from(staffProfiles).where(eq(staffProfiles.userId, userId));
        const patch = {
          ...(input.base_salary !== undefined ? { baseSalary: input.base_salary } : {}),
          ...(input.incentive_bps !== undefined ? { incentiveBps: input.incentive_bps } : {}),
          ...(input.bpjstk_monthly !== undefined ? { bpjstkMonthly: input.bpjstk_monthly } : {}),
          ...(input.bpjstk_company_bps !== undefined ? { bpjstkCompanyBps: input.bpjstk_company_bps } : {}),
        };
        if (existing) await tx.update(staffProfiles).set({ ...patch, updatedAt: new Date() }).where(eq(staffProfiles.userId, userId));
        else await tx.insert(staffProfiles).values({ userId, ...patch });
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'payroll.compensation.set', entityType: 'staff_profile', entityId: userId, before: { base_salary: existing?.baseSalary ?? DEFAULTS.baseSalary, incentive_bps: existing?.incentiveBps ?? DEFAULTS.incentiveBps, bpjstk_monthly: existing?.bpjstkMonthly ?? DEFAULTS.bpjstkMonthly, bpjstk_company_bps: existing?.bpjstkCompanyBps ?? DEFAULTS.bpjstkCompanyBps }, after: input });
        return { user_id: userId, base_salary: input.base_salary ?? existing?.baseSalary ?? DEFAULTS.baseSalary, incentive_bps: input.incentive_bps ?? existing?.incentiveBps ?? DEFAULTS.incentiveBps, bpjstk_monthly: input.bpjstk_monthly ?? existing?.bpjstkMonthly ?? DEFAULTS.bpjstkMonthly, bpjstk_company_bps: input.bpjstk_company_bps ?? existing?.bpjstkCompanyBps ?? DEFAULTS.bpjstkCompanyBps };
      });
    },

    /** Pays one person's whole BPJSTK for a month (company share + the part withheld from their salary) at their
     * configured amount: a "BPJSTK Staf" expense + Saldo OUT. Once per person per month. */
    async payBpjstk(principal: Principal, input: z.infer<typeof bpjstkPaySchema>, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'payroll.manage', true);
        if (input.period_month > businessDate().slice(0, 7)) throw new AppError(422, 'PERIOD_FUTURE', 'BPJSTK bulan yang belum berjalan belum bisa dibayar.');
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'staff-bpjstk:' + input.user_id}))`);
        const held = await tx.select({ code: roles.code }).from(userRoles).innerJoin(roles, eq(roles.id, userRoles.roleId))
          .where(and(eq(userRoles.userId, input.user_id), inArray(roles.code, [...BPJSTK_ROLES]), eq(userRoles.status, 'ACTIVE'), isNull(userRoles.deletedAt)));
        if (!held.length) throw new AppError(404, 'NOT_FOUND', 'Akun staf tidak ditemukan.');
        const [person] = await tx.select({ displayName: users.displayName, amount: staffProfiles.bpjstkMonthly, companyBps: staffProfiles.bpjstkCompanyBps }).from(users).leftJoin(staffProfiles, eq(staffProfiles.userId, users.id)).where(and(eq(users.id, input.user_id), isNull(users.deletedAt)));
        if (!person) throw new AppError(404, 'NOT_FOUND', 'Karyawan tidak ditemukan.');
        const amount = person.amount ?? DEFAULTS.bpjstkMonthly;
        const split = bpjstkSplit(amount, person.companyBps ?? DEFAULTS.bpjstkCompanyBps, held.some((row) => row.code === 'OWNER'));
        if (amount <= 0) throw new AppError(422, 'NO_BPJSTK_AMOUNT', 'Nominal BPJSTK orang ini belum diatur.');
        const [dupe] = await tx.select({ id: staffBpjstkPayments.id }).from(staffBpjstkPayments).where(and(eq(staffBpjstkPayments.userId, input.user_id), eq(staffBpjstkPayments.periodMonth, input.period_month), isNull(staffBpjstkPayments.voidedAt)));
        if (dupe) throw new AppError(409, 'ALREADY_PAID', 'BPJSTK periode ini sudah dibayar.');
        const today = businessDate();
        const [expense] = await tx.insert(operatingExpenses).values({ category: BPJSTK_CATEGORY, amount, expenseDate: today, description: 'BPJSTK ' + person.displayName + ' periode ' + input.period_month + ' (perusahaan Rp' + split.company.toLocaleString('id-ID') + (split.employee ? ', potong gaji Rp' + split.employee.toLocaleString('id-ID') : '') + ')', createdBy: actor.user.id }).returning();
        const saldo = await findActiveSaldoAccount(tx);
        if (saldo) await postAccountEntry(tx, { accountId: saldo.id, direction: 'OUT', amount, source: 'OPERATING_EXPENSE', referenceId: expense!.id, businessDate: today, description: 'BPJSTK ' + person.displayName, createdBy: actor.user.id });
        const [row] = await tx.insert(staffBpjstkPayments).values({ userId: input.user_id, periodMonth: input.period_month, amount, employeeShare: split.employee, paidOn: today, expenseId: expense!.id, createdBy: actor.user.id }).returning();
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'payroll.bpjstk.paid', entityType: 'staff_bpjstk_payment', entityId: row!.id, after: { user_id: input.user_id, period_month: input.period_month, amount, employee_share: split.employee } });
        return { id: row!.id, user_id: input.user_id, period_month: input.period_month, amount, company_share: split.company, employee_share: split.employee };
      });
    },

    async voidBpjstk(principal: Principal, paymentId: string, input: z.infer<typeof voidSchema>, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'payroll.manage', true);
        const [row] = await tx.select({ p: staffBpjstkPayments, displayName: users.displayName }).from(staffBpjstkPayments).innerJoin(users, eq(users.id, staffBpjstkPayments.userId)).where(eq(staffBpjstkPayments.id, paymentId)).for('update');
        if (!row) throw new AppError(404, 'NOT_FOUND', 'Pembayaran BPJSTK tidak ditemukan.');
        if (row.p.voidedAt) throw new AppError(409, 'ALREADY_VOID', 'Pembayaran ini sudah dibatalkan.');
        const now = new Date();
        if (row.p.expenseId) {
          await tx.update(operatingExpenses).set({ voidedAt: now, voidedBy: actor.user.id, voidReason: input.reason, updatedAt: now }).where(eq(operatingExpenses.id, row.p.expenseId));
          const saldo = await findActiveSaldoAccount(tx);
          if (saldo) await postAccountEntry(tx, { accountId: saldo.id, direction: 'IN', amount: row.p.amount, source: 'OPERATING_EXPENSE_REVERSAL', referenceId: row.p.expenseId, businessDate: businessDate(), description: 'Pembatalan BPJSTK: ' + row.displayName, createdBy: actor.user.id });
        }
        await tx.update(staffBpjstkPayments).set({ voidedAt: now, voidedBy: actor.user.id, voidReason: input.reason, updatedAt: now }).where(eq(staffBpjstkPayments.id, paymentId));
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'payroll.bpjstk.voided', entityType: 'staff_bpjstk_payment', entityId: paymentId, after: { reason: input.reason, amount: row.p.amount } });
        return { id: paymentId, voided: true };
      });
    },

    /** Owner-only, elevated — the same bar as creating the staff account itself (sensitive compensation data). */
    async setRate(principal: Principal, userId: string, input: z.infer<typeof rateSchema>, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'payroll.rates.manage', true);
        const [target] = await tx.select({ id: users.id }).from(users).where(and(eq(users.id, userId), isNull(users.deletedAt)));
        if (!target) throw new AppError(404, 'NOT_FOUND', 'Pengguna tidak ditemukan.');
        const [existing] = await tx.select().from(staffProfiles).where(eq(staffProfiles.userId, userId));
        if (existing) await tx.update(staffProfiles).set({ dailyRate: input.daily_rate, updatedAt: new Date() }).where(eq(staffProfiles.userId, userId));
        else await tx.insert(staffProfiles).values({ userId, dailyRate: input.daily_rate });
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'payroll.rate.set', entityType: 'staff_profile', entityId: userId, before: { daily_rate: existing?.dailyRate ?? null }, after: { daily_rate: input.daily_rate } });
        return { user_id: userId, daily_rate: input.daily_rate };
      });
    },

    /** Owner-only, elevated, like the daily rate. Only Admin Finance / Owner accounts can be put on a monthly quota. */
    async setQuota(principal: Principal, userId: string, input: z.infer<typeof quotaSchema>, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'payroll.rates.manage', true);
        const [target] = await tx.select({ id: users.id }).from(users).innerJoin(userRoles, eq(userRoles.userId, users.id)).innerJoin(roles, eq(roles.id, userRoles.roleId))
          .where(and(eq(users.id, userId), isNull(users.deletedAt), inArray(roles.code, ['FINANCE_ADMIN', 'OWNER']), eq(userRoles.status, 'ACTIVE'), isNull(userRoles.deletedAt))).limit(1);
        if (!target) throw new AppError(404, 'NOT_FOUND', 'Kuota gaji hanya untuk akun Admin Finance atau Owner.');
        const [existing] = await tx.select().from(staffProfiles).where(eq(staffProfiles.userId, userId));
        if (existing) await tx.update(staffProfiles).set({ monthlyQuota: input.monthly_quota, updatedAt: new Date() }).where(eq(staffProfiles.userId, userId));
        else await tx.insert(staffProfiles).values({ userId, monthlyQuota: input.monthly_quota });
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'payroll.quota.set', entityType: 'staff_profile', entityId: userId, before: { monthly_quota: existing?.monthlyQuota ?? 0 }, after: { monthly_quota: input.monthly_quota } });
        return { user_id: userId, monthly_quota: input.monthly_quota };
      });
    },

    /** One row per person for a month: Admin Ops by attendance x rate (live estimate until a slip exists), Admin
     * Finance / Owner by quota. `due` is what is still to be paid by payday — an unclaimed quota is not carried
     * over and must be paid out (Owner, 25 Okt 2026). */
    async summary(principal: Principal, query: z.infer<typeof summaryQuery>) {
      await authorize(db, principal.userId, principal.sessionId, 'payroll.manage');
      const period = query.period_month ?? businessDate().slice(0, 7);
      const people = await db.select({ user_id: users.id, display_name: users.displayName, status: users.status, role: roles.code, daily_rate: staffProfiles.dailyRate, monthly_quota: staffProfiles.monthlyQuota, base_salary: staffProfiles.baseSalary, incentive_bps: staffProfiles.incentiveBps, bpjstk_monthly: staffProfiles.bpjstkMonthly, bpjstk_company_bps: staffProfiles.bpjstkCompanyBps })
        .from(users).innerJoin(userRoles, eq(userRoles.userId, users.id)).innerJoin(roles, eq(roles.id, userRoles.roleId)).leftJoin(staffProfiles, eq(staffProfiles.userId, users.id))
        .where(and(inArray(roles.code, [...BPJSTK_ROLES]), eq(userRoles.scopeType, 'GLOBAL'), eq(userRoles.status, 'ACTIVE'), isNull(userRoles.deletedAt), isNull(users.deletedAt)))
        .orderBy(users.displayName);
      const byUser = new Map<string, { user_id: string; display_name: string; status: string; roles: Set<string>; daily_rate: number; monthly_quota: number; base_salary: number; incentive_bps: number; bpjstk_monthly: number; bpjstk_company_bps: number }>();
      for (const row of people) {
        const entry = byUser.get(row.user_id) ?? { user_id: row.user_id, display_name: row.display_name, status: row.status, roles: new Set<string>(), daily_rate: row.daily_rate ?? 0, monthly_quota: row.monthly_quota ?? 0, base_salary: row.base_salary ?? DEFAULTS.baseSalary, incentive_bps: row.incentive_bps ?? DEFAULTS.incentiveBps, bpjstk_monthly: row.bpjstk_monthly ?? DEFAULTS.bpjstkMonthly, bpjstk_company_bps: row.bpjstk_company_bps ?? DEFAULTS.bpjstkCompanyBps };
        entry.roles.add(row.role);
        byUser.set(row.user_id, entry);
      }
      const ids = [...byUser.keys()];
      const days = ids.length ? await db.select({ user_id: staffAttendance.userId, total: sql<number>`count(*)::int` }).from(staffAttendance)
        .where(and(inArray(staffAttendance.userId, ids), eq(staffAttendance.attendanceType, 'CHECK_IN'), like(staffAttendance.businessDate, period + '-%'))).groupBy(staffAttendance.userId) : [];
      const slips = ids.length ? await db.select().from(payrollSlips).where(and(inArray(payrollSlips.userId, ids), eq(payrollSlips.periodMonth, period), ne(payrollSlips.status, 'VOID'))) : [];
      const taken = ids.length ? await db.select({ user_id: salaryWithdrawals.userId, total: sql<number>`coalesce(sum(${salaryWithdrawals.amount}), 0)::int` }).from(salaryWithdrawals)
        .where(and(inArray(salaryWithdrawals.userId, ids), eq(salaryWithdrawals.periodMonth, period), isNull(salaryWithdrawals.voidedAt))).groupBy(salaryWithdrawals.userId) : [];
      const bpjstkPaid = ids.length ? await db.select({ id: staffBpjstkPayments.id, user_id: staffBpjstkPayments.userId, amount: staffBpjstkPayments.amount }).from(staffBpjstkPayments)
        .where(and(inArray(staffBpjstkPayments.userId, ids), eq(staffBpjstkPayments.periodMonth, period), isNull(staffBpjstkPayments.voidedAt))) : [];
      const bpjstkMap = new Map(bpjstkPaid.map((r) => [r.user_id, r]));
      const commission = await monthlyDriverCommission(db, period);
      const kasbonMap = new Map<string, number>();
      for (const id of ids) kasbonMap.set(id, openAmount(await staffKasbonOpen(db, id, period)));
      const dayMap = new Map(days.map((r) => [r.user_id, r.total]));
      const slipMap = new Map(slips.map((r) => [r.userId, r]));
      const takenMap = new Map(taken.map((r) => [r.user_id, r.total]));

      const opsRates = new Map([...byUser.values()].filter((p) => !p.roles.has('HRD') && !p.roles.has('FINANCE_ADMIN') && !p.roles.has('OWNER')).map((p) => [p.user_id, p.daily_rate]));
      const opsPay = await opsPayOf(db, opsRates, period);

      type Person = typeof byUser extends Map<string, infer V> ? V : never;
      const splitOf = (person: Person) => bpjstkSplit(person.bpjstk_monthly, person.bpjstk_company_bps, person.roles.has('OWNER'));
      const bpjstkOf = (person: Person) => {
        const paid = bpjstkMap.get(person.user_id);
        const split = splitOf(person);
        return { bpjstk_monthly: person.bpjstk_monthly, bpjstk_company_bps: person.roles.has('OWNER') ? 10_000 : person.bpjstk_company_bps, bpjstk_company_share: split.company, bpjstk_employee_share: split.employee,
          bpjstk_paid: Boolean(paid), bpjstk_payment_id: paid?.id ?? null, bpjstk_due: paid ? 0 : person.bpjstk_monthly };
      };
      const rows = [...byUser.values()].map((person) => {
        const onQuota = person.roles.has('FINANCE_ADMIN') || person.roles.has('OWNER');
        if (onQuota) {
          const took = takenMap.get(person.user_id) ?? 0;
          // The employee share of BPJSTK is withheld from the quota (Admin Finance); the Owner's has none.
          const deduction = splitOf(person).employee;
          const net = Math.max(person.monthly_quota - deduction, 0);
          const remaining = Math.max(net - took, 0);
          return { user_id: person.user_id, display_name: person.display_name, status: person.status, kind: 'QUOTA' as const, role: person.roles.has('OWNER') ? 'Owner' : 'Admin Keuangan',
            total: net, paid: took, due: remaining, quota: person.monthly_quota, taken: took, remaining, attendance_days: null, daily_rate: null, incentive_amount: null, slip_status: null, bpjstk_deduction: deduction, ...bpjstkOf(person) };
        }
        if (person.roles.has('HRD')) {
          const slip = slipMap.get(person.user_id);
          const attendanceDays = slip?.attendanceDays ?? dayMap.get(person.user_id) ?? 0;
          const incentive = slip ? slip.incentiveAmount : incentiveOf(commission, person.incentive_bps);
          const deduction = slip ? slip.bpjstkDeduction : splitOf(person).employee;
          const net = Math.max(person.base_salary + incentive - deduction, 0);
          const kasbon = slip ? slip.kasbonDeduction : Math.min(kasbonMap.get(person.user_id) ?? 0, net);
          const total = slip ? slip.totalAmount : net - kasbon;
          const paid = slip?.status === 'PAID' ? total : 0;
          return { user_id: person.user_id, display_name: person.display_name, status: person.status, kind: 'FIXED' as const, role: 'HRD',
            total, paid, due: total - paid, quota: null, taken: null, remaining: null, attendance_days: attendanceDays, daily_rate: null, base_salary: slip?.baseAmount ?? person.base_salary,
            incentive_bps: person.incentive_bps, commission_base: slip?.commissionBase ?? commission, incentive_amount: incentive, slip_status: slip?.status ?? null, bpjstk_deduction: deduction, kasbon_deduction: kasbon, ...bpjstkOf(person) };
        }
        const slip = slipMap.get(person.user_id);
        const live = opsPay.get(person.user_id)!;
        const attendanceDays = slip?.attendanceDays ?? live.paid_days;
        const deduction = slip ? slip.bpjstkDeduction : splitOf(person).employee;
        const net = Math.max(opsGross(live) - deduction, 0);
        const kasbon = slip ? slip.kasbonDeduction : Math.min(kasbonMap.get(person.user_id) ?? 0, net);
        const total = slip ? slip.totalAmount : net - kasbon;
        const paid = slip?.status === 'PAID' ? total : 0;
        return { user_id: person.user_id, display_name: person.display_name, status: person.status, kind: 'ATTENDANCE' as const, role: 'Admin OPS',
          total, paid, due: total - paid, quota: null, taken: null, remaining: null, attendance_days: attendanceDays, daily_rate: slip?.dailyRate ?? person.daily_rate, incentive_amount: slip?.incentiveAmount ?? 0, slip_status: slip?.status ?? null, bpjstk_deduction: deduction, kasbon_deduction: kasbon,
          late_deduction: slip ? slip.lateDeduction : live.late_deduction, overtime_amount: slip ? slip.overtimeAmount : live.overtime_amount, order_incentive_amount: slip ? slip.orderIncentiveAmount : live.order_incentive_amount, day_details: slip ? slip.dayDetails as OpsDay[] : live.days, ...bpjstkOf(person) };
      });
      return {
        period_month: period, pay_date: payDateOf(period), rows,
        totals: { total: rows.reduce((s, r) => s + r.total, 0), paid: rows.reduce((s, r) => s + r.paid, 0), due: rows.reduce((s, r) => s + r.due, 0), bpjstk_due: rows.reduce((s, r) => s + r.bpjstk_due, 0), bpjstk_paid: bpjstkPaid.reduce((s, r) => s + r.amount, 0) },
      };
    },

    async listWithdrawals(principal: Principal, query: z.infer<typeof withdrawalListQuery>) {
      await authorize(db, principal.userId, principal.sessionId, 'payroll.manage');
      const rows = await db.select({ row: salaryWithdrawals, display_name: users.displayName }).from(salaryWithdrawals).innerJoin(users, eq(users.id, salaryWithdrawals.userId))
        .where(and(query.user_id ? eq(salaryWithdrawals.userId, query.user_id) : undefined, query.period_month ? eq(salaryWithdrawals.periodMonth, query.period_month) : undefined))
        .orderBy(desc(salaryWithdrawals.createdAt)).limit(query.limit);
      return rows.map((r) => ({ id: r.row.id, user_id: r.row.userId, display_name: r.display_name, period_month: r.row.periodMonth, amount: r.row.amount, withdrawn_on: r.row.withdrawnOn, note: r.row.note, voided: r.row.voidedAt !== null, void_reason: r.row.voidReason, created_at: r.row.createdAt }));
    },

    /** Draws part of a monthly quota. Never more than what is left of that month's quota; posts the same "Gaji"
     * expense + Saldo OUT as a paid slip. */
    async withdraw(principal: Principal, input: z.infer<typeof withdrawSchema>, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'payroll.manage', true);
        const period = input.period_month ?? businessDate().slice(0, 7);
        if (period > businessDate().slice(0, 7)) throw new AppError(422, 'PERIOD_FUTURE', 'Kuota bulan yang belum berjalan belum bisa diambil.');
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'salary-quota:' + input.user_id}))`);
        const [person] = await tx.select({ displayName: users.displayName, quota: staffProfiles.monthlyQuota, bpjstk: staffProfiles.bpjstkMonthly, companyBps: staffProfiles.bpjstkCompanyBps }).from(users).leftJoin(staffProfiles, eq(staffProfiles.userId, users.id)).where(and(eq(users.id, input.user_id), isNull(users.deletedAt)));
        if (!person) throw new AppError(404, 'NOT_FOUND', 'Karyawan tidak ditemukan.');
        const quota = person.quota ?? 0;
        if (quota <= 0) throw new AppError(422, 'NO_QUOTA', 'Kuota gaji bulanan orang ini belum diatur.');
        const [took] = await tx.select({ total: sql<number>`coalesce(sum(${salaryWithdrawals.amount}), 0)::int` }).from(salaryWithdrawals).where(and(eq(salaryWithdrawals.userId, input.user_id), eq(salaryWithdrawals.periodMonth, period), isNull(salaryWithdrawals.voidedAt)));
        const [ownerRole] = await tx.select({ id: userRoles.id }).from(userRoles).innerJoin(roles, eq(roles.id, userRoles.roleId))
          .where(and(eq(userRoles.userId, input.user_id), eq(roles.code, 'OWNER'), eq(userRoles.status, 'ACTIVE'), isNull(userRoles.deletedAt))).limit(1);
        // The employee share of BPJSTK is withheld from the quota (Owner, 2 Nov 2026); the Owner's own is fully company-paid.
        const deduction = bpjstkSplit(person.bpjstk ?? DEFAULTS.bpjstkMonthly, person.companyBps ?? DEFAULTS.bpjstkCompanyBps, Boolean(ownerRole)).employee;
        const remaining = quota - deduction - (took?.total ?? 0);
        if (input.amount > remaining) throw new AppError(422, 'QUOTA_EXCEEDED', 'Melebihi sisa kuota bulan ini. Sisa kuota: Rp' + Math.max(remaining, 0).toLocaleString('id-ID') + '.', { remaining: Math.max(remaining, 0) });
        const today = businessDate();
        const [expense] = await tx.insert(operatingExpenses).values({ category: 'Gaji', amount: input.amount, expenseDate: today, accrualDate: monthEndOf(period), description: 'Gaji ' + person.displayName + ' periode ' + period + ' (pengambilan kuota)', createdBy: actor.user.id }).returning();
        const saldo = await findActiveSaldoAccount(tx);
        if (saldo) await postAccountEntry(tx, { accountId: saldo.id, direction: 'OUT', amount: input.amount, source: 'OPERATING_EXPENSE', referenceId: expense!.id, businessDate: today, description: 'Gaji ' + person.displayName, createdBy: actor.user.id });
        // The draw is allowed regardless of the bank balance (the quota is the limit), but a negative saldo must not go unnoticed.
        const balanceAfter = saldo ? await accountBalance(tx, saldo.id) : null;
        const [row] = await tx.insert(salaryWithdrawals).values({ userId: input.user_id, periodMonth: period, amount: input.amount, withdrawnOn: today, note: input.note ?? null, expenseId: expense!.id, createdBy: actor.user.id }).returning();
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'payroll.withdrawal.created', entityType: 'salary_withdrawal', entityId: row!.id, after: { user_id: input.user_id, period_month: period, amount: input.amount, remaining_after: remaining - input.amount, saldo_after: balanceAfter } });
        const saldoWarning = balanceAfter !== null && balanceAfter < 0 ? 'Saldo akun menjadi negatif (Rp' + balanceAfter.toLocaleString('id-ID') + '). Pastikan top-up atau setoran sudah dicatat.' : null;
        // Audit 31 Okt 2026 (N3): the on-screen toast only reaches whoever made the draw, so everyone who manages payroll is told too (push, else WhatsApp).
        if (saldoWarning) {
          const text = 'Peringatan: pengambilan kuota gaji ' + person.displayName + ' sebesar Rp' + input.amount.toLocaleString('id-ID') + ' membuat ' + saldoWarning.replace('Saldo akun menjadi', 'saldo menjadi');
          for (const staff of await staffWith(tx, 'payroll.manage')) {
            await notify(tx, { type: 'USER', id: staff.id, phone: staff.phone }, { kind: 'PAYROLL_NEGATIVE_SALDO', dedupeKey: 'payroll-negative-saldo:' + row!.id + ':' + staff.id, whatsappBody: text, pushTitle: 'Saldo menjadi negatif', pushBody: text, entityType: 'salary_withdrawal', entityId: row!.id, ttlHours: 48 });
          }
        }
        return { id: row!.id, user_id: input.user_id, period_month: period, amount: input.amount, remaining: remaining - input.amount, saldo_after: balanceAfter, saldo_warning: saldoWarning };
      });
    },

    async voidWithdrawal(principal: Principal, withdrawalId: string, input: z.infer<typeof voidSchema>, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'payroll.manage', true);
        const [row] = await tx.select({ w: salaryWithdrawals, displayName: users.displayName }).from(salaryWithdrawals).innerJoin(users, eq(users.id, salaryWithdrawals.userId)).where(eq(salaryWithdrawals.id, withdrawalId)).for('update');
        if (!row) throw new AppError(404, 'NOT_FOUND', 'Pengambilan tidak ditemukan.');
        if (row.w.voidedAt) throw new AppError(409, 'ALREADY_VOID', 'Pengambilan ini sudah dibatalkan.');
        const now = new Date();
        if (row.w.expenseId) {
          await tx.update(operatingExpenses).set({ voidedAt: now, voidedBy: actor.user.id, voidReason: input.reason, updatedAt: now }).where(eq(operatingExpenses.id, row.w.expenseId));
          const saldo = await findActiveSaldoAccount(tx);
          if (saldo) await postAccountEntry(tx, { accountId: saldo.id, direction: 'IN', amount: row.w.amount, source: 'OPERATING_EXPENSE_REVERSAL', referenceId: row.w.expenseId, businessDate: businessDate(), description: 'Pembatalan pengambilan gaji: ' + row.displayName, createdBy: actor.user.id });
        }
        await tx.update(salaryWithdrawals).set({ voidedAt: now, voidedBy: actor.user.id, voidReason: input.reason, updatedAt: now }).where(eq(salaryWithdrawals.id, withdrawalId));
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'payroll.withdrawal.voided', entityType: 'salary_withdrawal', entityId: withdrawalId, after: { reason: input.reason, amount: row.w.amount } });
        return { id: withdrawalId, voided: true };
      });
    },

    async list(principal: Principal, query: z.infer<typeof listQuery>) {
      await authorize(db, principal.userId, principal.sessionId, 'payroll.manage');
      const rows = await db.select({ row: payrollSlips, display_name: users.displayName }).from(payrollSlips).innerJoin(users, eq(users.id, payrollSlips.userId))
        .where(and(query.user_id ? eq(payrollSlips.userId, query.user_id) : undefined, query.period_month ? eq(payrollSlips.periodMonth, query.period_month) : undefined))
        .orderBy(desc(payrollSlips.periodMonth), desc(payrollSlips.createdAt)).limit(query.limit);
      return rows.map((r) => slipView({ ...r.row, display_name: r.display_name }));
    },

    async ownList(principal: Principal) {
      const actor = await authorize(db, principal.userId, principal.sessionId, 'payroll.read.own');
      const rows = await db.select().from(payrollSlips).where(and(eq(payrollSlips.userId, actor.user.id), ne(payrollSlips.status, 'VOID'))).orderBy(desc(payrollSlips.periodMonth));
      // Owner, 2 Nov 2026: the person's own slip never shows what the HRD incentive was computed from — only Owner and Finance see that.
      return rows.map((row) => { const own: Partial<ReturnType<typeof slipView>> = slipView(row); delete own.commission_base; return own; });
    },

    /** DRAFT only — recomputes attendance days and base pay fresh every time, so generating again for the same
     * period before it's PAID simply replaces the previous DRAFT figures (Owner's Insentif stays whatever is typed
     * this time, since it is meant to vary). No cash moves until `pay()`. */
    async generate(principal: Principal, input: z.infer<typeof generateSchema>, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'payroll.manage', true);
        const [staff] = await tx.select({ id: users.id, displayName: users.displayName }).from(users).where(and(eq(users.id, input.user_id), isNull(users.deletedAt)));
        if (!staff) throw new AppError(404, 'NOT_FOUND', 'Karyawan tidak ditemukan.');
        const [profile] = await tx.select().from(staffProfiles).where(eq(staffProfiles.userId, input.user_id));
        const dailyRate = profile?.dailyRate ?? 0;

        const [existing] = await tx.select().from(payrollSlips).where(and(eq(payrollSlips.userId, input.user_id), eq(payrollSlips.periodMonth, input.period_month), ne(payrollSlips.status, 'VOID'))).for('update');
        if (existing && existing.status === 'PAID') throw new AppError(409, 'ALREADY_PAID', 'Slip gaji periode ini sudah dibayar. Batalkan (VOID) dulu sebelum membuat ulang.');

        const [attendanceCount] = await tx.select({ total: sql<number>`count(*)::int` }).from(staffAttendance)
          .where(and(eq(staffAttendance.userId, input.user_id), eq(staffAttendance.attendanceType, 'CHECK_IN'), like(staffAttendance.businessDate, input.period_month + '-%')));
        const checkedInDays = attendanceCount?.total ?? 0;
        // Owner, 2 Nov 2026: HRD = fixed Gaji Pokok + incentive % of the month's total driver commission (computed, not typed).
        const [hrdRole] = await tx.select({ id: userRoles.id }).from(userRoles).innerJoin(roles, eq(roles.id, userRoles.roleId))
          .where(and(eq(userRoles.userId, input.user_id), eq(roles.code, 'HRD'), eq(userRoles.status, 'ACTIVE'), isNull(userRoles.deletedAt))).limit(1);
        const commissionBase = hrdRole ? await monthlyDriverCommission(tx, input.period_month) : null;
        // Cak Ed, 23 Des 2026: an Admin OPS slip also carries late cuts, overtime and the busy-day order incentive.
        const ops = hrdRole ? null : (await opsPayOf(tx, new Map([[input.user_id, dailyRate]]), input.period_month)).get(input.user_id)!;
        const attendanceDays = ops ? ops.paid_days : checkedInDays;
        const baseAmount = ops ? ops.base_amount : (profile?.baseSalary ?? DEFAULTS.baseSalary);
        // Overtime is computed from Absen Pulang; Finance may correct it (a forgotten button) before paying.
        const opsFigures = { lateDeduction: ops?.late_deduction ?? 0, overtimeAmount: ops ? input.overtime_amount ?? ops.overtime_amount : 0, orderIncentiveAmount: ops?.order_incentive_amount ?? 0, dayDetails: ops?.days ?? [] };
        const incentiveAmount = hrdRole ? incentiveOf(commissionBase ?? 0, profile?.incentiveBps ?? DEFAULTS.incentiveBps) : input.incentive_amount;
        // Owner, 2 Nov 2026: the employee share of BPJSTK is withheld from the salary (an Owner is never on a slip).
        const [ownerRole] = await tx.select({ id: userRoles.id }).from(userRoles).innerJoin(roles, eq(roles.id, userRoles.roleId))
          .where(and(eq(userRoles.userId, input.user_id), eq(roles.code, 'OWNER'), eq(userRoles.status, 'ACTIVE'), isNull(userRoles.deletedAt))).limit(1);
        const bpjstkDeduction = Math.min(bpjstkSplit(profile?.bpjstkMonthly ?? DEFAULTS.bpjstkMonthly, profile?.bpjstkCompanyBps ?? DEFAULTS.bpjstkCompanyBps, Boolean(ownerRole)).employee, baseAmount - opsFigures.lateDeduction + opsFigures.overtimeAmount + opsFigures.orderIncentiveAmount + incentiveAmount);
        // Kasbon (23 Des 2026) comes out of what is left after BPJSTK; anything the salary cannot cover stays owed for the next slip.
        const net = baseAmount - opsFigures.lateDeduction + opsFigures.overtimeAmount + opsFigures.orderIncentiveAmount + incentiveAmount - bpjstkDeduction;
        const kasbonDeduction = Math.min(openAmount(await staffKasbonOpen(tx, input.user_id, input.period_month)), net);
        const totalAmount = net - kasbonDeduction;

        if (existing) {
          const [updated] = await tx.update(payrollSlips).set({
            attendanceDays, dailyRate: hrdRole ? 0 : dailyRate, baseAmount, incentiveAmount, commissionBase, bpjstkDeduction, kasbonDeduction, ...opsFigures, totalAmount, note: input.note ?? null, generatedBy: actor.user.id, updatedAt: new Date(),
          }).where(eq(payrollSlips.id, existing.id)).returning();
          await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'payroll.slip.regenerated', entityType: 'payroll_slip', entityId: existing.id, after: { attendance_days: attendanceDays, bpjstk_deduction: bpjstkDeduction, total_amount: totalAmount } });
          return slipView({ ...updated!, display_name: staff.displayName });
        }

        const number = await nextNumber(tx, input.period_month);
        const [row] = await tx.insert(payrollSlips).values({
          slipNumber: number, userId: input.user_id, periodMonth: input.period_month, attendanceDays, dailyRate: hrdRole ? 0 : dailyRate, baseAmount, incentiveAmount, commissionBase, bpjstkDeduction, kasbonDeduction, ...opsFigures, totalAmount, note: input.note ?? null, generatedBy: actor.user.id,
        }).returning();
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'payroll.slip.generated', entityType: 'payroll_slip', entityId: row!.id, after: { slip_number: number, attendance_days: attendanceDays, total_amount: totalAmount } });
        return slipView({ ...row!, display_name: staff.displayName });
      });
    },

    /** Marking PAID posts the same OPERATING_EXPENSE (category "Gaji") any admin-entered expense would, debiting
     * the Saldo account — reusing the existing expense/cash-flow machinery instead of inventing a new one. */
    async pay(principal: Principal, slipId: string, input: z.infer<typeof paySchema>, requestId: string) {
      const image = decodeImageDataUrl(input.proof, 'bukti transfer');
      const stored = await storage.put(image.bytes, image.extension, 'payroll'); // uploaded before the transaction opens (perf audit, 13 Okt 2026)
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'payroll.manage', true);
        const [row] = await tx.select({ slip: payrollSlips, displayName: users.displayName }).from(payrollSlips).innerJoin(users, eq(users.id, payrollSlips.userId)).where(eq(payrollSlips.id, slipId)).for('update');
        if (!row) throw new AppError(404, 'NOT_FOUND', 'Slip gaji tidak ditemukan.');
        if (row.slip.status !== 'DRAFT') throw new AppError(409, 'NOT_DRAFT', 'Slip ini sudah diproses.', { status: row.slip.status });
        // A kasbon approved (or repaid by another slip) after this draft was made changes the figure: the draft must be made again.
        const net = row.slip.totalAmount + row.slip.kasbonDeduction;
        if (Math.min(openAmount(await staffKasbonOpen(tx, row.slip.userId, row.slip.periodMonth)), net) !== row.slip.kasbonDeduction) throw new AppError(409, 'SLIP_KASBON_CHANGED', 'Potongan kasbon berubah sejak slip ini dibuat. Buat ulang slipnya dulu.');
        const now = new Date();
        const [proofAsset] = await tx.insert(fileAssets).values({ objectKey: stored.objectKey, mimeType: image.mimeType, sizeBytes: stored.sizeBytes, checksum: stored.checksum, ownerType: 'PAYROLL_SLIP', ownerId: slipId, uploadedBy: actor.user.id }).returning({ id: fileAssets.id });

        const [expense] = await tx.insert(operatingExpenses).values({ category: 'Gaji', amount: net, expenseDate: businessDate(), accrualDate: monthEndOf(row.slip.periodMonth), description: 'Gaji ' + row.displayName + ' periode ' + row.slip.periodMonth + ' (' + row.slip.slipNumber + ')', createdBy: actor.user.id }).returning();
        const saldo = await findActiveSaldoAccount(tx);
        if (saldo) await postAccountEntry(tx, { accountId: saldo.id, direction: 'OUT', amount: net, source: 'OPERATING_EXPENSE', referenceId: expense!.id, businessDate: businessDate(), description: 'Gaji ' + row.displayName, createdBy: actor.user.id });
        await repayFromSlip(tx, row.slip, saldo?.id ?? null, actor.user.id, row.displayName);

        const [updated] = await tx.update(payrollSlips).set({ status: 'PAID', paidAt: now, paidBy: actor.user.id, payProofAssetId: proofAsset!.id, expenseId: expense!.id, updatedAt: now }).where(eq(payrollSlips.id, slipId)).returning();
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'payroll.slip.paid', entityType: 'payroll_slip', entityId: slipId, before: { status: 'DRAFT' }, after: { status: 'PAID', total_amount: row.slip.totalAmount } });
        return slipView({ ...updated!, display_name: row.displayName });
      });
    },

    /** A wrong PAID slip is VOID-ed, never deleted (AGENTS.md §8.2) — reverses the same Saldo posting `pay()` made. */
    async void(principal: Principal, slipId: string, input: z.infer<typeof voidSchema>, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'payroll.manage', true);
        const [row] = await tx.select({ slip: payrollSlips, displayName: users.displayName }).from(payrollSlips).innerJoin(users, eq(users.id, payrollSlips.userId)).where(eq(payrollSlips.id, slipId)).for('update');
        if (!row) throw new AppError(404, 'NOT_FOUND', 'Slip gaji tidak ditemukan.');
        if (row.slip.status === 'VOID') throw new AppError(409, 'ALREADY_VOID', 'Slip ini sudah dibatalkan.');
        const now = new Date();
        if (row.slip.status === 'PAID' && row.slip.expenseId) {
          await tx.update(operatingExpenses).set({ voidedAt: now, voidedBy: actor.user.id, voidReason: input.reason, updatedAt: now }).where(eq(operatingExpenses.id, row.slip.expenseId));
          const saldo = await findActiveSaldoAccount(tx);
          if (saldo) await postAccountEntry(tx, { accountId: saldo.id, direction: 'IN', amount: row.slip.totalAmount + row.slip.kasbonDeduction, source: 'OPERATING_EXPENSE_REVERSAL', referenceId: row.slip.expenseId, businessDate: businessDate(), description: 'Pembatalan gaji: ' + row.displayName, createdBy: actor.user.id });
          await undoSlipRepayments(tx, slipId, saldo?.id ?? null, actor.user.id, row.displayName);
        }
        const [updated] = await tx.update(payrollSlips).set({ status: 'VOID', voidedAt: now, voidedBy: actor.user.id, voidReason: input.reason, updatedAt: now }).where(eq(payrollSlips.id, slipId)).returning();
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'payroll.slip.voided', entityType: 'payroll_slip', entityId: slipId, before: { status: row.slip.status }, after: { status: 'VOID', reason: input.reason } });
        return slipView({ ...updated!, display_name: row.displayName });
      });
    },
  };
}

type Authenticate = (request: FastifyRequest) => Promise<Principal>;
export function registerPayrollRoutes(app: FastifyInstance, db: Database, storage: FileStorage, authenticate: Authenticate): void {
  const service = createPayrollService(db, storage);
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  const id = (params: unknown): string => z.object({ id: z.string().uuid() }).parse(params).id;
  const userId = (params: unknown): string => z.object({ user_id: z.string().uuid() }).parse(params).user_id;

  app.get('/api/v1/admin/staff', async (request) => envelope(request, await service.listStaff(await authenticate(request))));
  app.put('/api/v1/admin/staff/:user_id/rate', async (request) => envelope(request, await service.setRate(await authenticate(request), userId(request.params), rateSchema.parse(request.body), request.id)));

  app.put('/api/v1/admin/staff/:user_id/compensation', async (request) => envelope(request, await service.setCompensation(await authenticate(request), userId(request.params), compensationSchema.parse(request.body), request.id)));
  app.post('/api/v1/admin/payroll/bpjstk', async (request, reply) => reply.code(201).send(envelope(request, await service.payBpjstk(await authenticate(request), bpjstkPaySchema.parse(request.body), request.id))));
  app.post('/api/v1/admin/payroll/bpjstk/:id/void', async (request) => envelope(request, await service.voidBpjstk(await authenticate(request), id(request.params), voidSchema.parse(request.body), request.id)));
  app.put('/api/v1/admin/staff/:user_id/quota', async (request) => envelope(request, await service.setQuota(await authenticate(request), userId(request.params), quotaSchema.parse(request.body), request.id)));
  app.get('/api/v1/admin/payroll/summary', async (request) => envelope(request, await service.summary(await authenticate(request), summaryQuery.parse(request.query))));
  app.get('/api/v1/admin/payroll/withdrawals', async (request) => envelope(request, await service.listWithdrawals(await authenticate(request), withdrawalListQuery.parse(request.query))));
  app.post('/api/v1/admin/payroll/withdrawals', async (request, reply) => reply.code(201).send(envelope(request, await service.withdraw(await authenticate(request), withdrawSchema.parse(request.body), request.id))));
  app.post('/api/v1/admin/payroll/withdrawals/:id/void', async (request) => envelope(request, await service.voidWithdrawal(await authenticate(request), id(request.params), voidSchema.parse(request.body), request.id)));

  app.get('/api/v1/admin/payroll/slips', async (request) => envelope(request, await service.list(await authenticate(request), listQuery.parse(request.query))));
  app.post('/api/v1/admin/payroll/slips', async (request, reply) => reply.code(201).send(envelope(request, await service.generate(await authenticate(request), generateSchema.parse(request.body), request.id))));
  app.post('/api/v1/admin/payroll/slips/:id/pay', { bodyLimit: 1_800_000 }, async (request) => envelope(request, await service.pay(await authenticate(request), id(request.params), paySchema.parse(request.body), request.id)));
  app.post('/api/v1/admin/payroll/slips/:id/void', async (request) => envelope(request, await service.void(await authenticate(request), id(request.params), voidSchema.parse(request.body), request.id)));

  app.get('/api/v1/staff/payroll-slips', async (request) => envelope(request, await service.ownList(await authenticate(request))));
}
