// Driver rating and quality score (Cak Ed, 16 Nov 2026). One place for the rules so dispatch, Gacor, the marketplace driver list and the monthly reward agree.
//  Stage 1  smoothed rating: drivers start at a fair 4,5, the last 90 days weigh more, and from 30 ratings on the driver's own ratings decide.
//  Stage 2  guard rails: one customer counts at most their latest 3 ratings per driver, admins can hide a rating, suspicious patterns are flagged.
//  Stage 3  reasons for 1-3 stars (reasons outside the driver's control do not count) and a 0-100 quality score: rating 50, punctuality + completion 30, complaints + declined offers 20.
import { and, eq, gte, inArray, isNull, lt, sql, type SQL } from 'drizzle-orm';
import type { Database, Transaction } from '../../db/client.js';
import { drivers, orderOffers, orders, ratings, supportRequests } from '../../db/schema.js';
import { cancelledByDriver, finishedOrderTotals } from './driver-orders.js';
import { driverDurationStats } from './duration.js';

type Store = Database | Transaction;

/** Rating that a driver without ratings starts from, and how many ratings it takes before the driver's own ratings decide (Cak Ed: 30). */
export const RATING_PRIOR = 4.5;
export const RATING_OFFICIAL_MIN = 30;
/** Customers see "Driver Baru" until the driver has finished this many orders (Cak Ed, 16 Nov 2026: "30 order"). It used to wait for 30 ratings, which hid the rating of every driver. */
export const NEW_DRIVER_ORDERS = 30;
/** Ratings from the last RATING_RECENT_DAYS weigh 1, older ones RATING_OLD_WEIGHT. */
export const RATING_RECENT_DAYS = 90;
export const RATING_OLD_WEIGHT = 0.4;
/** One customer influences a driver through at most this many (latest) ratings. */
export const RATING_CUSTOMER_CAP = 3;
/** Offers and cancellations are looked at over this many days for the quality score. */
export const QUALITY_WINDOW_DAYS = 30;

export const QUALITY_WEIGHTS = { rating: 50, reliability: 30, discipline: 20 } as const;

/** Reasons offered when a customer gives 1-3 stars. `counts: false` = outside the driver's control, the rating is left out of the driver's score. */
export const RATING_REASONS = [
  { code: 'DRIVER_LAMBAT', label: 'Driver Lambat', counts: true, late: true, rude: false },
  { code: 'DRIVER_KASAR', label: 'Driver Kurang Ramah', counts: true, late: false, rude: true },
  { code: 'DRIVER_LAINNYA', label: 'Masalah Lain Dari Driver', counts: true, late: false, rude: false },
  { code: 'MERCHANT_LAMA', label: 'Merchant Lama Menyiapkan', counts: false, late: false, rude: false },
  { code: 'CUACA', label: 'Cuaca Atau Jalan', counts: false, late: false, rude: false },
  { code: 'ALAMAT_SALAH', label: 'Alamat Kurang Jelas', counts: false, late: false, rude: false },
  { code: 'ONGKIR', label: 'Ongkir Terasa Mahal', counts: false, late: false, rude: false },
] as const;
export type RatingReasonCode = (typeof RATING_REASONS)[number]['code'];
export const RATING_REASON_CODES = RATING_REASONS.map((reason) => reason.code) as [RatingReasonCode, ...RatingReasonCode[]];
export const RATING_REASON_MAX_SCORE = 3;
const reasonOf = (code: string | null) => RATING_REASONS.find((reason) => reason.code === code);

export type RatingRow = { score: number; createdAt: Date; raterId: string; reasonCode: string | null };
export type RatingSummary = { average: number; count: number; raw_average: number };
/** What `drivers.rating_summary` holds. */
export type StoredRating = RatingSummary & { is_new: boolean };

/** The rating a customer sees of a driver, also shown to the driver and Admin: no number while nobody has rated the driver. */
export function customerView(stored: unknown): { is_new: boolean; average: number | null; count: number } {
  const summary = stored as Partial<StoredRating> | null;
  return { is_new: summary?.is_new ?? true, average: summary?.count ? summary.average ?? null : null, count: summary?.count ?? 0 };
}

const round1 = (value: number) => Math.round(value * 10) / 10;
const round2 = (value: number) => Math.round(value * 100) / 100;

/** Ratings that count for the driver, each with its weight: customer cap (latest 3 per customer), reasons outside the driver's control are left out, recent ratings weigh more. */
export function weightedRatings(rows: RatingRow[], now: Date, options: { recencyWeights?: boolean } = {}): { score: number; weight: number; reason: string | null }[] {
  const recency = options.recencyWeights ?? true;
  const seen = new Map<string, number>();
  const result: { score: number; weight: number; reason: string | null }[] = [];
  for (const row of [...rows].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())) {
    const rank = (seen.get(row.raterId) ?? 0) + 1;
    seen.set(row.raterId, rank);
    if (rank > RATING_CUSTOMER_CAP) continue;
    const reason = reasonOf(row.reasonCode);
    if (reason && !reason.counts) continue;
    const ageDays = (now.getTime() - row.createdAt.getTime()) / 86_400_000;
    result.push({ score: row.score, weight: recency && ageDays > RATING_RECENT_DAYS ? RATING_OLD_WEIGHT : 1, reason: row.reasonCode });
  }
  return result;
}

/** Smoothed average: (prior x 30 + sum of weighted stars) / (30 + sum of weights). Few ratings stay near 4,5, many ratings decide. */
export function summarize(rows: RatingRow[], now = new Date(), options: { recencyWeights?: boolean } = {}): RatingSummary {
  const counted = weightedRatings(rows, now, options);
  const weight = counted.reduce((sum, row) => sum + row.weight, 0);
  const total = counted.reduce((sum, row) => sum + row.weight * row.score, 0);
  const raw = counted.length ? counted.reduce((sum, row) => sum + row.score, 0) / counted.length : 0;
  return { average: round2((RATING_PRIOR * RATING_OFFICIAL_MIN + total) / (RATING_OFFICIAL_MIN + weight)), count: counted.length, raw_average: round2(raw) };
}

export type QualityInput = {
  summary: RatingSummary; completed: number; cancelled: number; lateRatings: number; rudeRatings: number; offers: number; declined: number;
  /** Complaints about the driver that still count, and orders judged late or suspiciously fast by modules/ratings/duration.ts. */
  complaints?: number; lateOrders?: number; fastOrders?: number;
};

/** 0-100. Every share is smoothed with a small prior so a driver with little data is not swung by one event. */
export function qualityScore(input: QualityInput): number {
  const ratingPart = Math.min(5, Math.max(1, input.summary.average)) / 5;
  const completion = (input.completed + 9) / (input.completed + input.cancelled + 10);
  const base = Math.max(input.summary.count, input.completed) + 10;
  const timeliness = Math.max(0, 1 - (input.lateRatings + (input.lateOrders ?? 0) + (input.fastOrders ?? 0)) / base);
  const reliability = 0.5 * completion + 0.5 * timeliness;
  // A complaint about the driver weighs double a low-star reason (Cak Ed, poin 18).
  const politeness = Math.max(0, 1 - (input.rudeRatings + 2 * (input.complaints ?? 0)) / base);
  const acceptance = 1 - input.declined / (input.offers + 10);
  const discipline = 0.5 * politeness + 0.5 * acceptance;
  const score = QUALITY_WEIGHTS.rating * ratingPart + QUALITY_WEIGHTS.reliability * reliability + QUALITY_WEIGHTS.discipline * discipline;
  return round1(Math.min(100, Math.max(0, score)));
}

/** Complaints that count against a driver (Cak Ed, 16 Nov 2026): aimed at the driver, and not closed by an admin as "Tidak Terbukti". */
export const complaintAboutDriver = (): SQL => and(eq(supportRequests.complaintTarget, 'DRIVER'), isNull(supportRequests.deletedAt),
  sql`(${supportRequests.status} <> 'RESOLVED' or ${supportRequests.driverFault} is distinct from false)`)!;

/** Recomputes rating summary and quality score of the given drivers (all drivers when none are given) and stores them on the driver row. A driver in Training gets no quality score. */
export async function refreshDriverQuality(store: Store, driverIds?: string[], now = new Date()): Promise<number> {
  const people = await store.select({ id: drivers.id, status: drivers.status }).from(drivers).where(and(isNull(drivers.deletedAt), driverIds ? inArray(drivers.id, driverIds) : undefined));
  if (!people.length) return 0;
  const ids = people.map((row) => row.id);
  const since = new Date(now.getTime() - QUALITY_WINDOW_DAYS * 86_400_000);
  const ratingRows = await store.select({ driverId: ratings.subjectId, score: ratings.score, createdAt: ratings.createdAt, raterId: ratings.raterId, reasonCode: ratings.reasonCode }).from(ratings)
    .where(and(eq(ratings.subjectType, 'DRIVER'), eq(ratings.visibility, 'VISIBLE'), inArray(ratings.subjectId, ids)));
  const doneBy = await finishedOrderTotals(store, ids, since);
  const lifetimeBy = await finishedOrderTotals(store, ids);
  const cancelled = await store.select({ driverId: orders.assignedDriverId, total: sql<number>`count(*)::int` }).from(orders)
    .where(and(inArray(orders.assignedDriverId, ids), cancelledByDriver(), gte(orders.cancelledAt, since))).groupBy(orders.assignedDriverId);
  const offered = await store.select({ driverId: orderOffers.driverId, total: sql<number>`count(*)::int`, declined: sql<number>`count(*) filter (where ${orderOffers.status} in ('DECLINED', 'EXPIRED'))::int` }).from(orderOffers)
    .where(and(inArray(orderOffers.driverId, ids), gte(orderOffers.offeredAt, since), sql`${orderOffers.status} <> 'PENDING'`, sql`${orderOffers.status} <> 'CANCELLED'`)).groupBy(orderOffers.driverId);
  const complaintSince = new Date(now.getTime() - RATING_RECENT_DAYS * 86_400_000);
  const complained = await store.select({ driverId: supportRequests.driverId, total: sql<number>`count(*)::int` }).from(supportRequests)
    .where(and(complaintAboutDriver(), inArray(supportRequests.driverId, ids), gte(supportRequests.createdAt, complaintSince))).groupBy(supportRequests.driverId);
  const complaintsBy = new Map(complained.map((row) => [row.driverId as string, row.total]));
  const durations = await driverDurationStats(store, now);
  const byDriver = new Map<string, RatingRow[]>();
  for (const row of ratingRows) (byDriver.get(row.driverId) ?? byDriver.set(row.driverId, []).get(row.driverId)!).push(row);
  const cancelledBy = new Map(cancelled.map((row) => [row.driverId as string, row.total]));
  const offeredBy = new Map(offered.map((row) => [row.driverId, row]));
  for (const person of people) {
    const rows = byDriver.get(person.id) ?? [];
    const summary: StoredRating = { ...summarize(rows, now), is_new: (lifetimeBy.get(person.id) ?? 0) < NEW_DRIVER_ORDERS };
    const counted = weightedRatings(rows, now);
    const offers = offeredBy.get(person.id);
    const score = person.status === 'TRAINING' ? null : qualityScore({
      summary, completed: doneBy.get(person.id) ?? 0, cancelled: cancelledBy.get(person.id) ?? 0,
      lateRatings: counted.filter((row) => reasonOf(row.reason)?.late).length, rudeRatings: counted.filter((row) => reasonOf(row.reason)?.rude).length,
      offers: offers?.total ?? 0, declined: offers?.declined ?? 0, complaints: complaintsBy.get(person.id) ?? 0, lateOrders: durations.get(person.id)?.late ?? 0, fastOrders: durations.get(person.id)?.fast ?? 0,
    });
    await store.update(drivers).set({ ratingSummary: summary, qualityScore: score === null ? null : score.toFixed(1), qualityUpdatedAt: now }).where(eq(drivers.id, person.id));
  }
  return people.length;
}

/** Smoothed rating of one calendar month only (monthly reward tie-break, Cak Ed 16 Nov 2026): the same rules, but without the recency weights and only ratings given in that month. */
export async function monthlyRatingAverages(store: Store, driverIds: string[], from: Date, to: Date): Promise<Map<string, RatingSummary>> {
  const result = new Map<string, RatingSummary>();
  if (!driverIds.length) return result;
  const rows = await store.select({ driverId: ratings.subjectId, score: ratings.score, createdAt: ratings.createdAt, raterId: ratings.raterId, reasonCode: ratings.reasonCode }).from(ratings)
    .where(and(eq(ratings.subjectType, 'DRIVER'), eq(ratings.visibility, 'VISIBLE'), inArray(ratings.subjectId, driverIds), gte(ratings.createdAt, from), lt(ratings.createdAt, to)));
  const byDriver = new Map<string, RatingRow[]>();
  for (const row of rows) (byDriver.get(row.driverId) ?? byDriver.set(row.driverId, []).get(row.driverId)!).push(row);
  for (const id of driverIds) result.set(id, summarize(byDriver.get(id) ?? [], to, { recencyWeights: false }));
  return result;
}

/** Plain average of the ratings given in a period, by the same rules as the smoothed one (reasons outside the driver's control and more than 3 ratings of one customer do not count). For Papan Risiko and Laporan Performa. */
export async function periodRatings(store: Store, from: Date, to = new Date()): Promise<Map<string, { average: number; count: number; low: number }>> {
  const rows = await store.select({ driverId: ratings.subjectId, score: ratings.score, createdAt: ratings.createdAt, raterId: ratings.raterId, reasonCode: ratings.reasonCode }).from(ratings)
    .where(and(eq(ratings.subjectType, 'DRIVER'), eq(ratings.visibility, 'VISIBLE'), gte(ratings.createdAt, from), lt(ratings.createdAt, to)));
  const byDriver = new Map<string, RatingRow[]>();
  for (const row of rows) (byDriver.get(row.driverId) ?? byDriver.set(row.driverId, []).get(row.driverId)!).push(row);
  return new Map([...byDriver].map(([id, list]) => {
    const counted = weightedRatings(list, to, { recencyWeights: false });
    return [id, { average: counted.length ? round2(counted.reduce((sum, row) => sum + row.score, 0) / counted.length) : 0, count: counted.length, low: counted.filter((row) => row.score <= 2).length }];
  }));
}

const rowsOf = async <T>(db: Database, query: SQL): Promise<T[]> => (await db.execute(query)) as unknown as T[];

export type RatingFlag = { code: 'REPEAT_FIVE' | 'NEW_ACCOUNT_FIVE' | 'SPIKE' | 'SLOW_ORDERS' | 'FAST_ORDERS'; driver_id: string; driver_code: string; label: string; detail: string };

/** Patterns an admin should look at, from the last 30 days. They only flag; hiding a rating is the admin's decision. */
export async function suspiciousRatings(db: Database, now = new Date()): Promise<RatingFlag[]> {
  const since = new Date(now.getTime() - 30 * 86_400_000).toISOString();
  const week = new Date(now.getTime() - 7 * 86_400_000).toISOString();
  const earlier = new Date(now.getTime() - 28 * 86_400_000).toISOString();
  const flags: RatingFlag[] = [];
  const repeat = await rowsOf<{ driver_id: string; driver_code: string; customer: string; total: number }>(db, sql`
    select r.subject_id as driver_id, d.driver_code, coalesce(c.name, 'Pelanggan') as customer, count(*)::int as total
    from ratings r join drivers d on d.id = r.subject_id left join customers c on c.id = r.rater_id
    where r.subject_type = 'DRIVER' and r.visibility = 'VISIBLE' and r.score = 5 and r.created_at >= ${since}::timestamptz
    group by r.subject_id, d.driver_code, r.rater_id, c.name having count(*) >= 3 order by total desc limit 50`);
  for (const row of repeat) flags.push({ code: 'REPEAT_FIVE', driver_id: row.driver_id, driver_code: row.driver_code, label: 'Pelanggan Sama Memberi Bintang 5 Berulang', detail: row.customer + ' memberi ' + row.total + ' kali bintang 5 dalam 30 hari.' });
  const fresh = await rowsOf<{ driver_id: string; driver_code: string; customer: string; total: number }>(db, sql`
    select r.subject_id as driver_id, d.driver_code, coalesce(c.name, 'Pelanggan') as customer, count(*)::int as total
    from ratings r join drivers d on d.id = r.subject_id join customers c on c.id = r.rater_id
    where r.subject_type = 'DRIVER' and r.visibility = 'VISIBLE' and r.created_at >= ${since}::timestamptz and c.created_at >= ${since}::timestamptz
    group by r.rater_id, r.subject_id, d.driver_code, c.name
    having count(*) >= 2 and min(r.score) = 5 and not exists (select 1 from ratings x where x.rater_id = r.rater_id and x.subject_type = 'DRIVER' and x.subject_id <> r.subject_id)
    order by total desc limit 50`);
  for (const row of fresh) flags.push({ code: 'NEW_ACCOUNT_FIVE', driver_id: row.driver_id, driver_code: row.driver_code, label: 'Pelanggan Baru Hanya Menilai Satu Driver Dengan Bintang 5', detail: row.customer + ' (akun baru) memberi ' + row.total + ' kali bintang 5 ke driver ini saja.' });
  const spike = await rowsOf<{ driver_id: string; driver_code: string; recent: number; before: number }>(db, sql`
    select r.subject_id as driver_id, d.driver_code,
      count(*) filter (where r.created_at >= ${week}::timestamptz)::int as recent,
      count(*) filter (where r.created_at < ${week}::timestamptz and r.created_at >= ${earlier}::timestamptz)::int as before
    from ratings r join drivers d on d.id = r.subject_id
    where r.subject_type = 'DRIVER' and r.visibility = 'VISIBLE' and r.score = 5 and r.created_at >= ${earlier}::timestamptz
    group by r.subject_id, d.driver_code
    having count(*) filter (where r.created_at >= ${week}::timestamptz) >= 5
      and count(*) filter (where r.created_at >= ${week}::timestamptz) > 3 * greatest(1, count(*) filter (where r.created_at < ${week}::timestamptz) / 3.0)`);
  for (const row of spike) flags.push({ code: 'SPIKE', driver_id: row.driver_id, driver_code: row.driver_code, label: 'Lonjakan Bintang 5 Mendadak', detail: row.recent + ' bintang 5 dalam 7 hari terakhir, biasanya sekitar ' + Math.round(row.before / 3) + ' per minggu.' });
  // Order duration (poin 20): several orders slower than usual because of the driver, or finished suspiciously fast.
  const durations = await driverDurationStats(db, now);
  const noteworthy = [...durations].filter(([, stat]) => stat.late >= 3 || stat.fast >= 2);
  if (noteworthy.length) {
    const codes = new Map((await db.select({ id: drivers.id, code: drivers.driverCode }).from(drivers).where(inArray(drivers.id, noteworthy.map(([id]) => id)))).map((row) => [row.id, row.code]));
    for (const [id, stat] of noteworthy) {
      if (stat.late >= 3) flags.push({ code: 'SLOW_ORDERS', driver_id: id, driver_code: codes.get(id) ?? '', label: 'Order Sering Lebih Lambat Dari Biasanya', detail: stat.late + ' dari ' + stat.considered + ' order 30 hari terakhir jauh lebih lambat dari waktu biasa di regionnya (waktu tunggu di toko tidak dihitung).' });
      if (stat.fast >= 2) flags.push({ code: 'FAST_ORDERS', driver_id: id, driver_code: codes.get(id) ?? '', label: 'Order Selesai Terlalu Cepat', detail: stat.fast + ' order 30 hari terakhir selesai jauh lebih cepat dari waktu biasa, periksa progresnya.' });
    }
  }
  return flags;
}

