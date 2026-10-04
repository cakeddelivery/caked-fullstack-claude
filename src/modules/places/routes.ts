import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Config } from '../../config/env.js';
import { createPlacesService } from './service.js';

const searchQuery = z.object({
  q: z.string().trim().min(3).max(120),
  lat: z.coerce.number().min(-90).max(90).optional(),
  lon: z.coerce.number().min(-180).max(180).optional(),
  limit: z.coerce.number().int().min(1).max(8).default(6),
}).strict();

/** Address suggestions. Public on purpose: guests check out in the Marketplace too. Returns place names only (no customer or driver data) and is rate-limited per client. */
export function registerPlacesRoutes(app: FastifyInstance, config: Config, fetcher?: typeof fetch) {
  const service = createPlacesService(config.photonUrl, fetcher);
  app.get('/api/v1/places/search', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (request) => {
    const params = searchQuery.parse(request.query);
    return { data: await service.search(params.q, params.lat, params.lon, params.limit), meta: { request_id: request.id } };
  });
}
