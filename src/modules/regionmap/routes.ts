import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Database } from '../../db/client.js';
import { AppError } from '../../shared/errors.js';
import type { Principal } from '../auth/service.js';
import { authorize } from '../rbac/policy.js';
import { isGeometry } from './geo.js';
import { featuresFromGeoJson } from './match.js';
import { acceptAll, acceptBoundary, applyMatches, chooseOwner, ownerOptions, saveForRegionName, suggestBoundaries, boundariesInBox, exportBoundaries, importExported, importJob, listBoundaries, locate, rejectBoundary, removeBoundary, resolveOverlaps, saveManual, startOsmImport, summary } from './service.js';

type Authenticate = (request: FastifyRequest) => Promise<Principal>;
const uuid = z.string().uuid();

export function registerRegionMapRoutes(app: FastifyInstance, db: Database, authenticate: Authenticate, fetcher?: Parameters<typeof startOsmImport>[4]) {
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  const reader = async (request: FastifyRequest) => { const principal = await authenticate(request); await authorize(db, principal.userId, principal.sessionId, 'masterdata.read'); };
  const settingsReader = async (request: FastifyRequest) => { const principal = await authenticate(request); await authorize(db, principal.userId, principal.sessionId, 'settings.tariff.read'); };
  const writer = async (request: FastifyRequest) => { const principal = await authenticate(request); return (await authorize(db, principal.userId, principal.sessionId, 'masterdata.manage')).user.id; };

  app.get('/api/v1/admin/region-map/summary', async (request) => { await settingsReader(request); return envelope(request, await summary(db)); });
  app.get('/api/v1/admin/region-map/regions', async (request) => {
    await settingsReader(request);
    const query = z.object({ status: z.enum(['pending', 'not_found', 'active']).default('pending'), q: z.string().max(80).default(''), limit: z.coerce.number().int().min(1).max(100).default(50), offset: z.coerce.number().int().min(0).default(0) }).parse(request.query);
    return envelope(request, await listBoundaries(db, query.status, query.q, query.limit, query.offset));
  });
  app.get('/api/v1/admin/region-map/boundaries', async (request) => {
    await settingsReader(request);
    const q = z.object({ min_lng: z.coerce.number().min(-180).max(180), min_lat: z.coerce.number().min(-90).max(90), max_lng: z.coerce.number().min(-180).max(180), max_lat: z.coerce.number().min(-90).max(90) }).parse(request.query);
    return envelope(request, await boundariesInBox(db, { minLng: q.min_lng, minLat: q.min_lat, maxLng: q.max_lng, maxLat: q.max_lat }));
  });
  // Peta Region tahap B (Cak Ed, 30 Nov 2026): "Lokasi Saya" on the Marketplace and the admin order form turns a phone position into a region.
  // Public, like the region list and quotes; only region names leave (no boundary, no confidence).
  app.get('/api/v1/marketplace/locate', { config: { rateLimit: { max: 60, timeWindow: '1 minute', keyGenerator: (request: FastifyRequest) => request.ip } } }, async (request) => {
    const q = z.object({ lat: z.coerce.number().min(-90).max(90), lng: z.coerce.number().min(-180).max(180) }).parse(request.query);
    const found = await locate(db, q.lat, q.lng);
    const names = [...new Set(found.regions.map((item) => item.region_name))];
    return envelope(request, { match: names.length === 0 ? 'NONE' : names.length === 1 ? 'INSIDE' : 'OVERLAP', regions: names.map((region_name) => ({ region_name })) });
  });
  app.get('/api/v1/admin/region-map/locate', async (request) => {
    await reader(request);
    const q = z.object({ lat: z.coerce.number().min(-90).max(90), lng: z.coerce.number().min(-180).max(180) }).parse(request.query);
    return envelope(request, await locate(db, q.lat, q.lng));
  });
  app.get('/api/v1/admin/region-map/import', async (request) => { await settingsReader(request); return envelope(request, importJob()); });
  app.post('/api/v1/admin/region-map/import', async (request, reply) => {
    const actor = await writer(request);
    const input = z.object({ kabupaten: z.array(z.string().min(3).max(60)).max(10).optional(), restart: z.boolean().optional() }).strict().parse(request.body ?? {});
    return reply.code(202).send(envelope(request, startOsmImport(db, actor, input.kabupaten, request.id, fetcher, { restart: input.restart === true })));
  });
  // A GeoJSON file of village boundaries (OpenStreetMap export, BIG/BPS shapefile converted to GeoJSON, GADM): same matching as the online import.
  app.post('/api/v1/admin/region-map/import-file', { bodyLimit: 80 * 1024 * 1024, config: { rateLimit: { max: 6, timeWindow: '1 hour' } } }, async (request) => {
    const actor = await writer(request);
    const { features, skipped } = featuresFromGeoJson(request.body, isGeometry);
    if (features.length === 0) throw new AppError(422, 'NO_BOUNDARIES', 'Berkas tidak memuat batas desa yang bisa dibaca. Gunakan GeoJSON FeatureCollection dengan nama desa di properti.');
    const result = await applyMatches(db, actor, features, 'UPLOAD', skipped, request.id);
    return envelope(request, { ...result, overlaps: await resolveOverlaps(db, actor, request.id) });
  });
  // The result as one file, so the slow import is done once on staging and carried to production (Owner only).
  app.get('/api/v1/admin/region-map/export', async (request, reply) => {
    await writer(request);
    const name = 'peta-region-' + new Date().toISOString().slice(0, 10) + '.json';
    return reply.header('content-type', 'application/json; charset=utf-8').header('content-disposition', 'attachment; filename="' + name + '"').header('cache-control', 'no-store').send(JSON.stringify(await exportBoundaries(db)));
  });
  app.post('/api/v1/admin/region-map/import-export', { bodyLimit: 80 * 1024 * 1024, config: { rateLimit: { max: 6, timeWindow: '1 hour' } } }, async (request) => {
    const actor = await writer(request);
    const result = await importExported(db, actor, request.body, request.id);
    return envelope(request, { ...result, overlaps: await resolveOverlaps(db, actor, request.id) });
  });
  // Rapikan Tumpang Tindih: one point belongs to one region (Cak Ed, 30 Nov 2026).
  app.post('/api/v1/admin/region-map/resolve-overlaps', { config: { rateLimit: { max: 20, timeWindow: '1 hour' } } }, async (request) => {
    const actor = await writer(request);
    return envelope(request, await resolveOverlaps(db, actor, request.id));
  });
  app.post('/api/v1/admin/region-map/boundaries/accept-all', async (request) => {
    const actor = await writer(request);
    const input = z.object({ min_confidence: z.number().int().min(0).max(100).default(85) }).strict().parse(request.body ?? {});
    const result = await acceptAll(db, actor, input.min_confidence, request.id);
    return envelope(request, { ...result, overlaps: await resolveOverlaps(db, actor, request.id) });
  });
  app.post('/api/v1/admin/region-map/boundaries/:id/accept', async (request) => { const actor = await writer(request); return envelope(request, await acceptBoundary(db, actor, uuid.parse((request.params as { id: string }).id), request.id)); });
  app.post('/api/v1/admin/region-map/boundaries/:id/reject', async (request) => { const actor = await writer(request); return envelope(request, await rejectBoundary(db, actor, uuid.parse((request.params as { id: string }).id), request.id)); });
  // Desa kembar: which region owns this public village; the others are looked up again in their own kecamatan.
  app.get('/api/v1/admin/region-map/boundaries/:id/owners', async (request) => { await settingsReader(request); return envelope(request, await ownerOptions(db, uuid.parse((request.params as { id: string }).id))); });
  app.post('/api/v1/admin/region-map/boundaries/:id/owner', async (request) => {
    const actor = await writer(request);
    const input = z.union([z.object({ area_id: uuid, region_key: z.string().min(1).max(200) }).strict(), z.object({ none: z.literal(true) }).strict()]).parse(request.body ?? {});
    return envelope(request, await chooseOwner(db, actor, uuid.parse((request.params as { id: string }).id), 'none' in input ? null : input, request.id, fetcher));
  });
  app.delete('/api/v1/admin/region-map/boundaries/:id', async (request) => { const actor = await writer(request); return envelope(request, await removeBoundary(db, actor, uuid.parse((request.params as { id: string }).id), request.id)); });
  // A new region in Master Ongkir: public boundaries that fit its name, and the one the admin picked (or drew).
  app.get('/api/v1/admin/region-map/suggest', async (request) => {
    await writer(request);
    const q = z.object({ name: z.string().trim().min(3).max(120) }).parse(request.query);
    return envelope(request, await suggestBoundaries(db, q.name, fetcher));
  });
  app.put('/api/v1/admin/region-map/by-name', async (request) => {
    const actor = await writer(request);
    const input = z.object({ area_id: uuid, region_name: z.string().trim().min(1).max(120), geometry: z.unknown(), source_ref: z.string().max(200).nullish(), source_name: z.string().max(200).nullish() }).strict().parse(request.body);
    return envelope(request, await saveForRegionName(db, actor, input, request.id));
  });
  app.put('/api/v1/admin/region-map/manual', async (request) => {
    const actor = await writer(request);
    const input = z.object({ area_id: uuid, region_key: z.string().min(1).max(200), geometry: z.unknown() }).strict().parse(request.body);
    return envelope(request, await saveManual(db, actor, input, request.id));
  });
}
