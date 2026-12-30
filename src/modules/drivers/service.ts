import { randomBytes, randomUUID } from 'node:crypto';
import { and, desc, eq, gte, ilike, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import type { FileStorage } from '../../adapters/storage.js';
import type { Database, Transaction } from '../../db/client.js';
import { areas, driverApplications, driverAttendance, driverDocuments, drivers, driverVehicles, fileAssets, merchants, orders, roles, userRoles, users, driverDeposits, driverChangeRequests, transferClaims, driverRefundRequests, payrollSlips, staffShiftReports, staffShiftComplaints, partnerOrders, outletSubmissions, userPasswords, driverKasbons, staffKasbons } from '../../db/schema.js';
import { hashSecret } from '../../shared/security.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { decodeImageDataUrl } from '../../shared/images.js';
import { countByColumn, decodeCursor, pageOf, withStats, pageOffset } from '../../shared/pagination.js';
import type { Principal } from '../auth/service.js';
import { accessContext, authorize } from '../rbac/policy.js';
import { authorizeDepositRead, DUTY_PERMISSION } from '../hr/duty-phone.js';
import { enqueueMessage } from '../notifications/outbox.js';
import { renderMessage } from '../notifications/templates.js';
import { applicationLink, businessName, interviewConfirmLink, queueAdminNotice, queueDriverNotice } from '../notifications/triggers.js';
import { nextDriverCode } from './codes.js';
import type { ApplicationInput } from './contracts.js';

const NOT_ALLOWED = () => new AppError(409, 'APPLICATION_NOT_ALLOWED', 'Nomor WhatsApp atau NIK ini tidak dapat didaftarkan. Hubungi admin Cak Ed.');
const OPEN_APPLICATION = ['PENDING', 'INTERVIEW'];
const jakarta = (date: Date, options: Intl.DateTimeFormatOptions): string => new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', ...options }).format(date);
const maskAccount = (value: string | null): string | null => (value ? '•'.repeat(Math.max(0, value.length - 4)) + value.slice(-4) : null);

export type DriverService = ReturnType<typeof createDriverService>;

const MAX_APPLICATIONS_PER_DAY = 300;
/** Starting password for a newly approved driver (Owner, 8 Nov 2026). Deliberately exempt from the 8-char letters+digits rule; the WhatsApp message tells the driver to change it right away. */
const DEFAULT_DRIVER_PASSWORD = 'cakeddelivery';

export function createDriverService(db: Database, storage: FileStorage) {
  const requireUser = (principal: Principal): string => {
    if (!principal.userId) throw new AppError(403, 'FORBIDDEN', 'Akun staf diperlukan.');
    return principal.userId;
  };

  async function ownDriver(store: Database | Transaction, userId: string) {
    const [row] = await store.select().from(drivers).where(and(eq(drivers.userId, userId), isNull(drivers.deletedAt)));
    if (!row) throw new AppError(403, 'FORBIDDEN', 'Akun ini belum terdaftar sebagai driver.');
    return row;
  }

  // Split in two (perf audit, 13 Okt 2026): a public application submits up to 5 photos (selfie/SIM/STNK/
  // vehicle/KTP), previously uploaded SERIALLY inside one transaction that ALSO held a pg_advisory_xact_lock for
  // its whole duration. uploadImage() runs concurrently for all of them BEFORE the transaction opens;
  // insertImage() only records the file_assets row once inside it.
  async function uploadImage(image: string, label: string) {
    const decoded = decodeImageDataUrl(image, label);
    const stored = await storage.put(decoded.bytes, decoded.extension, 'driver-applications');
    return { objectKey: stored.objectKey, mimeType: decoded.mimeType, sizeBytes: stored.sizeBytes, checksum: stored.checksum };
  }
  async function insertImage(tx: Transaction, uploaded: Awaited<ReturnType<typeof uploadImage>>, ownerId: string, uploadedBy: string | null): Promise<string> {
    const [asset] = await tx.insert(fileAssets).values({ ...uploaded, ownerType: 'DRIVER_APPLICATION', ownerId, uploadedBy }).returning({ id: fileAssets.id });
    return asset!.id;
  }

  return {
    // ---- Public onboarding ---------------------------------------------------------------
    async submitApplication(input: ApplicationInput, requestId: string) {
      // Audit 7 Nov 2026 (N5): mobile carriers share IPs, so the per-IP hourly limit is generous. A daily total over every
      // applicant caps how much photo storage an abuser can fill, checked before any upload is stored.
      const [recent] = await db.select({ total: sql<number>`count(*)::int` }).from(driverApplications).where(gte(driverApplications.submittedAt, new Date(Date.now() - 24 * 3_600_000)));
      if ((recent?.total ?? 0) >= MAX_APPLICATIONS_PER_DAY) throw new AppError(429, 'RATE_LIMITED', 'Pendaftaran sedang ramai. Silakan coba lagi besok atau hubungi admin.');
      // Owner, 12 Nov 2026: a blacklisted driver (kabur / tidak ada kabar) may never register again; refused before anything is uploaded.
      const [blacklisted] = await db.select({ id: drivers.id }).from(drivers).innerJoin(users, eq(users.id, drivers.userId))
        .where(and(eq(drivers.status, 'BLACKLISTED'), isNull(drivers.deletedAt), or(eq(drivers.nik, input.nik), eq(users.whatsappNumber, input.whatsapp_number))));
      if (blacklisted) throw new AppError(403, 'DRIVER_BLACKLISTED', 'Mohon maaf, Anda tidak bisa mendaftar sebagai driver Cak Ed Delivery.');
      // Decoded and uploaded together, concurrently, before anything is written or any lock taken.
      const [uploadedSelfie, uploadedSim, uploadedStnk, uploadedVehicle, uploadedKtp] = await Promise.all([
        uploadImage(input.selfie_photo, 'selfie_photo'), uploadImage(input.sim_photo, 'sim_photo'), uploadImage(input.stnk_photo, 'stnk_photo'), uploadImage(input.vehicle_photo, 'vehicle_photo'),
        uploadImage(input.ktp_photo, 'ktp_photo'),
      ]);
      const applicationId = randomUUID();
      return db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${input.whatsapp_number}))`);
        const [existingDriver] = await tx.select({ id: drivers.id }).from(drivers)
          .innerJoin(users, eq(users.id, drivers.userId))
          .where(and(isNull(drivers.deletedAt), or(eq(users.whatsappNumber, input.whatsapp_number), eq(drivers.nik, input.nik))));
        const [pending] = await tx.select({ id: driverApplications.id }).from(driverApplications)
          .where(and(inArray(driverApplications.status, OPEN_APPLICATION), or(eq(driverApplications.whatsappNumber, input.whatsapp_number), eq(driverApplications.nik, input.nik))));
        // One generic answer for every conflict so the form cannot be used to probe who is registered.
        if (existingDriver || pending) throw NOT_ALLOWED();

        const selfie = await insertImage(tx, uploadedSelfie, applicationId, null);
        const sim = await insertImage(tx, uploadedSim, applicationId, null);
        const stnk = await insertImage(tx, uploadedStnk, applicationId, null);
        const vehicle = await insertImage(tx, uploadedVehicle, applicationId, null);
        const ktp = await insertImage(tx, uploadedKtp, applicationId, null);

        const [created] = await tx.insert(driverApplications).values({
          id: applicationId, whatsappNumber: input.whatsapp_number, fullName: input.full_name, email: input.email ?? null, nik: input.nik, gender: input.gender,
          birthDate: input.birth_date, education: input.education ?? null, addressText: input.address_text, regionName: input.region_name,
          vehicleBrandModel: input.vehicle_brand_model, plateNumber: input.plate_number, vehicleYear: input.vehicle_year ?? null,
          simExpiresOn: input.sim_expires_on, stnkExpiresOn: input.stnk_expires_on, bankName: input.bank_name ?? null, bankAccountNumber: input.bank_account_number ?? null,
          platformExperience: input.platform_experience, platformName: input.platform_name ?? null, registrationAreaCode: input.area_code ?? null,
          selfieAssetId: selfie, simAssetId: sim, stnkAssetId: stnk, vehiclePhotoAssetId: vehicle, ktpAssetId: ktp,
          consentAcceptedAt: new Date(),
        }).returning({ id: driverApplications.id, status: driverApplications.status, submittedAt: driverApplications.submittedAt });
        await queueAdminNotice(tx, { permission: 'drivers.applications.review', template: 'ADMIN_NEW_DRIVER_APPLICATION', pushTitle: 'Pendaftaran Driver Baru', pushBody: 'Pendaftaran baru dari ' + input.full_name + '.', path: '/driver/verifikasi', link: applicationLink(applicationId), dedupeKey: 'admin-application:' + applicationId, entityType: 'driver_application', entityId: applicationId, values: { nama: input.full_name, wilayah: input.region_name } });
        await writeAudit(tx, { correlationId: requestId, actorId: null, action: 'driver_application.submitted', entityType: 'driver_application', entityId: applicationId, after: { status: 'PENDING', region: input.region_name } });
        return { id: created!.id, status: created!.status, submitted_at: created!.submittedAt };
      });
    },

    // ---- Admin review ----------------------------------------------------------------------
    async listApplications(principal: Principal, query: { status: 'PENDING' | 'INTERVIEW' | 'APPROVED' | 'REJECTED'; limit: number; cursor?: string | undefined }) {
      await authorize(db, principal.userId, principal.sessionId, 'drivers.applications.review');
      const cursor = decodeCursor(query.cursor);
      const rows = await db.select({
        id: driverApplications.id, status: driverApplications.status, full_name: driverApplications.fullName, whatsapp_number: driverApplications.whatsappNumber,
        region_name: driverApplications.regionName, vehicle_brand_model: driverApplications.vehicleBrandModel, plate_number: driverApplications.plateNumber, submitted_at: driverApplications.submittedAt,
        interview_at: driverApplications.interviewAt, interview_response: driverApplications.interviewResponse, interview_attendance: driverApplications.interviewAttendance,
      }).from(driverApplications)
        .where(and(eq(driverApplications.status, query.status), cursor ? or(lt(driverApplications.submittedAt, new Date(cursor.t)), and(eq(driverApplications.submittedAt, new Date(cursor.t)), lt(driverApplications.id, cursor.id))) : undefined))
        .orderBy(desc(driverApplications.submittedAt), desc(driverApplications.id)).limit(query.limit + 1).offset(pageOffset(query));
      return withStats(pageOf(rows, query.limit, (row) => ({ t: row.submitted_at.toISOString(), id: row.id })), { counts: await countByColumn(db, driverApplications, driverApplications.status) });
    },

    async getApplication(principal: Principal, applicationId: string) {
      await authorize(db, principal.userId, principal.sessionId, 'drivers.applications.review');
      const [row] = await db.select().from(driverApplications).where(eq(driverApplications.id, applicationId));
      if (!row) throw new AppError(404, 'NOT_FOUND', 'Pendaftaran tidak ditemukan.');
      return {
        id: row.id, status: row.status, submitted_at: row.submittedAt, reviewed_at: row.reviewedAt, review_note: row.reviewNote, driver_id: row.driverId, interview_at: row.interviewAt, interview_location: row.interviewLocation,
        interview_invited_at: row.interviewInvitedAt, interview_response: row.interviewResponse, interview_response_note: row.interviewResponseNote, interview_responded_at: row.interviewRespondedAt,
        interview_reminder_sent_at: row.interviewReminderSentAt, interview_attendance: row.interviewAttendance, interview_attendance_marked_at: row.interviewAttendanceMarkedAt,
        full_name: row.fullName, whatsapp_number: row.whatsappNumber, email: row.email, nik: row.nik, gender: row.gender, birth_date: row.birthDate, education: row.education,
        address_text: row.addressText, region_name: row.regionName, vehicle_brand_model: row.vehicleBrandModel, plate_number: row.plateNumber, vehicle_year: row.vehicleYear,
        sim_expires_on: row.simExpiresOn, stnk_expires_on: row.stnkExpiresOn, bank_name: row.bankName, bank_account_number: maskAccount(row.bankAccountNumber),
        platform_experience: row.platformExperience, platform_name: row.platformName, registration_area_code: row.registrationAreaCode,
        documents: [
          { type: 'SELFIE', file_id: row.selfieAssetId }, { type: 'SIM', file_id: row.simAssetId }, { type: 'STNK', file_id: row.stnkAssetId },
          { type: 'VEHICLE_PHOTO', file_id: row.vehiclePhotoAssetId }, ...(row.ktpAssetId ? [{ type: 'KTP', file_id: row.ktpAssetId }] : []),
        ],
      };
    },

    async approveApplication(principal: Principal, applicationId: string, input: { area_id: string; note?: string | undefined; initial_status?: 'ACTIVE' | 'TRAINING' | undefined; username?: string | undefined }, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'drivers.applications.review');
        const [application] = await tx.select().from(driverApplications).where(eq(driverApplications.id, applicationId)).for('update');
        if (!application) throw new AppError(404, 'NOT_FOUND', 'Pendaftaran tidak ditemukan.');
        if (!OPEN_APPLICATION.includes(application.status)) throw new AppError(422, 'APPLICATION_INVALID_STATE', 'Pendaftaran ini sudah diproses.', { current_status: application.status });
        // Email is the mandatory Admin/Driver login channel; a draft submitted before this requirement cannot be approved until the applicant resubmits with an email.
        if (!application.email) throw new AppError(422, 'EMAIL_REQUIRED', 'Pendaftaran ini belum memiliki email. Minta driver mengisi ulang formulir dengan email.');
        const [area] = await tx.select({ id: areas.id }).from(areas).where(and(eq(areas.id, input.area_id), eq(areas.status, 'ACTIVE'), isNull(areas.deletedAt)));
        if (!area) throw new AppError(422, 'AREA_INVALID', 'Area operasional tidak ditemukan atau tidak aktif.');

        const now = new Date();
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${application.whatsappNumber}))`);
        let [user] = await tx.select().from(users).where(and(eq(users.whatsappNumber, application.whatsappNumber), isNull(users.deletedAt))).for('update');
        if (user) {
          const [existing] = await tx.select({ id: drivers.id }).from(drivers).where(and(eq(drivers.userId, user.id), isNull(drivers.deletedAt)));
          if (existing) throw new AppError(409, 'DRIVER_ALREADY_EXISTS', 'Nomor ini sudah terdaftar sebagai driver.');
          if (!user.email) [user] = await tx.update(users).set({ email: application.email, updatedAt: now }).where(eq(users.id, user.id)).returning();
        } else {
          [user] = await tx.insert(users).values({ userType: 'DRIVER', displayName: application.fullName, whatsappNumber: application.whatsappNumber, email: application.email }).returning();
        }

        // Nama Stay doubles as the login username, so it must be unique (case-insensitive) among live drivers.
        if (input.username) {
          const [taken] = await tx.select({ id: drivers.id }).from(drivers).where(and(sql`lower(${drivers.username}) = lower(${input.username})`, isNull(drivers.deletedAt)));
          if (taken) throw new AppError(409, 'USERNAME_TAKEN', 'Nama Stay ini sudah dipakai driver lain.');
        }
        const driverCode = await nextDriverCode(tx, now);

        const [driver] = await tx.insert(drivers).values({
          userId: user!.id, driverCode, username: input.username ?? null, areaId: area.id, status: input.initial_status ?? 'ACTIVE', nik: application.nik, email: application.email, gender: application.gender, birthDate: application.birthDate,
          education: application.education, addressText: application.addressText, regionName: application.regionName, bankName: application.bankName, bankAccountNumber: application.bankAccountNumber,
        }).returning();
        await tx.insert(driverVehicles).values({ driverId: driver!.id, brandModel: application.vehicleBrandModel, plateNumber: application.plateNumber, manufactureYear: application.vehicleYear });
        const documents: { docType: string; fileAssetId: string; expiresOn: string | null }[] = [
          { docType: 'SELFIE', fileAssetId: application.selfieAssetId, expiresOn: null }, { docType: 'SIM', fileAssetId: application.simAssetId, expiresOn: application.simExpiresOn },
          { docType: 'STNK', fileAssetId: application.stnkAssetId, expiresOn: application.stnkExpiresOn }, { docType: 'VEHICLE_PHOTO', fileAssetId: application.vehiclePhotoAssetId, expiresOn: null },
          ...(application.ktpAssetId ? [{ docType: 'KTP', fileAssetId: application.ktpAssetId, expiresOn: null }] : []),
        ];
        await tx.insert(driverDocuments).values(documents.map((item) => ({ driverId: driver!.id, ...item })));
        await tx.update(fileAssets).set({ ownerType: 'DRIVER', ownerId: driver!.id }).where(and(eq(fileAssets.ownerType, 'DRIVER_APPLICATION'), eq(fileAssets.ownerId, application.id)));

        const [role] = await tx.select({ id: roles.id }).from(roles).where(and(eq(roles.code, 'DRIVER'), isNull(roles.deletedAt)));
        if (!role) throw new AppError(503, 'SERVICE_NOT_READY', 'Peran DRIVER belum tersedia. Jalankan seed RBAC.');
        await tx.insert(userRoles).values({ userId: user!.id, roleId: role.id, scopeType: 'SELF', scopeId: driver!.id, assignedBy: actor.user.id, reason: 'Pendaftaran driver disetujui', effectiveFrom: now });
        await tx.update(users).set({ permissionsVersion: randomUUID(), updatedAt: now }).where(eq(users.id, user!.id));

        await tx.update(driverApplications).set({ status: 'APPROVED', reviewedBy: actor.user.id, reviewedAt: now, reviewNote: input.note ?? null, driverId: driver!.id }).where(eq(driverApplications.id, application.id));
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'driver_application.approved', entityType: 'driver_application', entityId: application.id, before: { status: application.status }, after: { status: 'APPROVED', driver_id: driver!.id, driver_code: driverCode, driver_status: input.initial_status ?? 'ACTIVE' } });
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'role.assigned', entityType: 'user', entityId: user!.id, after: { role: 'DRIVER', scope: 'SELF', scope_id: driver!.id } });

        // Default sign-in (Owner, 8 Nov 2026): Nama Stay + a shared starting password, sent in the approval WhatsApp with the instruction to change it right after the first login.
        // An account that already has a password (e.g. an existing user) keeps it and is never overwritten.
        let passwordText = 'password lama Anda (yang sudah dibuat sebelumnya)';
        if (input.username) {
          const [hasPassword] = await tx.select({ userId: userPasswords.userId }).from(userPasswords).where(eq(userPasswords.userId, user!.id));
          if (!hasPassword) {
            await tx.insert(userPasswords).values({ userId: user!.id, passwordHash: await hashSecret(DEFAULT_DRIVER_PASSWORD), mustChange: true });
            passwordText = DEFAULT_DRIVER_PASSWORD;
            await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'auth.password.default_set', entityType: 'user', entityId: user!.id });
          }
        }
        await queueDriverNotice(tx, { driverId: driver!.id, template: 'DRIVER_APPROVED', dedupeKey: 'driver-approved:' + application.id, entityType: 'driver_application', entityId: application.id, values: { username: input.username ?? application.email, password: passwordText } });
        return { application_id: application.id, status: 'APPROVED', driver_id: driver!.id, driver_code: driverCode };
      });
    },

    async rejectApplication(principal: Principal, applicationId: string, input: { note: string }, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'drivers.applications.review');
        const [application] = await tx.select({ id: driverApplications.id, status: driverApplications.status }).from(driverApplications).where(eq(driverApplications.id, applicationId)).for('update');
        if (!application) throw new AppError(404, 'NOT_FOUND', 'Pendaftaran tidak ditemukan.');
        if (!OPEN_APPLICATION.includes(application.status)) throw new AppError(422, 'APPLICATION_INVALID_STATE', 'Pendaftaran ini sudah diproses.', { current_status: application.status });
        await tx.update(driverApplications).set({ status: 'REJECTED', reviewedBy: actor.user.id, reviewedAt: new Date(), reviewNote: input.note }).where(eq(driverApplications.id, applicationId));
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'driver_application.rejected', entityType: 'driver_application', entityId: applicationId, before: { status: application.status }, after: { status: 'REJECTED' } });
        return { application_id: applicationId, status: 'REJECTED' };
      });
    },

    /** Ops invites a PENDING (or re-invites an INTERVIEW) applicant: one click records the schedule and queues the WhatsApp invitation from the Owner-editable template. */
    async inviteToInterview(principal: Principal, applicationId: string, input: { scheduled_at: string; location: string }, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'drivers.applications.review');
        const [application] = await tx.select().from(driverApplications).where(eq(driverApplications.id, applicationId)).for('update');
        if (!application) throw new AppError(404, 'NOT_FOUND', 'Pendaftaran tidak ditemukan.');
        if (!OPEN_APPLICATION.includes(application.status)) throw new AppError(422, 'APPLICATION_INVALID_STATE', 'Pendaftaran ini sudah diproses.', { current_status: application.status });
        const scheduledAt = new Date(input.scheduled_at);
        if (scheduledAt.getTime() < Date.now() - 60_000) throw new AppError(422, 'INTERVIEW_IN_PAST', 'Jadwal interview harus di masa depan.');
        const now = new Date();
        // A re-invite keeps the applicant's personal link (the old WhatsApp message keeps working) but clears the old answer, reminder and attendance mark: the schedule may have changed.
        const token = application.interviewToken ?? randomBytes(32).toString('base64url');
        await tx.update(driverApplications).set({
          status: 'INTERVIEW', interviewAt: scheduledAt, interviewLocation: input.location, interviewInvitedAt: now, reviewedBy: actor.user.id, interviewToken: token,
          interviewResponse: null, interviewResponseNote: null, interviewRespondedAt: null, interviewReminderSentAt: null, interviewAttendance: null, interviewAttendanceMarkedAt: null, interviewAttendanceMarkedBy: null,
        }).where(eq(driverApplications.id, applicationId));
        const link = interviewConfirmLink(token);
        let body = await renderMessage(tx, 'DRIVER_INTERVIEW_INVITE', {
          nama: application.fullName, usaha: await businessName(tx), lokasi: input.location, link,
          hari: jakarta(scheduledAt, { weekday: 'long' }), tanggal: jakarta(scheduledAt, { day: 'numeric', month: 'long', year: 'numeric' }), jam: jakarta(scheduledAt, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).replace(':', '.'),
        });
        // An Owner-edited template saved before the link existed would drop it; the confirmation link must always reach the applicant.
        if (!body.includes(link)) body += '\nKonfirmasi kehadiran Anda di:\n' + link;
        await enqueueMessage(tx, { kind: 'DRIVER_INTERVIEW_INVITE', recipient: application.whatsappNumber, body, dedupeKey: 'driver-interview:' + applicationId + ':' + now.getTime(), entityType: 'driver_application', entityId: applicationId, ttlHours: 24 });
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'driver_application.interview_invited', entityType: 'driver_application', entityId: applicationId, before: { status: application.status }, after: { status: 'INTERVIEW', scheduled_at: scheduledAt.toISOString(), location: input.location } });
        return { application_id: applicationId, status: 'INTERVIEW', interview_at: scheduledAt };
      });
    },

    /** On interview day HRD / Ops records whether the applicant really came (Datang) or not (Tidak Datang). */
    async markInterviewAttendance(principal: Principal, applicationId: string, result: 'ARRIVED' | 'NO_SHOW', requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'drivers.applications.review');
        const [application] = await tx.select().from(driverApplications).where(eq(driverApplications.id, applicationId)).for('update');
        if (!application) throw new AppError(404, 'NOT_FOUND', 'Pendaftaran tidak ditemukan.');
        if (application.status !== 'INTERVIEW') throw new AppError(422, 'APPLICATION_INVALID_STATE', 'Pendaftar ini belum diundang interview.', { current_status: application.status });
        const now = new Date();
        await tx.update(driverApplications).set({ interviewAttendance: result, interviewAttendanceMarkedAt: now, interviewAttendanceMarkedBy: actor.user.id }).where(eq(driverApplications.id, applicationId));
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'driver_application.interview_attendance', entityType: 'driver_application', entityId: applicationId, before: { attendance: application.interviewAttendance }, after: { attendance: result } });
        return { application_id: applicationId, interview_attendance: result, marked_at: now };
      });
    },

    // ---- Driver directory --------------------------------------------------------------------
    async listDrivers(principal: Principal, query: { status?: 'ACTIVE' | 'TRAINING' | 'INACTIVE' | 'SUSPENDED' | 'BLACKLISTED' | undefined; q?: string | undefined; limit: number; cursor?: string | undefined }) {
      await authorize(db, principal.userId, principal.sessionId, 'drivers.read.all');
      const cursor = decodeCursor(query.cursor);
      const term = query.q ? '%' + query.q.replace(/[%_\\]/g, '\\$&') + '%' : null;
      const rows = await db.select({
        id: drivers.id, driver_code: drivers.driverCode, full_name: users.displayName, username: drivers.username, whatsapp_number: users.whatsappNumber, area_name: areas.name, status: drivers.status,
        verification_status: drivers.verificationStatus, bid_status: drivers.bidStatus, operational_state: drivers.currentOperationalState, joined_at: drivers.joinedAt,
        // Panel Ruang Driver (Cak Ed, 30 Des 2026): the admin sees who the auction reaches first.
        gacor: sql<boolean>`${drivers.gacorSince} is not null`, rating_summary: drivers.ratingSummary, active_orders: drivers.currentActiveOrderCount,
      }).from(drivers).innerJoin(users, eq(users.id, drivers.userId)).innerJoin(areas, eq(areas.id, drivers.areaId))
        .where(and(isNull(drivers.deletedAt), query.status ? eq(drivers.status, query.status) : undefined, term ? or(ilike(users.displayName, term), ilike(drivers.driverCode, term), ilike(drivers.username, term)) : undefined,
          cursor ? or(lt(drivers.joinedAt, new Date(cursor.t)), and(eq(drivers.joinedAt, new Date(cursor.t)), lt(drivers.id, cursor.id))) : undefined))
        .orderBy(desc(drivers.joinedAt), desc(drivers.id)).limit(query.limit + 1).offset(pageOffset(query));
      const filter = and(isNull(drivers.deletedAt), query.status ? eq(drivers.status, query.status) : undefined, term ? or(ilike(users.displayName, term), ilike(drivers.driverCode, term), ilike(drivers.username, term)) : undefined);
      const [count] = await db.select({ total: sql<number>`count(*)::int` }).from(drivers).innerJoin(users, eq(users.id, drivers.userId)).where(filter);
      // Tab counts follow the search but not the selected status, so every tab shows how many drivers it would list.
      const byStatus = await db.select({ status: drivers.status, total: sql<number>`count(*)::int` }).from(drivers).innerJoin(users, eq(users.id, drivers.userId))
        .where(and(isNull(drivers.deletedAt), term ? or(ilike(users.displayName, term), ilike(drivers.driverCode, term), ilike(drivers.username, term)) : undefined)).groupBy(drivers.status);
      const counts: Record<string, number> = { ACTIVE: 0, TRAINING: 0, INACTIVE: 0, SUSPENDED: 0, BLACKLISTED: 0, ALL: 0 };
      for (const row of byStatus) { counts[row.status] = row.total; counts.ALL = (counts.ALL ?? 0) + row.total; }
      return withStats(pageOf(rows, query.limit, (row) => ({ t: row.joined_at.toISOString(), id: row.id })), { total: count?.total ?? 0, counts });
    },

    async getDriver(principal: Principal, driverId: string) {
      await authorize(db, principal.userId, principal.sessionId, 'drivers.read.all');
      return profileOf(db, driverId);
    },

    async ownProfile(principal: Principal) {
      const userId = requireUser(principal);
      await authorize(db, userId, principal.sessionId, 'drivers.profile.read.own');
      const driver = await ownDriver(db, userId);
      return profileOf(db, driver.id);
    },

    // ---- Files -------------------------------------------------------------------------------
    /** Access follows the owner of the file, never the caller's claim about it. */
    async readFile(principal: Principal, fileId: string) {
      const userId = requireUser(principal);
      const context = await accessContext(db, userId, principal.sessionId);
      const [asset] = await db.select().from(fileAssets).where(and(eq(fileAssets.id, fileId), isNull(fileAssets.deletedAt)));
      if (!asset) throw new AppError(404, 'NOT_FOUND', 'File tidak ditemukan.');
      const has = (key: string) => context.permissionKeys.includes(key as never);
      let allowed = false;
      if (asset.ownerType === 'DRIVER_APPLICATION') allowed = has('drivers.applications.review');
      else if (asset.ownerType === 'STAFF_APPLICATION') allowed = has('staff.applications.review');
      else if (asset.ownerType === 'DRIVER' && asset.ownerId) {
        const [owner] = await db.select({ userId: drivers.userId }).from(drivers).where(eq(drivers.id, asset.ownerId));
        allowed = has('drivers.read.all') || has('drivers.applications.review') || owner?.userId === userId;
      }
      else if (asset.ownerType === 'ORDER' && asset.ownerId) {
        const [owner] = await db.select({ userId: drivers.userId }).from(orders).innerJoin(drivers, eq(drivers.id, orders.assignedDriverId)).where(eq(orders.id, asset.ownerId));
        // Mitra RS stop photos are stored under the partner order's id, so the driver who reported them is found there.
        const [partnerOwner] = owner ? [undefined] : await db.select({ userId: drivers.userId }).from(partnerOrders).innerJoin(drivers, eq(drivers.id, partnerOrders.driverId)).where(eq(partnerOrders.id, asset.ownerId));
        allowed = has('orders.read.all') || (owner ?? partnerOwner)?.userId === userId;
      } else if (asset.ownerType === 'DRIVER_ATTENDANCE' && asset.ownerId) {
        const [owner] = await db.select({ userId: drivers.userId }).from(driverAttendance).innerJoin(drivers, eq(drivers.id, driverAttendance.driverId)).where(eq(driverAttendance.id, asset.ownerId));
        allowed = has('drivers.attendance.read.all') || owner?.userId === userId;
      } else if (asset.ownerType === 'DRIVER_CHANGE' && asset.ownerId) {
        const [owner] = await db.select({ userId: drivers.userId }).from(driverChangeRequests).innerJoin(drivers, eq(drivers.id, driverChangeRequests.driverId)).where(eq(driverChangeRequests.id, asset.ownerId));
        allowed = has('drivers.changes.review') || owner?.userId === userId;
      } else if (asset.ownerType === 'TRANSFER_CLAIM' && asset.ownerId) {
        const [owner] = await db.select({ userId: drivers.userId }).from(transferClaims).innerJoin(drivers, eq(drivers.id, transferClaims.driverId)).where(eq(transferClaims.id, asset.ownerId));
        allowed = has('settlements.read.all') || owner?.userId === userId;
      } else if (asset.ownerType === 'OUTLET_SUBMISSION' && asset.ownerId) {
        const [owner] = await db.select({ userId: drivers.userId }).from(outletSubmissions).innerJoin(drivers, eq(drivers.id, outletSubmissions.driverId)).where(eq(outletSubmissions.id, asset.ownerId));
        allowed = has('catalog.manage') || owner?.userId === userId;
      } else if (asset.ownerType === 'DRIVER_DEPOSIT' && asset.ownerId) {
        const [owner] = await db.select({ userId: drivers.userId }).from(driverDeposits).innerJoin(drivers, eq(drivers.id, driverDeposits.driverId)).where(eq(driverDeposits.id, asset.ownerId));
        allowed = has('settlements.read.all') || owner?.userId === userId || (has(DUTY_PERMISSION) && await authorizeDepositRead(db, principal).then(() => true, () => false));
      } else if ((asset.ownerType === 'MERCHANT_BANNER' || asset.ownerType === 'MERCHANT_BANNER_PROOF') && asset.ownerId) {
        // ownerId here is the merchant's own id (set at upload time), not a submission id — both the banner
        // artwork and the payment proof are gated to catalog.manage (Admin review) or the owning Merchant.
        const [owner] = await db.select({ userId: merchants.ownerId }).from(merchants).where(eq(merchants.id, asset.ownerId));
        allowed = has('catalog.manage') || owner?.userId === userId;
      } else if (asset.ownerType === 'MERCHANT_VAT_PROOF') {
        // Tax proof attached to a merchant application; only Admin review (catalog.manage) opens it.
        allowed = has('catalog.manage');
      } else if (asset.ownerType === 'ANNOUNCEMENT') {
        // A broadcast picture is meant for every driver, so any driver account may read it (plus its Admin authors).
        const [ownDriver] = await db.select({ id: drivers.id }).from(drivers).where(and(eq(drivers.userId, userId), isNull(drivers.deletedAt)));
        allowed = has('notifications.manage') || Boolean(ownDriver);
      } else if (asset.ownerType === 'DRIVER_REFUND_REQUEST' && asset.ownerId) {
        // The refund payout proof Finance uploads when approving a driver's resign/balance refund (finance/refunds.ts).
        const [owner] = await db.select({ userId: drivers.userId }).from(driverRefundRequests).innerJoin(drivers, eq(drivers.id, driverRefundRequests.driverId)).where(eq(driverRefundRequests.id, asset.ownerId));
        allowed = has('settlements.read.all') || owner?.userId === userId;
      } else if (asset.ownerType === 'PAYROLL_SLIP' && asset.ownerId) {
        // The payroll payment proof (hr/payroll.ts); payrollSlips.userId is the staff member directly, not a driver.
        const [owner] = await db.select({ userId: payrollSlips.userId }).from(payrollSlips).where(eq(payrollSlips.id, asset.ownerId));
        allowed = has('payroll.manage') || owner?.userId === userId;
      } else if (asset.ownerType === 'STAFF_KASBON' && asset.ownerId) {
        const [owner] = await db.select({ userId: staffKasbons.userId }).from(staffKasbons).where(eq(staffKasbons.id, asset.ownerId));
        allowed = has('payroll.manage') || owner?.userId === userId;
      } else if (asset.ownerType === 'DRIVER_KASBON' && asset.ownerId) {
        const [owner] = await db.select({ userId: drivers.userId }).from(driverKasbons).innerJoin(drivers, eq(drivers.id, driverKasbons.driverId)).where(eq(driverKasbons.id, asset.ownerId));
        allowed = has('settlements.read.all') || owner?.userId === userId;
      } else if (asset.ownerType === 'STAFF_SHIFT_COMPLAINT' && asset.ownerId) {
        // Shift-complaint evidence/resolution photos (hr/attendance.ts): evidence is stored against the shift
        // report's own id, resolution against the complaint's id — try both to find the staff member whose shift it was.
        const [byReport] = await db.select({ userId: staffShiftReports.userId }).from(staffShiftReports).where(eq(staffShiftReports.id, asset.ownerId));
        const ownerUserId = byReport?.userId ?? (await db.select({ userId: staffShiftReports.userId }).from(staffShiftComplaints).innerJoin(staffShiftReports, eq(staffShiftReports.id, staffShiftComplaints.shiftReportId)).where(eq(staffShiftComplaints.id, asset.ownerId)))[0]?.userId;
        allowed = has('staff.attendance.read.all') || ownerUserId === userId;
      }
      if (!allowed) throw new AppError(404, 'NOT_FOUND', 'File tidak ditemukan.');
      return { bytes: await storage.read(asset.objectKey), mimeType: asset.mimeType };
    },
  };
}

async function profileOf(store: Database | Transaction, driverId: string) {
  const [row] = await store.select({
    id: drivers.id, driver_code: drivers.driverCode, full_name: users.displayName, username: drivers.username, whatsapp_number: users.whatsappNumber, email: drivers.email, area_id: areas.id, area_name: areas.name,
    status: drivers.status, verification_status: drivers.verificationStatus, bid_status: drivers.bidStatus, operational_state: drivers.currentOperationalState,
    active_order_count: drivers.currentActiveOrderCount, gender: drivers.gender, birth_date: drivers.birthDate, education: drivers.education, address_text: drivers.addressText,
    region_name: drivers.regionName, bpjstk_active: drivers.bpjstkActive, bpjstk_monthly_start: drivers.bpjstkMonthlyStart, dues_exempt: drivers.duesExempt, penalty_exempt: drivers.penaltyExempt, region_check_exempt: drivers.regionCheckExempt, bank_name: drivers.bankName, bank_account: drivers.bankAccountNumber, joined_at: drivers.joinedAt,
  }).from(drivers).innerJoin(users, eq(users.id, drivers.userId)).innerJoin(areas, eq(areas.id, drivers.areaId)).where(and(eq(drivers.id, driverId), isNull(drivers.deletedAt)));
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Driver tidak ditemukan.');
  const vehicles = await store.select({ id: driverVehicles.id, brand_model: driverVehicles.brandModel, plate_number: driverVehicles.plateNumber, manufacture_year: driverVehicles.manufactureYear }).from(driverVehicles).where(eq(driverVehicles.driverId, driverId));
  const documents = await store.select({ type: driverDocuments.docType, file_id: driverDocuments.fileAssetId, expires_on: driverDocuments.expiresOn, verification_status: driverDocuments.verificationStatus }).from(driverDocuments).where(eq(driverDocuments.driverId, driverId));
  const { bank_account, ...rest } = row;
  return { ...rest, bank_account_masked: maskAccount(bank_account), vehicles, documents };
}
