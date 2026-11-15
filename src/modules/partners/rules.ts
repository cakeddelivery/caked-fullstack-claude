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
export const waitingCharge = (minutes: number): number => Math.min(WAITING_MAX_AMOUNT, Math.floor(Math.max(0, minutes) / WAITING_BLOCK_MINUTES) * WAITING_BLOCK_AMOUNT);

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

export const WAIT_ARRIVE_LABEL = 'Tiba di RS Mitra';
export const WAIT_PICKUP_LABEL = 'Ambil Berkas';

/** The places a driver reports, in order: the configured list, else "A - B - C" as three places, else the single-destination default.
 * With a charge tunggu the default is Tiba di RS Mitra, Ambil Berkas, Tiba di tujuan: the wait runs from the first tap to the second (Cak Ed, 15 Nov 2026). */
export function stopLabels(name: string, stops: string[] | null, withWaiting = false): string[] {
  if (stops && stops.length) return stops;
  const parts = name.split(' - ').map((part) => part.trim()).filter(Boolean);
  if (parts.length > 1) return parts;
  return withWaiting ? [WAIT_ARRIVE_LABEL, WAIT_PICKUP_LABEL, 'Tiba di ' + name] : ['Ambil Berkas Di RS Mitra', 'Tiba di ' + name];
}

/** RSINU0109250001-Regar-PMI LAMONGAN: partner prefix + ddmmyy + running number + driver + tujuan (Cak Ed, 15 Nov 2026). */
export function invoiceCode(prefix: string, at: Date, seq: number, driverName: string, serviceName: string): string {
  const [year, month, day] = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: '2-digit', month: '2-digit', day: '2-digit' }).format(at).split('-');
  return prefix + day + month + year + String(seq).padStart(4, '0') + '-' + driverName + '-' + serviceName;
}
