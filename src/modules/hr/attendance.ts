import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, desc, eq, inArray, lt, or } from 'drizzle-orm';
import { z } from 'zod';
import type { FileStorage } from '../../adapters/storage.js';
import type { Database, Transaction } from '../../db/client.js';
import { fileAssets, staffAttendance, staffShiftComplaints, staffShiftReports, users } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { decodeImageDataUrl } from '../../shared/images.js';
import { decodeCursor, pageOf, pageQuery, pageOffset } from '../../shared/pagination.js';
import { businessDate } from '../../shared/time.js';
import type { Principal } from '../auth/service.js';
import { authorize } from '../rbac/policy.js';
import { checkAtOffice, loadOfficeLocation, type AttendancePosition } from '../settings/office-location.js';
import { emit, keys } from '../realtime/hub.js';
import { dutyPhoneInUse } from './duty-phone.js';
import { complaintOrdersOf, complaintView, complaintsOf, insertShiftReport, reportView, searchComplaintCustomers, shiftReportSchema, shiftSummaryFor, storeComplaintEvidence } from './shift-report.js';

/**
 * Admin Ops attendance (Owner, 12 Okt 2026): a simple clock-in/clock-out (no photo), allowed only at the office once
 * Lokasi Kantor is set (Cak Ed, 27 Des 2026; the Owner is exempt). It feeds payroll (see payroll.ts). Checkout needs a mandatory end-of-shift report (shift-report.ts) — rejected/pending order counts plus zero or more complaint tickets — so Owner can monitor
 * what happened that shift without a separate step the Admin could skip.
 */
const positionSchema = z.object({ latitude: z.number().min(-90).max(90).optional(), longitude: z.number().min(-180).max(180).optional(), accuracy_m: z.number().min(0).max(100_000).optional() });
/** The position travels beside the shift report, whose schema is strict: taken out first, the rest is the report. */
function splitPosition(body: unknown): { position: AttendancePosition; rest: unknown } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { position: {}, rest: body };
  const { latitude, longitude, accuracy_m, ...rest } = body as Record<string, unknown>;
  return { position: positionSchema.parse({ latitude, longitude, accuracy_m }), rest };
}

const resolveSchema = z.object({ resolution: z.string().min(64).max(1_400_000) }).strict();
const shiftListQuery = pageQuery.extend({ user_id: z.string().uuid().optional() });

async function requireSelf(db: Database | Transaction, principal: Principal) {
  return authorize(db, principal.userId, principal.sessionId, 'staff.attendance.submit.own');
}

/** What to store with the press; refuses it away from the office. The Owner is never held to it. */
async function placeOf(store: Database | Transaction, roleCodes: readonly string[], position: AttendancePosition) {
  const office = roleCodes.includes('OWNER') ? null : await loadOfficeLocation(store);
  return office ? checkAtOffice(office, position) : {};
}

/** When the person left and how far from the office each press was, for the reports listed. */
async function pressesOf(db: Database, reports: { userId: string; businessDate: string }[]) {
  const rows = reports.length ? await db.select().from(staffAttendance)
    .where(and(inArray(staffAttendance.userId, [...new Set(reports.map((row) => row.userId))]), inArray(staffAttendance.businessDate, [...new Set(reports.map((row) => row.businessDate))]))) : [];
  const byPress = new Map(rows.map((row) => [row.userId + ' ' + row.businessDate + ' ' + row.attendanceType, row]));
  return (report: { userId: string; businessDate: string }) => {
    const press = (type: string) => byPress.get(report.userId + ' ' + report.businessDate + ' ' + type);
    return { checked_out_at: press('CHECK_OUT')?.occurredAt ?? null, check_in_distance_m: press('CHECK_IN')?.distanceM ?? null, check_out_distance_m: press('CHECK_OUT')?.distanceM ?? null };
  };
}

export function createAttendanceService(db: Database, storage: FileStorage) {
  const attendanceView = (row: typeof staffAttendance.$inferSelect) => ({ id: row.id, type: row.attendanceType, business_date: row.businessDate, occurred_at: row.occurredAt });

  return {
    async today(principal: Principal) {
      const actor = await requireSelf(db, principal);
      const mine = and(eq(staffAttendance.userId, actor.user.id), eq(staffAttendance.businessDate, businessDate()));
      const [rows, [report], onPhone, office] = await Promise.all([
        db.select().from(staffAttendance).where(mine),
        db.select({ id: staffShiftReports.id }).from(staffShiftReports).where(and(eq(staffShiftReports.userId, actor.user.id), eq(staffShiftReports.businessDate, businessDate()))),
        dutyPhoneInUse(db),
        actor.roleCodes.includes('OWNER') ? null : loadOfficeLocation(db),
      ]);
      return {
        checked_in: rows.find((row) => row.attendanceType === 'CHECK_IN') ? attendanceView(rows.find((row) => row.attendanceType === 'CHECK_IN')!) : null,
        checked_out: rows.find((row) => row.attendanceType === 'CHECK_OUT') ? attendanceView(rows.find((row) => row.attendanceType === 'CHECK_OUT')!) : null,
        /** The report is written on HP Cak Ed; Absen Pulang waits for it. */
        report_on_phone: onPhone, report_done: Boolean(report),
        /** Set when this person has to be at the office: the screen then reads the GPS before it sends. */
        office,
      };
    },

    async shiftSummary(principal: Principal) {
      const actor = await requireSelf(db, principal);
      return shiftSummaryFor(db, actor.user.id, actor.user.displayName);
    },

    async checkIn(principal: Principal, body: unknown, requestId: string) {
      const { position } = splitPosition(body);
      return db.transaction(async (tx) => {
        const actor = await requireSelf(tx, principal);
        const today = businessDate();
        const [existing] = await tx.select({ id: staffAttendance.id }).from(staffAttendance).where(and(eq(staffAttendance.userId, actor.user.id), eq(staffAttendance.businessDate, today), eq(staffAttendance.attendanceType, 'CHECK_IN')));
        if (existing) throw new AppError(409, 'ALREADY_CHECKED_IN', 'Absen masuk hari ini sudah tercatat.');
        const place = await placeOf(tx, actor.roleCodes, position);
        const [row] = await tx.insert(staffAttendance).values({ userId: actor.user.id, attendanceType: 'CHECK_IN', businessDate: today, ...place }).returning();
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'staff.checked_in', entityType: 'staff_attendance', entityId: row!.id, after: { business_date: today, ...('distanceM' in place ? { distance_m: place.distanceM } : {}) } });
        emit('review', [keys.staff]); // HP Cak Ed lists who is on duty
        return attendanceView(row!);
      });
    },

    /**
     * Checkout only succeeds with the mandatory shift report (Owner, 12 Okt 2026). Since 23 Des 2026 the report is written on
     * HP Cak Ed, so here Absen Pulang is a plain button that waits for it. While no HP Cak Ed account is active the report
     * comes along with the checkout, as before: nobody is ever left unable to clock out.
     */
    async checkOut(principal: Principal, body: unknown, requestId: string) {
      const today = businessDate();
      const own = await requireSelf(db, principal);
      const reportOf = async (store: Database | Transaction) => (await store.select().from(staffShiftReports).where(and(eq(staffShiftReports.userId, own.user.id), eq(staffShiftReports.businessDate, today))))[0];
      const needsReport = !await reportOf(db);
      const [clockedIn] = await db.select({ id: staffAttendance.id }).from(staffAttendance).where(and(eq(staffAttendance.userId, own.user.id), eq(staffAttendance.businessDate, today), eq(staffAttendance.attendanceType, 'CHECK_IN')));
      if (!clockedIn) throw new AppError(422, 'ATTENDANCE_REQUIRED', 'Absen masuk diperlukan sebelum absen pulang.');
      if (needsReport && await dutyPhoneInUse(db)) throw new AppError(422, 'SHIFT_REPORT_REQUIRED', 'Kirim laporan shift dari HP Cak Ed dulu, baru absen pulang.');
      const { position, rest } = splitPosition(body);
      const place = await placeOf(db, own.roleCodes, position); // refuse before storing any photo
      const input = needsReport ? shiftReportSchema.parse(rest) : null;
      const evidence = input ? await storeComplaintEvidence(storage, input.complaints) : [];
      return db.transaction(async (tx) => {
        const actor = await requireSelf(tx, principal);
        const existing = await tx.select({ id: staffAttendance.id, type: staffAttendance.attendanceType, at: staffAttendance.occurredAt }).from(staffAttendance).where(and(eq(staffAttendance.userId, actor.user.id), eq(staffAttendance.businessDate, today)));
        if (existing.some((row) => row.type === 'CHECK_OUT')) throw new AppError(409, 'ALREADY_CHECKED_OUT', 'Absen pulang hari ini sudah tercatat.');
        const [attendance] = await tx.insert(staffAttendance).values({ userId: actor.user.id, attendanceType: 'CHECK_OUT', businessDate: today, ...place }).returning();
        const report = input ? await insertShiftReport(tx, { userId: actor.user.id, shiftStartedAt: existing.find((row) => row.type === 'CHECK_IN')?.at ?? null, input, evidence }) : reportView((await reportOf(tx))!, []);
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'staff.checked_out', entityType: 'staff_attendance', entityId: attendance!.id, after: { business_date: today, ...('distanceM' in place ? { distance_m: place.distanceM } : {}), ...(input ? { rejected_order_count: input.rejected_order_count, pending_order_count: input.pending_order_count, complaint_count: input.complaints.length } : {}) } });
        emit('review', [keys.staff]); // HP Cak Ed lists who is on duty
        return { attendance: attendanceView(attendance!), report };
      });
    },

    /** The Pelanggan and Order fields of a complaint, for the report written together with Absen Pulang. */
    async searchCustomers(principal: Principal, q: string) {
      await requireSelf(db, principal);
      return searchComplaintCustomers(db, q);
    },

    async customerOrders(principal: Principal, customerId: string) {
      await requireSelf(db, principal);
      return complaintOrdersOf(db, customerId);
    },

    async ownShiftReports(principal: Principal, query: { limit: number; cursor?: string | undefined }) {
      const actor = await requireSelf(db, principal);
      const cursor = decodeCursor(query.cursor);
      const rows = await db.select().from(staffShiftReports).where(and(eq(staffShiftReports.userId, actor.user.id),
        cursor ? or(lt(staffShiftReports.submittedAt, new Date(cursor.t)), and(eq(staffShiftReports.submittedAt, new Date(cursor.t)), lt(staffShiftReports.id, cursor.id))) : undefined))
        .orderBy(desc(staffShiftReports.submittedAt), desc(staffShiftReports.id)).limit(query.limit + 1).offset(pageOffset(query));
      const page = pageOf(rows, query.limit, (row) => ({ t: row.submittedAt.toISOString(), id: row.id }));
      // The report may be sent (from HP Cak Ed) before the person clocks out, so its own time is not the time they left.
      const presses = await pressesOf(db, page.data);
      const withComplaints = [];
      for (const row of page.data) {
        withComplaints.push({ ...reportView(row, await complaintsOf(db, row.id), { display_name: actor.user.displayName }), ...presses(row) });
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
      const presses = await pressesOf(db, page.data.map((entry) => entry.row));
      const withComplaints = [];
      for (const entry of page.data) {
        withComplaints.push({ ...reportView(entry.row, await complaintsOf(db, entry.row.id), { user_id: entry.row.userId, display_name: entry.display_name }), ...presses(entry.row) });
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
  app.post('/api/v1/staff/attendance/check-in', async (request, reply) => reply.code(201).send(envelope(request, await service.checkIn(await authenticate(request), request.body, request.id))));
  app.post('/api/v1/staff/attendance/check-out', { bodyLimit: 8_000_000 }, async (request, reply) => {
    const principal = await authenticate(request);
    reply.code(201).send(envelope(request, await service.checkOut(principal, request.body, request.id)));
  });
  app.get('/api/v1/staff/attendance/customer-search', async (request) => envelope(request, await service.searchCustomers(await authenticate(request), z.object({ q: z.string().trim().min(4).max(30) }).strict().parse(request.query).q)));
  app.get('/api/v1/staff/attendance/customer-orders', async (request) => envelope(request, await service.customerOrders(await authenticate(request), z.object({ customer_id: z.string().uuid() }).strict().parse(request.query).customer_id)));
  app.get('/api/v1/staff/shift-reports', async (request) => paged(request, await service.ownShiftReports(await authenticate(request), pageQuery.parse(request.query))));

  app.get('/api/v1/admin/staff/shift-reports', async (request) => paged(request, await service.adminShiftReports(await authenticate(request), shiftListQuery.parse(request.query))));
  app.post('/api/v1/admin/staff/shift-complaints/:id/resolve', { bodyLimit: 1_800_000 }, async (request) => {
    const principal = await authenticate(request);
    return envelope(request, await service.resolveComplaint(principal, id(request.params), resolveSchema.parse(request.body), request.id));
  });
}
