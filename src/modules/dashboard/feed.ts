import { and, desc, eq, gte, ilike, isNull, or, sql } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import {
  appSettings, cancelReasons, customers, driverApplications, driverChangeRequests, driverDeposits, driverLeaves, driverMonthlyRewards, driverRefundRequests, drivers, merchantApplications, merchantBannerSubmissions, merchants, orderMessages,
  orders, outletSubmissions, ratings, serviceTypes, staffApplications, transferClaims, users, voucherBatches,
} from '../../db/schema.js';
import { AppError } from '../../shared/errors.js';
import { phoneSearchDigits } from '../../shared/security.js';
import type { Principal } from '../auth/service.js';
import { LEAVE_REASON_LABEL, LEAVE_VERIFIER_ROLES } from '../finance/leaves.js';
import { accessContext } from '../rbac/policy.js';

type Source = 'DRIVER' | 'CUSTOMER' | 'MERCHANT' | 'SISTEM';
export type FeedItem = { id: string; source: Source; kind: string; title: string; body: string; at: Date; path: string };

const WINDOW_DAYS = 7;
const PER_SOURCE = 12;
const MAX_ITEMS = 40;
const rupiah = (value: number): string => 'Rp ' + value.toLocaleString('id-ID');
const snippet = (value: string): string => (value.length > 90 ? value.slice(0, 87) + '…' : value);
const like = (value: string) => '%' + value.replace(/[%_\\]/g, '') + '%';
const CANCEL_SOURCE: Record<string, { source: Source; label: string }> = { DRIVER: { source: 'DRIVER', label: 'driver' }, CUSTOMER: { source: 'CUSTOMER', label: 'pelanggan' }, MERCHANT: { source: 'MERCHANT', label: 'merchant' }, ADMIN: { source: 'SISTEM', label: 'admin' } };
const seenKey = (userId: string) => 'admin_feed_seen:' + userId;
const ADMIN_KEYS = ['orders.read.all', 'drivers.read.all', 'drivers.applications.review', 'drivers.changes.review', 'settlements.read.all', 'catalog.manage'];

/**
 * The admin bell (Owner request, 28 Sep 2026): one merged, newest-first stream of what Drivers, Customers and Merchants
 * just did, plus new Driver/Merchant registrations. Every source is read from the table that already holds the fact, so
 * there is no second copy to keep in sync; each admin only receives the sources their permissions cover, and "unread"
 * is simply newer than the moment that admin last opened the bell.
 */
export function createFeedService(db: Database) {
  async function permissions(principal: Principal) {
    if (!principal.userId) throw new AppError(403, 'FORBIDDEN', 'Akun admin diperlukan.');
    const context = await accessContext(db, principal.userId, principal.sessionId);
    const has = (key: string) => context.permissionKeys.includes(key as never);
    if (!ADMIN_KEYS.some(has)) throw new AppError(403, 'FORBIDDEN', 'Permission yang sesuai diperlukan.');
    return { userId: principal.userId, has, roleCodes: context.roleCodes };
  }

  async function loadSeen(userId: string): Promise<Date> {
    const [row] = await db.select().from(appSettings).where(eq(appSettings.key, seenKey(userId)));
    const at = row ? new Date((row.value as { at: string }).at) : null;
    return at && !Number.isNaN(at.getTime()) ? at : new Date(Date.now() - 24 * 60 * 60 * 1000);
  }

  return {
    async list(principal: Principal) {
      const { userId, has, roleCodes } = await permissions(principal);
      const since = new Date(Date.now() - WINDOW_DAYS * 24 * 60 * 60 * 1000);
      const items: FeedItem[] = [];

      if (has('orders.read.all')) {
        const fresh = await db.select({ id: orders.id, code: orders.orderCode, customer: orders.customerNameSnapshot, total: orders.totalAmount, at: orders.createdAt, service: serviceTypes.name })
          .from(orders).innerJoin(serviceTypes, eq(serviceTypes.id, orders.serviceTypeId)).where(and(eq(orders.source, 'CUSTOMER_PORTAL'), gte(orders.createdAt, since), isNull(orders.deletedAt))).orderBy(desc(orders.createdAt)).limit(PER_SOURCE);
        for (const row of fresh) items.push({ id: 'order:' + row.id, source: 'CUSTOMER', kind: 'order.created', title: 'Order baru dari pelanggan', body: row.code + ' · ' + row.customer + ' · ' + row.service + ' · ' + rupiah(row.total), at: row.at, path: '/order?q=' + row.code });

        const cancelled = await db.select({ id: orders.id, code: orders.orderCode, by: orders.cancelledByType, note: orders.cancellationNote, reason: orders.cancellationReasonCode, at: orders.cancelledAt })
          .from(orders).where(and(eq(orders.status, 'CANCELLED'), gte(orders.cancelledAt, since))).orderBy(desc(orders.cancelledAt)).limit(PER_SOURCE);
        const reasonLabel = new Map((await db.select({ code: cancelReasons.code, label: cancelReasons.label }).from(cancelReasons)).map((reason) => [reason.code, reason.label]));
        for (const row of cancelled) {
          const who = CANCEL_SOURCE[row.by ?? ''] ?? { source: 'SISTEM' as Source, label: 'sistem' };
          items.push({ id: 'cancel:' + row.id, source: who.source, kind: 'order.cancelled', title: 'Order dibatalkan oleh ' + who.label, body: row.code + ' · ' + (row.note ?? (row.reason ? reasonLabel.get(row.reason) ?? row.reason : 'tanpa alasan')), at: row.at!, path: '/order?q=' + row.code });
        }

        const messages = await db.select({ id: orderMessages.id, sender: orderMessages.senderType, body: orderMessages.body, at: orderMessages.createdAt, code: orders.orderCode })
          .from(orderMessages).innerJoin(orders, eq(orders.id, orderMessages.orderId)).where(gte(orderMessages.createdAt, since)).orderBy(desc(orderMessages.createdAt)).limit(PER_SOURCE);
        for (const row of messages) items.push({ id: 'message:' + row.id, source: row.sender === 'DRIVER' ? 'DRIVER' : 'CUSTOMER', kind: 'order.message', title: 'Pesan dari ' + (row.sender === 'DRIVER' ? 'driver' : 'pelanggan'), body: row.code + ' · ' + snippet(row.body), at: row.at, path: '/order?q=' + row.code });

        const lowRatings = await db.select({ id: ratings.id, score: ratings.score, subject: ratings.subjectType, at: ratings.createdAt, code: orders.orderCode })
          .from(ratings).innerJoin(orders, eq(orders.id, ratings.orderId)).where(and(gte(ratings.createdAt, since), sql`${ratings.score} <= 2`)).orderBy(desc(ratings.createdAt)).limit(PER_SOURCE);
        for (const row of lowRatings) items.push({ id: 'rating:' + row.id, source: 'CUSTOMER', kind: 'rating.low', title: 'Rating rendah untuk ' + (row.subject === 'MERCHANT' ? 'merchant' : 'driver'), body: row.code + ' · ' + row.score + ' dari 5', at: row.at, path: '/order?q=' + row.code });
      }

      if (has('drivers.applications.review')) {
        const rows = await db.select({ id: driverApplications.id, name: driverApplications.fullName, region: driverApplications.regionName, at: driverApplications.submittedAt }).from(driverApplications)
          .where(and(eq(driverApplications.status, 'PENDING'), gte(driverApplications.submittedAt, since))).orderBy(desc(driverApplications.submittedAt)).limit(PER_SOURCE);
        for (const row of rows) items.push({ id: 'application:' + row.id, source: 'DRIVER', kind: 'driver.application', title: 'Pendaftaran driver baru', body: row.name + ' · ' + row.region, at: row.at, path: '/driver/verifikasi?buka=' + row.id });
      }
      if (has('staff.applications.review')) {
        const rows = await db.select({ id: staffApplications.id, name: staffApplications.displayName, at: staffApplications.submittedAt }).from(staffApplications)
          .where(and(eq(staffApplications.status, 'PENDING'), gte(staffApplications.submittedAt, since))).orderBy(desc(staffApplications.submittedAt)).limit(PER_SOURCE);
        for (const row of rows) items.push({ id: 'staff-application:' + row.id, source: 'SISTEM', kind: 'staff.application', title: 'Pendaftaran staf baru', body: row.name + ' menunggu verifikasi', at: row.at, path: '/pendaftaran-staf' });
      }
      if (has('drivers.changes.review')) {
        const rows = await db.select({ id: driverChangeRequests.id, name: users.displayName, at: driverChangeRequests.submittedAt }).from(driverChangeRequests)
          .innerJoin(drivers, eq(drivers.id, driverChangeRequests.driverId)).innerJoin(users, eq(users.id, drivers.userId)).where(and(eq(driverChangeRequests.status, 'PENDING'), gte(driverChangeRequests.submittedAt, since))).orderBy(desc(driverChangeRequests.submittedAt)).limit(PER_SOURCE);
        for (const row of rows) items.push({ id: 'change:' + row.id, source: 'DRIVER', kind: 'driver.change', title: 'Perubahan data driver', body: row.name + ' mengajukan perubahan data', at: row.at, path: '/driver/perubahan' });
      }
      if (has('drivers.read.all') && roleCodes.some((code) => LEAVE_VERIFIER_ROLES.includes(code))) {
        const rows = await db.select({ id: driverLeaves.id, name: users.displayName, reason: driverLeaves.reason, days: driverLeaves.days, at: driverLeaves.createdAt }).from(driverLeaves)
          .innerJoin(drivers, eq(drivers.id, driverLeaves.driverId)).innerJoin(users, eq(users.id, drivers.userId)).where(and(eq(driverLeaves.status, 'PENDING'), isNull(driverLeaves.deletedAt), gte(driverLeaves.createdAt, since))).orderBy(desc(driverLeaves.createdAt)).limit(PER_SOURCE);
        for (const row of rows) items.push({ id: 'leave:' + row.id, source: 'DRIVER', kind: 'driver.leave', title: 'Izin driver menunggu verifikasi', body: row.name + ' · ' + (LEAVE_REASON_LABEL[row.reason as keyof typeof LEAVE_REASON_LABEL] ?? row.reason) + ' · ' + row.days + ' hari', at: row.at, path: '/driver/izin' });
      }
      if (has('settlements.read.all')) {
        const deposits = await db.select({ id: driverDeposits.id, name: users.displayName, amount: driverDeposits.amount, at: driverDeposits.submittedAt }).from(driverDeposits)
          .innerJoin(drivers, eq(drivers.id, driverDeposits.driverId)).innerJoin(users, eq(users.id, drivers.userId)).where(and(eq(driverDeposits.status, 'PENDING_REVIEW'), gte(driverDeposits.submittedAt, since))).orderBy(desc(driverDeposits.submittedAt)).limit(PER_SOURCE);
        for (const row of deposits) items.push({ id: 'deposit:' + row.id, source: 'DRIVER', kind: 'driver.deposit', title: 'Top-up saldo menunggu verifikasi', body: row.name + ' · ' + rupiah(row.amount), at: row.at, path: '/keuangan?tab=deposits&open=' + row.id });
        const claims = await db.select({ id: transferClaims.id, name: users.displayName, at: transferClaims.submittedAt }).from(transferClaims)
          .innerJoin(drivers, eq(drivers.id, transferClaims.driverId)).innerJoin(users, eq(users.id, drivers.userId)).where(and(eq(transferClaims.status, 'SUBMITTED'), gte(transferClaims.submittedAt, since))).orderBy(desc(transferClaims.submittedAt)).limit(PER_SOURCE);
        for (const row of claims) items.push({ id: 'claim:' + row.id, source: 'DRIVER', kind: 'driver.claim', title: 'Klaim transfer baru', body: row.name + ' mengajukan klaim transfer', at: row.at, path: '/keuangan?tab=claims&open=' + row.id });
        const refunds = await db.select({ id: driverRefundRequests.id, name: users.displayName, amount: driverRefundRequests.amount, at: driverRefundRequests.submittedAt }).from(driverRefundRequests)
          .innerJoin(drivers, eq(drivers.id, driverRefundRequests.driverId)).innerJoin(users, eq(users.id, drivers.userId)).where(and(eq(driverRefundRequests.status, 'SUBMITTED'), gte(driverRefundRequests.submittedAt, since))).orderBy(desc(driverRefundRequests.submittedAt)).limit(PER_SOURCE);
        for (const row of refunds) items.push({ id: 'refund:' + row.id, source: 'DRIVER', kind: 'driver.refund', title: 'Refund resign menunggu verifikasi', body: row.name + ' · ' + rupiah(row.amount), at: row.at, path: '/keuangan?tab=refunds&open=' + row.id });
        const rewards = await db.select({ id: driverMonthlyRewards.id, name: users.displayName, amount: driverMonthlyRewards.prizeAmount, at: driverMonthlyRewards.claimedAt }).from(driverMonthlyRewards)
          .innerJoin(drivers, eq(drivers.id, driverMonthlyRewards.driverId)).innerJoin(users, eq(users.id, drivers.userId)).where(and(eq(driverMonthlyRewards.status, 'CLAIMED'), gte(driverMonthlyRewards.claimedAt, since))).orderBy(desc(driverMonthlyRewards.claimedAt)).limit(PER_SOURCE);
        for (const row of rewards) items.push({ id: 'reward:' + row.id, source: 'DRIVER', kind: 'driver.reward', title: 'Klaim hadiah bulanan', body: row.name + ' · ' + rupiah(row.amount), at: row.at!, path: '/driver/klasemen?tab=klaim' });
      }
      if (has('vouchers.approve')) {
        const rows = await db.select({ id: voucherBatches.id, name: voucherBatches.name, total: voucherBatches.totalCapAmount, at: voucherBatches.createdAt }).from(voucherBatches)
          .where(and(eq(voucherBatches.status, 'PENDING_APPROVAL'), gte(voucherBatches.createdAt, since))).orderBy(desc(voucherBatches.createdAt)).limit(PER_SOURCE);
        for (const row of rows) items.push({ id: 'voucher:' + row.id, source: 'SISTEM', kind: 'voucher.approval', title: 'Voucher menunggu persetujuan Owner', body: row.name + ' · total ' + rupiah(row.total), at: row.at, path: '/voucher' });
      }
      if (has('catalog.manage')) {
        const applications = await db.select({ id: merchantApplications.id, name: merchantApplications.outletName, at: merchantApplications.submittedAt }).from(merchantApplications).where(and(eq(merchantApplications.status, 'PENDING'), gte(merchantApplications.submittedAt, since))).orderBy(desc(merchantApplications.submittedAt)).limit(PER_SOURCE);
        for (const row of applications) items.push({ id: 'merchant-application:' + row.id, source: 'MERCHANT', kind: 'merchant.application', title: 'Pendaftaran Merchant baru', body: row.name, at: row.at, path: '/master/katalog?tab=merchant-applications' });
        const newMerchants = await db.select({ id: merchants.id, name: merchants.name, at: merchants.createdAt }).from(merchants).where(and(gte(merchants.createdAt, since), isNull(merchants.deletedAt))).orderBy(desc(merchants.createdAt)).limit(PER_SOURCE);
        for (const row of newMerchants) items.push({ id: 'merchant:' + row.id, source: 'MERCHANT', kind: 'merchant.registered', title: 'Merchant baru aktif', body: row.name, at: row.at, path: '/master/katalog?tab=merchant-branches' });
        const banners = await db.select({ id: merchantBannerSubmissions.id, name: merchants.name, at: merchantBannerSubmissions.createdAt }).from(merchantBannerSubmissions)
          .innerJoin(merchants, eq(merchants.id, merchantBannerSubmissions.merchantId)).where(and(eq(merchantBannerSubmissions.status, 'SUBMITTED'), gte(merchantBannerSubmissions.createdAt, since))).orderBy(desc(merchantBannerSubmissions.createdAt)).limit(PER_SOURCE);
        for (const row of banners) items.push({ id: 'banner:' + row.id, source: 'MERCHANT', kind: 'merchant.banner', title: 'Pengajuan banner iklan', body: row.name, at: row.at, path: '/master/banner?tab=banner-submissions' });
        const collected = await db.select({ id: outletSubmissions.id, name: outletSubmissions.name, driver: users.displayName, at: outletSubmissions.submittedAt }).from(outletSubmissions)
          .innerJoin(drivers, eq(drivers.id, outletSubmissions.driverId)).innerJoin(users, eq(users.id, drivers.userId)).where(and(eq(outletSubmissions.status, 'SUBMITTED'), gte(outletSubmissions.submittedAt, since))).orderBy(desc(outletSubmissions.submittedAt)).limit(PER_SOURCE);
        for (const row of collected) items.push({ id: 'outlet-submission:' + row.id, source: 'DRIVER', kind: 'outlet.submission', title: 'Data outlet menunggu verifikasi', body: row.name + ' · dari ' + row.driver, at: row.at, path: '/driver/collector' });
      }

      items.sort((a, b) => b.at.getTime() - a.at.getTime());
      const seenAt = await loadSeen(userId);
      const top = items.slice(0, MAX_ITEMS);
      return {
        generated_at: new Date(), seen_at: seenAt, unread: top.filter((item) => item.at.getTime() > seenAt.getTime()).length,
        items: top.map((item) => ({ ...item, unread: item.at.getTime() > seenAt.getTime() })),
      };
    },

    /** Opening the bell marks everything up to now as read for this admin only. */
    async markSeen(principal: Principal) {
      const { userId } = await permissions(principal);
      const value = { at: new Date().toISOString() };
      await db.insert(appSettings).values({ key: seenKey(userId), value, updatedBy: userId }).onConflictDoUpdate({ target: appSettings.key, set: { value, updatedBy: userId, updatedAt: new Date() } });
      return { seen_at: value.at };
    },

    /** Global search box: orders and customers (orders.read.all) and drivers (drivers.read.all), five of each at most. */
    async search(principal: Principal, query: string) {
      const { has } = await permissions(principal);
      const term = query.trim();
      if (term.length < 2) return [];
      const results: { type: 'order' | 'customer' | 'driver'; title: string; detail: string; path: string }[] = [];
      // A nomor WhatsApp typed in local form (0812...) never matches the stored +62... form as a raw substring.
      const phoneNeedle = phoneSearchDigits(term);
      const phoneLike = (column: Parameters<typeof ilike>[0]) => (phoneNeedle ? ilike(column, like(phoneNeedle)) : undefined);
      if (has('orders.read.all')) {
        const rows = await db.select({ code: orders.orderCode, customer: orders.customerNameSnapshot, status: orders.status, total: orders.totalAmount }).from(orders)
          .where(and(isNull(orders.deletedAt), or(ilike(orders.orderCode, like(term)), ilike(orders.customerNameSnapshot, like(term)), ilike(orders.customerWhatsappSnapshot, like(term)), phoneLike(orders.customerWhatsappSnapshot)))).orderBy(desc(orders.createdAt)).limit(5);
        for (const row of rows) results.push({ type: 'order', title: row.code, detail: row.customer + ' · ' + row.status.replaceAll('_', ' ').toLowerCase() + ' · ' + rupiah(row.total), path: '/order?q=' + row.code });
        const people = await db.select({ name: customers.name, whatsapp: customers.whatsappNumber }).from(customers).where(and(isNull(customers.deletedAt), or(ilike(customers.name, like(term)), ilike(customers.whatsappNumber, like(term)), phoneLike(customers.whatsappNumber)))).orderBy(customers.name).limit(5);
        for (const row of people) results.push({ type: 'customer', title: row.name, detail: row.whatsapp, path: '/pelanggan?q=' + encodeURIComponent(row.name) });
      }
      if (has('drivers.read.all')) {
        const rows = await db.select({ code: drivers.driverCode, name: users.displayName, bid: drivers.bidStatus }).from(drivers).innerJoin(users, eq(users.id, drivers.userId))
          .where(and(isNull(drivers.deletedAt), or(ilike(users.displayName, like(term)), ilike(drivers.driverCode, like(term)), ilike(users.whatsappNumber, like(term)), phoneLike(users.whatsappNumber)))).orderBy(users.displayName).limit(5);
        for (const row of rows) results.push({ type: 'driver', title: row.name, detail: row.code + ' · ' + row.bid.replace('_', ' '), path: '/driver?q=' + encodeURIComponent(row.code) });
      }
      return results;
    },
  };
}
