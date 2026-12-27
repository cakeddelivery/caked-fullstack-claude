import { emit, keys } from '../realtime/hub.js';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, asc, desc, eq, inArray, isNull, lte, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { FileStorage } from '../../adapters/storage.js';
import type { Database, Transaction } from '../../db/client.js';
import { fileAssets, payrollSlips, roles, staffAttendance, staffKasbonRepayments, staffKasbons, staffProfiles, userRoles, users } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { decodeImageDataUrl } from '../../shared/images.js';
import { businessDate } from '../../shared/time.js';
import type { Principal } from '../auth/service.js';
import { findActiveSaldoAccount, postAccountEntry } from '../finance/accounts.js';
import { notify, staffWith } from '../notifications/triggers.js';
import { authorize } from '../rbac/policy.js';
import { DEFAULTS, monthEndOf } from './payroll-rules.js';

/**
 * Kasbon karyawan (Cak Ed, 23 Des 2026): Admin OPS and HRD may take at most half of the base salary earned so far this month (incentives do not
 * count). Finance or Owner approves and transfers it; it is taken back from that month's salary slip, paid on the 2nd of the next month.
 */
export const STAFF_KASBON_PERCENT = 50;
export const STAFF_KASBON_ROLES = ['OPS_ADMIN', 'HRD'] as const;
const requestSchema = z.object({ amount: z.number().int().min(10_000).max(100_000_000), reason: z.string().trim().min(3).max(300) }).strict();
const reviewSchema = z.object({ decision: z.enum(['APPROVE', 'REJECT']), amount: z.number().int().min(10_000).max(100_000_000).optional(), proof: z.string().min(64).max(1_400_000).optional(), note: z.string().trim().max(300).optional() }).strict()
  .superRefine((value, context) => {
    if (value.decision === 'APPROVE' && !value.proof) context.addIssue({ code: 'custom', path: ['proof'], message: 'Bukti transfer wajib diunggah.' });
    if (value.decision === 'REJECT' && (value.note?.length ?? 0) < 3) context.addIssue({ code: 'custom', path: ['note'], message: 'Alasan penolakan wajib diisi.' });
  });

const rupiah = (value: number) => 'Rp' + value.toLocaleString('id-ID');
const payDayAfter = (period: string): string => {
  const next = new Date(monthEndOf(period) + 'T12:00:00Z');
  next.setUTCDate(next.getUTCDate() + 2);
  return next.toISOString().slice(0, 10);
};

/** Base salary earned from the 1st of this month up to `today`: Admin OPS by days checked in, HRD's fixed Gaji Pokok by calendar days passed. */
export async function accruedBaseSalary(db: Database | Transaction, userId: string, today: string): Promise<number> {
  const period = today.slice(0, 7);
  const [profile] = await db.select().from(staffProfiles).where(eq(staffProfiles.userId, userId));
  const [hrd] = await db.select({ id: userRoles.id }).from(userRoles).innerJoin(roles, eq(roles.id, userRoles.roleId))
    .where(and(eq(userRoles.userId, userId), eq(roles.code, 'HRD'), eq(userRoles.status, 'ACTIVE'), isNull(userRoles.deletedAt))).limit(1);
  if (hrd) return Math.floor((profile?.baseSalary ?? DEFAULTS.baseSalary) * Number(today.slice(8, 10)) / Number(monthEndOf(period).slice(8, 10)));
  const [days] = await db.select({ total: sql<number>`count(*)::int` }).from(staffAttendance)
    .where(and(eq(staffAttendance.userId, userId), eq(staffAttendance.attendanceType, 'CHECK_IN'), sql`${staffAttendance.businessDate} like ${period + '-%'}`, lte(staffAttendance.businessDate, today)));
  return (days?.total ?? 0) * (profile?.dailyRate ?? 0);
}

async function allowance(db: Database | Transaction, userId: string, today: string, excludeId?: string) {
  const period = today.slice(0, 7);
  const accrued = await accruedBaseSalary(db, userId, today);
  const limit = Math.floor(accrued * STAFF_KASBON_PERCENT / 100 / 1000) * 1000;
  const [taken] = await db.select({ total: sql<number>`coalesce(sum(${staffKasbons.amount}), 0)::int` }).from(staffKasbons)
    .where(and(eq(staffKasbons.userId, userId), eq(staffKasbons.periodMonth, period), inArray(staffKasbons.status, ['REQUESTED', 'ACTIVE', 'PAID']), excludeId ? ne(staffKasbons.id, excludeId) : undefined));
  return { period_month: period, accrued, limit, used: taken?.total ?? 0, available: Math.max(limit - (taken?.total ?? 0), 0), pay_date: payDayAfter(period) };
}

/** What is still to be taken back from a person's salary slip of `periodMonth` (older unpaid kasbon included), oldest first. */
export async function staffKasbonOpen(db: Database | Transaction, userId: string, periodMonth: string) {
  return db.select().from(staffKasbons).where(and(eq(staffKasbons.userId, userId), eq(staffKasbons.status, 'ACTIVE'), lte(staffKasbons.periodMonth, periodMonth))).orderBy(asc(staffKasbons.periodMonth), asc(staffKasbons.createdAt));
}
export const openAmount = (rows: { amount: number; repaidAmount: number }[]): number => rows.reduce((sum, row) => sum + row.amount - row.repaidAmount, 0);

/** All kasbon money still out with staff. */
export async function staffKasbonOutstanding(db: Database | Transaction): Promise<number> {
  const [row] = await db.select({ total: sql<string>`coalesce(sum(${staffKasbons.amount} - ${staffKasbons.repaidAmount}), 0)::bigint` }).from(staffKasbons).where(eq(staffKasbons.status, 'ACTIVE'));
  return Number(row?.total ?? 0);
}

/** A slip was paid: take its kasbon back, oldest first, and put that money back into the Saldo account. */
export async function repayFromSlip(tx: Transaction, slip: { id: string; userId: string; periodMonth: string; kasbonDeduction: number }, saldoId: string | null, actorId: string, name: string) {
  let left = slip.kasbonDeduction;
  const now = new Date();
  for (const row of await staffKasbonOpen(tx, slip.userId, slip.periodMonth)) {
    const amount = Math.min(left, row.amount - row.repaidAmount);
    if (amount <= 0) continue;
    left -= amount;
    const [repayment] = await tx.insert(staffKasbonRepayments).values({ kasbonId: row.id, payrollSlipId: slip.id, amount }).returning();
    const repaid = row.repaidAmount + amount;
    await tx.update(staffKasbons).set({ repaidAmount: repaid, status: repaid >= row.amount ? 'PAID' : 'ACTIVE', paidOffAt: repaid >= row.amount ? now : null, updatedAt: now }).where(eq(staffKasbons.id, row.id));
    if (saldoId) await postAccountEntry(tx, { accountId: saldoId, direction: 'IN', amount, source: 'STAFF_KASBON', referenceId: repayment!.id, businessDate: businessDate(), description: 'Pelunasan kasbon ' + row.kasbonNumber + ' ' + name, createdBy: actorId });
  }
}

/** A paid slip was voided: its kasbon repayments are undone and the money is owed again. */
export async function undoSlipRepayments(tx: Transaction, slipId: string, saldoId: string | null, actorId: string, name: string) {
  const rows = await tx.select().from(staffKasbonRepayments).where(and(eq(staffKasbonRepayments.payrollSlipId, slipId), isNull(staffKasbonRepayments.voidedAt)));
  const now = new Date();
  for (const repayment of rows) {
    await tx.update(staffKasbons).set({ repaidAmount: sql`${staffKasbons.repaidAmount} - ${repayment.amount}`, status: 'ACTIVE', paidOffAt: null, updatedAt: now }).where(eq(staffKasbons.id, repayment.kasbonId));
    await tx.update(staffKasbonRepayments).set({ voidedAt: now }).where(eq(staffKasbonRepayments.id, repayment.id));
    if (saldoId) await postAccountEntry(tx, { accountId: saldoId, direction: 'OUT', amount: repayment.amount, source: 'STAFF_KASBON', referenceId: repayment.id, businessDate: businessDate(), description: 'Pembatalan pelunasan kasbon ' + name, createdBy: actorId });
  }
}

export function createStaffKasbonService(db: Database, storage: FileStorage) {
  const view = (row: typeof staffKasbons.$inferSelect, extra: { display_name?: string; reviewed_by_name?: string | null } = {}) => ({
    id: row.id, kasbon_number: row.kasbonNumber, user_id: row.userId, period_month: row.periodMonth, amount: row.amount, reason: row.reason, status: row.status,
    repaid_amount: row.repaidAmount, remaining: row.status === 'ACTIVE' ? row.amount - row.repaidAmount : 0, due_date: row.dueDate, review_note: row.reviewNote,
    reviewed_at: row.reviewedAt, proof_file_id: row.proofAssetId, created_at: row.createdAt, ...extra,
  });

  /** Only Admin OPS and HRD borrow from their salary. */
  async function requireStaff(principal: Principal) {
    const actor = await authorize(db, principal.userId, principal.sessionId, 'payroll.read.own');
    if (!actor.roleCodes.some((code) => (STAFF_KASBON_ROLES as readonly string[]).includes(code))) throw new AppError(403, 'FORBIDDEN', 'Kasbon karyawan hanya untuk Admin OPS dan HRD.');
    return actor;
  }

  return {
    async own(principal: Principal) {
      const actor = await requireStaff(principal);
      const rows = await db.select().from(staffKasbons).where(eq(staffKasbons.userId, actor.user.id)).orderBy(desc(staffKasbons.createdAt)).limit(30);
      return { ...await allowance(db, actor.user.id, businessDate()), percent: STAFF_KASBON_PERCENT, items: rows.map((row) => view(row)) };
    },

    async request(principal: Principal, input: z.infer<typeof requestSchema>, requestId: string) {
      const actor = await requireStaff(principal);
      return db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'staff-kasbon:' + actor.user.id}))`);
        const today = businessDate();
        const [pending] = await tx.select({ id: staffKasbons.id }).from(staffKasbons).where(and(eq(staffKasbons.userId, actor.user.id), eq(staffKasbons.status, 'REQUESTED')));
        if (pending) throw new AppError(409, 'KASBON_PENDING', 'Masih ada pengajuan kasbon yang menunggu persetujuan.');
        const room = await allowance(tx, actor.user.id, today);
        if (input.amount > room.available) throw new AppError(422, 'KASBON_OVER_LIMIT', 'Melebihi batas kasbon hari ini. Sisa yang bisa diajukan: ' + rupiah(room.available) + '.', { available: room.available });
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext('code:KSS'))`);
        const stamp = today.slice(0, 7).replace('-', '');
        const [count] = await tx.select({ total: sql<number>`count(*)::int` }).from(staffKasbons).where(eq(staffKasbons.periodMonth, today.slice(0, 7)));
        const [row] = await tx.insert(staffKasbons).values({ kasbonNumber: 'KSK-' + stamp + '-' + String((count?.total ?? 0) + 1).padStart(4, '0'), userId: actor.user.id, periodMonth: today.slice(0, 7), amount: input.amount, reason: input.reason, dueDate: room.pay_date }).returning();
        const text = 'Pengajuan kasbon ' + actor.user.displayName + ' ' + rupiah(input.amount) + ' menunggu persetujuan.';
        for (const staff of await staffWith(tx, 'payroll.manage')) {
          await notify(tx, { type: 'USER', id: staff.id, phone: staff.phone }, { kind: 'STAFF_KASBON_REQUEST', dedupeKey: 'staff-kasbon:' + row!.id + ':' + staff.id, whatsappBody: text, pushTitle: 'Kasbon Karyawan', pushBody: text, entityType: 'staff_kasbon', entityId: row!.id, ttlHours: 48 });
        }
        emit('finance', [keys.staff]);
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'staff.kasbon.requested', entityType: 'staff_kasbon', entityId: row!.id, after: { amount: input.amount, limit: room.limit, accrued: room.accrued } });
        return view(row!);
      });
    },

    async cancel(principal: Principal, kasbonId: string, requestId: string) {
      const actor = await requireStaff(principal);
      return db.transaction(async (tx) => {
        const [row] = await tx.select().from(staffKasbons).where(and(eq(staffKasbons.id, kasbonId), eq(staffKasbons.userId, actor.user.id))).for('update');
        if (!row) throw new AppError(404, 'NOT_FOUND', 'Kasbon tidak ditemukan.');
        if (row.status !== 'REQUESTED') throw new AppError(409, 'KASBON_PROCESSED', 'Kasbon ini sudah diproses.');
        const [updated] = await tx.update(staffKasbons).set({ status: 'CANCELLED', updatedAt: new Date() }).where(eq(staffKasbons.id, row.id)).returning();
        emit('finance', [keys.staff]);
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'staff.kasbon.cancelled', entityType: 'staff_kasbon', entityId: row.id });
        return view(updated!);
      });
    },

    async list(principal: Principal) {
      await authorize(db, principal.userId, principal.sessionId, 'payroll.manage');
      const rows = await db.select({ row: staffKasbons, display_name: users.displayName }).from(staffKasbons).innerJoin(users, eq(users.id, staffKasbons.userId))
        .orderBy(sql`case ${staffKasbons.status} when 'REQUESTED' then 0 when 'ACTIVE' then 1 else 2 end`, desc(staffKasbons.createdAt)).limit(100);
      return { items: rows.map(({ row, display_name }) => view(row, { display_name })), outstanding: await staffKasbonOutstanding(db) };
    },

    async review(principal: Principal, kasbonId: string, input: z.infer<typeof reviewSchema>, requestId: string) {
      const image = input.decision === 'APPROVE' && input.proof ? decodeImageDataUrl(input.proof, 'bukti transfer') : null;
      const stored = image ? await storage.put(image.bytes, image.extension, 'kasbon') : null;
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'payroll.manage', true);
        const [row] = await tx.select().from(staffKasbons).where(eq(staffKasbons.id, kasbonId)).for('update');
        if (!row) throw new AppError(404, 'NOT_FOUND', 'Kasbon tidak ditemukan.');
        if (row.status !== 'REQUESTED') throw new AppError(409, 'KASBON_PROCESSED', 'Kasbon ini sudah diproses.');
        const [person] = await tx.select({ name: users.displayName, phone: users.whatsappNumber }).from(users).where(eq(users.id, row.userId));
        const now = new Date();
        let patch: Partial<typeof staffKasbons.$inferInsert> = { status: 'REJECTED' };
        if (input.decision === 'APPROVE') {
          const amount = input.amount ?? row.amount;
          if (amount > row.amount) throw new AppError(422, 'KASBON_ABOVE_REQUEST', 'Nominal disetujui tidak boleh melebihi pengajuan ' + rupiah(row.amount) + '.');
          const [slip] = await tx.select({ id: payrollSlips.id }).from(payrollSlips).where(and(eq(payrollSlips.userId, row.userId), eq(payrollSlips.periodMonth, row.periodMonth), eq(payrollSlips.status, 'PAID')));
          if (slip) throw new AppError(409, 'KASBON_PERIOD_PAID', 'Gaji periode ' + row.periodMonth + ' sudah dibayar. Tolak pengajuan ini lalu minta diajukan ulang.');
          const saldo = await findActiveSaldoAccount(tx);
          if (!saldo) throw new AppError(422, 'NO_SALDO_ACCOUNT', 'Belum ada rekening Saldo aktif.');
          const [asset] = await tx.insert(fileAssets).values({ objectKey: stored!.objectKey, mimeType: image!.mimeType, sizeBytes: stored!.sizeBytes, checksum: stored!.checksum, ownerType: 'STAFF_KASBON', ownerId: row.id, uploadedBy: actor.user.id }).returning({ id: fileAssets.id });
          await postAccountEntry(tx, { accountId: saldo.id, direction: 'OUT', amount, source: 'STAFF_KASBON', referenceId: row.id, businessDate: businessDate(), description: 'Kasbon ' + row.kasbonNumber + ' ' + (person?.name ?? ''), createdBy: actor.user.id });
          patch = { status: 'ACTIVE', amount, proofAssetId: asset!.id };
        }
        const [updated] = await tx.update(staffKasbons).set({ ...patch, reviewedBy: actor.user.id, reviewedAt: now, reviewNote: input.note ?? null, updatedAt: now }).where(eq(staffKasbons.id, row.id)).returning();
        if (person) {
          const text = input.decision === 'APPROVE' ? 'Kasbon ' + rupiah(updated!.amount) + ' disetujui dan sudah ditransfer. Dipotong dari gaji tanggal ' + updated!.dueDate + '.' : 'Pengajuan kasbon ditolak: ' + input.note;
          await notify(tx, { type: 'USER', id: row.userId, phone: person.phone }, { kind: 'STAFF_KASBON_REVIEW', dedupeKey: 'staff-kasbon-review:' + row.id, whatsappBody: text, pushTitle: 'Kasbon', pushBody: text, entityType: 'staff_kasbon', entityId: row.id, ttlHours: 48 });
        }
        emit('finance', [keys.staff]);
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: input.decision === 'APPROVE' ? 'staff.kasbon.approved' : 'staff.kasbon.rejected', entityType: 'staff_kasbon', entityId: row.id, after: { amount: updated!.amount, note: input.note ?? null } });
        return view(updated!, { display_name: person?.name ?? '' });
      });
    },
  };
}

type Authenticate = (request: FastifyRequest) => Promise<Principal>;
export function registerStaffKasbonRoutes(app: FastifyInstance, db: Database, storage: FileStorage, authenticate: Authenticate): void {
  const service = createStaffKasbonService(db, storage);
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  const id = (params: unknown): string => z.object({ id: z.string().uuid() }).parse(params).id;
  app.get('/api/v1/staff/kasbon', async (request) => envelope(request, await service.own(await authenticate(request))));
  app.post('/api/v1/staff/kasbon', async (request, reply) => reply.code(201).send(envelope(request, await service.request(await authenticate(request), requestSchema.parse(request.body), request.id))));
  app.post('/api/v1/staff/kasbon/:id/cancel', async (request) => envelope(request, await service.cancel(await authenticate(request), id(request.params), request.id)));
  app.get('/api/v1/admin/staff-kasbons', async (request) => envelope(request, await service.list(await authenticate(request))));
  app.post('/api/v1/admin/staff-kasbons/:id/review', { bodyLimit: 1_800_000 }, async (request) => envelope(request, await service.review(await authenticate(request), id(request.params), reviewSchema.parse(request.body), request.id)));
}
