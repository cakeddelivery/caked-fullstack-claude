import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, eq, gte, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Database } from '../../db/client.js';
import { driverAttendance, driverBalanceEntries, drivers, driverStatusEvents, orders, ratings, supportRequests, users } from '../../db/schema.js';
import { businessDate } from '../../shared/time.js';
import type { Principal } from '../auth/service.js';
import { DOCUMENT_URGENT_DAYS, findExpiringDocuments } from '../drivers/document-expiry.js';
import { DEFAULT_MIN_ON_BID_BALANCE, LOW_BALANCE_WARNING } from '../finance/ledger.js';
import { minOnBidBalance } from '../finance/min-balance.js';
import { OPERATIONAL_DRIVER_STATUSES } from '../drivers/status.js';
import { authorize } from '../rbac/policy.js';

/**
 * Driver risk board: one list that joins what the system already knows about each driver (balance, penalties, cancellations, ratings,
 * attendance, complaints) so an admin sees who needs attention without opening five menus. Every number comes from existing tables; the
 * thresholds below are a first proposal and only label drivers, they never block or penalise anyone.
 */
export const RISK_WINDOW_DAYS = 30;
export const ATTENDANCE_WINDOW_DAYS = 14;
export const RISK = {
  cancelledWarn: 2, cancelledHigh: 3,
  ratingMinCount: 3, ratingLow: 4, ratingVeryLow: 3.5, lowScoreCount: 2,
  penaltyWarn: 1, penaltyHigh: 3,
  missedAttendanceDays: 3, idleDays: 14,
  complaintWarn: 1, complaintHigh: 2,
  highAt: 4, mediumAt: 2,
} as const;

export type RiskFlag = { code: string; label: string; points: number };
export type RiskLevel = 'HIGH' | 'MEDIUM' | 'LOW';
const querySchema = z.object({ level: z.enum(['HIGH', 'MEDIUM', 'LOW']).optional(), q: z.string().trim().max(80).optional() }).strict();

/** Pure scoring step, kept apart from the queries so the rules read in one place and can be tested without a database. */
export function assessDriver(input: {
  balance: number; minBalance?: number; training: boolean; cancelled: number; ratingCount: number; ratingAverage: number; lowScores: number; penalties: number;
  documents?: { type: string; daysLeft: number }[];
  onBidDays: number; checkInDays: number; daysSinceOnline: number | null; daysSinceJoined: number; offBid: boolean; complaints: number;
}): { level: RiskLevel; score: number; flags: RiskFlag[] } {
  const flags: RiskFlag[] = [];
  if (input.balance < (input.minBalance ?? DEFAULT_MIN_ON_BID_BALANCE)) flags.push({ code: 'BALANCE_BLOCKED', label: 'Saldo minus, tidak bisa ON BID', points: 3 });
  else if (input.balance <= LOW_BALANCE_WARNING) flags.push({ code: 'BALANCE_LOW', label: 'Saldo menipis', points: 1 });
  if (input.cancelled >= RISK.cancelledHigh) flags.push({ code: 'CANCELS', label: input.cancelled + ' order dibatalkan driver', points: 2 });
  else if (input.cancelled >= RISK.cancelledWarn) flags.push({ code: 'CANCELS', label: input.cancelled + ' order dibatalkan driver', points: 1 });
  if (input.ratingCount >= RISK.ratingMinCount && input.ratingAverage < RISK.ratingVeryLow) flags.push({ code: 'RATING_LOW', label: 'Rating rata-rata ' + input.ratingAverage.toFixed(1), points: 2 });
  else if (input.ratingCount >= RISK.ratingMinCount && input.ratingAverage < RISK.ratingLow) flags.push({ code: 'RATING_LOW', label: 'Rating rata-rata ' + input.ratingAverage.toFixed(1), points: 1 });
  if (input.lowScores >= RISK.lowScoreCount) flags.push({ code: 'LOW_SCORES', label: input.lowScores + ' ulasan bintang 1-2', points: 1 });
  // Training drivers are exempt from dues and fines, so a missing penalty entry is not a sign of anything for them and they never get one.
  if (!input.training && input.penalties >= RISK.penaltyHigh) flags.push({ code: 'PENALTIES', label: input.penalties + ' denda', points: 2 });
  else if (!input.training && input.penalties >= RISK.penaltyWarn) flags.push({ code: 'PENALTIES', label: input.penalties + ' denda', points: 1 });
  if (input.onBidDays - input.checkInDays >= RISK.missedAttendanceDays) flags.push({ code: 'NO_ATTENDANCE', label: (input.onBidDays - input.checkInDays) + ' hari ON BID tanpa absen', points: 1 });
  // A driver who joined only recently and has not been ON BID yet is not idle, just new.
  if (input.offBid && (input.daysSinceOnline ?? input.daysSinceJoined) >= RISK.idleDays) flags.push({ code: 'IDLE', label: input.daysSinceOnline === null ? 'Belum pernah ON BID' : 'Tidak ON BID ' + input.daysSinceOnline + ' hari', points: 1 });
  if (input.complaints >= RISK.complaintHigh) flags.push({ code: 'COMPLAINTS', label: input.complaints + ' keluhan pelanggan', points: 2 });
  else if (input.complaints >= RISK.complaintWarn) flags.push({ code: 'COMPLAINTS', label: input.complaints + ' keluhan pelanggan', points: 1 });
  for (const document of input.documents ?? []) {
    if (document.daysLeft < 0) flags.push({ code: 'DOC_EXPIRED', label: document.type + ' sudah kedaluwarsa', points: 3 });
    else if (document.daysLeft <= DOCUMENT_URGENT_DAYS) flags.push({ code: 'DOC_EXPIRING', label: document.type + ' berakhir ' + document.daysLeft + ' hari lagi', points: 2 });
    else flags.push({ code: 'DOC_EXPIRING', label: document.type + ' berakhir ' + document.daysLeft + ' hari lagi', points: 1 });
  }
  const score = flags.reduce((total, flag) => total + flag.points, 0);
  return { level: score >= RISK.highAt ? 'HIGH' : score >= RISK.mediumAt ? 'MEDIUM' : 'LOW', score, flags };
}

export function createDriverRiskService(db: Database) {
  return {
    async board(principal: Principal, query: z.infer<typeof querySchema>) {
      await authorize(db, principal.userId, principal.sessionId, 'drivers.read.all');
      const now = new Date();
      const since = new Date(now.getTime() - RISK_WINDOW_DAYS * 86_400_000);
      const attendanceSince = new Date(now.getTime() - ATTENDANCE_WINDOW_DAYS * 86_400_000);
      const attendanceSinceDate = businessDate(attendanceSince);
      const minBalance = await minOnBidBalance(db);

      const people = await db.select({
        id: drivers.id, code: drivers.driverCode, name: users.displayName, status: drivers.status, bid: drivers.bidStatus, balance: drivers.balanceAmount, lastOnlineAt: drivers.lastOnlineAt, joinedAt: drivers.joinedAt,
      }).from(drivers).innerJoin(users, eq(users.id, drivers.userId))
        .where(and(isNull(drivers.deletedAt), inArray(drivers.status, [...OPERATIONAL_DRIVER_STATUSES]), eq(drivers.verificationStatus, 'VERIFIED')));
      if (!people.length) return { generated_at: now, window_days: RISK_WINDOW_DAYS, thresholds: RISK, totals: { HIGH: 0, MEDIUM: 0, LOW: 0 }, drivers: [] };

      const completed = await db.select({ driverId: orders.assignedDriverId, total: sql<number>`count(*)::int` }).from(orders).where(and(eq(orders.status, 'COMPLETED'), gte(orders.completedAt, since))).groupBy(orders.assignedDriverId);
      const cancelled = await db.select({ driverId: orders.assignedDriverId, total: sql<number>`count(*)::int` }).from(orders).where(and(eq(orders.status, 'CANCELLED'), eq(orders.cancelledByType, 'DRIVER'), gte(orders.cancelledAt, since))).groupBy(orders.assignedDriverId);
      const rated = await db.select({ driverId: ratings.subjectId, total: sql<number>`count(*)::int`, average: sql<number>`coalesce(avg(${ratings.score}), 0)::float`, low: sql<number>`count(*) filter (where ${ratings.score} <= 2)::int` }).from(ratings)
        .where(and(eq(ratings.subjectType, 'DRIVER'), eq(ratings.visibility, 'VISIBLE'), gte(ratings.createdAt, since))).groupBy(ratings.subjectId);
      const penalties = await db.select({ driverId: driverBalanceEntries.driverId, total: sql<number>`count(*)::int`, amount: sql<number>`coalesce(sum(abs(${driverBalanceEntries.amount})), 0)::int` }).from(driverBalanceEntries)
        .where(and(inArray(driverBalanceEntries.entryType, ['DAILY_PENALTY', 'WEEKLY_ABSENCE_PENALTY']), gte(driverBalanceEntries.createdAt, since))).groupBy(driverBalanceEntries.driverId);
      const onBidEvents = await db.select({ driverId: driverStatusEvents.driverId, at: driverStatusEvents.occurredAt }).from(driverStatusEvents).where(and(eq(driverStatusEvents.toState, 'ON_BID'), gte(driverStatusEvents.occurredAt, attendanceSince)));
      const checkIns = await db.select({ driverId: driverAttendance.driverId, total: sql<number>`count(distinct ${driverAttendance.businessDate})::int` }).from(driverAttendance)
        .where(and(eq(driverAttendance.attendanceType, 'CHECK_IN'), gte(driverAttendance.businessDate, attendanceSinceDate))).groupBy(driverAttendance.driverId);
      const complaints = await db.select({ driverId: supportRequests.driverId, total: sql<number>`count(*)::int`, open: sql<number>`count(*) filter (where ${supportRequests.status} <> 'RESOLVED')::int` }).from(supportRequests)
        .where(and(isNull(supportRequests.deletedAt), gte(supportRequests.createdAt, since))).groupBy(supportRequests.driverId);

      const docsBy = new Map<string, { type: string; daysLeft: number }[]>();
      for (const doc of await findExpiringDocuments(db, now)) docsBy.set(doc.driverId, [...(docsBy.get(doc.driverId) ?? []), { type: doc.docType, daysLeft: doc.daysLeft }]);

      const byDriver = <T extends { driverId: string | null }>(rows: T[]) => new Map(rows.filter((row) => row.driverId).map((row) => [row.driverId as string, row]));
      const completedBy = byDriver(completed); const cancelledBy = byDriver(cancelled); const ratedBy = byDriver(rated); const penaltyBy = byDriver(penalties); const checkInBy = byDriver(checkIns); const complaintBy = byDriver(complaints);
      const onBidDaysBy = new Map<string, Set<string>>();
      for (const event of onBidEvents) onBidDaysBy.set(event.driverId, (onBidDaysBy.get(event.driverId) ?? new Set()).add(businessDate(event.at)));

      const list = people.map((person) => {
        const onBidDays = onBidDaysBy.get(person.id)?.size ?? 0;
        const rating = ratedBy.get(person.id);
        const daysSinceOnline = person.lastOnlineAt ? Math.floor((now.getTime() - person.lastOnlineAt.getTime()) / 86_400_000) : null;
        const result = assessDriver({
          balance: person.balance, minBalance, documents: docsBy.get(person.id) ?? [], training: person.status === 'TRAINING', cancelled: cancelledBy.get(person.id)?.total ?? 0, ratingCount: rating?.total ?? 0, ratingAverage: rating?.average ?? 0, lowScores: rating?.low ?? 0,
          penalties: penaltyBy.get(person.id)?.total ?? 0, onBidDays, checkInDays: checkInBy.get(person.id)?.total ?? 0, daysSinceOnline, daysSinceJoined: Math.floor((now.getTime() - person.joinedAt.getTime()) / 86_400_000), offBid: person.bid === 'OFF_BID', complaints: complaintBy.get(person.id)?.total ?? 0,
        });
        return {
          driver_id: person.id, driver_code: person.code, full_name: person.name, status: person.status, bid_status: person.bid, balance: person.balance, completed_30d: completedBy.get(person.id)?.total ?? 0,
          cancelled_30d: cancelledBy.get(person.id)?.total ?? 0, rating_average: rating && rating.total ? Math.round(rating.average * 10) / 10 : null, rating_count: rating?.total ?? 0,
          penalty_count: penaltyBy.get(person.id)?.total ?? 0, penalty_amount: penaltyBy.get(person.id)?.amount ?? 0, on_bid_days_14d: onBidDays, check_in_days_14d: checkInBy.get(person.id)?.total ?? 0,
          days_since_online: daysSinceOnline, complaints_30d: complaintBy.get(person.id)?.total ?? 0, open_complaints: complaintBy.get(person.id)?.open ?? 0,
          risk_level: result.level, risk_score: result.score, flags: result.flags,
        };
      }).sort((a, b) => b.risk_score - a.risk_score || a.driver_code.localeCompare(b.driver_code));

      const totals = { HIGH: 0, MEDIUM: 0, LOW: 0 };
      for (const row of list) totals[row.risk_level] += 1;
      const needle = query.q?.toLowerCase();
      const visible = list.filter((row) => (!query.level || row.risk_level === query.level) && (!needle || row.full_name.toLowerCase().includes(needle) || row.driver_code.toLowerCase().includes(needle)));
      return { generated_at: now, window_days: RISK_WINDOW_DAYS, thresholds: RISK, totals, drivers: visible };
    },
  };
}

type Authenticate = (request: FastifyRequest) => Promise<Principal>;

export function registerDriverRiskRoutes(app: FastifyInstance, db: Database, authenticate: Authenticate) {
  const service = createDriverRiskService(db);
  app.get('/api/v1/admin/drivers/risk-board', async (request) => ({ data: await service.board(await authenticate(request), querySchema.parse(request.query)), meta: { request_id: request.id } }));
  return service;
}
