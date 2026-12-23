import { and, eq, gte, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { FileStorage } from '../../adapters/storage.js';
import type { Database, Transaction } from '../../db/client.js';
import { cancelReasons, fileAssets, orders, staffAttendance, staffShiftComplaints, staffShiftReports } from '../../db/schema.js';
import { decodeImageDataUrl } from '../../shared/images.js';
import { businessDate } from '../../shared/time.js';

/** The end-of-shift report itself, shared by HP Cak Ed (duty-phone.ts) and by Absen Pulang (attendance.ts). */

/** Cancel causes an Admin Ops can pick in the end-of-shift report (Cak Ed, 15 Nov 2026). */
export const SHIFT_CANCEL_REASONS = ['BREAK_JUMAT', 'TIBA_TIBA', 'CUSTOMER_BATAL', 'DRIVER_TIDAK_ADA', 'LAINNYA'] as const;
const complaintInput = z.object({
  reason: z.string().trim().min(3).max(500),
  customer_id: z.string().uuid().optional(),
  driver_id: z.string().uuid().optional(),
  evidence: z.string().min(64).max(1_400_000),
}).strict();
export const shiftReportSchema = z.object({
  rejected_order_count: z.number().int().min(0).max(1000).default(0),
  pending_order_count: z.number().int().min(0).max(1000).default(0),
  saved_contact_count: z.number().int().min(0).max(1000),
  cancels: z.array(z.object({ reason: z.enum(SHIFT_CANCEL_REASONS), count: z.number().int().min(1).max(1000) }).strict()).max(SHIFT_CANCEL_REASONS.length)
    .refine((items) => new Set(items.map((item) => item.reason)).size === items.length, 'Alasan cancel tidak boleh dobel.').default([]),
  complaints: z.array(complaintInput).max(20).default([]),
}).strict();
export type ShiftReportInput = z.infer<typeof shiftReportSchema>;

export const complaintView = (row: typeof staffShiftComplaints.$inferSelect & { customer_name?: string | null; driver_name?: string | null }) => ({
  id: row.id, reason: row.reason, customer_id: row.customerId, customer_name: row.customer_name ?? null, driver_id: row.driverId, driver_name: row.driver_name ?? null,
  evidence_file_id: row.evidenceAssetId, resolution_file_id: row.resolutionAssetId, status: row.status, resolved_at: row.resolvedAt,
});
export const reportView = (row: typeof staffShiftReports.$inferSelect, complaints: ReturnType<typeof complaintView>[], extra?: { user_id?: string; display_name?: string | null }) => ({
  id: row.id, business_date: row.businessDate, rejected_order_count: row.rejectedOrderCount, pending_order_count: row.pendingOrderCount,
  saved_contact_count: row.savedContactCount,
  cancels: row.cancelItems.length ? row.cancelItems : [...(row.cancelBreakCount > 0 ? [{ reason: 'BREAK_JUMAT', count: row.cancelBreakCount }] : []), ...(row.cancelSuddenCount > 0 ? [{ reason: 'TIBA_TIBA', count: row.cancelSuddenCount }] : [])], shift_started_at: row.shiftStartedAt, submitted_at: row.submittedAt,
  complaints, ...(extra ?? {}),
});

/** The web half of the end-of-shift report (Cak Ed, 13 Nov 2026): orders finished and cancelled (by reason) since this
 * Admin Ops checked in. The WhatsApp-only items (contacts saved, break/sudden cancels, pending) stay manual input. */
export async function shiftSummaryFor(db: Database, userId: string, displayName: string) {
  const [checkIn] = await db.select().from(staffAttendance).where(and(eq(staffAttendance.userId, userId), eq(staffAttendance.businessDate, businessDate()), eq(staffAttendance.attendanceType, 'CHECK_IN')));
  const since = checkIn?.occurredAt ?? new Date(Date.now() - 8 * 3_600_000);
  const [done] = await db.select({ total: sql<number>`count(*)::int` }).from(orders).where(and(eq(orders.status, 'COMPLETED'), gte(orders.completedAt, since)));
  const cancelled = await db.select({ code: orders.cancellationReasonCode, label: cancelReasons.label, total: sql<number>`count(*)::int` }).from(orders)
    .leftJoin(cancelReasons, eq(cancelReasons.code, orders.cancellationReasonCode)).where(and(eq(orders.status, 'CANCELLED'), gte(orders.cancelledAt, since))).groupBy(orders.cancellationReasonCode, cancelReasons.label);
  return {
    display_name: displayName, shift_started_at: since, completed_order_count: done?.total ?? 0,
    cancelled_by_reason: cancelled.map((row) => ({ code: row.code, label: row.label ?? row.code ?? 'Tanpa alasan', total: row.total })),
  };
}

/** Uploaded concurrently, before the transaction opens (perf audit, 13 Okt 2026): previously one R2 PUT per complaint, inside the transaction. */
export async function storeComplaintEvidence(storage: FileStorage, complaints: ShiftReportInput['complaints']) {
  const decoded = complaints.map((item) => ({ item, image: decodeImageDataUrl(item.evidence, 'bukti komplain') }));
  return Promise.all(decoded.map(async ({ item, image }) => ({ item, image, stored: await storage.put(image.bytes, image.extension, 'shift-complaints') })));
}

/** Writes today's report of `userId` with its complaint tickets. */
export async function insertShiftReport(tx: Transaction, entry: { userId: string; shiftStartedAt: Date | null; input: ShiftReportInput; evidence: Awaited<ReturnType<typeof storeComplaintEvidence>> }) {
  const { userId, input } = entry;
  const [report] = await tx.insert(staffShiftReports).values({ userId, businessDate: businessDate(), rejectedOrderCount: input.rejected_order_count, pendingOrderCount: input.pending_order_count, savedContactCount: input.saved_contact_count, cancelItems: input.cancels, shiftStartedAt: entry.shiftStartedAt }).returning();
  const complaints = [];
  for (const { item, image, stored } of entry.evidence) {
    const [evidenceAsset] = await tx.insert(fileAssets).values({ objectKey: stored.objectKey, mimeType: image.mimeType, sizeBytes: stored.sizeBytes, checksum: stored.checksum, ownerType: 'STAFF_SHIFT_COMPLAINT', ownerId: report!.id, uploadedBy: userId }).returning({ id: fileAssets.id });
    const [complaint] = await tx.insert(staffShiftComplaints).values({ shiftReportId: report!.id, reason: item.reason, customerId: item.customer_id ?? null, driverId: item.driver_id ?? null, evidenceAssetId: evidenceAsset!.id }).returning();
    complaints.push(complaint!);
  }
  return reportView(report!, complaints.map((row) => complaintView(row)));
}
