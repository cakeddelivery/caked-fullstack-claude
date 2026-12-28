import { emit, keys } from '../realtime/hub.js';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, asc, desc, eq, gte, isNull, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { FileStorage } from '../../adapters/storage.js';
import type { Database, Transaction } from '../../db/client.js';
import { appSettings, auditLogs, driverBalanceEntries, driverKasbonAccess, driverKasbons, driverStatusEvents, drivers, fileAssets, orders, users } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { withIdempotency } from '../../shared/idempotency.js';
import { decodeImageDataUrl } from '../../shared/images.js';
import { businessDate } from '../../shared/time.js';
import type { Principal } from '../auth/service.js';
import { requireOwnDriver } from '../drivers/access.js';
import { notify, staffWith } from '../notifications/triggers.js';
import { accessContext, authorize } from '../rbac/policy.js';
import { findActiveSaldoAccount, postAccountEntry } from './accounts.js';
import { mainOmsetSql, partnerOmsetSql, postEntry } from './ledger.js';

/**
 * Kasbon driver (Cak Ed, 23 Des 2026): only for drivers who meet the Owner's rules. The driver asks, HRD verifies, Finance approves (amount,
 * daily or weekly installment, due date) and transfers it. Installments are cut from the saldo at the nightly close; the driver may also pay
 * extra from the saldo at any time.
 */
export const KASBON_RULES_KEY = 'kasbon_rules';
export const rulesSchema = z.object({
  min_tenure_months: z.number().int().min(0).max(60),
  min_on_bid_days: z.number().int().min(0).max(30),
  min_orders: z.number().int().min(0).max(10_000),
  min_rating: z.number().min(0).max(5),
  /** The rating rule only counts once the driver has this many ratings (ratings start empty after the data reset). */
  min_rating_count: z.number().int().min(0).max(1000),
  violation_months: z.number().int().min(0).max(36),
  tiers: z.array(z.number().int().min(10_000).max(100_000_000)).min(1).max(5),
  max_installment_percent: z.number().int().min(1).max(100),
  late_wait_days: z.number().int().min(0).max(365),
}).strict();
export type KasbonRules = z.infer<typeof rulesSchema>;
export const DEFAULT_KASBON_RULES: KasbonRules = { min_tenure_months: 3, min_on_bid_days: 20, min_orders: 100, min_rating: 4.5, min_rating_count: 10, violation_months: 3, tiers: [300_000, 500_000, 1_000_000], max_installment_percent: 20, late_wait_days: 30 };
export const KASBON_MIN_AMOUNT = 50_000;
/** Cak Ed, 27 Des 2026: HRD verifies first, then Finance decides. The Owner only watches these. */
export const HRD_ROLES = ['HRD'];
const FINANCE_ROLES = ['FINANCE_ADMIN'];

const requestSchema = z.object({ amount: z.number().int().min(KASBON_MIN_AMOUNT).max(100_000_000), method: z.enum(['DAILY', 'WEEKLY']), reason: z.string().trim().min(3).max(300) }).strict();
const paySchema = z.object({ amount: z.number().int().min(1000).max(100_000_000) }).strict();
const verifySchema = z.object({ decision: z.enum(['APPROVE', 'REJECT']), note: z.string().trim().max(300).optional() }).strict()
  .refine((value) => value.decision === 'APPROVE' || (value.note?.length ?? 0) >= 3, { message: 'Alasan penolakan wajib diisi.', path: ['note'] });
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const approveSchema = z.object({ decision: z.enum(['APPROVE', 'REJECT']), amount: z.number().int().min(KASBON_MIN_AMOUNT).max(100_000_000).optional(), method: z.enum(['DAILY', 'WEEKLY']).optional(), due_date: day.optional(), proof: z.string().min(64).max(1_400_000).optional(), note: z.string().trim().max(300).optional() }).strict()
  .superRefine((value, context) => {
    if (value.decision === 'APPROVE') { for (const field of ['amount', 'method', 'due_date', 'proof'] as const) if (!value[field]) context.addIssue({ code: 'custom', path: [field], message: 'Wajib diisi.' }); }
    else if ((value.note?.length ?? 0) < 3) context.addIssue({ code: 'custom', path: ['note'], message: 'Alasan penolakan wajib diisi.' });
  });
const dueSchema = z.object({ due_date: day }).strict();
const accessSchema = z.object({ mode: z.enum(['ALLOW', 'BLOCK', 'RULES']), note: z.string().trim().max(300).optional() }).strict();

const rupiah = (value: number) => 'Rp' + value.toLocaleString('id-ID');
export const addDays = (date: string, days: number): string => new Date(Date.parse(date + 'T12:00:00Z') + days * 86_400_000).toISOString().slice(0, 10);
export const daysBetween = (from: string, to: string): number => Math.round((Date.parse(to + 'T12:00:00Z') - Date.parse(from + 'T12:00:00Z')) / 86_400_000);

/** Installment size that clears `amount` between `from` and `due`, rounded up to Rp1.000. */
export function installmentFor(amount: number, method: 'DAILY' | 'WEEKLY', from: string, due: string): number {
  const days = daysBetween(from, due);
  const periods = Math.max(method === 'DAILY' ? days : Math.ceil(days / 7), 1);
  return Math.min(Math.ceil(amount / periods / 1000) * 1000, amount);
}

export async function kasbonRules(db: Database | Transaction): Promise<KasbonRules> {
  const [row] = await db.select().from(appSettings).where(eq(appSettings.key, KASBON_RULES_KEY));
  const parsed = rulesSchema.safeParse(row?.value);
  return parsed.success ? parsed.data : DEFAULT_KASBON_RULES;
}

type Driver = typeof drivers.$inferSelect;
export type Check = { key: string; label: string; ok: boolean };

/** Every rule for one driver, the current limit, and the largest daily installment their income allows. */
export async function eligibilityOf(db: Database | Transaction, driver: Driver, now = new Date()) {
  const rules = await kasbonRules(db);
  const today = businessDate(now);
  const since = new Date(now.getTime() - 30 * 86_400_000);
  const [access] = await db.select().from(driverKasbonAccess).where(eq(driverKasbonAccess.driverId, driver.id));
  const events = await db.select({ at: driverStatusEvents.occurredAt }).from(driverStatusEvents).where(and(eq(driverStatusEvents.driverId, driver.id), eq(driverStatusEvents.toState, 'ON_BID'), gte(driverStatusEvents.occurredAt, since)));
  const onBidDays = new Set(events.map((event) => businessDate(event.at))).size;
  const [main] = await db.select({ total: sql<number>`count(*)::int`, omset: sql<number>`coalesce(sum(${mainOmsetSql}), 0)::int` }).from(orders).where(and(eq(orders.assignedDriverId, driver.id), eq(orders.status, 'COMPLETED'), gte(orders.completedAt, since)));
  const [partner] = await db.select({ total: sql<number>`count(*)::int`, omset: sql<number>`coalesce(sum(${partnerOmsetSql}), 0)::int` }).from(orders).where(and(eq(orders.boncenganDriverId, driver.id), eq(orders.status, 'COMPLETED'), gte(orders.completedAt, since)));
  const [commission] = await db.select({ total: sql<number>`coalesce(-sum(${driverBalanceEntries.amount}), 0)::int` }).from(driverBalanceEntries).where(and(eq(driverBalanceEntries.driverId, driver.id), eq(driverBalanceEntries.entryType, 'ORDER_COMMISSION'), gte(driverBalanceEntries.createdAt, since)));
  const completed = (main?.total ?? 0) + (partner?.total ?? 0);
  const dailyIncome = Math.max(Math.floor(((main?.omset ?? 0) + (partner?.omset ?? 0) - (commission?.total ?? 0)) / Math.max(onBidDays, 1)), 0);

  const history = await db.select().from(driverKasbons).where(eq(driverKasbons.driverId, driver.id)).orderBy(desc(driverKasbons.createdAt));
  const open = history.find((row) => ['REQUESTED', 'VERIFIED', 'ACTIVE'].includes(row.status)) ?? null;
  const paid = history.filter((row) => row.status === 'PAID').sort((a, b) => (b.paidOffDate ?? '').localeCompare(a.paidOffDate ?? ''));
  const firstLate = paid.findIndex((row) => row.wasLate);
  const onTime = firstLate === -1 ? paid.length : firstLate;
  const tier = Math.min(onTime, rules.tiers.length - 1);
  const lastLate = paid.find((row) => row.wasLate)?.paidOffDate ?? null;
  const waitUntil = lastLate ? addDays(lastLate, rules.late_wait_days) : null;

  const joinedMonthsAgo = new Date(now); joinedMonthsAgo.setUTCMonth(joinedMonthsAgo.getUTCMonth() - rules.min_tenure_months);
  const violationSince = new Date(now); violationSince.setUTCMonth(violationSince.getUTCMonth() - rules.violation_months);
  const [violation] = await db.select({ id: auditLogs.id }).from(auditLogs).where(and(eq(auditLogs.entityType, 'driver'), eq(auditLogs.entityId, driver.id), eq(auditLogs.action, 'driver.managed'), gte(auditLogs.occurredAt, violationSince),
    sql`${auditLogs.afterData}->>'status' in ('SUSPENDED', 'BLACKLISTED')`)).limit(1);
  const rating = driver.ratingSummary as { average?: number; count?: number } | null;
  const ratingCounts = (rating?.count ?? 0) >= rules.min_rating_count;

  // These always apply; the Owner's "Izinkan" only waives the performance rules below them.
  const base: Check[] = [
    { key: 'ACTIVE', label: 'Akun aktif dan bukan training', ok: driver.status === 'ACTIVE' && driver.verificationStatus === 'VERIFIED' && !driver.deletedAt },
    { key: 'NO_OPEN', label: 'Tidak ada kasbon berjalan', ok: !open },
  ];
  const performance: Check[] = [
    { key: 'TENURE', label: 'Masa kerja minimal ' + rules.min_tenure_months + ' bulan', ok: driver.joinedAt <= joinedMonthsAgo },
    { key: 'ON_BID', label: 'ON BID ' + onBidDays + ' dari minimal ' + rules.min_on_bid_days + ' hari (30 hari terakhir)', ok: onBidDays >= rules.min_on_bid_days },
    { key: 'ORDERS', label: completed + ' dari minimal ' + rules.min_orders + ' order selesai (30 hari terakhir)', ok: completed >= rules.min_orders },
    { key: 'RATING', label: ratingCounts ? 'Rating ' + Number(rating?.average ?? 0).toFixed(1) + ' dari minimal ' + rules.min_rating : 'Rating minimal ' + rules.min_rating + ' (penilaian belum cukup, belum dihitung)', ok: !ratingCounts || Number(rating?.average ?? 0) >= rules.min_rating },
    { key: 'BALANCE', label: 'Saldo tidak minus', ok: driver.balanceAmount >= 0 },
    { key: 'VIOLATION', label: 'Tidak ada pelanggaran berat ' + rules.violation_months + ' bulan terakhir', ok: !violation },
    { key: 'LATE_WAIT', label: waitUntil && waitUntil > today ? 'Pernah telat bayar, bisa mengajukan lagi ' + waitUntil : 'Tidak sedang masa tunggu telat bayar', ok: !waitUntil || waitUntil <= today },
  ];
  const allowed = access?.mode === 'ALLOW';
  const eligible = access?.mode !== 'BLOCK' && base.every((check) => check.ok) && (allowed || performance.every((check) => check.ok));
  return {
    eligible, access: (access?.mode ?? 'RULES') as 'ALLOW' | 'BLOCK' | 'RULES', access_note: access?.note ?? null, checks: [...base, ...performance],
    tier: tier + 1, limit: rules.tiers[tier]!, daily_income: dailyIncome, max_daily_installment: Math.ceil(dailyIncome * rules.max_installment_percent / 100 / 1000) * 1000,
    open, history,
  };
}

/** Kasbon money still out with one driver (0 when none is running). */
export async function driverKasbonRemaining(db: Database | Transaction, driverId: string): Promise<number> {
  const [row] = await db.select({ total: sql<number>`coalesce(sum(${driverKasbons.amount} - ${driverKasbons.repaidAmount}), 0)::int` }).from(driverKasbons).where(and(eq(driverKasbons.driverId, driverId), eq(driverKasbons.status, 'ACTIVE')));
  return row?.total ?? 0;
}

/** Takes `amount` from the saldo against a running kasbon. The caller holds the kasbon row lock. */
async function repay(tx: Transaction, row: typeof driverKasbons.$inferSelect, amount: number, date: string, by: string | null, auto: boolean, periodsThrough?: number) {
  const entry = await postEntry(tx, { driverId: row.driverId, type: 'KASBON_PAYMENT', amount: -amount, businessDate: date, createdBy: by, description: (auto ? 'Cicilan kasbon ' : 'Bayar kasbon ') + row.kasbonNumber, metadata: { kasbon_id: row.id, auto, date, ...(periodsThrough === undefined ? {} : { periods_through: periodsThrough }) } });
  const repaid = row.repaidAmount + amount;
  const done = repaid >= row.amount;
  const late = row.wasLate || (auto && entry!.balanceAfter < 0) || (done && date > row.dueDate!);
  const [updated] = await tx.update(driverKasbons).set({ repaidAmount: repaid, wasLate: late, ...(done ? { status: 'PAID', paidOffDate: date } : {}), updatedAt: new Date() }).where(eq(driverKasbons.id, row.id)).returning();
  return updated!;
}

/** Nightly installments for `date`: every day, or every seventh day after the payout; on and after the due date everything left. Safe to re-run. */
export async function runKasbonInstallments(db: Database, date: string, runBy: string | null): Promise<number> {
  const running = await db.select({ id: driverKasbons.id }).from(driverKasbons).where(eq(driverKasbons.status, 'ACTIVE'));
  let total = 0;
  for (const item of running) {
    await db.transaction(async (tx) => {
      const [row] = await tx.select().from(driverKasbons).where(eq(driverKasbons.id, item.id)).for('update');
      if (!row || row.status !== 'ACTIVE' || !row.disbursedDate || date <= row.disbursedDate) return;
      const overdue = date >= row.dueDate!;
      // Periods that have passed since the payout: every day, or every seventh day. Each automatic posting records how
      // many it covered, so a missed night is taken with the next run and no period is ever taken twice.
      const passed = Math.floor(daysBetween(row.disbursedDate, date) / (row.method === 'WEEKLY' ? 7 : 1));
      const [taken] = await tx.select({ periods: sql<number>`coalesce(max((${driverBalanceEntries.metadata}->>'periods_through')::int), count(*))::int`, today: sql<number>`count(*) filter (where ${driverBalanceEntries.metadata}->>'date' = ${date})::int` })
        .from(driverBalanceEntries).where(and(eq(driverBalanceEntries.driverId, row.driverId), eq(driverBalanceEntries.entryType, 'KASBON_PAYMENT'),
          sql`${driverBalanceEntries.metadata}->>'kasbon_id' = ${row.id}`, sql`${driverBalanceEntries.metadata}->>'auto' = 'true'`));
      const owed = passed - (taken?.periods ?? 0);
      if ((taken?.today ?? 0) > 0 || (!overdue && owed <= 0)) return;
      const remaining = row.amount - row.repaidAmount;
      const amount = overdue ? remaining : Math.min(row.installmentAmount * owed, remaining);
      await repay(tx, row, amount, date, runBy, true, passed);
      total += amount;
    });
  }
  return total;
}

export function createDriverKasbonService(db: Database, storage: FileStorage) {
  type Row = typeof driverKasbons.$inferSelect;
  const view = (row: Row, extra: Record<string, unknown> = {}) => ({
    id: row.id, kasbon_number: row.kasbonNumber, driver_id: row.driverId, requested_amount: row.requestedAmount, amount: row.amount, reason: row.reason, method: row.method,
    installment_amount: row.installmentAmount, due_date: row.dueDate, status: row.status, repaid_amount: row.repaidAmount, remaining: row.status === 'ACTIVE' ? row.amount - row.repaidAmount : 0,
    was_late: row.wasLate, verified_at: row.verifiedAt, verify_note: row.verifyNote, reviewed_at: row.reviewedAt, review_note: row.reviewNote, disbursed_date: row.disbursedDate,
    paid_off_date: row.paidOffDate, proof_file_id: row.proofAssetId, created_at: row.createdAt, ...extra,
  });

  async function staff(principal: Principal, allowed: string[], message: string) {
    const actor = await authorize(db, principal.userId, principal.sessionId, 'drivers.read.all');
    const context = await accessContext(db, actor.user.id, principal.sessionId);
    if (!context.roleCodes.some((code) => allowed.includes(code))) throw new AppError(403, 'FORBIDDEN', message);
    return context;
  }

  const driverOf = async (tx: Database | Transaction, driverId: string, lock = false) => {
    const query = tx.select().from(drivers).where(and(eq(drivers.id, driverId), isNull(drivers.deletedAt)));
    const [driver] = lock ? await query.for('update') : await query;
    if (!driver) throw new AppError(404, 'NOT_FOUND', 'Driver tidak ditemukan.');
    return driver;
  };

  async function tell(tx: Transaction, driverId: string, key: string, text: string) {
    const [person] = await tx.select({ id: users.id, phone: users.whatsappNumber }).from(drivers).innerJoin(users, eq(users.id, drivers.userId)).where(eq(drivers.id, driverId));
    if (person) await notify(tx, { type: 'USER', id: person.id, phone: person.phone }, { kind: 'DRIVER_KASBON', dedupeKey: key, whatsappBody: text, pushTitle: 'Kasbon', pushBody: text, entityType: 'driver_kasbon', ttlHours: 48 });
  }
  async function tellStaff(tx: Transaction, permission: string, key: string, text: string) {
    for (const person of await staffWith(tx, permission)) await notify(tx, { type: 'USER', id: person.id, phone: person.phone }, { kind: 'DRIVER_KASBON_STAFF', dedupeKey: key + ':' + person.id, whatsappBody: text, pushTitle: 'Kasbon Driver', pushBody: text, entityType: 'driver_kasbon', ttlHours: 48 });
  }

  async function locked(tx: Transaction, kasbonId: string, status: string[]): Promise<Row> {
    const [row] = await tx.select().from(driverKasbons).where(eq(driverKasbons.id, kasbonId)).for('update');
    if (!row) throw new AppError(404, 'NOT_FOUND', 'Kasbon tidak ditemukan.');
    if (!status.includes(row.status)) throw new AppError(409, 'KASBON_PROCESSED', 'Kasbon ini sudah diproses.', { status: row.status });
    return row;
  }
  const changed = (driverId: string) => emit('finance', [keys.staff, keys.driver(driverId)]);

  return {
    /** The driver sees the menu only when eligible or when there is something to show (Cak Ed, 23 Des 2026). */
    async own(principal: Principal) {
      const { driver } = await requireOwnDriver(db, principal, 'drivers.profile.read.own');
      const state = await eligibilityOf(db, driver);
      return {
        visible: state.eligible || state.history.length > 0, eligible: state.eligible, limit: state.limit, tier: state.tier, min_amount: KASBON_MIN_AMOUNT,
        balance: driver.balanceAmount, open: state.open ? view(state.open) : null, items: state.history.slice(0, 20).map((row) => view(row)),
      };
    },

    async request(principal: Principal, input: z.infer<typeof requestSchema>, requestId: string) {
      const { actor, driver } = await requireOwnDriver(db, principal, 'settlements.submit.own');
      return db.transaction(async (tx) => {
        const current = await driverOf(tx, driver.id, true);
        const state = await eligibilityOf(tx, current);
        if (!state.eligible) throw new AppError(422, 'KASBON_NOT_ELIGIBLE', 'Anda belum memenuhi syarat kasbon.');
        if (input.amount > state.limit) throw new AppError(422, 'KASBON_OVER_LIMIT', 'Batas kasbon Anda saat ini ' + rupiah(state.limit) + '.', { limit: state.limit });
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext('code:KSD'))`);
        const stamp = businessDate().slice(0, 7).replace('-', '');
        const [count] = await tx.select({ total: sql<number>`count(*)::int` }).from(driverKasbons).where(sql`${driverKasbons.kasbonNumber} like ${'KSD-' + stamp + '-%'}`);
        const [row] = await tx.insert(driverKasbons).values({ kasbonNumber: 'KSD-' + stamp + '-' + String((count?.total ?? 0) + 1).padStart(4, '0'), driverId: driver.id, requestedAmount: input.amount, method: input.method, reason: input.reason }).returning();
        await tellStaff(tx, 'staff.applications.review', 'kasbon-request:' + row!.id, 'Kasbon driver ' + (driver.username ?? driver.driverCode) + ' ' + rupiah(input.amount) + ' menunggu verifikasi HRD.');
        changed(driver.id);
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'driver.kasbon.requested', entityType: 'driver_kasbon', entityId: row!.id, after: { amount: input.amount, method: input.method } });
        return view(row!);
      });
    },

    async cancel(principal: Principal, kasbonId: string, requestId: string) {
      const { actor, driver } = await requireOwnDriver(db, principal, 'settlements.submit.own');
      return db.transaction(async (tx) => {
        const row = await locked(tx, kasbonId, ['REQUESTED', 'VERIFIED']);
        if (row.driverId !== driver.id) throw new AppError(404, 'NOT_FOUND', 'Kasbon tidak ditemukan.');
        const [updated] = await tx.update(driverKasbons).set({ status: 'CANCELLED', updatedAt: new Date() }).where(eq(driverKasbons.id, row.id)).returning();
        changed(driver.id);
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'driver.kasbon.cancelled', entityType: 'driver_kasbon', entityId: row.id });
        return view(updated!);
      });
    },

    /** Extra payment from the saldo, on top of the scheduled installments. */
    async pay(principal: Principal, kasbonId: string, input: z.infer<typeof paySchema>, requestId: string) {
      const { actor, driver } = await requireOwnDriver(db, principal, 'settlements.submit.own');
      return db.transaction(async (tx) => {
        const row = await locked(tx, kasbonId, ['ACTIVE']);
        if (row.driverId !== driver.id) throw new AppError(404, 'NOT_FOUND', 'Kasbon tidak ditemukan.');
        const current = await driverOf(tx, driver.id, true);
        const remaining = row.amount - row.repaidAmount;
        if (input.amount > remaining) throw new AppError(422, 'KASBON_OVERPAY', 'Sisa kasbon Anda ' + rupiah(remaining) + '.', { remaining });
        if (input.amount > current.balanceAmount) throw new AppError(422, 'BALANCE_TOO_LOW', 'Saldo Anda ' + rupiah(current.balanceAmount) + ', tidak cukup.');
        const updated = await repay(tx, row, input.amount, businessDate(), actor.user.id, false);
        changed(driver.id);
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'driver.kasbon.paid_extra', entityType: 'driver_kasbon', entityId: row.id, after: { amount: input.amount, remaining: updated.amount - updated.repaidAmount } });
        return view(updated);
      });
    },

    /** HRD, Admin Finance and Owner: every kasbon, the ones waiting on someone first, with the checklist for those still to be decided. */
    async list(principal: Principal) {
      const context = await staff(principal, ['HRD', 'FINANCE_ADMIN', 'OWNER'], 'Kasbon driver hanya untuk HRD, Admin Finance, dan Owner.');
      const rows = await db.select({ row: driverKasbons, driver: drivers, full_name: users.displayName }).from(driverKasbons).innerJoin(drivers, eq(drivers.id, driverKasbons.driverId)).innerJoin(users, eq(users.id, drivers.userId))
        .orderBy(sql`case ${driverKasbons.status} when 'REQUESTED' then 0 when 'VERIFIED' then 1 when 'ACTIVE' then 2 else 3 end`, desc(driverKasbons.createdAt)).limit(100);
      const items = [];
      for (const { row, driver, full_name } of rows) {
        const pending = row.status === 'REQUESTED' || row.status === 'VERIFIED';
        const state = pending ? await eligibilityOf(db, driver) : null;
        items.push(view(row, {
          driver_code: driver.driverCode, full_name, balance: driver.balanceAmount, bank_name: driver.bankName, bank_account: driver.bankAccountNumber,
          // The open request itself is not held against the driver here.
          ...(state ? { checks: state.checks.filter((check) => check.key !== 'NO_OPEN'), tier: state.tier, limit: state.limit, daily_income: state.daily_income, max_daily_installment: state.max_daily_installment } : {}),
        }));
      }
      const [outstanding] = await db.select({ total: sql<number>`coalesce(sum(${driverKasbons.amount} - ${driverKasbons.repaidAmount}), 0)::int` }).from(driverKasbons).where(eq(driverKasbons.status, 'ACTIVE'));
      return { items, outstanding: outstanding?.total ?? 0, can_verify: context.roleCodes.some((code) => HRD_ROLES.includes(code)), can_approve: context.roleCodes.some((code) => FINANCE_ROLES.includes(code)) && context.permissionKeys.includes('settlements.adjust'), is_owner: context.roleCodes.includes('OWNER') };
    },

    async verify(principal: Principal, kasbonId: string, input: z.infer<typeof verifySchema>, requestId: string) {
      const actor = await staff(principal, HRD_ROLES, 'Verifikasi kasbon dilakukan HRD.');
      return db.transaction(async (tx) => {
        const row = await locked(tx, kasbonId, ['REQUESTED']);
        const approve = input.decision === 'APPROVE';
        const [updated] = await tx.update(driverKasbons).set({ status: approve ? 'VERIFIED' : 'REJECTED', verifiedBy: actor.user.id, verifiedAt: new Date(), verifyNote: input.note ?? null, updatedAt: new Date() }).where(eq(driverKasbons.id, row.id)).returning();
        if (approve) await tellStaff(tx, 'settlements.verify', 'kasbon-verified:' + row.id, 'Kasbon ' + row.kasbonNumber + ' ' + rupiah(row.requestedAmount) + ' sudah diverifikasi HRD, menunggu persetujuan Finance.');
        else await tell(tx, row.driverId, 'kasbon-rejected:' + row.id, 'Pengajuan kasbon ditolak: ' + input.note);
        changed(row.driverId);
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: approve ? 'driver.kasbon.verified' : 'driver.kasbon.rejected', entityType: 'driver_kasbon', entityId: row.id, after: { note: input.note ?? null } });
        return view(updated!);
      });
    },

    /** Finance: approve and transfer, or reject. */
    async approve(principal: Principal, kasbonId: string, input: z.infer<typeof approveSchema>, requestId: string) {
      await staff(principal, FINANCE_ROLES, 'Persetujuan kasbon driver dilakukan Admin Finance.');
      const image = input.decision === 'APPROVE' && input.proof ? decodeImageDataUrl(input.proof, 'bukti transfer') : null;
      const stored = image ? await storage.put(image.bytes, image.extension, 'kasbon') : null;
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'settlements.adjust', true);
        const row = await locked(tx, kasbonId, ['VERIFIED']);
        const now = new Date();
        const today = businessDate(now);
        if (input.decision === 'REJECT') {
          const [rejected] = await tx.update(driverKasbons).set({ status: 'REJECTED', reviewedBy: actor.user.id, reviewedAt: now, reviewNote: input.note ?? null, updatedAt: now }).where(eq(driverKasbons.id, row.id)).returning();
          await tell(tx, row.driverId, 'kasbon-rejected:' + row.id, 'Pengajuan kasbon ditolak: ' + input.note);
          changed(row.driverId);
          await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'driver.kasbon.rejected', entityType: 'driver_kasbon', entityId: row.id, after: { note: input.note ?? null } });
          return view(rejected!);
        }
        const amount = input.amount!;
        const method = input.method!;
        const due = input.due_date!;
        if (due <= today) throw new AppError(422, 'KASBON_DUE_PAST', 'Tanggal jatuh tempo harus setelah hari ini.');
        const driver = await driverOf(tx, row.driverId, true);
        if (driver.status !== 'ACTIVE') throw new AppError(422, 'KASBON_DRIVER_INACTIVE', 'Akun driver ini sedang tidak aktif.');
        const state = await eligibilityOf(tx, driver, now);
        // The Owner may have blocked the driver after the request came in (audit 28 Des 2026).
        if (state.access === 'BLOCK') throw new AppError(422, 'KASBON_DRIVER_BLOCKED', 'Owner memblokir kasbon untuk driver ini. Tolak pengajuan ini.');
        if (amount > state.limit) throw new AppError(422, 'KASBON_OVER_LIMIT', 'Batas kasbon driver ini ' + rupiah(state.limit) + '.', { limit: state.limit });
        const installment = installmentFor(amount, method, today, due);
        const perDay = method === 'DAILY' ? installment : Math.ceil(installment / 7);
        if (state.max_daily_installment > 0 && perDay > state.max_daily_installment) {
          throw new AppError(422, 'KASBON_INSTALLMENT_TOO_BIG', 'Cicilan ' + rupiah(perDay) + ' per hari melebihi batas ' + rupiah(state.max_daily_installment) + ' (dari rata-rata pendapatan driver). Mundurkan jatuh tempo atau kecilkan nominal.', { max_daily: state.max_daily_installment });
        }
        const saldo = await findActiveSaldoAccount(tx);
        if (!saldo) throw new AppError(422, 'NO_SALDO_ACCOUNT', 'Belum ada rekening Saldo aktif.');
        const [asset] = await tx.insert(fileAssets).values({ objectKey: stored!.objectKey, mimeType: image!.mimeType, sizeBytes: stored!.sizeBytes, checksum: stored!.checksum, ownerType: 'DRIVER_KASBON', ownerId: row.id, uploadedBy: actor.user.id }).returning({ id: fileAssets.id });
        await postAccountEntry(tx, { accountId: saldo.id, direction: 'OUT', amount, source: 'DRIVER_KASBON', referenceId: row.id, businessDate: today, description: 'Kasbon ' + row.kasbonNumber + ' driver ' + (driver.username ?? driver.driverCode), createdBy: actor.user.id });
        const [updated] = await tx.update(driverKasbons).set({ status: 'ACTIVE', amount, method, dueDate: due, installmentAmount: installment, disbursedDate: today, proofAssetId: asset!.id, reviewedBy: actor.user.id, reviewedAt: now, reviewNote: input.note ?? null, updatedAt: now }).where(eq(driverKasbons.id, row.id)).returning();
        await tell(tx, row.driverId, 'kasbon-paid-out:' + row.id, 'Kasbon ' + rupiah(amount) + ' disetujui dan sudah ditransfer. Cicilan ' + rupiah(installment) + (method === 'DAILY' ? ' per hari' : ' per minggu') + ' dari saldo, jatuh tempo ' + due + '.');
        changed(row.driverId);
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'driver.kasbon.approved', entityType: 'driver_kasbon', entityId: row.id, after: { amount, method, due_date: due, installment } });
        return view(updated!);
      });
    },

    /** Finance moves the due date of a running kasbon; the installment is recalculated over what is left. */
    async setDueDate(principal: Principal, kasbonId: string, input: z.infer<typeof dueSchema>, requestId: string) {
      await staff(principal, FINANCE_ROLES, 'Jatuh tempo kasbon diubah Admin Finance.');
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'settlements.adjust', true);
        const row = await locked(tx, kasbonId, ['ACTIVE']);
        const today = businessDate();
        if (input.due_date <= today) throw new AppError(422, 'KASBON_DUE_PAST', 'Tanggal jatuh tempo harus setelah hari ini.');
        const installment = installmentFor(row.amount - row.repaidAmount, row.method as 'DAILY' | 'WEEKLY', today, input.due_date);
        const [updated] = await tx.update(driverKasbons).set({ dueDate: input.due_date, installmentAmount: installment, updatedAt: new Date() }).where(eq(driverKasbons.id, row.id)).returning();
        changed(row.driverId);
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'driver.kasbon.due_changed', entityType: 'driver_kasbon', entityId: row.id, before: { due_date: row.dueDate, installment: row.installmentAmount }, after: { due_date: input.due_date, installment } });
        return view(updated!);
      });
    },

    /** Owner: the rules, the drivers who qualify today and the per-driver overrides. */
    async settings(principal: Principal) {
      await authorize(db, principal.userId, principal.sessionId, 'payroll.rates.manage');
      const people = await db.select({ driver: drivers, full_name: users.displayName }).from(drivers).innerJoin(users, eq(users.id, drivers.userId))
        .where(and(isNull(drivers.deletedAt), or(eq(drivers.status, 'ACTIVE'), eq(drivers.status, 'TRAINING')))).orderBy(asc(users.displayName));
      const rows = [];
      for (const { driver, full_name } of people) {
        const state = await eligibilityOf(db, driver);
        rows.push({ driver_id: driver.id, driver_code: driver.driverCode, full_name, eligible: state.eligible, access: state.access, limit: state.limit, // "Izinkan" waives the performance rules, so only the two that still apply are listed for such a driver.
        unmet: state.checks.filter((check) => !check.ok && (state.access !== 'ALLOW' || check.key === 'ACTIVE' || check.key === 'NO_OPEN')).map((check) => check.label) });
      }
      return { rules: await kasbonRules(db), drivers: rows };
    },

    async saveRules(principal: Principal, input: KasbonRules, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'payroll.rates.manage', true);
        const before = await kasbonRules(tx);
        await tx.insert(appSettings).values({ key: KASBON_RULES_KEY, value: input, updatedBy: actor.user.id }).onConflictDoUpdate({ target: appSettings.key, set: { value: input, updatedBy: actor.user.id, updatedAt: new Date() } });
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'driver.kasbon.rules_saved', entityType: 'app_setting', entityId: null, before, after: input });
        return input;
      });
    },

    async setAccess(principal: Principal, driverId: string, input: z.infer<typeof accessSchema>, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'payroll.rates.manage', true);
        await driverOf(tx, driverId);
        if (input.mode === 'RULES') await tx.delete(driverKasbonAccess).where(eq(driverKasbonAccess.driverId, driverId));
        else await tx.insert(driverKasbonAccess).values({ driverId, mode: input.mode, note: input.note ?? null, setBy: actor.user.id }).onConflictDoUpdate({ target: driverKasbonAccess.driverId, set: { mode: input.mode, note: input.note ?? null, setBy: actor.user.id, updatedAt: new Date() } });
        changed(driverId);
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'driver.kasbon.access_set', entityType: 'driver', entityId: driverId, after: input });
        return { driver_id: driverId, mode: input.mode };
      });
    },
  };
}

type Authenticate = (request: FastifyRequest) => Promise<Principal>;
export function registerDriverKasbonRoutes(app: FastifyInstance, db: Database, storage: FileStorage, authenticate: Authenticate): void {
  const service = createDriverKasbonService(db, storage);
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  const id = (params: unknown): string => z.object({ id: z.string().uuid() }).parse(params).id;
  app.get('/api/v1/driver/kasbon', async (request) => envelope(request, await service.own(await authenticate(request))));
  app.post('/api/v1/driver/kasbon', async (request, reply) => reply.code(201).send(envelope(request, await service.request(await authenticate(request), requestSchema.parse(request.body), request.id))));
  app.post('/api/v1/driver/kasbon/:id/cancel', async (request) => envelope(request, await service.cancel(await authenticate(request), id(request.params), request.id)));
  app.post('/api/v1/driver/kasbon/:id/pay', async (request, reply) => {
    const principal = await authenticate(request);
    const input = paySchema.parse(request.body);
    const kasbonId = id(request.params);
    const key = typeof request.headers['idempotency-key'] === 'string' ? request.headers['idempotency-key'] : undefined;
    const result = await withIdempotency(db, { actorKey: principal.userId ?? principal.sessionId, path: '/driver/kasbon/' + kasbonId + '/pay', key, payload: input }, async () => ({ status: 200, body: envelope(request, await service.pay(principal, kasbonId, input, request.id)) }));
    if (result.replayed) reply.header('idempotent-replayed', 'true');
    return reply.code(result.status).send(result.body);
  });
  app.get('/api/v1/admin/driver-kasbons', async (request) => envelope(request, await service.list(await authenticate(request))));
  app.post('/api/v1/admin/driver-kasbons/:id/verify', async (request) => envelope(request, await service.verify(await authenticate(request), id(request.params), verifySchema.parse(request.body), request.id)));
  app.post('/api/v1/admin/driver-kasbons/:id/approve', { bodyLimit: 1_800_000 }, async (request) => envelope(request, await service.approve(await authenticate(request), id(request.params), approveSchema.parse(request.body), request.id)));
  app.post('/api/v1/admin/driver-kasbons/:id/due-date', async (request) => envelope(request, await service.setDueDate(await authenticate(request), id(request.params), dueSchema.parse(request.body), request.id)));
  app.get('/api/v1/admin/kasbon-settings', async (request) => envelope(request, await service.settings(await authenticate(request))));
  app.put('/api/v1/admin/kasbon-settings', async (request) => envelope(request, await service.saveRules(await authenticate(request), rulesSchema.parse(request.body), request.id)));
  app.post('/api/v1/admin/drivers/:id/kasbon-access', async (request) => envelope(request, await service.setAccess(await authenticate(request), id(request.params), accessSchema.parse(request.body), request.id)));
}
