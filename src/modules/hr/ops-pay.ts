import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, eq, gte, inArray, isNull, like, lt, lte, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Database, Transaction } from '../../db/client.js';
import { appSettings, orders, roles, staffAttendance, userRoles } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { jakartaHourMinute } from '../../shared/time.js';
import type { Principal } from '../auth/service.js';
import { authorize } from '../rbac/policy.js';
import { opsDayPay, orderIncentiveShare, type OpsDayPay } from './payroll-rules.js';

export const OPS_PAY_RULES_KEY = 'ops_pay_rules';
const rulesSchema = z.object({
  /** Attendance before this date is paid the old way: days x daily rate. */
  effective_from: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/),
  order_threshold: z.number().int().min(0).max(100_000),
  per_order: z.number().int().min(0).max(1_000_000),
}).strict();
export type OpsPayRules = z.infer<typeof rulesSchema>;
export const OPS_PAY_RULES_DEFAULT: OpsPayRules = { effective_from: '2027-01-01', order_threshold: 370, per_order: 1000 };

type Store = Database | Transaction;

export async function loadOpsPayRules(store: Store): Promise<OpsPayRules> {
  const [row] = await store.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, OPS_PAY_RULES_KEY));
  const parsed = rulesSchema.safeParse(row?.value);
  return parsed.success ? parsed.data : OPS_PAY_RULES_DEFAULT;
}

export type OpsDay = OpsDayPay & { date: string; orders: number; admins_on_duty: number; order_incentive: number };
export type OpsPay = {
  /** Every check-in; a day more than 30 minutes late is in here too, with its full rate in late_deduction. */
  paid_days: number; base_amount: number; late_deduction: number; overtime_amount: number; order_incentive_amount: number;
  /** Only the days on which something differs from a plain paid day. */
  days: OpsDay[];
};

const minuteOfDay = (value: Date): number => { const [hour, minute] = jakartaHourMinute(value); return hour * 60 + minute; };
const emptyPay = (): OpsPay => ({ paid_days: 0, base_amount: 0, late_deduction: 0, overtime_amount: 0, order_incentive_amount: 0, days: [] });

/** The month's pay of the given Admin OPS accounts from their attendance and the orders finished each day. Everyone
 * who was on duty is read, not only those asked for, because the day's order incentive is divided among all of them. */
export async function opsPayOf(store: Store, rates: ReadonlyMap<string, number>, periodMonth: string, until?: string): Promise<Map<string, OpsPay>> {
  const result = new Map([...rates.keys()].map((id) => [id, emptyPay()]));
  if (!rates.size) return result;
  const rules = await loadOpsPayRules(store);
  const holders = await store.select({ user_id: userRoles.userId, code: roles.code }).from(userRoles).innerJoin(roles, eq(roles.id, userRoles.roleId))
    .where(and(inArray(roles.code, ['OPS_ADMIN', 'HRD']), isNull(userRoles.deletedAt)));
  const hrd = new Set(holders.filter((row) => row.code === 'HRD').map((row) => row.user_id));
  const ops = new Set([...holders.filter((row) => row.code === 'OPS_ADMIN' && !hrd.has(row.user_id)).map((row) => row.user_id), ...rates.keys()]);
  const rows = await store.select().from(staffAttendance).where(and(inArray(staffAttendance.userId, [...ops]), like(staffAttendance.businessDate, periodMonth + '-%'), until ? lte(staffAttendance.businessDate, until) : undefined)).orderBy(staffAttendance.businessDate);
  const checkOut = new Map(rows.filter((row) => row.attendanceType === 'CHECK_OUT').map((row) => [row.userId + ' ' + row.businessDate, minuteOfDay(row.occurredAt)]));
  const checkIns = rows.filter((row) => row.attendanceType === 'CHECK_IN');

  const [year, month] = periodMonth.split('-').map(Number) as [number, number];
  const start = new Date(periodMonth + '-01T00:00:00+07:00');
  const end = new Date((month === 12 ? (year + 1) + '-01' : year + '-' + String(month + 1).padStart(2, '0')) + '-01T00:00:00+07:00');
  const day = sql<string>`to_char((${orders.completedAt} at time zone 'Asia/Jakarta')::date, 'YYYY-MM-DD')`;
  const counted = await store.select({ day, total: sql<number>`count(*)::int` }).from(orders)
    .where(and(eq(orders.status, 'COMPLETED'), gte(orders.completedAt, start), lt(orders.completedAt, end))).groupBy(sql`1`);
  const ordersOn = new Map(counted.map((row) => [row.day, row.total]));

  const onDuty = new Map<string, number>();
  for (const row of checkIns) {
    if (!opsDayPay(0, minuteOfDay(row.occurredAt), null).absent) onDuty.set(row.businessDate, (onDuty.get(row.businessDate) ?? 0) + 1);
  }

  for (const row of checkIns) {
    const pay = result.get(row.userId);
    if (!pay) continue;
    const rate = rates.get(row.userId)!;
    if (row.businessDate < rules.effective_from) { pay.paid_days += 1; pay.base_amount += rate; continue; }
    const figures = opsDayPay(rate, minuteOfDay(row.occurredAt), checkOut.get(row.userId + ' ' + row.businessDate) ?? null);
    const total = ordersOn.get(row.businessDate) ?? 0;
    const admins = onDuty.get(row.businessDate) ?? 0;
    const incentive = figures.absent ? 0 : orderIncentiveShare(total, rules.order_threshold, rules.per_order, admins);
    pay.paid_days += 1;
    pay.base_amount += rate;
    pay.late_deduction += figures.late_deduction;
    pay.overtime_amount += figures.overtime_amount;
    pay.order_incentive_amount += incentive;
    if (figures.absent || figures.late_deduction || figures.overtime_blocks || incentive) {
      pay.days.push({ date: row.businessDate, ...figures, orders: total, admins_on_duty: admins, order_incentive: incentive });
    }
  }
  return result;
}

/** What the month's attendance is worth before BPJSTK and the manual Insentif. */
export const opsGross = (pay: OpsPay): number => pay.base_amount - pay.late_deduction + pay.overtime_amount + pay.order_incentive_amount;

export function registerOpsPayRules(app: FastifyInstance, db: Database, authenticate: (request: FastifyRequest) => Promise<Principal>) {
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  app.get('/api/v1/admin/payroll/ops-rules', async (request) => {
    const principal = await authenticate(request);
    await authorize(db, principal.userId, principal.sessionId, 'payroll.manage');
    return envelope(request, await loadOpsPayRules(db));
  });
  app.put('/api/v1/admin/payroll/ops-rules', async (request) => {
    const principal = await authenticate(request);
    const value = rulesSchema.parse(request.body);
    await db.transaction(async (tx) => {
      const actor = await authorize(tx, principal.userId, principal.sessionId, 'payroll.rates.manage', true);
      const before = await loadOpsPayRules(tx);
      await tx.insert(appSettings).values({ key: OPS_PAY_RULES_KEY, value, updatedBy: actor.user.id }).onConflictDoUpdate({ target: appSettings.key, set: { value, updatedBy: actor.user.id, updatedAt: new Date() } });
      await writeAudit(tx, { actorId: actor.user.id, action: 'payroll.ops_rules.updated', entityType: 'app_setting', entityId: null, correlationId: request.id, before, after: value });
    });
    return envelope(request, value);
  });
}
