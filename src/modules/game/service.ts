// Game Balap Motor (Cak Ed, 30 Nov 2026). A customer plays while waiting for a driver; the best score of each customer in a calendar month (WIB)
// ranks them, and the top three win a delivery-fee voucher (a row in `rewards`, claimed and applied by the existing reward flow).
import { and, count, desc, eq, gte, ilike, inArray, isNotNull, sql } from 'drizzle-orm';
import type { Database, Transaction } from '../../db/client.js';
import { firstMonthFor } from '../finance/books-start.js';
import { appSettings, customers, gamePlayers, gamePrizes, gamePurchases, gameRuns, orders, rewardRules, rewards } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { businessDate } from '../../shared/time.js';
import type { Principal } from '../auth/service.js';
import { enqueueMessage } from '../notifications/outbox.js';
import { authorize } from '../rbac/policy.js';
import { claimReward, notSelfOrder } from '../rewards/service.js';
import {
  DEFAULT_GAME_CONFIG, FLAG_LABEL, MAX_UPGRADE_LEVEL, SKINS, UPGRADE_KEYS, gameConfigSchema, judgeRun, shortName,
  type FinishInput, type GameConfig, type SkinKey, type UpgradeKey,
} from './rules.js';

type Store = Database | Transaction;
export const GAME_CONFIG_KEY = 'game_config';
export const GAME_RULE_CODE = 'GAME_PRIZE';
/** The first month that is closed (the game goes live on 30 Nov 2026, so November already has players). */
export const firstGameMonth = (): string => process.env.GAME_FIRST_MONTH ?? '2026-11';
/** Bulan pertama yang ikut, tidak lebih awal dari tanggal mulai pembukuan (app_settings books_start_date). */
export const firstGameMonthOf = (store: Database | Transaction): Promise<string> => firstMonthFor(store, firstGameMonth());
const MONTH_NAMES = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
export const monthLabel = (month: string): string => MONTH_NAMES[Number(month.slice(5, 7)) - 1] + ' ' + month.slice(0, 4);
export const currentMonth = (): string => businessDate().slice(0, 7);
export const previousMonth = (month: string): string => { const [y, m] = month.split('-').map(Number) as [number, number]; return m === 1 ? (y - 1) + '-12' : y + '-' + String(m - 1).padStart(2, '0'); };
const idr = (value: number): string => 'Rp' + value.toLocaleString('id-ID');

export async function loadGameConfig(store: Store): Promise<GameConfig> {
  const [row] = await store.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, GAME_CONFIG_KEY));
  const parsed = gameConfigSchema.safeParse(row?.value);
  return parsed.success ? parsed.data : DEFAULT_GAME_CONFIG;
}

type Player = typeof gamePlayers.$inferSelect;
async function ensurePlayer(store: Store, customerId: string): Promise<Player> {
  await store.insert(gamePlayers).values({ customerId }).onConflictDoNothing({ target: gamePlayers.customerId });
  const [row] = await store.select().from(gamePlayers).where(eq(gamePlayers.customerId, customerId));
  return row!;
}

/** Points: starter + per completed order + a bonus for every full set of orders inside one calendar month (WIB), minus what was spent in the Garasi. */
export async function pointBalance(store: Store, customerId: string, cfg: GameConfig) {
  const rows = await store.execute<{ month: string; total: string }>(sql`
    select to_char(${orders.completedAt} at time zone 'Asia/Jakarta', 'YYYY-MM') as month, count(*)::text as total
    from ${orders} where ${orders.customerId} = ${customerId} and ${orders.status} = 'COMPLETED' and ${orders.completedAt} is not null and not (${notSelfOrder})
    group by 1`);
  let completed = 0; let bonusSets = 0;
  for (const row of rows) { const n = Number(row.total); completed += n; bonusSets += Math.floor(n / cfg.bonus_every); }
  const [spent] = await store.select({ total: sql<string>`coalesce(sum(${gamePurchases.cost}), 0)::text` }).from(gamePurchases).where(eq(gamePurchases.customerId, customerId));
  const earned = cfg.starter_points + completed * cfg.points_per_order + bonusSets * cfg.bonus_points;
  return { earned, spent: Number(spent?.total ?? 0), balance: earned - Number(spent?.total ?? 0), completed_orders: completed };
}

type Ranked = { customerId: string; runId: string; score: number; finishedAt: Date; name: string };
/** Best score of every customer in the month, not counting disqualified runs. A tie goes to whoever reached the score first. */
export async function monthRanking(store: Store, month: string, prizeOnly = false): Promise<Ranked[]> {
  // prizeOnly (audit N22): a run flagged as suspicious never wins a prize; the public ranking still shows it until Admin disqualifies it.
  const unflagged = prizeOnly ? sql`and r.flagged = false` : sql``;
  const rows = await store.execute<{ customer_id: string; run_id: string; score: number; finished_at: Date; name: string }>(sql`
    select * from (
      select distinct on (r.customer_id) r.customer_id, r.id as run_id, r.score, r.finished_at, c.name
      from ${gameRuns} r inner join ${customers} c on c.id = r.customer_id
      where r.month = ${month} and r.status = 'FINISHED' ${unflagged}
      order by r.customer_id, r.score desc, r.finished_at asc) best
    order by score desc, finished_at asc`);
  return [...rows].map((row) => ({ customerId: row.customer_id, runId: row.run_id, score: Number(row.score), finishedAt: new Date(row.finished_at), name: row.name }));
}

function stateOf(player: Player, balance: Awaited<ReturnType<typeof pointBalance>>, cfg: GameConfig) {
  return {
    points: balance.balance, completed_orders: balance.completed_orders,
    upgrades: player.upgrades, skin: player.skin, owned_skins: player.ownedSkins,
    config: { upgrade_costs: cfg.upgrade_costs, skin_cost: cfg.skin_cost, prizes: cfg.prizes, points_per_order: cfg.points_per_order, bonus_every: cfg.bonus_every, bonus_points: cfg.bonus_points, claim_days: cfg.claim_days },
  };
}

export type PurchaseItem = { kind: 'UPGRADE' | 'SKIN'; key: string };

export function createGameService(db: Database) {
  const rankView = (list: Ranked[], customerId: string) => {
    const index = list.findIndex((row) => row.customerId === customerId);
    return { rank: index >= 0 ? index + 1 : null, best_score: index >= 0 ? list[index]!.score : 0, total_players: list.length };
  };

  async function state(customerId: string) {
    const cfg = await loadGameConfig(db);
    const player = await ensurePlayer(db, customerId);
    const balance = await pointBalance(db, customerId, cfg);
    const month = currentMonth();
    const list = await monthRanking(db, month);
    const me = rankView(list, customerId);
    return { ...stateOf(player, balance, cfg), month, month_label: monthLabel(month), ...me, third_score: list[2]?.score ?? 0 };
  }

  async function startRun(customerId: string) {
    const player = await ensurePlayer(db, customerId);
    const [recent] = await db.select({ total: count() }).from(gameRuns).where(and(eq(gameRuns.customerId, customerId), gte(gameRuns.startedAt, new Date(Date.now() - 3_600_000))));
    if ((recent?.total ?? 0) >= 60) throw new AppError(429, 'GAME_TOO_MANY_RUNS', 'Terlalu banyak permainan dalam satu jam. Coba lagi sebentar lagi.');
    const [run] = await db.insert(gameRuns).values({ customerId, month: currentMonth() }).returning({ id: gameRuns.id, startedAt: gameRuns.startedAt });
    return { run_id: run!.id, started_at: run!.startedAt, upgrades: player.upgrades, skin: player.skin };
  }

  async function finishRun(customerId: string, runId: string, input: FinishInput, requestId: string) {
    const cfg = await loadGameConfig(db);
    const result = await db.transaction(async (tx) => {
      const [run] = await tx.select().from(gameRuns).where(and(eq(gameRuns.id, runId), eq(gameRuns.customerId, customerId))).for('update');
      if (!run) throw new AppError(404, 'NOT_FOUND', 'Permainan tidak ditemukan.');
      if (run.status !== 'STARTED') throw new AppError(409, 'GAME_RUN_CLOSED', 'Skor permainan ini sudah dikirim.');
      const player = await ensurePlayer(tx, customerId);
      const now = new Date();
      const judged = judgeRun(input, now.getTime() - run.startedAt.getTime(), player.upgrades.gold ?? 0);
      const month = run.month;
      const before = rankView(await monthRanking(tx, month), customerId);
      await tx.update(gameRuns).set({
        status: 'FINISHED', finishedAt: now, score: judged.score, distance: input.distance, coins: input.coins, level: input.level, durationMs: input.duration_ms,
        flagged: judged.flags.length > 0, flagReason: judged.flags.length ? judged.flags.join(',') : null,
      }).where(eq(gameRuns.id, runId));
      if (judged.flags.length) await writeAudit(tx, { correlationId: requestId, actorId: null, source: 'system', action: 'game.run.flagged', entityType: 'game_run', entityId: runId, after: { customer_id: customerId, score: judged.score, flags: judged.flags } });
      return { judged, before, month };
    });
    const list = await monthRanking(db, result.month);
    const after = rankView(list, customerId);
    const balance = await pointBalance(db, customerId, cfg);
    return {
      score: result.judged.score, distance: input.distance, coins: input.coins, level: input.level, record: result.judged.score > result.before.best_score,
      best_score: after.best_score, rank: after.rank, previous_rank: result.before.rank, total_players: after.total_players, third_score: list[2]?.score ?? 0,
      points: balance.balance, month: result.month,
    };
  }

  async function ranking(customerId: string, month: string) {
    const list = await monthRanking(db, month);
    const me = rankView(list, customerId);
    const cfg = await loadGameConfig(db);
    const top = list.slice(0, 10).map((row, index) => ({ rank: index + 1, name: row.customerId === customerId ? 'Kamu' : shortName(row.name), score: row.score, me: row.customerId === customerId, prize: index < 3 ? cfg.prizes[index]! : null }));
    const mine = me.rank && me.rank > 10 ? { rank: me.rank, name: 'Kamu', score: me.best_score, me: true, prize: null } : null;
    return { month, month_label: monthLabel(month), closes_at: month === currentMonth() ? 'Ditutup tanggal 1 bulan berikutnya pukul 00.05 WIB' : null, top, me: mine, my_rank: me.rank, my_score: me.best_score, total_players: me.total_players };
  }

  async function purchase(customerId: string, items: PurchaseItem[], requestId: string) {
    const cfg = await loadGameConfig(db);
    return db.transaction(async (tx) => {
      await ensurePlayer(tx, customerId);
      const [player] = await tx.select().from(gamePlayers).where(eq(gamePlayers.customerId, customerId)).for('update');
      const balance = await pointBalance(tx, customerId, cfg);
      const upgrades = { ...player!.upgrades }; const owned = [...player!.ownedSkins]; let skin = player!.skin;
      const lines: { kind: 'UPGRADE' | 'SKIN'; key: string; level: number | null; cost: number }[] = [];
      const seen = new Set<string>();
      for (const item of items) {
        const id = item.kind + ':' + item.key;
        if (seen.has(id)) throw new AppError(400, 'GAME_DUPLICATE_ITEM', 'Item yang sama dipilih dua kali.');
        seen.add(id);
        if (item.kind === 'UPGRADE') {
          if (!UPGRADE_KEYS.includes(item.key as UpgradeKey)) throw new AppError(400, 'GAME_UNKNOWN_ITEM', 'Upgrade tidak dikenal.');
          const level = upgrades[item.key] ?? 0;
          if (level >= MAX_UPGRADE_LEVEL) throw new AppError(409, 'GAME_MAX_LEVEL', 'Upgrade ini sudah level maksimal.');
          lines.push({ kind: 'UPGRADE', key: item.key, level: level + 1, cost: cfg.upgrade_costs[level]! });
          upgrades[item.key] = level + 1;
        } else {
          if (!SKINS.includes(item.key as SkinKey)) throw new AppError(400, 'GAME_UNKNOWN_ITEM', 'Warna motor tidak dikenal.');
          if (owned.includes(item.key)) throw new AppError(409, 'GAME_SKIN_OWNED', 'Warna motor ini sudah dimiliki.');
          lines.push({ kind: 'SKIN', key: item.key, level: null, cost: cfg.skin_cost });
          owned.push(item.key); skin = item.key;
        }
      }
      if (!lines.length) throw new AppError(400, 'GAME_EMPTY_ORDER', 'Belum ada item yang dipilih.');
      const total = lines.reduce((sum, line) => sum + line.cost, 0);
      if (total > balance.balance) throw new AppError(409, 'GAME_POINTS_SHORT', 'Poin belum cukup. Kurang ' + (total - balance.balance) + ' poin.', { short_by: total - balance.balance });
      await tx.insert(gamePurchases).values(lines.map((line) => ({ customerId, kind: line.kind, itemKey: line.key, level: line.level, cost: line.cost })));
      await tx.update(gamePlayers).set({ upgrades, ownedSkins: owned, skin, updatedAt: new Date() }).where(eq(gamePlayers.customerId, customerId));
      await writeAudit(tx, { correlationId: requestId, actorId: null, source: 'system', action: 'game.garage.purchase', entityType: 'customer', entityId: customerId, after: { items: lines, total } });
      return { total, paid_items: lines.length };
    }).then(async (paid) => ({ ...paid, state: await state(customerId) }));
  }

  async function selectSkin(customerId: string, skin: string) {
    const player = await ensurePlayer(db, customerId);
    if (!player.ownedSkins.includes(skin)) throw new AppError(409, 'GAME_SKIN_NOT_OWNED', 'Warna motor ini belum dimiliki.');
    await db.update(gamePlayers).set({ skin, updatedAt: new Date() }).where(eq(gamePlayers.customerId, customerId));
    return state(customerId);
  }

  /** The voucher the customer won: from the reward row, so its claim window and use follow the normal reward flow. */
  async function myPrizes(customerId: string) {
    const rows = await db.select({ id: gamePrizes.id, month: gamePrizes.month, rank: gamePrizes.rank, amount: gamePrizes.amount, status: gamePrizes.status, rewardStatus: rewards.status, expiresAt: rewards.expiresAt })
      .from(gamePrizes).leftJoin(rewards, eq(rewards.id, gamePrizes.rewardId)).where(eq(gamePrizes.customerId, customerId)).orderBy(desc(gamePrizes.month), gamePrizes.rank);
    return rows.map((row) => ({ id: row.id, month: row.month, month_label: monthLabel(row.month), rank: row.rank, amount: row.amount, status: row.status === 'CANCELLED' ? 'CANCELLED' : row.rewardStatus ?? 'AVAILABLE', expires_at: row.expiresAt }));
  }

  /** Claims the customer's oldest unclaimed voucher (the same step the invoice page offers); it then cuts the ongkir of the next order. */
  async function claimPrize(customerId: string, requestId: string) {
    return db.transaction((tx) => claimReward(tx, customerId, requestId));
  }

  // ---- Owner and Admin OPS -------------------------------------------------------------------------------------------------------
  async function gate(principal: Principal) { return authorize(db, principal.userId, principal.sessionId, 'game.manage'); }

  async function adminSummary(principal: Principal, month: string) {
    await gate(principal);
    const cfg = await loadGameConfig(db);
    const list = await monthRanking(db, month);
    const [runs] = await db.select({ total: count(), flagged: sql<string>`count(*) filter (where ${gameRuns.flagged})::text`, disq: sql<string>`count(*) filter (where ${gameRuns.status} = 'DISQUALIFIED')::text`, players: sql<string>`count(distinct ${gameRuns.customerId})::text`, best: sql<string>`coalesce(max(${gameRuns.score}) filter (where ${gameRuns.status} = 'FINISHED'), 0)::text`, distance: sql<string>`coalesce(sum(${gameRuns.distance}) filter (where ${gameRuns.status} <> 'STARTED'), 0)::text` })
      .from(gameRuns).where(and(eq(gameRuns.month, month), inArray(gameRuns.status, ['FINISHED', 'DISQUALIFIED'])));
    const [players] = await db.select({ total: count() }).from(gamePlayers);
    const prizes = await adminPrizes(month);
    const top = list.slice(0, 50).map((row, index) => ({ rank: index + 1, customer_id: row.customerId, name: row.name, score: row.score, run_id: row.runId, finished_at: row.finishedAt, prize: index < 3 ? cfg.prizes[index]! : null }));
    return {
      month, month_label: monthLabel(month), config: cfg, first_month: await firstGameMonthOf(db),
      totals: { players_all_time: players?.total ?? 0, players_month: Number(runs?.players ?? 0), runs_month: runs?.total ?? 0, flagged_month: Number(runs?.flagged ?? 0), disqualified_month: Number(runs?.disq ?? 0), best_score: Number(runs?.best ?? 0), total_distance: Number(runs?.distance ?? 0) },
      ranking: top, prizes,
    };
  }

  async function adminPrizes(month: string) {
    const rows = await db.select({ id: gamePrizes.id, month: gamePrizes.month, rank: gamePrizes.rank, score: gamePrizes.score, amount: gamePrizes.amount, status: gamePrizes.status, cancelReason: gamePrizes.cancelReason, createdAt: gamePrizes.createdAt, name: customers.name, phone: customers.whatsappNumber, customerId: customers.id, rewardStatus: rewards.status, expiresAt: rewards.expiresAt, claimedAt: rewards.claimedAt })
      .from(gamePrizes).innerJoin(customers, eq(customers.id, gamePrizes.customerId)).leftJoin(rewards, eq(rewards.id, gamePrizes.rewardId)).where(eq(gamePrizes.month, month)).orderBy(gamePrizes.rank);
    return rows.map((row) => ({ id: row.id, month: row.month, rank: row.rank, customer_id: row.customerId, name: row.name, whatsapp: row.phone, score: row.score, amount: row.amount, status: row.status, cancel_reason: row.cancelReason, voucher_status: row.rewardStatus ?? null, expires_at: row.expiresAt, claimed_at: row.claimedAt, created_at: row.createdAt }));
  }

  async function adminRuns(principal: Principal, filter: { month: string; flagged?: boolean; q?: string; limit: number; offset: number }) {
    await gate(principal);
    const where = and(eq(gameRuns.month, filter.month), inArray(gameRuns.status, ['FINISHED', 'DISQUALIFIED']), filter.flagged ? eq(gameRuns.flagged, true) : undefined, filter.q ? ilike(customers.name, '%' + filter.q.replace(/[%_]/g, '') + '%') : undefined);
    const rows = await db.select({ id: gameRuns.id, customerId: gameRuns.customerId, name: customers.name, phone: customers.whatsappNumber, score: gameRuns.score, distance: gameRuns.distance, coins: gameRuns.coins, level: gameRuns.level, durationMs: gameRuns.durationMs, status: gameRuns.status, flagged: gameRuns.flagged, flagReason: gameRuns.flagReason, finishedAt: gameRuns.finishedAt, disqualifyReason: gameRuns.disqualifyReason })
      .from(gameRuns).innerJoin(customers, eq(customers.id, gameRuns.customerId)).where(where).orderBy(desc(gameRuns.finishedAt)).limit(filter.limit + 1).offset(filter.offset);
    const page = rows.slice(0, filter.limit);
    return { items: page.map((row) => ({ id: row.id, customer_id: row.customerId, name: row.name, whatsapp: row.phone, score: row.score, distance: row.distance, coins: row.coins, level: row.level, duration_ms: row.durationMs, status: row.status, flagged: row.flagged, flags: row.flagReason ? row.flagReason.split(',').map((code) => ({ code, label: FLAG_LABEL[code] ?? code })) : [], finished_at: row.finishedAt, disqualify_reason: row.disqualifyReason })), has_more: rows.length > filter.limit };
  }

  async function setDisqualified(principal: Principal, runId: string, disqualify: boolean, reason: string, requestId: string) {
    return db.transaction(async (tx) => {
      const actor = await authorize(tx, principal.userId, principal.sessionId, 'game.manage');
      const [run] = await tx.select().from(gameRuns).where(eq(gameRuns.id, runId)).for('update');
      if (!run || run.status === 'STARTED') throw new AppError(404, 'NOT_FOUND', 'Skor tidak ditemukan.');
      if (disqualify && run.status === 'DISQUALIFIED') throw new AppError(409, 'ALREADY_DISQUALIFIED', 'Skor ini sudah didiskualifikasi.');
      if (!disqualify && run.status !== 'DISQUALIFIED') throw new AppError(409, 'NOT_DISQUALIFIED', 'Skor ini tidak sedang didiskualifikasi.');
      const [closed] = await tx.select({ id: gamePrizes.id }).from(gamePrizes).where(and(eq(gamePrizes.month, run.month), eq(gamePrizes.status, 'AWARDED'))).limit(1);
      if (closed) throw new AppError(409, 'GAME_MONTH_CLOSED', 'Bulan ini sudah ditutup dan hadiahnya sudah dibuat. Batalkan hadiahnya lebih dulu bila perlu.');
      await tx.update(gameRuns).set(disqualify
        ? { status: 'DISQUALIFIED', disqualifiedBy: actor.user.id, disqualifiedAt: new Date(), disqualifyReason: reason }
        : { status: 'FINISHED', disqualifiedBy: null, disqualifiedAt: null, disqualifyReason: null }).where(eq(gameRuns.id, runId));
      await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: disqualify ? 'game.run.disqualified' : 'game.run.restored', entityType: 'game_run', entityId: runId, before: { status: run.status }, after: { status: disqualify ? 'DISQUALIFIED' : 'FINISHED', reason, customer_id: run.customerId, score: run.score } });
      return { id: runId, status: disqualify ? 'DISQUALIFIED' : 'FINISHED' };
    });
  }

  async function saveConfig(principal: Principal, input: GameConfig, requestId: string) {
    const actor = await authorize(db, principal.userId, principal.sessionId, 'game.config.manage');
    await db.insert(appSettings).values({ key: GAME_CONFIG_KEY, value: input, updatedBy: actor.user.id }).onConflictDoUpdate({ target: appSettings.key, set: { value: input, updatedBy: actor.user.id, updatedAt: new Date() } });
    await writeAudit(db, { correlationId: requestId, actorId: actor.user.id, action: 'game.config.updated', entityType: 'app_setting', entityId: null, after: input });
    return input;
  }

  /** Closes one month: the top three get a voucher. Idempotent (one prize per month and rank), so a restart or a manual call only fills what is missing. */
  async function closeMonth(month: string, requestId: string, actorId: string | null) {
    if (month < await firstGameMonthOf(db) || month >= currentMonth()) return { created: 0 };
    const cfg = await loadGameConfig(db);
    return db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'game-prize:' + month}))`);
      const [rule] = await tx.select().from(rewardRules).where(eq(rewardRules.code, GAME_RULE_CODE));
      if (!rule) throw new AppError(500, 'GAME_RULE_MISSING', 'Aturan hadiah game belum ada.');
      const [existing] = await tx.select({ total: count() }).from(gamePrizes).where(eq(gamePrizes.month, month));
      if ((existing?.total ?? 0) > 0) return { created: 0 };
      const winners = (await monthRanking(tx, month, true)).slice(0, 3);
      let created = 0;
      for (const [index, winner] of winners.entries()) {
        const amount = cfg.prizes[index]!;
        if (amount <= 0) continue;
        const expiresAt = new Date(Date.now() + cfg.claim_days * 86_400_000);
        const [reward] = await tx.insert(rewards).values({ customerId: winner.customerId, ruleId: rule.id, amount, expiresAt, ruleSnapshot: { code: GAME_RULE_CODE, month, rank: index + 1, score: winner.score } }).returning({ id: rewards.id });
        await tx.insert(gamePrizes).values({ month, rank: index + 1, customerId: winner.customerId, runId: winner.runId, score: winner.score, amount, rewardId: reward!.id });
        const [customer] = await tx.select({ phone: customers.whatsappNumber, name: customers.name }).from(customers).where(eq(customers.id, winner.customerId));
        if (customer) await enqueueMessage(tx, { kind: 'game_prize', recipient: customer.phone, channel: 'WHATSAPP', dedupeKey: 'game-prize-' + month + '-' + (index + 1), entityType: 'game_prize', entityId: winner.customerId, ttlHours: 72,
          body: 'Selamat ' + customer.name + '! Kamu juara ' + (index + 1) + ' Game Balap Motor Cak Ed bulan ' + monthLabel(month) + ' dengan skor ' + winner.score.toLocaleString('id-ID') + '. Hadiahmu voucher potongan ongkir ' + idr(amount) + ', klaim di menu Profil aplikasi Cak Ed dalam ' + cfg.claim_days + ' hari. Voucher dipakai otomatis di pesanan berikutnya.' });
        await writeAudit(tx, { correlationId: requestId, actorId, source: actorId ? 'human' : 'system', action: 'game.prize.created', entityType: 'game_prize', entityId: reward!.id, after: { month, rank: index + 1, customer_id: winner.customerId, amount, score: winner.score } });
        created += 1;
      }
      return { created };
    });
  }

  async function cancelPrize(principal: Principal, id: string, reason: string, requestId: string) {
    return db.transaction(async (tx) => {
      const actor = await authorize(tx, principal.userId, principal.sessionId, 'game.manage');
      const [prize] = await tx.select().from(gamePrizes).where(eq(gamePrizes.id, id)).for('update');
      if (!prize) throw new AppError(404, 'NOT_FOUND', 'Hadiah tidak ditemukan.');
      if (prize.status === 'CANCELLED') throw new AppError(409, 'ALREADY_CANCELLED', 'Hadiah ini sudah dibatalkan.');
      if (prize.rewardId) {
        const [reward] = await tx.select().from(rewards).where(eq(rewards.id, prize.rewardId)).for('update');
        if (reward?.status === 'REDEEMED') throw new AppError(409, 'PRIZE_ALREADY_USED', 'Voucher ini sudah dipakai di sebuah pesanan.');
        await tx.update(rewards).set({ status: 'EXPIRED' }).where(and(eq(rewards.id, prize.rewardId), isNotNull(rewards.id)));
      }
      await tx.update(gamePrizes).set({ status: 'CANCELLED', cancelReason: reason }).where(eq(gamePrizes.id, id));
      await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'game.prize.cancelled', entityType: 'game_prize', entityId: id, before: { status: prize.status }, after: { status: 'CANCELLED', reason } });
      return { id, status: 'CANCELLED' };
    });
  }

  return { state, startRun, finishRun, ranking, purchase, selectSkin, myPrizes, claimPrize, adminSummary, adminPrizes, adminRuns, setDisqualified, saveConfig, closeMonth, cancelPrize, loadConfig: () => loadGameConfig(db) };
}
export type GameService = ReturnType<typeof createGameService>;

/** Once an hour: closes the month that just ended (from 00:05 WIB on the 1st). Closing is idempotent. */
export function startGameScheduler(db: Database, service: GameService, log: { info: (message: string) => void; error: (message: string) => void }): () => void {
  let busy = false; let lastClosed = '';
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      const now = new Date();
      const wib = new Date(now.getTime() + 7 * 3_600_000);
      const previous = previousMonth(currentMonth());
      if (previous < await firstGameMonthOf(db)) lastClosed = previous;
      if (lastClosed !== previous && (wib.getUTCHours() > 0 || wib.getUTCMinutes() >= 5)) {
        const result = await service.closeMonth(previous, 'game-prize-' + previous, null);
        lastClosed = previous;
        if (result.created) log.info('Game prizes created for ' + previous + ': ' + result.created + ' winner(s).');
      }
    } catch (error) { log.error('Game month close failed: ' + (error instanceof Error ? error.message : 'unknown')); } finally { busy = false; }
  };
  const timer = setInterval(() => void tick(), 600_000);
  timer.unref();
  void tick();
  void db;
  return () => clearInterval(timer);
}
