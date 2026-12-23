import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, asc, eq, ilike, isNull, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { FileStorage } from '../../adapters/storage.js';
import type { Database, Transaction } from '../../db/client.js';
import { customers, driverDeposits, drivers, roles, staffAttendance, staffDutySessions, userRoles, users } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { DUTY_ROLE } from '../../shared/duty-phone.js';
import { AppError } from '../../shared/errors.js';
import { businessDate } from '../../shared/time.js';
import type { createStepUpPinService } from '../auth/step-up-pin.js';
import type { Principal } from '../auth/service.js';
import { accessContext, authorize } from '../rbac/policy.js';
import type { PermissionKey } from '../rbac/registry.js';
import { emit, keys } from '../realtime/hub.js';
import { insertShiftReport, searchComplaintOrders, shiftReportSchema, shiftSummaryFor, storeComplaintEvidence } from './shift-report.js';

type Store = Database | Transaction;

/**
 * HP Cak Ed (Cak Ed, 23 Des 2026): the Admin OPS on duty verifies top-ups and writes the shift report on one shared phone,
 * and every decision carries that admin's name. The phone's own account can do nothing by itself. An admin who has checked
 * in today (on their personal account) enters their own PIN on it once per shift; from then on the phone acts for them,
 * until their report is sent, they check out, someone taps Ganti, or the day ends. This is re-checked on every request.
 */
export const DUTY_PERMISSION = 'staff.duty.operate' satisfies PermissionKey;
export const viaDutyPhone = (name: string): string => name + ' (HP Cak Ed)';

const noOfficer = () => new AppError(403, 'DUTY_OFFICER_REQUIRED', 'Pilih petugas dan masukkan PIN dulu di HP Cak Ed.');

/** While an active HP Cak Ed account exists, the shift report comes from that phone; without one the old way (report together with Absen Pulang) still works. */
export async function dutyPhoneInUse(store: Store): Promise<boolean> {
  const [row] = await store.select({ id: users.id }).from(users).innerJoin(userRoles, eq(userRoles.userId, users.id)).innerJoin(roles, eq(roles.id, userRoles.roleId))
    .where(and(eq(roles.code, DUTY_ROLE), eq(userRoles.status, 'ACTIVE'), isNull(userRoles.revokedAt), isNull(userRoles.deletedAt), eq(users.status, 'ACTIVE'), isNull(users.deletedAt))).limit(1);
  return Boolean(row);
}

/** Everyone who checked in today, on an account that is still active and may still check in. */
async function officersToday(store: Store) {
  const today = businessDate();
  const rows = await store.select({
    user_id: users.id, display_name: users.displayName, checked_in_at: staffAttendance.occurredAt,
    checked_out: sql<boolean>`exists (select 1 from staff_attendance o where o.user_id = ${users.id} and o.business_date = ${today} and o.attendance_type = 'CHECK_OUT')`,
    report_done: sql<boolean>`exists (select 1 from staff_shift_reports r where r.user_id = ${users.id} and r.business_date = ${today})`,
    has_pin: sql<boolean>`exists (select 1 from user_step_up_pins p where p.user_id = ${users.id})`,
  }).from(staffAttendance).innerJoin(users, eq(users.id, staffAttendance.userId))
    .where(and(eq(staffAttendance.businessDate, today), eq(staffAttendance.attendanceType, 'CHECK_IN'), eq(users.status, 'ACTIVE'), isNull(users.deletedAt),
      sql`exists (select 1 from user_roles ur join role_permissions rp on rp.role_id = ur.role_id join permissions p on p.id = rp.permission_id
        where ur.user_id = ${users.id} and ur.status = 'ACTIVE' and ur.revoked_at is null and ur.deleted_at is null and p.code = 'staff.attendance.submit.own')`))
    .orderBy(asc(staffAttendance.occurredAt));
  return rows.filter((row) => !row.checked_out);
}

export type DutyOfficer = { dutyId: string; userId: string; displayName: string; checkedInAt: Date; phoneUserId: string };

/** The admin this phone acts for right now, or null when nobody may act on it. */
async function activeOfficer(store: Store, principal: Principal, phoneUserId: string): Promise<DutyOfficer | null> {
  const [duty] = await store.select().from(staffDutySessions).where(and(eq(staffDutySessions.sessionId, principal.sessionId), eq(staffDutySessions.phoneUserId, phoneUserId), eq(staffDutySessions.businessDate, businessDate()), isNull(staffDutySessions.endedAt)));
  if (!duty) return null;
  const officer = (await officersToday(store)).find((row) => row.user_id === duty.staffUserId && !row.report_done);
  return officer ? { dutyId: duty.id, userId: officer.user_id, displayName: officer.display_name, checkedInAt: officer.checked_in_at, phoneUserId } : null;
}

/** For commands on the phone. The duty row is locked, so the report that ends a shift and a top-up decision cannot cross each other. */
async function requireOfficer(tx: Transaction, principal: Principal): Promise<DutyOfficer> {
  const phone = await authorize(tx, principal.userId, principal.sessionId, DUTY_PERMISSION);
  await tx.select({ id: staffDutySessions.id }).from(staffDutySessions).where(and(eq(staffDutySessions.sessionId, principal.sessionId), isNull(staffDutySessions.endedAt))).for('update');
  const officer = await activeOfficer(tx, principal, phone.user.id);
  if (!officer) throw noOfficer();
  return officer;
}

/** The phone holds no money permission of its own; this says whether its session may stand in for one right now. */
const isPhone = (context: { permissionKeys: readonly string[] }, permission: PermissionKey): boolean => !context.permissionKeys.includes(permission) && context.permissionKeys.includes(DUTY_PERMISSION);

/** Reading top-ups (list, transfer proof): the usual permission, or HP Cak Ed while an admin is on duty on it. */
export async function authorizeDepositRead(store: Store, principal: Principal): Promise<void> {
  if (principal.userId) {
    const context = await accessContext(store, principal.userId, principal.sessionId);
    if (isPhone(context, 'settlements.read.all')) {
      if (!await activeOfficer(store, principal, context.user.id)) throw noOfficer();
      return;
    }
  }
  await authorize(store, principal.userId, principal.sessionId, 'settlements.read.all');
}

/** Deciding a top-up: Finance/Owner with their own verified session, or the admin on duty on HP Cak Ed, whose PIN opened the shift. */
export async function authorizeDepositReview(tx: Transaction, principal: Principal): Promise<{ reviewerId: string; viaUserId: string | null }> {
  if (principal.userId) {
    const context = await accessContext(tx, principal.userId, principal.sessionId);
    if (isPhone(context, 'settlements.verify')) {
      const officer = await requireOfficer(tx, principal);
      return { reviewerId: officer.userId, viaUserId: officer.phoneUserId };
    }
  }
  const actor = await authorize(tx, principal.userId, principal.sessionId, 'settlements.verify', true);
  return { reviewerId: actor.user.id, viaUserId: null };
}

const startSchema = z.object({ user_id: z.string().uuid(), pin: z.string().regex(/^\d{6}$/, 'PIN terdiri dari 6 digit angka.') }).strict();
const searchSchema = z.object({ kind: z.enum(['customer', 'driver', 'order']), q: z.string().trim().min(2).max(80) }).strict();

export function createDutyPhoneService(db: Database, storage: FileStorage, pins: Pick<ReturnType<typeof createStepUpPinService>, 'checkPin'>) {
  const endOpen = (tx: Transaction, sessionId: string) => tx.update(staffDutySessions).set({ endedAt: new Date() }).where(and(eq(staffDutySessions.sessionId, sessionId), isNull(staffDutySessions.endedAt))).returning();

  async function status(principal: Principal) {
    const phone = await authorize(db, principal.userId, principal.sessionId, DUTY_PERMISSION);
    const [officers, active, [waiting]] = await Promise.all([officersToday(db), activeOfficer(db, principal, phone.user.id),
      db.select({ total: sql<number>`count(*)::int` }).from(driverDeposits).where(eq(driverDeposits.status, 'PENDING_REVIEW'))]);
    const [verified] = active ? await db.select({ total: sql<number>`count(*)::int` }).from(driverDeposits)
      .where(and(eq(driverDeposits.reviewedBy, active.userId), sql`${driverDeposits.reviewedViaUserId} is not null`, sql`${driverDeposits.reviewedAt} >= ${active.checkedInAt.toISOString()}`)) : [];
    return {
      officers: officers.map(({ checked_out: _out, ...row }) => row),
      active: active ? { user_id: active.userId, display_name: active.displayName, checked_in_at: active.checkedInAt, reviewed_count: verified?.total ?? 0 } : null,
      pending_deposits: waiting?.total ?? 0,
    };
  }

  return {
    status,

    async start(principal: Principal, input: z.infer<typeof startSchema>, requestId: string) {
      const phone = await authorize(db, principal.userId, principal.sessionId, DUTY_PERMISSION);
      const eligible = async (store: Store) => {
        const officer = (await officersToday(store)).find((row) => row.user_id === input.user_id);
        if (!officer) throw new AppError(422, 'ATTENDANCE_REQUIRED', 'Admin ini belum absen masuk hari ini, atau sudah absen pulang.');
        if (officer.report_done) throw new AppError(409, 'SHIFT_REPORT_DONE', 'Laporan shift admin ini sudah dikirim. Shiftnya sudah selesai.');
        if (!officer.has_pin) throw new AppError(422, 'PIN_NOT_SET', 'Admin ini belum punya PIN. Buat dulu di Profil Saya pada akun pribadi.');
      };
      await eligible(db);
      // Outside the transaction: a wrong try must stay counted.
      await pins.checkPin(input.user_id, input.pin, requestId);
      await db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'duty:' + principal.sessionId}))`);
        await eligible(tx);
        await endOpen(tx, principal.sessionId);
        const [duty] = await tx.insert(staffDutySessions).values({ phoneUserId: phone.user.id, sessionId: principal.sessionId, staffUserId: input.user_id, businessDate: businessDate() }).returning();
        await writeAudit(tx, { correlationId: requestId, actorId: input.user_id, action: 'staff.duty.started', entityType: 'staff_duty_session', entityId: duty!.id, after: { business_date: duty!.businessDate }, metadata: { phone_user_id: phone.user.id } });
      });
      return status(principal);
    },

    async end(principal: Principal, requestId: string) {
      const phone = await authorize(db, principal.userId, principal.sessionId, DUTY_PERMISSION);
      await db.transaction(async (tx) => {
        for (const duty of await endOpen(tx, principal.sessionId)) await writeAudit(tx, { correlationId: requestId, actorId: duty.staffUserId, action: 'staff.duty.ended', entityType: 'staff_duty_session', entityId: duty.id, metadata: { phone_user_id: phone.user.id } });
      });
      return status(principal);
    },

    async summary(principal: Principal) {
      const officer = await db.transaction((tx) => requireOfficer(tx, principal));
      return shiftSummaryFor(db, officer.userId, officer.displayName);
    },

    /** The report of the admin on duty. Sending it ends their duty here and unlocks Absen Pulang on their own account. */
    async report(principal: Principal, input: z.infer<typeof shiftReportSchema>, requestId: string) {
      await db.transaction((tx) => requireOfficer(tx, principal)); // refuse before storing any photo
      const evidence = await storeComplaintEvidence(storage, input.complaints);
      return db.transaction(async (tx) => {
        const officer = await requireOfficer(tx, principal);
        const report = await insertShiftReport(tx, { userId: officer.userId, shiftStartedAt: officer.checkedInAt, input, evidence });
        await endOpen(tx, principal.sessionId);
        emit('review', [keys.staff]); // unlocks Absen Pulang on the open Absensi page of this admin
        await writeAudit(tx, { correlationId: requestId, actorId: officer.userId, action: 'staff.shift_report.submitted', entityType: 'staff_shift_report', entityId: report.id, after: { business_date: report.business_date, rejected_order_count: input.rejected_order_count, pending_order_count: input.pending_order_count, complaint_count: report.complaints.length }, metadata: { phone_user_id: officer.phoneUserId } });
        return { report };
      });
    },

    /** Names for the Order, Pelanggan and Driver fields of a complaint. */
    async search(principal: Principal, query: z.infer<typeof searchSchema>) {
      await db.transaction((tx) => requireOfficer(tx, principal));
      if (query.kind === 'order') return searchComplaintOrders(db, query.q);
      const like = '%' + query.q.replace(/[%_\\]/g, '') + '%';
      if (query.kind === 'customer') {
        const rows = await db.select({ id: customers.id, name: customers.name, phone: customers.whatsappNumber }).from(customers).where(and(isNull(customers.deletedAt), or(ilike(customers.name, like), ilike(customers.whatsappNumber, like)))).orderBy(asc(customers.name)).limit(5);
        return rows.map((row) => ({ id: row.id, label: row.name + ' · ' + row.phone }));
      }
      const rows = await db.select({ id: drivers.id, code: drivers.driverCode, name: users.displayName }).from(drivers).innerJoin(users, eq(users.id, drivers.userId)).where(and(isNull(drivers.deletedAt), or(ilike(users.displayName, like), ilike(drivers.driverCode, like)))).orderBy(asc(users.displayName)).limit(5);
      return rows.map((row) => ({ id: row.id, label: row.code + ' · ' + row.name }));
    },
  };
}

export function registerDutyPhoneRoutes(app: FastifyInstance, service: ReturnType<typeof createDutyPhoneService>, authenticate: (request: FastifyRequest) => Promise<Principal>): void {
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  app.get('/api/v1/staff/duty', async (request) => envelope(request, await service.status(await authenticate(request))));
  app.post('/api/v1/staff/duty/start', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (request) => {
    const principal = await authenticate(request);
    return envelope(request, await service.start(principal, startSchema.parse(request.body), request.id));
  });
  app.post('/api/v1/staff/duty/end', async (request) => envelope(request, await service.end(await authenticate(request), request.id)));
  app.get('/api/v1/staff/duty/shift-summary', async (request) => envelope(request, await service.summary(await authenticate(request))));
  app.get('/api/v1/staff/duty/search', async (request) => envelope(request, await service.search(await authenticate(request), searchSchema.parse(request.query))));
  app.post('/api/v1/staff/duty/report', { bodyLimit: 8_000_000 }, async (request, reply) => {
    const principal = await authenticate(request);
    return reply.code(201).send(envelope(request, await service.report(principal, shiftReportSchema.parse(request.body), request.id)));
  });
}
