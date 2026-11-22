import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, desc, eq, gte, lt, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { FileStorage } from '../../adapters/storage.js';
import type { Database, Transaction } from '../../db/client.js';
import { cancelReasons, customers, drivers, orders, fileAssets, staffAttendance, staffShiftComplaints, staffShiftReports, users } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { decodeImageDataUrl } from '../../shared/images.js';
import { decodeCursor, pageOf, pageQuery, pageOffset } from '../../shared/pagination.js';
import { businessDate } from '../../shared/time.js';
import type { Principal } from '../auth/service.js';
import { authorize } from '../rbac/policy.js';

/**
 * Admin Ops attendance (Owner, 12 Okt 2026): a simple clock-in/clock-out (no photo/geofence — office staff, unlike
 * field Driver) that feeds payroll (see payroll.ts). Checkout is paired, in the same call, with a mandatory
 * end-of-shift report — rejected/pending order counts plus zero or more complaint tickets — so Owner can monitor
 * what happened that shift without a separate step the Admin could skip.
 */
/** Cancel causes an Admin Ops can pick in the end-of-shift report (Cak Ed, 15 Nov 2026). */
export const SHIFT_CANCEL_REASONS = ['BREAK_JUMAT', 'TIBA_TIBA', 'CUSTOMER_BATAL', 'DRIVER_TIDAK_ADA', 'LAINNYA'] as const;
const complaintInput = z.object({
  reason: z.string().trim().min(3).max(500),
  customer_id: z.string().uuid().optional(),
  driver_id: z.string().uuid().optional(),
  evidence: z.string().min(64).max(1_400_000),
}).strict();
const checkOutSchema = z.object({
  rejected_order_count: z.number().int().min(0).max(1000).default(0),
  pending_order_count: z.number().int().min(0).max(1000).default(0),
  saved_contact_count: z.number().int().min(0).max(1000),
  cancels: z.array(z.object({ reason: z.enum(SHIFT_CANCEL_REASONS), count: z.number().int().min(1).max(1000) }).strict()).max(SHIFT_CANCEL_REASONS.length)
    .refine((items) => new Set(items.map((item) => item.reason)).size === items.length, 'Alasan cancel tidak boleh dobel.').default([]),
  complaints: z.array(complaintInput).max(20).default([]),
}).strict();
const resolveSchema = z.object({ resolution: z.string().min(64).max(1_400_000) }).strict();
const shiftListQuery = pageQuery.extend({ user_id: z.string().uuid().optional() });

async function requireSelf(db: Database | Transaction, principal: Principal) {
  return authorize(db, principal.userId, principal.sessionId, 'staff.attendance.submit.own');
}

export function createAttendanceService(db: Database, storage: FileStorage) {
  const attendanceView = (row: typeof staffAttendance.$inferSelect) => ({ id: row.id, type: row.attendanceType, business_date: row.businessDate, occurred_at: row.occurredAt });
  const complaintView = (row: typeof staffShiftComplaints.$inferSelect & { customer_name?: string | null; driver_name?: string | null }) => ({
    id: row.id, reason: row.reason, customer_id: row.customerId, customer_name: row.customer_name ?? null, driver_id: row.driverId, driver_name: row.driver_name ?? null,
    evidence_file_id: row.evidenceAssetId, resolution_file_id: row.resolutionAssetId, status: row.status, resolved_at: row.resolvedAt,
  });
  const reportView = (row: typeof staffShiftReports.$inferSelect, complaints: ReturnType<typeof complaintView>[], extra?: { user_id?: string; display_name?: string | null }) => ({
    id: row.id, business_date: row.businessDate, rejected_order_count: row.rejectedOrderCount, pending_order_count: row.pendingOrderCount,
    saved_contact_count: row.savedContactCount,
    cancels: row.cancelItems.length ? row.cancelItems : [...(row.cancelBreakCount > 0 ? [{ reason: 'BREAK_JUMAT', count: row.cancelBreakCount }] : []), ...(row.cancelSuddenCount > 0 ? [{ reason: 'TIBA_TIBA', count: row.cancelSuddenCount }] : [])], shift_started_at: row.shiftStartedAt, submitted_at: row.submittedAt,
    complaints, ...(extra ?? {}),
  });

  return {
    async today(principal: Principal) {
      const actor = await requireSelf(db, principal);
      const rows = await db.select().from(staffAttendance).where(and(eq(staffAttendance.userId, actor.user.id), eq(staffAttendance.businessDate, businessDate())));
      return {
        checked_in: rows.find((row) => row.attendanceType === 'CHECK_IN') ? attendanceView(rows.find((row) => row.attendanceType === 'CHECK_IN')!) : null,
        checked_out: rows.find((row) => row.attendanceType === 'CHECK_OUT') ? attendanceView(rows.find((row) => row.attendanceType === 'CHECK_OUT')!) : null,
      };
    },

    /** The web half of the end-of-shift report (Cak Ed, 13 Nov 2026): orders finished and cancelled (by reason) since this
     * Admin Ops checked in. The WhatsApp-only items (contacts saved, break/sudden cancels, pending) stay manual input. */
    async shiftSummary(principal: Principal) {
      const actor = await requireSelf(db, principal);
      const [checkIn] = await db.select().from(staffAttendance).where(and(eq(staffAttendance.userId, actor.user.id), eq(staffAttendance.businessDate, businessDate()), eq(staffAttendance.attendanceType, 'CHECK_IN')));
      const since = checkIn?.occurredAt ?? new Date(Date.now() - 8 * 3_600_000);
      const [done] = await db.select({ total: sql<number>`count(*)::int` }).from(orders).where(and(eq(orders.status, 'COMPLETED'), gte(orders.completedAt, since)));
      const cancelled = await db.select({ code: orders.cancellationReasonCode, label: cancelReasons.label, total: sql<number>`count(*)::int` }).from(orders)
        .leftJoin(cancelReasons, eq(cancelReasons.code, orders.cancellationReasonCode)).where(and(eq(orders.status, 'CANCELLED'), gte(orders.cancelledAt, since))).groupBy(orders.cancellationReasonCode, cancelReasons.label);
      return {
        display_name: actor.user.displayName, shift_started_at: since, completed_order_count: done?.total ?? 0,
        cancelled_by_reason: cancelled.map((row) => ({ code: row.code, label: row.label ?? row.code ?? 'Tanpa alasan', total: row.total })),
      };
    },

    async checkIn(principal: Principal, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await requireSelf(tx, principal);
        const today = businessDate();
        const [existing] = await tx.select({ id: staffAttendance.id }).from(staffAttendance).where(and(eq(staffAttendance.userId, actor.user.id), eq(staffAttendance.businessDate, today), eq(staffAttendance.attendanceType, 'CHECK_IN')));
        if (existing) throw new AppError(409, 'ALREADY_CHECKED_IN', 'Absen masuk hari ini sudah tercatat.');
        const [row] = await tx.insert(staffAttendance).values({ userId: actor.user.id, attendanceType: 'CHECK_IN', businessDate: today }).returning();
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'staff.checked_in', entityType: 'staff_attendance', entityId: row!.id, after: { business_date: today } });
        return attendanceView(row!);
      });
    },

    /** Checkout only succeeds together with the mandatory shift report (Owner, 12 Okt 2026) — there is no separate
     * "submit report later" path, so an Admin Ops can never clock out without it. */
    async checkOut(principal: Principal, input: z.infer<typeof checkOutSchema>, requestId: string) {
      const decoded = input.complaints.map((item) => ({ item, image: decodeImageDataUrl(item.evidence, 'bukti komplain') }));
      // Uploaded concurrently before the transaction opens (perf audit, 13 Okt 2026) — previously ran serially
      // inside the transaction, one R2 PUT per complaint.
      const uploaded = await Promise.all(decoded.map(async ({ item, image }) => ({ item, image, stored: await storage.put(image.bytes, image.extension, 'shift-complaints') })));
      return db.transaction(async (tx) => {
        const actor = await requireSelf(tx, principal);
        const today = businessDate();
        const existing = await tx.select({ id: staffAttendance.id, type: staffAttendance.attendanceType, at: staffAttendance.occurredAt }).from(staffAttendance).where(and(eq(staffAttendance.userId, actor.user.id), eq(staffAttendance.businessDate, today)));
        if (!existing.some((row) => row.type === 'CHECK_IN')) throw new AppError(422, 'ATTENDANCE_REQUIRED', 'Absen masuk diperlukan sebelum absen pulang.');
        if (existing.some((row) => row.type === 'CHECK_OUT')) throw new AppError(409, 'ALREADY_CHECKED_OUT', 'Absen pulang hari ini sudah tercatat.');

        const [attendance] = await tx.insert(staffAttendance).values({ userId: actor.user.id, attendanceType: 'CHECK_OUT', businessDate: today }).returning();
        const [report] = await tx.insert(staffShiftReports).values({ userId: actor.user.id, businessDate: today, rejectedOrderCount: input.rejected_order_count, pendingOrderCount: input.pending_order_count, savedContactCount: input.saved_contact_count, cancelItems: input.cancels, shiftStartedAt: existing.find((row) => row.type === 'CHECK_IN')?.at ?? null }).returning();

        const complaints = [];
        for (const { item, image, stored } of uploaded) {
          const [evidenceAsset] = await tx.insert(fileAssets).values({ objectKey: stored.objectKey, mimeType: image.mimeType, sizeBytes: stored.sizeBytes, checksum: stored.checksum, ownerType: 'STAFF_SHIFT_COMPLAINT', ownerId: report!.id, uploadedBy: actor.user.id }).returning({ id: fileAssets.id });
          const [complaint] = await tx.insert(staffShiftComplaints).values({ shiftReportId: report!.id, reason: item.reason, customerId: item.customer_id ?? null, driverId: item.driver_id ?? null, evidenceAssetId: evidenceAsset!.id }).returning();
          complaints.push(complaint!);
        }

        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'staff.checked_out', entityType: 'staff_attendance', entityId: attendance!.id, after: { business_date: today, rejected_order_count: input.rejected_order_count, pending_order_count: input.pending_order_count, complaint_count: complaints.length } });
        return { attendance: attendanceView(attendance!), report: reportView(report!, complaints.map((row) => complaintView(row))) };
      });
    },

    async ownShiftReports(principal: Principal, query: { limit: number; cursor?: string | undefined }) {
      const actor = await requireSelf(db, principal);
      const cursor = decodeCursor(query.cursor);
      const rows = await db.select().from(staffShiftReports).where(and(eq(staffShiftReports.userId, actor.user.id),
        cursor ? or(lt(staffShiftReports.submittedAt, new Date(cursor.t)), and(eq(staffShiftReports.submittedAt, new Date(cursor.t)), lt(staffShiftReports.id, cursor.id))) : undefined))
        .orderBy(desc(staffShiftReports.submittedAt), desc(staffShiftReports.id)).limit(query.limit + 1).offset(pageOffset(query));
      const page = pageOf(rows, query.limit, (row) => ({ t: row.submittedAt.toISOString(), id: row.id }));
      const withComplaints = [];
      for (const row of page.data) {
        const complaints = await db.select().from(staffShiftComplaints).where(eq(staffShiftComplaints.shiftReportId, row.id));
        withComplaints.push(reportView(row, complaints.map((item) => complaintView(item)), { display_name: actor.user.displayName }));
      }
      return { data: withComplaints, page: page.page };
    },

    async adminShiftReports(principal: Principal, query: z.infer<typeof shiftListQuery>) {
      await authorize(db, principal.userId, principal.sessionId, 'staff.attendance.read.all');
      const cursor = decodeCursor(query.cursor);
      const rows = await db.select({ row: staffShiftReports, display_name: users.displayName }).from(staffShiftReports).innerJoin(users, eq(users.id, staffShiftReports.userId))
        .where(and(query.user_id ? eq(staffShiftReports.userId, query.user_id) : undefined,
          cursor ? or(lt(staffShiftReports.submittedAt, new Date(cursor.t)), and(eq(staffShiftReports.submittedAt, new Date(cursor.t)), lt(staffShiftReports.id, cursor.id))) : undefined))
        .orderBy(desc(staffShiftReports.submittedAt), desc(staffShiftReports.id)).limit(query.limit + 1).offset(pageOffset(query));
      const page = pageOf(rows, query.limit, (row) => ({ t: row.row.submittedAt.toISOString(), id: row.row.id }));
      const withComplaints = [];
      for (const entry of page.data) {
        const complaints = await db.select({ row: staffShiftComplaints, customer_name: customers.name, driver_name: users.displayName }).from(staffShiftComplaints)
          .leftJoin(customers, eq(customers.id, staffShiftComplaints.customerId)).leftJoin(drivers, eq(drivers.id, staffShiftComplaints.driverId)).leftJoin(users, eq(users.id, drivers.userId))
          .where(eq(staffShiftComplaints.shiftReportId, entry.row.id));
        withComplaints.push(reportView(entry.row, complaints.map((item) => complaintView({ ...item.row, customer_name: item.customer_name, driver_name: item.driver_name })), { user_id: entry.row.userId, display_name: entry.display_name }));
      }
      return { data: withComplaints, page: page.page };
    },

    /** The Admin Keuangan/Owner who reviews it, or the Admin Ops who submitted it themselves — a complaint is often
     * only resolved after the shift ends, once the Admin follows up with the customer/driver directly. */
    async resolveComplaint(principal: Principal, complaintId: string, input: z.infer<typeof resolveSchema>, requestId: string) {
      const image = decodeImageDataUrl(input.resolution, 'bukti penyelesaian');
      const stored = await storage.put(image.bytes, image.extension, 'shift-complaints'); // uploaded before the transaction opens (perf audit, 13 Okt 2026)
      return db.transaction(async (tx) => {
        const [row] = await tx.select({ complaint: staffShiftComplaints, reportUserId: staffShiftReports.userId }).from(staffShiftComplaints)
          .innerJoin(staffShiftReports, eq(staffShiftReports.id, staffShiftComplaints.shiftReportId)).where(eq(staffShiftComplaints.id, complaintId)).for('update');
        if (!row) throw new AppError(404, 'NOT_FOUND', 'Komplain tidak ditemukan.');
        const isOwn = principal.userId === row.reportUserId;
        const actor = isOwn ? await requireSelf(tx, principal) : await authorize(tx, principal.userId, principal.sessionId, 'staff.attendance.read.all');
        if (row.complaint.status === 'CLEAR') throw new AppError(409, 'ALREADY_CLEAR', 'Komplain ini sudah ditandai selesai.');
        const [asset] = await tx.insert(fileAssets).values({ objectKey: stored.objectKey, mimeType: image.mimeType, sizeBytes: stored.sizeBytes, checksum: stored.checksum, ownerType: 'STAFF_SHIFT_COMPLAINT', ownerId: complaintId, uploadedBy: actor.user.id }).returning({ id: fileAssets.id });
        const [updated] = await tx.update(staffShiftComplaints).set({ status: 'CLEAR', resolutionAssetId: asset!.id, resolvedBy: actor.user.id, resolvedAt: new Date(), updatedAt: new Date() }).where(eq(staffShiftComplaints.id, complaintId)).returning();
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'staff.shift_complaint.resolved', entityType: 'staff_shift_complaint', entityId: complaintId, before: { status: row.complaint.status }, after: { status: 'CLEAR' } });
        return complaintView(updated!);
      });
    },
  };
}

type Authenticate = (request: FastifyRequest) => Promise<Principal>;
export function registerAttendanceRoutes(app: FastifyInstance, db: Database, storage: FileStorage, authenticate: Authenticate): void {
  const service = createAttendanceService(db, storage);
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  const paged = (request: FastifyRequest, result: { data: unknown; page: unknown }) => ({ data: result.data, meta: { request_id: request.id, page: result.page } });
  const id = (params: unknown): string => z.object({ id: z.string().uuid() }).parse(params).id;

  app.get('/api/v1/staff/attendance/today', async (request) => envelope(request, await service.today(await authenticate(request))));
  app.get('/api/v1/staff/attendance/shift-summary', async (request) => envelope(request, await service.shiftSummary(await authenticate(request))));
  app.post('/api/v1/staff/attendance/check-in', async (request, reply) => reply.code(201).send(envelope(request, await service.checkIn(await authenticate(request), request.id))));
  app.post('/api/v1/staff/attendance/check-out', { bodyLimit: 8_000_000 }, async (request, reply) => {
    const principal = await authenticate(request);
    reply.code(201).send(envelope(request, await service.checkOut(principal, checkOutSchema.parse(request.body), request.id)));
  });
  app.get('/api/v1/staff/shift-reports', async (request) => paged(request, await service.ownShiftReports(await authenticate(request), pageQuery.parse(request.query))));

  app.get('/api/v1/admin/staff/shift-reports', async (request) => paged(request, await service.adminShiftReports(await authenticate(request), shiftListQuery.parse(request.query))));
  app.post('/api/v1/admin/staff/shift-complaints/:id/resolve', { bodyLimit: 1_800_000 }, async (request) => {
    const principal = await authenticate(request);
    return envelope(request, await service.resolveComplaint(principal, id(request.params), resolveSchema.parse(request.body), request.id));
  });
}
