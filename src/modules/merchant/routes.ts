import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Database } from '../../db/client.js';
import type { Principal } from '../auth/service.js';
import { createMerchantService } from './service.js';

type Authenticate = (request: FastifyRequest) => Promise<Principal>;

const timeField = z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/, 'Format jam harus HH:MM');
const createProfileSchema = z.object({ name: z.string().trim().min(1).max(120), merchant_type: z.enum(['FOOD', 'SHOP']), area_id: z.string().uuid(), address: z.string().trim().min(1).max(500), contact_reference: z.string().trim().max(160).optional() }).strict();
const updateProfileSchema = z.object({ name: z.string().trim().min(1).max(120).optional(), contact_reference: z.string().trim().max(160).optional(), area_id: z.string().uuid().optional() }).strict();
const createBranchSchema = z.object({ name: z.string().trim().min(1).max(120), address: z.string().trim().min(1).max(500), latitude: z.number().min(-90).max(90).optional(), longitude: z.number().min(-180).max(180).optional(), opens_at: timeField.optional(), closes_at: timeField.optional() }).strict()
  .refine((value) => Boolean(value.opens_at) === Boolean(value.closes_at), { message: 'Jam buka dan jam tutup harus diisi bersamaan.', path: ['closes_at'] });
const updateBranchSchema = z.object({ name: z.string().trim().min(1).max(120).optional(), address: z.string().trim().min(1).max(500).optional(), latitude: z.number().min(-90).max(90).optional(), longitude: z.number().min(-180).max(180).optional(), operating_status: z.enum(['OPEN', 'CLOSED']).optional(), opens_at: timeField.nullable().optional(), closes_at: timeField.nullable().optional() }).strict()
  .refine((value) => value.opens_at === undefined && value.closes_at === undefined ? true : Boolean(value.opens_at) === Boolean(value.closes_at), { message: 'Jam buka dan jam tutup harus diisi atau dikosongkan bersamaan.', path: ['closes_at'] });
const createProductSchema = z.object({ branch_id: z.string().uuid(), name: z.string().trim().min(1).max(160), price: z.number().int().min(0), category: z.string().trim().max(80).optional(), description: z.string().trim().max(1000).optional(), sort_order: z.number().int().min(0).optional() }).strict();
const updateProductSchema = z.object({ name: z.string().trim().min(1).max(160).optional(), price: z.number().int().min(0).optional(), category: z.string().trim().max(80).optional(), description: z.string().trim().max(1000).optional(), sort_order: z.number().int().min(0).optional(), status: z.enum(['ACTIVE', 'INACTIVE']).optional() }).strict();
const listProductsQuery = z.object({ branch_id: z.string().uuid().optional() }).strict();
const adminListBranchesQuery = z.object({ needs_region: z.coerce.boolean().optional() }).strict();
const setBranchRegionSchema = z.object({ region_name: z.string().trim().min(1).max(120), tariff_type: z.enum(['LAMKOT', 'NO_LAMKOT']) }).strict();
const listOrdersQuery = z.object({ scope: z.enum(['active', 'history']).default('active'), limit: z.coerce.number().int().min(1).max(100).default(20), cursor: z.string().max(400).optional() }).strict();

export function registerMerchantRoutes(app: FastifyInstance, db: Database, authenticate: Authenticate) {
  const service = createMerchantService(db);
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  const paged = (request: FastifyRequest, result: { data: unknown; page: unknown }) => ({ data: result.data, meta: { request_id: request.id, page: result.page } });
  const branchId = (params: unknown): string => z.object({ branch_id: z.string().uuid() }).parse(params).branch_id;
  const productId = (params: unknown): string => z.object({ product_id: z.string().uuid() }).parse(params).product_id;
  const orderId = (params: unknown): string => z.object({ order_id: z.string().uuid() }).parse(params).order_id;

  app.post('/api/v1/merchant/profile', async (request) => envelope(request, await service.createProfile(await authenticate(request), createProfileSchema.parse(request.body), request.id)));
  app.get('/api/v1/merchant/profile', async (request) => envelope(request, await service.getProfile(await authenticate(request))));
  app.patch('/api/v1/merchant/profile', async (request) => envelope(request, await service.updateProfile(await authenticate(request), updateProfileSchema.parse(request.body), request.id)));

  app.post('/api/v1/merchant/branches', async (request) => envelope(request, await service.createBranch(await authenticate(request), createBranchSchema.parse(request.body), request.id)));
  app.get('/api/v1/merchant/branches', async (request) => envelope(request, await service.listBranches(await authenticate(request))));
  app.patch('/api/v1/merchant/branches/:branch_id', async (request) => envelope(request, await service.updateBranch(await authenticate(request), branchId(request.params), updateBranchSchema.parse(request.body), request.id)));

  app.post('/api/v1/merchant/products', async (request) => envelope(request, await service.createProduct(await authenticate(request), createProductSchema.parse(request.body), request.id)));
  app.get('/api/v1/merchant/products', async (request) => envelope(request, await service.listProducts(await authenticate(request), listProductsQuery.parse(request.query))));
  app.patch('/api/v1/merchant/products/:product_id', async (request) => envelope(request, await service.updateProduct(await authenticate(request), productId(request.params), updateProductSchema.parse(request.body), request.id)));

  app.get('/api/v1/merchant/orders', async (request) => paged(request, await service.listOrders(await authenticate(request), listOrdersQuery.parse(request.query))));
  app.get('/api/v1/merchant/orders/:order_id', async (request) => envelope(request, await service.getOrder(await authenticate(request), orderId(request.params))));
  app.post('/api/v1/merchant/orders/:order_id/advance', async (request) => {
    z.object({}).strict().parse(request.body ?? {});
    return envelope(request, await service.advancePrepStatus(await authenticate(request), orderId(request.params), request.id));
  });

  app.get('/api/v1/admin/merchant-branches', async (request) => envelope(request, await service.adminListBranches(await authenticate(request), adminListBranchesQuery.parse(request.query))));
  app.patch('/api/v1/admin/merchant-branches/:branch_id/region', async (request) => envelope(request, await service.adminSetBranchRegion(await authenticate(request), branchId(request.params), setBranchRegionSchema.parse(request.body), request.id)));
}
