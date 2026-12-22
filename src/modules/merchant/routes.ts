import type { FastifyInstance, FastifyRequest } from 'fastify';
import { isNull } from 'drizzle-orm';
import { z } from 'zod';
import { merchantBannerSubmissions } from '../../db/schema.js';
import { countByColumn } from '../../shared/pagination.js';
import type { FileStorage } from '../../adapters/storage.js';
import type { Database } from '../../db/client.js';
import type { Principal } from '../auth/service.js';
import { createMerchantService } from './service.js';
import { createVariantService, variantSchema } from './variants.js';
import { orderFilterFields } from '../orders/list-filter.js';

type Authenticate = (request: FastifyRequest) => Promise<Principal>;

const photo = z.string().min(64).max(700_000);
const timeField = z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/, 'Format jam harus HH:MM');
const createProfileSchema = z.object({ name: z.string().trim().min(1).max(120), merchant_type: z.enum(['FOOD', 'SHOP']), area_id: z.string().uuid(), address: z.string().trim().min(1).max(500), contact_reference: z.string().trim().max(160).optional() }).strict();
const updateProfileSchema = z.object({ name: z.string().trim().min(1).max(120).optional(), contact_reference: z.string().trim().max(160).optional(), area_id: z.string().uuid().optional() }).strict();
const setPhotosSchema = z.object({ logo: photo.optional(), front_photo: photo.optional() }).strict().refine((value) => value.logo !== undefined || value.front_photo !== undefined, { message: 'Unggah setidaknya logo atau foto depan.', path: ['logo'] });
const closedDaysField = z.array(z.number().int().min(0).max(6)).max(6, 'Minimal satu hari harus buka.').transform((days) => [...new Set(days)].sort());
const createBranchSchema = z.object({ name: z.string().trim().min(1).max(120), address: z.string().trim().min(1).max(500), latitude: z.number().min(-90).max(90).optional(), longitude: z.number().min(-180).max(180).optional(), opens_at: timeField.optional(), closes_at: timeField.optional(), closed_days: closedDaysField.optional() }).strict()
  .refine((value) => Boolean(value.opens_at) === Boolean(value.closes_at), { message: 'Jam buka dan jam tutup harus diisi bersamaan.', path: ['closes_at'] });
const updateBranchSchema = z.object({ name: z.string().trim().min(1).max(120).optional(), address: z.string().trim().min(1).max(500).optional(), latitude: z.number().min(-90).max(90).optional(), longitude: z.number().min(-180).max(180).optional(), operating_status: z.enum(['OPEN', 'CLOSED']).optional(), opens_at: timeField.nullable().optional(), closes_at: timeField.nullable().optional(), closed_days: closedDaysField.optional() }).strict()
  .refine((value) => value.opens_at === undefined && value.closes_at === undefined ? true : Boolean(value.opens_at) === Boolean(value.closes_at), { message: 'Jam buka dan jam tutup harus diisi atau dikosongkan bersamaan.', path: ['closes_at'] });
/** Ukuran (cm) dan berat (gram) barang Shop; kosong = tidak diisi. */
const sizeFields = { length_cm: z.number().int().min(1).max(500).nullable().optional(), width_cm: z.number().int().min(1).max(500).nullable().optional(), height_cm: z.number().int().min(1).max(500).nullable().optional(), weight_gram: z.number().int().min(1).max(100000).nullable().optional() };
const createProductSchema = z.object({ branch_id: z.string().uuid(), name: z.string().trim().min(1).max(160), price: z.number().int().min(0), category: z.string().trim().max(80).optional(), description: z.string().trim().max(1000).optional(), sort_order: z.number().int().min(0).optional(), ...sizeFields }).strict();
const updateProductSchema = z.object({ name: z.string().trim().min(1).max(160).optional(), price: z.number().int().min(0).optional(), category: z.string().trim().max(80).optional(), description: z.string().trim().max(1000).optional(), sort_order: z.number().int().min(0).optional(), status: z.enum(['ACTIVE', 'INACTIVE']).optional(), ...sizeFields }).strict();
const listProductsQuery = z.object({ branch_id: z.string().uuid().optional() }).strict();
const adminListBranchesQuery = z.object({ needs_region: z.enum(['true', 'false']).transform((value) => value === 'true').optional(), q: z.string().trim().min(1).max(80).optional(), limit: z.coerce.number().int().min(1).max(100).default(25), cursor: z.string().max(400).optional(), page: z.coerce.number().int().min(1).max(10_000).optional() }).strict();
const setBranchRegionSchema = z.object({ region_name: z.string().trim().min(1).max(120), tariff_type: z.enum(['LAMKOT', 'NO_LAMKOT']) }).strict();
const listOrdersQuery = z.object({ scope: z.enum(['active', 'history']).default('active'), limit: z.coerce.number().int().min(1).max(100).default(20), cursor: z.string().max(400).optional(), ...orderFilterFields }).strict();
const rejectOrderSchema = z.object({ reason: z.string().trim().min(3).max(300) }).strict();
const setBranchHoursSchema = z.object({
  hours: z.array(z.object({ day_of_week: z.number().int().min(0).max(6), opens_at: timeField, closes_at: timeField }).strict()).max(7)
    .refine((hours) => new Set(hours.map((h) => h.day_of_week)).size === hours.length, { message: 'Setiap hari hanya boleh diatur sekali.' }),
}).strict();
const financeSummaryQuery = z.object({ branch_id: z.string().uuid().optional(), days: z.coerce.number().int().min(1).max(90).default(30) }).strict();
const settlementsQuery = z.object({ limit: z.coerce.number().int().min(1).max(100).default(20), cursor: z.string().max(400).optional(), page: z.coerce.number().int().min(1).max(10_000).optional() }).strict();
const promoBase = { name: z.string().trim().min(1).max(120), discount_type: z.enum(['PERCENT', 'FIXED', 'FREE_ONGKIR']), discount_percent: z.number().int().min(1).max(100).optional(), discount_amount: z.number().int().min(1).optional(), max_discount_amount: z.number().int().min(1).optional(), min_subtotal_amount: z.number().int().min(0).optional(), product_ids: z.array(z.string().uuid()).max(200).optional(), starts_at: z.string().datetime().optional(), ends_at: z.string().datetime().optional() };
// FREE_ONGKIR (Owner decision, 27 Sep 2026): nominal gratis ongkir minimal Rp1000, sama seperti FIXED tapi
// memotong ongkir saat checkout (orders/service.ts findBestPromo), bukan subtotal produk.
const discountShapeRefine = (value: { discount_type: 'PERCENT' | 'FIXED' | 'FREE_ONGKIR'; discount_percent?: number | undefined; discount_amount?: number | undefined }, context: z.RefinementCtx) => {
  if (value.discount_type === 'PERCENT' && value.discount_percent === undefined) context.addIssue({ code: 'custom', path: ['discount_percent'], message: 'Wajib diisi untuk diskon persen.' });
  if (value.discount_type === 'FIXED' && value.discount_amount === undefined) context.addIssue({ code: 'custom', path: ['discount_amount'], message: 'Wajib diisi untuk diskon nominal.' });
  if (value.discount_type === 'FREE_ONGKIR' && (value.discount_amount === undefined || value.discount_amount < 1000)) context.addIssue({ code: 'custom', path: ['discount_amount'], message: 'Nominal gratis ongkir minimal Rp1000.' });
};
// Formulir promo mengirim null untuk isian opsional yang dikosongkan.
const createPromoSchema = z.object({
  branch_id: z.string().uuid(), ...promoBase, max_discount_amount: promoBase.max_discount_amount.nullable(), product_ids: promoBase.product_ids.nullable(),
  starts_at: promoBase.starts_at.nullable(), ends_at: promoBase.ends_at.nullable(),
}).strict().superRefine(discountShapeRefine);
const updatePromoSchema = z.object({
  name: promoBase.name.optional(), discount_type: promoBase.discount_type.optional(), discount_percent: promoBase.discount_percent, discount_amount: promoBase.discount_amount,
  max_discount_amount: promoBase.max_discount_amount.nullable(), min_subtotal_amount: promoBase.min_subtotal_amount, product_ids: promoBase.product_ids.nullable(),
  starts_at: promoBase.starts_at.nullable(), ends_at: promoBase.ends_at.nullable(), status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
}).strict().superRefine((value, context) => {
  // Only checked when discount_type is actually changing — the matching amount must come along with it, since the
  // service layer nulls out the other field and an existing promo being switched will otherwise fail the DB check.
  if (value.discount_type) discountShapeRefine({ discount_type: value.discount_type, discount_percent: value.discount_percent, discount_amount: value.discount_amount }, context);
});
const listPromosQuery = z.object({ branch_id: z.string().uuid().optional() }).strict();
const optionChoiceInput = z.object({ name: z.string().trim().min(1).max(80), price_delta: z.number().int().min(0).optional() }).strict();
const createOptionGroupSchema = z.object({ product_id: z.string().uuid(), name: z.string().trim().min(1).max(80), selection_type: z.enum(['SINGLE', 'MULTIPLE']), required: z.boolean().optional(), sort_order: z.number().int().min(0).optional(), choices: z.array(optionChoiceInput).max(50).default([]) }).strict();
const updateOptionGroupSchema = z.object({ name: z.string().trim().min(1).max(80).optional(), required: z.boolean().optional(), sort_order: z.number().int().min(0).optional() }).strict();
const listOptionGroupsQuery = z.object({ product_id: z.string().uuid() }).strict();
const createOptionChoiceSchema = optionChoiceInput.extend({ sort_order: z.number().int().min(0).optional() });
const updateOptionChoiceSchema = z.object({ name: z.string().trim().min(1).max(80).optional(), price_delta: z.number().int().min(0).optional(), status: z.enum(['ACTIVE', 'INACTIVE']).optional(), sort_order: z.number().int().min(0).optional() }).strict();
const createPlacementSchema = z.object({ name: z.string().trim().min(1).max(120), description: z.string().trim().max(500).optional(), price: z.number().int().min(0), duration_days: z.number().int().min(1).max(365) }).strict();
const updatePlacementSchema = z.object({ name: z.string().trim().min(1).max(120).optional(), description: z.string().trim().max(500).nullable().optional(), price: z.number().int().min(0).optional(), duration_days: z.number().int().min(1).max(365).optional(), status: z.enum(['ACTIVE', 'INACTIVE']).optional() }).strict();
const createSubmissionSchema = z.object({ placement_id: z.string().uuid(), banner_image: photo, payment_proof: photo }).strict();
const resubmitProofSchema = z.object({ payment_proof: photo }).strict();
const rejectSubmissionSchema = z.object({ reason: z.string().trim().min(3).max(300) }).strict();
const listSubmissionsQuery = z.object({ status: z.enum(['SUBMITTED', 'APPROVED', 'REJECTED']).optional() }).strict();

export function registerMerchantRoutes(app: FastifyInstance, db: Database, storage: FileStorage, authenticate: Authenticate) {
  const service = createMerchantService(db, storage);
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  const paged = (request: FastifyRequest, result: { data: unknown; page: unknown }) => ({ data: result.data, meta: { request_id: request.id, page: result.page } });
  const branchId = (params: unknown): string => z.object({ branch_id: z.string().uuid() }).parse(params).branch_id;
  const productId = (params: unknown): string => z.object({ product_id: z.string().uuid() }).parse(params).product_id;
  const orderId = (params: unknown): string => z.object({ order_id: z.string().uuid() }).parse(params).order_id;
  const promoId = (params: unknown): string => z.object({ promo_id: z.string().uuid() }).parse(params).promo_id;
  const groupId = (params: unknown): string => z.object({ group_id: z.string().uuid() }).parse(params).group_id;
  const choiceId = (params: unknown): string => z.object({ choice_id: z.string().uuid() }).parse(params).choice_id;

  app.post('/api/v1/merchant/profile', async (request) => envelope(request, await service.createProfile(await authenticate(request), createProfileSchema.parse(request.body), request.id)));
  app.get('/api/v1/merchant/profile', async (request) => envelope(request, await service.getProfile(await authenticate(request))));
  app.patch('/api/v1/merchant/profile', async (request) => envelope(request, await service.updateProfile(await authenticate(request), updateProfileSchema.parse(request.body), request.id)));
  app.patch('/api/v1/merchant/profile/photos', { bodyLimit: 1_200_000 }, async (request) => envelope(request, await service.setPhotos(await authenticate(request), setPhotosSchema.parse(request.body), request.id)));

  app.post('/api/v1/merchant/branches', async (request) => envelope(request, await service.createBranch(await authenticate(request), createBranchSchema.parse(request.body), request.id)));
  app.get('/api/v1/merchant/branches', async (request) => envelope(request, await service.listBranches(await authenticate(request))));
  app.patch('/api/v1/merchant/branches/:branch_id', async (request) => envelope(request, await service.updateBranch(await authenticate(request), branchId(request.params), updateBranchSchema.parse(request.body), request.id)));
  app.get('/api/v1/merchant/branches/:branch_id/hours', async (request) => envelope(request, await service.listBranchHours(await authenticate(request), branchId(request.params))));
  app.put('/api/v1/merchant/branches/:branch_id/hours', async (request) => envelope(request, await service.setBranchHours(await authenticate(request), branchId(request.params), setBranchHoursSchema.parse(request.body), request.id)));

  // Variasi (up to 3 groups, every combination priced) and product photos (up to 9), Owner decisions 5 Okt 2026.
  const variants = createVariantService(db, storage);
  const photoId = (params: unknown): string => z.object({ photo_id: z.string().uuid() }).parse(params).photo_id;
  app.get('/api/v1/merchant/products/:product_id/variants', async (request) => envelope(request, await variants.getVariants(await authenticate(request), productId(request.params))));
  app.put('/api/v1/merchant/products/:product_id/variants', async (request) => envelope(request, await variants.saveVariants(await authenticate(request), productId(request.params), variantSchema.parse(request.body), request.id)));
  app.get('/api/v1/merchant/products/:product_id/photos', async (request) => envelope(request, await variants.listPhotos(await authenticate(request), productId(request.params))));
  app.get('/api/v1/merchant/products/:product_id/photos/:photo_id/file', async (request, reply) => {
    const file = await variants.photoFile(await authenticate(request), productId(request.params), photoId(request.params));
    return reply.header('cache-control', 'private, no-store').header('x-content-type-options', 'nosniff').type(file.mimeType).send(file.bytes);
  });
  app.post('/api/v1/merchant/products/:product_id/photos', { bodyLimit: 1_200_000 }, async (request) => {
    const { photo } = z.object({ photo: z.string().min(64).max(700_000) }).strict().parse(request.body);
    return envelope(request, await variants.addPhoto(await authenticate(request), productId(request.params), photo, request.id));
  });
  app.delete('/api/v1/merchant/products/:product_id/photos/:photo_id', async (request) => envelope(request, await variants.deletePhoto(await authenticate(request), productId(request.params), photoId(request.params), request.id)));
  // Public product photo: only when the product and its merchant are active and the photo is PUBLIC.
  app.get('/api/v1/public/merchant-products/:product_id/photos/:photo_id', { config: { rateLimit: { max: 240, timeWindow: '1 minute' } } }, async (request, reply) => {
    const file = await variants.publicPhoto(productId(request.params), photoId(request.params));
    return reply.header('cache-control', 'public, max-age=3600').header('x-content-type-options', 'nosniff').type(file.mimeType).send(file.bytes);
  });
  app.post('/api/v1/merchant/products', async (request) => envelope(request, await service.createProduct(await authenticate(request), createProductSchema.parse(request.body), request.id)));
  app.get('/api/v1/merchant/products', async (request) => envelope(request, await service.listProducts(await authenticate(request), listProductsQuery.parse(request.query))));
  app.patch('/api/v1/merchant/products/:product_id', async (request) => envelope(request, await service.updateProduct(await authenticate(request), productId(request.params), updateProductSchema.parse(request.body), request.id)));

  app.get('/api/v1/merchant/orders', async (request) => paged(request, await service.listOrders(await authenticate(request), listOrdersQuery.parse(request.query))));
  app.get('/api/v1/merchant/orders/:order_id', async (request) => envelope(request, await service.getOrder(await authenticate(request), orderId(request.params))));
  app.post('/api/v1/merchant/orders/:order_id/advance', async (request) => {
    z.object({}).strict().parse(request.body ?? {});
    return envelope(request, await service.advancePrepStatus(await authenticate(request), orderId(request.params), request.id));
  });
  app.post('/api/v1/merchant/orders/:order_id/reject', async (request) => envelope(request, await service.rejectOrder(await authenticate(request), orderId(request.params), rejectOrderSchema.parse(request.body), request.id)));

  app.get('/api/v1/merchant/finance-summary', async (request) => envelope(request, await service.getFinanceSummary(await authenticate(request), financeSummaryQuery.parse(request.query))));
  app.get('/api/v1/merchant/settlements', async (request) => {
    const result = await service.getSettlements(await authenticate(request), settlementsQuery.parse(request.query));
    return { data: { balance_amount: result.balance_amount, entries: result.entries }, meta: { request_id: request.id, page: result.page } };
  });

  app.post('/api/v1/merchant/promos', async (request) => envelope(request, await service.createPromo(await authenticate(request), createPromoSchema.parse(request.body), request.id)));
  app.get('/api/v1/merchant/promos', async (request) => envelope(request, await service.listPromos(await authenticate(request), listPromosQuery.parse(request.query))));
  app.patch('/api/v1/merchant/promos/:promo_id', async (request) => envelope(request, await service.updatePromo(await authenticate(request), promoId(request.params), updatePromoSchema.parse(request.body), request.id)));

  app.post('/api/v1/merchant/options', async (request) => envelope(request, await service.createOptionGroup(await authenticate(request), createOptionGroupSchema.parse(request.body), request.id)));
  app.get('/api/v1/merchant/options', async (request) => envelope(request, await service.listOptionGroups(await authenticate(request), listOptionGroupsQuery.parse(request.query))));
  app.patch('/api/v1/merchant/options/:group_id', async (request) => envelope(request, await service.updateOptionGroup(await authenticate(request), groupId(request.params), updateOptionGroupSchema.parse(request.body), request.id)));
  app.delete('/api/v1/merchant/options/:group_id', async (request) => envelope(request, await service.deleteOptionGroup(await authenticate(request), groupId(request.params), request.id)));
  app.post('/api/v1/merchant/options/:group_id/choices', async (request) => envelope(request, await service.createOptionChoice(await authenticate(request), groupId(request.params), createOptionChoiceSchema.parse(request.body), request.id)));
  app.patch('/api/v1/merchant/option-choices/:choice_id', async (request) => envelope(request, await service.updateOptionChoice(await authenticate(request), choiceId(request.params), updateOptionChoiceSchema.parse(request.body), request.id)));

  app.get('/api/v1/admin/merchant-branches', async (request) => { const result = await service.adminListBranches(await authenticate(request), adminListBranchesQuery.parse(request.query)); return { data: result.data, meta: { request_id: request.id, page: result.page } }; });
  app.patch('/api/v1/admin/merchant-branches/:branch_id/region', async (request) => envelope(request, await service.adminSetBranchRegion(await authenticate(request), branchId(request.params), setBranchRegionSchema.parse(request.body), request.id)));

  // ---- Marketplace banner ads (Owner decision, 27 Sep 2026) -------------------------------------------
  const placementId = (params: unknown): string => z.object({ placement_id: z.string().uuid() }).parse(params).placement_id;
  const submissionId = (params: unknown): string => z.object({ submission_id: z.string().uuid() }).parse(params).submission_id;

  app.post('/api/v1/admin/banner-placements', async (request) => envelope(request, await service.createBannerPlacement(await authenticate(request), createPlacementSchema.parse(request.body), request.id)));
  app.get('/api/v1/admin/banner-placements', async (request) => envelope(request, await service.listBannerPlacements(await authenticate(request))));
  app.patch('/api/v1/admin/banner-placements/:placement_id', async (request) => envelope(request, await service.updateBannerPlacement(await authenticate(request), placementId(request.params), updatePlacementSchema.parse(request.body), request.id)));
  app.get('/api/v1/admin/banner-submissions', async (request) => {
    const data = await service.listBannerSubmissions(await authenticate(request), listSubmissionsQuery.parse(request.query));
    return { data, meta: { request_id: request.id, page: { limit: data.length, has_more: false, next_cursor: null, counts: await countByColumn(db, merchantBannerSubmissions, merchantBannerSubmissions.status, isNull(merchantBannerSubmissions.deletedAt)) } } };
  });
  app.post('/api/v1/admin/banner-submissions/:submission_id/approve', async (request) => {
    z.object({}).strict().parse(request.body ?? {});
    return envelope(request, await service.approveBannerSubmission(await authenticate(request), submissionId(request.params), request.id));
  });
  app.post('/api/v1/admin/banner-submissions/:submission_id/reject', async (request) => envelope(request, await service.rejectBannerSubmission(await authenticate(request), submissionId(request.params), rejectSubmissionSchema.parse(request.body), request.id)));

  app.get('/api/v1/merchant/banner-placements', async (request) => envelope(request, await service.listActiveBannerPlacements(await authenticate(request))));
  app.post('/api/v1/merchant/banner-submissions', { bodyLimit: 1_600_000 }, async (request) => envelope(request, await service.createBannerSubmission(await authenticate(request), createSubmissionSchema.parse(request.body), request.id)));
  app.get('/api/v1/merchant/banner-submissions', async (request) => envelope(request, await service.listOwnBannerSubmissions(await authenticate(request))));
  app.post('/api/v1/merchant/banner-submissions/:submission_id/resubmit-proof', { bodyLimit: 800_000 }, async (request) => envelope(request, await service.resubmitBannerProof(await authenticate(request), submissionId(request.params), resubmitProofSchema.parse(request.body), request.id)));

  app.get('/api/v1/public/marketplace/banners', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (request, reply) => reply.header('cache-control', 'public, max-age=60').send(envelope(request, await service.listPublicBanners())));
  app.get('/api/v1/public/marketplace/banners/:submission_id/image', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (request, reply) => {
    const file = await service.publicBannerImage(submissionId(request.params));
    return reply.header('cache-control', 'public, max-age=120').header('x-content-type-options', 'nosniff').header('content-security-policy', "default-src 'none'; sandbox").type(file.mimeType).send(file.bytes);
  });
}
