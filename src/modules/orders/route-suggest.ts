import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import type { Database } from '../../db/client.js';
import { geofenceConfigs } from '../../db/schema.js';
import type { Principal } from '../auth/service.js';
import { loadPricingContext } from '../pricing/context.js';
import { rateInfo, type RouteType } from '../pricing/quote.js';
import { detectRoute, resolvePoint, type DetectPoint } from '../pricing/route-detect.js';
import { excludeFor, loadRouteFareConfig, osrmUrlFor } from '../pricing/route-fare.js';
import { analyzePlaces } from '../pricing/route-places.js';
import { requireOwnDriver } from '../drivers/access.js';

/**
 * Rute by the system on Driver orders (Cak Ed, 8 Des 2026). The driver only picks regions; behind the scenes the system finds each region's point
 * (the middle of its map shape) and measures the places on the road (OSRM): the order's own Rute is the lower-tariff place judged against the road from the
 * area's titik nol to the higher-tariff one, and every added place is judged against the road from the order's titik nol to the highest NO LAMKOT place
 * (the same rule as Cek Ongkir). The result is only a suggestion: the driver can change the Rute, and what the driver picks is what the order keeps.
 */
export const suggestSchema = z.object({
  service_code: z.enum(['ED_FOOD', 'ED_SHOP', 'ED_SEND', 'ED_BIKE', 'ED_CAR']),
  origin_region: z.string().trim().min(2).max(120),
  destination_region: z.string().trim().min(2).max(120),
  extra_regions: z.array(z.string().trim().min(2).max(120)).max(20).default([]),
}).strict();

export type SuggestedRoute = { route: RouteType; basis: 'JALAN' | 'ESTIMASI_GARIS_LURUS'; offset_m: number; angle_deg: number; needs_review: boolean };

export async function suggestRoutes(db: Database, areaId: string, input: z.infer<typeof suggestSchema>, fetcher?: typeof fetch) {
  const area = { id: areaId };
  const context = await loadPricingContext(db, area.id, input.service_code);
  const config = await loadRouteFareConfig(db);
  const osrmUrl = osrmUrlFor(config, input.service_code);
  const exclude = excludeFor(input.service_code);
  const tariffOf = (region: string): number | null => { try { const info = rateInfo(context.rates, region, undefined); return info.isNoLamkot && info.noLamkot ? info.noLamkot.amount : null; } catch { return null; } };

  // The order's own Rute: both ends NO LAMKOT, the titik nol of the area is the 0.
  let main: SuggestedRoute | null = null;
  const originTariff = tariffOf(input.origin_region); const destinationTariff = tariffOf(input.destination_region);
  if (originTariff !== null && destinationTariff !== null) {
    try {
      const [fence] = await db.select({ lat: geofenceConfigs.latitude, lng: geofenceConfigs.longitude }).from(geofenceConfigs).where(and(eq(geofenceConfigs.areaId, area.id), eq(geofenceConfigs.status, 'ACTIVE'), isNull(geofenceConfigs.deletedAt)));
      if (fence) {
        const zero: DetectPoint = { latitude: Number(fence.lat), longitude: Number(fence.lng), source: 'POINT' };
        const first = await resolvePoint(db, { region_name: input.origin_region }); const second = await resolvePoint(db, { region_name: input.destination_region });
        const [near, far] = Math.hypot(first.longitude - zero.longitude, first.latitude - zero.latitude) <= Math.hypot(second.longitude - zero.longitude, second.latitude - zero.latitude) ? [first, second] : [second, first];
        const found = await detectRoute({ origin: zero, via: near, to: far, osrmUrl, exclude }, fetcher);
        main = { route: found.route, basis: found.basis, offset_m: found.offset_m, angle_deg: found.angle_deg, needs_review: true };
      }
    } catch { main = null; }
  }

  // Added places: each against the road from the titik nol (the order's pickup) to the highest NO LAMKOT place.
  let extras: { region: string; route: RouteType | null; basis: string | null; offset_m: number | null; angle_deg: number | null; needs_review: boolean; final_destination: boolean }[] = [];
  if (input.extra_regions.length > 0) {
    try {
      const analysis = await analyzePlaces(db, {
        service_code: input.service_code, origin: { region_name: input.origin_region }, destination: { region_name: input.destination_region }, extras: input.extra_regions.map((region_name) => ({ region_name })),
      }, fetcher, { areaId: area.id });
      extras = analysis.places.filter((row) => row.key !== 'D0').map((row) => ({
        region: row.region, route: row.suggested_route, basis: row.basis, offset_m: row.offset_m, angle_deg: row.angle_deg, needs_review: row.needs_review, final_destination: row.final_destination,
      }));
    } catch { extras = []; }
  }
  return { main_route: main, extras };
}

export function registerRouteSuggestRoutes(app: FastifyInstance, db: Database, authenticate: (request: FastifyRequest) => Promise<Principal>, fetcher?: typeof fetch) {
  /** Read-only: the Rute the system suggests for a driver order's regions. Nothing is saved. */
  app.post('/api/v1/driver/orders/route-suggest', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (request) => {
    const principal = await authenticate(request);
    const { driver } = await requireOwnDriver(db, principal, 'orders.create.own');
    return { data: await suggestRoutes(db, driver.areaId, suggestSchema.parse(request.body), fetcher), meta: { request_id: request.id } };
  });
}
