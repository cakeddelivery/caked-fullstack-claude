import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Database } from '../../db/client.js';
import { createMarketplaceService } from './service.js';

const listMerchantsQuery = z.object({
  merchant_type: z.enum(['FOOD', 'SHOP']).optional(), area_id: z.string().uuid().optional(), category_id: z.string().uuid().optional(), q: z.string().trim().max(120).optional(),
  sort: z.enum(['rating', 'newest']).optional(), limit: z.coerce.number().int().min(1).max(100).optional(),
}).strict();

/** Public discovery only — browsing the Marketplace needs no session, matching Guest checkout (AGENTS.md §5.2). */
export function registerMarketplaceRoutes(app: FastifyInstance, db: Database) {
  const service = createMarketplaceService(db);
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  const uuidParam = (params: unknown, name: string): string => z.object({ [name]: z.string().uuid() }).parse(params)[name]!;

  app.get('/api/v1/marketplace/merchants', async (request) => envelope(request, await service.listMerchants(listMerchantsQuery.parse(request.query))));
  app.get('/api/v1/marketplace/search', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (request) => envelope(request, await service.search(z.object({ q: z.string().trim().min(2).max(120) }).strict().parse(request.query).q)));
  app.get('/api/v1/marketplace/merchants/by-slug/:slug', { config: { rateLimit: { max: 120, timeWindow: '1 minute', keyGenerator: (request: FastifyRequest) => request.ip } } }, async (request) => envelope(request, await service.getMerchantBySlug(z.object({ slug: z.string().trim().min(1).max(160) }).parse(request.params).slug)));
  app.get('/api/v1/marketplace/merchants/:merchant_id/branches', async (request) => envelope(request, await service.listBranches(uuidParam(request.params, 'merchant_id'))));
  app.get('/api/v1/marketplace/branches/:branch_id/products', async (request) => envelope(request, await service.listProducts(uuidParam(request.params, 'branch_id'))));
  app.get('/api/v1/marketplace/branches/:branch_id/regions', async (request) => envelope(request, await service.listRegions(uuidParam(request.params, 'branch_id'), z.object({ detail: z.enum(['0', '1']).optional() }).parse(request.query).detail === '1')));
}
