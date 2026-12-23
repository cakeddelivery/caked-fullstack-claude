import { createHash } from 'node:crypto';
import { and, asc, desc, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import type { RainPhotoAssessor, RainPhotoCheck } from '../../adapters/rain-photo-assessor.js';
import type { Database, Transaction } from '../../db/client.js';
import { driverLocations, driverProgressSnapshots, orderEvents, orders, regionBoundaries } from '../../db/schema.js';
import { distanceMeters } from '../../shared/geo.js';
import { decodeImageDataUrl } from '../../shared/images.js';
import { within } from '../../shared/within.js';
import { regionKey } from '../master/region.js';
import { dispatch, keys } from '../realtime/hub.js';
import { pointInside } from '../regionmap/geo.js';
import type { RainLevel, RainReading, RainSatellite } from '../weather/rain-satellite.js';

/**
 * Charge hujan (Cak Ed, 16 to 29 Nov 2026; audit 22 Des 2026: "padahal hujan tapi charge hujan tidak aktif"). The rain is read from the
 * weather satellite where the driver is and was: at PROSES ORDER, at every progress press, and now. It is advice. The driver switches the
 * charge on, with one tap when the satellite saw rain on the trip and with a live photo when it did not, and Admin has the last word.
 */

/** Where a reading was taken: the phone, its last GPS ping, a point an admin gave, or the places of the order (their point, else the middle of their region). */
export type RainBasis = 'PHONE' | 'LAST_PING' | 'POINT' | 'PICKUP_POINT' | 'PICKUP_REGION' | 'DESTINATION_POINT' | 'DESTINATION_REGION';
export type RainSpot = { latitude: number; longitude: number; basis: RainBasis; region_name: string | null };
export type RainFinding = {
  available: boolean; level: RainLevel | null; raining: boolean; mm_per_hour: number | null; nearest_km: number | null; observed_at: string | null;
  basis: RainBasis | null; region_name: string | null;
};
export type RainPhone = { latitude: number; longitude: number };
export type RainPhotoInfo = { taken_at: string; latitude?: number | undefined; longitude?: number | undefined; accuracy_m?: number | undefined };
/** Everything known about a rain photo when it arrives. */
export type RainProof = { taken_at: string; latitude: number | null; longitude: number | null; accuracy_m: number | null; weather: RainFinding; photo_check: RainPhotoCheck | null };

type Store = Database | Transaction;
type Order = typeof orders.$inferSelect;

/** The position from the phone is believed when the driver can have ridden there since the last GPS ping, so nobody asks about a rainy place elsewhere (N11, Cak Ed 22 Nov 2026), while a driver on the road is never refused. */
const STRAY_METERS = 300;
const RIDE_METERS_PER_SECOND = 25;
const PING_MAX_AGE_MS = 10 * 60_000;
/** The picture of a moment is published within this time; until then the newest one stands in. */
const PICTURE_DELAY_MS = 40 * 60_000;
/** Longest wait of a driver or admin for a reading, and of a driver who saves a photo. */
const READ_LIMIT_MS = 10_000;
const SAVE_LIMIT_MS = 4_000;
/** A photo time further back than this, or in the future, comes from a wrong phone clock. */
const PHOTO_MAX_AGE_MS = 12 * 3_600_000;
const KEPT_PHOTO_CHECKS = 200;
/** Rain once shown to the driver stays valid this long, so the one-tap charge does not fail on a newer, dry picture. */
const SHOWN_FOR_MS = 30 * 60_000;
const KEPT_SHOWN = 500;

const finding = (spot: RainSpot | null, reading: RainReading): RainFinding => ({
  ...(reading.available ? { available: true, level: reading.level, raining: reading.raining, mm_per_hour: reading.mm_per_hour, nearest_km: reading.nearest_km, observed_at: reading.observed_at }
    : { available: false, level: null, raining: false, mm_per_hour: null, nearest_km: null, observed_at: null }),
  basis: spot?.basis ?? null, region_name: spot?.region_name ?? null,
});
const unknown = (spot: RainSpot | null): RainFinding => finding(spot, { available: false, reason: 'NO_DATA' });

/** Rain at the place beats rain nearby, which beats a dry reading; then the harder or the closer rain. */
const strength = (found: RainFinding): number => (!found.available ? -1 : found.level === 'HERE' ? 1000 + (found.mm_per_hour ?? 0) : found.level === 'NEAR' ? 100 - (found.nearest_km ?? 0) : 0);
const strongest = <T extends RainFinding>(list: T[]): T | null => list.reduce<T | null>((best, item) => (best && strength(best) >= strength(item) ? best : item), null);

const clock = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit' });
const decimal = (value: number): string => String(value).replace('.', ',');
const PHOTO_TEXT: Record<RainPhotoCheck['verdict'], string> = { HUJAN: 'foto terlihat hujan', TIDAK_HUJAN: 'foto tidak terlihat hujan', TIDAK_JELAS: 'foto kurang jelas' };
/** The satellite reading and the photo in one line, for the WhatsApp to Admin. */
export function rainText(weather: RainFinding, check: RainPhotoCheck | null): string {
  const seen = !weather.available || !weather.observed_at ? 'data satelit tidak tersedia'
    : 'satelit pukul ' + clock.format(new Date(weather.observed_at)) + ' WIB ' + (weather.level === 'HERE' ? 'mencatat hujan di lokasi (' + decimal(weather.mm_per_hour ?? 0) + ' mm/jam)'
      : weather.level === 'NEAR' ? 'mencatat hujan ' + decimal(weather.nearest_km ?? 0) + ' km dari lokasi' : 'tidak mencatat hujan di sekitar lokasi');
  return seen + (check ? ', ' + PHOTO_TEXT[check.verdict] : '');
}

type RainEvent = Partial<RainFinding> & { step?: string; latitude?: number | null; longitude?: number | null; taken_at?: string; weather?: RainFinding };
/** The reading kept when the order was processed, newest first; null when none was taken. */
export async function latestRainIdentified(store: Store, orderId: string): Promise<(RainFinding & { at: Date }) | null> {
  const [row] = await store.select({ at: orderEvents.occurredAt, metadata: orderEvents.metadata }).from(orderEvents).where(and(eq(orderEvents.orderId, orderId), eq(orderEvents.eventType, 'order.rain_identified'))).orderBy(desc(orderEvents.occurredAt)).limit(1);
  if (!row) return null;
  const meta = row.metadata as RainEvent;
  return {
    available: Boolean(meta.available), level: meta.level ?? null, raining: Boolean(meta.raining), mm_per_hour: meta.mm_per_hour ?? null, nearest_km: meta.nearest_km ?? null, observed_at: meta.observed_at ?? null,
    basis: meta.basis ?? null, region_name: meta.region_name ?? null, at: row.at,
  };
}

export type RainChange = {
  by: 'ADMIN' | 'DRIVER'; automatic: boolean; rain: boolean; reason: string | null; at: Date; photo_file_id: string | null; taken_at: string | null;
  latitude: number | null; longitude: number | null; accuracy_m: number | null; weather: RainFinding | null; photo_check: RainPhotoCheck | null;
};
/** Who switched the charge on or off, newest first, with the proof of each change. */
export async function rainChanges(store: Store, orderId: string): Promise<RainChange[]> {
  const rows = await store.select({ at: orderEvents.occurredAt, type: orderEvents.eventType, metadata: orderEvents.metadata }).from(orderEvents)
    .where(and(eq(orderEvents.orderId, orderId), inArray(orderEvents.eventType, ['order.rain_manual', 'order.rain_auto', 'order.rain_admin', 'order.rain_photo_checked']))).orderBy(desc(orderEvents.occurredAt)).limit(30);
  type Meta = Partial<RainProof> & { asset_id?: string | null; rain?: boolean; reason?: string | null };
  // The AI answer on a photo that was sent before it was checked arrives as an event of its own.
  const checked = new Map(rows.filter((row) => row.type === 'order.rain_photo_checked').map((row) => { const meta = row.metadata as RainPhotoCheck & { asset_id: string }; return [meta.asset_id, { verdict: meta.verdict, reason: meta.reason }] as const; }));
  return rows.filter((row) => row.type !== 'order.rain_photo_checked').slice(0, 10).map((row) => {
    const meta = row.metadata as Meta;
    return {
      by: row.type === 'order.rain_admin' ? 'ADMIN' : 'DRIVER', automatic: row.type === 'order.rain_auto', rain: row.type === 'order.rain_auto' || Boolean(meta.rain), reason: row.type === 'order.rain_admin' ? meta.reason ?? null : null, at: row.at,
      photo_file_id: meta.asset_id ?? null, taken_at: meta.taken_at ?? null, latitude: meta.latitude ?? null, longitude: meta.longitude ?? null, accuracy_m: meta.accuracy_m ?? null,
      weather: meta.weather ?? null, photo_check: meta.photo_check ?? (meta.asset_id ? checked.get(meta.asset_id) ?? null : null),
    };
  });
}

export type OrderRain = ReturnType<typeof createOrderRain>;
export function createOrderRain(db: Database, satellite: RainSatellite, assessor: RainPhotoAssessor) {
  async function regionSpot(name: string | null | undefined, basis: RainBasis, areaId?: string): Promise<RainSpot | null> {
    if (!name || name.trim().length < 2) return null;
    const [row] = await db.select({ geometry: regionBoundaries.geometry, name: regionBoundaries.regionName }).from(regionBoundaries)
      .where(and(eq(regionBoundaries.regionKey, regionKey(name)), areaId ? eq(regionBoundaries.areaId, areaId) : undefined, isNull(regionBoundaries.deletedAt), inArray(regionBoundaries.status, ['ACTIVE', 'PENDING'])))
      .orderBy(asc(regionBoundaries.status)).limit(1);
    if (!row) return null;
    const [longitude, latitude] = pointInside(row.geometry);
    return { latitude, longitude, basis, region_name: row.name };
  }

  /** Without any position of the driver: the place of the order they are at, or heading for. */
  async function orderSpot(order: Order): Promise<RainSpot | null> {
    type Place = { latitude?: number | null; longitude?: number | null; region_name?: string | null } | null;
    const places = [{ place: order.pickupSnapshot as Place, point: 'PICKUP_POINT', region: 'PICKUP_REGION' }, { place: order.destinationSnapshot as Place, point: 'DESTINATION_POINT', region: 'DESTINATION_REGION' }] as const;
    const onTheWay = ['GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER', 'COMPLETED'].includes(order.status);
    for (const { place, point, region } of onTheWay ? [places[1], places[0]] : places) {
      if (place?.latitude != null && place.longitude != null) return { latitude: Number(place.latitude), longitude: Number(place.longitude), basis: point, region_name: place.region_name ?? null };
      const middle = await regionSpot(place?.region_name, region, order.areaId);
      if (middle) return middle;
    }
    return null;
  }

  async function driverSpot(order: Order, driverId: string, phone: RainPhone | null, at: Date): Promise<RainSpot | null> {
    const [row] = await db.select({ latitude: driverLocations.latitude, longitude: driverLocations.longitude, at: driverLocations.recordedAt }).from(driverLocations).where(eq(driverLocations.driverId, driverId));
    const ping = row ? { latitude: Number(row.latitude), longitude: Number(row.longitude), age: Math.abs(at.getTime() - row.at.getTime()) } : null;
    if (phone && (!ping || distanceMeters({ lat: ping.latitude, lng: ping.longitude }, { lat: phone.latitude, lng: phone.longitude }) <= STRAY_METERS + (RIDE_METERS_PER_SECOND * ping.age) / 1000)) {
      return { latitude: phone.latitude, longitude: phone.longitude, basis: 'PHONE', region_name: null };
    }
    if (ping && ping.age <= PING_MAX_AGE_MS) return { latitude: ping.latitude, longitude: ping.longitude, basis: 'LAST_PING', region_name: null };
    return orderSpot(order);
  }

  /** The rain at a place, now or at a moment of the trip. */
  async function read(spot: RainSpot, at?: Date): Promise<RainFinding> {
    let reading = at ? await satellite.readAt(spot.latitude, spot.longitude, at) : await satellite.read(spot.latitude, spot.longitude);
    if (at && !reading.available && Date.now() - at.getTime() < PICTURE_DELAY_MS) reading = await satellite.read(spot.latitude, spot.longitude);
    return finding(spot, reading);
  }

  /** Where the driver was at PROSES ORDER, at every progress press and at every rain photo, with the rain there at that moment. Works long after the order too: the satellite pictures are kept. */
  async function evidence(orderId: string): Promise<(RainFinding & { step: string; at: string })[]> {
    const [steps, events] = await Promise.all([
      db.select({ step: driverProgressSnapshots.progressType, latitude: driverProgressSnapshots.latitude, longitude: driverProgressSnapshots.longitude, source: driverProgressSnapshots.source, at: driverProgressSnapshots.recordedAt }).from(driverProgressSnapshots)
        .where(and(eq(driverProgressSnapshots.orderId, orderId), isNotNull(driverProgressSnapshots.latitude), isNotNull(driverProgressSnapshots.longitude))),
      db.select({ type: orderEvents.eventType, metadata: orderEvents.metadata, at: orderEvents.occurredAt }).from(orderEvents).where(and(eq(orderEvents.orderId, orderId), inArray(orderEvents.eventType, ['order.rain_identified', 'order.rain_manual']))),
    ]);
    const moments: { step: string; at: Date; spot: RainSpot }[] = steps.map((row) => ({ step: row.step, at: row.at, spot: { latitude: Number(row.latitude), longitude: Number(row.longitude), basis: row.source === 'LAST_PING' ? 'LAST_PING' : 'PHONE', region_name: null } }));
    for (const event of events) {
      const meta = event.metadata as RainEvent;
      if (meta.latitude == null || meta.longitude == null) continue;
      const step = event.type === 'order.rain_manual' ? 'PHOTO' : meta.step ?? 'CREATED';
      // An order from Admin is identified at Menuju Pickup: the same moment as that progress press.
      if (step !== 'PHOTO' && moments.some((moment) => moment.step === step)) continue;
      const place = meta.weather ?? meta;
      moments.push({ step, at: meta.taken_at ? new Date(meta.taken_at) : event.at, spot: { latitude: meta.latitude, longitude: meta.longitude, basis: place.basis ?? 'LAST_PING', region_name: place.region_name ?? null } });
    }
    moments.sort((a, b) => a.at.getTime() - b.at.getTime());
    return Promise.all(moments.map(async ({ step, at, spot }) => ({ step, at: at.toISOString(), ...(await read(spot, at)) })));
  }

  const shown = new Map<string, { weather: RainFinding; at: number }>();
  const checks = new Map<string, Promise<RainPhotoCheck | null>>();
  /** What the AI sees on a photo; each photo is sent once. Null when there is no AI or it does not answer. */
  function look(photo: string, checksum: string): Promise<RainPhotoCheck | null> {
    if (!assessor.enabled) return Promise.resolve(null);
    const known = checks.get(checksum);
    if (known) return known;
    const check = assessor.assess(photo).catch(() => null);
    checks.set(checksum, check);
    void check.then((answer) => { if (!answer) checks.delete(checksum); });
    for (const old of checks.keys()) { if (checks.size <= KEPT_PHOTO_CHECKS) break; checks.delete(old); }
    return check;
  }

  return {
    /**
     * Read once per order and kept on it as a hint for the driver and Admin (Cak Ed, 23 Nov 2026): right after PROSES ORDER, or when the driver sets off on
     * an order that Admin or a customer made, or that had no data before. Runs after the answer to the driver: a slow satellite never holds up or fails an order.
     */
    async identify(orderId: string, driverId: string, step: 'CREATED' | 'GOING_TO_PICKUP', phone: RainPhone | null = null): Promise<void> {
      const at = new Date();
      try {
        const [order] = await db.select().from(orders).where(eq(orders.id, orderId));
        if (!order || (step !== 'CREATED' && (await latestRainIdentified(db, orderId))?.available)) return;
        const spot = await driverSpot(order, driverId, phone, at);
        const metadata = { ...(spot ? await read(spot) : unknown(null)), step, latitude: spot?.latitude ?? null, longitude: spot?.longitude ?? null };
        await db.insert(orderEvents).values({ orderId, eventType: 'order.rain_identified', fromStatus: order.status, toStatus: order.status, actorType: 'SYSTEM', actorId: null, source: 'SYSTEM', occurredAt: at, metadata });
        dispatch({ topic: 'orders', to: [keys.staff] });
      } catch { /* the hint is optional */ }
    },

    /** The strongest rain of the trip so far, here and now included; `step` names the earlier moment it was seen at. */
    async trip(order: Order, driverId: string, phone: RainPhone | null): Promise<{ weather: RainFinding; step: string | null; step_at: string | null }> {
      const spot = await driverSpot(order, driverId, phone, new Date());
      const [now, before] = await within(READ_LIMIT_MS, Promise.all([spot ? read(spot) : unknown(null), evidence(order.id)]), [unknown(spot), []]);
      const last = shown.get(order.id);
      const kept = last && Date.now() - last.at <= SHOWN_FOR_MS ? last.weather : null;
      if (now.raining) shown.set(order.id, { weather: now, at: Date.now() });
      for (const old of shown.keys()) { if (shown.size <= KEPT_SHOWN) break; shown.delete(old); }
      const earlier = strongest(before);
      if (kept && strength(kept) > Math.max(strength(now), earlier ? strength(earlier) : -1)) return { weather: kept, step: null, step_at: null };
      if (!earlier || strength(earlier) <= strength(now)) return { weather: now, step: null, step_at: null };
      const { step, at, ...weather } = earlier;
      return { weather, step, step_at: at };
    },

    evidence,

    /** Weather for Cek Ongkir and Order Manual: the point, the pickup region and the destination region; the strongest rain counts. Regions missing from Peta Region are named. */
    async lookup(input: { pickup_region?: string | undefined; destination_region?: string | undefined; latitude?: number | undefined; longitude?: number | undefined }): Promise<RainFinding & { unmapped: string[] }> {
      const point: RainSpot | null = input.latitude !== undefined && input.longitude !== undefined ? { latitude: input.latitude, longitude: input.longitude, basis: 'POINT', region_name: null } : null;
      const [pickup, destination] = await Promise.all([regionSpot(input.pickup_region, 'PICKUP_REGION'), regionSpot(input.destination_region, 'DESTINATION_REGION')]);
      const unmapped = [...new Set([[input.pickup_region, pickup] as const, [input.destination_region, destination] as const].flatMap(([name, spot]) => (name && !spot ? [name] : [])))];
      const spots = [point, pickup, destination].filter((spot) => spot !== null);
      const found = await within(READ_LIMIT_MS, Promise.all(spots.map((spot) => read(spot))), spots.map(unknown));
      return { ...(strongest(found) ?? unknown(null)), unmapped };
    },

    /** The AI's advice on a photo before it is sent; `checked` is false when there is none, which never stops the driver. */
    async checkPhoto(photo: string): Promise<{ checked: boolean; verdict: RainPhotoCheck['verdict'] | null; reason: string | null }> {
      const { bytes } = decodeImageDataUrl(photo, 'photo');
      const check = await look(photo, createHash('sha256').update(bytes).digest('hex'));
      return check ? { checked: true, ...check } : { checked: false, verdict: null, reason: null };
    },

    /** When and where a rain photo was taken, what the satellite saw there, and what the AI saw on it if it was asked before. An older app sends no details: then the arrival and the last GPS ping stand in. */
    async proof(orderId: string, driverId: string, info: RainPhotoInfo | undefined, checksum: string): Promise<RainProof> {
      const now = Date.now();
      const taken = info ? Date.parse(info.taken_at) : now;
      const at = new Date(taken <= now && now - taken <= PHOTO_MAX_AGE_MS ? taken : now);
      const phone = info?.latitude !== undefined && info.longitude !== undefined ? { latitude: info.latitude, longitude: info.longitude } : null;
      const [order] = await db.select().from(orders).where(eq(orders.id, orderId));
      const spot = order ? await driverSpot(order, driverId, phone, at) : null;
      const [weather, photo_check] = await Promise.all([
        spot ? within(SAVE_LIMIT_MS, read(spot, at), unknown(spot)) : unknown(null),
        within(SAVE_LIMIT_MS, checks.get(checksum) ?? Promise.resolve(null), null),
      ]);
      return { taken_at: at.toISOString(), latitude: spot?.latitude ?? null, longitude: spot?.longitude ?? null, accuracy_m: spot?.basis === 'PHONE' ? info?.accuracy_m ?? null : null, weather, photo_check };
    },

    /** A photo that was sent before the AI looked at it is looked at afterwards; the answer is added to the order for Admin. */
    async checkSaved(orderId: string, status: string, assetId: string, photo: string, checksum: string): Promise<void> {
      const check = await look(photo, checksum);
      if (!check) return;
      try {
        await db.insert(orderEvents).values({ orderId, eventType: 'order.rain_photo_checked', fromStatus: status, toStatus: status, actorType: 'AI', actorId: null, source: 'AI', metadata: { asset_id: assetId, ...check } });
        dispatch({ topic: 'orders', to: [keys.staff] });
      } catch { /* advice only */ }
    },
  };
}
