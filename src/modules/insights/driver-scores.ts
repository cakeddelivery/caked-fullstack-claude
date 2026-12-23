// Reads what a page of drivers did in their score window and turns it into the Rating Driver (3 Faktor) view. The rules are in rating-score.ts;
// the driver's own popup and the Admin list both come from here, so they always show the same numbers.
import { and, eq, gte, inArray, lt, sql } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { auditLogs, driverAttendance, driverBalanceEntries, drivers, driverStatusEvents, orders } from '../../db/schema.js';
import { businessDate, shiftBusinessDate } from '../../shared/time.js';
import { feesStartDate } from '../finance/fee-start.js';
import { cancelledByDriver, finishedOrdersByDay, finishedOrderTotals } from '../ratings/driver-orders.js';
import { customerView, RATING_PRIOR, type StoredRating } from '../ratings/quality.js';
import { DRESSCODE_FULL_PERCENT, DRESSCODE_WINDOW_DAYS, RATING_MIN_DAYS, RATING_MIN_ORDERS, scoreDriver, scoreWindow, type ScoreConfig } from './rating-score.js';

const jakartaDay = (column: typeof driverStatusEvents.occurredAt | typeof orders.cancelledAt) => sql<string>`to_char(${column} at time zone 'Asia/Jakarta', 'YYYY-MM-DD')`;

/** Rows grouped per driver, empty for a driver without any. */
function perDriver<T extends { driverId: string | null }>(rows: readonly T[]): (driverId: string) => T[] {
  const map = new Map<string, T[]>();
  for (const row of rows) if (row.driverId) (map.get(row.driverId) ?? map.set(row.driverId, []).get(row.driverId)!).push(row);
  return (driverId) => map.get(driverId) ?? [];
}

export type DriverScoreView = ReturnType<typeof scoreView>;

function scoreView(result: ReturnType<typeof scoreDriver>, config: ScoreConfig, extra: { today: string; from: string; closedDays: number; stored: unknown; lifetimeOrders: number; counts: Record<string, number> }) {
  const weights = config.weightCustomer + config.weightPerformance + config.weightProfessional || 1;
  const percent = (weight: number) => Math.round((weight / weights) * 100);
  return {
    status: result.status, score: result.score, customer: result.customer, performance: result.performance, professional: result.professional,
    weights: { customer: percent(config.weightCustomer), performance: percent(config.weightPerformance), professional: percent(config.weightProfessional) }, parts: result.parts,
    period_days: config.periodDays, window: { from: extra.from, to: shiftBusinessDate(extra.today, -1), days: extra.closedDays },
    // The first day a score can show: a week of finished days after the window opened.
    starts_on: shiftBusinessDate(extra.from, RATING_MIN_DAYS), min_orders: RATING_MIN_ORDERS, lifetime_orders: extra.lifetimeOrders,
    customer_view: customerView(extra.stored), counts: extra.counts,
  };
}

export async function loadDriverScores(db: Database, driverIds: string[], config: ScoreConfig, now = new Date()): Promise<Map<string, DriverScoreView>> {
  const result = new Map<string, DriverScoreView>();
  if (!driverIds.length) return result;
  const today = businessDate(now);
  const periodStart = shiftBusinessDate(today, -config.periodDays);
  const since = new Date(periodStart + 'T00:00:00+07:00');
  const jacketFrom = shiftBusinessDate(today, -DRESSCODE_WINDOW_DAYS);

  const [people, feesStart, onBid, finished, cancelled, rewards, attendance, promoted, lifetime] = await Promise.all([
    db.select({ id: drivers.id, status: drivers.status, joinedAt: drivers.joinedAt, rating: drivers.ratingSummary }).from(drivers).where(inArray(drivers.id, driverIds)),
    feesStartDate(db),
    db.selectDistinct({ driverId: driverStatusEvents.driverId, day: jakartaDay(driverStatusEvents.occurredAt) }).from(driverStatusEvents)
      .where(and(inArray(driverStatusEvents.driverId, driverIds), eq(driverStatusEvents.toState, 'ON_BID'), gte(driverStatusEvents.occurredAt, since))),
    finishedOrdersByDay(db, driverIds, since),
    db.select({ driverId: orders.assignedDriverId, day: jakartaDay(orders.cancelledAt) }).from(orders).where(and(inArray(orders.assignedDriverId, driverIds), cancelledByDriver(), gte(orders.cancelledAt, since))),
    // The reward of a day is posted when that day closes, so today never counts yet.
    db.selectDistinct({ driverId: driverBalanceEntries.driverId, day: driverBalanceEntries.businessDate }).from(driverBalanceEntries)
      .where(and(inArray(driverBalanceEntries.driverId, driverIds), eq(driverBalanceEntries.entryType, 'DAILY_REWARD'), gte(driverBalanceEntries.businessDate, periodStart), lt(driverBalanceEntries.businessDate, today))),
    db.select({ driverId: driverAttendance.driverId, day: driverAttendance.businessDate, type: driverAttendance.attendanceType, purple: driverAttendance.dresscodePurplePercent }).from(driverAttendance)
      .where(and(inArray(driverAttendance.driverId, driverIds), gte(driverAttendance.businessDate, periodStart))),
    // Training drivers earn no reward: for a driver who became Aktif inside the period, only the days since then can hold one.
    db.select({ driverId: auditLogs.entityId, at: sql<Date>`max(${auditLogs.occurredAt})`.mapWith(auditLogs.occurredAt) }).from(auditLogs)
      .where(and(eq(auditLogs.action, 'driver.managed'), inArray(auditLogs.entityId, driverIds), gte(auditLogs.occurredAt, since), sql`${auditLogs.beforeData}->>'status' = 'TRAINING'`, sql`${auditLogs.afterData}->>'status' = 'ACTIVE'`)).groupBy(auditLogs.entityId),
    finishedOrderTotals(db, driverIds),
  ]);
  const onBidOf = perDriver(onBid);
  const finishedOf = perDriver(finished.map((row) => ({ driverId: row.driver_id, day: row.day, total: row.total })));
  const cancelledOf = perDriver(cancelled);
  const rewardOf = perDriver(rewards);
  const attendanceOf = perDriver(attendance);
  const promotedOn = new Map(promoted.map((row) => [row.driverId, businessDate(row.at)]));

  for (const person of people) {
    const onBidDays = onBidOf(person.id).map((row) => row.day).sort();
    const { from, closedDays } = scoreWindow({ today, periodDays: config.periodDays, feesStart, joined: businessDate(person.joinedAt), firstOnBid: onBidDays[0] ?? null });
    const inside = (row: { day: string }) => row.day >= from;
    const activeFrom = [from, promotedOn.get(person.id) ?? from].sort()[1]!;
    const attended = attendanceOf(person.id).filter(inside);
    const checkedOut = new Set(attended.filter((row) => row.type === 'CHECK_OUT').map((row) => row.day));
    const checkIns = attended.filter((row) => row.type === 'CHECK_IN');
    // A shift that is still running has no Absen Pulang yet, so it is judged once the day has ended.
    const judged = checkIns.filter((row) => row.day < today || checkedOut.has(row.day));
    const photos = checkIns.filter((row) => row.purple !== null && row.day >= jacketFrom);
    const figures = {
      customerAverage: (person.rating as StoredRating | null)?.average ?? RATING_PRIOR, closedDays,
      onBidDays: onBidDays.filter((day) => day >= from).length,
      rewardBase: person.status === 'TRAINING' ? 0 : onBidDays.filter((day) => day >= activeFrom && day < today).length,
      rewardDays: rewardOf(person.id).filter((row) => row.day >= activeFrom).length,
      orders: finishedOf(person.id).filter(inside).reduce((sum, row) => sum + row.total, 0), cancelled: cancelledOf(person.id).filter(inside).length,
      attendanceDays: judged.length, attendanceComplete: judged.filter((row) => checkedOut.has(row.day)).length,
      jacketMeasured: photos.length, jacketDays: photos.filter((row) => row.purple! >= DRESSCODE_FULL_PERCENT).length, lifetimeOrders: lifetime.get(person.id) ?? 0,
    };
    result.set(person.id, scoreView(scoreDriver(figures, config), config, {
      today, from, closedDays, stored: person.rating, lifetimeOrders: figures.lifetimeOrders,
      counts: { rating_count: customerView(person.rating).count, on_bid_days: figures.onBidDays, completed_orders: figures.orders, reward_days: figures.rewardDays, driver_cancelled: figures.cancelled, attendance_days: figures.attendanceDays, attendance_complete_days: figures.attendanceComplete, dresscode_measured_days: figures.jacketMeasured, dresscode_jacket_days: figures.jacketDays },
    }));
  }
  return result;
}
