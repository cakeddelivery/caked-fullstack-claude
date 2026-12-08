import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import type { Database } from '../../db/client.js';
import { areas, geofenceConfigs } from '../../db/schema.js';
import { AppError } from '../../shared/errors.js';
import type { Principal } from '../auth/service.js';
import { authorize } from '../rbac/policy.js';
import { locate } from '../regionmap/service.js';
import { loadPricingContext } from './context.js';
import { ceilToThousand, rateInfo, routePairAmount, type PricingRules, type Rate, type RouteType, type TariffType } from './quote.js';
import { detectMany, osrmUrlFor, resolvePoint, type DetectPoint, type RouteDetection } from './route-detect.js';
import { excludeFor, fetchRoutePath, loadRouteFareConfig, type RoutePath } from './route-fare.js';

/**
 * Aturan baku banyak tempat (Cak Ed, 8 Des 2026). The tujuan with the highest NO LAMKOT ongkir is always the final destination (C), however
 * many places are added. Every other place is judged by its Rute against the road route from the titik nol (0) to C (simpang and angle, see
 * route-detect.ts) and costs what that Rute adds to C's ongkir: Beda arah its own tariff x Pengali, Searah 50% of its tariff, Sejalan the
 * Tambahan Sejalan. A LAMKOT place costs the master Tambah Tempat amount. Real orders keep their own pricing until Cak Ed has checked this.
 */
export function extraByRoute(route: RouteType, baseTariff: number, tariff: number, rules: PricingRules): number {
  const scaledBase = ceilToThousand(baseTariff * rules.service.fareRatio);
  return ceilToThousand(Math.max(0, routePairAmount(route, baseTariff, tariff, rules.service) - scaledBase));
}

const ROUTES = ['SEARAH', 'SEJALAN', 'BEDA_ARAH'] as const;
const place = z.object({
  latitude: z.number().min(-90).max(90).optional(), longitude: z.number().min(-180).max(180).optional(), region_name: z.string().trim().min(2).max(120).optional(),
  /** HRD override of the suggested Rute of this place. */
  route: z.enum(ROUTES).optional(),
}).strict().refine((value) => (value.latitude !== undefined && value.longitude !== undefined) || value.region_name !== undefined, { message: 'Isi koordinat atau nama region.' });
export const analyzeSchema = z.object({
  service_code: z.enum(['ED_FOOD', 'ED_SHOP', 'ED_SEND', 'ED_BIKE', 'ED_CAR']),
  origin: place, destination: place, extras: z.array(place).max(100).default([]),
}).strict();
export type AnalyzeInput = z.infer<typeof analyzeSchema>;

type Resolved = { key: string; label: string; region: string; region_source: 'POINT' | 'NAMA'; point: DetectPoint | null; tariff_type: TariffType; tariff: number | null; override: RouteType | undefined };
export type PlaceRow = {
  key: string; label: string; region: string; region_source: 'POINT' | 'NAMA'; tariff_type: TariffType; tariff: number | null; final_destination: boolean;
  route: RouteType | null; suggested_route: RouteType | null; rule: string | null; offset_m: number | null; angle_deg: number | null;
  basis: RouteDetection['basis'] | null; amount: number; note: string; needs_review: boolean; reasons: string[];
};

async function resolvePlace(db: Database, input: z.infer<typeof place>, key: string, label: string, rates: readonly Rate[]): Promise<Resolved> {
  let region = input.region_name ?? '';
  let source: Resolved['region_source'] = 'NAMA';
  let point: DetectPoint | null = null;
  if (input.latitude !== undefined && input.longitude !== undefined) {
    point = { latitude: input.latitude, longitude: input.longitude, source: 'POINT' };
    const found = await locate(db, input.latitude, input.longitude);
    const first = found.regions[0];
    if (found.match === 'INSIDE' && first) { region = first.region_name; source = 'POINT'; }
    else if (found.match === 'OVERLAP') throw new AppError(422, 'REGION_OVERLAP', label + ' berada di perbatasan dua region (' + found.regions.map((item) => item.region_name).join(' / ') + '). Pilih regionnya lewat metode Region.');
    else if (!region) throw new AppError(422, 'REGION_UNKNOWN', label + ' berada di luar Peta Region. Pilih regionnya lewat metode Region.');
  } else {
    try { point = await resolvePoint(db, { region_name: region }); } catch { point = null; }
  }
  let info;
  try { info = rateInfo(rates, region, undefined); } catch { info = null; }
  if (!info?.selected) throw new AppError(422, 'REGION_NOT_PRICED', 'Region ' + region + ' (' + label + ') tidak memiliki tarif aktif.');
  const noLamkot = info.isNoLamkot && info.noLamkot !== undefined;
  return { key, label, region, region_source: source, point, tariff_type: noLamkot ? 'NO_LAMKOT' : 'LAMKOT', tariff: noLamkot ? info.noLamkot!.amount : null, override: input.route };
}

/** Pure part: prices the resolved places by the rule above. `detections` are the Rute suggestions of the places that need one, by key. */
export function priceExtras(input: { places: readonly Resolved[]; base: Resolved | null; detections: ReadonlyMap<string, RouteDetection>; rules: PricingRules }): PlaceRow[] {
  const fixed = input.rules.charges.EXTRA_STOP?.fixedAmount ?? 0;
  return input.places.map((item) => {
    const isBase = input.base !== null && item.key === input.base.key;
    const common = { key: item.key, label: item.label, region: item.region, region_source: item.region_source, tariff_type: item.tariff_type, tariff: item.tariff, final_destination: isBase };
    if (isBase) return { ...common, route: null, suggested_route: null, rule: null, offset_m: null, angle_deg: null, basis: null, amount: 0, note: 'Tujuan Terakhir (Ongkir Tertinggi)', needs_review: false, reasons: [] };
    // Cak Ed, 8 Des 2026: the order's own destination (Tujuan) in a LAMKOT region is not a charge; only the added places are.
    if (item.key === 'D0' && item.tariff === null) return { ...common, route: null, suggested_route: null, rule: null, offset_m: null, angle_deg: null, basis: null, amount: 0, note: 'Tujuan LAMKOT (Bukan Charge)', needs_review: false, reasons: [] };
    if (item.tariff === null || !input.base || input.base.tariff === null) return { ...common, route: null, suggested_route: null, rule: null, offset_m: null, angle_deg: null, basis: null, amount: fixed, note: 'Tambah Tempat LAMKOT', needs_review: false, reasons: [] };
    const detection = input.detections.get(item.key);
    const suggested = detection?.route ?? null;
    const route: RouteType = item.override ?? suggested ?? 'BEDA_ARAH';
    const reasons = [...(detection?.reasons ?? []).filter((reason) => reason.includes('tempat ini') || reason.includes('garis lurus'))];
    if (!detection) reasons.push('Titik tempat ini atau tujuan terakhir belum diketahui, jadi Rute memakai Beda Arah. Mohon cek.');
    return {
      ...common, route, suggested_route: suggested, rule: detection?.rule ?? null, offset_m: detection?.offset_m ?? null, angle_deg: detection?.angle_deg ?? null, basis: detection?.basis ?? null,
      amount: extraByRoute(route, input.base.tariff, item.tariff, input.rules), note: item.override ? 'Rute Dikoreksi' : 'Rute Otomatis',
      needs_review: !item.override && (detection?.needs_review ?? true), reasons: item.override ? [] : reasons,
    };
  });
}

const hostName = (value: string): string => { try { return new URL(value).host; } catch { return value; } };

/** The titik nol of an area (the centre of its geofence), or null when the area has none. */
export async function areaTitikNol(db: Database, areaId: string): Promise<DetectPoint | null> {
  const [fence] = await db.select({ lat: geofenceConfigs.latitude, lng: geofenceConfigs.longitude }).from(geofenceConfigs).where(and(eq(geofenceConfigs.areaId, areaId), eq(geofenceConfigs.status, 'ACTIVE'), isNull(geofenceConfigs.deletedAt)));
  return fence ? { latitude: Number(fence.lat), longitude: Number(fence.lng), source: 'POINT' } : null;
}

async function firstAreaId(db: Database): Promise<string> {
  const [area] = await db.select({ id: areas.id }).from(areas).where(and(eq(areas.status, 'ACTIVE'), isNull(areas.deletedAt))).orderBy(areas.code).limit(1);
  if (!area) throw new AppError(422, 'AREA_NOT_READY', 'Belum ada area layanan yang aktif.');
  return area.id;
}

/** The whole analysis of Cek Ongkir; the driver order flow reuses it for the Rute the system suggests (options.areaId = the order's area). */
export async function analyzePlaces(db: Database, input: AnalyzeInput, fetcher: typeof fetch | undefined, options: { areaId?: string } = {}) {
    const areaId = options.areaId ?? await firstAreaId(db);
    const context = await loadPricingContext(db, areaId, input.service_code);
    const config = await loadRouteFareConfig(db);
    const origin = await resolvePlace(db, input.origin, 'P0', 'Titik Nol', context.rates);
    const places: Resolved[] = [];
    places.push(await resolvePlace(db, input.destination, 'D0', 'Tujuan', context.rates));
    for (const [index, extra] of input.extras.entries()) places.push(await resolvePlace(db, extra, 'X' + String(index + 1), 'Tempat ' + String(index + 1), context.rates));

    // The final destination C: the NO LAMKOT place with the highest ongkir (the first one on a tie); without any NO LAMKOT place the order is LAMKOT.
    let base: Resolved | null = null;
    for (const item of places) if (item.tariff !== null && (base === null || item.tariff > (base.tariff ?? 0))) base = item;
    const orderTariff: TariffType = origin.tariff_type === 'NO_LAMKOT' && base ? 'NO_LAMKOT' : 'LAMKOT';
    // Cak Ed, 8 Des 2026: in the area the titik nol is still the 0 of every Rute even when the pickup, the destination and all added places are NO LAMKOT.
    const areaZero = origin.tariff_type === 'NO_LAMKOT' ? await areaTitikNol(db, areaId) : null;
    const zero: DetectPoint | null = areaZero ?? origin.point;

    const detections = new Map<string, RouteDetection>();
    const vias = places.filter((item) => base && item.key !== base.key && item.tariff !== null && base.tariff !== null);
    if (base && zero && base.point && vias.length > 0 && vias.every((item) => item.point)) {
      const found = await detectMany({ origin: zero, to: base.point, vias: vias.map((item) => item.point!), osrmUrl: osrmUrlFor(config, input.service_code), exclude: excludeFor(input.service_code) }, fetcher);
      vias.forEach((item, index) => { const detection = found[index]; if (detection) detections.set(item.key, detection); });
    }
    const rows = priceExtras({ places, base, detections, rules: context.rules });
    const extraRows = rows.filter((row) => !row.final_destination);
    // What the quote needs: an order with NO LAMKOT titik nol takes C as its destination; a LAMKOT order keeps its own destination and takes C as the tariff basis (order campuran).
    const quoteDestination = orderTariff === 'NO_LAMKOT' || !base ? (base ?? places[0]!) : places[0]!;
    const quoteExtras = extraRows.filter((row) => !(row.key === 'D0' && row.tariff_type === 'LAMKOT'));
    let geometry: [number, number][] | null = null;
    let leg: { distance_km: number; duration_minutes: number } | null = null;
    let waypoints: { key: string; label: string; region: string }[] = [];
    let legs: { from: string; to: string; distance_km: number; duration_minutes: number }[] = [];
    let excludeApplied: boolean | null = null;
    let routeError: string | null = null;
    // Without any NO LAMKOT place (a LAMKOT-only order) the road still goes through every place to the Tujuan.
    const end = base ?? places[0] ?? null;
    if (zero && end?.point) {
      // The road is drawn in visiting order: titik nol, the other places by how far along the road they lie, then C.
      // Every place with a point is on the line, LAMKOT places too (they are only priced differently); order by distance from the titik nol.
      const away = (item: Resolved): number => Math.hypot((item.point!.longitude - zero.longitude) * Math.cos(zero.latitude * Math.PI / 180), item.point!.latitude - zero.latitude);
      const order = places.filter((item) => item.point && item.key !== end.key).sort((a, b) => away(a) - away(b));
      const stops = [{ key: origin.key, label: areaZero ? 'Titik Nol Area' : origin.label, region: areaZero ? 'Titik Nol Area' : origin.region, point: zero }, ...order.map((item) => ({ key: item.key, label: item.label, region: item.region, point: item.point! })), { key: end.key, label: end.label, region: end.region, point: end.point }];
      try {
        const path: RoutePath = await fetchRoutePath(osrmUrlFor(config, input.service_code), stops.map((stop) => stop.point), excludeFor(input.service_code), fetcher);
        geometry = path.geometry; leg = { distance_km: path.distance_km, duration_minutes: path.duration_minutes }; excludeApplied = path.exclude_applied;
        waypoints = stops.map((stop) => ({ key: stop.key, label: stop.label, region: stop.region }));
        legs = path.legs.map((item, index) => ({ from: stops[index]?.label ?? '', to: stops[index + 1]?.label ?? '', ...item }));
      } catch (error) { geometry = null; routeError = error instanceof Error ? error.message : 'Rute jalan belum bisa dihitung.'; }
    }
    return {
        zero: areaZero ? 'AREA' : 'ASAL', tariff_type: orderTariff, origin: { region: origin.region, region_source: origin.region_source, tariff_type: origin.tariff_type, tariff: origin.tariff },
        destination_region: quoteDestination.region,
        base_region: orderTariff === 'LAMKOT' && base && base.key !== places[0]!.key ? base.region : null,
        final_destination: base ? { key: base.key, region: base.region, tariff: base.tariff } : null,
        extra_stops: quoteExtras.length, extra_stop_amount: quoteExtras.reduce((sum, row) => sum + row.amount, 0),
        places: rows, geometry, route_error: routeError, osrm_host: hostName(osrmUrlFor(config, input.service_code)), leg, waypoints, legs, exclude_applied: excludeApplied, avoid: excludeFor(input.service_code) ?? null,
      };
}

export function registerRoutePlacesRoutes(app: FastifyInstance, db: Database, authenticate: (request: FastifyRequest) => Promise<Principal>, fetcher?: typeof fetch) {
  /** Read-only: regions, Rute and nominal of every place of a Cek Ongkir. Nothing is saved. */
  app.post('/api/v1/admin/route-places/analyze', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (request) => {
    const principal = await authenticate(request);
    await authorize(db, principal.userId, principal.sessionId, 'orders.read.all');
    const data = await analyzePlaces(db, analyzeSchema.parse(request.body), fetcher);
    return { data, meta: { request_id: request.id } };
  });
}
