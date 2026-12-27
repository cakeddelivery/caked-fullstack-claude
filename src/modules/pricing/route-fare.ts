import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import type { Database } from '../../db/client.js';
import { appSettings, areas } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import type { Principal } from '../auth/service.js';
import { authorize } from '../rbac/policy.js';
import { loadPricingContext } from './context.js';
import { locate } from '../regionmap/service.js';
import { ceilToThousand, computeQuote } from './quote.js';
import { serviceWindow } from './window.js';

/**
 * Percobaan ongkir Rute OSRM (Cak Ed, 7 Des 2026, tahap 1: satu titik A ke satu titik B).
 * Ongkir = jarak jalan OSRM x tarif per km, dibulatkan KE ATAS kelipatan Rp1.000, minimum Rp7.000. Tarif per km Rp1.950 dikalibrasi dari
 * tarif region yang ada (79% region selisih <= 10%). Tahap ini hanya layar uji di Cek Ongkir; order nyata tetap memakai tarif region.
 */
export const ROUTE_FARE_KEY = 'ongkir_route';
export type RouteFareConfig = { per_km: number; minimum: number; osrm_url: string; osrm_car_url?: string | undefined; osrm_motor_url?: string | undefined; /** Ongkir rute di marketplace (Send/Bike/Car). Mati bawaan: Cak Ed 14 Des 2026, marketplace memakai ongkir region sampai Admin selesai memvalidasi rute. */ marketplace_route: boolean };
export const DEFAULT_ROUTE_FARE: RouteFareConfig = { per_km: 1950, minimum: 7000, osrm_url: 'https://router.project-osrm.org', marketplace_route: false };
export type LatLng = { latitude: number; longitude: number };
export type RouteLeg = { distance_km: number; duration_minutes: number; /** [lng, lat] points of the road, thinned to at most ~1.200 points for the map. */ geometry: [number, number][] };

const configSchema = z.object({
  per_km: z.number().int().min(100).max(20_000),
  minimum: z.number().int().min(0).max(100_000).refine((value) => value % 1000 === 0, 'Minimum kelipatan Rp1.000.'),
  osrm_url: z.string().trim().url().max(200).refine((value) => /^https?:\/\//.test(value), 'Alamat harus http atau https.'),
  osrm_car_url: z.preprocess((v) => (v === '' || v === null ? undefined : v), z.string().trim().url().max(200).refine((value) => /^https?:\/\//.test(value), 'Alamat harus http atau https.').optional()),
  osrm_motor_url: z.preprocess((v) => (v === '' || v === null ? undefined : v), z.string().trim().url().max(200).refine((value) => /^https?:\/\//.test(value), 'Alamat harus http atau https.').optional()),
  marketplace_route: z.boolean().default(false),
}).strict();
const point = z.object({ latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180) }).strict();
const testSchema = z.object({
  from: point, to: point,
  service_code: z.enum(['ED_FOOD', 'ED_SHOP', 'ED_SEND', 'ED_BIKE', 'ED_CAR']).default('ED_FOOD'),
  origin_region: z.string().trim().min(2).max(120).optional(),
  destination_region: z.string().trim().min(2).max(120).optional(),
}).strict();

export async function loadRouteFareConfig(db: Database): Promise<RouteFareConfig> {
  const [row] = await db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, ROUTE_FARE_KEY));
  const parsed = configSchema.safeParse({ ...DEFAULT_ROUTE_FARE, ...((row?.value ?? {}) as object) });
  return parsed.success ? parsed.data : DEFAULT_ROUTE_FARE;
}

/** Base ongkir of a road distance: rounded up to Rp1.000 and never under the minimum. */
export function routeBaseFare(distanceKm: number, config: Pick<RouteFareConfig, 'per_km' | 'minimum'>): number {
  return Math.max(config.minimum, ceilToThousand(Math.round(distanceKm * config.per_km * 1000) / 1000));
}

/** Ongkir the customer pays: the base fare with the service's Pengali first, rounded up to Rp1.000 (same order as the region tariff). */
export function routeDeliveryFee(baseFare: number, service: { fareRatio: number; minimumFare: number }): number {
  return ceilToThousand(Math.max(service.minimumFare, baseFare * service.fareRatio));
}

/** The OSRM server of a service: the car server for Ed Car, the motor server for every other service (each falls back to `osrm_url`). */
export function osrmUrlFor(config: Pick<RouteFareConfig, 'osrm_url' | 'osrm_car_url' | 'osrm_motor_url'>, serviceCode: string): string {
  return (serviceCode === 'ED_CAR' ? config.osrm_car_url : config.osrm_motor_url) || config.osrm_url;
}

/** Road classes a service must not use: motor services avoid toll roads (motorway); the car may use everything. */
export function excludeFor(serviceCode: string): string | undefined {
  return serviceCode === 'ED_CAR' ? undefined : 'motorway';
}

type OsrmBody = { code?: string; routes?: { distance: number; duration: number; legs?: { distance: number; duration: number }[]; geometry?: { coordinates?: [number, number][] } }[]; distances?: (number | null)[][]; sources?: { distance?: number }[] };

/** Sends an OSRM GET with the `exclude` option; a server that rejects it (no such class) is retried once without it and the answer says so. */
export async function osrmGet(url: string, exclude: string | undefined, fetcher: typeof fetch): Promise<{ body: OsrmBody; response: Response; excludeApplied: boolean }> {
  const call = async (target: string) => {
    const response = await fetcher(target, { signal: AbortSignal.timeout(8000), headers: { 'user-agent': 'cak-ed-ongkir/1.0' } });
    return { response, body: (await response.json()) as OsrmBody };
  };
  if (exclude) {
    try {
      const first = await call(url + (url.includes('?') ? '&' : '?') + 'exclude=' + exclude);
      if (first.response.ok && first.body?.code === 'Ok') return { ...first, excludeApplied: true };
    } catch { /* fall through to the plain call */ }
  }
  return { ...(await call(url)), excludeApplied: false };
}

export type RoutePath = { distance_km: number; duration_minutes: number; geometry: [number, number][]; legs: { distance_km: number; duration_minutes: number }[]; exclude_applied: boolean };

/** One OSRM /route call through several waypoints in order (0, B..., C): the whole road line plus each leg. */
export async function fetchRoutePath(osrmUrl: string, points: readonly LatLng[], exclude: string | undefined, fetcher: typeof fetch = fetch): Promise<RoutePath> {
  const path = points.map((point) => point.longitude + ',' + point.latitude).join(';');
  const url = osrmUrl.replace(/\/+$/, '') + '/route/v1/driving/' + path + '?overview=full&geometries=geojson';
  try {
    const { body, response, excludeApplied } = await osrmGet(url, exclude, fetcher);
    const route = body.routes?.[0];
    if (!response.ok || body.code !== 'Ok' || !route) throw new Error(body.code ?? String(response.status));
    const line = route.geometry?.coordinates ?? [];
    const step = Math.max(1, Math.ceil(line.length / 2400));
    const geometry = line.filter((_, index) => index % step === 0 || index === line.length - 1).map(([lng, lat]) => [Math.round(lng * 1e6) / 1e6, Math.round(lat * 1e6) / 1e6] as [number, number]);
    return {
      distance_km: Math.round(route.distance / 10) / 100, duration_minutes: Math.round(route.duration / 6) / 10, geometry, exclude_applied: excludeApplied,
      legs: (route.legs ?? []).map((leg) => ({ distance_km: Math.round(leg.distance / 10) / 100, duration_minutes: Math.round(leg.duration / 6) / 10 })),
    };
  } catch (error) {
    throw new AppError(424, 'ROUTE_UNAVAILABLE', 'Rute jalan belum bisa dihitung. Server OSRM (' + hostOf(osrmUrl) + ') tidak terjangkau atau tidak menemukan jalan antar titik itu. Cek Alamat Server OSRM di Pengaturan Tarif Rute.', { reason: error instanceof Error ? error.message : 'unknown' });
  }
}

function hostOf(value: string): string {
  try { return new URL(value).host; } catch { return value; }
}

/** One OSRM /route call (shortest driving route A to B). Failures become a plain 424 message, never a hang. */
export async function fetchRouteLeg(osrmUrl: string, from: LatLng, to: LatLng, fetcher: typeof fetch = fetch): Promise<RouteLeg> {
  const url = osrmUrl.replace(/\/+$/, '') + '/route/v1/driving/' + from.longitude + ',' + from.latitude + ';' + to.longitude + ',' + to.latitude + '?overview=full&geometries=geojson';
  try {
    const response = await fetcher(url, { signal: AbortSignal.timeout(8000), headers: { 'user-agent': 'cak-ed-ongkir/1.0' } });
    const body = (await response.json()) as { code?: string; routes?: { distance: number; duration: number; geometry?: { coordinates?: [number, number][] } }[] };
    const leg = body.routes?.[0];
    if (!response.ok || body.code !== 'Ok' || !leg) throw new Error(body.code ?? String(response.status));
    const line = leg.geometry?.coordinates ?? [];
    const step = Math.max(1, Math.ceil(line.length / 1200));
    const geometry = line.filter((_, index) => index % step === 0 || index === line.length - 1).map(([lng, lat]) => [Math.round(lng * 1e6) / 1e6, Math.round(lat * 1e6) / 1e6] as [number, number]);
    return { distance_km: Math.round(leg.distance / 10) / 100, duration_minutes: Math.round(leg.duration / 6) / 10, geometry };
  } catch (error) {
    throw new AppError(424, 'ROUTE_UNAVAILABLE', 'Rute jalan belum bisa dihitung. Server OSRM (' + hostOf(osrmUrl) + ') tidak terjangkau atau tidak menemukan jalan antar dua titik itu. Cek Alamat Server OSRM di Pengaturan Tarif Rute.', { reason: error instanceof Error ? error.message : 'unknown' });
  }
}

/** The same NO LAMKOT region-tariff ongkir the order flow would charge between two regions, or the reason it cannot be priced. */
export function regionTariffFee(context: Awaited<ReturnType<typeof loadPricingContext>>, originRegion: string, destinationRegion: string): { fee: number | null; note: string | null } {
  try {
    const quote = computeQuote({
      tariff_type: 'NO_LAMKOT', route: 'BEDA_ARAH', destination_region: destinationRegion, origin_region: originRegion,
      order_count: 0, extra_stops: 0, waiting_minutes: 0, rain: false, round_trip: false, parking_amount: 0, ...serviceWindow(context.hours, new Date()),
    }, context.rates, context.rules);
    return { fee: quote.deliveryFee, note: null };
  } catch (error) {
    return { fee: null, note: error instanceof AppError ? error.message : 'Tarif region tidak bisa dihitung.' };
  }
}

export type PointRegion = { region_name: string | null; match: 'INSIDE' | 'OVERLAP' | 'NONE'; tariffs: { LAMKOT: number | null; NO_LAMKOT: number | null } };

/** Which Peta Region region a map point falls in, with the region's ongkir tariffs from Master Ongkir (the region system the order flow prices by). */
export async function pointRegion(db: Database, context: Awaited<ReturnType<typeof loadPricingContext>>, point: LatLng): Promise<PointRegion> {
  const found = await locate(db, point.latitude, point.longitude);
  const first = found.regions[0];
  if (found.match !== 'INSIDE' || !first) return { region_name: found.match === 'OVERLAP' ? found.regions.map((region) => region.region_name).join(' / ') : null, match: found.match, tariffs: { LAMKOT: null, NO_LAMKOT: null } };
  const amount = (type: 'LAMKOT' | 'NO_LAMKOT') => context.rates.find((rate) => rate.regionKey === first.region_key && rate.tariffType === type)?.amount ?? null;
  return { region_name: first.region_name, match: 'INSIDE', tariffs: { LAMKOT: amount('LAMKOT'), NO_LAMKOT: amount('NO_LAMKOT') } };
}

export function registerRouteFareRoutes(app: FastifyInstance, db: Database, authenticate: (request: FastifyRequest) => Promise<Principal>, fetcher?: typeof fetch) {
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  app.get('/api/v1/admin/settings/route-fare', async (request) => {
    const principal = await authenticate(request);
    await authorize(db, principal.userId, principal.sessionId, 'settings.tariff.read');
    return envelope(request, await loadRouteFareConfig(db));
  });
  app.put('/api/v1/admin/settings/route-fare', async (request) => {
    const principal = await authenticate(request);
    const actor = await authorize(db, principal.userId, principal.sessionId, 'masterdata.manage');
    const before = await loadRouteFareConfig(db);
    const input = configSchema.parse({ ...before, ...(request.body as object) });
    await db.transaction(async (tx) => {
      await tx.insert(appSettings).values({ key: ROUTE_FARE_KEY, value: input, updatedBy: actor.user.id })
        .onConflictDoUpdate({ target: appSettings.key, set: { value: input, updatedBy: actor.user.id, updatedAt: new Date() } });
      await writeAudit(tx, { actorId: actor.user.id, action: 'settings.route_fare.updated', entityType: 'app_setting', entityId: null, correlationId: request.id, before, after: input });
    });
    return envelope(request, input);
  });
  /** Read-only trial: the road distance, the Rute OSRM ongkir and, when both regions are given, the region tariff ongkir next to it. */
  app.post('/api/v1/admin/route-fare/test', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (request) => {
    const principal = await authenticate(request);
    await authorize(db, principal.userId, principal.sessionId, 'orders.read.all');
    const input = testSchema.parse(request.body);
    const config = await loadRouteFareConfig(db);
    const leg = await fetchRouteLeg(osrmUrlFor(config, input.service_code), input.from, input.to, fetcher);
    const [area] = await db.select({ id: areas.id }).from(areas).where(and(eq(areas.status, 'ACTIVE'), isNull(areas.deletedAt))).orderBy(areas.code).limit(1);
    if (!area) throw new AppError(422, 'AREA_NOT_READY', 'Belum ada area layanan yang aktif.');
    const context = await loadPricingContext(db, area.id, input.service_code);
    const baseFare = routeBaseFare(leg.distance_km, config);
    const routeFee = routeDeliveryFee(baseFare, context.rules.service);
    // The region of each point comes from the Peta Region boundaries; names typed in Cek Ongkir only fill in when a point lies outside the map.
    const [originPoint, destinationPoint] = await Promise.all([pointRegion(db, context, input.from), pointRegion(db, context, input.to)]);
    const originRegion = originPoint.match === 'INSIDE' ? originPoint.region_name : input.origin_region;
    const destinationRegion = destinationPoint.match === 'INSIDE' ? destinationPoint.region_name : input.destination_region;
    const { fee: regionFee, note: regionNote } = originRegion && destinationRegion
      ? regionTariffFee(context, originRegion, destinationRegion)
      : { fee: null, note: null };
    const difference = regionFee === null ? null : routeFee - regionFee;
    return envelope(request, {
      geometry: leg.geometry, origin: originPoint, destination: destinationPoint,
      distance_km: leg.distance_km, duration_minutes: leg.duration_minutes, per_km: config.per_km, minimum: config.minimum,
      base_fare: baseFare, pengali: context.rules.service.fareRatio, route_fee: routeFee,
      region_fee: regionFee, region_note: regionNote, difference, difference_percent: difference === null || !regionFee ? null : Math.round((difference / regionFee) * 1000) / 10,
    });
  });
}
