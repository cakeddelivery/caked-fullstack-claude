import { and, eq, isNull } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { geofenceConfigs } from '../../db/schema.js';
import { AppError } from '../../shared/errors.js';
import { fetchRouteLeg, loadRouteFareConfig, routeBaseFare } from './route-fare.js';
import { rateInfo, type Rate } from './quote.js';

const LOCK_TOLERANCE = 0.1;
type Point = { latitude: number; longitude: number };
export type RouteQuotePoints = { pickup: Point & { region_name?: string | undefined }; destination: Point & { region_name?: string | undefined } };
export type RouteBasis = { base: number; info: Record<string, unknown> };

/**
 * Ongkir rute marketplace (Cak Ed, 8 Des 2026): when the customer's pickup and destination both have a map point, the fare follows the OSRM
 * road distance titik nol -> asal -> tujuan (the titik nol of the area stays the reference even when every place is NO LAMKOT). Car uses the car
 * profile, every other service the motor profile. A LAMKOT-to-LAMKOT trip keeps its flat city tariff. When the area has no titik nol or OSRM
 * cannot answer, nothing is returned and the caller keeps the region tariff, so an order is never blocked by the map service.
 */
export async function routeFareBasis(db: Database, areaId: string, serviceCode: string, rates: readonly Rate[], points: RouteQuotePoints, fetcher: typeof fetch = fetch): Promise<RouteBasis | null> {
  const flat = (region: string | undefined): boolean => {
    if (!region) return false;
    const info = rateInfo(rates, region, undefined);
    return Boolean(info.selected && !info.isNoLamkot);
  };
  if (flat(points.pickup.region_name) && flat(points.destination.region_name)) return null;
  const [fence] = await db.select({ latitude: geofenceConfigs.latitude, longitude: geofenceConfigs.longitude }).from(geofenceConfigs).where(and(eq(geofenceConfigs.areaId, areaId), eq(geofenceConfigs.status, 'ACTIVE'), isNull(geofenceConfigs.deletedAt))).limit(1);
  if (!fence) return null;
  const zero: Point = { latitude: Number(fence.latitude), longitude: Number(fence.longitude) };
  const config = await loadRouteFareConfig(db);
  const car = serviceCode === 'ED_CAR';
  const url = (car ? config.osrm_car_url : config.osrm_motor_url) ?? config.osrm_url;
  try {
    const [toPickup, trip] = await Promise.all([fetchRouteLeg(url, zero, points.pickup, fetcher), fetchRouteLeg(url, points.pickup, points.destination, fetcher)]);
    // Kunci manual (Cak Ed, 8 Des 2026): a NO LAMKOT region whose tariff differs more than 10% from the formula on its own titik nol distance keeps its tariff.
    const outOfStep = async (point: Point & { region_name?: string | undefined }, fromZero: number | null): Promise<boolean> => {
      const tariff = point.region_name ? rateInfo(rates, point.region_name, undefined).noLamkot?.amount : undefined;
      if (!tariff || tariff <= 0) return false;
      const km = fromZero ?? (await fetchRouteLeg(url, zero, point, fetcher)).distance_km;
      return Math.abs(routeBaseFare(km, config) - tariff) / tariff > LOCK_TOLERANCE;
    };
    if (await outOfStep(points.pickup, toPickup.distance_km) || await outOfStep(points.destination, null)) return null;
    const distance = Math.round((toPickup.distance_km + trip.distance_km) * 100) / 100;
    return {
      base: routeBaseFare(distance, config),
      info: { basis: 'ROUTE', profile: car ? 'CAR' : 'MOTOR', zero_point: zero, distance_km: distance, legs: [{ from: 'TITIK_NOL', to: 'PICKUP', distance_km: toPickup.distance_km }, { from: 'PICKUP', to: 'DESTINATION', distance_km: trip.distance_km }], per_km: config.per_km, minimum: config.minimum },
    };
  } catch (error) {
    if (error instanceof AppError && error.code === 'ROUTE_UNAVAILABLE') return null;
    throw error;
  }
}

export type TripLine = { distance_km: number; geometry: [number, number][] };

/**
 * The road line pickup -> destination drawn on the customer's map (Cak Ed, 14 Des 2026). It does not depend on the fare basis nor on the
 * marketplace route switch: the line is shown whenever both points exist, while the fare may still follow the region tariff. Car uses the car
 * profile, every other service the motor profile. Only distance and the line are returned, never a duration. Any OSRM failure gives null
 * and the map falls back to a straight line.
 */
export async function tripRouteLine(db: Database, serviceCode: string, pickup: Point, destination: Point, fetcher: typeof fetch = fetch): Promise<TripLine | null> {
  const config = await loadRouteFareConfig(db);
  const url = (serviceCode === 'ED_CAR' ? config.osrm_car_url : config.osrm_motor_url) ?? config.osrm_url;
  try {
    const leg = await fetchRouteLeg(url, pickup, destination, fetcher);
    return { distance_km: leg.distance_km, geometry: leg.geometry };
  } catch {
    return null;
  }
}
