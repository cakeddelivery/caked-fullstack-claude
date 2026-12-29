import { z } from 'zod';
import { pageQuery } from '../../shared/pagination.js';

const topupAmount = z.number().int().min(10_000).max(50_000_000);
export const topupCodeSchema = z.object({ amount: topupAmount }).strict();
export const depositSchema = z.object({
  /** Nominal pilihan driver, tanpa kode unik. */
  amount: topupAmount,
  /** Kode yang dipesan lewat POST /driver/deposits/code. Kosong hanya dari aplikasi versi lama yang belum dimuat ulang. */
  unique_code: z.number().int().min(1).max(499).optional(),
  /** Nominal yang terbaca di foto bukti; null = tidak terbaca, tidak dikirim = tidak diperiksa. */
  proof_amount: z.number().int().min(1).max(100_000_000).nullable().optional(),
  proof: z.string('Bukti transfer wajib diunggah.').trim().min(64, 'Bukti transfer wajib diunggah.').max(1_400_000),
  note: z.string().trim().max(300).optional(),
}).strict();

export const ledgerQuery = pageQuery.extend({ type: z.string().max(40).optional() });
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const allEntriesQuery = pageQuery.extend({ date_from: isoDate.optional(), date_to: isoDate.optional(), type: z.string().max(40).optional(), driver_id: z.string().uuid().optional() })
  .refine((value) => !value.date_from || !value.date_to || value.date_from <= value.date_to, { message: 'Tanggal awal harus sebelum atau sama dengan tanggal akhir.', path: ['date_to'] });
/** `date_from`/`date_to`: filter periode Top-up Saldo, menurut tanggal pengajuan (hari WIB). */
export const depositListQuery = pageQuery.extend({ status: z.enum(['PENDING_REVIEW', 'APPROVED', 'REJECTED']).optional(), driver_id: z.string().uuid().optional(), id: z.string().uuid().optional(), date_from: isoDate.optional(), date_to: isoDate.optional() })
  .refine((value) => !value.date_from || !value.date_to || value.date_from <= value.date_to, { message: 'Tanggal awal harus sebelum atau sama dengan tanggal akhir.', path: ['date_to'] });
export const depositReviewSchema = z.object({ decision: z.enum(['APPROVE', 'REJECT']), note: z.string().trim().max(300).optional(), channel: z.literal('QRIS').optional(),
  /** Uang yang benar-benar masuk menurut mutasi, bila berbeda dari yang diminta (Cak Ed, 29 Des 2026). */
  received_amount: z.number().int().min(1).max(60_000_000).optional() }).strict()
  .refine((value) => value.decision === 'APPROVE' || Boolean(value.note), { message: 'Alasan penolakan wajib diisi.', path: ['note'] })
  .refine((value) => value.decision === 'APPROVE' || value.received_amount === undefined, { message: 'Uang masuk hanya untuk top-up yang diverifikasi.', path: ['received_amount'] });
/**
 * Penyesuaian saldo driver wajib berjenis (audit B1, Owner 12 Nov 2026), so Laba Rugi knows what it was:
 * KOREKSI_POTONGAN gives back a fee charged by mistake (lowers revenue), DENDA charges a manual fine (revenue, must be
 * negative), BONUS is company money given to the driver (expense, must be positive), SALAH_CATAT fixes a wrong entry
 * and is neither revenue nor expense.
 */
export const ADJUSTMENT_KINDS = ['KOREKSI_POTONGAN', 'DENDA', 'BONUS', 'SALAH_CATAT'] as const;
export const adjustmentSchema = z.object({ amount: z.number().int().refine((value) => value !== 0 && Math.abs(value) <= 50_000_000), kind: z.enum(ADJUSTMENT_KINDS), reason: z.string().trim().min(5).max(300) }).strict()
  .refine((input) => !(input.kind === 'DENDA' && input.amount > 0) && !(input.kind === 'BONUS' && input.amount < 0), { message: 'Denda harus mengurangi saldo (negatif), bonus harus menambah saldo (positif).', path: ['amount'] });

export const closeOutSchema = z.object({ outcome: z.enum(['RESIGN', 'ABSENT']), note: z.string().trim().min(5).max(300) }).strict();

const feeBase = { amount: z.number().int().min(0).max(10_000_000), status: z.enum(['ACTIVE', 'INACTIVE']) };
export const feeRuleSchema = z.object({
  DAILY_DUES: z.object({ ...feeBase }).strict(),
  DAILY_PENALTY: z.object({ ...feeBase, min_orders: z.number().int().min(0).max(1000), min_delivery_total: z.number().int().min(0).max(100_000_000) }).strict(),
  BPJSTK_DAILY: z.object({ ...feeBase, monthly_cap: z.number().int().min(0).max(10_000_000) }).strict(),
  WEEKLY_ABSENCE_PENALTY: z.object({ ...feeBase }).strict(),
}).strict();

export const rewardLevelSchema = z.object({
  name: z.string().trim().min(2).max(60), min_orders: z.number().int().min(0).max(1000), min_delivery_total: z.number().int().min(0).max(100_000_000),
  reward_percent: z.number().min(0).max(100), status: z.enum(['ACTIVE', 'INACTIVE']),
}).strict().refine((value) => value.min_orders > 0 || value.min_delivery_total > 0, { message: 'Isi minimal salah satu target.', path: ['min_orders'] });

export const dailyCloseSchema = z.object({ business_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).strict();
export const weeklyCloseSchema = z.object({ week_start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).strict();
export const balanceListQuery = pageQuery.extend({ q: z.string().trim().max(80).optional(), negative_only: z.enum(['true', 'false']).optional() });

export const merchantAdjustmentSchema = z.object({ amount: z.number().int().refine((value) => value !== 0 && Math.abs(value) <= 50_000_000), note: z.string().trim().min(5).max(300) }).strict();
export const merchantBalanceListQuery = pageQuery.extend({ q: z.string().trim().max(80).optional() });
export const merchantSettlementRunSchema = z.object({ week_start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).strict();
