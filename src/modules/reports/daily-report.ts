import { and, count, desc, eq, gte, isNotNull, lt, sql, sum } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { drivers, orders, payments } from '../../db/schema.js';
import { enqueueMessage } from '../notifications/outbox.js';
import { businessDate, previousBusinessDate } from '../../shared/time.js';
import { orderOmsetSql } from '../finance/ledger.js';

/**
 * Daily report for the previous business day (WIB), sent at 05.00 (Owner, 6 Okt 2026). Numbers are computed here, from the
 * database; no model does any arithmetic. Two scopes: the operational report (no money internals) and the full report with
 * commission and payments, for Owner and Finance only. Recipients come from DAILY_REPORT_*_WHATSAPP (comma separated).
 */

export type DailyScope = 'OPERATIONAL' | 'FULL';

export type DailyReport = {
  date: string;
  total_orders: number;
  completed_orders: number;
  cancelled_orders: number;
  active_drivers: number;
  top_services: { code: string; orders: number }[];
  top_drivers: { driver_code: string; orders: number }[];
  omset?: number;
  commission?: number;
  payments_waiting_verification?: number;
};

const SERVICE_NAME: Record<string, string> = { ED_FOOD: 'Ed Food', ED_SHOP: 'Ed Shop', ED_SEND: 'Ed Send', ED_BIKE: 'Ed Bike', ED_CAR: 'Ed Car' };

/** WIB day boundaries as timestamps (Jakarta is UTC+7 all year). */
function dayBounds(date: string): { start: Date; end: Date } {
  const start = new Date(date + 'T00:00:00+07:00');
  return { start, end: new Date(start.getTime() + 24 * 60 * 60 * 1000) };
}

export async function buildDailyReport(db: Database, date: string): Promise<DailyReport> {
  const { start, end } = dayBounds(date);
  const [created] = await db.select({ total: count() }).from(orders).where(and(gte(orders.createdAt, start), lt(orders.createdAt, end)));
  const [cancelled] = await db.select({ total: count() }).from(orders).where(and(eq(orders.status, 'CANCELLED'), gte(orders.cancelledAt, start), lt(orders.cancelledAt, end)));
  const completedWhere = and(eq(orders.status, 'COMPLETED'), isNotNull(orders.completedAt), gte(orders.completedAt, start), lt(orders.completedAt, end));
  const [completed] = await db.select({ total: count(), omset: sql<string>`coalesce(sum(${orderOmsetSql}), 0)::bigint`, commission: sum(orders.commissionAmount) }).from(orders).where(completedWhere);
  const serviceRows = await db.select({ code: sql<string>`${orders.pricingSnapshot}->'service'->>'code'`, total: count() }).from(orders).where(completedWhere)
    .groupBy(sql`${orders.pricingSnapshot}->'service'->>'code'`).orderBy(desc(count())).limit(3);
  const driverRows = await db.select({ driver_code: drivers.driverCode, total: count() }).from(orders)
    .innerJoin(drivers, eq(drivers.id, orders.assignedDriverId)).where(completedWhere)
    .groupBy(drivers.driverCode).orderBy(desc(count()), drivers.driverCode).limit(3);
  const [activeDrivers] = await db.select({ total: sql<number>`count(distinct ${orders.assignedDriverId})::int` }).from(orders).where(completedWhere);
  const [waiting] = await db.select({ total: count() }).from(payments).where(eq(payments.status, 'SUBMITTED'));

  return {
    date,
    total_orders: created?.total ?? 0,
    completed_orders: completed?.total ?? 0,
    cancelled_orders: cancelled?.total ?? 0,
    active_drivers: activeDrivers?.total ?? 0,
    top_services: serviceRows.map((row) => ({ code: row.code ?? 'LAINNYA', orders: row.total })),
    top_drivers: driverRows.map((row) => ({ driver_code: row.driver_code, orders: row.total })),
    omset: Number(completed?.omset ?? 0),
    commission: Number(completed?.commission ?? 0),
    payments_waiting_verification: waiting?.total ?? 0,
  };
}

const rupiah = (value: number): string => 'Rp' + Math.round(value).toLocaleString('id-ID');

/** The text is built from the numbers only. The operational scope never mentions money. */
export function formatDailyReport(report: DailyReport, scope: DailyScope, businessName: string): string {
  const lines = [
    'Laporan harian ' + businessName + ' — ' + report.date,
    '',
    'Total order: ' + report.total_orders,
    'Order selesai: ' + report.completed_orders,
    'Order dibatalkan: ' + report.cancelled_orders,
    'Driver aktif: ' + report.active_drivers,
    report.top_services.length ? 'Layanan terlaris: ' + report.top_services.map((item) => (SERVICE_NAME[item.code] ?? item.code) + ' (' + item.orders + ')').join(', ') : 'Layanan terlaris: —',
    report.top_drivers.length ? 'Driver paling aktif: ' + report.top_drivers.map((item) => item.driver_code + ' (' + item.orders + ')').join(', ') : 'Driver paling aktif: —',
  ];
  if (scope === 'FULL') {
    lines.push('', 'Omset (ongkir + charge): ' + rupiah(report.omset ?? 0), 'Komisi: ' + rupiah(report.commission ?? 0), 'Pembayaran menunggu verifikasi: ' + (report.payments_waiting_verification ?? 0));
  }
  return lines.join('\n');
}

/** Queues one message per recipient and scope. The dedupe key makes a second run for the same day a no-op. */
export async function queueDailyReport(db: Database, date: string, recipients: { scope: DailyScope; phones: string[] }[], businessName: string): Promise<number> {
  const report = await buildDailyReport(db, date);
  let queued = 0;
  for (const group of recipients) {
    const body = formatDailyReport(report, group.scope, businessName);
    for (const phone of group.phones) {
      const added = await enqueueMessage(db, {
        kind: 'DAILY_REPORT', recipient: phone, body, dedupeKey: 'daily-report:' + date + ':' + group.scope + ':' + phone,
        entityType: 'daily_report', ttlHours: 24,
      });
      if (added) queued += 1;
    }
  }
  return queued;
}

/** Runs every minute; at 05.00 WIB it queues yesterday's report once (and catches up after a restart). */
export function startDailyReportScheduler(db: Database, recipients: { scope: DailyScope; phones: string[] }[], businessName: string, log: { info: (message: string) => void; error: (message: string) => void }): () => void {
  if (!recipients.some((group) => group.phones.length)) return () => undefined;
  let busy = false;
  // The dedupe key already stops a second send; this guard only avoids rebuilding the report every minute after 05.00.
  let doneFor = '';
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      const now = new Date();
      const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jakarta', hour: '2-digit', hour12: false }).format(now));
      if (hour < 5) return;
      const yesterday = previousBusinessDate(businessDate(now));
      if (doneFor === yesterday) return;
      const queued = await queueDailyReport(db, yesterday, recipients, businessName);
      doneFor = yesterday;
      if (queued > 0) log.info('Daily report queued for ' + yesterday + ': ' + queued + ' message(s).');
    } catch (error) {
      log.error('Daily report failed: ' + (error instanceof Error ? error.message : 'unknown'));
    } finally { busy = false; }
  };
  const timer = setInterval(() => void tick(), 60_000);
  timer.unref();
  return () => clearInterval(timer);
}

export const parseRecipients = (value: string | undefined): string[] => (value ?? '').split(',').map((item) => item.trim()).filter(Boolean);
