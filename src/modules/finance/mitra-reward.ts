import { and, eq, gte, inArray, isNull, lte, sql } from 'drizzle-orm';
import type { Database, Transaction } from '../../db/client.js';
import { appSettings, partnerOrders, partners } from '../../db/schema.js';

/**
 * Hak khusus driver order Mitra (Cak Ed, 29 Des 2026), diatur per mitra di Master Mitra > Pengaturan. Awalnya RSINU dan RSIM: reward minimal 5% dari omset
 * order reguler dan bebas denda target, bila hari itu ada order Mitra selesai dan minimal 1 order reguler. Order Mitra tidak menambah jumlah order atau omset.
 * Hari order Mitra = hari diinput (`business_date`). Hari yang hanya berisi order Mitra (mitra mana pun) tetap hari kerja: bukan OFF.
 */
export const MITRA_RULE_START_KEY = 'mitra_reward_start_date';

/** First business day the rule applies, written by migration 0148 so earlier days are never recomputed. */
export async function mitraRuleStart(db: Database | Transaction): Promise<string | null> {
  const [row] = await db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, MITRA_RULE_START_KEY));
  return typeof row?.value === 'string' ? row.value : null;
}

/** `driverId:day` of every day in [from, to] on which a driver has a Mitra order running or finished. */
export async function mitraWorkDays(db: Database | Transaction, from: string, to: string): Promise<Set<string>> {
  const start = await mitraRuleStart(db);
  const rows = await db.select({ driverId: partnerOrders.driverId, day: partnerOrders.businessDate }).from(partnerOrders)
    .where(and(inArray(partnerOrders.status, ['ON_PROGRESS', 'COMPLETED']), isNull(partnerOrders.deletedAt), gte(partnerOrders.businessDate, start && start > from ? start : from), lte(partnerOrders.businessDate, to)));
  return new Set(rows.map((row) => row.driverId + ':' + row.day));
}

export type MitraPrivilege = { code: string; rewardPercent: number; minOrders: number; penaltyFree: boolean };

/** The privileges each driver holds on `date`, from the finished Mitra orders input that day. */
export async function mitraPrivileges(db: Database | Transaction, date: string, driverId?: string): Promise<Map<string, MitraPrivilege[]>> {
  const found = new Map<string, MitraPrivilege[]>();
  const start = await mitraRuleStart(db);
  if (start && date < start) return found;
  const rows = await db.selectDistinct({ driverId: partnerOrders.driverId, code: partners.code, percent: partners.rewardPercent, minOrders: partners.rewardMinOrders, penaltyFree: partners.penaltyFree })
    .from(partnerOrders).innerJoin(partners, eq(partners.id, partnerOrders.partnerId))
    .where(and(eq(partnerOrders.status, 'COMPLETED'), isNull(partnerOrders.deletedAt), eq(partnerOrders.businessDate, date), sql`(${partners.rewardPercent} is not null or ${partners.penaltyFree})`, driverId ? eq(partnerOrders.driverId, driverId) : undefined));
  for (const row of rows) found.set(row.driverId, [...(found.get(row.driverId) ?? []), { code: row.code, rewardPercent: Number(row.percent ?? 0), minOrders: row.minOrders, penaltyFree: row.penaltyFree }]);
  return found;
}

type Level = { name: string; minOrders: number; minDeliveryTotal: number; rewardPercent: string };

/** The day's reward and denda waiver: the best of the reward levels and the Mitra privileges, never added together. */
export function dayOutcome(levels: readonly Level[], privileges: readonly MitraPrivilege[], day: { total: number; omset: number }): { reward: number; levelName: string; penaltyFree: boolean } {
  let reward = 0;
  let levelName = '';
  let penaltyFree = false;
  for (const level of levels) {
    const hit = (level.minOrders > 0 && day.total >= level.minOrders) || (level.minDeliveryTotal > 0 && day.omset >= level.minDeliveryTotal);
    const value = Math.round(day.omset * (Number(level.rewardPercent) / 100));
    if (hit && value > reward) { reward = value; levelName = level.name; }
  }
  for (const privilege of privileges) {
    if (day.total < privilege.minOrders) continue;
    if (privilege.penaltyFree) penaltyFree = true;
    const value = Math.round(day.omset * (privilege.rewardPercent / 100));
    if (value > reward) { reward = value; levelName = 'Mitra ' + privilege.code; }
  }
  return { reward, levelName, penaltyFree };
}
