import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, desc, eq, isNull, like, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { FileStorage } from '../../adapters/storage.js';
import type { Database, Transaction } from '../../db/client.js';
import { fileAssets, operatingExpenses, payrollSlips, roles, staffAttendance, staffProfiles, userRoles, users } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { decodeImageDataUrl } from '../../shared/images.js';
import { businessDate } from '../../shared/time.js';
import type { Principal } from '../auth/service.js';
import { findActiveSaldoAccount, postAccountEntry } from '../finance/accounts.js';
import { authorize } from '../rbac/policy.js';

/**
 * Owner, 12 Okt 2026: a slip's base pay is attendance days that month x dailyRate (both snapshotted at generation
 * time, so a later rate change never rewrites an old slip) plus a manually-entered Insentif — the Owner wants that
 * figure typed fresh each time, not a stored default. "attendance days" counts CHECK_IN rows, not CHECK_OUT, since a
 * day the Admin forgot to clock out of is still a day they worked.
 */
const periodMonth = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const generateSchema = z.object({ user_id: z.string().uuid(), period_month: periodMonth, incentive_amount: z.number().int().min(0).max(1_000_000_000).default(0), note: z.string().trim().max(300).optional() }).strict();
const paySchema = z.object({ proof: z.string().min(64).max(1_400_000) }).strict();
const voidSchema = z.object({ reason: z.string().trim().min(3).max(300) }).strict();
const rateSchema = z.object({ daily_rate: z.number().int().min(0).max(10_000_000) }).strict();
const listQuery = z.object({ user_id: z.string().uuid().optional(), period_month: periodMonth.optional(), limit: z.coerce.number().int().min(1).max(100).default(25) }).strict();

async function nextNumber(tx: Transaction, periodMonthValue: string): Promise<string> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('code:SLP'))`);
  const stamp = periodMonthValue.replace('-', '');
  const [row] = await tx.select({ total: sql<number>`count(*)::int` }).from(payrollSlips).where(sql`${payrollSlips.slipNumber} like ${'SLP-' + stamp + '-%'}`);
  return 'SLP-' + stamp + '-' + String((row?.total ?? 0) + 1).padStart(4, '0');
}

export function createPayrollService(db: Database, storage: FileStorage) {
  const slipView = (row: typeof payrollSlips.$inferSelect & { display_name?: string | null }) => ({
    id: row.id, slip_number: row.slipNumber, user_id: row.userId, display_name: row.display_name ?? null, period_month: row.periodMonth,
    attendance_days: row.attendanceDays, daily_rate: row.dailyRate, base_amount: row.baseAmount, incentive_amount: row.incentiveAmount, total_amount: row.totalAmount,
    status: row.status, note: row.note, pay_proof_file_id: row.payProofAssetId, paid_at: row.paidAt, void_reason: row.voidReason, created_at: row.createdAt,
  });

  return {
    /** Only OPS_ADMIN accounts show up — the staff this feature is scoped to (Owner, 12 Okt 2026). */
    async listStaff(principal: Principal) {
      await authorize(db, principal.userId, principal.sessionId, 'staff.attendance.read.all');
      const rows = await db.select({ user_id: users.id, display_name: users.displayName, status: users.status, daily_rate: staffProfiles.dailyRate })
        .from(users).innerJoin(userRoles, eq(userRoles.userId, users.id)).innerJoin(roles, eq(roles.id, userRoles.roleId))
        .leftJoin(staffProfiles, eq(staffProfiles.userId, users.id))
        .where(and(eq(roles.code, 'OPS_ADMIN'), eq(userRoles.scopeType, 'GLOBAL'), eq(userRoles.status, 'ACTIVE'), isNull(userRoles.deletedAt), isNull(users.deletedAt)))
        .groupBy(users.id, users.displayName, users.status, staffProfiles.dailyRate).orderBy(users.displayName);
      return rows.map((row) => ({ user_id: row.user_id, display_name: row.display_name, status: row.status, daily_rate: row.daily_rate ?? 0 }));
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
      return rows.map((row) => slipView(row));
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
        const attendanceDays = attendanceCount?.total ?? 0;
        const baseAmount = attendanceDays * dailyRate;
        const totalAmount = baseAmount + input.incentive_amount;

        if (existing) {
          const [updated] = await tx.update(payrollSlips).set({
            attendanceDays, dailyRate, baseAmount, incentiveAmount: input.incentive_amount, totalAmount, note: input.note ?? null, generatedBy: actor.user.id, updatedAt: new Date(),
          }).where(eq(payrollSlips.id, existing.id)).returning();
          await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'payroll.slip.regenerated', entityType: 'payroll_slip', entityId: existing.id, after: { attendance_days: attendanceDays, total_amount: totalAmount } });
          return slipView({ ...updated!, display_name: staff.displayName });
        }

        const number = await nextNumber(tx, input.period_month);
        const [row] = await tx.insert(payrollSlips).values({
          slipNumber: number, userId: input.user_id, periodMonth: input.period_month, attendanceDays, dailyRate, baseAmount, incentiveAmount: input.incentive_amount, totalAmount, note: input.note ?? null, generatedBy: actor.user.id,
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
        const now = new Date();
        const [proofAsset] = await tx.insert(fileAssets).values({ objectKey: stored.objectKey, mimeType: image.mimeType, sizeBytes: stored.sizeBytes, checksum: stored.checksum, ownerType: 'PAYROLL_SLIP', ownerId: slipId, uploadedBy: actor.user.id }).returning({ id: fileAssets.id });

        const [expense] = await tx.insert(operatingExpenses).values({ category: 'Gaji', amount: row.slip.totalAmount, expenseDate: businessDate(), description: 'Gaji ' + row.displayName + ' periode ' + row.slip.periodMonth + ' (' + row.slip.slipNumber + ')', createdBy: actor.user.id }).returning();
        const saldo = await findActiveSaldoAccount(tx);
        if (saldo) await postAccountEntry(tx, { accountId: saldo.id, direction: 'OUT', amount: row.slip.totalAmount, source: 'OPERATING_EXPENSE', referenceId: expense!.id, businessDate: businessDate(), description: 'Gaji ' + row.displayName, createdBy: actor.user.id });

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
          if (saldo) await postAccountEntry(tx, { accountId: saldo.id, direction: 'IN', amount: row.slip.totalAmount, source: 'OPERATING_EXPENSE_REVERSAL', referenceId: row.slip.expenseId, businessDate: businessDate(), description: 'Pembatalan gaji: ' + row.displayName, createdBy: actor.user.id });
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

  app.get('/api/v1/admin/payroll/slips', async (request) => envelope(request, await service.list(await authenticate(request), listQuery.parse(request.query))));
  app.post('/api/v1/admin/payroll/slips', async (request, reply) => reply.code(201).send(envelope(request, await service.generate(await authenticate(request), generateSchema.parse(request.body), request.id))));
  app.post('/api/v1/admin/payroll/slips/:id/pay', { bodyLimit: 1_800_000 }, async (request) => envelope(request, await service.pay(await authenticate(request), id(request.params), paySchema.parse(request.body), request.id)));
  app.post('/api/v1/admin/payroll/slips/:id/void', async (request) => envelope(request, await service.void(await authenticate(request), id(request.params), voidSchema.parse(request.body), request.id)));

  app.get('/api/v1/staff/payroll-slips', async (request) => envelope(request, await service.ownList(await authenticate(request))));
}
