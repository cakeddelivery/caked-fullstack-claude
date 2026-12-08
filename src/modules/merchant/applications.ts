import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Database, Transaction } from '../../db/client.js';
import { areas, driverApplications, drivers, fileAssets, merchantApplications, merchantBranches, merchantCategories, merchants, outlets, roles, userRoles, users } from '../../db/schema.js';
import type { FileStorage } from '../../adapters/storage.js';
import { decodeImageDataUrl } from '../../shared/images.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { withIdempotency } from '../../shared/idempotency.js';
import { countByColumn } from '../../shared/pagination.js';
import { normalizeWhatsapp, safeHash } from '../../shared/security.js';
import type { Principal } from '../auth/service.js';
import { normalizeName } from '../catalog/service.js';
import { authorize } from '../rbac/policy.js';
import { insertMerchantProfile } from './profile.js';

type Authenticate = (request: FastifyRequest) => Promise<Principal>;
const PERMISSION = 'catalog.manage' as const;

const phone = z.string().min(8).max(30).transform(normalizeWhatsapp).pipe(z.string().regex(/^\+[1-9]\d{7,14}$/));
const text = (max: number, min = 1) => z.string().trim().min(min).max(max);
export const merchantApplicationSchema = z.object({
  owner_name: text(120, 2),
  whatsapp_number: phone,
  email: z.string().trim().toLowerCase().email().max(160),
  outlet_name: text(120, 2),
  merchant_type: z.enum(['FOOD', 'SHOP']),
  address_text: text(500, 5),
  region_name: text(120, 2),
  contact_reference: text(160).optional(),
  /** The collected outlet the applicant confirmed is theirs (from the public outlet-matches list); an Admin checks it on approval. */
  claim_outlet_id: z.string().uuid().optional(),
  // Owner decision, 5 Okt 2026: the logo and the front photo are required; the pin is set on a map.
  category_id: z.string().uuid(),
  logo: z.string().min(64).max(700_000),
  front_photo: z.string().min(64).max(700_000),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
  consent: z.literal(true),
  area_code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{2,12}$/).optional(),
  /** Pledge not to raise selling prices above the in-store price unless the outlet charges PPN (Cak Ed, 1 Des 2026). */
  no_markup_pledge: z.literal(true),
  vat_registered: z.boolean().default(false),
  /** Required when the outlet charges PPN: a photo of the PPN proof (PKP certificate / NPWP / tax invoice). */
  vat_proof: z.string().min(64).max(700_000).optional(),
}).strict().refine((value) => !value.vat_registered || Boolean(value.vat_proof), { message: 'Bukti PPN wajib dilampirkan bila outlet memiliki PPN.', path: ['vat_proof'] }).refine((value) => (value.latitude === undefined) === (value.longitude === undefined), { message: 'Lintang dan bujur dikirim bersamaan.', path: ['latitude'] });
const listQuery = z.object({ status: z.enum(['PENDING', 'APPROVED', 'REJECTED']).default('PENDING'), limit: z.coerce.number().int().min(1).max(100).default(50) }).strict();
/** Approving a merchant also sets the first branch's ongkir region and tariff, so it never lands in Marketplace as "Belum siap" (Owner, 25 Okt 2026). */
const approveSchema = z.object({ area_id: z.string().uuid(), region_name: text(120), tariff_type: z.enum(['LAMKOT', 'NO_LAMKOT']), note: text(500).optional() }).strict();
const rejectSchema = z.object({ note: text(500, 3) }).strict();

const IDENTITY_TAKEN = () => new AppError(409, 'APPLICATION_NOT_ALLOWED', 'Pendaftaran tidak dapat diproses. Pastikan nomor WhatsApp dan email belum dipakai akun lain (termasuk akun driver), lalu coba lagi atau hubungi admin Cak Ed.');
const OUTLET_TAKEN = () => new AppError(409, 'OUTLET_NAME_TAKEN', 'Nama outlet ini sudah terdaftar. Gunakan nama outlet yang berbeda.');

/**
 * A Merchant registrant is a new login identity: the WhatsApp number and email may not belong to any existing account
 * (a Driver who also wants an outlet therefore registers with different contact data), and the outlet name must be unused.
 * Rejected applications never block a retry. Returns which rule was hit so callers can pick the message.
 */
async function findConflict(tx: Transaction, data: { whatsapp: string; email: string; outletNormalized: string }, ignoreApplicationId?: string): Promise<'IDENTITY' | 'OUTLET' | null> {
  const notSelf = ignoreApplicationId ? sql`${merchantApplications.id} <> ${ignoreApplicationId}` : undefined;
  const [userHit] = await tx.select({ id: users.id }).from(users).where(and(isNull(users.deletedAt), sql`(${users.whatsappNumber} = ${data.whatsapp} or lower(${users.email}) = ${data.email})`)).limit(1);
  if (userHit) return 'IDENTITY';
  const [driverHit] = await tx.select({ id: drivers.id }).from(drivers).where(and(isNull(drivers.deletedAt), sql`lower(${drivers.email}) = ${data.email}`)).limit(1);
  if (driverHit) return 'IDENTITY';
  const [driverApplication] = await tx.select({ id: driverApplications.id }).from(driverApplications).where(and(inArray(driverApplications.status, ['PENDING', 'INTERVIEW']), sql`(${driverApplications.whatsappNumber} = ${data.whatsapp} or lower(${driverApplications.email}) = ${data.email})`)).limit(1);
  if (driverApplication) return 'IDENTITY';
  const [pendingIdentity] = await tx.select({ id: merchantApplications.id }).from(merchantApplications).where(and(eq(merchantApplications.status, 'PENDING'), notSelf, sql`(${merchantApplications.whatsappNumber} = ${data.whatsapp} or lower(${merchantApplications.email}) = ${data.email})`)).limit(1);
  if (pendingIdentity) return 'IDENTITY';
  const [merchantHit] = await tx.select({ id: merchants.id }).from(merchants).where(and(isNull(merchants.deletedAt), eq(merchants.nameNormalized, data.outletNormalized))).limit(1);
  if (merchantHit) return 'OUTLET';
  const [pendingOutlet] = await tx.select({ id: merchantApplications.id }).from(merchantApplications).where(and(eq(merchantApplications.status, 'PENDING'), notSelf, eq(merchantApplications.outletNameNormalized, data.outletNormalized))).limit(1);
  return pendingOutlet ? 'OUTLET' : null;
}

const lockKeys = (tx: Transaction, keys: string[]) => Promise.all([...keys].sort().map((key) => tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'merchant-application:' + key}))`))).then(() => undefined);

const shape = (row: typeof merchantApplications.$inferSelect) => ({
  id: row.id, status: row.status, owner_name: row.ownerName, whatsapp_number: row.whatsappNumber, email: row.email, outlet_name: row.outletName, merchant_type: row.merchantType,
  address_text: row.addressText, region_name: row.regionName, contact_reference: row.contactReference, submitted_at: row.submittedAt, reviewed_at: row.reviewedAt, review_note: row.reviewNote, merchant_id: row.merchantId,
  registration_area_code: row.registrationAreaCode, vat_registered: row.vatRegistered, vat_proof_file_id: row.vatProofAssetId, no_markup_accepted_at: row.noMarkupAcceptedAt,
  claim_outlet_id: row.claimOutletId, category_id: row.categoryId, logo_asset_id: row.logoAssetId, front_photo_asset_id: row.frontPhotoAssetId, latitude: row.latitude === null ? null : Number(row.latitude), longitude: row.longitude === null ? null : Number(row.longitude),
});

// Split in two (perf audit, 13 Okt 2026): the upload must not run inside a DB transaction.
async function uploadPublicPhoto(storage: FileStorage, image: string, label: string) {
  const decoded = decodeImageDataUrl(image, label);
  const stored = await storage.put(decoded.bytes, decoded.extension, 'merchants');
  return { objectKey: stored.objectKey, mimeType: decoded.mimeType, sizeBytes: stored.sizeBytes, checksum: stored.checksum };
}
/** Stores a public merchant photo (logo or front) as a PUBLIC asset, so the Marketplace can show it without a login. */
async function insertPublicPhoto(tx: Transaction, uploaded: Awaited<ReturnType<typeof uploadPublicPhoto>>, ownerType: string, uploadedBy: string | null): Promise<string> {
  const [asset] = await tx.insert(fileAssets).values({ ...uploaded, ownerType, ownerId: null, uploadedBy, visibility: 'PUBLIC' }).returning({ id: fileAssets.id });
  return asset!.id;
}

export function createMerchantApplicationService(db: Database, storage: FileStorage) {
  return {
    async submit(input: z.infer<typeof merchantApplicationSchema>, requestId: string) {
      const outletNormalized = normalizeName(input.outlet_name);
      const [uploadedLogo, uploadedFront, uploadedVat] = await Promise.all([uploadPublicPhoto(storage, input.logo, 'logo'), uploadPublicPhoto(storage, input.front_photo, 'front_photo'), input.vat_registered && input.vat_proof ? uploadPublicPhoto(storage, input.vat_proof, 'vat_proof') : Promise.resolve(null)]);
      return db.transaction(async (tx) => {
        await lockKeys(tx, [input.whatsapp_number, input.email, outletNormalized]);
        const conflict = await findConflict(tx, { whatsapp: input.whatsapp_number, email: input.email, outletNormalized });
        if (conflict === 'IDENTITY') throw IDENTITY_TAKEN();
        if (conflict === 'OUTLET') throw OUTLET_TAKEN();
        const [category] = await tx.select({ id: merchantCategories.id }).from(merchantCategories).where(and(eq(merchantCategories.id, input.category_id), eq(merchantCategories.merchantType, input.merchant_type), eq(merchantCategories.status, 'ACTIVE'), isNull(merchantCategories.deletedAt)));
        if (!category) throw new AppError(422, 'CATEGORY_INVALID', 'Kategori tidak tersedia untuk jenis usaha ini. Pilih kategori lain.');
        if (input.claim_outlet_id) {
          const [outlet] = await tx.select({ id: outlets.id, claimedMerchantId: outlets.claimedMerchantId, status: outlets.status }).from(outlets).where(and(eq(outlets.id, input.claim_outlet_id), isNull(outlets.deletedAt))).for('update');
          if (!outlet || outlet.status !== 'ACTIVE') throw new AppError(422, 'OUTLET_CLAIM_INVALID', 'Outlet yang dipilih tidak ditemukan. Muat ulang daftar lalu pilih lagi, atau daftar tanpa klaim.');
          if (outlet.claimedMerchantId) throw new AppError(409, 'OUTLET_ALREADY_CLAIMED', 'Outlet ini sudah dimiliki merchant lain. Hubungi admin Cak Ed jika ini outlet Anda.');
          const [pendingClaim] = await tx.select({ id: merchantApplications.id }).from(merchantApplications).where(and(eq(merchantApplications.claimOutletId, outlet.id), eq(merchantApplications.status, 'PENDING'))).limit(1);
          if (pendingClaim) throw new AppError(409, 'OUTLET_CLAIM_PENDING', 'Outlet ini sedang diklaim pendaftar lain dan menunggu verifikasi. Hubungi admin Cak Ed jika ini outlet Anda.');
        }
        const logoAssetId = await insertPublicPhoto(tx, uploadedLogo, 'MERCHANT_APPLICATION', null);
        const frontPhotoAssetId = await insertPublicPhoto(tx, uploadedFront, 'MERCHANT_APPLICATION', null);
        // The PPN proof is a tax document, so it is PRIVATE (only Admin review reads it), unlike the logo and the front photo.
        const vatProofAssetId = uploadedVat ? (await tx.insert(fileAssets).values({ ...uploadedVat, ownerType: 'MERCHANT_VAT_PROOF', ownerId: null, uploadedBy: null, visibility: 'PRIVATE' }).returning({ id: fileAssets.id }))[0]!.id : null;
        const [created] = await tx.insert(merchantApplications).values({
          registrationAreaCode: input.area_code ?? null, noMarkupAcceptedAt: new Date(), vatRegistered: input.vat_registered, vatProofAssetId,
          ownerName: input.owner_name, whatsappNumber: input.whatsapp_number, email: input.email, outletName: input.outlet_name, outletNameNormalized: outletNormalized,
          merchantType: input.merchant_type, addressText: input.address_text, regionName: input.region_name, contactReference: input.contact_reference ?? null, consentAcceptedAt: new Date(),
          categoryId: category.id, logoAssetId, frontPhotoAssetId, claimOutletId: input.claim_outlet_id ?? null,
          latitude: input.latitude === undefined ? null : String(input.latitude), longitude: input.longitude === undefined ? null : String(input.longitude),
        }).returning({ id: merchantApplications.id, status: merchantApplications.status, submittedAt: merchantApplications.submittedAt });
        await writeAudit(tx, { correlationId: requestId, actorId: null, action: 'merchant_application.submitted', entityType: 'merchant_application', entityId: created!.id, after: { outlet_name: input.outlet_name, merchant_type: input.merchant_type } });
        return { id: created!.id, status: created!.status, submitted_at: created!.submittedAt };
      });
    },

    async list(principal: Principal, query: z.infer<typeof listQuery>) {
      await authorize(db, principal.userId, principal.sessionId, PERMISSION);
      const rows = await db.select({ row: merchantApplications, claim: { id: outlets.id, name: outlets.name, address: outlets.address, region_name: outlets.regionName, whatsapp_number: outlets.whatsappNumber, owner_whatsapp: outlets.ownerWhatsapp } })
        .from(merchantApplications).leftJoin(outlets, eq(outlets.id, merchantApplications.claimOutletId)).where(eq(merchantApplications.status, query.status)).orderBy(desc(merchantApplications.submittedAt)).limit(query.limit);
      return rows.map(({ row, claim }) => ({ ...shape(row), claim_outlet: claim && claim.id ? claim : null }));
    },

    async approve(principal: Principal, applicationId: string, input: z.infer<typeof approveSchema>, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, PERMISSION);
        const [application] = await tx.select().from(merchantApplications).where(eq(merchantApplications.id, applicationId)).for('update');
        if (!application) throw new AppError(404, 'NOT_FOUND', 'Pendaftaran tidak ditemukan.');
        if (application.status !== 'PENDING') throw new AppError(422, 'APPLICATION_INVALID_STATE', 'Pendaftaran ini sudah diproses.', { current_status: application.status });
        const [area] = await tx.select({ id: areas.id }).from(areas).where(and(eq(areas.id, input.area_id), eq(areas.status, 'ACTIVE'), isNull(areas.deletedAt)));
        if (!area) throw new AppError(422, 'AREA_INVALID', 'Area operasional tidak ditemukan atau tidak aktif.');
        await lockKeys(tx, [application.whatsappNumber, application.email.toLowerCase(), application.outletNameNormalized]);
        const conflict = await findConflict(tx, { whatsapp: application.whatsappNumber, email: application.email.toLowerCase(), outletNormalized: application.outletNameNormalized }, application.id);
        if (conflict === 'IDENTITY') throw new AppError(409, 'IDENTITY_TAKEN', 'Nomor WhatsApp atau email pendaftar kini sudah dipakai akun lain. Tolak pendaftaran ini dan minta pendaftar memakai data berbeda.');
        if (conflict === 'OUTLET') throw new AppError(409, 'OUTLET_NAME_TAKEN', 'Nama outlet ini kini sudah dipakai. Tolak pendaftaran ini dan minta pendaftar memakai nama berbeda.');

        const now = new Date();
        const [user] = await tx.insert(users).values({ userType: 'MERCHANT', displayName: application.ownerName, whatsappNumber: application.whatsappNumber, email: application.email.toLowerCase() }).returning();
        const merchant = await insertMerchantProfile(tx, { ownerId: user!.id, actorId: actor.user.id, requestId, verified: true, input: { name: application.outletName, merchant_type: application.merchantType as 'FOOD' | 'SHOP', area_id: area.id, address: application.addressText, ...(application.contactReference ? { contact_reference: application.contactReference } : {}) } });
        const [role] = await tx.select({ id: roles.id }).from(roles).where(and(eq(roles.code, 'MERCHANT'), isNull(roles.deletedAt)));
        if (!role) throw new AppError(503, 'SERVICE_NOT_READY', 'Peran MERCHANT belum tersedia. Jalankan seed RBAC.');
        await tx.insert(userRoles).values({ userId: user!.id, roleId: role.id, scopeType: 'SELF', scopeId: merchant.id, assignedBy: actor.user.id, reason: 'Pendaftaran merchant disetujui', effectiveFrom: now });
        await tx.update(users).set({ permissionsVersion: randomUUID(), updatedAt: now }).where(eq(users.id, user!.id));
        await tx.update(merchantBranches).set({ regionName: input.region_name, tariffType: input.tariff_type, updatedAt: now }).where(eq(merchantBranches.merchantId, merchant.id));
        // The photos, pin, and category travel with the outlet; the application keeps its own copy as the record.
        await tx.update(merchants).set({ categoryId: application.categoryId, logoAssetId: application.logoAssetId, frontPhotoAssetId: application.frontPhotoAssetId, vatRegistered: application.vatRegistered, vatProofAssetId: application.vatProofAssetId, latitude: application.latitude, longitude: application.longitude, updatedAt: now }).where(eq(merchants.id, merchant.id));
        // The applicant said a collected outlet is theirs: approving confirms it, so the outlet now belongs to the new merchant (Owner, 21 Okt 2026).
        if (application.claimOutletId) {
          const claimed = await tx.update(outlets).set({ claimedMerchantId: merchant.id, claimedAt: now, updatedAt: now }).where(and(eq(outlets.id, application.claimOutletId), isNull(outlets.claimedMerchantId), isNull(outlets.deletedAt))).returning({ id: outlets.id });
          if (!claimed.length) throw new AppError(409, 'OUTLET_ALREADY_CLAIMED', 'Outlet yang diklaim pendaftar ini sudah dimiliki merchant lain. Tolak pendaftaran ini atau hubungi pendaftar.');
          await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'catalog.outlet.claimed', entityType: 'outlet', entityId: application.claimOutletId, after: { merchant_id: merchant.id, application_id: application.id } });
        }
        await tx.update(merchantApplications).set({ status: 'APPROVED', reviewedBy: actor.user.id, reviewedAt: now, reviewNote: input.note ?? null, merchantId: merchant.id }).where(eq(merchantApplications.id, application.id));
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'merchant_application.approved', entityType: 'merchant_application', entityId: application.id, before: { status: 'PENDING' }, after: { status: 'APPROVED', merchant_id: merchant.id } });
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'role.assigned', entityType: 'user', entityId: user!.id, after: { role: 'MERCHANT', scope: 'SELF', scope_id: merchant.id } });
        return { application_id: application.id, status: 'APPROVED', merchant_id: merchant.id };
      });
    },

    async reject(principal: Principal, applicationId: string, input: z.infer<typeof rejectSchema>, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, PERMISSION);
        const [application] = await tx.select({ id: merchantApplications.id, status: merchantApplications.status }).from(merchantApplications).where(eq(merchantApplications.id, applicationId)).for('update');
        if (!application) throw new AppError(404, 'NOT_FOUND', 'Pendaftaran tidak ditemukan.');
        if (application.status !== 'PENDING') throw new AppError(422, 'APPLICATION_INVALID_STATE', 'Pendaftaran ini sudah diproses.', { current_status: application.status });
        await tx.update(merchantApplications).set({ status: 'REJECTED', reviewedBy: actor.user.id, reviewedAt: new Date(), reviewNote: input.note }).where(eq(merchantApplications.id, applicationId));
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'merchant_application.rejected', entityType: 'merchant_application', entityId: applicationId, before: { status: 'PENDING' }, after: { status: 'REJECTED' } });
        return { application_id: applicationId, status: 'REJECTED' };
      });
    },
  };
}

export function registerMerchantApplicationRoutes(app: FastifyInstance, db: Database, authenticate: Authenticate, storage: FileStorage): void {
  const service = createMerchantApplicationService(db, storage);
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  const idParam = (params: unknown) => z.object({ application_id: z.string().uuid() }).parse(params).application_id;
  const key = (request: FastifyRequest): string | undefined => { const value = request.headers['idempotency-key']; return typeof value === 'string' ? value : undefined; };
  const send = (reply: FastifyReply, request: FastifyRequest, result: { status: number; body: unknown; replayed: boolean }) => {
    if (result.replayed) reply.header('idempotent-replayed', 'true');
    return reply.code(result.status).send(result.body ?? envelope(request, null));
  };

  app.post('/api/v1/public/merchant-applications', { bodyLimit: 2_000_000, config: { rateLimit: { max: 5, timeWindow: '1 hour' } } }, async (request, reply) => {
    const input = merchantApplicationSchema.parse(request.body);
    const result = await withIdempotency(db, { actorKey: 'public', path: '/public/merchant-applications', key: key(request), payload: safeHash(JSON.stringify(input)) }, async () => ({
      status: 201, body: envelope(request, await service.submit(input, request.id)),
    }));
    return send(reply, request, result);
  });
  // Kategori usaha for the registration form (active ones only) and the master data screen (Owner, 5 Okt 2026).
  app.get('/api/v1/public/merchant-categories', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (request) => {
    const { merchant_type } = z.object({ merchant_type: z.enum(['FOOD', 'SHOP']) }).parse(request.query);
    const rows = await db.select({ id: merchantCategories.id, name: merchantCategories.name }).from(merchantCategories)
      .where(and(eq(merchantCategories.merchantType, merchant_type), eq(merchantCategories.status, 'ACTIVE'), isNull(merchantCategories.deletedAt)))
      .orderBy(asc(merchantCategories.sortOrder), asc(merchantCategories.name));
    return envelope(request, rows);
  });
  // Logo or front photo of an ACTIVE merchant, only when the asset is PUBLIC. No other photo of the merchant is reachable here.
  app.get('/api/v1/public/merchants/:merchant_id/photos/:kind', { config: { rateLimit: { max: 240, timeWindow: '1 minute' } } }, async (request, reply) => {
    const { merchant_id, kind } = z.object({ merchant_id: z.string().uuid(), kind: z.enum(['logo', 'front']) }).parse(request.params);
    const [row] = await db.select({ logo: merchants.logoAssetId, front: merchants.frontPhotoAssetId }).from(merchants).where(and(eq(merchants.id, merchant_id), eq(merchants.status, 'ACTIVE'), isNull(merchants.deletedAt)));
    const assetId = kind === 'logo' ? row?.logo : row?.front;
    if (!assetId) throw new AppError(404, 'NOT_FOUND', 'Foto belum tersedia.');
    const [asset] = await db.select().from(fileAssets).where(and(eq(fileAssets.id, assetId), eq(fileAssets.visibility, 'PUBLIC'), isNull(fileAssets.deletedAt)));
    if (!asset) throw new AppError(404, 'NOT_FOUND', 'Foto belum tersedia.');
    const bytes = await storage.read(asset.objectKey);
    return reply.header('cache-control', 'public, max-age=3600').header('x-content-type-options', 'nosniff').type(asset.mimeType).send(bytes);
  });
  app.get('/api/v1/admin/merchant-categories', async (request) => {
    const principal = await authenticate(request);
    await authorize(db, principal.userId, principal.sessionId, 'masterdata.read');
    const rows = await db.select().from(merchantCategories).where(isNull(merchantCategories.deletedAt)).orderBy(asc(merchantCategories.merchantType), asc(merchantCategories.sortOrder), asc(merchantCategories.name));
    return envelope(request, rows.map((row) => ({ id: row.id, merchant_type: row.merchantType, name: row.name, status: row.status, sort_order: row.sortOrder })));
  });
  const categoryWrite = z.object({ merchant_type: z.enum(['FOOD', 'SHOP']).optional(), name: text(80, 2).optional(), status: z.enum(['ACTIVE', 'INACTIVE']).optional(), sort_order: z.number().int().min(0).max(999).optional() }).strict();
  app.post('/api/v1/admin/merchant-categories', async (request) => {
    const principal = await authenticate(request);
    await authorize(db, principal.userId, principal.sessionId, 'catalog.manage');
    const input = z.object({ merchant_type: z.enum(['FOOD', 'SHOP']), name: text(80, 2), sort_order: z.number().int().min(0).max(999).default(0) }).strict().parse(request.body);
    const [taken] = await db.select({ id: merchantCategories.id }).from(merchantCategories).where(and(eq(merchantCategories.merchantType, input.merchant_type), eq(merchantCategories.name, input.name), isNull(merchantCategories.deletedAt)));
    if (taken) throw new AppError(409, 'CATEGORY_TAKEN', 'Kategori dengan nama ini sudah ada untuk jenis usaha itu.');
    const [row] = await db.insert(merchantCategories).values({ merchantType: input.merchant_type, name: input.name, sortOrder: input.sort_order }).returning({ id: merchantCategories.id });
    return envelope(request, { id: row!.id });
  });
  app.patch('/api/v1/admin/merchant-categories/:category_id', async (request) => {
    const principal = await authenticate(request);
    await authorize(db, principal.userId, principal.sessionId, 'catalog.manage');
    const { category_id } = z.object({ category_id: z.string().uuid() }).parse(request.params);
    const input = categoryWrite.refine((value) => Object.keys(value).length > 0, 'Tidak ada perubahan.').parse(request.body);
    const [current] = await db.select().from(merchantCategories).where(and(eq(merchantCategories.id, category_id), isNull(merchantCategories.deletedAt)));
    if (!current) throw new AppError(404, 'NOT_FOUND', 'Kategori tidak ditemukan.');
    await db.update(merchantCategories).set({
      ...(input.merchant_type !== undefined ? { merchantType: input.merchant_type } : {}), ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.status !== undefined ? { status: input.status } : {}), ...(input.sort_order !== undefined ? { sortOrder: input.sort_order } : {}), updatedAt: new Date(),
    }).where(eq(merchantCategories.id, category_id));
    return envelope(request, { id: category_id });
  });
  app.delete('/api/v1/admin/merchant-categories/:category_id', async (request) => {
    const principal = await authenticate(request);
    await authorize(db, principal.userId, principal.sessionId, 'catalog.manage');
    const { category_id } = z.object({ category_id: z.string().uuid() }).parse(request.params);
    // Soft delete: outlets already in this category keep their history; the category just stops being offered.
    await db.update(merchantCategories).set({ deletedAt: new Date(), updatedAt: new Date() }).where(and(eq(merchantCategories.id, category_id), isNull(merchantCategories.deletedAt)));
    return envelope(request, { id: category_id, deleted: true });
  });
  app.get('/api/v1/admin/merchant-applications', async (request) => {
    const data = await service.list(await authenticate(request), listQuery.parse(request.query));
    return { data, meta: { request_id: request.id, page: { limit: data.length, has_more: false, next_cursor: null, counts: await countByColumn(db, merchantApplications, merchantApplications.status) } } };
  });
  app.post('/api/v1/admin/merchant-applications/:application_id/approve', async (request, reply) => {
    const principal = await authenticate(request);
    const input = approveSchema.parse(request.body);
    const id = idParam(request.params);
    const result = await withIdempotency(db, { actorKey: principal.userId ?? principal.sessionId, path: '/admin/merchant-applications/' + id + '/approve', key: key(request), payload: safeHash(JSON.stringify(input)) }, async () => ({
      status: 200, body: envelope(request, await service.approve(principal, id, input, request.id)),
    }));
    return send(reply, request, result);
  });
  app.post('/api/v1/admin/merchant-applications/:application_id/reject', async (request, reply) => {
    const principal = await authenticate(request);
    const input = rejectSchema.parse(request.body);
    const id = idParam(request.params);
    const result = await withIdempotency(db, { actorKey: principal.userId ?? principal.sessionId, path: '/admin/merchant-applications/' + id + '/reject', key: key(request), payload: safeHash(JSON.stringify(input)) }, async () => ({
      status: 200, body: envelope(request, await service.reject(principal, id, input, request.id)),
    }));
    return send(reply, request, result);
  });
}
