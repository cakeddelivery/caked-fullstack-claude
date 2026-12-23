// Marketplace: the customer picks an ON BID driver and/or a driver gender (Cak Ed, 13 Nov 2026).
// A driver who is still on the road shows an estimated wait that comes from how long drivers usually take to finish an order in that region.
import { and, eq, inArray, isNull, notInArray, sql } from 'drizzle-orm';
import type { Database, Transaction } from '../../db/client.js';
import { driverDocuments, drivers, orderOffers, orders, setupCharges, users } from '../../db/schema.js';
import { OPERATIONAL_DRIVER_STATUSES } from '../drivers/status.js';
import { regionKey } from '../master/region.js';

type Store = Database | Transaction;

/** Finished orders of the last 60 days tell how long an order usually takes. */
export const WAIT_HISTORY_DAYS = 60;
/** Fewer finished orders than this in a region and the average of all regions is used instead; with fewer than this overall there is no estimate. */
export const WAIT_MIN_SAMPLES = 3;
/** Durations outside this range are noise (a forgotten completion, a test order) and are left out. */
export const WAIT_SAMPLE_MIN_MINUTES = 3;
export const WAIT_SAMPLE_MAX_MINUTES = 180;
/** A driver who is about to finish is still shown as at least this many minutes away. */
export const WAIT_FLOOR_MINUTES = 2;
/** The requested driver has this long to answer; busy drivers need more than the usual offer time. */
export const REQUEST_OFFER_SECONDS = 60;

export type GenderCode = 'L' | 'P';
export const genderLabel = (gender: GenderCode): string => (gender === 'L' ? 'Laki-Laki' : 'Perempuan');

/** The region that carries the higher ongkir decides which history to use; a tie goes to the destination. */
export function referenceRegion(pickup: string | null | undefined, destination: string | null | undefined, fee: (region: string) => number): string | null {
  const from = pickup?.trim() || null;
  const to = destination?.trim() || null;
  if (from && to) return fee(from) > fee(to) ? from : to;
  return to ?? from;
}

export function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

export type DurationTable = { byRegion: Map<string, number[]>; all: number[] };

export function buildDurationTable(rows: { pickup: string | null; destination: string | null; minutes: number }[], fee: (region: string) => number): DurationTable {
  const table: DurationTable = { byRegion: new Map(), all: [] };
  for (const row of rows) {
    if (!(row.minutes >= WAIT_SAMPLE_MIN_MINUTES && row.minutes <= WAIT_SAMPLE_MAX_MINUTES)) continue;
    table.all.push(row.minutes);
    const region = referenceRegion(row.pickup, row.destination, fee);
    if (!region) continue;
    const key = regionKey(region);
    table.byRegion.set(key, [...(table.byRegion.get(key) ?? []), row.minutes]);
  }
  return table;
}

/** The usual minutes for an order in this region, or null when there is not enough history. */
export function typicalMinutes(table: DurationTable, region: string | null): { minutes: number; basis: 'REGION' | 'ALL' } | null {
  const own = region ? table.byRegion.get(regionKey(region)) : undefined;
  if (own && own.length >= WAIT_MIN_SAMPLES) return { minutes: median(own), basis: 'REGION' };
  if (table.all.length >= WAIT_MIN_SAMPLES) return { minutes: median(table.all), basis: 'ALL' };
  return null;
}

export const remainingMinutes = (typical: number, elapsedMinutes: number): number => Math.max(WAIT_FLOOR_MINUTES, Math.ceil(typical - elapsedMinutes));

/** Ongkir of a region from Master Ongkir (the highest active rate of any tariff type); an unknown region counts as 0. */
export async function regionFee(store: Store, areaId: string): Promise<(region: string) => number> {
  const rows = await store.select({ key: setupCharges.regionKey, amount: setupCharges.amount }).from(setupCharges).where(and(eq(setupCharges.areaId, areaId), eq(setupCharges.status, 'ACTIVE'), isNull(setupCharges.deletedAt)));
  const byKey = new Map<string, number>();
  for (const row of rows) byKey.set(row.key, Math.max(byKey.get(row.key) ?? 0, row.amount));
  return (region) => byKey.get(regionKey(region)) ?? 0;
}

type Snapshot = { region_name?: string | null };

export async function loadDurationTable(store: Store, areaId: string, fee: (region: string) => number, now = new Date()): Promise<DurationTable> {
  const since = new Date(now.getTime() - WAIT_HISTORY_DAYS * 86_400_000);
  const rows = await store.select({ pickup: orders.pickupSnapshot, destination: orders.destinationSnapshot, completedAt: orders.completedAt,
    assignedAt: sql<number | null>`(select extract(epoch from max(oa.assigned_at))::float8 from order_assignments oa where oa.order_id = "orders"."id")` })
    .from(orders).where(and(eq(orders.areaId, areaId), eq(orders.status, 'COMPLETED'), isNull(orders.autoCompletedAt), isNull(orders.deletedAt), sql`${orders.completedAt} >= ${since.toISOString()}::timestamptz`))
    .orderBy(sql`${orders.completedAt} desc`).limit(2000);
  return buildDurationTable(rows.flatMap((row) => {
    if (!row.completedAt || !row.assignedAt) return [];
    return [{ pickup: ((row.pickup ?? {}) as Snapshot).region_name ?? null, destination: ((row.destination ?? {}) as Snapshot).region_name ?? null, minutes: (row.completedAt.getTime() - row.assignedAt * 1000) / 60_000 }];
  }), fee);
}

/** ON BID drivers of the area who could take this order: verified, operational, enough balance for its commission and not already deciding on another offer. */
export function eligibleDrivers(store: Store, areaId: string, commissionAmount: number) {
  const deciding = store.select({ id: orderOffers.driverId }).from(orderOffers).where(eq(orderOffers.status, 'PENDING'));
  return store.select({ id: drivers.id, userId: drivers.userId, username: drivers.username, displayName: users.displayName, gender: drivers.gender, gacorSince: drivers.gacorSince, ratingSummary: drivers.ratingSummary, quality: drivers.qualityScore,
    state: drivers.currentOperationalState, active: drivers.currentActiveOrderCount })
    .from(drivers).innerJoin(users, eq(users.id, drivers.userId))
    .where(and(eq(drivers.areaId, areaId), eq(drivers.bidStatus, 'ON_BID'), isNull(drivers.gpsOffAt), eq(drivers.verificationStatus, 'VERIFIED'), isNull(drivers.deletedAt),
      inArray(drivers.status, [...OPERATIONAL_DRIVER_STATUSES]), sql`${drivers.balanceAmount} >= ${commissionAmount}`, notInArray(drivers.id, deciding)));
}

const nickname = (row: { username: string | null; displayName: string }): string => (row.username?.trim() || row.displayName.trim().split(/\s+/)[0] || 'Driver');
const asGender = (value: string | null): GenderCode | null => (value === 'L' || value === 'P' ? value : null);

export type RequestableDriver = {
  id: string; name: string; gender: GenderCode | null; photo_url: string | null; is_gacor: boolean; rating: { average: number; count: number; is_new: boolean } | null;
  status: 'READY' | 'BUSY'; active_orders: number; wait_minutes: number | null; wait_region: string | null;
};

/** What the customer sees when choosing a driver: everyone ON BID, who is free, and for the busy ones how many minutes to wait. */
export async function listRequestableDrivers(store: Store, input: { areaId: string; commissionAmount: number; gender?: GenderCode | undefined }, now = new Date()) {
  const all = await eligibleDrivers(store, input.areaId, input.commissionAmount);
  const counts = { all: all.length, L: all.filter((row) => row.gender === 'L').length, P: all.filter((row) => row.gender === 'P').length };
  const shown = input.gender ? all.filter((row) => row.gender === input.gender) : all;
  const busy = shown.filter((row) => row.state !== 'STAY' || row.active > 0);
  const fee = busy.length ? await regionFee(store, input.areaId) : () => 0;
  const table = busy.length ? await loadDurationTable(store, input.areaId, fee, now) : { byRegion: new Map(), all: [] };
  const running = busy.length ? await store.select({ driverId: orders.assignedDriverId, pickup: orders.pickupSnapshot, destination: orders.destinationSnapshot,
    assignedAt: sql<number | null>`(select extract(epoch from oa.assigned_at)::float8 from order_assignments oa where oa.order_id = "orders"."id" and oa.status = 'ACTIVE')` })
    .from(orders).where(and(inArray(orders.assignedDriverId, busy.map((row) => row.id)), notInArray(orders.status, ['COMPLETED', 'CANCELLED', 'FAILED', 'WAITING_ADMIN']), isNull(orders.deletedAt))) : [];
  const photos = shown.length ? new Set((await store.select({ driverId: driverDocuments.driverId }).from(driverDocuments).where(and(inArray(driverDocuments.driverId, shown.map((row) => row.id)), eq(driverDocuments.docType, 'SELFIE')))).map((row) => row.driverId)) : new Set<string>();
  const list: RequestableDriver[] = shown.map((row) => {
    const rating = (row.ratingSummary ?? null) as { average: number; count: number; is_new?: boolean } | null;
    const base = { id: row.id, name: nickname(row), gender: asGender(row.gender), photo_url: photos.has(row.id) ? '/api/v1/public/drivers/' + row.id + '/photo' : null, is_gacor: row.gacorSince !== null, rating: rating && rating.count > 0 ? { average: rating.average, count: rating.count, is_new: rating.is_new ?? false } : null, active_orders: row.active };
    if (row.state === 'STAY' && row.active === 0) return { ...base, status: 'READY' as const, wait_minutes: 0, wait_region: null };
    // The driver finishes when the slowest of the running orders does; each one is judged by the usual time in its own region.
    let longest: { minutes: number; region: string | null } | null = null;
    let unknown = false;
    for (const order of running.filter((item) => item.driverId === row.id)) {
      const region = referenceRegion(((order.pickup ?? {}) as Snapshot).region_name, ((order.destination ?? {}) as Snapshot).region_name, fee);
      const typical = typicalMinutes(table, region);
      if (!typical) { unknown = true; continue; }
      const elapsed = order.assignedAt ? (now.getTime() - order.assignedAt * 1000) / 60_000 : 0;
      const left = remainingMinutes(typical.minutes, elapsed);
      if (!longest || left > longest.minutes) longest = { minutes: left, region };
    }
    return { ...base, status: 'BUSY' as const, wait_minutes: unknown && !longest ? null : (longest?.minutes ?? WAIT_FLOOR_MINUTES), wait_region: longest?.region ?? null };
  });
  // Priority (Cak Ed, 16 Nov 2026): Gacor first, then drivers who are ready, then the smallest estimated wait.
  const quality = new Map(shown.map((row) => [row.id, Number(row.quality ?? 0)]));
  const rank = (row: RequestableDriver) => (row.status === 'READY' ? 0 : 1);
  list.sort((a, b) => Number(b.is_gacor) - Number(a.is_gacor) || rank(a) - rank(b) || (a.wait_minutes ?? 999) - (b.wait_minutes ?? 999) || (quality.get(b.id) ?? 0) - (quality.get(a.id) ?? 0) || (b.rating?.average ?? 0) - (a.rating?.average ?? 0) || a.name.localeCompare(b.name, 'id'));
  return { drivers: list, gender_counts: counts };
}
