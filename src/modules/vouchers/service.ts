// Voucher Potongan Ongkir (Cak Ed, 20 Des 2026). One engine, two kinds of code: a PERSONAL code (6 characters, one person, once) and a
// PUBLIC promo code (chosen by the admin, many people, once per account, with a total quota). Saving a code turns it into a row in
// `rewards` (rule VOUCHER_ONGKIR, status CLAIMED), so the existing reward flow takes it off the ongkir of the next order automatically.
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Database, Transaction } from '../../db/client.js';
import { customers, orders, permissions, rewardRules, rewards, rolePermissions, userRoles, voucherBatches, vouchers } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { normalizeWhatsapp } from '../../shared/security.js';
import type { Principal } from '../auth/service.js';
import { authorize } from '../rbac/policy.js';
import { FINANCE_DAILY_LIMIT, VOUCHER_RULE_CODE, VOUCHER_SERVICES, expiryOf, generateCode, normalizeCode, publicCodeSchema } from './codes.js';

type Store = Database | Transaction;
const idr = (value: number): string => 'Rp' + value.toLocaleString('id-ID');
const dateFromIso = z.string().datetime({ offset: true }).transform((value) => new Date(value));

const batchBase = {
  name: z.string().trim().min(3).max(80),
  amount: z.number().int().min(1000).max(1_000_000),
  /** Days after the customer saves the voucher; and/or a fixed end date. At least one of them. */
  validity_days: z.number().int().min(1).max(365).nullable().optional(),
  valid_until: dateFromIso.nullable().optional(),
  claim_until: dateFromIso.nullable().optional(),
  /** Null or empty = every service. */
  service_codes: z.array(z.enum(VOUCHER_SERVICES)).max(VOUCHER_SERVICES.length).nullable().optional(),
};
export const createBatchSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('PERSONAL'), ...batchBase,
    /** Either a number of anonymous cards, or a list of named recipients (WhatsApp optional, but then only that number can save it). */
    quota: z.number().int().min(1).max(500).optional(),
    recipients: z.array(z.object({ name: z.string().trim().min(1).max(80), whatsapp: z.string().trim().max(20).optional() }).strict()).min(1).max(500).optional(),
  }).strict(),
  z.object({
    kind: z.literal('PUBLIC'), ...batchBase,
    public_code: publicCodeSchema,
    quota: z.number().int().min(1).max(5000),
    audience: z.enum(['ALL', 'NEW_CUSTOMER']).default('ALL'),
  }).strict(),
]).superRefine((value, ctx) => {
  if (!value.validity_days && !value.valid_until) ctx.addIssue({ code: 'custom', message: 'Isi masa berlaku: jumlah hari atau tanggal akhir.', path: ['validity_days'] });
  if (value.valid_until && value.valid_until.getTime() <= Date.now()) ctx.addIssue({ code: 'custom', message: 'Tanggal akhir sudah lewat.', path: ['valid_until'] });
  if (value.kind === 'PERSONAL' && !value.quota && !value.recipients) ctx.addIssue({ code: 'custom', message: 'Isi jumlah kartu atau daftar penerima.', path: ['quota'] });
});
export type CreateBatchInput = z.infer<typeof createBatchSchema>;

type Batch = typeof voucherBatches.$inferSelect;

export function createVoucherService(db: Database) {
  async function ruleId(store: Store): Promise<string> {
    const [rule] = await store.select({ id: rewardRules.id }).from(rewardRules).where(eq(rewardRules.code, VOUCHER_RULE_CODE));
    if (!rule) throw new AppError(500, 'VOUCHER_RULE_MISSING', 'Aturan voucher belum tersedia.');
    return rule.id;
  }

  /** The state a customer sees for a saved voucher. */
  function stateOf(reward: { status: string; expiresAt: Date | null }): 'READY' | 'USED' | 'EXPIRED' {
    if (reward.status === 'REDEEMED') return 'USED';
    if (reward.status === 'EXPIRED' || (reward.expiresAt && reward.expiresAt <= new Date())) return 'EXPIRED';
    return 'READY';
  }

  const batchView = (batch: Batch) => ({
    id: batch.id, name: batch.name, kind: batch.kind, amount: batch.amount, validity_days: batch.validityDays, valid_until: batch.validUntil, claim_until: batch.claimUntil,
    service_codes: batch.serviceCodes ?? null, quota: batch.quota, public_code: batch.publicCode, audience: batch.audience, status: batch.status, total_cap_amount: batch.totalCapAmount,
    decision_note: batch.decisionNote, decided_at: batch.decidedAt, created_at: batch.createdAt,
  });

  /**
   * What Finance activated by itself today (WIB), over every Finance account together, so splitting a batch does not get past the limit (Cak Ed, 22 Des 2026).
   * Batches of an Owner, or approved by one, are not Finance's own; a batch that was switched off still counts, because its saved vouchers keep working.
   */
  async function financeUsedToday(store: Database | Transaction): Promise<number> {
    const [row] = await store.select({ total: sql<number>`coalesce(sum(${voucherBatches.totalCapAmount}), 0)::int` }).from(voucherBatches).where(and(
      sql`(${voucherBatches.createdAt} at time zone 'Asia/Jakarta')::date = (now() at time zone 'Asia/Jakarta')::date`, inArray(voucherBatches.status, ['ACTIVE', 'DISABLED']), isNull(voucherBatches.decidedBy),
      sql`not exists (select 1 from ${userRoles} join ${rolePermissions} on ${rolePermissions.roleId} = ${userRoles.roleId} join ${permissions} on ${permissions.id} = ${rolePermissions.permissionId}
        where ${userRoles.userId} = ${voucherBatches.createdBy} and ${userRoles.status} = 'ACTIVE' and ${userRoles.deletedAt} is null and ${permissions.code} = 'vouchers.approve')`));
    return row?.total ?? 0;
  }

  async function createBatch(principal: Principal, input: CreateBatchInput, requestId: string) {
    return db.transaction(async (tx) => {
      const actor = await authorize(tx, principal.userId, principal.sessionId, 'vouchers.manage');
      const count = input.kind === 'PERSONAL' ? (input.recipients?.length ?? input.quota ?? 0) : input.quota;
      const cap = input.amount * count;
      const isOwner = actor.permissionKeys.includes('vouchers.approve');
      if (!isOwner) await tx.execute(sql`select pg_advisory_xact_lock(hashtext('voucher:finance-daily-limit'))`);
      const status = !isOwner && await financeUsedToday(tx) + cap > FINANCE_DAILY_LIMIT ? 'PENDING_APPROVAL' : 'ACTIVE';
      const publicCode = input.kind === 'PUBLIC' ? input.public_code : null;
      if (publicCode) {
        const [clash] = await tx.select({ id: vouchers.id }).from(vouchers).where(eq(vouchers.code, publicCode)).limit(1);
        if (clash) throw new AppError(409, 'VOUCHER_CODE_TAKEN', 'Kode promo itu sudah dipakai sebagai kode pribadi. Pilih kode lain.');
        const [taken] = await tx.select({ id: voucherBatches.id }).from(voucherBatches).where(sql`upper(${voucherBatches.publicCode}) = ${publicCode}`).limit(1);
        if (taken) throw new AppError(409, 'VOUCHER_CODE_TAKEN', 'Kode promo itu sudah ada. Pilih kode lain.');
      }
      const [batch] = await tx.insert(voucherBatches).values({
        name: input.name, kind: input.kind, amount: input.amount,
        validityDays: input.validity_days ?? null, validUntil: input.valid_until ?? null, claimUntil: input.claim_until ?? null,
        serviceCodes: input.service_codes && input.service_codes.length ? [...input.service_codes] : null,
        quota: count, publicCode, audience: input.kind === 'PUBLIC' ? input.audience : 'ALL', status, totalCapAmount: cap, createdBy: actor.user.id,
      }).returning();
      if (!batch) throw new AppError(500, 'VOUCHER_BATCH_FAILED', 'Batch voucher gagal dibuat.');
      if (input.kind === 'PERSONAL') {
        const people = input.recipients ?? Array.from({ length: count }, () => null);
        const issued: { code: string; recipient: { name: string; whatsapp?: string | undefined } | null }[] = [];
        let pending = people.map((recipient) => ({ recipient }));
        for (let attempt = 0; pending.length > 0 && attempt < 8; attempt += 1) {
          const used = new Set(issued.map((row) => row.code));
          const candidates = pending.map((row) => { let code = generateCode(); while (used.has(code)) code = generateCode(); used.add(code); return { ...row, code }; });
          const codes = candidates.map((row) => row.code);
          const taken = new Set((await tx.select({ code: vouchers.code }).from(vouchers).where(inArray(vouchers.code, codes))).map((row) => row.code));
          const promo = new Set((await tx.select({ code: voucherBatches.publicCode }).from(voucherBatches).where(inArray(sql`upper(${voucherBatches.publicCode})`, codes))).map((row) => row.code?.toUpperCase()));
          const free = candidates.filter((row) => !taken.has(row.code) && !promo.has(row.code));
          for (const row of free) issued.push({ code: row.code, recipient: row.recipient });
          pending = candidates.filter((row) => taken.has(row.code) || promo.has(row.code)).map((row) => ({ recipient: row.recipient }));
        }
        if (pending.length > 0) throw new AppError(500, 'VOUCHER_CODE_FAILED', 'Kode unik gagal dibuat. Coba lagi.');
        await tx.insert(vouchers).values(issued.map((row) => ({
          batchId: batch.id, code: row.code, recipientName: row.recipient?.name ?? null,
          recipientWhatsapp: row.recipient?.whatsapp ? normalizeWhatsapp(row.recipient.whatsapp) : null,
        })));
      }
      await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'voucher.batch.created', entityType: 'voucher_batch', entityId: batch.id, after: { name: batch.name, kind: batch.kind, amount: batch.amount, quota: count, total_cap_amount: cap, status } });
      return { ...batchView(batch), needs_owner_approval: status === 'PENDING_APPROVAL' };
    });
  }

  async function decideBatch(principal: Principal, batchId: string, decision: 'APPROVE' | 'REJECT', note: string | null, requestId: string) {
    return db.transaction(async (tx) => {
      const actor = await authorize(tx, principal.userId, principal.sessionId, 'vouchers.approve');
      const [batch] = await tx.select().from(voucherBatches).where(eq(voucherBatches.id, batchId)).for('update');
      if (!batch) throw new AppError(404, 'NOT_FOUND', 'Batch voucher tidak ditemukan.');
      if (batch.status !== 'PENDING_APPROVAL') throw new AppError(409, 'VOUCHER_BATCH_NOT_PENDING', 'Batch ini tidak sedang menunggu persetujuan.');
      const status = decision === 'APPROVE' ? 'ACTIVE' : 'REJECTED';
      await tx.update(voucherBatches).set({ status, decidedBy: actor.user.id, decidedAt: new Date(), decisionNote: note, updatedAt: new Date() }).where(eq(voucherBatches.id, batchId));
      await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: decision === 'APPROVE' ? 'voucher.batch.approved' : 'voucher.batch.rejected', entityType: 'voucher_batch', entityId: batchId, before: { status: batch.status }, after: { status, note } });
      return { id: batchId, status };
    });
  }

  /** Stops (or resumes) a batch. Vouchers already saved by customers keep working; only new saving is blocked. */
  async function setBatchEnabled(principal: Principal, batchId: string, enabled: boolean, requestId: string) {
    return db.transaction(async (tx) => {
      const actor = await authorize(tx, principal.userId, principal.sessionId, 'vouchers.manage');
      const [batch] = await tx.select().from(voucherBatches).where(eq(voucherBatches.id, batchId)).for('update');
      if (!batch) throw new AppError(404, 'NOT_FOUND', 'Batch voucher tidak ditemukan.');
      if (batch.status !== 'ACTIVE' && batch.status !== 'DISABLED') throw new AppError(409, 'VOUCHER_BATCH_NOT_SWITCHABLE', 'Batch ini belum disetujui, jadi belum bisa dinyalakan atau dimatikan.');
      const status = enabled ? 'ACTIVE' : 'DISABLED';
      if (batch.status === status) return { id: batchId, status };
      await tx.update(voucherBatches).set({ status, updatedAt: new Date() }).where(eq(voucherBatches.id, batchId));
      await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: enabled ? 'voucher.batch.enabled' : 'voucher.batch.disabled', entityType: 'voucher_batch', entityId: batchId, before: { status: batch.status }, after: { status } });
      return { id: batchId, status };
    });
  }

  async function listBatches(principal: Principal) {
    const actor = await authorize(db, principal.userId, principal.sessionId, 'vouchers.manage');
    const batches = await db.select().from(voucherBatches).orderBy(desc(voucherBatches.createdAt)).limit(200);
    const stats = await db.execute<{ batch_id: string; issued: string; saved: string; used: string; expired: string }>(sql`
      select v.batch_id, count(*)::text as issued, count(v.claimed_by)::text as saved,
        count(*) filter (where r.status = 'REDEEMED')::text as used,
        count(*) filter (where r.status <> 'REDEEMED' and (r.status = 'EXPIRED' or r.expires_at <= now()))::text as expired
      from ${vouchers} v left join ${rewards} r on r.id = v.reward_id group by v.batch_id`);
    const byBatch = new Map(stats.map((row) => [row.batch_id, row]));
    return {
      can_approve: actor.permissionKeys.includes('vouchers.approve'), finance_limit: FINANCE_DAILY_LIMIT, finance_used_today: await financeUsedToday(db),
      items: batches.map((batch) => {
        const row = byBatch.get(batch.id);
        const saved = Number(row?.saved ?? 0); const used = Number(row?.used ?? 0);
        return { ...batchView(batch), codes_issued: batch.kind === 'PERSONAL' ? Number(row?.issued ?? 0) : null, saved, used, expired: Number(row?.expired ?? 0), used_amount: used * batch.amount };
      }),
    };
  }

  async function listCodes(principal: Principal, batchId: string) {
    await authorize(db, principal.userId, principal.sessionId, 'vouchers.manage');
    const [batch] = await db.select().from(voucherBatches).where(eq(voucherBatches.id, batchId));
    if (!batch) throw new AppError(404, 'NOT_FOUND', 'Batch voucher tidak ditemukan.');
    const rows = await db.select({ id: vouchers.id, code: vouchers.code, name: vouchers.recipientName, whatsapp: vouchers.recipientWhatsapp, status: vouchers.status, claimedAt: vouchers.claimedAt, customer: customers.name, rewardStatus: rewards.status, expiresAt: rewards.expiresAt })
      .from(vouchers).leftJoin(customers, eq(customers.id, vouchers.claimedBy)).leftJoin(rewards, eq(rewards.id, vouchers.rewardId))
      .where(eq(vouchers.batchId, batchId)).orderBy(asc(vouchers.createdAt), asc(vouchers.code)).limit(5000);
    return {
      batch: batchView(batch),
      items: rows.map((row) => ({ id: row.id, code: row.code, recipient_name: row.name, recipient_whatsapp: row.whatsapp, status: row.status, claimed_at: row.claimedAt, customer_name: row.customer, state: row.rewardStatus ? stateOf({ status: row.rewardStatus, expiresAt: row.expiresAt }) : null, expires_at: row.expiresAt })),
    };
  }

  /** What a link or QR shows before anyone signs in: the amount and the rules, never a name or a number. */
  async function preview(rawCode: string) {
    const code = normalizeCode(rawCode);
    const found = await locate(db, code, false);
    if (!found) throw new AppError(404, 'VOUCHER_NOT_FOUND', 'Kode voucher tidak ditemukan.');
    const { batch, voucher } = found;
    let problem: string | null = null;
    try { await check(db, batch, voucher, null); } catch (error) { if (error instanceof AppError && error.statusCode < 500) problem = error.message; else throw error; }
    return { code: voucher?.code ?? batch.publicCode, name: batch.name, amount: batch.amount, service_codes: batch.serviceCodes ?? null, validity_days: batch.validityDays, valid_until: batch.validUntil, claim_until: batch.claimUntil, usable: problem === null, problem };
  }

  async function locate(store: Store, code: string, lock: boolean) {
    if (code.length < 4) return null;
    const personal = store.select().from(vouchers).where(eq(vouchers.code, code));
    const [voucher] = await (lock ? personal.for('update') : personal);
    if (voucher) {
      const q = store.select().from(voucherBatches).where(eq(voucherBatches.id, voucher.batchId));
      const [batch] = await (lock ? q.for('update') : q);
      return batch ? { batch, voucher } : null;
    }
    const promo = store.select().from(voucherBatches).where(sql`upper(${voucherBatches.publicCode}) = ${code}`);
    const [batch] = await (lock ? promo.for('update') : promo);
    return batch ? { batch, voucher: null } : null;
  }

  /** Every reason a code cannot be saved (customerId null = only the rules that do not depend on the customer). */
  async function check(store: Store, batch: Batch, voucher: typeof vouchers.$inferSelect | null, customerId: string | null) {
    const now = new Date();
    if (batch.status === 'PENDING_APPROVAL') throw new AppError(409, 'VOUCHER_PENDING', 'Voucher ini belum aktif.');
    if (batch.status !== 'ACTIVE') throw new AppError(409, 'VOUCHER_DISABLED', 'Voucher ini sudah tidak berlaku.');
    if ((batch.claimUntil && batch.claimUntil <= now) || (batch.validUntil && batch.validUntil <= now)) throw new AppError(409, 'VOUCHER_EXPIRED', 'Masa berlaku voucher ini sudah habis.');
    if (voucher) {
      if (voucher.status === 'DISABLED') throw new AppError(409, 'VOUCHER_DISABLED', 'Voucher ini sudah tidak berlaku.');
      if (voucher.status === 'CLAIMED' && voucher.claimedBy !== customerId) throw new AppError(409, 'VOUCHER_ALREADY_USED', 'Kode voucher ini sudah dipakai.');
      if (voucher.status === 'CLAIMED') throw new AppError(409, 'VOUCHER_ALREADY_SAVED', 'Voucher ini sudah tersimpan di akun Anda.');
    } else {
      const [taken] = await store.select({ total: sql<string>`count(*)::text` }).from(vouchers).where(eq(vouchers.batchId, batch.id));
      if (Number(taken?.total ?? 0) >= batch.quota) throw new AppError(409, 'VOUCHER_QUOTA_FULL', 'Kuota voucher ini sudah habis.');
    }
  }

  /** Saves a code into the signed-in customer's account. A guest cannot save one: the voucher is for a registered account. */
  async function claim(principal: Principal, rawCode: string, requestId: string) {
    if (!principal.customerId || principal.guest) throw new AppError(403, 'REGISTRATION_REQUIRED', 'Masuk atau daftar dulu untuk menyimpan voucher.');
    const customerId = principal.customerId;
    const code = normalizeCode(rawCode);
    return db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'reward:' + customerId}))`);
      const found = await locate(tx, code, true);
      if (!found) throw new AppError(404, 'VOUCHER_NOT_FOUND', 'Kode voucher tidak ditemukan. Periksa lagi kodenya.');
      const { batch, voucher } = found;
      await check(tx, batch, voucher, customerId);
      const [customer] = await tx.select({ whatsapp: customers.whatsappNumber }).from(customers).where(and(eq(customers.id, customerId), isNull(customers.deletedAt)));
      if (!customer) throw new AppError(403, 'FORBIDDEN', 'Akun pelanggan tidak ditemukan.');
      if (voucher?.recipientWhatsapp && voucher.recipientWhatsapp !== customer.whatsapp) throw new AppError(403, 'VOUCHER_FOR_OTHER_NUMBER', 'Voucher ini ditujukan untuk nomor WhatsApp lain.');
      if (!voucher) {
        const [mine] = await tx.select({ id: vouchers.id }).from(vouchers).where(and(eq(vouchers.batchId, batch.id), eq(vouchers.claimedBy, customerId))).limit(1);
        if (mine) throw new AppError(409, 'VOUCHER_ALREADY_SAVED', 'Anda sudah pernah menyimpan voucher promo ini.');
        if (batch.audience === 'NEW_CUSTOMER') {
          const [placed] = await tx.select({ id: orders.id }).from(orders).where(and(eq(orders.customerId, customerId), sql`${orders.status} <> 'CANCELLED'`)).limit(1);
          if (placed) throw new AppError(409, 'VOUCHER_NEW_CUSTOMER_ONLY', 'Voucher promo ini khusus pelanggan baru yang belum pernah memesan.');
        }
      }
      const now = new Date();
      const expiresAt = expiryOf(batch, now);
      const [reward] = await tx.insert(rewards).values({
        customerId, ruleId: await ruleId(tx), amount: batch.amount, status: 'CLAIMED', earnedAt: now, claimedAt: now, expiresAt,
        ruleSnapshot: { code: VOUCHER_RULE_CODE, name: batch.name, batch_id: batch.id, service_codes: batch.serviceCodes ?? null },
      }).returning();
      if (!reward) throw new AppError(500, 'VOUCHER_CLAIM_FAILED', 'Voucher gagal disimpan.');
      let voucherId: string;
      if (voucher) {
        await tx.update(vouchers).set({ status: 'CLAIMED', claimedBy: customerId, claimedAt: now, rewardId: reward.id }).where(eq(vouchers.id, voucher.id));
        voucherId = voucher.id;
      } else {
        const [row] = await tx.insert(vouchers).values({ batchId: batch.id, status: 'CLAIMED', claimedBy: customerId, claimedAt: now, rewardId: reward.id }).returning({ id: vouchers.id });
        voucherId = row!.id;
      }
      await tx.update(rewards).set({ ruleSnapshot: { code: VOUCHER_RULE_CODE, name: batch.name, batch_id: batch.id, voucher_id: voucherId, service_codes: batch.serviceCodes ?? null } }).where(eq(rewards.id, reward.id));
      await writeAudit(tx, { correlationId: requestId, actorId: null, action: 'voucher.claimed', entityType: 'voucher', entityId: voucherId, after: { batch_id: batch.id, customer_id: customerId, reward_id: reward.id, amount: batch.amount, expires_at: expiresAt.toISOString() } });
      return { id: reward.id, name: batch.name, amount: batch.amount, expires_at: expiresAt, service_codes: batch.serviceCodes ?? null, message: 'Voucher ' + idr(batch.amount) + ' tersimpan dan akan dipakai otomatis pada pesanan berikutnya.' };
    });
  }

  /** The customer's own vouchers, newest first (the loyalty reward is not listed here). */
  async function myVouchers(customerId: string) {
    const rows = await db.select().from(rewards).where(and(eq(rewards.customerId, customerId), sql`${rewards.ruleId} in (select id from reward_rules where code = ${VOUCHER_RULE_CODE})`)).orderBy(desc(rewards.earnedAt)).limit(100);
    return rows.map((row) => {
      const snapshot = row.ruleSnapshot as { name?: string; service_codes?: string[] | null } | null;
      return { id: row.id, name: snapshot?.name ?? 'Voucher Potongan Ongkir', amount: row.amount, service_codes: snapshot?.service_codes ?? null, saved_at: row.claimedAt ?? row.earnedAt, expires_at: row.expiresAt, state: stateOf(row) };
    });
  }

  return { createBatch, decideBatch, setBatchEnabled, listBatches, listCodes, preview, claim, myVouchers };
}
export type VoucherService = ReturnType<typeof createVoucherService>;
