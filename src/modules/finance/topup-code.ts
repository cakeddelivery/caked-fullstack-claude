import { randomInt } from 'node:crypto';
import { and, asc, desc, eq, gt, gte, inArray, isNull, lt, lte, ne, or, sql } from 'drizzle-orm';
import type { Transaction } from '../../db/client.js';
import { driverDeposits, driverTopupCodes } from '../../db/schema.js';
import { AppError } from '../../shared/errors.js';

/**
 * Kode unik top-up (Cak Ed, 29 Des 2026). Driver membayar nominal pilihan + kode 1-499, supaya setiap pembayaran mudah dicocokkan dengan mutasi
 * QRIS. Kode bukan biaya: seluruhnya masuk ke saldo. Kode dipesan sebelum driver membayar dan tidak berubah selama 24 jam untuk nominal yang sama,
 * karena driver berpindah ke aplikasi bank dan popup bisa tertutup.
 */
export const TOPUP_CODE_MAX = 499;
const HOLD_MS = 24 * 3_600_000;
/** Nominal yang dicoba-coba driver; pesanan terlama dilepas supaya satu driver tidak menghabiskan kode. */
const MAX_OPEN_CODES = 20;

type CodeRow = typeof driverTopupCodes.$inferSelect;
const codeView = (row: CodeRow) => ({ amount: row.baseAmount, unique_code: row.uniqueCode, total_amount: row.totalAmount, expires_at: row.expiresAt });

/** Pemesanan dan pemakaian kode harus bergantian, supaya dua driver tidak mendapat total yang sama. */
const lock = (tx: Transaction) => tx.execute(sql`select pg_advisory_xact_lock(hashtext('topup-code'))`);

/** Total yang tidak boleh dipakai: pesanan driver mana pun yang masih berlaku, top-up yang menunggu, dan top-up 24 jam terakhir. */
async function takenTotals(tx: Transaction, from: number, to: number, now: Date): Promise<Set<number>> {
  const held = await tx.select({ total: driverTopupCodes.totalAmount }).from(driverTopupCodes)
    .where(and(isNull(driverTopupCodes.usedAt), gt(driverTopupCodes.expiresAt, now), gte(driverTopupCodes.totalAmount, from), lte(driverTopupCodes.totalAmount, to)));
  const requested = sql<number>`coalesce(${driverDeposits.requestedAmount}, ${driverDeposits.amount})`;
  const sent = await tx.select({ total: requested }).from(driverDeposits)
    .where(and(or(eq(driverDeposits.status, 'PENDING_REVIEW'), gte(driverDeposits.submittedAt, new Date(now.getTime() - HOLD_MS))), gte(requested, from), lte(requested, to)));
  return new Set([...held, ...sent].map((row) => Number(row.total)));
}

export async function reserveTopupCode(tx: Transaction, driverId: string, amount: number, now = new Date()) {
  await lock(tx);
  const [current] = await tx.select().from(driverTopupCodes)
    .where(and(eq(driverTopupCodes.driverId, driverId), eq(driverTopupCodes.baseAmount, amount), isNull(driverTopupCodes.usedAt), gt(driverTopupCodes.expiresAt, now)))
    .orderBy(desc(driverTopupCodes.createdAt)).limit(1);
  if (current) return codeView(current);

  const taken = await takenTotals(tx, amount + 1, amount + TOPUP_CODE_MAX, now);
  const free = Array.from({ length: TOPUP_CODE_MAX }, (_, index) => index + 1).filter((code) => !taken.has(amount + code));
  if (!free.length) throw new AppError(409, 'TOPUP_CODE_UNAVAILABLE', 'Kode unik untuk nominal ini sedang habis. Pilih nominal lain.');

  const open = await tx.select({ id: driverTopupCodes.id }).from(driverTopupCodes)
    .where(and(eq(driverTopupCodes.driverId, driverId), isNull(driverTopupCodes.usedAt))).orderBy(asc(driverTopupCodes.createdAt));
  const surplus = open.slice(0, Math.max(0, open.length - MAX_OPEN_CODES + 1)).map((row) => row.id);
  if (surplus.length) await tx.delete(driverTopupCodes).where(inArray(driverTopupCodes.id, surplus));

  const code = free[randomInt(free.length)]!;
  const [created] = await tx.insert(driverTopupCodes).values({ driverId, baseAmount: amount, uniqueCode: code, totalAmount: amount + code, createdAt: now, expiresAt: new Date(now.getTime() + HOLD_MS) }).returning();
  return codeView(created!);
}

/**
 * Memakai kode yang dipesan driver ini dan mengembalikan nominal bayarnya. Kode yang lewat 24 jam tetap diterima selama totalnya belum dipakai
 * pengajuan lain, karena driver bisa saja sudah membayar.
 */
export async function spendTopupCode(tx: Transaction, driverId: string, amount: number, code: number, now = new Date()): Promise<number> {
  await lock(tx);
  const [row] = await tx.select().from(driverTopupCodes)
    .where(and(eq(driverTopupCodes.driverId, driverId), eq(driverTopupCodes.baseAmount, amount), eq(driverTopupCodes.uniqueCode, code), isNull(driverTopupCodes.usedAt)))
    .orderBy(desc(driverTopupCodes.createdAt)).limit(1);
  const expired = () => new AppError(409, 'TOPUP_CODE_EXPIRED', 'Kode unik sudah tidak berlaku. Kode baru sudah disiapkan. Bila Anda sudah membayar, kirim saja: Admin mencocokkan dengan uang yang masuk.');
  if (!row) throw expired();
  if (row.expiresAt <= now) {
    const [held] = await tx.select({ id: driverTopupCodes.id }).from(driverTopupCodes)
      .where(and(eq(driverTopupCodes.totalAmount, row.totalAmount), ne(driverTopupCodes.id, row.id), isNull(driverTopupCodes.usedAt), gt(driverTopupCodes.expiresAt, now))).limit(1);
    const [waiting] = await tx.select({ id: driverDeposits.id }).from(driverDeposits)
      .where(and(eq(driverDeposits.status, 'PENDING_REVIEW'), sql`coalesce(${driverDeposits.requestedAmount}, ${driverDeposits.amount}) = ${row.totalAmount}`)).limit(1);
    if (held || waiting) throw expired();
  }
  await tx.update(driverTopupCodes).set({ usedAt: now }).where(eq(driverTopupCodes.id, row.id));
  // Pesanan lama yang tidak pernah dipakai tidak perlu disimpan.
  await tx.delete(driverTopupCodes).where(and(eq(driverTopupCodes.driverId, driverId), isNull(driverTopupCodes.usedAt), lt(driverTopupCodes.expiresAt, new Date(now.getTime() - 7 * HOLD_MS))));
  return row.totalAmount;
}
