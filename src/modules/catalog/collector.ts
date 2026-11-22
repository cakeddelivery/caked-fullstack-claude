import type { FastifyInstance, FastifyRequest } from 'fastify';
import { randomUUID } from 'node:crypto';
import { and, desc, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { FileStorage } from '../../adapters/storage.js';
import type { Database } from '../../db/client.js';
import { drivers, fileAssets, outletChanges, outletSubmissions, outlets, users } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { decodeImageDataUrl } from '../../shared/images.js';
import { countByColumn, decodeCursor, pageOf, pageQuery, withStats, pageOffset } from '../../shared/pagination.js';
import { normalizeWhatsapp } from '../../shared/security.js';
import type { Principal } from '../auth/service.js';
import { requireOwnDriver } from '../drivers/access.js';
import { listRegionOptions } from '../pricing/regions.js';
import { authorize } from '../rbac/policy.js';
import { postEntry } from '../finance/ledger.js';
import { businessDate } from '../../shared/time.js';
import { CLOSE_TIME_PATTERN, OPEN_TIME_PATTERN } from '../../shared/hours.js';
import { normalizeName } from './service.js';

/**
 * Owner, 21 Okt 2026 (poin 23): only drivers an Admin designated may collect outlet data (Food and Shop), each with their own fee.
 * Every submission needs a front photo, location, outlet WhatsApp and region; the menu photo is optional ("jika ada").
 * An Admin approves a submission into the outlet master data, and the driver's fee is credited to their saldo at that moment
 * (Owner, 21 Okt 2026): no separate claim step.
 */
const text = (max: number, min = 1) => z.string().trim().min(min).max(max);
const photo = z.string().min(64).max(900_000);

export const collectorSubmitSchema = z.object({
  name: text(120, 2), service_family: z.enum(['FOOD', 'SHOP']), address: text(500, 5), region_name: text(120, 2),
  latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180),
  // Both numbers are optional (Owner, 21 Okt 2026): the outlet's own WhatsApp for orders from drivers, and the owner's number kept for a later acquisition of the data.
  whatsapp_number: z.string().trim().min(8).max(24).optional(), owner_whatsapp: z.string().trim().min(8).max(24).optional(),
  open_time: z.string().regex(OPEN_TIME_PATTERN, 'Jam buka memakai format 24 jam HH:MM.'), close_time: z.string().regex(CLOSE_TIME_PATTERN, 'Jam tutup memakai format 24 jam HH:MM (24:00 untuk tengah malam).'),
  front_photo: photo, menu_photo: photo.optional(),
}).strict();
export const collectorDesignateSchema = z.object({ enabled: z.boolean(), fee_amount: z.number().int().min(0).max(1_000_000).default(0) }).strict();
export const collectorReviewSchema = z.object({ decision: z.enum(['APPROVE', 'REJECT']), note: text(300).optional() }).strict()
  .refine((value) => value.decision === 'APPROVE' || (value.note?.length ?? 0) >= 3, { message: 'Alasan penolakan wajib diisi.', path: ['note'] });
const listQuery = pageQuery.extend({ status: z.enum(['SUBMITTED', 'APPROVED', 'REJECTED']).optional() });

export function createCollectorService(db: Database, storage: FileStorage) {
  const view = (row: typeof outletSubmissions.$inferSelect) => ({
    id: row.id, name: row.name, service_family: row.serviceFamily, address: row.address, region_name: row.regionName, latitude: Number(row.latitude), longitude: Number(row.longitude),
    whatsapp_number: row.whatsappNumber, owner_whatsapp: row.ownerWhatsapp, open_time: row.openTime, close_time: row.closeTime, front_photo_file_id: row.frontPhotoAssetId, menu_photo_file_id: row.menuPhotoAssetId, status: row.status, fee_amount: row.feeAmount,
    outlet_id: row.outletId, review_note: row.reviewNote, reviewed_at: row.reviewedAt, submitted_at: row.submittedAt,
  });

  async function requireCollector(principal: Principal) {
    const { actor, driver } = await requireOwnDriver(db, principal, 'drivers.profile.read.own');
    if (!driver.dataCollector) throw new AppError(403, 'COLLECTOR_NOT_ENABLED', 'Akun ini belum ditunjuk sebagai collector data outlet.');
    return { actor, driver };
  }

  async function upload(image: string, label: string) {
    const decoded = decodeImageDataUrl(image, label);
    const stored = await storage.put(decoded.bytes, decoded.extension, 'outlet-submissions');
    return { objectKey: stored.objectKey, mimeType: decoded.mimeType, sizeBytes: stored.sizeBytes, checksum: stored.checksum };
  }

  return {
    /** Tells the driver app whether to show the Collect menu, and the fee the driver earns per approved outlet. */
    async me(principal: Principal) {
      const { driver } = await requireOwnDriver(db, principal, 'drivers.profile.read.own');
      if (!driver.dataCollector) return { enabled: false as const, fee_amount: 0, counts: { SUBMITTED: 0, APPROVED: 0, REJECTED: 0 } };
      const rows = await db.select({ status: outletSubmissions.status, total: sql<number>`count(*)::int` }).from(outletSubmissions).where(eq(outletSubmissions.driverId, driver.id)).groupBy(outletSubmissions.status);
      const counts = { SUBMITTED: 0, APPROVED: 0, REJECTED: 0 };
      for (const row of rows) counts[row.status as keyof typeof counts] = row.total;
      return { enabled: true as const, fee_amount: driver.collectorFeeAmount, counts };
    },

    async submit(principal: Principal, input: z.infer<typeof collectorSubmitSchema>, requestId: string) {
      const { actor, driver } = await requireCollector(principal);
      const phoneOf = (value: string | undefined, label: string, key: string): string | null => {
        if (!value) return null;
        const normalized = normalizeWhatsapp(value);
        if (!/^\+[1-9]\d{7,14}$/.test(normalized)) throw new AppError(422, 'VALIDATION_ERROR', 'Nomor WhatsApp ' + label + ' tidak valid.', { [key]: ['Nomor WhatsApp ' + label + ' tidak valid.'] });
        return normalized;
      };
      const whatsapp = phoneOf(input.whatsapp_number, 'outlet', 'whatsapp_number');
      const ownerWhatsapp = phoneOf(input.owner_whatsapp, 'penanggung jawab', 'owner_whatsapp');
      const region = (await listRegionOptions(db, driver.areaId)).find((option) => option.name.trim().toLowerCase() === input.region_name.trim().toLowerCase());
      if (!region) throw new AppError(422, 'VALIDATION_ERROR', 'Region ongkir tidak ditemukan di data master.', { region_name: ['Pilih region ongkir dari daftar.'] });
      const [front, menu] = await Promise.all([upload(input.front_photo, 'front_photo'), input.menu_photo ? upload(input.menu_photo, 'menu_photo') : Promise.resolve(null)]);
      const id = randomUUID();
      return db.transaction(async (tx) => {
        const normalized = normalizeName(input.name);
        const [taken] = await tx.select({ id: outlets.id }).from(outlets).where(and(eq(outlets.areaId, driver.areaId), eq(outlets.nameNormalized, normalized), isNull(outlets.deletedAt)));
        if (taken) throw new AppError(409, 'OUTLET_NAME_TAKEN', 'Outlet dengan nama ini sudah ada di data master.');
        const pending = await tx.select({ name: outletSubmissions.name }).from(outletSubmissions).where(and(eq(outletSubmissions.areaId, driver.areaId), eq(outletSubmissions.status, 'SUBMITTED')));
        if (pending.some((row) => normalizeName(row.name) === normalized)) throw new AppError(409, 'OUTLET_SUBMISSION_DUPLICATE', 'Outlet dengan nama ini sudah dikirim dan menunggu persetujuan.');
        const insertAsset = async (uploaded: typeof front) => {
          const [asset] = await tx.insert(fileAssets).values({ ...uploaded, ownerType: 'OUTLET_SUBMISSION', ownerId: id, uploadedBy: actor.user.id }).returning({ id: fileAssets.id });
          return asset!.id;
        };
        const frontId = await insertAsset(front);
        const menuId = menu ? await insertAsset(menu) : null;
        const [created] = await tx.insert(outletSubmissions).values({
          id, driverId: driver.id, areaId: driver.areaId, name: input.name, serviceFamily: input.service_family, address: input.address, latitude: input.latitude.toFixed(6), longitude: input.longitude.toFixed(6),
          whatsappNumber: whatsapp, ownerWhatsapp, openTime: input.open_time, closeTime: input.close_time, regionName: region.name, frontPhotoAssetId: frontId, menuPhotoAssetId: menuId, feeAmount: driver.collectorFeeAmount,
        }).returning();
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'catalog.outlet_submission.created', entityType: 'outlet_submission', entityId: id, after: { name: input.name, service_family: input.service_family, fee_amount: driver.collectorFeeAmount } });
        return view(created!);
      });
    },

    async ownList(principal: Principal, query: { limit: number; cursor?: string | undefined }) {
      const { driver } = await requireCollector(principal);
      const cursor = decodeCursor(query.cursor);
      const rows = await db.select().from(outletSubmissions).where(and(eq(outletSubmissions.driverId, driver.id),
        cursor ? or(lt(outletSubmissions.submittedAt, new Date(cursor.t)), and(eq(outletSubmissions.submittedAt, new Date(cursor.t)), lt(outletSubmissions.id, cursor.id))) : undefined))
        .orderBy(desc(outletSubmissions.submittedAt), desc(outletSubmissions.id)).limit(query.limit + 1).offset(pageOffset(query));
      return pageOf(rows.map(view), query.limit, (row) => ({ t: row.submitted_at.toISOString(), id: row.id }));
    },

    // ---- Admin ---------------------------------------------------------------------------------
    /** Admin picks which drivers collect outlet data and what each earns per approved outlet. */
    async designate(principal: Principal, driverId: string, input: z.infer<typeof collectorDesignateSchema>, requestId: string) {
      const actor = await authorize(db, principal.userId, principal.sessionId, 'drivers.manage');
      return db.transaction(async (tx) => {
        const [driver] = await tx.select().from(drivers).where(and(eq(drivers.id, driverId), isNull(drivers.deletedAt))).for('update');
        if (!driver) throw new AppError(404, 'NOT_FOUND', 'Driver tidak ditemukan.');
        const fee = input.enabled ? input.fee_amount : 0;
        await tx.update(drivers).set({ dataCollector: input.enabled, collectorFeeAmount: fee, updatedAt: new Date() }).where(eq(drivers.id, driverId));
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'drivers.collector.updated', entityType: 'driver', entityId: driverId, before: { data_collector: driver.dataCollector, fee_amount: driver.collectorFeeAmount }, after: { data_collector: input.enabled, fee_amount: fee } });
        return { driver_id: driverId, enabled: input.enabled, fee_amount: fee };
      });
    },

    async collectors(principal: Principal) {
      await authorize(db, principal.userId, principal.sessionId, 'drivers.read.all');
      const rows = await db.select({ id: drivers.id, driver_code: drivers.driverCode, full_name: users.displayName, fee_amount: drivers.collectorFeeAmount }).from(drivers)
        .innerJoin(users, eq(users.id, drivers.userId)).where(and(eq(drivers.dataCollector, true), isNull(drivers.deletedAt))).orderBy(users.displayName);
      const counts = rows.length ? await db.select({ driverId: outletSubmissions.driverId, status: outletSubmissions.status, total: sql<number>`count(*)::int` }).from(outletSubmissions)
        .where(inArray(outletSubmissions.driverId, rows.map((row) => row.id))).groupBy(outletSubmissions.driverId, outletSubmissions.status) : [];
      return rows.map((row) => {
        const own = counts.filter((count) => count.driverId === row.id);
        const of = (status: string) => own.find((count) => count.status === status)?.total ?? 0;
        return { ...row, submitted: of('SUBMITTED'), approved: of('APPROVED'), rejected: of('REJECTED') };
      });
    },

    async list(principal: Principal, query: z.infer<typeof listQuery>) {
      await authorize(db, principal.userId, principal.sessionId, 'catalog.manage');
      const cursor = decodeCursor(query.cursor);
      const rows = await db.select({ row: outletSubmissions, driver_code: drivers.driverCode, full_name: users.displayName }).from(outletSubmissions)
        .innerJoin(drivers, eq(drivers.id, outletSubmissions.driverId)).innerJoin(users, eq(users.id, drivers.userId))
        .where(and(query.status ? eq(outletSubmissions.status, query.status) : undefined,
          cursor ? or(lt(outletSubmissions.submittedAt, new Date(cursor.t)), and(eq(outletSubmissions.submittedAt, new Date(cursor.t)), lt(outletSubmissions.id, cursor.id))) : undefined))
        .orderBy(desc(outletSubmissions.submittedAt), desc(outletSubmissions.id)).limit(query.limit + 1).offset(pageOffset(query));
      return withStats(pageOf(rows.map((item) => ({ ...view(item.row), driver_id: item.row.driverId, driver_code: item.driver_code, full_name: item.full_name })), query.limit, (row) => ({ t: row.submitted_at.toISOString(), id: row.id })), { counts: await countByColumn(db, outletSubmissions, outletSubmissions.status) });
    },

    async review(principal: Principal, submissionId: string, input: z.infer<typeof collectorReviewSchema>, requestId: string) {
      const actor = await authorize(db, principal.userId, principal.sessionId, 'catalog.manage');
      return db.transaction(async (tx) => {
        const [submission] = await tx.select().from(outletSubmissions).where(eq(outletSubmissions.id, submissionId)).for('update');
        if (!submission) throw new AppError(404, 'NOT_FOUND', 'Data outlet tidak ditemukan.');
        if (submission.status !== 'SUBMITTED') throw new AppError(409, 'OUTLET_SUBMISSION_REVIEWED', 'Data outlet ini sudah diproses.', { status: submission.status });
        let outletId: string | null = null;
        if (input.decision === 'APPROVE') {
          const [taken] = await tx.select({ id: outlets.id }).from(outlets).where(and(eq(outlets.areaId, submission.areaId), eq(outlets.nameNormalized, normalizeName(submission.name)), isNull(outlets.deletedAt)));
          const [driverUser] = await tx.select({ userId: drivers.userId }).from(drivers).where(eq(drivers.id, submission.driverId));
          if (taken) throw new AppError(409, 'OUTLET_NAME_TAKEN', 'Outlet dengan nama ini sudah ada di data master. Tolak data ini atau ubah nama outlet yang lama.');
          const [created] = await tx.insert(outlets).values({
            areaId: submission.areaId, name: submission.name, nameNormalized: normalizeName(submission.name), serviceFamily: submission.serviceFamily, address: submission.address,
            regionName: submission.regionName, latitude: submission.latitude, longitude: submission.longitude, whatsappNumber: submission.whatsappNumber,
            ownerWhatsapp: submission.ownerWhatsapp, openTime: submission.openTime, closeTime: submission.closeTime, frontPhotoAssetId: submission.frontPhotoAssetId, menuPhotoAssetId: submission.menuPhotoAssetId,
            mapsUrl: 'https://www.google.com/maps?q=' + submission.latitude + ',' + submission.longitude,
            createdByDriverId: submission.driverId, createdByUserId: driverUser?.userId ?? null,
          }).returning({ id: outlets.id });
          outletId = created!.id;
          await tx.insert(outletChanges).values({ outletId, actorUserId: driverUser?.userId ?? null, actorDriverId: submission.driverId, action: 'CREATED', after: { name: submission.name, address: submission.address, region_name: submission.regionName, approved_by: actor.user.id } });
        }
        const now = new Date();
        const [updated] = await tx.update(outletSubmissions).set({ status: input.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED', outletId, reviewedBy: actor.user.id, reviewedAt: now, reviewNote: input.note ?? null }).where(eq(outletSubmissions.id, submissionId)).returning();
        if (input.decision === 'APPROVE' && submission.feeAmount > 0) {
          await postEntry(tx, { driverId: submission.driverId, type: 'COLLECTOR_FEE', amount: submission.feeAmount, businessDate: businessDate(), description: 'Fee collector data outlet ' + submission.name, metadata: { outlet_submission_id: submission.id, outlet_id: outletId }, createdBy: actor.user.id });
        }
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: input.decision === 'APPROVE' ? 'catalog.outlet_submission.approved' : 'catalog.outlet_submission.rejected', entityType: 'outlet_submission', entityId: submissionId, before: { status: 'SUBMITTED' }, after: { status: updated!.status, outlet_id: outletId, fee_amount: submission.feeAmount } });
        return view(updated!);
      });
    },
  };
}

type Authenticate = (request: FastifyRequest) => Promise<Principal>;

export function registerCollectorRoutes(app: FastifyInstance, db: Database, storage: FileStorage, authenticate: Authenticate) {
  const service = createCollectorService(db, storage);
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  const paged = (request: FastifyRequest, result: { data: unknown; page: unknown }) => ({ data: result.data, meta: { request_id: request.id, page: result.page } });
  const id = (params: unknown, name: string): string => z.object({ [name]: z.string().uuid() }).parse(params)[name]!;

  app.get('/api/v1/driver/collector', async (request) => envelope(request, await service.me(await authenticate(request))));
  app.get('/api/v1/driver/collector/outlets', async (request) => paged(request, await service.ownList(await authenticate(request), pageQuery.parse(request.query))));
  app.post('/api/v1/driver/collector/outlets', { bodyLimit: 2_500_000 }, async (request, reply) => reply.code(201).send(envelope(request, await service.submit(await authenticate(request), collectorSubmitSchema.parse(request.body), request.id))));
  app.get('/api/v1/admin/collectors', async (request) => envelope(request, await service.collectors(await authenticate(request))));
  app.put('/api/v1/admin/drivers/:driver_id/collector', async (request) => envelope(request, await service.designate(await authenticate(request), id(request.params, 'driver_id'), collectorDesignateSchema.parse(request.body), request.id)));
  app.get('/api/v1/admin/outlet-submissions', async (request) => paged(request, await service.list(await authenticate(request), listQuery.parse(request.query))));
  app.post('/api/v1/admin/outlet-submissions/:submission_id/review', async (request) => envelope(request, await service.review(await authenticate(request), id(request.params, 'submission_id'), collectorReviewSchema.parse(request.body), request.id)));
}
