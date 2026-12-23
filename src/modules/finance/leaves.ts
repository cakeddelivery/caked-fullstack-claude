import { emit, keys } from '../realtime/hub.js';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { FileStorage } from '../../adapters/storage.js';
import type { Database, Transaction } from '../../db/client.js';
import { driverBalanceEntries, driverFeeRules, driverLeaves, drivers, fileAssets, users } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { decodeImageDataUrl } from '../../shared/images.js';
import { businessDate } from '../../shared/time.js';
import type { Principal } from '../auth/service.js';
import { requireOwnDriver } from '../drivers/access.js';
import { accessContext, authorize } from '../rbac/policy.js';
import { attendanceAddDays, attendanceForWeek, attendanceWeekStart, DEFAULT_LEAVE_CHARGES, type LeaveCharges } from './attendance-fees.js';
import { postEntry } from './ledger.js';

/**
 * Izin driver (Cak Ed, 22 Nov 2026, poin 13). The driver (or Ops Admin for them) files an izin with a reason, a start date that is today
 * or later, how many days, a note and 1-3 camera photos. HRD, Admin Finance or Owner verifies it and ticks per day which charges still
 * apply. An approved izin cannot be cancelled; its checklist can still be changed, and a day already closed is settled with an
 * adjustment so the saldo always matches the checklist.
 */
export const LEAVE_REASONS = ['ACARA_KELUARGA', 'SAKIT', 'MUSIBAH'] as const;
export const LEAVE_REASON_LABEL: Record<(typeof LEAVE_REASONS)[number], string> = { ACARA_KELUARGA: 'Acara Keluarga', SAKIT: 'Sakit', MUSIBAH: 'Musibah' };
export const LEAVE_VERIFIER_ROLES = ['HRD', 'FINANCE_ADMIN', 'OWNER'];
const photo = z.string().min(64).max(1_400_000);
export const leaveSubmitSchema = z.object({
  reason: z.enum(LEAVE_REASONS),
  start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  days: z.number().int().min(1).max(14),
  note: z.string().trim().min(3).max(5000),
  photos: z.array(photo).min(1).max(3),
}).strict();
const chargeDay = z.object({ dues: z.boolean(), penalty: z.boolean(), bpjstk: z.boolean(), absence: z.boolean() }).strict();
export const leaveReviewSchema = z.object({
  decision: z.enum(['APPROVE', 'REJECT']),
  charges: z.record(z.string().regex(/^\d{4}-\d{2}-\d{2}$/), chargeDay).optional(),
  note: z.string().trim().max(500).optional(),
}).strict().superRefine((value, context) => {
  if (value.decision === 'REJECT' && (value.note?.length ?? 0) < 3) context.addIssue({ code: 'custom', path: ['note'], message: 'Alasan penolakan wajib diisi.' });
});
export const leaveChargesSchema = z.object({ charges: z.record(z.string().regex(/^\d{4}-\d{2}-\d{2}$/), chargeDay) }).strict();
export const testAccountSchema = z.object({ region_check_exempt: z.boolean(), reason: z.string().trim().min(3).max(500) }).strict();
export const privilegeSchema = z.object({ dues_exempt: z.boolean(), penalty_exempt: z.boolean(), reason: z.string().trim().min(3).max(500) }).strict();
const listQuery = z.object({ status: z.enum(['PENDING', 'APPROVED', 'REJECTED']).optional(), driver_id: z.string().uuid().optional() });

type Row = typeof driverLeaves.$inferSelect;
const datesOf = (row: { startDate: string; days: number }) => Array.from({ length: row.days }, (_, index) => attendanceAddDays(row.startDate, index));
/** The checklist of every day, filling a day the verifier never touched with the default. */
export const chargesOf = (row: { startDate: string; days: number; charges: unknown }): Record<string, LeaveCharges> =>
  Object.fromEntries(datesOf(row).map((date) => [date, (row.charges as Record<string, LeaveCharges> | null)?.[date] ?? DEFAULT_LEAVE_CHARGES]));

const ENTRY_OF: Record<keyof LeaveCharges, 'DAILY_DUES' | 'DAILY_PENALTY' | 'DAILY_BPJSTK' | 'WEEKLY_ABSENCE_PENALTY'> = { dues: 'DAILY_DUES', penalty: 'DAILY_PENALTY', bpjstk: 'DAILY_BPJSTK', absence: 'WEEKLY_ABSENCE_PENALTY' };
const ENTRY_LABEL: Record<keyof LeaveCharges, string> = { dues: 'Iuran operasional', penalty: 'Denda target', bpjstk: 'BPJSTK', absence: 'Denda bolos' };

/**
 * For each izin day the daily close already charged, brings the saldo in line with the checklist: an unticked charge is given back with an
 * ADJUSTMENT, a ticked-again one is taken back. Each adjustment carries leave_id/date/charge, so re-running it changes nothing.
 */
async function settleClosedDays(tx: Transaction, row: Row, actorId: string) {
  const dates = datesOf(row);
  // Adjustments are posted on the day they are made, so they are found by their leave_id rather than the izin date.
  const entries = await tx.select().from(driverBalanceEntries).where(and(eq(driverBalanceEntries.driverId, row.driverId),
    or(inArray(driverBalanceEntries.businessDate, dates), and(eq(driverBalanceEntries.entryType, 'ADJUSTMENT'), sql`${driverBalanceEntries.metadata}->>'leave_id' = ${row.id}`))));
  const charges = chargesOf(row);
  for (const date of dates) {
    for (const charge of Object.keys(ENTRY_OF) as (keyof LeaveCharges)[]) {
      const original = entries.find((entry) => entry.businessDate === date && entry.entryType === ENTRY_OF[charge] && entry.amount < 0);
      if (!original) continue;
      const adjusted = entries.filter((entry) => entry.entryType === 'ADJUSTMENT' && (entry.metadata as { leave_id?: string; date?: string; charge?: string }).leave_id === row.id
        && (entry.metadata as { date?: string }).date === date && (entry.metadata as { charge?: string }).charge === charge).reduce((sum, entry) => sum + entry.amount, 0);
      const want = charges[date]![charge] ? original.amount : 0;
      const difference = want - (original.amount + adjusted);
      if (!difference) continue;
      await postEntry(tx, {
        driverId: row.driverId, type: 'ADJUSTMENT', amount: difference, businessDate: businessDate(), createdBy: actorId, metadata: { leave_id: row.id, date, charge },
        description: (difference > 0 ? 'Izin: ' + ENTRY_LABEL[charge] + ' ' + date + ' dibebaskan' : 'Izin: ' + ENTRY_LABEL[charge] + ' ' + date + ' ditagihkan kembali'),
      });
    }
  }
}

export function createLeaveService(db: Database, storage: FileStorage) {
  const view = (row: Row, extra: { driver_code?: string | null; full_name?: string | null; bpjstk_active?: boolean; submitted_by_name?: string | null; reviewed_by_name?: string | null } = {}) => ({
    id: row.id, driver_id: row.driverId, reason: row.reason, reason_label: LEAVE_REASON_LABEL[row.reason as keyof typeof LEAVE_REASON_LABEL] ?? row.reason,
    start_date: row.startDate, days: row.days, end_date: attendanceAddDays(row.startDate, row.days - 1), dates: datesOf(row), note: row.note,
    photo_file_ids: row.photoAssetIds as string[], status: row.status, submitted_by_type: row.submittedByType, charges: chargesOf(row),
    reviewed_at: row.reviewedAt, review_note: row.reviewNote, created_at: row.createdAt, ...extra,
  });
  const rates = async () => {
    const rules = await db.select().from(driverFeeRules).where(eq(driverFeeRules.status, 'ACTIVE'));
    const amount = (code: string) => rules.find((rule) => rule.code === code)?.amount ?? 0;
    return { dues: amount('DAILY_DUES'), penalty: amount('DAILY_PENALTY'), bpjstk: amount('BPJSTK_DAILY'), absence: amount('WEEKLY_ABSENCE_PENALTY') };
  };

  async function assertVerifier(principal: Principal) {
    const actor = await authorize(db, principal.userId, principal.sessionId, 'drivers.read.all');
    const context = await accessContext(db, actor.user.id, principal.sessionId);
    if (!context.roleCodes.some((code) => LEAVE_VERIFIER_ROLES.includes(code))) throw new AppError(403, 'FORBIDDEN', 'Izin hanya bisa diverifikasi HRD, Admin Finance, atau Owner.');
    return actor;
  }

  async function submit(driver: typeof drivers.$inferSelect, by: { userId: string; type: 'DRIVER' | 'ADMIN' }, input: z.infer<typeof leaveSubmitSchema>, requestId: string) {
    const today = businessDate();
    if (input.start_date < today) throw new AppError(422, 'LEAVE_BACKDATE', 'Izin tidak bisa untuk tanggal yang sudah lewat.');
    if (input.start_date > attendanceAddDays(today, 30)) throw new AppError(422, 'LEAVE_TOO_FAR', 'Izin paling jauh 30 hari ke depan.');
    // One day off is the weekly jatah libur: an izin is only needed when that jatah is already used this week, or for more than a day.
    if (input.days === 1) {
      const week = attendanceWeekStart(input.start_date);
      const attendance = await attendanceForWeek(db, week);
      const before = Array.from({ length: 7 }, (_, index) => attendanceAddDays(week, index)).filter((date) => date < input.start_date && date < today);
      const offUsed = before.some((date) => !attendance.worked.has(driver.id + ':' + date));
      if (!offUsed) throw new AppError(422, 'LEAVE_NOT_NEEDED', 'Jatah libur minggu ini belum dipakai. Untuk 1 hari cukup OFF biasa tanpa izin.');
    }
    const overlap = await db.select({ id: driverLeaves.id, startDate: driverLeaves.startDate, days: driverLeaves.days }).from(driverLeaves)
      .where(and(eq(driverLeaves.driverId, driver.id), inArray(driverLeaves.status, ['PENDING', 'APPROVED']), isNull(driverLeaves.deletedAt)));
    const wanted = new Set(datesOf({ startDate: input.start_date, days: input.days }));
    if (overlap.some((row) => datesOf(row).some((date) => wanted.has(date)))) throw new AppError(409, 'LEAVE_OVERLAP', 'Sudah ada izin di tanggal itu.');
    const images = input.photos.map((value, index) => decodeImageDataUrl(value, 'photos.' + index));
    const stored = await Promise.all(images.map((image) => storage.put(image.bytes, image.extension, 'leaves')));
    return db.transaction(async (tx) => {
      const ids: string[] = [];
      for (const [index, file] of stored.entries()) {
        const [asset] = await tx.insert(fileAssets).values({ objectKey: file.objectKey, mimeType: images[index]!.mimeType, sizeBytes: file.sizeBytes, checksum: file.checksum, ownerType: 'DRIVER', ownerId: driver.id, uploadedBy: by.userId }).returning({ id: fileAssets.id });
        ids.push(asset!.id);
      }
      const [row] = await tx.insert(driverLeaves).values({ driverId: driver.id, reason: input.reason, startDate: input.start_date, days: input.days, note: input.note, photoAssetIds: ids, submittedBy: by.userId, submittedByType: by.type }).returning();
      emit('finance', [keys.staff, keys.driver(driver.id)]);
      await writeAudit(tx, { correlationId: requestId, actorId: by.userId, action: 'driver.leave.submitted', entityType: 'driver_leave', entityId: row!.id, after: { driver_id: driver.id, reason: input.reason, start_date: input.start_date, days: input.days, by: by.type } });
      return view(row!);
    });
  }

  return {
    rates,
    async submitOwn(principal: Principal, input: z.infer<typeof leaveSubmitSchema>, requestId: string) {
      const { actor, driver } = await requireOwnDriver(db, principal, 'drivers.attendance.submit.own');
      return submit(driver, { userId: actor.user.id, type: 'DRIVER' }, input, requestId);
    },
    async submitForDriver(principal: Principal, driverId: string, input: z.infer<typeof leaveSubmitSchema>, requestId: string) {
      const actor = await authorize(db, principal.userId, principal.sessionId, 'drivers.manage');
      const [driver] = await db.select().from(drivers).where(and(eq(drivers.id, driverId), isNull(drivers.deletedAt)));
      if (!driver) throw new AppError(404, 'NOT_FOUND', 'Driver tidak ditemukan.');
      return submit(driver, { userId: actor.user.id, type: 'ADMIN' }, input, requestId);
    },
    async own(principal: Principal) {
      const { driver } = await requireOwnDriver(db, principal, 'drivers.profile.read.own');
      const rows = await db.select().from(driverLeaves).where(and(eq(driverLeaves.driverId, driver.id), isNull(driverLeaves.deletedAt))).orderBy(desc(driverLeaves.startDate)).limit(50);
      return { items: rows.map((row) => view(row)), rates: await rates(), bpjstk_active: driver.bpjstkActive };
    },
    async list(principal: Principal, query: z.infer<typeof listQuery>) {
      const actor = await authorize(db, principal.userId, principal.sessionId, 'drivers.read.all');
      const context = await accessContext(db, actor.user.id, principal.sessionId);
      const reviewer = sql<string | null>`(select display_name from users where users.id = ${driverLeaves.reviewedBy})`;
      const submitter = sql<string | null>`(select display_name from users where users.id = ${driverLeaves.submittedBy})`;
      const rows = await db.select({ row: driverLeaves, driver_code: drivers.driverCode, full_name: users.displayName, bpjstk_active: drivers.bpjstkActive, reviewed_by_name: reviewer, submitted_by_name: submitter })
        .from(driverLeaves).innerJoin(drivers, eq(drivers.id, driverLeaves.driverId)).innerJoin(users, eq(users.id, drivers.userId))
        .where(and(isNull(driverLeaves.deletedAt), query.status ? eq(driverLeaves.status, query.status) : undefined, query.driver_id ? eq(driverLeaves.driverId, query.driver_id) : undefined))
        .orderBy(sql`case when ${driverLeaves.status} = 'PENDING' then 0 else 1 end`, desc(driverLeaves.createdAt)).limit(200);
      const counts = await db.select({ status: driverLeaves.status, total: sql<number>`count(*)::int` }).from(driverLeaves).where(isNull(driverLeaves.deletedAt)).groupBy(driverLeaves.status);
      return {
        items: rows.map(({ row, ...extra }) => view(row, extra)), rates: await rates(),
        counts: Object.fromEntries(counts.map((row) => [row.status, row.total])), can_verify: context.roleCodes.some((code) => LEAVE_VERIFIER_ROLES.includes(code)),
      };
    },
    async review(principal: Principal, leaveId: string, input: z.infer<typeof leaveReviewSchema>, requestId: string) {
      const actor = await assertVerifier(principal);
      const roles = (await accessContext(db, actor.user.id, principal.sessionId)).roleCodes;
      return db.transaction(async (tx) => {
        const [row] = await tx.select().from(driverLeaves).where(eq(driverLeaves.id, leaveId)).for('update');
        if (!row) throw new AppError(404, 'NOT_FOUND', 'Izin tidak ditemukan.');
        if (row.status !== 'PENDING') throw new AppError(409, 'LEAVE_ALREADY_REVIEWED', 'Izin ini sudah diverifikasi.', { status: row.status });
        // Separation of duties (N17): the person who filed an izin cannot approve it; only the Owner may.
        if (row.submittedBy === actor.user.id && !roles.includes('OWNER')) throw new AppError(403, 'FORBIDDEN', 'Izin yang Anda ajukan sendiri harus diverifikasi orang lain (HRD, Admin Finance, atau Owner).');
        const approve = input.decision === 'APPROVE';
        const charges = approve ? chargesOf({ ...row, charges: input.charges ?? null }) : null;
        const [updated] = await tx.update(driverLeaves).set({ status: approve ? 'APPROVED' : 'REJECTED', charges, reviewedBy: actor.user.id, reviewedAt: new Date(), reviewNote: input.note ?? null, updatedAt: new Date() }).where(eq(driverLeaves.id, row.id)).returning();
        if (approve) await settleClosedDays(tx, updated!, actor.user.id);
        emit('finance', [keys.staff, keys.driver(row.driverId)]);
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: approve ? 'driver.leave.approved' : 'driver.leave.rejected', entityType: 'driver_leave', entityId: row.id, before: { status: 'PENDING' }, after: { status: updated!.status, charges, note: input.note ?? null } });
        return view(updated!);
      });
    },
    /** An approved izin stays approved; only which charges apply on each day can change. */
    async updateCharges(principal: Principal, leaveId: string, input: z.infer<typeof leaveChargesSchema>, requestId: string) {
      const actor = await assertVerifier(principal);
      return db.transaction(async (tx) => {
        const [row] = await tx.select().from(driverLeaves).where(eq(driverLeaves.id, leaveId)).for('update');
        if (!row) throw new AppError(404, 'NOT_FOUND', 'Izin tidak ditemukan.');
        if (row.status !== 'APPROVED') throw new AppError(409, 'LEAVE_NOT_APPROVED', 'Checklist hanya bisa diubah pada izin yang sudah disetujui.');
        const before = chargesOf(row);
        const charges = chargesOf({ ...row, charges: { ...before, ...input.charges } });
        const [updated] = await tx.update(driverLeaves).set({ charges, updatedAt: new Date() }).where(eq(driverLeaves.id, row.id)).returning();
        await settleClosedDays(tx, updated!, actor.user.id);
        emit('finance', [keys.staff, keys.driver(row.driverId)]);
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'driver.leave.charges_changed', entityType: 'driver_leave', entityId: row.id, before: { charges: before }, after: { charges } });
        return view(updated!);
      });
    },
    /** Privilege switches (poin 15): permanent until switched off; only HRD, Admin Finance or Owner may change them. */
    async setPrivilege(principal: Principal, driverId: string, input: z.infer<typeof privilegeSchema>, requestId: string) {
      const actor = await assertVerifier(principal);
      return db.transaction(async (tx) => {
        const [driver] = await tx.select().from(drivers).where(and(eq(drivers.id, driverId), isNull(drivers.deletedAt))).for('update');
        if (!driver) throw new AppError(404, 'NOT_FOUND', 'Driver tidak ditemukan.');
        await tx.update(drivers).set({ duesExempt: input.dues_exempt, penaltyExempt: input.penalty_exempt, updatedAt: new Date() }).where(eq(drivers.id, driverId));
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'driver.privilege.changed', entityType: 'driver', entityId: driverId, before: { dues_exempt: driver.duesExempt, penalty_exempt: driver.penaltyExempt }, after: { dues_exempt: input.dues_exempt, penalty_exempt: input.penalty_exempt, reason: input.reason } });
        emit('finance', [keys.staff]);
        return { driver_id: driverId, dues_exempt: input.dues_exempt, penalty_exempt: input.penalty_exempt };
      });
    },
    /** Akun Uji Coba (Cak Ed, 30 Nov 2026): Owner, Admin OPS or HRD mark a driver account used for test orders; it skips Validasi Region. */
    async setTestAccount(principal: Principal, driverId: string, input: z.infer<typeof testAccountSchema>, requestId: string) {
      const actor = await authorize(db, principal.userId, principal.sessionId, 'drivers.manage');
      return db.transaction(async (tx) => {
        const [driver] = await tx.select().from(drivers).where(and(eq(drivers.id, driverId), isNull(drivers.deletedAt))).for('update');
        if (!driver) throw new AppError(404, 'NOT_FOUND', 'Driver tidak ditemukan.');
        await tx.update(drivers).set({ regionCheckExempt: input.region_check_exempt, updatedAt: new Date() }).where(eq(drivers.id, driverId));
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'driver.test_account.changed', entityType: 'driver', entityId: driverId, before: { region_check_exempt: driver.regionCheckExempt }, after: { region_check_exempt: input.region_check_exempt, reason: input.reason } });
        return { driver_id: driverId, region_check_exempt: input.region_check_exempt };
      });
    },
  };
}

type Authenticate = (request: FastifyRequest) => Promise<Principal>;

export function registerLeaveRoutes(app: FastifyInstance, db: Database, storage: FileStorage, authenticate: Authenticate) {
  const service = createLeaveService(db, storage);
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  const id = (params: unknown, name: string): string => z.object({ [name]: z.string().uuid() }).parse(params)[name]!;
  app.get('/api/v1/driver/leaves', async (request) => envelope(request, await service.own(await authenticate(request))));
  app.post('/api/v1/driver/leaves', { bodyLimit: 4_500_000, config: { rateLimit: { max: 10, timeWindow: '1 hour' } } }, async (request, reply) => reply.code(201).send(envelope(request, await service.submitOwn(await authenticate(request), leaveSubmitSchema.parse(request.body), request.id))));
  app.get('/api/v1/admin/driver-leaves', async (request) => envelope(request, await service.list(await authenticate(request), listQuery.parse(request.query))));
  app.post('/api/v1/admin/drivers/:driver_id/leaves', { bodyLimit: 4_500_000, config: { rateLimit: { max: 10, timeWindow: '1 hour' } } }, async (request, reply) => reply.code(201).send(envelope(request, await service.submitForDriver(await authenticate(request), id(request.params, 'driver_id'), leaveSubmitSchema.parse(request.body), request.id))));
  app.post('/api/v1/admin/driver-leaves/:leave_id/review', async (request) => envelope(request, await service.review(await authenticate(request), id(request.params, 'leave_id'), leaveReviewSchema.parse(request.body), request.id)));
  app.post('/api/v1/admin/driver-leaves/:leave_id/charges', async (request) => envelope(request, await service.updateCharges(await authenticate(request), id(request.params, 'leave_id'), leaveChargesSchema.parse(request.body), request.id)));
  app.post('/api/v1/admin/drivers/:driver_id/test-account', async (request) => envelope(request, await service.setTestAccount(await authenticate(request), id(request.params, 'driver_id'), testAccountSchema.parse(request.body), request.id)));
  app.post('/api/v1/admin/drivers/:driver_id/privilege', async (request) => envelope(request, await service.setPrivilege(await authenticate(request), id(request.params, 'driver_id'), privilegeSchema.parse(request.body), request.id)));
}
