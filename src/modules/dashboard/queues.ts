import { and, eq, gte, inArray, lt, sql, type SQL } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import {
  driverApplications, driverChangeRequests, driverDeposits, driverLeaves, driverMonthlyRewards, driverRefundRequests, merchantApplications, merchantBannerSubmissions, outletSubmissions, staffApplications, transferClaims, voucherBatches,
} from '../../db/schema.js';
import { AppError } from '../../shared/errors.js';
import { businessDate } from '../../shared/time.js';
import type { Principal } from '../auth/service.js';
import { dayRange } from '../finance/daily-close.js';
import { LEAVE_VERIFIER_ROLES } from '../finance/leaves.js';
import { accessContext } from '../rbac/policy.js';

type Context = Awaited<ReturnType<typeof accessContext>>;
type Queue = {
  key: string;
  /** Only the people who decide it see the count (HRD verifies izin, Admin OPS only reads the list). */
  decides: (context: Context) => boolean;
  total: () => SQL<number>;
};

const holds = (permission: string) => (context: Context): boolean => context.permissionKeys.includes(permission as never);
const rowsOf = (table: SQL, where: SQL | undefined): SQL<number> => sql<number>`(select count(*)::int from ${table} where ${where})`;
const today = () => dayRange(businessDate());

/**
 * Everything that waits for a decision, in one list: the counts in the menu, on the bottom bar and on the Dashboard all come from here
 * (Cak Ed, 22 Des 2026). The signal that makes them move at once is REVIEWED_RECORDS in src/shared/audit.ts.
 */
const QUEUES: Queue[] = [
  { key: 'driver_applications', decides: holds('drivers.applications.review'), total: () => rowsOf(sql`${driverApplications}`, inArray(driverApplications.status, ['PENDING', 'INTERVIEW'])) },
  // Interviews planned for today (the Interview tab of the HRD bottom bar shows a red dot while this is above zero).
  { key: 'interviews_today', decides: holds('drivers.applications.review'), total: () => rowsOf(sql`${driverApplications}`, and(eq(driverApplications.status, 'INTERVIEW'), gte(driverApplications.interviewAt, today().start), lt(driverApplications.interviewAt, today().end))) },
  { key: 'driver_changes', decides: holds('drivers.changes.review'), total: () => rowsOf(sql`${driverChangeRequests}`, eq(driverChangeRequests.status, 'PENDING')) },
  { key: 'driver_leaves', decides: (context) => holds('drivers.read.all')(context) && context.roleCodes.some((code) => LEAVE_VERIFIER_ROLES.includes(code)), total: () => rowsOf(sql`${driverLeaves}`, and(eq(driverLeaves.status, 'PENDING'), sql`${driverLeaves.deletedAt} is null`)) },
  { key: 'staff_applications', decides: holds('staff.applications.review'), total: () => rowsOf(sql`${staffApplications}`, eq(staffApplications.status, 'PENDING')) },
  { key: 'deposits', decides: holds('settlements.read.all'), total: () => rowsOf(sql`${driverDeposits}`, eq(driverDeposits.status, 'PENDING_REVIEW')) },
  { key: 'claims', decides: holds('settlements.read.all'), total: () => rowsOf(sql`${transferClaims}`, eq(transferClaims.status, 'SUBMITTED')) },
  { key: 'refunds', decides: holds('settlements.read.all'), total: () => rowsOf(sql`${driverRefundRequests}`, eq(driverRefundRequests.status, 'SUBMITTED')) },
  { key: 'reward_claims', decides: holds('settlements.read.all'), total: () => rowsOf(sql`${driverMonthlyRewards}`, eq(driverMonthlyRewards.status, 'CLAIMED')) },
  { key: 'voucher_approvals', decides: holds('vouchers.approve'), total: () => rowsOf(sql`${voucherBatches}`, eq(voucherBatches.status, 'PENDING_APPROVAL')) },
  { key: 'merchant_applications', decides: holds('catalog.manage'), total: () => rowsOf(sql`${merchantApplications}`, eq(merchantApplications.status, 'PENDING')) },
  { key: 'banner_submissions', decides: holds('catalog.manage'), total: () => rowsOf(sql`${merchantBannerSubmissions}`, eq(merchantBannerSubmissions.status, 'SUBMITTED')) },
  { key: 'outlet_submissions', decides: holds('catalog.manage'), total: () => rowsOf(sql`${outletSubmissions}`, eq(outletSubmissions.status, 'SUBMITTED')) },
];

/** One statement for every count this account may see, so the menu can ask for it after each signal. */
export async function waitingCounts(db: Database, context: Context): Promise<Record<string, number>> {
  const mine = QUEUES.filter((queue) => queue.decides(context));
  if (!mine.length) return {};
  const [row] = await db.select(Object.fromEntries(mine.map((queue) => [queue.key, queue.total()]))).from(sql`(select 1) as one`);
  return row as Record<string, number>;
}

export async function ownWaitingCounts(db: Database, principal: Principal): Promise<Record<string, number>> {
  if (!principal.userId) throw new AppError(403, 'FORBIDDEN', 'Akun staf diperlukan.');
  const counts = await waitingCounts(db, await accessContext(db, principal.userId, principal.sessionId));
  if (!Object.keys(counts).length) throw new AppError(403, 'FORBIDDEN', 'Permission yang sesuai diperlukan.');
  return counts;
}
