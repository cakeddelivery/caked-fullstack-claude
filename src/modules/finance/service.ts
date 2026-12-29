import { emit, keys } from '../realtime/hub.js';
import { alias } from 'drizzle-orm/pg-core';
import { and, desc, eq, gte, ilike, isNotNull, isNull, lt, lte, or, sql } from 'drizzle-orm';
import type { FileStorage } from '../../adapters/storage.js';
import type { Database, Transaction } from '../../db/client.js';
import { companyAccounts, dailyCloseRuns, driverBalanceEntries, driverDeposits, driverFeeRules, driverRewardLevels, driverWeeklyCloseRuns, drivers, fileAssets, merchants, merchantSettlements, orders, users } from '../../db/schema.js';
import { findActiveSaldoAccount, postAccountEntry } from './accounts.js';
import { writeAudit } from '../../shared/audit.js';
import { assertDepositProofIsNew } from '../fraud/service.js';
import { AppError } from '../../shared/errors.js';
import { decodeImageDataUrl } from '../../shared/images.js';
import { countByColumn, decodeCursor, pageOf, withStats, pageOffset } from '../../shared/pagination.js';
import { businessDate } from '../../shared/time.js';
import type { Principal } from '../auth/service.js';
import { requireOwnDriver } from '../drivers/access.js';
import { authorize } from '../rbac/policy.js';
import { authorizeDepositRead, authorizeDepositReview, viaDutyPhone } from '../hr/duty-phone.js';
import { dayRange } from './daily-close.js';
import { idr, proofLink, queueAdminNotice, queueDriverNotice } from '../notifications/triggers.js';
import { proofCheckOf } from '../../shared/transfer-amount.js';
import { reserveTopupCode, spendTopupCode } from './topup-code.js';
import { minOnBidBalance } from './min-balance.js';
import { driverFeesFrom, feesStartDate } from './fee-start.js';
import { attendanceAddDays } from './attendance-fees.js';
import { applyBidStatus } from '../drivers/operations.js';
import { boncenganSplit, mainOmsetSql, partnerOmsetSql, postEntry } from './ledger.js';
import { dayOutcome, mitraPrivileges } from './mitra-reward.js';
import { TARGET_RULE_TEXT, targetPenaltyDue } from './target-penalty.js';
import { bpjstkChargeFor, bpjstkPaidThisMonth } from './bpjstk-cap.js';

type Store = Database | Transaction;
type Page = { limit: number; cursor?: string | undefined };

export const FEE_DEFAULTS = [
  { code: 'DAILY_DUES', name: 'Iuran operasional harian', amount: 5000, minOrders: null, minDeliveryTotal: null },
  { code: 'DAILY_PENALTY', name: 'Denda target harian', amount: 10000, minOrders: 6, minDeliveryTotal: 60000 },
  { code: 'BPJSTK_DAILY', name: 'BPJS Ketenagakerjaan harian', amount: 1000, minOrders: null, minDeliveryTotal: null, monthlyCap: 28400 },
  // Owner, 11-12 Okt 2026: driver dapat 1x OFF BID gratis per minggu (Senin-Minggu). Diambil Senin-Sabtu: bebas
  // syarat. Diambil Minggu: bebas hanya jika Senin-Sabtu lain semuanya ON BID + >=1 order selesai. OFF BID lebih
  // dari 1x dalam seminggu kena denda ini, flat per minggu, dipotong Minggu 23:59 WIB.
  { code: 'WEEKLY_ABSENCE_PENALTY', name: 'Denda Bolos (ON BID Senin-Sabtu)', amount: 6000, minOrders: null, minDeliveryTotal: null },
] as const;

/** Legacy defaults, applied once. Finance edits them later; nothing here overwrites an existing rule. */
export async function ensureFinanceDefaults(db: Store): Promise<void> {
  for (const rule of FEE_DEFAULTS) await db.insert(driverFeeRules).values(rule).onConflictDoNothing({ target: driverFeeRules.code });
  const [level] = await db.select({ id: driverRewardLevels.id }).from(driverRewardLevels).limit(1);
  if (!level) {
    // Legacy Level 1 targets. The percentage was never in the legacy defaults, so it starts switched off until Finance sets it.
    await db.insert(driverRewardLevels).values({ name: 'Level 1', minOrders: 10, minDeliveryTotal: 125000, rewardPercent: '5', status: 'INACTIVE' });
  }
  const [account] = await db.select({ id: companyAccounts.id }).from(companyAccounts).where(eq(companyAccounts.type, 'SALDO')).limit(1);
  if (!account) await db.insert(companyAccounts).values({ name: 'Rekening Utama', type: 'SALDO', openingBalance: 0 });
}

export function createFinanceService(db: Database, storage: FileStorage) {
  const ruleView = (row: typeof driverFeeRules.$inferSelect) => ({ code: row.code, name: row.name, amount: row.amount, min_orders: row.minOrders, min_delivery_total: row.minDeliveryTotal, monthly_cap: row.monthlyCap, status: row.status, updated_at: row.updatedAt });
  const levelView = (row: typeof driverRewardLevels.$inferSelect) => ({ id: row.id, name: row.name, min_orders: row.minOrders, min_delivery_total: row.minDeliveryTotal, reward_percent: Number(row.rewardPercent), status: row.status });
  const entryView = (row: typeof driverBalanceEntries.$inferSelect) => ({ id: row.id, type: row.entryType, amount: row.amount, balance_after: row.balanceAfter, business_date: row.businessDate, description: row.description, order_id: row.orderId, created_at: row.createdAt });
  const depositView = (row: typeof driverDeposits.$inferSelect) => ({
    id: row.id, deposit_number: row.depositNumber, amount: row.amount, requested_amount: row.requestedAmount, unique_code: row.uniqueCode, proof_amount: row.proofAmount, proof_check: row.proofCheck, deposit_date: row.depositDate, status: row.status, note: row.note, proof_file_id: row.proofAssetId,
    submitted_at: row.submittedAt, reviewed_at: row.reviewedAt, review_note: row.reviewNote, channel: row.channel, settled_at: row.settledAt,
  });

  async function nextDepositNumber(tx: Transaction): Promise<string> {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('code:TOP'))`);
    const stamp = businessDate().replaceAll('-', '').slice(2);
    const [row] = await tx.select({ total: sql<number>`count(*)::int` }).from(driverDeposits).where(sql`${driverDeposits.depositNumber} like ${'TOP-' + stamp + '-%'}`);
    return 'TOP-' + stamp + '-' + String((row?.total ?? 0) + 1).padStart(4, '0');
  }

  /** What has this driver done today — the same figures the nightly close will use, so the Beranda never surprises them. */
  async function todayFigures(store: Store, driverId: string, date: string) {
    const { start, end } = dayRange(date);
    const range = [eq(orders.status, 'COMPLETED'), gte(orders.completedAt, start), lt(orders.completedAt, end)] as const;
    // The four reads do not depend on each other, so they run together (perf, 12 Nov 2026): one wait instead of four.
    const closedRange = [eq(orders.status, 'CANCELLED'), isNotNull(orders.closedShopPlaceCount), gte(orders.cancelledAt, start), lt(orders.cancelledAt, end)] as const;
    const [[row], involved, [partner], [closed]] = await Promise.all([
      store.select({ total: sql<number>`count(*)::int`, omset: sql<number>`coalesce(sum(${mainOmsetSql}), 0)::int` })
        .from(orders).where(and(eq(orders.assignedDriverId, driverId), ...range)),
      // Orders done as a Boncengan and the commission of each driver's own share (Owner, 1 Nov 2026).
      store.select().from(orders).where(and(or(eq(orders.assignedDriverId, driverId), eq(orders.boncenganDriverId, driverId)), ...range)),
      store.select({ total: sql<number>`count(*)::int`, omset: sql<number>`coalesce(sum(${partnerOmsetSql}), 0)::int` }).from(orders).where(and(eq(orders.boncenganDriverId, driverId), ...range)),
      // A cancelled order with a paid ongkir (shop found closed) counts as the driver's order and its commission is already taken.
      store.select({ total: sql<number>`count(*)::int`, omset: sql<number>`coalesce(sum(${orders.cancellationFeeAmount}), 0)::int`, commission: sql<number>`coalesce(sum(${orders.commissionAmount}), 0)::int` })
        .from(orders).where(and(eq(orders.assignedDriverId, driverId), ...closedRange)),
    ]);
    const commission = involved.reduce((sum, order) => sum + (order.boncenganDriverId ? (order.boncenganDriverId === driverId ? boncenganSplit(order).partner.commission : boncenganSplit(order).main.commission) : order.commissionAmount), 0);
    // A Boncengan order counts in full for both drivers (Owner, 1 Nov 2026).
    return { orders: (row?.total ?? 0) + (partner?.total ?? 0) + (closed?.total ?? 0), omset: (row?.omset ?? 0) + (partner?.omset ?? 0) + (closed?.omset ?? 0), commission: commission + (closed?.commission ?? 0) };
  }

  const pageCursor = <T extends { created_at: Date; id: string }>(rows: T[], limit: number) => pageOf(rows, limit, (row) => ({ t: row.created_at.toISOString(), id: row.id }));

  return {
    // ---- Driver -------------------------------------------------------------------------------------
    async wallet(principal: Principal) {
      const { driver } = await requireOwnDriver(db, principal, 'settlements.read.own');
      const date = businessDate();
      // Independent reads, issued together (perf, 12 Nov 2026: Dompet was among the slowest endpoints in the load test).
      const [today, rules, levels, [pending], [fresh], minimum, bpjsPaid, [firstTopUp], feesStart, privileged] = await Promise.all([
        todayFigures(db, driver.id, date),
        db.select().from(driverFeeRules).where(eq(driverFeeRules.status, 'ACTIVE')),
        db.select().from(driverRewardLevels).where(eq(driverRewardLevels.status, 'ACTIVE')).orderBy(driverRewardLevels.minOrders),
        db.select({ total: sql<number>`count(*)::int`, amount: sql<number>`coalesce(sum(${driverDeposits.amount}), 0)::int` }).from(driverDeposits).where(and(eq(driverDeposits.driverId, driver.id), eq(driverDeposits.status, 'PENDING_REVIEW'))),
        db.select({ balance: drivers.balanceAmount }).from(drivers).where(eq(drivers.id, driver.id)),
        minOnBidBalance(db),
        bpjstkPaidThisMonth(db, [driver.id], date),
        // Whole-day OFF fees start the day after the driver's first approved top-up (Owner, 12 Nov 2026).
        db.select({ date: sql<string | null>`min(${driverBalanceEntries.businessDate})` }).from(driverBalanceEntries).where(and(eq(driverBalanceEntries.driverId, driver.id), eq(driverBalanceEntries.entryType, 'DEPOSIT'))),
        feesStartDate(db),
        mitraPrivileges(db, date, driver.id),
      ]);
      const rule = (code: string) => rules.find((row) => row.code === code);
      const penalty = rule('DAILY_PENALTY');
      const dues = driver.duesExempt ? 0 : rule('DAILY_DUES')?.amount ?? 0;
      const bpjsRule = rule('BPJSTK_DAILY');
      // Stops once this month's BPJSTK bill is paid; the last day is only the remainder (Owner, 12 Nov 2026).
      const bpjs = driver.bpjstkActive && bpjsRule ? bpjstkChargeFor(bpjsRule, bpjsPaid.get(driver.id) ?? 0) : 0;
      const offFrom = driverFeesFrom(feesStart, firstTopUp?.date ?? undefined, (day) => attendanceAddDays(day, 1));
      // Same outcome as the nightly close, so the Mitra privileges show up in the Simulasi tab too.
      const { reward: bestReward, penaltyFree } = dayOutcome(levels, privileged.get(driver.id) ?? [], { total: today.orders, omset: today.omset });
      const willBePenalised = Boolean(penalty && penalty.amount > 0 && !driver.penaltyExempt && !penaltyFree && targetPenaltyDue(today.orders, today.omset));
      return {
        balance: fresh?.balance ?? 0, blocked: (fresh?.balance ?? 0) < minimum, min_on_bid_balance: minimum, business_date: date, bid_status: driver.bidStatus,
        today: { completed_orders: today.orders, omset: today.omset, commission: today.commission },
        // Estimate of what 23:59 will post if the driver stays ON today.
        close_preview: { dues, bpjstk: bpjs, penalty: willBePenalised ? penalty!.amount : 0, reward: bestReward, net: bestReward - dues - bpjs - (willBePenalised ? penalty!.amount : 0) },
        off_rules: { absence: rule('WEEKLY_ABSENCE_PENALTY')?.amount ?? 0, dues, bpjstk: bpjs, charging_from: offFrom },
        targets: penalty && penalty.amount > 0 && !driver.penaltyExempt ? { min_orders: penalty.minOrders, min_delivery_total: penalty.minDeliveryTotal, amount: penalty.amount, rule_text: TARGET_RULE_TEXT } : null,
        privilege: { dues_exempt: driver.duesExempt, penalty_exempt: driver.penaltyExempt },
        reward_levels: levels.map(levelView), pending_deposits: { count: pending?.total ?? 0, amount: pending?.amount ?? 0 },
      };
    },

    async ownLedger(principal: Principal, query: Page & { type?: string | undefined }) {
      const { driver } = await requireOwnDriver(db, principal, 'settlements.read.own');
      const cursor = decodeCursor(query.cursor);
      const rows = await db.select().from(driverBalanceEntries).where(and(eq(driverBalanceEntries.driverId, driver.id), query.type ? eq(driverBalanceEntries.entryType, query.type) : undefined,
        cursor ? or(lt(driverBalanceEntries.createdAt, new Date(cursor.t)), and(eq(driverBalanceEntries.createdAt, new Date(cursor.t)), lt(driverBalanceEntries.id, cursor.id))) : undefined))
        .orderBy(desc(driverBalanceEntries.createdAt), desc(driverBalanceEntries.id)).limit(query.limit + 1).offset(pageOffset(query));
      const shaped = pageCursor(rows.map(entryView), query.limit);
      return shaped;
    },

    /** Kode unik untuk nominal ini, dipesan sebelum driver membayar. */
    async topupCode(principal: Principal, amount: number) {
      const { driver } = await requireOwnDriver(db, principal, 'settlements.submit.own');
      return db.transaction((tx) => reserveTopupCode(tx, driver.id, amount));
    },

    async submitDeposit(principal: Principal, input: { amount: number; unique_code?: number | undefined; proof_amount?: number | null | undefined; proof: string; note?: string | undefined }, requestId: string) {
      const { actor, driver } = await requireOwnDriver(db, principal, 'settlements.submit.own');
      const image = decodeImageDataUrl(input.proof, 'proof');
      const stored = await storage.put(image.bytes, image.extension, 'deposits'); // uploaded before the transaction opens (perf audit, 13 Okt 2026)
      // The exact same proof image already used for another top-up is refused (checked outside the transaction so the Log Audit note survives the refusal).
      await assertDepositProofIsNew(db, stored.checksum, driver.id, requestId, actor.user.id);
      return db.transaction(async (tx) => {
        const [pending] = await tx.select({ total: sql<number>`count(*)::int` }).from(driverDeposits).where(and(eq(driverDeposits.driverId, driver.id), eq(driverDeposits.status, 'PENDING_REVIEW')));
        if ((pending?.total ?? 0) >= 3) throw new AppError(422, 'DEPOSIT_TOO_MANY_PENDING', 'Masih ada 3 top-up yang menunggu verifikasi. Tunggu Admin Keuangan memprosesnya.');
        const total = input.unique_code === undefined ? input.amount : await spendTopupCode(tx, driver.id, input.amount, input.unique_code);
        const number = await nextDepositNumber(tx);
        const [created] = await tx.insert(driverDeposits).values({ depositNumber: number, driverId: driver.id, amount: total, requestedAmount: total, uniqueCode: input.unique_code ?? null, ...(input.proof_amount === undefined ? {} : { proofAmount: input.proof_amount, proofCheck: proofCheckOf(input.proof_amount, total) }), depositDate: businessDate(), note: input.note ?? null }).returning();
        const [asset] = await tx.insert(fileAssets).values({ objectKey: stored.objectKey, mimeType: image.mimeType, sizeBytes: stored.sizeBytes, checksum: stored.checksum, ownerType: 'DRIVER_DEPOSIT', ownerId: created!.id, uploadedBy: actor.user.id }).returning({ id: fileAssets.id });
        const [updated] = await tx.update(driverDeposits).set({ proofAssetId: asset!.id }).where(eq(driverDeposits.id, created!.id)).returning();
        emit('finance', [keys.staff, keys.driver(driver.id)]);
        emit('cue_finance_topup', [keys.staff], { text: 'Ada pengajuan top up baru dari Driver ' + (driver.username ?? driver.driverCode) });
        await queueAdminNotice(tx, { permission: 'settlements.verify', template: 'ADMIN_NEW_DEPOSIT', pushTitle: 'Top-up Menunggu', pushBody: 'Pengajuan top-up baru dari ' + actor.user.displayName + '.', path: '/keuangan?tab=deposits&open=' + created!.id, link: proofLink('top-up', created!.id), dedupeKey: 'admin-deposit:' + created!.id, entityType: 'driver_deposit', entityId: created!.id, values: { nama: actor.user.displayName + ' (' + (driver.username ?? driver.driverCode) + ')', nomor: number, nominal: idr(total) } });
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'finance.deposit.submitted', entityType: 'driver_deposit', entityId: created!.id, after: { deposit_number: number, amount: total, unique_code: input.unique_code ?? null } });
        return depositView(updated!);
      });
    },

    async ownDeposits(principal: Principal, query: Page) {
      const { driver } = await requireOwnDriver(db, principal, 'settlements.read.own');
      const cursor = decodeCursor(query.cursor);
      const rows = await db.select().from(driverDeposits).where(and(eq(driverDeposits.driverId, driver.id),
        cursor ? or(lt(driverDeposits.submittedAt, new Date(cursor.t)), and(eq(driverDeposits.submittedAt, new Date(cursor.t)), lt(driverDeposits.id, cursor.id))) : undefined))
        .orderBy(desc(driverDeposits.submittedAt), desc(driverDeposits.id)).limit(query.limit + 1).offset(pageOffset(query));
      return pageOf(rows.map(depositView), query.limit, (row) => ({ t: row.submitted_at.toISOString(), id: row.id }));
    },

    // ---- Finance admin ------------------------------------------------------------------------------
    async listDeposits(principal: Principal, query: Page & { status?: 'PENDING_REVIEW' | 'APPROVED' | 'REJECTED' | undefined; driver_id?: string | undefined; id?: string | undefined; date_from?: string | undefined; date_to?: string | undefined }) {
      await authorizeDepositRead(db, principal);
      const period = and(query.date_from ? gte(driverDeposits.submittedAt, dayRange(query.date_from).start) : undefined, query.date_to ? lt(driverDeposits.submittedAt, dayRange(query.date_to).end) : undefined);
      const reviewer = alias(users, 'reviewer');
      const settler = alias(users, 'settler');
      const cursor = decodeCursor(query.cursor);
      const rows = await db.select({ row: driverDeposits, driver_code: drivers.driverCode, full_name: users.displayName, reviewer_name: reviewer.displayName, settler_name: settler.displayName }).from(driverDeposits)
        .innerJoin(drivers, eq(drivers.id, driverDeposits.driverId)).innerJoin(users, eq(users.id, drivers.userId)).leftJoin(reviewer, eq(reviewer.id, driverDeposits.reviewedBy)).leftJoin(settler, eq(settler.id, driverDeposits.settledBy))
        .where(and(query.id ? eq(driverDeposits.id, query.id) : undefined, query.status ? eq(driverDeposits.status, query.status) : undefined, query.driver_id ? eq(driverDeposits.driverId, query.driver_id) : undefined, period,
          cursor ? or(lt(driverDeposits.submittedAt, new Date(cursor.t)), and(eq(driverDeposits.submittedAt, new Date(cursor.t)), lt(driverDeposits.id, cursor.id))) : undefined))
        .orderBy(desc(driverDeposits.submittedAt), desc(driverDeposits.id)).limit(query.limit + 1).offset(pageOffset(query));
      return withStats(pageOf(rows.map((item) => ({ ...depositView(item.row), settled_by: item.settler_name, driver_id: item.row.driverId, driver_code: item.driver_code, full_name: item.full_name,
        /** Who decided it; the admin on duty when it happened on HP Cak Ed (Cak Ed, 23 Des 2026). */
        reviewed_by: item.reviewer_name && item.row.reviewedViaUserId ? viaDutyPhone(item.reviewer_name) : item.reviewer_name })), query.limit, (row) => ({ t: row.submitted_at.toISOString(), id: row.id })), { counts: await countByColumn(db, driverDeposits, driverDeposits.status, and(query.driver_id ? eq(driverDeposits.driverId, query.driver_id) : undefined, period)) });
    },

    async reviewDeposit(principal: Principal, depositId: string, input: { decision: 'APPROVE' | 'REJECT'; note?: string | undefined; channel?: 'QRIS' | undefined; received_amount?: number | undefined }, requestId: string) {
      return db.transaction(async (tx) => {
        // Elevated (fresh Google re-login) since this moves money, same as settlements.adjust (Owner decision,
        // 12 Okt 2026 — previously inconsistent, found in a security audit).
        // On HP Cak Ed the reviewer is the admin on duty, never the phone's own account (Cak Ed, 23 Des 2026).
        const { reviewerId, viaUserId } = await authorizeDepositReview(tx, principal);
        const [deposit] = await tx.select().from(driverDeposits).where(eq(driverDeposits.id, depositId)).for('update');
        if (!deposit) throw new AppError(404, 'NOT_FOUND', 'Top-up tidak ditemukan.');
        if (deposit.status !== 'PENDING_REVIEW') throw new AppError(409, 'DEPOSIT_ALREADY_REVIEWED', 'Top-up ini sudah diproses.', { status: deposit.status });
        const now = new Date();
        // Saldo bertambah sebesar uang yang masuk; nominal yang diminta tetap tersimpan di requested_amount (Cak Ed, 29 Des 2026).
        const amount = input.decision === 'APPROVE' ? input.received_amount ?? deposit.amount : deposit.amount;
        let ledgerEntryId: string | null = null;
        if (input.decision === 'APPROVE') {
          const entry = await postEntry(tx, { driverId: deposit.driverId, type: 'DEPOSIT', amount, businessDate: businessDate(), depositId: deposit.id, description: 'Top-up saldo ' + deposit.depositNumber, createdBy: reviewerId });
          ledgerEntryId = entry?.id ?? null;
          const saldoAccount = await findActiveSaldoAccount(tx);
          if (saldoAccount) await postAccountEntry(tx, { accountId: saldoAccount.id, direction: 'IN', amount, source: 'DRIVER_DEPOSIT', referenceId: deposit.id, businessDate: businessDate(), description: 'Top-up saldo ' + deposit.depositNumber, createdBy: reviewerId });
        }
        const [updated] = await tx.update(driverDeposits).set({ amount, requestedAmount: deposit.requestedAmount ?? deposit.amount, status: input.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED', reviewedBy: reviewerId, reviewedViaUserId: viaUserId, reviewedAt: now, reviewNote: input.note ?? null, ledgerEntryId, channel: input.decision === 'APPROVE' ? 'QRIS' : null }).where(eq(driverDeposits.id, deposit.id)).returning();
        emit('finance', [keys.staff, keys.driver(deposit.driverId)]);
        await queueDriverNotice(tx, { driverId: deposit.driverId, template: input.decision === 'APPROVE' ? 'DEPOSIT_APPROVED' : 'DEPOSIT_REJECTED', dedupeKey: 'deposit:' + deposit.id, entityType: 'driver_deposit', entityId: deposit.id,
          values: input.decision === 'APPROVE'
            ? { nomor: deposit.depositNumber, nominal: idr(amount), saldo: idr((await tx.select({ balance: drivers.balanceAmount }).from(drivers).where(eq(drivers.id, deposit.driverId)))[0]?.balance ?? 0) }
            : { nomor: deposit.depositNumber, catatan: input.note ? ' (' + input.note + ')' : '' } });
        await writeAudit(tx, { correlationId: requestId, actorId: reviewerId, action: input.decision === 'APPROVE' ? 'finance.deposit.approved' : 'finance.deposit.rejected', entityType: 'driver_deposit', entityId: deposit.id, before: { status: 'PENDING_REVIEW', amount: deposit.amount }, after: { status: updated!.status, amount, channel: updated!.channel }, ...(viaUserId ? { metadata: { phone_user_id: viaUserId } } : {}) });
        return depositView(updated!);
      });
    },

    async listBalances(principal: Principal, query: Page & { q?: string | undefined; negative_only?: 'true' | 'false' | undefined }) {
      await authorize(db, principal.userId, principal.sessionId, 'settlements.read.all');
      const cursor = decodeCursor(query.cursor);
      const rows = await db.select({ id: drivers.id, driver_code: drivers.driverCode, full_name: users.displayName, balance: drivers.balanceAmount, bid_status: drivers.bidStatus, created_at: drivers.createdAt })
        .from(drivers).innerJoin(users, eq(users.id, drivers.userId))
        .where(and(isNull(drivers.deletedAt), eq(drivers.verificationStatus, 'VERIFIED'), query.negative_only === 'true' ? sql`${drivers.balanceAmount} < 0` : undefined,
          query.q ? or(ilike(users.displayName, '%' + query.q.replace(/[%_]/g, '') + '%'), ilike(drivers.driverCode, '%' + query.q.replace(/[%_]/g, '') + '%')) : undefined,
          cursor ? or(lt(drivers.createdAt, new Date(cursor.t)), and(eq(drivers.createdAt, new Date(cursor.t)), lt(drivers.id, cursor.id))) : undefined))
        .orderBy(desc(drivers.createdAt), desc(drivers.id)).limit(query.limit + 1).offset(pageOffset(query));
      return pageCursor(rows, query.limit);
    },

    async driverLedger(principal: Principal, driverId: string, query: Page) {
      await authorize(db, principal.userId, principal.sessionId, 'settlements.read.all');
      const [driver] = await db.select({ id: drivers.id, driver_code: drivers.driverCode, balance: drivers.balanceAmount, full_name: users.displayName }).from(drivers).innerJoin(users, eq(users.id, drivers.userId)).where(eq(drivers.id, driverId));
      if (!driver) throw new AppError(404, 'NOT_FOUND', 'Driver tidak ditemukan.');
      const cursor = decodeCursor(query.cursor);
      const rows = await db.select().from(driverBalanceEntries).where(and(eq(driverBalanceEntries.driverId, driverId),
        cursor ? or(lt(driverBalanceEntries.createdAt, new Date(cursor.t)), and(eq(driverBalanceEntries.createdAt, new Date(cursor.t)), lt(driverBalanceEntries.id, cursor.id))) : undefined))
        .orderBy(desc(driverBalanceEntries.createdAt), desc(driverBalanceEntries.id)).limit(query.limit + 1).offset(pageOffset(query));
      return { driver, ...pageCursor(rows.map(entryView), query.limit) };
    },

    /** Every driver's balance mutation in one feed, filterable by date and type (Owner, 11 Okt 2026): previously the
     * only way to see a transaction was to open one driver's own ledger at a time. */
    async allBalanceEntries(principal: Principal, query: Page & { date_from?: string | undefined; date_to?: string | undefined; type?: string | undefined; driver_id?: string | undefined }) {
      await authorize(db, principal.userId, principal.sessionId, 'settlements.read.all');
      const cursor = decodeCursor(query.cursor);
      const rows = await db.select({ entry: driverBalanceEntries, driver_code: drivers.driverCode, full_name: users.displayName }).from(driverBalanceEntries)
        .innerJoin(drivers, eq(drivers.id, driverBalanceEntries.driverId)).innerJoin(users, eq(users.id, drivers.userId))
        .where(and(
          query.date_from ? gte(driverBalanceEntries.businessDate, query.date_from) : undefined,
          query.date_to ? lte(driverBalanceEntries.businessDate, query.date_to) : undefined,
          query.type ? eq(driverBalanceEntries.entryType, query.type) : undefined,
          query.driver_id ? eq(driverBalanceEntries.driverId, query.driver_id) : undefined,
          cursor ? or(lt(driverBalanceEntries.createdAt, new Date(cursor.t)), and(eq(driverBalanceEntries.createdAt, new Date(cursor.t)), lt(driverBalanceEntries.id, cursor.id))) : undefined,
        ))
        .orderBy(desc(driverBalanceEntries.createdAt), desc(driverBalanceEntries.id)).limit(query.limit + 1).offset(pageOffset(query));
      return pageCursor(rows.map((row) => ({ ...entryView(row.entry), driver_id: row.entry.driverId, driver_code: row.driver_code, full_name: row.full_name })), query.limit);
    },

    /** Manual correction: append-only, always with a reason, and needs fresh verification because it moves money. */
    async adjust(principal: Principal, driverId: string, input: { amount: number; kind: 'KOREKSI_POTONGAN' | 'DENDA' | 'BONUS' | 'SALAH_CATAT'; reason: string }, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'settlements.adjust', true);
        // The flag keys are what Laba Rugi reads (reports/accounting.ts): correction lowers revenue, penalty is revenue, bonus is an expense.
        const flag = input.kind === 'KOREKSI_POTONGAN' ? { correction: true } : input.kind === 'DENDA' ? { penalty: true } : input.kind === 'BONUS' ? { bonus: true } : {};
        const label = input.kind === 'KOREKSI_POTONGAN' ? 'Koreksi potongan' : input.kind === 'DENDA' ? 'Denda manual' : input.kind === 'BONUS' ? 'Bonus' : 'Penyesuaian';
        const entry = await postEntry(tx, { driverId, type: 'ADJUSTMENT', amount: input.amount, businessDate: businessDate(), description: label + ': ' + input.reason, createdBy: actor.user.id, metadata: { reason: input.reason, kind: input.kind, ...flag } });
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'finance.balance.adjusted', entityType: 'driver', entityId: driverId, after: { amount: input.amount, kind: input.kind, reason: input.reason } });
        return entryView(entry!);
      });
    },

    /** Admin Keuangan closes out a driver who resigns or disappears (Owner, 12 Nov 2026): one action ends the open questions about status and saldo.
     * RESIGN needs saldo >= 0 (arrears must be paid first). ABSENT (tidak ada kabar / kabur) writes off a minus saldo with an ADJUSTMENT credit
     * flagged `writeoff`, then blacklists the account (Owner, 12 Nov 2026). Both force OFF BID; a positive saldo stays for the normal refund. */
    async closeOut(principal: Principal, driverId: string, input: { outcome: 'RESIGN' | 'ABSENT'; note: string }, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'settlements.adjust', true);
        const [driver] = await tx.select().from(drivers).where(and(eq(drivers.id, driverId), isNull(drivers.deletedAt))).for('update');
        if (!driver) throw new AppError(404, 'NOT_FOUND', 'Driver tidak ditemukan.');
        if (driver.status === 'INACTIVE' || driver.status === 'BLACKLISTED') throw new AppError(409, 'DRIVER_ALREADY_CLOSED', 'Driver ini sudah Nonaktif/Resign.');
        if (driver.currentActiveOrderCount > 0) throw new AppError(422, 'DRIVER_HAS_ACTIVE_ORDERS', 'Selesaikan atau batalkan order aktif driver dulu.', { active_orders: driver.currentActiveOrderCount });
        let writtenOff = 0;
        if (driver.balanceAmount < 0) {
          if (input.outcome === 'RESIGN') throw new AppError(422, 'DRIVER_HAS_ARREARS', 'Saldo driver minus Rp' + Math.abs(driver.balanceAmount).toLocaleString('id-ID') + '. Lunasi lewat top-up terverifikasi dulu, atau pilih "Tidak Ada Kabar / Kabur" untuk menghapus tunggakan.', { balance: driver.balanceAmount });
          writtenOff = Math.abs(driver.balanceAmount);
          await postEntry(tx, { driverId, type: 'ADJUSTMENT', amount: writtenOff, businessDate: businessDate(), description: 'Tunggakan dihapus (tidak ada kabar / kabur): ' + input.note, createdBy: actor.user.id, metadata: { reason: input.note, writeoff: true, outcome: input.outcome } });
        }
        const finalStatus = input.outcome === 'ABSENT' ? 'BLACKLISTED' as const : 'INACTIVE' as const;
        await tx.update(drivers).set({ status: finalStatus, updatedAt: new Date() }).where(eq(drivers.id, driverId));
        if (driver.bidStatus !== 'OFF_BID') await applyBidStatus(tx, driverId, 'OFF_BID', { source: 'ADMIN', actorId: actor.user.id, requestId, reason: 'Driver ' + (input.outcome === 'RESIGN' ? 'resign' : 'tidak ada kabar') + ': ' + input.note });
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'finance.driver.closed_out', entityType: 'driver', entityId: driverId, before: { status: driver.status, balance: driver.balanceAmount }, after: { status: finalStatus, outcome: input.outcome, written_off: writtenOff, remaining_balance: driver.balanceAmount + writtenOff, note: input.note } });
        return { id: driverId, status: finalStatus, outcome: input.outcome, written_off: writtenOff, balance: driver.balanceAmount + writtenOff };
      });
    },

    // ---- Merchant settlement (Owner decision, 27 Sep 2026): weekly, not daily like Driver; balance may go
    // negative down to -50000 (never further) as an Admin Keuangan correction/clawback. ---------------------------
    async listMerchantBalances(principal: Principal, query: { limit: number; cursor?: string | undefined; q?: string | undefined }) {
      await authorize(db, principal.userId, principal.sessionId, 'settlements.read.all');
      const cursor = decodeCursor(query.cursor);
      const term = query.q ? '%' + query.q.replace(/[%_\\]/g, '\\$&') + '%' : null;
      const rows = await db.select({ id: merchants.id, name: merchants.name, balance_amount: merchants.balanceAmount }).from(merchants)
        .where(and(isNull(merchants.deletedAt), term ? ilike(merchants.name, term) : undefined, cursor ? sql`(${merchants.name}, ${merchants.id}) < (select m.name, m.id from merchants m where m.id = ${cursor.id})` : undefined))
        .orderBy(desc(merchants.name), desc(merchants.id)).limit(query.limit + 1).offset(pageOffset(query));
      return pageOf(rows, query.limit, (row) => ({ t: new Date(0).toISOString(), id: row.id }));
    },

    async merchantSettlementHistory(principal: Principal, merchantId: string, query: Page) {
      await authorize(db, principal.userId, principal.sessionId, 'settlements.read.all');
      const cursor = decodeCursor(query.cursor);
      const rows = await db.select().from(merchantSettlements)
        .where(and(eq(merchantSettlements.merchantId, merchantId), cursor ? or(lt(merchantSettlements.createdAt, new Date(cursor.t)), and(eq(merchantSettlements.createdAt, new Date(cursor.t)), lt(merchantSettlements.id, cursor.id))) : undefined))
        .orderBy(desc(merchantSettlements.createdAt), desc(merchantSettlements.id)).limit(query.limit + 1).offset(pageOffset(query));
      return pageOf(rows.map((row) => ({
        id: row.id, kind: row.kind, period_start: row.periodStart, period_end: row.periodEnd, order_count: row.orderCount,
        gross_sales: row.grossSales, admin_fee_total: row.adminFeeTotal, net_amount: row.netAmount,
        balance_before: row.balanceBefore, balance_after: row.balanceAfter, note: row.note, created_at: row.createdAt,
      })), query.limit, (row) => ({ t: row.created_at.toISOString(), id: row.id }));
    },

    /** Mirrors Driver's negative-saldo correction (postEntry/adjust above), but the floor is -50000, not 0 — Owner
     * decision, since Merchant is billed weekly rather than blocked from new orders on any negative balance. */
    async adjustMerchantBalance(principal: Principal, merchantId: string, input: { amount: number; note: string }, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'settlements.adjust', true);
        const [merchant] = await tx.select({ id: merchants.id, balanceAmount: merchants.balanceAmount }).from(merchants).where(eq(merchants.id, merchantId)).for('update');
        if (!merchant) throw new AppError(404, 'NOT_FOUND', 'Merchant tidak ditemukan.');
        const balanceAfter = merchant.balanceAmount + input.amount;
        if (balanceAfter < -50000) throw new AppError(422, 'BALANCE_FLOOR_EXCEEDED', 'Saldo Merchant tidak boleh minus lebih dari Rp50.000.', { balance_after: balanceAfter });
        const [row] = await tx.insert(merchantSettlements).values({
          merchantId, kind: 'MANUAL_ADJUSTMENT', orderCount: 0, grossSales: 0, adminFeeTotal: 0, netAmount: input.amount,
          balanceBefore: merchant.balanceAmount, balanceAfter, note: input.note, createdBy: actor.user.id,
        }).returning();
        await tx.update(merchants).set({ balanceAmount: balanceAfter, updatedAt: new Date() }).where(eq(merchants.id, merchantId));
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'finance.merchant_balance.adjusted', entityType: 'merchant', entityId: merchantId, before: { balance: merchant.balanceAmount }, after: { balance: balanceAfter, amount: input.amount, note: input.note } });
        return { id: row!.id, balance_before: merchant.balanceAmount, balance_after: balanceAfter };
      });
    },

    // ---- Rules --------------------------------------------------------------------------------------
    async getRules(principal: Principal) {
      await authorize(db, principal.userId, principal.sessionId, 'settlements.read.all');
      const rules = await db.select().from(driverFeeRules).orderBy(driverFeeRules.code);
      const levels = await db.select().from(driverRewardLevels).orderBy(driverRewardLevels.minOrders, driverRewardLevels.name);
      return { fees: rules.map(ruleView), reward_levels: levels.map(levelView) };
    },

    async updateFees(principal: Principal, input: { DAILY_DUES: { amount: number; status: 'ACTIVE' | 'INACTIVE' }; DAILY_PENALTY: { amount: number; status: 'ACTIVE' | 'INACTIVE'; min_orders: number; min_delivery_total: number }; BPJSTK_DAILY: { amount: number; status: 'ACTIVE' | 'INACTIVE'; monthly_cap: number }; WEEKLY_ABSENCE_PENALTY: { amount: number; status: 'ACTIVE' | 'INACTIVE' } }, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'finance.rules.manage', true);
        const now = new Date();
        const set = (code: string, values: Partial<typeof driverFeeRules.$inferInsert>) => tx.update(driverFeeRules).set({ ...values, updatedBy: actor.user.id, updatedAt: now }).where(eq(driverFeeRules.code, code));
        await set('DAILY_DUES', { amount: input.DAILY_DUES.amount, status: input.DAILY_DUES.status });
        await set('DAILY_PENALTY', { amount: input.DAILY_PENALTY.amount, status: input.DAILY_PENALTY.status, minOrders: input.DAILY_PENALTY.min_orders, minDeliveryTotal: input.DAILY_PENALTY.min_delivery_total });
        await set('BPJSTK_DAILY', { amount: input.BPJSTK_DAILY.amount, status: input.BPJSTK_DAILY.status, monthlyCap: input.BPJSTK_DAILY.monthly_cap });
        await set('WEEKLY_ABSENCE_PENALTY', { amount: input.WEEKLY_ABSENCE_PENALTY.amount, status: input.WEEKLY_ABSENCE_PENALTY.status });
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'finance.fees.updated', entityType: 'driver_fee_rule', entityId: null, after: input });
        return (await tx.select().from(driverFeeRules).orderBy(driverFeeRules.code)).map(ruleView);
      });
    },

    async saveRewardLevel(principal: Principal, levelId: string | null, input: { name: string; min_orders: number; min_delivery_total: number; reward_percent: number; status: 'ACTIVE' | 'INACTIVE' }, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'finance.rules.manage', true);
        const values = { name: input.name, minOrders: input.min_orders, minDeliveryTotal: input.min_delivery_total, rewardPercent: String(input.reward_percent), status: input.status, updatedAt: new Date() };
        let row: typeof driverRewardLevels.$inferSelect | undefined;
        if (levelId) {
          [row] = await tx.update(driverRewardLevels).set(values).where(eq(driverRewardLevels.id, levelId)).returning();
          if (!row) throw new AppError(404, 'NOT_FOUND', 'Level reward tidak ditemukan.');
        } else [row] = await tx.insert(driverRewardLevels).values(values).returning();
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: levelId ? 'finance.reward_level.updated' : 'finance.reward_level.created', entityType: 'driver_reward_level', entityId: row!.id, after: input });
        return levelView(row!);
      });
    },

    async closeRuns(principal: Principal) {
      await authorize(db, principal.userId, principal.sessionId, 'settlements.read.all');
      const rows = await db.select().from(dailyCloseRuns).orderBy(desc(dailyCloseRuns.businessDate)).limit(14);
      return rows.map((row) => ({ business_date: row.businessDate, status: row.status, trigger: row.trigger, summary: row.summary, started_at: row.startedAt, finished_at: row.finishedAt }));
    },

    async weeklyAttendanceRuns(principal: Principal) {
      await authorize(db, principal.userId, principal.sessionId, 'settlements.read.all');
      const rows = await db.select().from(driverWeeklyCloseRuns).orderBy(desc(driverWeeklyCloseRuns.weekStart)).limit(12);
      return rows.map((row) => ({ week_start: row.weekStart, status: row.status, trigger: row.trigger, summary: row.summary, started_at: row.startedAt, finished_at: row.finishedAt }));
    },
  };
}

export type FinanceService = ReturnType<typeof createFinanceService>;
