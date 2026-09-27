import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { FileStorage } from '../../adapters/storage.js';
import type { Config } from '../../config/env.js';
import type { Database } from '../../db/client.js';
import { createPortalService } from './service.js';

const token = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) });
const ratingSchema = z.object({ score: z.number().int().min(1).max(5), review: z.string().trim().min(1).max(500).optional() }).strict();
const locationSchema = z.object({ latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180) }).strict();
// Public endpoints hold no session, so they get their own tight rate limit on top of the global one.
const limit = { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } };

export function registerPortalRoutes(app: FastifyInstance, db: Database, config: Config, storage: FileStorage) {
  const service = createPortalService(db, config, storage);
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });

  app.get('/api/v1/public/orders/:token', limit, async (request) => envelope(request, await service.view(token.parse(request.params).token)));
  app.get('/api/v1/public/orders/:token/payment-proof', limit, async (request, reply) => {
    const file = await service.paymentProof(token.parse(request.params).token);
    return reply.header('cache-control', 'private, no-store').header('content-disposition', 'inline').header('x-content-type-options', 'nosniff').header('content-security-policy', "default-src 'none'; sandbox").type(file.mimeType).send(file.bytes);
  });
  app.post('/api/v1/public/orders/:token/reward-claim', limit, async (request) => {
    z.object({}).strict().parse(request.body ?? {});
    return envelope(request, await service.claim(token.parse(request.params).token, request.id));
  });
  app.post('/api/v1/public/orders/:token/rating', limit, async (request) => envelope(request, await service.rate(token.parse(request.params).token, ratingSchema.parse(request.body), request.id)));
  app.post('/api/v1/public/orders/:token/rating/merchant', limit, async (request) => envelope(request, await service.rateMerchant(token.parse(request.params).token, ratingSchema.parse(request.body), request.id)));
  app.post('/api/v1/public/orders/:token/location', limit, async (request) => envelope(request, await service.shareLocation(token.parse(request.params).token, locationSchema.parse(request.body), request.id)));
  return service;
}
