import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { Database, Transaction } from '../../db/client.js';
import { regionBoundaries } from '../../db/schema.js';
import { regionKey } from '../master/region.js';
import { distanceToGeometryMeters } from '../regionmap/geo.js';
import { locate } from '../regionmap/service.js';

/**
 * A position this close to the order's region still counts as inside it (Cak Ed, 30 Nov 2026: drivers standing at the place were refused).
 * Village borders in town are a few hundred metres apart and GPS and map edges are not exact; pressing Tiba from far away is still caught.
 */
export const REGION_TOLERANCE_M = 500;

/**
 * Validasi Region (Cak Ed, 30 Nov 2026): when the driver says Tiba or Selesai, the phone's position must lie in the order's region for that
 * place, so Tiba Di Customer cannot be pressed before arriving. A different region stops the step. No GPS, no signal, or a place not yet on
 * the region map never stops the order: it is only recorded as not validated (BELUM) for Admin to see.
 */
export type RegionTarget = 'ASAL' | 'TUJUAN';
export type RegionCheckResult = 'SESUAI' | 'BERBEDA' | 'TIDAK_DI_PETA' | 'BELUM';
export type RegionCheck = { target: RegionTarget; result: RegionCheckResult; order_regions: string[]; found: string[]; at: string; via: 'PROGRESS' | 'TOMBOL'; progress?: string | null; distance_m?: number; chosen?: string; chosen_point?: { latitude: number; longitude: number }; repriced?: { from: string | null; to: string; delivery_fee_before: number; delivery_fee_after: number } };

type Place = { region_name?: string | null; additional?: { region_name?: string | null }[] } | null | undefined;
type Store = Database | Transaction;

/** The place a step is pressed at: Tiba Di Alamat Ambil and Pesanan Diambil at the pickup, Tiba Di Customer and Selesai at the destination. */
export function regionTargetFor(progress: string): RegionTarget | null {
  if (progress === 'ARRIVED_PICKUP' || progress === 'PICKED_UP') return 'ASAL';
  if (progress === 'ARRIVED_CUSTOMER' || progress === 'COMPLETED') return 'TUJUAN';
  return null;
}
/** The current place of the order or the step being pressed: before Pesanan Diambil the pickup, after it the destination. */
export function regionTargetForStatus(status: string): RegionTarget {
  return ['PICKED_UP', 'GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER', 'COMPLETED'].includes(status) ? 'TUJUAN' : 'ASAL';
}

/** Every region of the side: the main place and each extra place (several outlets or several recipients). */
export function orderRegions(order: { pickupSnapshot: unknown; destinationSnapshot: unknown }, target: RegionTarget): string[] {
  const place = (target === 'ASAL' ? order.pickupSnapshot : order.destinationSnapshot) as Place;
  const names = [place?.region_name, ...(place?.additional ?? []).map((item) => item.region_name)].filter((name): name is string => Boolean(name && name.trim()));
  return [...new Set(names)];
}

export async function checkRegion(store: Store, order: { pickupSnapshot: unknown; destinationSnapshot: unknown }, target: RegionTarget, point: { latitude: number; longitude: number } | null, via: RegionCheck['via'], progress: string | null = null): Promise<RegionCheck> {
  const order_regions = orderRegions(order, target);
  const base = { target, order_regions, at: new Date().toISOString(), via, progress };
  if (!point || order_regions.length === 0) return { ...base, result: 'BELUM', found: [] };
  const located = await locate(store, point.latitude, point.longitude);
  const found = [...new Set(located.regions.map((item) => item.region_name))];
  if (found.length === 0) return { ...base, result: 'TIDAK_DI_PETA', found };
  const wanted = new Set(order_regions.map(regionKey));
  if (found.some((name) => wanted.has(regionKey(name)))) return { ...base, result: 'SESUAI', found };
  // The order's own region must be on the map to say the driver is elsewhere; without it nothing can be judged.
  const own = await store.select({ geometry: regionBoundaries.geometry }).from(regionBoundaries)
    .where(and(inArray(regionBoundaries.regionKey, [...wanted]), eq(regionBoundaries.status, 'ACTIVE'), isNull(regionBoundaries.deletedAt)));
  if (own.length === 0) return { ...base, result: 'TIDAK_DI_PETA', found };
  const nearest = Math.min(...own.map((row) => distanceToGeometryMeters(row.geometry, point.longitude, point.latitude)));
  return { ...base, result: nearest <= REGION_TOLERANCE_M ? 'SESUAI' : 'BERBEDA', found, distance_m: Math.round(nearest) };
}

/** The checks kept on the order (destination snapshot), latest per side. */
export function withRegionCheck(destinationSnapshot: unknown, check: RegionCheck): Record<string, unknown> {
  const current = (destinationSnapshot ?? {}) as Record<string, unknown>;
  const checks = { ...((current['region_checks'] ?? {}) as Record<string, RegionCheck>), [check.target]: check };
  return { ...current, region_checks: checks };
}

/** Roles that test orders from the office (Cak Ed, 30 Nov 2026): a driver account of theirs never has to validate the region. */
export const REGION_TESTER_ROLES = ['OWNER', 'OPS_ADMIN', 'HRD'] as const;

/** Akun Uji Coba: the switch on the driver, or a driver account that also holds Owner, Admin OPS or HRD, skips Validasi Region. */
export function regionCheckExempt(roleCodes: readonly string[], driver: { regionCheckExempt: boolean }): boolean {
  return driver.regionCheckExempt || roleCodes.some((code) => (REGION_TESTER_ROLES as readonly string[]).includes(code));
}
