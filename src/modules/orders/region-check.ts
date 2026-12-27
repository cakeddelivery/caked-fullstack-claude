import { isOnePlaceService } from '../../shared/cash-service.js';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { Database, Transaction } from '../../db/client.js';
import { regionBoundaries } from '../../db/schema.js';
import { distanceMeters } from '../../shared/geo.js';
import { REGION_TOLERANCE_M, type RegionCheck, type RegionCheckReason, type RegionCheckResult, type RegionFlag, type RegionPhase, type RegionPlaceView, type RegionPoint, type RegionTarget } from '../../shared/region-check.js';
import { regionKey } from '../master/region.js';
import { distanceToGeometryMeters } from '../regionmap/geo.js';
import { locate } from '../regionmap/service.js';
import { nextProgressFor, pickupStops, type PickupSnapshot } from './pickup-progress.js';

export type { RegionCheck } from '../../shared/region-check.js';

/**
 * Validasi Region (Cak Ed, 30 Nov 2026; audit 22 Des 2026): when the driver says Tiba, Pesanan Diambil or Selesai, the phone's position must lie in
 * the region of that place. A different region never blocks: the driver picks which region is right, and the answer is kept for Admin. No GPS, a
 * position too coarse to judge, or a place not on the region map is only recorded as not validated.
 */
type Place = { region_name?: string | null; outlet_name?: string | null; picked_stops?: number; additional?: { region_name?: string | null; outlet_name?: string | null }[] } | null | undefined;
type Store = Database | Transaction;
type OrderPlaces = { status: string; pickupSnapshot: unknown; destinationSnapshot: unknown; pricingSnapshot?: unknown };
type Checks = Record<string, RegionCheck>;

/** One place whose region is validated: each outlet by itself, and the destination (all recipients together). `others` are the regions of the other outlets still to visit. */
export type RegionPlace = { key: string; target: RegionTarget; place_index: number; name: string | null; regions: string[]; others: string[]; phase: RegionPhase };

const names = (list: (string | null | undefined)[]): string[] => [...new Set(list.filter((name): name is string => Boolean(name && name.trim())))];
const keyOf = (target: RegionTarget, index: number): string => (index ? target + '_' + index : target);

/** The outlet being visited: the ones before it are picked up. */
function currentStop(order: OrderPlaces): number {
  const pickup = order.pickupSnapshot as Place;
  return Math.min(pickup?.picked_stops ?? 0, pickupStops(pickup as PickupSnapshot) - 1);
}
const isRandom = (order: OrderPlaces): boolean => isOnePlaceService((order.pricingSnapshot as { service?: { code?: string } } | null | undefined)?.service?.code);
/** Has the driver said they are at the place they are busy with? Before that the Validasi Region button only looks ahead. */
export const arrivedAtPlace = (order: OrderPlaces): boolean => order.status === 'ARRIVED_PICKUP' || order.status === 'ARRIVED_CUSTOMER' || (order.status === 'PICKED_UP' && isRandom(order));
/** Without a step pressed: is the driver still busy with the pickup side? After the first of two outlets the next outlet comes, not the customer. */
function atPickup(order: OrderPlaces): boolean {
  if (order.status === 'PICKED_UP') return nextProgressFor(order) === 'GOING_TO_PICKUP';
  return !['GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER', 'COMPLETED'].includes(order.status);
}

/**
 * Outlets may be visited in another order than the list, so standing at another outlet is no mistake. An outlet the driver has been to (proven by a
 * position, or by their answer there) is done and no longer an excuse: otherwise one spot would pass for every outlet of the order.
 */
function outletsStillToVisit(stops: Place[], index: number, checks: Checks): string[] {
  const open = stops.map((stop) => stop?.region_name ?? '');
  stops.forEach((stop, at) => {
    const region = names([stop?.region_name]);
    const check = at === index ? null : currentCheck(checks[keyOf('ASAL', at)], region);
    if (!check || check.early || (check.result !== 'SESUAI' && !check.chosen)) return;
    const been = regionKey(check.other_region ?? region[0] ?? '');
    const found = open.findIndex((name) => name !== '' && regionKey(name) === been);
    if (found >= 0) open[found] = '';
  });
  return names(open.filter((_name, at) => at !== index));
}

const ON_THE_WAY = ['GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'PICKED_UP', 'GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER', 'COMPLETED'];
/** Every place of the order in the order it is visited. Ed-Random has one place only (Lokasi Bantuan). */
export function regionPlaces(order: OrderPlaces): RegionPlace[] {
  const pickup = order.pickupSnapshot as Place;
  const destination = order.destinationSnapshot as Place;
  const stops = [pickup, ...(pickup?.additional ?? [])];
  const checks = checksOf(order.destinationSnapshot);
  const random = isRandom(order);
  const list = random
    // The driver reads and the ongkir follows the destination side of it, also after Ganti Alamat.
    ? [{ target: 'ASAL' as const, place_index: 0, name: null, regions: names([destination?.region_name ?? pickup?.region_name]), others: [] }]
    : [
      ...stops.map((stop, index) => ({ target: 'ASAL' as const, place_index: index, name: stop?.outlet_name ?? null, regions: names([stop?.region_name]), others: outletsStillToVisit(stops, index, checks) })),
      { target: 'TUJUAN' as const, place_index: 0, name: null, regions: names([destination?.region_name, ...(destination?.additional ?? []).map((item) => item.region_name)]), others: [] },
    ];
  const now = order.status === 'COMPLETED' ? list.length : random || atPickup(order) ? currentStop(order) : list.length - 1;
  return list.map((place, index) => ({ ...place, key: keyOf(place.target, place.place_index), phase: index < now ? 'LEWAT' : index === now && ON_THE_WAY.includes(order.status) ? 'SEKARANG' : 'NANTI' }));
}

/** The place a step is pressed at, null for a step on the way. Without a step (the Validasi Region button): the place the driver is at or heading to. */
export function regionPlaceFor(order: OrderPlaces, progress: string | null): RegionPlace | null {
  // Setor Tunai is finished after the transfer, which may be made anywhere, so Selesai does not check the region.
  if (progress === 'COMPLETED' && (order.pricingSnapshot as { service?: { code?: string } } | null | undefined)?.service?.code === 'ED_CASH') return null;
  const places = regionPlaces(order);
  const pickup = progress === null ? atPickup(order) : progress === 'ARRIVED_PICKUP' || progress === 'PICKED_UP';
  if (progress !== null && !pickup && progress !== 'ARRIVED_CUSTOMER' && progress !== 'COMPLETED') return null;
  return (pickup ? places[currentStop(order)] : places[places.length - 1]) ?? null;
}

/** A position up to this accuracy is taken as exact; the 500 m tolerance covers the rest. */
const EXACT_ACCURACY_M = 100;
/**
 * The verdict for one position. `distance` is measured to the region of the place itself, so a village missing from the map around the driver does
 * not matter. A coarse position only counts when it is clear either way.
 */
export function judgeRegion(input: { distance: number | null; accuracy: number | null; mapped: boolean }): { result: RegionCheckResult; reason?: RegionCheckReason } {
  if (input.distance === null) return { result: 'TIDAK_DI_PETA', reason: 'REGION_BELUM_DI_PETA' };
  const blur = input.accuracy !== null && input.accuracy > EXACT_ACCURACY_M ? input.accuracy : 0;
  if (input.distance <= REGION_TOLERANCE_M && blur <= REGION_TOLERANCE_M) return { result: 'SESUAI' };
  if (input.distance - blur <= REGION_TOLERANCE_M) return { result: 'BELUM', reason: 'GPS_KURANG_AKURAT' };
  return input.mapped ? { result: 'BERBEDA' } : { result: 'TIDAK_DI_PETA', reason: 'DI_LUAR_PETA' };
}

export type DriverPoint = RegionPoint & { accuracy_m?: number | null | undefined; source?: RegionCheck['source'] };
export async function checkRegion(store: Store, place: RegionPlace, point: DriverPoint | null, via: RegionCheck['via'], progress: string | null = null): Promise<RegionCheck> {
  const base: RegionCheck = { target: place.target, place_index: place.place_index, result: 'BELUM', order_regions: place.regions, found: [], at: new Date().toISOString(), via, progress };
  if (!point) return { ...base, reason: 'TANPA_GPS' };
  const accuracy = point.accuracy_m ?? null;
  const read = { ...base, latitude: point.latitude, longitude: point.longitude, ...(accuracy === null ? {} : { accuracy_m: Math.round(accuracy) }), source: point.source ?? ('DRIVER' as const) };
  const found = names((await locate(store, point.latitude, point.longitude)).regions.map((item) => item.region_name));
  const own = new Set(place.regions.map(regionKey));
  const other = place.others.filter((name) => !own.has(regionKey(name)));
  const keys = [...own, ...other.map(regionKey)];
  const rows = keys.length ? await store.select({ key: regionBoundaries.regionKey, geometry: regionBoundaries.geometry }).from(regionBoundaries)
    .where(and(inArray(regionBoundaries.regionKey, keys), eq(regionBoundaries.status, 'ACTIVE'), isNull(regionBoundaries.deletedAt))) : [];
  const away = rows.map((row) => ({ key: row.key, meters: Math.round(distanceToGeometryMeters(row.geometry, point.longitude, point.latitude)) })).sort((a, b) => a.meters - b.meters);
  const distance = away.find((row) => own.has(row.key))?.meters ?? null;
  const verdict = judgeRegion({ distance, accuracy, mapped: found.length > 0 });
  const measured = { ...read, found, ...(distance === null ? {} : { distance_m: distance }) };
  if (verdict.result !== 'SESUAI') {
    // Several outlets: the driver may visit them in another order than the list, so standing at another outlet of the order is no mistake.
    const near = away.find((row) => !own.has(row.key));
    if (near && judgeRegion({ distance: near.meters, accuracy, mapped: true }).result === 'SESUAI') return { ...measured, result: 'SESUAI', other_region: other.find((name) => regionKey(name) === near.key)! };
    if (!place.regions.length) return { ...measured, reason: 'TANPA_REGION' };
  }
  return { ...measured, ...verdict };
}

/**
 * A stored check read against the region the place has now. The region may have been replaced since (by the driver's choice, Ganti Alamat or an
 * admin): a position inside the new region is then Sesuai, and a check of another region no longer says anything.
 */
export function currentCheck(check: RegionCheck | null | undefined, regions: readonly string[]): RegionCheck | null {
  if (!check) return null;
  const now = new Set(regions.map(regionKey));
  const has = (list: readonly string[]): boolean => list.some((name) => now.has(regionKey(name)));
  if (check.result === 'SESUAI' && has(check.order_regions)) return check;
  if (!check.order_regions.length && !now.size) return check;
  const judged = check.result !== 'BELUM' || (check.reason === 'TANPA_REGION' && (check.accuracy_m ?? 0) <= REGION_TOLERANCE_M);
  if (judged && has(check.found)) return { ...check, result: 'SESUAI', reason: undefined, ...(check.repriced ? {} : { distance_m: 0 }) };
  return has(check.order_regions) || (check.chosen && has([check.chosen])) ? check : null;
}

/** A fresh check as it stands after the driver's answer: a region replaced by the one the position reads as is no longer Berbeda. */
export const afterAnswer = (check: RegionCheck): RegionCheck => currentCheck(check, check.repriced ? [check.repriced.to] : check.order_regions) ?? check;

const STRENGTH: Record<RegionCheckResult, number> = { BELUM: 0, TIDAK_DI_PETA: 1, BERBEDA: 2, SESUAI: 3 };
/** Which check of a place is kept: the clearest one. A step without GPS never wipes a result, and the driver's answer stays until they give another. */
export function mergeCheck(previous: RegionCheck | null, next: RegionCheck): RegionCheck {
  if (!previous) return next;
  if (next.chosen) {
    const first = previous.repriced;
    const last = next.repriced;
    if (!first) return next;
    if (!last) return { ...next, repriced: first };
    if (first.from && regionKey(first.from) === regionKey(last.to)) return { ...next, repriced: undefined };
    return { ...next, repriced: { ...last, from: first.from, delivery_fee_before: first.delivery_fee_before } };
  }
  if (previous.early && !next.early && next.result !== 'BELUM') return previous.repriced && next.result === 'SESUAI' ? { ...previous, early: undefined } : next;
  if (previous.repriced || STRENGTH[next.result] < STRENGTH[previous.result]) return previous;
  return previous.chosen && next.result === 'BERBEDA' ? previous : next;
}

/**
 * Is the region of the place settled, so a step pressed elsewhere is recorded without asking again? Proven by a position or answered by the driver at
 * the place; an answer given on the road only counts at that same spot.
 */
export function settledHere(known: RegionCheck | null, point: RegionPoint | null): boolean {
  if (!known || (known.result !== 'SESUAI' && !known.chosen)) return false;
  if (!known.early) return true;
  return point !== null && known.latitude !== undefined && known.longitude !== undefined
    && distanceMeters({ lat: known.latitude, lng: known.longitude }, { lat: point.latitude, lng: point.longitude }) <= REGION_TOLERANCE_M;
}

const checksOf = (destinationSnapshot: unknown): Checks => ((destinationSnapshot as { region_checks?: Checks } | null)?.region_checks ?? {});
const withChecks = (destinationSnapshot: unknown, checks: Checks): Record<string, unknown> => ({ ...((destinationSnapshot ?? {}) as Record<string, unknown>), region_checks: checks });

/** "At another outlet of the order" holds while that outlet has not been visited for itself: one spot pressed for two outlets is one visit. */
function oneVisitEach(check: RegionCheck, places: RegionPlaceView[]): RegionCheck {
  if (!check.other_region) return check;
  const there = places.filter((place) => place.target === 'ASAL' && place.regions.some((name) => regionKey(name) === regionKey(check.other_region!)));
  const visited = there.filter(({ check: seen }) => seen?.result === 'SESUAI' && !seen.early && !seen.other_region);
  return { ...check, result: there.length > 0 && visited.length === there.length ? 'BERBEDA' : 'SESUAI' };
}

/** The checks that still hold for the regions the order has now, by place. */
export function regionPlacesView(order: OrderPlaces): RegionPlaceView[] {
  const checks = checksOf(order.destinationSnapshot);
  const places = regionPlaces(order).map(({ others, ...place }) => { void others; return { ...place, check: currentCheck(checks[place.key], place.regions) }; });
  return places.map((place) => ({ ...place, check: place.check && oneVisitEach(place.check, places) }));
}
const currentChecks = (order: OrderPlaces): Checks => Object.fromEntries(regionPlacesView(order).flatMap((place) => (place.check ? [[place.key, place.check]] : [])));

/** The check of one place that still holds, or null. */
export const storedCheck = (order: OrderPlaces, place: RegionPlace): RegionCheck | null => currentChecks(order)[place.key] ?? null;

/** The destination snapshot with this check kept on it. `known` is the check the place had before: read it before the region is moved, because a move drops it. */
export function withRegionCheck(order: OrderPlaces, check: RegionCheck, known: RegionCheck | null): Record<string, unknown> {
  const added = withChecks(order.destinationSnapshot, { ...currentChecks(order), [keyOf(check.target, check.place_index ?? 0)]: mergeCheck(known, check) });
  // Read once more with the new check in it: it may take away the excuse of an outlet before it.
  return withChecks(order.destinationSnapshot, currentChecks({ ...order, destinationSnapshot: added }));
}

/** The marks of an order in the admin list, the same as its filter: a position outside the region that still stands first, then a region the driver replaced. */
export function regionFlags(order: OrderPlaces): RegionFlag[] {
  const checks = Object.values(currentChecks(order));
  return [
    ...(checks.some((check) => check.result === 'BERBEDA' && !check.repriced) ? ['BERBEDA' as const] : []),
    ...(checks.some((check) => check.repriced) ? ['DIGANTI' as const] : []),
  ];
}

/** After the regions of an order changed: checks that no longer hold are dropped, the rest is read against the new regions. */
export function withCurrentChecks(order: OrderPlaces): Record<string, unknown> {
  const snapshot = (order.destinationSnapshot ?? {}) as Record<string, unknown>;
  return snapshot['region_checks'] ? withChecks(snapshot, currentChecks(order)) : snapshot;
}

/** Ganti Outlet, Ganti Alamat or Hapus Tempat: a new place is validated from scratch, and after a removed one the outlets behind it move up. */
export function afterPlaceChange(checks: Checks, target: RegionTarget, index: number, removed: boolean): Checks {
  return Object.fromEntries(Object.entries(checks).flatMap(([key, check]) => {
    const [side, at] = key.split('_');
    const place = Number(at ?? 0);
    if (side !== target || place < index) return [[key, check]];
    if (place === index) return [];
    return removed ? [[keyOf(target, place - 1), { ...check, place_index: place - 1 }]] : [[key, check]];
  }));
}
export const withPlaceChanged = (destinationSnapshot: unknown, target: RegionTarget, index: number, removed: boolean): Record<string, unknown> => {
  const snapshot = (destinationSnapshot ?? {}) as Record<string, unknown>;
  return snapshot['region_checks'] ? withChecks(snapshot, afterPlaceChange(checksOf(snapshot), target, index, removed)) : snapshot;
};

/** Roles that test orders from the office (Cak Ed, 30 Nov 2026): a driver account of theirs never has to validate the region. */
export const REGION_TESTER_ROLES = ['OWNER', 'OPS_ADMIN', 'HRD'] as const;

/** Akun Uji Coba: the switch on the driver, or a driver account that also holds Owner, Admin OPS or HRD, skips Validasi Region. */
export function regionCheckExempt(roleCodes: readonly string[], driver: { regionCheckExempt: boolean }): boolean {
  return driver.regionCheckExempt || roleCodes.some((code) => (REGION_TESTER_ROLES as readonly string[]).includes(code));
}
