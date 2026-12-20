// Monthly driver reward (Cak Ed, 15 Nov 2026): two categories, "Order Terbanyak" and "Ongkir Terbanyak", one winner each per calendar month (WIB).
// The month closes by itself on the 1st; only the winners get a WhatsApp with a link to claim. The winner picks Saldo or bank transfer and Admin Finance verifies.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, desc, eq, inArray, isNull, lt, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Database, Transaction } from '../../db/client.js';
import { appSettings, driverMonthlyRewards, drivers, operatingExpenses, orders, partnerOrders, partners, users } from '../../db/schema.js';
import { monthlyRatingAverages } from '../ratings/quality.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { businessDate, jakartaHourMinute } from '../../shared/time.js';
import type { Principal } from '../auth/service.js';
import { requireOwnDriver } from '../drivers/access.js';
import { findActiveSaldoAccount, postAccountEntry } from '../finance/accounts.js';
import { firstMonthFor } from '../finance/books-start.js';
import { mainOmsetSql, partnerOmsetSql, postEntry } from '../finance/ledger.js';
import { driverBase, idr, queueAdminNotice, queueDriverNotice } from '../notifications/triggers.js';
import { authorize } from '../rbac/policy.js';

export type RewardCategory = 'ORDERS' | 'FEE' | 'MITRA';
export const CATEGORY_LABEL: Record<RewardCategory, string> = { ORDERS: 'Order Terbanyak', FEE: 'Ongkir Terbanyak', MITRA: 'Order Mitra RS Terbanyak' };
/** Mitra RS prize (Cak Ed, 15 Nov 2026): RSIM and RSINU orders are counted together; one driver wins Rp25.000 a month. */
export const MITRA_PARTNER_CODES = ['RSINU', 'RSIM'] as const;
export const REWARD_EXPENSE_CATEGORY = 'Hadiah Bulanan Driver';
/** The first month that takes part (Cak Ed, 15 Nov 2026: the first winners are for November). Earlier months are never closed, by the timer or by hand. */
export const DEFAULT_FIRST_REWARD_MONTH = '2026-11';
export const firstRewardMonth = (): string => process.env.MONTHLY_REWARD_FIRST_MONTH ?? DEFAULT_FIRST_REWARD_MONTH;
/** Bulan pertama yang ikut, tidak lebih awal dari tanggal mulai pembukuan (app_settings books_start_date). */
export const firstRewardMonthOf = (store: Database | Transaction): Promise<string> => firstMonthFor(store, firstRewardMonth());
const CONFIG_KEY = 'monthly_reward_config';
const MONTH_NAMES = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

export type RewardConfig = { orders_prize: number; fee_prize: number; mitra_prize: number; claim_days: number };
export const DEFAULT_REWARD_CONFIG: RewardConfig = { orders_prize: 50_000, fee_prize: 50_000, mitra_prize: 25_000, claim_days: 7 };
const configSchema = z.object({ orders_prize: z.number().int().min(0).max(1_000_000), fee_prize: z.number().int().min(0).max(1_000_000), mitra_prize: z.number().int().min(0).max(1_000_000).default(25_000), claim_days: z.number().int().min(1).max(90) }).strict();
const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

export const monthOf = (date: string): string => date.slice(0, 7);
export const previousMonth = (month: string): string => { const [y, m] = month.split('-').map(Number) as [number, number]; return m === 1 ? (y - 1) + '-12' : y + '-' + String(m - 1).padStart(2, '0'); };
const nextMonth = (month: string): string => { const [y, m] = month.split('-').map(Number) as [number, number]; return m === 12 ? (y + 1) + '-01' : y + '-' + String(m + 1).padStart(2, '0'); };
export const monthLabel = (month: string): string => MONTH_NAMES[Number(month.slice(5, 7)) - 1] + ' ' + month.slice(0, 4);
const monthStart = (month: string): Date => new Date(month + '-01T00:00:00+07:00');

export async function loadRewardConfig(store: Database | Transaction): Promise<RewardConfig> {
  const [row] = await store.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, CONFIG_KEY));
  const parsed = configSchema.safeParse(row?.value);
  return parsed.success ? parsed.data : DEFAULT_REWARD_CONFIG;
}

export type StandingRow = { driver_id: string; code: string; name: string; orders: number; fee: number; mitra: number };
export type Ranked = StandingRow & { rank: number };

/** Drivers' completed orders and ongkir of one calendar month. A Boncengan order counts for both drivers, each with their own share of the ongkir. Training drivers and Gacor drivers do not take part (Cak Ed, 1 Dec 2026: Gacor has its own priority in dispatch, so the monthly standing is for the regular drivers). */
export async function monthlyFigures(db: Database | Transaction, month: string): Promise<StandingRow[]> {
  const people = await db.select({ id: drivers.id, code: drivers.driverCode, username: drivers.username, name: users.displayName }).from(drivers).innerJoin(users, eq(users.id, drivers.userId))
    .where(and(isNull(drivers.deletedAt), eq(drivers.status, 'ACTIVE'), eq(drivers.verificationStatus, 'VERIFIED'), isNull(drivers.gacorSince)));
  const from = monthStart(month);
  const to = monthStart(nextMonth(month));
  const inMonth = and(eq(orders.status, 'COMPLETED'), isNull(orders.deletedAt), sql`${orders.completedAt} >= ${from.toISOString()}::timestamptz`, sql`${orders.completedAt} < ${to.toISOString()}::timestamptz`);
  const main = await db.select({ driverId: orders.assignedDriverId, total: sql<number>`count(*)::int`, fee: sql<number>`coalesce(sum(${mainOmsetSql}), 0)::bigint` }).from(orders).where(and(inMonth, sql`${orders.assignedDriverId} is not null`)).groupBy(orders.assignedDriverId);
  const partner = await db.select({ driverId: orders.boncenganDriverId, total: sql<number>`count(*)::int`, fee: sql<number>`coalesce(sum(${partnerOmsetSql}), 0)::bigint` }).from(orders).where(and(inMonth, sql`${orders.boncenganDriverId} is not null`)).groupBy(orders.boncenganDriverId);
  // A cancelled order whose ongkir was paid (shop closed, products empty, or cancelled by position) counts as the driver's order (Cak Ed, 16 Nov 2026).
  const paidCancel = await db.select({ driverId: orders.assignedDriverId, total: sql<number>`count(*)::int`, fee: sql<number>`coalesce(sum(${orders.cancellationFeeAmount}), 0)::bigint` }).from(orders)
    .where(and(eq(orders.status, 'CANCELLED'), isNull(orders.deletedAt), sql`${orders.closedShopPlaceCount} is not null`, sql`${orders.assignedDriverId} is not null`, sql`${orders.cancelledAt} >= ${from.toISOString()}::timestamptz`, sql`${orders.cancelledAt} < ${to.toISOString()}::timestamptz`)).groupBy(orders.assignedDriverId);
  const totals = new Map<string, { orders: number; fee: number }>();
  for (const row of [...main, ...partner, ...paidCancel]) {
    if (!row.driverId) continue;
    const current = totals.get(row.driverId) ?? { orders: 0, fee: 0 };
    current.orders += row.total; current.fee += Number(row.fee);
    totals.set(row.driverId, current);
  }
  const mitra = await db.select({ driverId: partnerOrders.driverId, total: sql<number>`count(*)::int` }).from(partnerOrders).innerJoin(partners, eq(partners.id, partnerOrders.partnerId))
    .where(and(eq(partnerOrders.status, 'COMPLETED'), isNull(partnerOrders.deletedAt), inArray(partners.code, [...MITRA_PARTNER_CODES]), sql`${partnerOrders.businessDate} like ${month + '-%'}`)).groupBy(partnerOrders.driverId);
  const mitraOf = new Map(mitra.map((row) => [row.driverId, row.total]));
  return people.map((person) => ({ driver_id: person.id, code: person.code, name: person.username ?? person.name, orders: totals.get(person.id)?.orders ?? 0, fee: totals.get(person.id)?.fee ?? 0, mitra: mitraOf.get(person.id) ?? 0 }));
}

/** Rank by the category, then by the other category, then by driver code (so a tie never depends on chance). Drivers without any order are not ranked. */
export function rank(rows: StandingRow[], category: RewardCategory): Ranked[] {
  const key = (row: StandingRow) => (category === 'ORDERS' ? [row.orders, row.fee] : category === 'FEE' ? [row.fee, row.orders] : [row.mitra, row.orders]) as [number, number];
  return rows.filter((row) => (category === 'MITRA' ? row.mitra > 0 : row.orders > 0)).sort((a, b) => key(b)[0] - key(a)[0] || key(b)[1] - key(a)[1] || a.code.localeCompare(b.code)).map((row, index) => ({ ...row, rank: index + 1 }));
}

type Store = Database | Transaction;

/** Rating of the reward month only (Cak Ed, 16 Nov 2026), smoothed and without the guarded ratings, used only to break the double-winner case. */
async function averageRatings(store: Database | Transaction, driverIds: string[], month: string): Promise<Map<string, number>> {
  const found = await monthlyRatingAverages(store, driverIds, monthStart(month), monthStart(nextMonth(month)));
  return new Map([...found].map(([id, summary]) => [id, summary.average]));
}

export function createMonthlyRewardService(db: Database) {
  const view = (row: typeof driverMonthlyRewards.$inferSelect, name?: string, code?: string) => ({
    id: row.id, month: row.month, month_label: monthLabel(row.month), category: row.category as RewardCategory, category_label: CATEGORY_LABEL[row.category as RewardCategory], driver_id: row.driverId, ...(name ? { driver_name: name } : {}), ...(code ? { driver_code: code } : {}),
    value: row.value, prize_amount: row.prizeAmount, status: row.status, claim_method: row.claimMethod, claim_expires_at: row.claimExpiresAt, claimed_at: row.claimedAt, bank_name: row.bankName, bank_account_number: row.bankAccountNumber, bank_account_name: row.bankAccountName,
    transfer_reference: row.transferReference, reject_reason: row.rejectReason, verified_at: row.verifiedAt,
  });

  async function expireDue(store: Store) {
    await store.update(driverMonthlyRewards).set({ status: 'EXPIRED' }).where(and(eq(driverMonthlyRewards.status, 'PENDING_CLAIM'), lt(driverMonthlyRewards.claimExpiresAt, new Date())));
  }

  async function standings(month: string, viewerDriverId?: string) {
    const rows = await monthlyFigures(db, month);
    const config = await loadRewardConfig(db);
    const winners = await db.select().from(driverMonthlyRewards).where(eq(driverMonthlyRewards.month, month));
    const shape = (category: RewardCategory) => rank(rows, category).map((row) => ({ ...row, is_me: row.driver_id === viewerDriverId }));
    const current = monthOf(businessDate());
    return {
      month, month_label: monthLabel(month), is_current: month === current, closed: month < current, generated_at: new Date(), driver_count: rows.length,
      config: { orders_prize: config.orders_prize, fee_prize: config.fee_prize, mitra_prize: config.mitra_prize },
      categories: [
        { category: 'ORDERS' as const, label: CATEGORY_LABEL.ORDERS, prize: config.orders_prize, rows: shape('ORDERS'), winner: winners.find((item) => item.category === 'ORDERS')?.driverId ?? null },
        { category: 'FEE' as const, label: CATEGORY_LABEL.FEE, prize: config.fee_prize, rows: shape('FEE'), winner: winners.find((item) => item.category === 'FEE')?.driverId ?? null },
        { category: 'MITRA' as const, label: CATEGORY_LABEL.MITRA, prize: config.mitra_prize, rows: shape('MITRA'), winner: winners.find((item) => item.category === 'MITRA')?.driverId ?? null },
      ],
    };
  }

  /** Closes a finished month: the winners are fixed once (one row per month and category) and each gets the WhatsApp with the claim link. Safe to run again. */
  async function closeMonth(month: string, requestId: string, actorId: string | null) {
    const firstMonth = await firstRewardMonthOf(db);
    if (month < firstMonth) throw new AppError(422, 'MONTH_NOT_ELIGIBLE', 'Hadiah bulanan baru berlaku mulai ' + monthLabel(firstMonth) + '.');
    if (month >= monthOf(businessDate())) throw new AppError(422, 'MONTH_NOT_FINISHED', 'Bulan ini belum selesai, klasemen baru bisa ditutup setelah bulan berganti.');
    const config = await loadRewardConfig(db);
    const rows = await monthlyFigures(db, month);
    const picks: { category: RewardCategory; row: Ranked; prize: number }[] = [];
    const prizeOf = (category: RewardCategory) => (category === 'ORDERS' ? config.orders_prize : category === 'FEE' ? config.fee_prize : config.mitra_prize);
    const ranked = { ORDERS: rank(rows, 'ORDERS'), FEE: rank(rows, 'FEE') };
    // One prize per driver (Cak Ed, 15 Nov 2026). A driver who tops both categories keeps Order Terbanyak; the Ongkir Terbanyak prize goes to the
    // driver with the highest rating of the two runners-up (rank 2 of each category).
    for (const category of ['ORDERS', 'FEE'] as const) {
      if (prizeOf(category) <= 0 || !ranked[category][0]) continue;
      const top = ranked[category][0];
      if (category === 'FEE' && picks.some((pick) => pick.row.driver_id === top.driver_id)) {
        const runners = [ranked.ORDERS[1], ranked.FEE[1]].filter((row): row is Ranked => Boolean(row));
        const average = await averageRatings(db, runners.map((row) => row.driver_id), month);
        const best = [...runners].sort((x, y) => (average.get(y.driver_id) ?? 0) - (average.get(x.driver_id) ?? 0) || x.rank - y.rank || x.code.localeCompare(y.code))[0];
        if (best) picks.push({ category, row: best, prize: prizeOf(category) });
      } else picks.push({ category, row: top, prize: prizeOf(category) });
    }
    // Mitra RS is its own pool and does not count against the one-prize rule above.
    const mitraTop = rank(rows, 'MITRA')[0];
    if (mitraTop && prizeOf('MITRA') > 0) picks.push({ category: 'MITRA', row: mitraTop, prize: prizeOf('MITRA') });
    // Winners and their WhatsApp notices are written in one transaction, so a crash can never leave a winner without a notice.
    // A row that exists but was never notified (older crash) is notified now as well.
    const created: typeof driverMonthlyRewards.$inferSelect[] = [];
    await db.transaction(async (tx) => {
      for (const pick of picks) {
        const expires = new Date(Date.now() + config.claim_days * 86_400_000);
        const [row] = await tx.insert(driverMonthlyRewards).values({ month, category: pick.category, driverId: pick.row.driver_id, value: pick.category === 'ORDERS' ? pick.row.orders : pick.category === 'FEE' ? pick.row.fee : pick.row.mitra, prizeAmount: pick.prize, claimExpiresAt: expires }).onConflictDoNothing().returning();
        if (row) created.push(row);
      }
      const unnotified = await tx.select().from(driverMonthlyRewards).where(and(eq(driverMonthlyRewards.month, month), isNull(driverMonthlyRewards.notifiedAt), eq(driverMonthlyRewards.status, 'PENDING_CLAIM')));
      for (const row of unnotified) {
        const value = row.category === 'FEE' ? 'total ongkir ' + idr(row.value) : row.value + (row.category === 'MITRA' ? ' order Mitra RS selesai' : ' order selesai');
        await queueDriverNotice(tx, {
          driverId: row.driverId, template: 'MONTHLY_REWARD_WON', dedupeKey: 'monthly-reward:' + row.id, entityType: 'driver_monthly_reward', entityId: row.id,
          values: { kategori: CATEGORY_LABEL[row.category as RewardCategory], bulan: monthLabel(month), nilai: value, hadiah: idr(row.prizeAmount), batas: row.claimExpiresAt.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Jakarta' }), link: driverBase() + '/#/hadiah' },
        });
        await tx.update(driverMonthlyRewards).set({ notifiedAt: new Date() }).where(eq(driverMonthlyRewards.id, row.id));
      }
    });
    await expireDue(db);
    if (created.length) await writeAudit(db, { correlationId: requestId, actorId, source: actorId ? 'human' : 'system', action: 'reward.monthly.closed', entityType: 'driver_monthly_reward', entityId: null, after: { month, winners: created.map((row) => ({ category: row.category, driver_id: row.driverId, prize: row.prizeAmount })) } });
    return { month, created: created.length, winners: created.map((row) => view(row)) };
  }

  const claimSchema = z.object({
    method: z.enum(['SALDO', 'TRANSFER']),
    bank_name: z.string().trim().min(2).max(60).optional(), bank_account_number: z.string().trim().regex(/^[0-9]{5,25}$/, 'Nomor rekening hanya angka.').optional(), bank_account_name: z.string().trim().min(2).max(100).optional(),
  }).strict();

  return {
    standings, closeMonth, expireDue, loadConfig: () => loadRewardConfig(db), view,
    async driverStandings(principal: Principal, month: string) {
      const { driver } = await requireOwnDriver(db, principal, 'settlements.read.own');
      return standings(month, driver.id);
    },
    async adminStandings(principal: Principal, month: string) {
      await authorize(db, principal.userId, principal.sessionId, 'drivers.read.all');
      return standings(month);
    },
    async ownRewards(principal: Principal) {
      const { driver } = await requireOwnDriver(db, principal, 'settlements.read.own');
      await expireDue(db);
      const rows = await db.select().from(driverMonthlyRewards).where(eq(driverMonthlyRewards.driverId, driver.id)).orderBy(desc(driverMonthlyRewards.month), driverMonthlyRewards.category);
      return { items: rows.map((row) => view(row)), bank: { bank_name: driver.bankName, bank_account_number: driver.bankAccountNumber } };
    },
    async claim(principal: Principal, id: string, input: z.infer<typeof claimSchema>, requestId: string) {
      const { driver, actor } = await requireOwnDriver(db, principal, 'settlements.claim.own');
      return db.transaction(async (tx) => {
        const [row] = await tx.select().from(driverMonthlyRewards).where(and(eq(driverMonthlyRewards.id, id), eq(driverMonthlyRewards.driverId, driver.id))).for('update');
        if (!row) throw new AppError(404, 'NOT_FOUND', 'Hadiah tidak ditemukan.');
        if (row.status === 'PENDING_CLAIM' && row.claimExpiresAt < new Date()) { await tx.update(driverMonthlyRewards).set({ status: 'EXPIRED' }).where(eq(driverMonthlyRewards.id, id)); throw new AppError(410, 'REWARD_EXPIRED', 'Batas klaim hadiah sudah lewat. Hubungi Admin Finance.'); }
        if (row.status === 'EXPIRED') throw new AppError(410, 'REWARD_EXPIRED', 'Batas klaim hadiah sudah lewat. Hubungi Admin Finance.');
        if (row.status !== 'PENDING_CLAIM') throw new AppError(409, 'ALREADY_CLAIMED', 'Hadiah ini sudah diklaim.', { status: row.status });
        let bank: { bankName: string | null; bankAccountNumber: string | null; bankAccountName: string | null } = { bankName: null, bankAccountNumber: null, bankAccountName: null };
        if (input.method === 'TRANSFER') {
          // Only the account registered in the driver's profile (changed through the reviewed data-change flow); a typed-in account is ignored.
          if (!driver.bankName || !driver.bankAccountNumber) throw new AppError(422, 'BANK_REQUIRED', 'Rekening belum terdaftar di profil. Lengkapi rekening lewat Profil, atau pilih Tambah ke Saldo.');
          bank = { bankName: driver.bankName, bankAccountNumber: driver.bankAccountNumber, bankAccountName: actor.user.displayName };
        }
        const [updated] = await tx.update(driverMonthlyRewards).set({ status: 'CLAIMED', claimMethod: input.method, claimedAt: new Date(), rejectReason: null, ...bank }).where(eq(driverMonthlyRewards.id, id)).returning();
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'reward.monthly.claimed', entityType: 'driver_monthly_reward', entityId: id, after: { method: input.method } });
        await queueAdminNotice(tx, { permission: 'settlements.verify', template: 'ADMIN_MONTHLY_REWARD_CLAIM', pushTitle: 'Klaim Hadiah Bulanan', pushBody: actor.user.displayName + ' mengklaim hadiah bulanan.', path: '/driver/klasemen?tab=klaim', dedupeKey: 'admin-monthly-reward:' + id, entityType: 'driver_monthly_reward', entityId: id,
          values: { nama: actor.user.displayName, kategori: CATEGORY_LABEL[row.category as RewardCategory], bulan: monthLabel(row.month), hadiah: idr(row.prizeAmount), metode: input.method === 'SALDO' ? 'tambah ke saldo' : 'transfer ke rekening' } });
        return view(updated!);
      });
    },
    async adminList(principal: Principal, status?: string) {
      // Bank accounts and prize money belong to Finance and Owner, not to Ops/HRD (audit 15 Nov, S3).
      await authorize(db, principal.userId, principal.sessionId, 'settlements.read.all');
      await expireDue(db);
      const rows = await db.select({ r: driverMonthlyRewards, name: users.displayName, username: drivers.username, code: drivers.driverCode }).from(driverMonthlyRewards).innerJoin(drivers, eq(drivers.id, driverMonthlyRewards.driverId)).innerJoin(users, eq(users.id, drivers.userId))
        .where(status ? inArray(driverMonthlyRewards.status, status.split(',')) : undefined).orderBy(desc(driverMonthlyRewards.month), driverMonthlyRewards.category).limit(200);
      return { items: rows.map((row) => view(row.r, row.username ?? row.name, row.code)), config: await loadRewardConfig(db) };
    },
    /** Admin Finance accepts a claim: Saldo credits the driver, Transfer needs the transfer reference and records the expense and the Saldo account movement. */
    async verify(principal: Principal, id: string, input: { transfer_reference?: string | undefined }, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'settlements.verify', true);
        const [row] = await tx.select({ r: driverMonthlyRewards, name: users.displayName, ownerUserId: users.id }).from(driverMonthlyRewards).innerJoin(drivers, eq(drivers.id, driverMonthlyRewards.driverId)).innerJoin(users, eq(users.id, drivers.userId)).where(eq(driverMonthlyRewards.id, id)).for('update', { of: driverMonthlyRewards });
        if (!row) throw new AppError(404, 'NOT_FOUND', 'Hadiah tidak ditemukan.');
        if (row.ownerUserId === actor.user.id) throw new AppError(403, 'SELF_REVIEW_FORBIDDEN', 'Anda tidak dapat memverifikasi hadiah milik sendiri. Minta Admin Finance atau Owner lain.');
        if (row.r.status !== 'CLAIMED' || !row.r.claimMethod) throw new AppError(409, 'NOT_CLAIMED', 'Hadiah ini belum diklaim atau sudah diproses.', { status: row.r.status });
        const today = businessDate();
        const label = CATEGORY_LABEL[row.r.category as RewardCategory] + ' ' + monthLabel(row.r.month);
        let expenseId: string | null = null;
        if (row.r.claimMethod === 'SALDO') {
          await postEntry(tx, { driverId: row.r.driverId, type: 'MONTHLY_REWARD', amount: row.r.prizeAmount, businessDate: today, description: 'Hadiah bulanan ' + label, createdBy: actor.user.id, metadata: { reward_id: id, month: row.r.month, category: row.r.category } });
        } else {
          const reference = input.transfer_reference?.trim();
          if (!reference || reference.length < 3) throw new AppError(422, 'REFERENCE_REQUIRED', 'Isi nomor atau catatan bukti transfer.');
          const [expense] = await tx.insert(operatingExpenses).values({ category: REWARD_EXPENSE_CATEGORY, amount: row.r.prizeAmount, expenseDate: today, description: 'Hadiah ' + label + ' untuk ' + row.name + ' (transfer, ref ' + reference + ')', createdBy: actor.user.id }).returning();
          expenseId = expense!.id;
          const saldo = await findActiveSaldoAccount(tx);
          if (!saldo) throw new AppError(422, 'SALDO_ACCOUNT_MISSING', 'Rekening Saldo aktif belum ada. Atur dulu di Keuangan, lalu verifikasi ulang.');
          await postAccountEntry(tx, { accountId: saldo.id, direction: 'OUT', amount: row.r.prizeAmount, source: 'OPERATING_EXPENSE', referenceId: expenseId, businessDate: today, description: 'Hadiah bulanan ' + row.name, createdBy: actor.user.id });
        }
        const [updated] = await tx.update(driverMonthlyRewards).set({ status: 'PAID', verifiedBy: actor.user.id, verifiedAt: new Date(), transferReference: input.transfer_reference?.trim() ?? null, expenseId }).where(eq(driverMonthlyRewards.id, id)).returning();
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'reward.monthly.paid', entityType: 'driver_monthly_reward', entityId: id, after: { method: row.r.claimMethod, amount: row.r.prizeAmount } });
        return view(updated!);
      });
    },
    /** A wrong claim (e.g. wrong account number) goes back to the winner with the reason, so they can claim again before the deadline. */
    async sendBack(principal: Principal, id: string, reason: string, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'settlements.verify', true);
        const [row] = await tx.select().from(driverMonthlyRewards).where(eq(driverMonthlyRewards.id, id)).for('update');
        if (!row) throw new AppError(404, 'NOT_FOUND', 'Hadiah tidak ditemukan.');
        const [owner] = await tx.select({ userId: drivers.userId }).from(drivers).where(eq(drivers.id, row.driverId));
        if (owner?.userId === actor.user.id) throw new AppError(403, 'SELF_REVIEW_FORBIDDEN', 'Anda tidak dapat memproses hadiah milik sendiri. Minta Admin Finance atau Owner lain.');
        if (row.status !== 'CLAIMED') throw new AppError(409, 'NOT_CLAIMED', 'Hadiah ini belum diklaim atau sudah diproses.', { status: row.status });
        const [updated] = await tx.update(driverMonthlyRewards).set({ status: 'PENDING_CLAIM', claimMethod: null, claimedAt: null, rejectReason: reason, claimExpiresAt: new Date(Math.max(row.claimExpiresAt.getTime(), Date.now() + 3 * 86_400_000)) }).where(eq(driverMonthlyRewards.id, id)).returning();
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'reward.monthly.sent_back', entityType: 'driver_monthly_reward', entityId: id, after: { reason } });
        return view(updated!);
      });
    },
    /** Finance cancels a winner row that must not be paid (wrong month, error). The row stays so the month is not re-created, and the driver sees it as Ditolak. */
    async cancelReward(principal: Principal, id: string, reason: string, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'settlements.verify', true);
        const [row] = await tx.select().from(driverMonthlyRewards).where(eq(driverMonthlyRewards.id, id)).for('update');
        if (!row) throw new AppError(404, 'NOT_FOUND', 'Hadiah tidak ditemukan.');
        if (row.status === 'PAID' || row.status === 'REJECTED') throw new AppError(409, 'NOT_CANCELLABLE', 'Hadiah ini sudah dibayar atau dibatalkan.', { status: row.status });
        const [updated] = await tx.update(driverMonthlyRewards).set({ status: 'REJECTED', rejectReason: reason }).where(eq(driverMonthlyRewards.id, id)).returning();
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'reward.monthly.cancelled', entityType: 'driver_monthly_reward', entityId: id, before: { status: row.status }, after: { status: 'REJECTED', reason } });
        return view(updated!);
      });
    },
    async saveConfig(principal: Principal, input: RewardConfig, requestId: string) {
      const actor = await authorize(db, principal.userId, principal.sessionId, 'finance.rules.manage');
      await db.insert(appSettings).values({ key: CONFIG_KEY, value: input, updatedBy: actor.user.id }).onConflictDoUpdate({ target: appSettings.key, set: { value: input, updatedBy: actor.user.id, updatedAt: new Date() } });
      await writeAudit(db, { correlationId: requestId, actorId: actor.user.id, action: 'reward.monthly.config', entityType: 'app_setting', entityId: null, after: input });
      return input;
    },
    claimSchema,
  };
}

export type MonthlyRewardService = ReturnType<typeof createMonthlyRewardService>;

/** Once an hour: closes the month that just ended (from 00:05 WIB on the 1st). Closing is idempotent, so a restart only delays it. */
export function startMonthlyRewardScheduler(db: Database, service: MonthlyRewardService, log: { info: (message: string) => void; error: (message: string) => void }): () => void {
  let busy = false;
  let lastClosed = '';
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      const now = new Date();
      const [hour, minute] = jakartaHourMinute(now);
      const previous = previousMonth(monthOf(businessDate(now)));
      if (previous < await firstRewardMonthOf(db)) lastClosed = previous;
      if (lastClosed !== previous && (hour > 0 || minute >= 5)) {
        const result = await service.closeMonth(previous, 'monthly-reward-' + previous, null);
        lastClosed = previous;
        if (result.created) log.info('Monthly reward closed for ' + previous + ': ' + result.created + ' winner(s).');
      }
      await service.expireDue(db);
    } catch (error) {
      log.error('Monthly reward close failed: ' + (error instanceof Error ? error.message : 'unknown'));
    } finally { busy = false; }
  };
  const timer = setInterval(() => void tick(), 600_000);
  timer.unref();
  void tick();
  return () => clearInterval(timer);
}

export function registerMonthlyRewardRoutes(app: FastifyInstance, db: Database, authenticate: (request: FastifyRequest) => Promise<Principal>): MonthlyRewardService {
  const service = createMonthlyRewardService(db);
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  const id = (params: unknown): string => z.object({ id: z.string().uuid() }).parse(params).id;
  const monthQuery = (query: unknown): string => {
    const parsed = z.object({ month: monthSchema.optional() }).parse(query).month ?? monthOf(businessDate());
    if (parsed > monthOf(businessDate())) throw new AppError(422, 'MONTH_IN_FUTURE', 'Bulan itu belum berjalan.');
    return parsed;
  };
  app.get('/api/v1/driver/klasemen', async (request) => envelope(request, await service.driverStandings(await authenticate(request), monthQuery(request.query))));
  app.get('/api/v1/driver/monthly-rewards', async (request) => envelope(request, await service.ownRewards(await authenticate(request))));
  app.post('/api/v1/driver/monthly-rewards/:id/claim', async (request) => envelope(request, await service.claim(await authenticate(request), id(request.params), service.claimSchema.parse(request.body), request.id)));
  app.get('/api/v1/admin/klasemen', async (request) => envelope(request, await service.adminStandings(await authenticate(request), monthQuery(request.query))));
  app.get('/api/v1/admin/monthly-rewards', async (request) => envelope(request, await service.adminList(await authenticate(request), z.object({ status: z.string().max(80).optional() }).parse(request.query).status)));
  app.post('/api/v1/admin/monthly-rewards/:id/verify', async (request) => envelope(request, await service.verify(await authenticate(request), id(request.params), z.object({ transfer_reference: z.string().trim().max(120).optional() }).strict().parse(request.body ?? {}), request.id)));
  app.post('/api/v1/admin/monthly-rewards/:id/send-back', async (request) => envelope(request, await service.sendBack(await authenticate(request), id(request.params), z.object({ reason: z.string().trim().min(3).max(300) }).strict().parse(request.body).reason, request.id)));
  app.post('/api/v1/admin/monthly-rewards/:id/cancel', async (request) => envelope(request, await service.cancelReward(await authenticate(request), id(request.params), z.object({ reason: z.string().trim().min(3).max(300) }).strict().parse(request.body).reason, request.id)));
  app.put('/api/v1/admin/monthly-reward-config', async (request) => envelope(request, await service.saveConfig(await authenticate(request), configSchema.parse(request.body), request.id)));
  app.post('/api/v1/admin/monthly-rewards/close', async (request) => {
    const principal = await authenticate(request);
    const actor = await authorize(db, principal.userId, principal.sessionId, 'settlements.verify', true);
    return envelope(request, await service.closeMonth(z.object({ month: monthSchema }).strict().parse(request.body).month, request.id, actor.user.id));
  });
  return service;
}
