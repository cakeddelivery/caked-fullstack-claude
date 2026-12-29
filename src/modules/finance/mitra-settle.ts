import { and, eq, sql } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { dailyCloseRuns, driverBalanceEntries, driverRewardLevels, drivers } from '../../db/schema.js';
import { dayStatsFor } from './day-stats.js';
import { postEntry } from './ledger.js';
import { dayOutcome, mitraPrivileges } from './mitra-reward.js';

/**
 * A Mitra order finished after its day was already closed (past 23:59, or after an early manual close) still counts for the day it was input
 * (Cak Ed, 29 Des 2026): the reward is added and a denda target already taken is returned. Safe to run any number of times.
 */
export async function settleMitraDay(db: Database, date: string): Promise<{ rewards: number; refunds: number }> {
  const done = { rewards: 0, refunds: 0 };
  const [run] = await db.select({ status: dailyCloseRuns.status }).from(dailyCloseRuns).where(eq(dailyCloseRuns.businessDate, date));
  if (run?.status !== 'COMPLETED') return done; // the close itself will count it
  const privileged = await mitraPrivileges(db, date);
  if (!privileged.size) return done;
  const levels = await db.select().from(driverRewardLevels).where(eq(driverRewardLevels.status, 'ACTIVE'));
  const start = new Date(date + 'T00:00:00+07:00');
  const stats = await dayStatsFor(db, [...privileged.keys()], start, new Date(start.getTime() + 86_400_000));
  for (const [driverId, privileges] of privileged) {
    const day = stats.get(driverId) ?? { total: 0, omset: 0 };
    const outcome = dayOutcome(levels, privileges, day);
    await db.transaction(async (tx) => {
      const [driver] = await tx.select({ status: drivers.status }).from(drivers).where(eq(drivers.id, driverId)).for('update');
      if (driver?.status !== 'ACTIVE') return;
      const entries = await tx.select().from(driverBalanceEntries).where(and(eq(driverBalanceEntries.driverId, driverId), eq(driverBalanceEntries.businessDate, date),
        sql`(${driverBalanceEntries.entryType} in ('DAILY_REWARD', 'DAILY_PENALTY') or ${driverBalanceEntries.metadata} ? 'mitra_late')`));
      const metadata = { day_orders: day.total, day_omset: day.omset, mitra_late: true };
      const rewarded = entries.filter((entry) => entry.entryType === 'DAILY_REWARD' || (entry.entryType === 'ADJUSTMENT' && entry.amount > 0 && (entry.metadata as { bonus?: boolean }).bonus)).reduce((sum, entry) => sum + entry.amount, 0);
      // Only a Mitra privilege adds money late; a reward that a level alone would give belongs to the close.
      if (outcome.levelName.startsWith('Mitra ') && outcome.reward > rewarded) {
        const amount = outcome.reward - rewarded;
        const base = { driverId, businessDate: date, amount, description: 'Reward ' + outcome.levelName + ' ' + date + ' (susulan)' };
        const posted = entries.some((entry) => entry.entryType === 'DAILY_REWARD')
          ? await postEntry(tx, { ...base, type: 'ADJUSTMENT', metadata: { ...metadata, bonus: true } })
          : await postEntry(tx, { ...base, type: 'DAILY_REWARD', metadata });
        if (posted) done.rewards += amount;
      }
      const penalty = entries.find((entry) => entry.entryType === 'DAILY_PENALTY');
      // An izin day is settled by the verifier's checklist, not by this rule.
      if (outcome.penaltyFree && penalty && !(penalty.metadata as { leave_id?: string }).leave_id && !entries.some((entry) => entry.entryType === 'ADJUSTMENT' && (entry.metadata as { penalty?: boolean }).penalty)) {
        if (await postEntry(tx, { driverId, type: 'ADJUSTMENT', businessDate: date, amount: -penalty.amount, description: 'Pengembalian denda target ' + date + ' (order Mitra)', metadata: { ...metadata, penalty: true } })) done.refunds += -penalty.amount;
      }
    });
  }
  return done;
}
