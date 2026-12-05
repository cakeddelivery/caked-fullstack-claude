import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { FileStorage } from '../../adapters/storage.js';
import type { Config } from '../../config/env.js';
import type { Database } from '../../db/client.js';
import type { Principal } from '../auth/service.js';
import { createPortalService, requireCustomerSession } from './service.js';
import { RATING_REASON_CODES } from '../ratings/quality.js';

const token = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) });
const driverRatingSchema = z.object({ score: z.number().int().min(1).max(5), review: z.string().trim().min(1).max(500).optional(), reason: z.enum(RATING_REASON_CODES).optional() }).strict();
const ratingSchema = z.object({ score: z.number().int().min(1).max(5), review: z.string().trim().min(1).max(500).optional() }).strict();
const locationSchema = z.object({ latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180) }).strict();
// Public endpoints hold no session, so they get their own tight rate limit on top of the global one.
const limit = { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } };

export function registerPortalRoutes(app: FastifyInstance, db: Database, config: Config, storage: FileStorage, authenticate: (request: FastifyRequest) => Promise<Principal>) {
  const service = createPortalService(db, config, storage);
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  const requireCustomer = (request: FastifyRequest, purpose: string) => requireCustomerSession(authenticate, request, purpose);

  app.get('/api/v1/public/orders/:token', limit, async (request) => envelope(request, await service.view(token.parse(request.params).token)));
  // Order history reached from an invoice link: scoped to that link's customer, with its own tighter limit.
  const historyLimit = { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } };
  const historyQuery = z.object({ limit: z.coerce.number().int().min(1).max(50).default(20), cursor: z.string().max(400).optional(), page: z.coerce.number().int().min(1).max(10_000).optional() }).strict();
  app.get('/api/v1/public/orders/:token/history', historyLimit, async (request) => {
    const result = await service.history(token.parse(request.params).token, historyQuery.parse(request.query), request.id);
    return { data: { current_order_id: result.current_order_id, orders: result.orders }, meta: { request_id: request.id, page: result.page } };
  });
  app.get('/api/v1/public/orders/:token/history/:order_id', historyLimit, async (request) => {
    const params = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/), order_id: z.string().uuid() }).parse(request.params);
    return envelope(request, await service.historyOrder(params.token, params.order_id, request.id));
  });
  app.get('/api/v1/public/drivers/:driver_id/photo', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (request, reply) => {
    const file = await service.listedDriverPhoto(z.object({ driver_id: z.string().uuid() }).parse(request.params).driver_id);
    return reply.header('cache-control', 'private, max-age=300').header('x-content-type-options', 'nosniff').header('content-security-policy', "default-src 'none'; sandbox").type(file.mimeType).send(file.bytes);
  });
  app.get('/api/v1/public/orders/:token/driver-photo', limit, async (request, reply) => {
    const file = await service.driverPhoto(token.parse(request.params).token);
    return reply.header('cache-control', 'private, no-store').header('x-content-type-options', 'nosniff').header('content-security-policy', "default-src 'none'; sandbox").type(file.mimeType).send(file.bytes);
  });
  app.get('/api/v1/public/orders/:token/nota', limit, async (request, reply) => {
    const file = await service.notaPhoto(token.parse(request.params).token);
    return reply.header('cache-control', 'private, no-store').header('content-disposition', 'inline').header('x-content-type-options', 'nosniff').header('content-security-policy', "default-src 'none'; sandbox").type(file.mimeType).send(file.bytes);
  });
  app.get('/api/v1/public/orders/:token/item-photo', limit, async (request, reply) => {
    const file = await service.itemPhoto(token.parse(request.params).token, z.object({ recipient: z.coerce.number().int().min(0).max(9).default(0) }).parse(request.query).recipient);
    return reply.header('cache-control', 'private, no-store').header('content-disposition', 'inline').header('x-content-type-options', 'nosniff').header('content-security-policy', "default-src 'none'; sandbox").type(file.mimeType).send(file.bytes);
  });
  app.get('/api/v1/public/orders/:token/payment-proof', limit, async (request, reply) => {
    const file = await service.paymentProof(token.parse(request.params).token);
    return reply.header('cache-control', 'private, no-store').header('content-disposition', 'inline').header('x-content-type-options', 'nosniff').header('content-security-policy', "default-src 'none'; sandbox").type(file.mimeType).send(file.bytes);
  });
  app.post('/api/v1/public/orders/:token/reward-claim', limit, async (request) => {
    z.object({}).strict().parse(request.body ?? {});
    // Owner, 25 Okt 2026: claiming needs a signed-in Customer (WhatsApp code), not just possession of the invoice link.
    const principal = await requireCustomer(request, 'mengklaim gratis ongkir');
    return envelope(request, await service.claim(token.parse(request.params).token, principal, request.id));
  });
  app.post('/api/v1/public/orders/:token/rating', limit, async (request) => envelope(request, await service.rate(token.parse(request.params).token, await requireCustomer(request, 'memberi penilaian'), driverRatingSchema.parse(request.body), request.id)));
  app.post('/api/v1/public/orders/:token/rating/edit', limit, async (request) => envelope(request, await service.editRating(token.parse(request.params).token, await requireCustomer(request, 'mengubah penilaian'), driverRatingSchema.parse(request.body), request.id)));
  app.post('/api/v1/public/orders/:token/rating/merchant', limit, async (request) => envelope(request, await service.rateMerchant(token.parse(request.params).token, await requireCustomer(request, 'memberi penilaian'), ratingSchema.parse(request.body), request.id)));
  app.post('/api/v1/public/orders/:token/location', limit, async (request) => envelope(request, await service.shareLocation(token.parse(request.params).token, locationSchema.parse(request.body), request.id)));
  return service;
}
