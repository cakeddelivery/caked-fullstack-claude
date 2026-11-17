import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Config } from '../../config/env.js';
import type { Database } from '../../db/client.js';
import type { Principal } from '../auth/service.js';
import { createChatService } from './service.js';

type Authenticate = (request: FastifyRequest) => Promise<Principal>;

const orderId = (params: unknown): string => z.object({ order_id: z.string().uuid() }).parse(params).order_id;
const token = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) });
const messageSchema = z.object({ body: z.string().trim().min(1).max(1000) }).strict();
// Public (portal) endpoints hold no session, so they get their own tight rate limit on top of the global one — same as the rest of the portal module.
const publicLimit = { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } };

export function registerChatRoutes(app: FastifyInstance, db: Database, config: Config, authenticate: Authenticate): void {
  const service = createChatService(db, config);
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });

  app.get('/api/v1/driver/orders/:order_id/messages', async (request) => envelope(request, await service.driverList(await authenticate(request), orderId(request.params))));
  app.post('/api/v1/driver/orders/:order_id/messages', async (request) => {
    const principal = await authenticate(request);
    const input = messageSchema.parse(request.body);
    return envelope(request, await service.driverSend(principal, orderId(request.params), input.body));
  });

  app.get('/api/v1/driver/orders/:order_id/merchant-messages', async (request) => envelope(request, await service.driverMerchantList(await authenticate(request), orderId(request.params))));
  app.post('/api/v1/driver/orders/:order_id/merchant-messages', async (request) => {
    const principal = await authenticate(request);
    return envelope(request, await service.driverMerchantSend(principal, orderId(request.params), messageSchema.parse(request.body).body));
  });
  app.get('/api/v1/merchant/orders/:order_id/messages', async (request) => envelope(request, await service.merchantList(await authenticate(request), orderId(request.params))));
  app.post('/api/v1/merchant/orders/:order_id/messages', async (request) => {
    const principal = await authenticate(request);
    return envelope(request, await service.merchantSend(principal, orderId(request.params), messageSchema.parse(request.body).body));
  });
  app.get('/api/v1/admin/orders/:order_id/merchant-messages', async (request) => envelope(request, await service.adminMerchantList(await authenticate(request), orderId(request.params))));

  app.get('/api/v1/public/orders/:token/messages', publicLimit, async (request) => envelope(request, await service.portalList(token.parse(request.params).token)));
  app.post('/api/v1/public/orders/:token/messages', publicLimit, async (request) => {
    const input = messageSchema.parse(request.body);
    return envelope(request, await service.portalSend(token.parse(request.params).token, input.body));
  });
}
