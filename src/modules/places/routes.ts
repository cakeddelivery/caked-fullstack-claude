import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Config } from '../../config/env.js';
import type { Database } from '../../db/client.js';
import type { Principal } from '../auth/service.js';
import { authorize } from '../rbac/policy.js';
import { bumpPhoton, createGoogleSuggester, photonUsage } from './google.js';
import { createPlacesService } from './service.js';

type Authenticate = (request: FastifyRequest) => Promise<Principal>;

const searchQuery = z.object({
  q: z.string().trim().min(3).max(120),
  lat: z.coerce.number().min(-90).max(90).optional(),
  lon: z.coerce.number().min(-180).max(180).optional(),
  limit: z.coerce.number().int().min(1).max(8).default(6),
  session: z.string().trim().min(8).max(64).optional(),
}).strict();
const detailQuery = z.object({ place_id: z.string().trim().min(5).max(300), session: z.string().trim().min(8).max(64).optional() }).strict();

/**
 * Address suggestions. Public on purpose: guests check out in the Marketplace too. Google Places answers first (when keys are set and not used up),
 * Photon is the fallback (Cak Ed, 8 Des 2026). Returns place names only (no customer or driver data) and is rate-limited per client.
 * A Google suggestion carries a place_id and no point: the browser asks /places/detail once the customer picks it.
 */
export function registerPlacesRoutes(app: FastifyInstance, config: Config, fetcher?: typeof fetch, db?: Database, authenticate?: Authenticate) {
  const photon = createPlacesService(config.photonUrl, fetcher);
  const google = config.googlePlaces && db ? createGoogleSuggester(config.googlePlaces, db, fetcher) : null;
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });

  app.get('/api/v1/places/search', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (request) => {
    const params = searchQuery.parse(request.query);
    if (google) {
      const found = await google.search(params.q, params.session ?? 'anonymous-session', params.limit);
      if (found && found.length > 0) return envelope(request, found);
    }
    const places = await photon.search(params.q, params.lat, params.lon, params.limit);
    if (db) await bumpPhoton(db, new Date()).catch(() => undefined);
    return envelope(request, places);
  });

  app.get('/api/v1/places/detail', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (request) => {
    const params = detailQuery.parse(request.query);
    if (!google) return envelope(request, null);
    return envelope(request, await google.detail(params.place_id, params.session ?? 'anonymous-session'));
  });

  // Owner dashboard: this month's usage per key and the Photon fallback count.
  if (db && authenticate) {
    app.get('/api/v1/owner/places-usage', async (request) => {
      const principal = await authenticate(request);
      await authorize(db, principal.userId, principal.sessionId, 'owner.users.manage');
      const now = new Date();
      return envelope(request, { google: google ? await google.usage() : null, photon: { configured: Boolean(config.photonUrl), used: await photonUsage(db, now) } });
    });
  }
}
