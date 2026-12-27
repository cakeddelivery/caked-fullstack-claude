import { randomUUID } from 'node:crypto';
import { driverKasbonRemaining } from '../finance/driver-kasbon.js';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { stripPhoneNoise } from '../../shared/phone-clean.js';
import { and, desc, eq, isNull, lt, ne, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { FileStorage } from '../../adapters/storage.js';
import type { Database, Transaction } from '../../db/client.js';
import { driverChangeRequests, driverDocuments, drivers, driverVehicles, fileAssets, roles, userPasswords, userRoles, users } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { withIdempotency } from '../../shared/idempotency.js';
import { decodeImageDataUrl } from '../../shared/images.js';
import { countByColumn, decodeCursor, pageOf, pageQuery, withStats, pageOffset } from '../../shared/pagination.js';
import { hashSecret, normalizeWhatsapp, safeHash } from '../../shared/security.js';
import { businessDate } from '../../shared/time.js';
import type { Principal } from '../auth/service.js';
import { queueDriverNotice } from '../notifications/triggers.js';
import { authorize } from '../rbac/policy.js';
import { requireOwnDriver } from './access.js';
import { applyBidStatus } from './operations.js';
import { isOperationalDriver } from './status.js';

const photo = z.string().min(64).max(900_000);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => !Number.isNaN(Date.parse(value + 'T00:00:00Z')), 'invalid date');
const text = (max: number, min = 1) => z.string().trim().min(min).max(max);

/** Everything a driver may ask to change. Identity fields (name, NIK, WhatsApp, birth date) are never self-service. */
export const changeRequestSchema = z.object({
  email: z.string().trim().email().max(160).optional(),
  education: text(60).optional(),
  address_text: text(500, 5).optional(),
  region_name: text(120, 2).optional(),
  bank_name: text(80, 2).optional(),
  bank_account_number: z.string().trim().regex(/^\d{5,30}$/).optional(),
  vehicle_brand_model: text(120, 2).optional(),
  plate_number: z.string().trim().toUpperCase().regex(/^[A-Z0-9 ]{3,12}$/).optional(),
  vehicle_year: z.number().int().min(1990).max(new Date().getUTCFullYear() + 1).optional(),
  selfie_photo: photo.optional(),
  sim_photo: photo.optional(),
  sim_expires_on: isoDate.optional(),
  stnk_photo: photo.optional(),
  stnk_expires_on: isoDate.optional(),
  vehicle_photo: photo.optional(),
}).strict().superRefine((value, context) => {
  const today = businessDate();
  if (Object.keys(value).length === 0) context.addIssue({ code: 'custom', path: ['email'], message: 'Tidak ada perubahan.' });
  if (Boolean(value.bank_name) !== Boolean(value.bank_account_number)) context.addIssue({ code: 'custom', path: ['bank_account_number'], message: 'Nama bank dan nomor rekening diisi bersamaan.' });
  if (value.sim_photo && !value.sim_expires_on) context.addIssue({ code: 'custom', path: ['sim_expires_on'], message: 'Isi masa berlaku SIM.' });
  if (value.stnk_photo && !value.stnk_expires_on) context.addIssue({ code: 'custom', path: ['stnk_expires_on'], message: 'Isi masa berlaku STNK.' });
  if (value.sim_expires_on && !value.sim_photo) context.addIssue({ code: 'custom', path: ['sim_photo'], message: 'Unggah foto SIM baru bersama masa berlakunya.' });
  if (value.stnk_expires_on && !value.stnk_photo) context.addIssue({ code: 'custom', path: ['stnk_photo'], message: 'Unggah foto STNK baru bersama masa berlakunya.' });
  if (value.sim_expires_on && value.sim_expires_on <= today) context.addIssue({ code: 'custom', path: ['sim_expires_on'], message: 'SIM sudah kedaluwarsa.' });
  if (value.stnk_expires_on && value.stnk_expires_on <= today) context.addIssue({ code: 'custom', path: ['stnk_expires_on'], message: 'STNK sudah kedaluwarsa.' });
});
export type ChangeRequestInput = z.infer<typeof changeRequestSchema>;

const listQuery = pageQuery.extend({ status: z.enum(['PENDING', 'APPROVED', 'REJECTED']).default('PENDING') });
const reviewSchema = z.object({ decision: z.enum(['APPROVE', 'REJECT']), note: text(500).optional() }).strict().refine((value) => value.decision === 'APPROVE' || (value.note?.length ?? 0) >= 3, { message: 'Alasan penolakan wajib diisi.', path: ['note'] });
const driverPatchSchema = z.object({ status: z.enum(['ACTIVE', 'TRAINING', 'INACTIVE', 'SUSPENDED', 'BLACKLISTED']).optional(), bpjstk_active: z.boolean().optional(), bpjstk_monthly_start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Tanggal mulai BPJSTK bulanan harus berformat YYYY-MM-DD.').nullable().optional(), username: z.string().trim().regex(/^[A-Za-z0-9_.]{3,30}$/, 'Nama Stay 3-30 karakter: huruf, angka, titik, atau garis bawah.').nullable().optional(), reason: text(300, 3) }).strict().refine((value) => value.status !== undefined || value.bpjstk_active !== undefined || value.bpjstk_monthly_start !== undefined || value.username !== undefined, { message: 'Tidak ada perubahan.', path: ['status'] })
  .refine((value) => !(value.bpjstk_active && value.bpjstk_monthly_start), { message: 'BPJSTK harian dan bulanan tidak bisa dipilih bersamaan.', path: ['bpjstk_monthly_start'] });

/** Owner and Admin OPS may correct every data column of an active driver (Cak Ed, 16 Nov 2026). Saldo, status, ratings and documents' photos stay with their own flows. */
export const driverEditSchema = z.object({
  full_name: text(120, 2).optional(),
  whatsapp_number: z.string().transform(stripPhoneNoise).pipe(z.string().regex(/^(\+?62|0)\d{8,13}$/, 'Nomor WhatsApp tidak valid.')).optional(),
  email: z.string().trim().email().max(160).nullable().optional(),
  nik: z.string().regex(/^\d{16}$/, 'NIK terdiri dari 16 digit').optional(),
  gender: z.enum(['L', 'P']).optional(),
  birth_date: isoDate.optional(),
  education: text(60).optional(),
  address_text: text(500, 5).optional(),
  region_name: text(120, 2).optional(),
  bank_name: text(80, 2).nullable().optional(),
  bank_account_number: z.string().trim().regex(/^\d{5,30}$/).nullable().optional(),
  vehicle_brand_model: text(120, 2).optional(),
  plate_number: z.string().trim().toUpperCase().regex(/^[A-Z0-9 ]{3,12}$/).optional(),
  vehicle_year: z.number().int().min(1990).max(new Date().getUTCFullYear() + 1).optional(),
  sim_expires_on: isoDate.optional(),
  stnk_expires_on: isoDate.optional(),
  reason: text(300, 3),
}).strict().superRefine((value, context) => {
  if (Object.keys(value).filter((key) => key !== 'reason').length === 0) context.addIssue({ code: 'custom', path: ['full_name'], message: 'Tidak ada perubahan.' });
  if ((value.bank_name === undefined) !== (value.bank_account_number === undefined) || (value.bank_name === null) !== (value.bank_account_number === null)) context.addIssue({ code: 'custom', path: ['bank_account_number'], message: 'Nama bank dan nomor rekening diisi bersamaan.' });
});
export type DriverEditInput = z.infer<typeof driverEditSchema>;

type DocType = 'SELFIE' | 'SIM' | 'STNK' | 'VEHICLE_PHOTO';
type StoredChanges = {
  profile?: Record<string, string>;
  bank?: { bank_name: string; bank_account_number: string };
  vehicle?: { brand_model?: string; plate_number?: string; manufacture_year?: number };
  documents?: { type: DocType; file_id: string; expires_on?: string }[];
};

const CATEGORY_LABEL: Record<string, string> = { PROFILE: 'Data pribadi', BANK: 'Rekening', VEHICLE: 'Kendaraan', DOCUMENT: 'Dokumen' };

export function createDriverChangeService(db: Database, storage: FileStorage) {
  async function snapshot(store: Database | Transaction, driverId: string) {
    const [driver] = await store.select().from(drivers).where(eq(drivers.id, driverId));
    const [vehicle] = await store.select().from(driverVehicles).where(eq(driverVehicles.driverId, driverId)).limit(1);
    const documents = await store.select({ type: driverDocuments.docType, file_id: driverDocuments.fileAssetId, expires_on: driverDocuments.expiresOn }).from(driverDocuments).where(eq(driverDocuments.driverId, driverId));
    return {
      profile: { email: driver?.email ?? null, education: driver?.education ?? null, address_text: driver?.addressText ?? null, region_name: driver?.regionName ?? null },
      bank: { bank_name: driver?.bankName ?? null, bank_account_number: driver?.bankAccountNumber ? '••••' + driver.bankAccountNumber.slice(-4) : null },
      vehicle: vehicle ? { brand_model: vehicle.brandModel, plate_number: vehicle.plateNumber, manufacture_year: vehicle.manufactureYear } : null,
      documents,
    };
  }

  const view = (row: typeof driverChangeRequests.$inferSelect, reveal = false) => ({
    id: row.id, status: row.status, categories: row.categories.split(',').map((code) => ({ code, label: CATEGORY_LABEL[code] ?? code })), changes: reveal ? (row.changes as StoredChanges) : maskBank(row.changes as StoredChanges), before: row.before,
    submitted_at: row.submittedAt, reviewed_at: row.reviewedAt, review_note: row.reviewNote,
  });
  function maskBank(changes: StoredChanges) {
    return changes.bank ? { ...changes, bank: { bank_name: changes.bank.bank_name, bank_account_number: '••••' + changes.bank.bank_account_number.slice(-4) } } : changes;
  }

  // Split in two (perf audit, 13 Okt 2026): up to 4 photos (selfie/SIM/STNK/vehicle) could upload serially
  // inside one transaction that already holds for('update') on the driver row — uploadChangePhoto() runs
  // concurrently for all of them BEFORE the transaction opens; insertChangePhoto() only records the file_assets
  // row once inside it.
  async function uploadChangePhoto(data: string, label: string) {
    const image = decodeImageDataUrl(data, label);
    const stored = await storage.put(image.bytes, image.extension, 'driver-changes');
    return { objectKey: stored.objectKey, mimeType: image.mimeType, sizeBytes: stored.sizeBytes, checksum: stored.checksum };
  }
  async function insertChangePhoto(tx: Transaction, uploaded: Awaited<ReturnType<typeof uploadChangePhoto>>, ownerId: string, uploadedBy: string): Promise<string> {
    const [asset] = await tx.insert(fileAssets).values({ ...uploaded, ownerType: 'DRIVER_CHANGE', ownerId, uploadedBy }).returning({ id: fileAssets.id });
    return asset!.id;
  }

  return {
    // ---- Driver ---------------------------------------------------------------------------------
    async submit(principal: Principal, input: ChangeRequestInput, requestId: string) {
      const { actor, driver } = await requireOwnDriver(db, principal, 'drivers.changes.submit.own');
      if (!isOperationalDriver(driver.status)) throw new AppError(403, 'DRIVER_NOT_ACTIVE', 'Perubahan data hanya untuk akun driver yang aktif.');
      const docsInput: [DocType, string | undefined, string | undefined][] = [['SELFIE', input.selfie_photo, undefined], ['SIM', input.sim_photo, input.sim_expires_on], ['STNK', input.stnk_photo, input.stnk_expires_on], ['VEHICLE_PHOTO', input.vehicle_photo, undefined]];
      const uploadedDocs = await Promise.all(docsInput.map(async ([type, data, expires]) => (data ? { type, expires, uploaded: await uploadChangePhoto(data, type.toLowerCase()) } : null)));
      return db.transaction(async (tx) => {
        await tx.select({ id: drivers.id }).from(drivers).where(eq(drivers.id, driver.id)).for('update');
        const [pending] = await tx.select({ id: driverChangeRequests.id }).from(driverChangeRequests).where(and(eq(driverChangeRequests.driverId, driver.id), eq(driverChangeRequests.status, 'PENDING')));
        if (pending) throw new AppError(409, 'CHANGE_REQUEST_PENDING', 'Masih ada permintaan perubahan yang menunggu verifikasi admin.');
        const id = randomUUID();
        const changes: StoredChanges = {};
        const categories: string[] = [];
        const profile: Record<string, string> = {};
        for (const key of ['email', 'education', 'address_text', 'region_name'] as const) if (input[key] !== undefined) profile[key] = input[key];
        if (Object.keys(profile).length) { changes.profile = profile; categories.push('PROFILE'); }
        if (input.bank_name && input.bank_account_number) { changes.bank = { bank_name: input.bank_name, bank_account_number: input.bank_account_number }; categories.push('BANK'); }
        const vehicle: NonNullable<StoredChanges['vehicle']> = {};
        if (input.vehicle_brand_model) vehicle.brand_model = input.vehicle_brand_model;
        if (input.plate_number) vehicle.plate_number = input.plate_number;
        if (input.vehicle_year) vehicle.manufacture_year = input.vehicle_year;
        if (Object.keys(vehicle).length) {
          // A driver without a vehicle record must provide both the model and the plate, otherwise approval could not create one.
          const [existingVehicle] = await tx.select({ id: driverVehicles.id }).from(driverVehicles).where(eq(driverVehicles.driverId, driver.id)).limit(1);
          if (!existingVehicle && !(vehicle.brand_model && vehicle.plate_number)) throw new AppError(400, 'VALIDATION_ERROR', 'Isi merk/tipe dan nomor plat motor bersamaan.', [{ field: vehicle.brand_model ? 'plate_number' : 'vehicle_brand_model', code: 'too_small' }]);
          changes.vehicle = vehicle;
          categories.push('VEHICLE');
        }
        const documents: NonNullable<StoredChanges['documents']> = [];
        for (const doc of uploadedDocs) {
          if (!doc) continue;
          documents.push({ type: doc.type, file_id: await insertChangePhoto(tx, doc.uploaded, id, actor.user.id), ...(doc.expires ? { expires_on: doc.expires } : {}) });
        }
        if (documents.length) { changes.documents = documents; categories.push('DOCUMENT'); }
        const before = await snapshot(tx, driver.id);
        const [created] = await tx.insert(driverChangeRequests).values({ id, driverId: driver.id, categories: categories.join(','), changes, before }).returning();
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'driver.change_requested', entityType: 'driver_change_request', entityId: id, after: { categories } });
        return view(created!);
      });
    },

    async ownList(principal: Principal, query: { limit: number; cursor?: string | undefined }) {
      const { driver } = await requireOwnDriver(db, principal, 'drivers.changes.submit.own');
      const cursor = decodeCursor(query.cursor);
      const rows = await db.select().from(driverChangeRequests).where(and(eq(driverChangeRequests.driverId, driver.id), cursor ? or(lt(driverChangeRequests.submittedAt, new Date(cursor.t)), and(eq(driverChangeRequests.submittedAt, new Date(cursor.t)), lt(driverChangeRequests.id, cursor.id))) : undefined))
        .orderBy(desc(driverChangeRequests.submittedAt), desc(driverChangeRequests.id)).limit(query.limit + 1).offset(pageOffset(query));
      return pageOf(rows.map((row) => view(row)), query.limit, (row) => ({ t: row.submitted_at.toISOString(), id: row.id }));
    },

    // ---- Admin ----------------------------------------------------------------------------------
    async list(principal: Principal, query: { status: 'PENDING' | 'APPROVED' | 'REJECTED'; limit: number; cursor?: string | undefined }) {
      await authorize(db, principal.userId, principal.sessionId, 'drivers.changes.review');
      const cursor = decodeCursor(query.cursor);
      const rows = await db.select({ row: driverChangeRequests, driver_code: drivers.driverCode, full_name: users.displayName }).from(driverChangeRequests)
        .innerJoin(drivers, eq(drivers.id, driverChangeRequests.driverId)).innerJoin(users, eq(users.id, drivers.userId))
        .where(and(eq(driverChangeRequests.status, query.status), cursor ? or(lt(driverChangeRequests.submittedAt, new Date(cursor.t)), and(eq(driverChangeRequests.submittedAt, new Date(cursor.t)), lt(driverChangeRequests.id, cursor.id))) : undefined))
        .orderBy(desc(driverChangeRequests.submittedAt), desc(driverChangeRequests.id)).limit(query.limit + 1).offset(pageOffset(query));
      return withStats(pageOf(rows.map((item) => ({ ...view(item.row, true), driver_id: item.row.driverId, driver_code: item.driver_code, full_name: item.full_name })), query.limit, (row) => ({ t: row.submitted_at.toISOString(), id: row.id })), { counts: await countByColumn(db, driverChangeRequests, driverChangeRequests.status) });
    },

    async detail(principal: Principal, requestId: string) {
      await authorize(db, principal.userId, principal.sessionId, 'drivers.changes.review');
      const [item] = await db.select({ row: driverChangeRequests, driver_code: drivers.driverCode, full_name: users.displayName }).from(driverChangeRequests)
        .innerJoin(drivers, eq(drivers.id, driverChangeRequests.driverId)).innerJoin(users, eq(users.id, drivers.userId)).where(eq(driverChangeRequests.id, requestId));
      if (!item) throw new AppError(404, 'NOT_FOUND', 'Permintaan tidak ditemukan.');
      return { ...view(item.row, true), driver_id: item.row.driverId, driver_code: item.driver_code, full_name: item.full_name };
    },

    async review(principal: Principal, changeId: string, input: { decision: 'APPROVE' | 'REJECT'; note?: string | undefined }, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'drivers.changes.review');
        const [row] = await tx.select().from(driverChangeRequests).where(eq(driverChangeRequests.id, changeId)).for('update');
        if (!row) throw new AppError(404, 'NOT_FOUND', 'Permintaan tidak ditemukan.');
        if (row.status !== 'PENDING') throw new AppError(409, 'CHANGE_ALREADY_REVIEWED', 'Permintaan ini sudah diproses.', { status: row.status });
        const now = new Date();
        if (input.decision === 'APPROVE') {
          const changes = row.changes as StoredChanges;
          const patch: Partial<typeof drivers.$inferInsert> = { updatedAt: now };
          if (changes.profile?.email !== undefined) patch.email = changes.profile.email;
          if (changes.profile?.education !== undefined) patch.education = changes.profile.education;
          if (changes.profile?.address_text !== undefined) patch.addressText = changes.profile.address_text;
          if (changes.profile?.region_name !== undefined) patch.regionName = changes.profile.region_name;
          if (changes.bank) { patch.bankName = changes.bank.bank_name; patch.bankAccountNumber = changes.bank.bank_account_number; }
          await tx.update(drivers).set(patch).where(eq(drivers.id, row.driverId));
          if (changes.vehicle) {
            const [existing] = await tx.select().from(driverVehicles).where(eq(driverVehicles.driverId, row.driverId)).limit(1);
            const values = { ...(changes.vehicle.brand_model ? { brandModel: changes.vehicle.brand_model } : {}), ...(changes.vehicle.plate_number ? { plateNumber: changes.vehicle.plate_number } : {}), ...(changes.vehicle.manufacture_year ? { manufactureYear: changes.vehicle.manufacture_year } : {}) };
            if (existing) await tx.update(driverVehicles).set({ ...values, updatedAt: now }).where(eq(driverVehicles.id, existing.id));
            else if (changes.vehicle.brand_model && changes.vehicle.plate_number) await tx.insert(driverVehicles).values({ driverId: row.driverId, brandModel: changes.vehicle.brand_model, plateNumber: changes.vehicle.plate_number, ...(changes.vehicle.manufacture_year ? { manufactureYear: changes.vehicle.manufacture_year } : {}) });
          }
          for (const doc of changes.documents ?? []) {
            const [existing] = await tx.select().from(driverDocuments).where(and(eq(driverDocuments.driverId, row.driverId), eq(driverDocuments.docType, doc.type)));
            if (existing) await tx.update(driverDocuments).set({ fileAssetId: doc.file_id, expiresOn: doc.expires_on ?? existing.expiresOn, verificationStatus: 'VERIFIED' }).where(eq(driverDocuments.id, existing.id));
            else await tx.insert(driverDocuments).values({ driverId: row.driverId, docType: doc.type, fileAssetId: doc.file_id, expiresOn: doc.expires_on ?? null });
          }
        }
        const [updated] = await tx.update(driverChangeRequests).set({ status: input.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED', reviewedBy: actor.user.id, reviewedAt: now, reviewNote: input.note ?? null }).where(eq(driverChangeRequests.id, row.id)).returning();
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: input.decision === 'APPROVE' ? 'driver.change_approved' : 'driver.change_rejected', entityType: 'driver_change_request', entityId: row.id, before: { status: 'PENDING' }, after: { status: updated!.status, categories: row.categories } });
        return view(updated!);
      });
    },

    /** Account status and BPJSTK enrolment. Suspending also ends the shift so a blocked driver cannot stay ON BID. */
    async manageDriver(principal: Principal, driverId: string, input: { status?: 'ACTIVE' | 'TRAINING' | 'INACTIVE' | 'SUSPENDED' | 'BLACKLISTED' | undefined; bpjstk_active?: boolean | undefined; bpjstk_monthly_start?: string | null | undefined; username?: string | null | undefined; reason: string }, requestId: string) {
      // Elevated (fresh Google re-login) when actually suspending/deactivating — cuts the driver's income and
      // force-ends their shift, comparable impact to the money-moving actions that already require it
      // (settlements.adjust, reviewDeposit, claims.review, refunds.review). Reactivating (status: ACTIVE) and a
      // bare BPJSTK toggle stay non-elevated — AGENTS.md §7.4 lists this as something AI must never do
      // unilaterally; a human Ops Admin previously had no equivalent gate at all (security audit, 13 Okt 2026).
      const elevated = input.status === 'SUSPENDED' || input.status === 'INACTIVE' || input.status === 'BLACKLISTED';
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'drivers.manage', elevated);
        const [driver] = await tx.select().from(drivers).where(and(eq(drivers.id, driverId), isNull(drivers.deletedAt))).for('update');
        if (!driver) throw new AppError(404, 'NOT_FOUND', 'Driver tidak ditemukan.');
        if (input.status && input.status !== 'ACTIVE' && driver.currentActiveOrderCount > 0) throw new AppError(422, 'DRIVER_HAS_ACTIVE_ORDERS', 'Selesaikan atau batalkan order aktif driver sebelum menonaktifkan akun.', { active_orders: driver.currentActiveOrderCount });
        // Owner, 12 Nov 2026: a minus saldo is an arrears that must be paid (top-up) before the driver resigns or becomes active again.
        if (driver.status === 'BLACKLISTED' && input.status && input.status !== 'BLACKLISTED') throw new AppError(422, 'DRIVER_BLACKLISTED', 'Driver ini di-blacklist dan tidak dapat diaktifkan kembali lewat menu ini.');
        const leaving = input.status === 'INACTIVE';
        const returning = (input.status === 'ACTIVE' || input.status === 'TRAINING') && (driver.status === 'INACTIVE' || driver.status === 'SUSPENDED');
        if ((leaving || returning) && driver.balanceAmount < 0) throw new AppError(422, 'DRIVER_HAS_ARREARS', 'Saldo driver minus Rp' + Math.abs(driver.balanceAmount).toLocaleString('id-ID') + '. Tunggakan wajib dilunasi (top-up terverifikasi) sebelum driver ' + (leaving ? 'di-resign atau dinonaktifkan.' : 'diaktifkan kembali.'), { balance: driver.balanceAmount });
        if (leaving && await driverKasbonRemaining(tx, driverId) > 0) throw new AppError(422, 'KASBON_UNPAID', 'Driver masih punya kasbon yang belum lunas.');
        const patch: Partial<typeof drivers.$inferInsert> = { updatedAt: new Date() };
        if (input.status) patch.status = input.status;
        if (input.bpjstk_active !== undefined) patch.bpjstkActive = input.bpjstk_active;
        // Cak Ed, 23 Nov 2026: BPJSTK is either daily, monthly (with a start date) or off, never two at once.
        if (input.bpjstk_monthly_start !== undefined) {
          if (input.bpjstk_monthly_start && Number.isNaN(new Date(input.bpjstk_monthly_start + 'T00:00:00Z').getTime())) throw new AppError(422, 'VALIDATION_FAILED', 'Tanggal mulai BPJSTK bulanan tidak valid.');
          patch.bpjstkMonthlyStart = input.bpjstk_monthly_start;
          if (input.bpjstk_monthly_start) patch.bpjstkActive = false;
        }
        if (input.bpjstk_active) patch.bpjstkMonthlyStart = null;
        // Nama Stay doubles as the driver's login username, so it must be unique (case-insensitive) among live drivers.
        if (input.username !== undefined && input.username !== driver.username) {
          if (input.username) {
            const [taken] = await tx.select({ id: drivers.id }).from(drivers).where(and(sql`lower(${drivers.username}) = lower(${input.username})`, isNull(drivers.deletedAt), ne(drivers.id, driverId)));
            if (taken) throw new AppError(409, 'USERNAME_TAKEN', 'Nama Stay ini sudah dipakai driver lain.');
          }
          patch.username = input.username;
        }
        const [updated] = await tx.update(drivers).set(patch).where(eq(drivers.id, driverId)).returning();
        // A driver added by the spreadsheet import as Resign has no login (no DRIVER role, no password). Switching such a driver back to
        // Aktif/Training connects the account: role, default password (must change at first login) and the credentials WhatsApp, like an approval.
        if ((input.status === 'ACTIVE' || input.status === 'TRAINING') && driver.status !== input.status) {
          const [hasRole] = await tx.select({ id: userRoles.id }).from(userRoles).innerJoin(roles, eq(roles.id, userRoles.roleId)).where(and(eq(userRoles.userId, driver.userId), eq(roles.code, 'DRIVER'), isNull(userRoles.revokedAt))).limit(1);
          if (!hasRole) {
            if (!updated!.username) throw new AppError(422, 'USERNAME_REQUIRED', 'Isi Nama Stay dulu (jadi username login) sebelum mengaktifkan driver ini.');
            const [role] = await tx.select({ id: roles.id }).from(roles).where(and(eq(roles.code, 'DRIVER'), isNull(roles.deletedAt)));
            if (!role) throw new AppError(503, 'SERVICE_NOT_READY', 'Peran DRIVER belum tersedia. Jalankan seed RBAC.');
            const now = new Date();
            await tx.insert(userRoles).values({ userId: driver.userId, roleId: role.id, scopeType: 'SELF', scopeId: driver.id, assignedBy: actor.user.id, reason: 'Akun driver diaktifkan kembali', effectiveFrom: now });
            await tx.update(users).set({ status: 'ACTIVE', permissionsVersion: randomUUID(), updatedAt: now }).where(eq(users.id, driver.userId));
            let passwordText = 'password lama Anda (yang sudah dibuat sebelumnya)';
            const [hasPassword] = await tx.select({ userId: userPasswords.userId }).from(userPasswords).where(eq(userPasswords.userId, driver.userId));
            if (!hasPassword) {
              await tx.insert(userPasswords).values({ userId: driver.userId, passwordHash: await hashSecret('cakeddelivery'), mustChange: true });
              passwordText = 'cakeddelivery';
              await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'auth.password.default_set', entityType: 'user', entityId: driver.userId });
            }
            await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'role.assigned', entityType: 'user', entityId: driver.userId, after: { role: 'DRIVER', scope: 'SELF', scope_id: driver.id } });
            await queueDriverNotice(tx, { driverId: driver.id, template: 'DRIVER_APPROVED', dedupeKey: 'driver-reactivated:' + driver.id + ':' + now.getTime(), entityType: 'driver', entityId: driver.id, values: { username: updated!.username, password: passwordText } });
          }
        }
        if (input.status && input.status !== 'ACTIVE' && driver.bidStatus !== 'OFF_BID') await applyBidStatus(tx, driverId, 'OFF_BID', { source: 'ADMIN', actorId: actor.user.id, requestId, reason: 'Akun ' + input.status + ': ' + input.reason });
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'driver.managed', entityType: 'driver', entityId: driverId, before: { status: driver.status, bpjstk_active: driver.bpjstkActive, bpjstk_monthly_start: driver.bpjstkMonthlyStart, username: driver.username }, after: { status: updated!.status, bpjstk_active: updated!.bpjstkActive, bpjstk_monthly_start: updated!.bpjstkMonthlyStart, username: updated!.username, reason: input.reason } });
        return { id: updated!.id, status: updated!.status, bpjstk_active: updated!.bpjstkActive, bpjstk_monthly_start: updated!.bpjstkMonthlyStart, username: updated!.username };
      });
    },

    /** Ubah Data Driver (Cak Ed, 16 Nov 2026): Owner and Admin OPS correct any data column of an active driver. Every change is logged with before and after (bank number masked). */
    async editDriver(principal: Principal, driverId: string, input: DriverEditInput, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'drivers.manage');
        if (!actor.roleCodes.some((code) => code === 'OWNER' || code === 'OPS_ADMIN')) throw new AppError(403, 'FORBIDDEN', 'Hanya Owner dan Admin Ops yang dapat mengubah data driver.');
        const [driver] = await tx.select().from(drivers).where(and(eq(drivers.id, driverId), isNull(drivers.deletedAt))).for('update');
        if (!driver) throw new AppError(404, 'NOT_FOUND', 'Driver tidak ditemukan.');
        if (!isOperationalDriver(driver.status)) throw new AppError(422, 'DRIVER_NOT_ACTIVE', 'Data hanya dapat diubah untuk driver yang aktif.');
        const [user] = await tx.select().from(users).where(eq(users.id, driver.userId)).for('update');
        const [vehicle] = await tx.select().from(driverVehicles).where(eq(driverVehicles.driverId, driverId)).limit(1);
        const docs = await tx.select().from(driverDocuments).where(eq(driverDocuments.driverId, driverId));
        const now = new Date();
        const before: Record<string, unknown> = {};
        const after: Record<string, unknown> = {};
        const note = (key: string, was: unknown, next: unknown, mask = false) => { if (was === next) return; before[key] = mask && typeof was === 'string' ? '••••' + was.slice(-4) : was ?? null; after[key] = mask && typeof next === 'string' ? '••••' + next.slice(-4) : next; };
        const patch: Partial<typeof drivers.$inferInsert> = { updatedAt: now };
        const userPatch: Partial<typeof users.$inferInsert> = {};
        if (input.full_name !== undefined) { userPatch.displayName = input.full_name; note('full_name', user!.displayName, input.full_name); }
        if (input.whatsapp_number !== undefined) {
          const number = normalizeWhatsapp(input.whatsapp_number);
          if (number !== user!.whatsappNumber) {
            const [taken] = await tx.select({ id: users.id }).from(users).where(and(eq(users.whatsappNumber, number), isNull(users.deletedAt), ne(users.id, user!.id)));
            if (taken) throw new AppError(409, 'WHATSAPP_TAKEN', 'Nomor WhatsApp ini sudah dipakai akun lain.', [{ field: 'whatsapp_number', code: 'duplicate' }]);
            userPatch.whatsappNumber = number; note('whatsapp_number', user!.whatsappNumber, number);
          }
        }
        if (input.email !== undefined) { patch.email = input.email; userPatch.email = input.email; note('email', driver.email, input.email); }
        if (input.nik !== undefined && input.nik !== driver.nik) {
          const [taken] = await tx.select({ id: drivers.id }).from(drivers).where(and(eq(drivers.nik, input.nik), isNull(drivers.deletedAt), ne(drivers.id, driverId)));
          if (taken) throw new AppError(409, 'NIK_TAKEN', 'NIK ini sudah terdaftar pada driver lain.', [{ field: 'nik', code: 'duplicate' }]);
          patch.nik = input.nik; note('nik', driver.nik, input.nik, true);
        }
        if (input.gender !== undefined) { patch.gender = input.gender; note('gender', driver.gender, input.gender); }
        if (input.birth_date !== undefined) { patch.birthDate = input.birth_date; note('birth_date', driver.birthDate, input.birth_date); }
        if (input.education !== undefined) { patch.education = input.education; note('education', driver.education, input.education); }
        if (input.address_text !== undefined) { patch.addressText = input.address_text; note('address_text', driver.addressText, input.address_text); }
        if (input.region_name !== undefined) { patch.regionName = input.region_name; note('region_name', driver.regionName, input.region_name); }
        if (input.bank_name !== undefined) { patch.bankName = input.bank_name; patch.bankAccountNumber = input.bank_account_number ?? null; note('bank_name', driver.bankName, input.bank_name); note('bank_account_number', driver.bankAccountNumber, input.bank_account_number ?? null, true); }
        if (Object.keys(userPatch).length) await tx.update(users).set({ ...userPatch, updatedAt: now }).where(eq(users.id, user!.id));
        await tx.update(drivers).set(patch).where(eq(drivers.id, driverId));
        if (input.vehicle_brand_model !== undefined || input.plate_number !== undefined || input.vehicle_year !== undefined) {
          if (vehicle) {
            await tx.update(driverVehicles).set({ ...(input.vehicle_brand_model !== undefined ? { brandModel: input.vehicle_brand_model } : {}), ...(input.plate_number !== undefined ? { plateNumber: input.plate_number } : {}), ...(input.vehicle_year !== undefined ? { manufactureYear: input.vehicle_year } : {}), updatedAt: now }).where(eq(driverVehicles.id, vehicle.id));
          } else if (input.vehicle_brand_model !== undefined && input.plate_number !== undefined) {
            await tx.insert(driverVehicles).values({ driverId, brandModel: input.vehicle_brand_model, plateNumber: input.plate_number, manufactureYear: input.vehicle_year ?? null });
          } else throw new AppError(422, 'VEHICLE_INCOMPLETE', 'Driver ini belum punya data kendaraan: isi merek/model dan plat sekaligus.', [{ field: 'plate_number', code: 'required' }]);
          if (input.vehicle_brand_model !== undefined) note('vehicle_brand_model', vehicle?.brandModel ?? null, input.vehicle_brand_model);
          if (input.plate_number !== undefined) note('plate_number', vehicle?.plateNumber ?? null, input.plate_number);
          if (input.vehicle_year !== undefined) note('vehicle_year', vehicle?.manufactureYear ?? null, input.vehicle_year);
        }
        for (const [type, key, next] of [['SIM', 'sim_expires_on', input.sim_expires_on], ['STNK', 'stnk_expires_on', input.stnk_expires_on]] as const) {
          if (next === undefined) continue;
          const doc = docs.find((row) => row.docType === type);
          if (!doc) throw new AppError(422, 'DOCUMENT_MISSING', 'Dokumen ' + type + ' belum ada: unggah lewat pengajuan perubahan driver.', [{ field: key, code: 'required' }]);
          await tx.update(driverDocuments).set({ expiresOn: next }).where(eq(driverDocuments.id, doc.id));
          note(key, doc.expiresOn, next);
        }
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'driver.profile_edited', entityType: 'driver', entityId: driverId, before, after: { ...after, reason: input.reason } });
        return { id: driverId, changed: Object.keys(after) };
      });
    },
  };
}

type Authenticate = (request: FastifyRequest) => Promise<Principal>;

export function registerDriverChangeRoutes(app: FastifyInstance, db: Database, storage: FileStorage, authenticate: Authenticate) {
  const service = createDriverChangeService(db, storage);
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  const paged = (request: FastifyRequest, result: { data: unknown; page: unknown }) => ({ data: result.data, meta: { request_id: request.id, page: result.page } });
  const id = (params: unknown, name: string): string => z.object({ [name]: z.string().uuid() }).parse(params)[name]!;

  app.post('/api/v1/driver/profile-changes', { bodyLimit: 4_500_000 }, async (request, reply) => {
    const principal = await authenticate(request);
    const input = changeRequestSchema.parse(request.body);
    const key = typeof request.headers['idempotency-key'] === 'string' ? request.headers['idempotency-key'] : undefined;
    const result = await withIdempotency(db, { actorKey: principal.userId ?? principal.sessionId, path: '/driver/profile-changes', key, payload: safeHash(JSON.stringify(input)) }, async () => ({ status: 201, body: envelope(request, await service.submit(principal, input, request.id)) }));
    if (result.replayed) reply.header('idempotent-replayed', 'true');
    return reply.code(result.status).send(result.body);
  });
  app.get('/api/v1/driver/profile-changes', async (request) => paged(request, await service.ownList(await authenticate(request), pageQuery.parse(request.query))));

  app.get('/api/v1/admin/driver-changes', async (request) => paged(request, await service.list(await authenticate(request), listQuery.parse(request.query))));
  app.get('/api/v1/admin/driver-changes/:change_id', async (request) => envelope(request, await service.detail(await authenticate(request), id(request.params, 'change_id'))));
  app.post('/api/v1/admin/driver-changes/:change_id/review', async (request) => envelope(request, await service.review(await authenticate(request), id(request.params, 'change_id'), reviewSchema.parse(request.body), request.id)));
  app.patch('/api/v1/admin/drivers/:driver_id/profile', async (request) => envelope(request, await service.editDriver(await authenticate(request), id(request.params, 'driver_id'), driverEditSchema.parse(request.body), request.id)));
  app.patch('/api/v1/admin/drivers/:driver_id', async (request) => envelope(request, await service.manageDriver(await authenticate(request), id(request.params, 'driver_id'), driverPatchSchema.parse(request.body), request.id)));
}
