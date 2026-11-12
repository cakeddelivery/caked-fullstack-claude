import { and, eq, inArray, isNull, lte, sql } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { driverDocuments, drivers, notificationOutbox, users } from '../../db/schema.js';
import { businessDate } from '../../shared/time.js';
import { driverBase, queueAdminNotice, queueDriverNotice } from '../notifications/triggers.js';
import { OPERATIONAL_DRIVER_STATUSES } from './status.js';

/**
 * SIM and STNK expiry watch. The expiry dates are collected at registration and renewed through "Verifikasi Perubahan"
 * (driver_documents.expires_on, one row per driver and document type). This only warns and labels: it never blocks a driver.
 */
export const DOCUMENT_WARN_DAYS = 30;
export const DOCUMENT_URGENT_DAYS = 7;
export type DocumentType = 'SIM' | 'STNK';
export type DocumentTier = 'D30' | 'D7' | 'EXPIRED';
export type ExpiringDocument = { driverId: string; driverCode: string; name: string; docType: DocumentType; expiresOn: string; daysLeft: number; tier: DocumentTier };

const DAY_MS = 86_400_000;
export const DOCUMENT_LABEL: Record<DocumentType, string> = { SIM: 'SIM', STNK: 'STNK' };

/** Whole days from `today` to `expiresOn` (both YYYY-MM-DD); negative once the date has passed. */
export function daysUntil(expiresOn: string, today: string): number {
  return Math.round((Date.parse(expiresOn + 'T00:00:00Z') - Date.parse(today + 'T00:00:00Z')) / DAY_MS);
}

export function documentTier(daysLeft: number): DocumentTier | null {
  if (daysLeft < 0) return 'EXPIRED';
  if (daysLeft <= DOCUMENT_URGENT_DAYS) return 'D7';
  if (daysLeft <= DOCUMENT_WARN_DAYS) return 'D30';
  return null;
}

/** SIM/STNK of working (Aktif or Training, not deleted) drivers that expire within 30 days or have already expired. */
export async function findExpiringDocuments(db: Database, now: Date = new Date()): Promise<ExpiringDocument[]> {
  const today = businessDate(now);
  const horizon = businessDate(new Date(now.getTime() + DOCUMENT_WARN_DAYS * DAY_MS));
  const rows = await db.select({ driverId: drivers.id, driverCode: drivers.driverCode, name: users.displayName, docType: driverDocuments.docType, expiresOn: driverDocuments.expiresOn })
    .from(driverDocuments).innerJoin(drivers, eq(drivers.id, driverDocuments.driverId)).innerJoin(users, eq(users.id, drivers.userId))
    .where(and(isNull(drivers.deletedAt), inArray(drivers.status, [...OPERATIONAL_DRIVER_STATUSES]), inArray(driverDocuments.docType, ['SIM', 'STNK']), sql`${driverDocuments.expiresOn} is not null`, lte(driverDocuments.expiresOn, horizon)));
  return rows.flatMap((row) => {
    const daysLeft = daysUntil(row.expiresOn!, today);
    const tier = documentTier(daysLeft);
    return tier ? [{ driverId: row.driverId, driverCode: row.driverCode, name: row.name, docType: row.docType as DocumentType, expiresOn: row.expiresOn!, daysLeft, tier }] : [];
  }).sort((a, b) => a.daysLeft - b.daysLeft || a.driverCode.localeCompare(b.driverCode));
}

const remaining = (item: ExpiringDocument): string => item.daysLeft < 0 ? 'sudah kedaluwarsa' : item.daysLeft === 0 ? 'berakhir hari ini' : 'akan berakhir dalam ' + item.daysLeft + ' hari';

/**
 * Sends each driver one reminder per document and tier (30 days, 7 days, expired), keyed by the expiry date so a renewed document
 * starts a fresh cycle. Running it again the same day, or after a missed night, never repeats a message. When a 7-day or expired
 * reminder is new, one summary goes to the admins who review driver data.
 */
export async function sendDocumentExpiryReminders(db: Database, now: Date = new Date()): Promise<{ checked: number; reminded: number }> {
  const items = await findExpiringDocuments(db, now);
  let reminded = 0;
  const urgent: ExpiringDocument[] = [];
  const link = driverBase() + '/#/profil';
  for (const item of items) {
    const key = 'doc-expiry:' + item.driverId + ':' + item.docType + ':' + item.expiresOn + ':' + item.tier;
    const [sent] = await db.select({ id: notificationOutbox.id }).from(notificationOutbox).where(eq(notificationOutbox.dedupeKey, key)).limit(1);
    if (sent) continue;
    await queueDriverNotice(db, { driverId: item.driverId, template: 'DRIVER_DOCUMENT_EXPIRING', dedupeKey: key, entityType: 'driver', entityId: item.driverId,
      values: { dokumen: DOCUMENT_LABEL[item.docType], tanggal: item.expiresOn, sisa: remaining(item), link } });
    reminded += 1;
    if (item.tier !== 'D30') urgent.push(item);
  }
  if (urgent.length) {
    const date = businessDate(now);
    const list = urgent.slice(0, 15).map((item) => '- ' + item.name + ' (' + item.driverCode + '): ' + DOCUMENT_LABEL[item.docType] + ' ' + remaining(item)).join('\n') + (urgent.length > 15 ? '\n…dan ' + (urgent.length - 15) + ' lainnya' : '');
    await queueAdminNotice(db, { permission: 'drivers.changes.review', template: 'ADMIN_DRIVER_DOCUMENTS_EXPIRING', path: '/driver/risiko', pushTitle: 'SIM/STNK Driver', pushBody: urgent.length + ' dokumen driver segera atau sudah kedaluwarsa.',
      values: { jumlah: String(urgent.length), daftar: list }, dedupeKey: 'doc-expiry-admin:' + date, entityType: 'driver', entityId: urgent[0]!.driverId });
  }
  return { checked: items.length, reminded };
}
