import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';
import type { Database } from '../../db/client.js';
import { regionBoundaries } from '../../db/schema.js';
import { AppError } from '../../shared/errors.js';
import type { Principal } from '../auth/service.js';
import { regionKey } from '../master/region.js';
import { isGeometry, pointInside } from '../regionmap/geo.js';
import { authorize } from '../rbac/policy.js';
import { excludeFor, loadRouteFareConfig, osrmGet, osrmUrlFor, type LatLng } from './route-fare.js';
import type { RouteType } from './quote.js';

/**
 * Rute otomatis (Cak Ed, 1 Des 2026): the system proposes Searah, Sejalan or Beda arah for a NO LAMKOT chain titik nol (0) → B → C. HRD
 * still decides; this only suggests. Ongkir is not touched.
 *
 * Simpang = how far B lies off the road route 0→C. On roads it is half the detour of going 0→B→C instead of 0→C, so a place on the
 * way (or just beside it) is ~0 whatever the bends are, and a side street shows its real length. Without OSRM the straight-line
 * distance from B to the segment 0–C stands in and the result is marked as an estimate.
 *   - simpang <= 20 m: Sejalan, tepi jalan.
 *   - simpang <= 100 m: Sejalan, belok (the length is shown to HRD).
 *   - beyond 100 m: Searah when the bearing 0→B is within 45 degrees of 0→C, otherwise Beda arah.
 */
export { osrmUrlFor };
export const ROUTE_RULES = { edge_m: 20, turn_m: 100, searah_deg: 45, far_from_road_m: 100, min_bearing_m: 20, searah_max_detour: 0.2 } as const;

export type PointSource = 'POINT' | 'REGION';
export type DetectPoint = LatLng & { source: PointSource; region_name?: string | undefined };
export type RuleCode = 'TEPI_JALAN' | 'BELOK_DEKAT' | 'SEARAH_SUDUT' | 'BEDA_ARAH_SUDUT' | 'BEDA_ARAH_BELOK_JAUH';
export type RouteDetection = {
  route: RouteType;
  rule: RuleCode;
  basis: 'JALAN' | 'ESTIMASI_GARIS_LURUS';
  offset_m: number;
  angle_deg: number;
  distance_km: { origin_via: number | null; via_to: number | null; origin_to: number | null };
  needs_review: boolean;
  reasons: string[];
};

const EARTH_M = 6_371_000;
const RAD = Math.PI / 180;

/** Flat metres east and north of `origin`; accurate to a few centimetres over the tens of km this service covers. */
function offsetOf(origin: LatLng, point: LatLng): { x: number; y: number } {
  return { x: (point.longitude - origin.longitude) * RAD * EARTH_M * Math.cos(origin.latitude * RAD), y: (point.latitude - origin.latitude) * RAD * EARTH_M };
}

/** Angle in degrees (0 to 180) between the bearing 0→B and 0→C; 0 when either point sits on the titik nol. */
export function bearingAngle(origin: LatLng, via: LatLng, to: LatLng): number {
  const b = offsetOf(origin, via);
  const c = offsetOf(origin, to);
  const lengthB = Math.hypot(b.x, b.y);
  const lengthC = Math.hypot(c.x, c.y);
  if (lengthB < ROUTE_RULES.min_bearing_m || lengthC < ROUTE_RULES.min_bearing_m) return 0;
  const cosine = Math.max(-1, Math.min(1, (b.x * c.x + b.y * c.y) / (lengthB * lengthC)));
  return Math.round((Math.acos(cosine) / RAD) * 10) / 10;
}

/** Straight-line metres between two points. */
export function straightMeters(from: LatLng, to: LatLng): number {
  const c = offsetOf(from, to);
  return Math.hypot(c.x, c.y);
}

/** Straight-line stand-in for the simpang: metres from B to the segment 0–C. */
export function straightOffsetMeters(origin: LatLng, via: LatLng, to: LatLng): number {
  const b = offsetOf(origin, via);
  const c = offsetOf(origin, to);
  const length2 = c.x * c.x + c.y * c.y;
  if (length2 === 0) return Math.hypot(b.x, b.y);
  const t = Math.max(0, Math.min(1, (b.x * c.x + b.y * c.y) / length2));
  return Math.hypot(b.x - t * c.x, b.y - t * c.y);
}

/** The rule itself, from the simpang (metres) and the bearing angle (degrees). */
export function classifyRoute(offsetMeters: number, angleDegrees: number, totalMeters?: number): { route: RouteType; rule: RuleCode } {
  if (offsetMeters <= ROUTE_RULES.edge_m) return { route: 'SEJALAN', rule: 'TEPI_JALAN' };
  if (offsetMeters <= ROUTE_RULES.turn_m) return { route: 'SEJALAN', rule: 'BELOK_DEKAT' };
  // Cak Ed, 8 Des 2026: Searah also needs a small turn, at most 20% of the road from 0 to C; a farther place is Beda arah however narrow the angle.
  if (totalMeters !== undefined && totalMeters > 0 && offsetMeters > totalMeters * ROUTE_RULES.searah_max_detour) return { route: 'BEDA_ARAH', rule: 'BEDA_ARAH_BELOK_JAUH' };
  if (angleDegrees <= ROUTE_RULES.searah_deg) return { route: 'SEARAH', rule: 'SEARAH_SUDUT' };
  return { route: 'BEDA_ARAH', rule: 'BEDA_ARAH_SUDUT' };
}

type TableResult = { meters: number[][]; snap_m: number[] };

/** One OSRM /table call for the three points: road metres between each pair plus how far each point was moved onto a road. */
export async function fetchRouteTable(osrmUrl: string, points: readonly LatLng[], fetcher: typeof fetch = fetch, exclude?: string | undefined): Promise<TableResult> {
  const path = points.map((point) => point.longitude + ',' + point.latitude).join(';');
  const url = osrmUrl.replace(/\/+$/, '') + '/table/v1/driving/' + path + '?annotations=distance';
  const { response, body } = await osrmGet(url, exclude, fetcher);
  if (!response.ok || body.code !== 'Ok' || !body.distances) throw new Error(body.code ?? String(response.status));
  const meters = body.distances.map((row) => row.map((value) => (typeof value === 'number' ? value : Number.NaN)));
  return { meters, snap_m: (body.sources ?? []).map((source) => source.distance ?? 0) };
}

export type DetectInput = { origin: DetectPoint; via: DetectPoint; to: DetectPoint; osrmUrl: string; exclude?: string | undefined };

const km = (meters: number | undefined): number | null => (meters === undefined || !Number.isFinite(meters) ? null : Math.round(meters / 10) / 100);

/** Detects the Rute of 0 → B → C. OSRM trouble never fails the call: the straight-line estimate answers and says so. */
export async function detectRoute(input: DetectInput, fetcher: typeof fetch = fetch): Promise<RouteDetection> {
  const { origin, via, to } = input;
  const angle = bearingAngle(origin, via, to);
  const reasons: string[] = [];
  let basis: RouteDetection['basis'] = 'JALAN';
  let offset = 0;
  let distance: RouteDetection['distance_km'] = { origin_via: null, via_to: null, origin_to: null };
  try {
    const table = await fetchRouteTable(input.osrmUrl, [origin, via, to], fetcher, input.exclude);
    const originVia = table.meters[0]?.[1]; const viaTo = table.meters[1]?.[2]; const originTo = table.meters[0]?.[2];
    if (originVia === undefined || viaTo === undefined || originTo === undefined || [originVia, viaTo, originTo].some((value) => !Number.isFinite(value))) throw new Error('NoRoute');
    offset = Math.max(0, Math.round((originVia + viaTo - originTo) / 2));
    distance = { origin_via: km(originVia), via_to: km(viaTo), origin_to: km(originTo) };
    const far = table.snap_m.map((value, index) => ({ value, index })).filter((item) => item.value > ROUTE_RULES.far_from_road_m);
    for (const item of far) reasons.push('Titik ' + ['0', 'B', 'C'][item.index] + ' berjarak ' + Math.round(item.value) + ' m dari jalan terdekat.');
  } catch {
    basis = 'ESTIMASI_GARIS_LURUS';
    offset = Math.round(straightOffsetMeters(origin, via, to));
    reasons.push('Server rute tidak terjangkau; memakai garis lurus sebagai perkiraan.');
  }
  for (const [label, point] of [['0', origin], ['B', via], ['C', to]] as const) {
    if (point.source === 'REGION') reasons.push('Titik ' + label + ' diambil dari tengah region' + (point.region_name ? ' ' + point.region_name : '') + ', bukan dari alamat pasti.');
  }
  const { route, rule } = classifyRoute(offset, angle, distance.origin_to !== null ? distance.origin_to * 1000 : straightMeters(origin, to));
  return { route, rule, basis, offset_m: offset, angle_deg: angle, distance_km: distance, needs_review: reasons.length > 0, reasons };
}

/**
 * Rute of many places against one titik nol (0) and one final destination (C) with a single OSRM /table call (Cak Ed, 8 Des 2026: every
 * added place is judged against the route 0→C, whatever the number of places). Points without a usable road answer fall back one by one to the
 * straight-line estimate, marked as such.
 */
export async function detectMany(input: { origin: DetectPoint; to: DetectPoint; vias: readonly DetectPoint[]; osrmUrl: string; exclude?: string | undefined }, fetcher: typeof fetch = fetch): Promise<RouteDetection[]> {
  const { origin, to, vias } = input;
  if (vias.length === 0) return [];
  let table: TableResult | null = null;
  try { table = await fetchRouteTable(input.osrmUrl, [origin, to, ...vias], fetcher, input.exclude); } catch { table = null; }
  return vias.map((via, index) => {
    const angle = bearingAngle(origin, via, to);
    const reasons: string[] = [];
    let basis: RouteDetection['basis'] = 'JALAN';
    let offset = 0;
    let distance: RouteDetection['distance_km'] = { origin_via: null, via_to: null, origin_to: null };
    const at = index + 2;
    const originVia = table?.meters[0]?.[at]; const viaTo = table?.meters[at]?.[1]; const originTo = table?.meters[0]?.[1];
    if (table && originVia !== undefined && viaTo !== undefined && originTo !== undefined && [originVia, viaTo, originTo].every((value) => Number.isFinite(value))) {
      offset = Math.max(0, Math.round((originVia + viaTo - originTo) / 2));
      distance = { origin_via: km(originVia), via_to: km(viaTo), origin_to: km(originTo) };
      for (const [label, snap] of [['0', table.snap_m[0]], ['C', table.snap_m[1]], ['tempat ini', table.snap_m[at]]] as const) {
        if ((snap ?? 0) > ROUTE_RULES.far_from_road_m) reasons.push('Titik ' + label + ' berjarak ' + Math.round(snap ?? 0) + ' m dari jalan terdekat.');
      }
    } else {
      basis = 'ESTIMASI_GARIS_LURUS';
      offset = Math.round(straightOffsetMeters(origin, via, to));
      reasons.push('Server rute tidak terjangkau atau tidak menemukan jalan; memakai garis lurus sebagai perkiraan.');
    }
    for (const [label, point] of [['0', origin], ['C', to], ['tempat ini', via]] as const) {
      if (point.source === 'REGION') reasons.push('Titik ' + label + ' diambil dari tengah region' + (point.region_name ? ' ' + point.region_name : '') + ', bukan dari alamat pasti.');
    }
    const { route, rule } = classifyRoute(offset, angle, distance.origin_to !== null ? distance.origin_to * 1000 : straightMeters(origin, to));
    return { route, rule, basis, offset_m: offset, angle_deg: angle, distance_km: distance, needs_review: reasons.length > 0, reasons };
  });
}

const place = z.object({
  latitude: z.number().min(-90).max(90).optional(), longitude: z.number().min(-180).max(180).optional(), region_name: z.string().trim().min(2).max(120).optional(),
}).strict().refine((value) => (value.latitude !== undefined && value.longitude !== undefined) || value.region_name !== undefined, { message: 'Isi koordinat atau nama region.' });
const detectSchema = z.object({ origin: place, via: place, to: place, service_code: z.enum(['ED_FOOD', 'ED_SHOP', 'ED_SEND', 'ED_BIKE', 'ED_CAR']).default('ED_SEND') }).strict();

/** A point with coordinates is used as it is; otherwise the middle of the region's border from Peta Region, or a plain 422 saying which region has none. */
export async function resolvePoint(db: Database, input: z.infer<typeof place>): Promise<DetectPoint> {
  if (input.latitude !== undefined && input.longitude !== undefined) return { latitude: input.latitude, longitude: input.longitude, source: 'POINT' };
  const name = input.region_name!;
  const [row] = await db.select({ geometry: regionBoundaries.geometry }).from(regionBoundaries)
    .where(and(eq(regionBoundaries.regionKey, regionKey(name)), inArray(regionBoundaries.status, ['ACTIVE', 'PENDING']), isNull(regionBoundaries.deletedAt)))
    .orderBy(asc(regionBoundaries.status)).limit(1);
  if (!row || !isGeometry(row.geometry)) throw new AppError(422, 'REGION_POINT_UNKNOWN', 'Region ' + name + ' belum punya batas di Peta Region, jadi titiknya belum diketahui.');
  const [longitude, latitude] = pointInside(row.geometry);
  return { latitude, longitude, source: 'REGION', region_name: name };
}

export function registerRouteDetectRoutes(app: FastifyInstance, db: Database, authenticate: (request: FastifyRequest) => Promise<Principal>, fetcher?: typeof fetch) {
  /** Read-only trial: nothing is saved and no order changes. */
  app.post('/api/v1/admin/route-detect/test', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (request) => {
    const principal = await authenticate(request);
    await authorize(db, principal.userId, principal.sessionId, 'orders.read.all');
    const input = detectSchema.parse(request.body);
    const [origin, via, to] = await Promise.all([resolvePoint(db, input.origin), resolvePoint(db, input.via), resolvePoint(db, input.to)]);
    const config = await loadRouteFareConfig(db);
    const detection = await detectRoute({ origin, via, to, osrmUrl: osrmUrlFor(config, input.service_code), exclude: excludeFor(input.service_code) }, fetcher);
    return { data: { ...detection, points: { origin, via, to }, rules: ROUTE_RULES, service_code: input.service_code }, meta: { request_id: request.id } };
  });
}
