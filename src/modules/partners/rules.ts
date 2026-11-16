// Pure rules of the partner (Rumah Sakit / laboratorium) orders, kept apart from the queries so the money reads in one place.
// Cak Ed, 15 Nov 2026: jam operasional 07.00-22.00 (di luar itu kena charge luar operasional); komisi 10% atas ongkir driver + charge
// luar operasional + charge tunggu (tanpa parkir); charge tunggu sama untuk semua mitra.

export const OPERATION_START_HOUR = 7;
export const OPERATION_END_HOUR = 22;
export const WAITING_BLOCK_MINUTES = 30;
export const WAITING_BLOCK_AMOUNT = 5_000;
export const WAITING_MAX_AMOUNT = 20_000;

const jakartaHour = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jakarta', hour: '2-digit', hourCycle: 'h23' });
const jakartaMonth = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit' });

/** Before 07.00 or from 22.00 (Jakarta time) an order carries the partner's charge luar operasional. */
export const isOutOfHours = (at: Date): boolean => {
  const hour = Number(jakartaHour.format(at));
  return hour < OPERATION_START_HOUR || hour >= OPERATION_END_HOUR;
};

/** Jakarta month key (yyyy-mm) of a moment, used for the monthly "first orders without commission" rule. */
export const monthKey = (at: Date): string => jakartaMonth.format(at);

/** Rp5.000 for every full 30 minutes of waiting, at most Rp20.000. 34 minutes = 5.000, 1 hour = 10.000, 2 hours or more = 20.000. */
export const waitingCharge = (minutes: number, capped = true): number => {
  const raw = Math.floor(Math.max(0, minutes) / WAITING_BLOCK_MINUTES) * WAITING_BLOCK_AMOUNT;
  return capped ? Math.min(WAITING_MAX_AMOUNT, raw) : raw;
};
/** Charge tunggu is capped at Rp20.000 for a LAMKOT tujuan, even past three hours, and follows the duration for NO LAMKOT (Cak Ed, 16 Nov 2026).
 * A tujuan whose TIPE is not filled in yet is capped, the safe side for the partner. */
export const waitingCapped = (tariffType: string | null | undefined): boolean => tariffType !== 'NO_LAMKOT';

export type OrderMoney = { patientFee: number; driverFee: number; outOfHoursCharge: number; waitingCharge: number; parkingAmount: number };
/** What is claimed from the partner: ongkir pasien + both charges + parkir. */
export const patientTotal = (o: OrderMoney): number => o.patientFee + o.outOfHoursCharge + o.waitingCharge + o.parkingAmount;
/** What the driver is paid (before the commission): ongkir driver + both charges + parkir. */
export const driverTotal = (o: OrderMoney): number => o.driverFee + o.outOfHoursCharge + o.waitingCharge + o.parkingAmount;
/** Parkir is never part of the commission. */
export const commissionBase = (o: OrderMoney): number => o.driverFee + o.outOfHoursCharge + o.waitingCharge;
/** `ordinal` = which completed order of the month this is for the driver and service (1 = first). The first `freeMonthly` carry no commission. */
export const commissionFor = (o: OrderMoney, percent: number, ordinal: number, freeMonthly: number): number =>
  ordinal <= freeMonthly || percent <= 0 ? 0 : Math.round(commissionBase(o) * percent / 100);

export const STOP_PICKUP_LABEL = 'Ambil Sampel Di Mitra';
export const STOP_OTW_LABEL = 'OTW Mitra';
export const STOP_FINISH_LABEL = 'Selesaikan Pesanan';

/** An RSINU or RSIM order always runs the same four steps, whatever the tujuan says: the tujuan is only a label (Cak Ed, 16 Nov 2026).
 * Ambil sampel di mitra, tiba di tujuan (the wait starts), OTW mitra (the wait ends), selesaikan pesanan. */
export const hasFixedStops = (kind: string, stopMode: string): boolean => kind === 'PER_TUJUAN' && stopMode === 'ARRIVAL';

/** The places a driver reports, in order: the four fixed steps for a per-tujuan partner, else the configured list, else "A - B - C" as three places. */
export function stopLabels(name: string, stops: string[] | null, fixed = false): string[] {
  if (fixed) return [STOP_PICKUP_LABEL, 'Tiba di ' + name, STOP_OTW_LABEL, STOP_FINISH_LABEL];
  if (stops && stops.length) return stops;
  const parts = name.split(' - ').map((part) => part.trim()).filter(Boolean);
  return parts.length > 1 ? parts : ['Ambil', 'Tiba di ' + name];
}

/** RSINU0109250001-Regar-PMI LAMONGAN: partner prefix + ddmmyy + running number + driver + tujuan (Cak Ed, 15 Nov 2026). */
export function invoiceCode(prefix: string, at: Date, seq: number, driverName: string, serviceName: string): string {
  const [year, month, day] = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: '2-digit', month: '2-digit', day: '2-digit' }).format(at).split('-');
  return prefix + day + month + year + String(seq).padStart(4, '0') + '-' + driverName + '-' + serviceName;
}

/** A driver cannot report two places closer together than this (seconds, from the order start or the previous report). Cak Ed, 15 Nov 2026 audit T2. */
export const minStopGapSeconds = (): number => Number(process.env.PARTNER_MIN_STOP_GAP_SECONDS ?? 120);
/** Gaps shorter than this (minutes) between two reports look rushed and are flagged for the Admin. */
export const RUSHED_GAP_MINUTES = 4;
/** Places reported within this many metres of each other count as "the same spot". */
export const SAME_SPOT_METERS = 50;

export type StopPoint = { reportedAt: Date | null; latitude: number | null; longitude: number | null };
const EARTH_RADIUS_M = 6_371_000;
export function distanceMeters(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }): number {
  const rad = (degrees: number) => degrees * Math.PI / 180;
  const dLat = rad(b.latitude - a.latitude);
  const dLon = rad(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(h));
}

export type ReviewFlag = { code: 'RUSHED' | 'SAME_SPOT'; label: string };
/** Why an order deserves a second look by the Admin (never blocks anything): reports made minutes apart, or every place reported from one spot. */
export function reviewFlags(startedAt: Date, stops: StopPoint[]): ReviewFlag[] {
  const flags: ReviewFlag[] = [];
  const reported = stops.filter((stop) => stop.reportedAt !== null);
  let previous = startedAt.getTime();
  let rushed = false;
  for (const stop of reported) { if ((stop.reportedAt!.getTime() - previous) / 60_000 < RUSHED_GAP_MINUTES) rushed = true; previous = stop.reportedAt!.getTime(); }
  if (rushed) flags.push({ code: 'RUSHED', label: 'Jeda antar tempat sangat singkat (kurang dari ' + RUSHED_GAP_MINUTES + ' menit)' });
  const located = reported.filter((stop) => stop.latitude !== null && stop.longitude !== null) as (StopPoint & { latitude: number; longitude: number })[];
  if (located.length >= 2 && located.every((stop) => located.every((other) => distanceMeters(stop, other) < SAME_SPOT_METERS))) flags.push({ code: 'SAME_SPOT', label: 'Semua tempat dilaporkan dari titik yang sama (kurang dari ' + SAME_SPOT_METERS + ' m)' });
  return flags;
}
