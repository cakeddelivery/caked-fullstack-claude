import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Config } from '../../config/env.js';
import type { Database } from '../../db/client.js';
import type { Principal } from '../auth/service.js';
import { createPushService, subscriptionSchema } from './service.js';

type Authenticate = (request: FastifyRequest) => Promise<Principal>;
const token = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) });
const publicLimit = { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } };

export function registerPushRoutes(app: FastifyInstance, db: Database, config: Config, authenticate: Authenticate): void {
  const service = createPushService(db, config);
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  const userAgent = (request: FastifyRequest): string | undefined => (typeof request.headers['user-agent'] === 'string' ? request.headers['user-agent'].slice(0, 300) : undefined);

  app.get('/api/v1/public/push/vapid-key', publicLimit, (request) => envelope(request, service.vapidKey()));

  app.post('/api/v1/push/subscribe', async (request) => {
    const principal = await authenticate(request);
    const input = subscriptionSchema.parse(request.body);
    return envelope(request, await service.subscribe(principal, input, userAgent(request)));
  });

  app.post('/api/v1/public/orders/:token/push-subscribe', publicLimit, async (request) => {
    const input = subscriptionSchema.parse(request.body);
    return envelope(request, await service.portalSubscribe(token.parse(request.params).token, input, userAgent(request)));
  });
}
