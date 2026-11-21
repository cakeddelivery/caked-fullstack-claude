import { hasActivePush } from '../push/service.js';
import { pushDriverChat } from '../notifications/customer-push.js';
import { emit, keys } from '../realtime/hub.js';
import { and, asc, count, eq, gt, isNotNull, isNull } from 'drizzle-orm';
import type { Config } from '../../config/env.js';
import type { Database, Transaction } from '../../db/client.js';
import { drivers, merchantBranches, merchants, orderMessages, orderPortalLinks, orders, users } from '../../db/schema.js';
import { requireOwnDriver } from '../drivers/access.js';
import { requireOwnMerchant } from '../merchant/access.js';
import { authorize } from '../rbac/policy.js';
import { notify } from '../notifications/triggers.js';
import { AppError } from '../../shared/errors.js';
import { hashToken } from '../../shared/security.js';
import { businessDate } from '../../shared/time.js';
import type { Principal } from '../auth/service.js';
import { TERMINAL } from '../orders/service.js';

type Store = Database | Transaction;
type Order = typeof orders.$inferSelect;

/** Audit 27 Okt 2026 (#10): whoever holds an invoice link can write to the driver, so one order accepts only this many customer messages per hour. */
export const CUSTOMER_MESSAGES_PER_HOUR = 20;
/** N14 (audit 21 Nov): driver and merchant may each send this many messages per order per hour, and phone numbers typed in the text are hidden (numbers are never shown in chat). */
const MERCHANT_CHANNEL_MESSAGES_PER_HOUR = 60;
const PHONE_IN_TEXT = /(?:\+?62|0)[\s.-]?8[\d\s.-]{7,}\d/g;
export const hidePhoneNumbers = (text: string): string => text.replace(PHONE_IN_TEXT, '[nomor disembunyikan]');

async function assertMerchantChannelRate(store: Store, orderId: string, sender: 'DRIVER' | 'MERCHANT'): Promise<void> {
  const [recent] = await store.select({ total: count() }).from(orderMessages).where(and(eq(orderMessages.orderId, orderId), eq(orderMessages.channel, 'MERCHANT'), eq(orderMessages.senderType, sender), gt(orderMessages.createdAt, new Date(Date.now() - 60 * 60_000))));
  if ((recent?.total ?? 0) >= MERCHANT_CHANNEL_MESSAGES_PER_HOUR) throw new AppError(429, 'RATE_LIMITED', 'Terlalu banyak pesan untuk order ini. Coba lagi dalam beberapa menit.');
}

const shape = (row: typeof orderMessages.$inferSelect) => ({ id: row.id, sender_type: row.senderType, body: row.body, read_at: row.readAt, created_at: row.createdAt });

/**
 * In-app chat, one thread per order (AGENTS.md §7.1's "audited action" applies to the WhatsApp fallback below,
 * not the message content itself — a chat message is not a high-impact AI/business action, just a driver<->customer note).
 * There is no websocket/SSE anywhere in this codebase (confirmed by research); the client polls the same way
 * the portal page and admin live map already do, so this module only needs to serve list/send, nothing else.
 */
export function createChatService(db: Database, config: Config) {
  async function ownOrder(store: Store, orderId: string, driverId: string): Promise<Order> {
    const [order] = await store.select().from(orders).where(and(eq(orders.id, orderId), eq(orders.assignedDriverId, driverId), isNull(orders.deletedAt)));
    if (!order) throw new AppError(404, 'NOT_FOUND', 'Order tidak ditemukan dalam penugasan Anda.');
    return order;
  }

  async function resolvePortal(token: string): Promise<Order> {
    const [row] = await db.select({ order: orders }).from(orderPortalLinks).innerJoin(orders, eq(orders.id, orderPortalLinks.orderId))
      .where(and(eq(orderPortalLinks.tokenHash, hashToken(token, config.tokenSecret)), isNull(orderPortalLinks.revokedAt), gt(orderPortalLinks.expiresAt, new Date()), isNull(orders.deletedAt)));
    if (!row) throw new AppError(404, 'PORTAL_LINK_INVALID', 'Link invoice tidak ditemukan atau sudah kedaluwarsa.');
    return row.order;
  }

  /** Nudges the other side (push first, WhatsApp fallback — see notify()), throttled to once per order per day per direction so a chat burst never spams either channel. */
  async function notifyOther(order: Order, to: 'DRIVER' | 'CUSTOMER', messageId: string, text: string): Promise<void> {
    const dailyKey = 'chat:' + to.toLowerCase() + ':' + order.id + ':' + businessDate();
    // Owner (22 Okt 2026): the bot no longer messages the customer on WhatsApp about chat. Push only, and only to a customer who allowed it (Owner, 11 Nov 2026).
    if (to === 'CUSTOMER') { await pushDriverChat(db, order, messageId, text); return; }
    if (!order.assignedDriverId) return;
    const [row] = await db.select({ id: users.id, phone: users.whatsappNumber }).from(drivers).innerJoin(users, eq(users.id, drivers.userId)).where(eq(drivers.id, order.assignedDriverId));
    if (!row) return;
    // Push: one per message (all of an order share a tag, so the phone keeps one, newest entry). WhatsApp fallback: still at most one a day per order, so a chat burst never spams.
    const dedupeKey = (await hasActivePush(db, 'USER', row.id)) ? 'chat:driver:' + messageId : dailyKey;
    await notify(db, { type: 'USER', id: row.id, phone: row.phone }, {
      kind: 'CHAT_MESSAGE', dedupeKey,
      whatsappBody: 'Ada pesan baru dari pelanggan untuk order ' + order.orderCode + '. Buka aplikasi Cak Ed untuk membalas.',
      pushTitle: 'Pesan Baru Dari Pelanggan', pushBody: text.length > 90 ? text.slice(0, 87) + '…' : text, pushTag: 'chat:' + order.id, pushUrl: (config.driverBaseUrl ?? config.allowedOrigin).replace(/\/+$/, '') + '/#/order/' + order.id + '?chat=1',
      entityType: 'order', entityId: order.id, ttlHours: 24,
    });
  }

  /** Poin 11: the merchant of a Food/Shop order and the driver who holds it. Admin can read the thread; phone numbers are never shown. */
  async function driverMerchantOrder(store: Store, orderId: string, driverId: string): Promise<Order> {
    const order = await ownOrder(store, orderId, driverId);
    if (!order.merchantBranchId) throw new AppError(422, 'NO_MERCHANT', 'Order ini tidak memiliki merchant.');
    return order;
  }

  async function merchantSideOrder(store: Store, principal: Principal, orderId: string) {
    const { merchant } = await requireOwnMerchant(store, principal, 'merchant.manage.own');
    const [row] = await store.select({ order: orders }).from(orders).innerJoin(merchantBranches, eq(merchantBranches.id, orders.merchantBranchId))
      .where(and(eq(orders.id, orderId), eq(merchantBranches.merchantId, merchant.id), isNull(orders.deletedAt), isNotNull(orders.assignedDriverId)));
    if (!row) throw new AppError(404, 'NOT_FOUND', 'Order tidak ditemukan.');
    return { order: row.order, merchant };
  }

  async function merchantThread(store: Store, orderId: string) {
    const rows = await store.select().from(orderMessages).where(and(eq(orderMessages.orderId, orderId), eq(orderMessages.channel, 'MERCHANT'))).orderBy(asc(orderMessages.createdAt)).limit(200);
    return rows.map(shape);
  }

  async function nudge(to: { userId: string; phone: string }, order: Order, messageId: string, text: string, title: string, url: string): Promise<void> {
    const dedupeKey = (await hasActivePush(db, 'USER', to.userId)) ? 'chat:merchant:' + messageId : 'chat:merchant:' + order.id + ':' + to.userId + ':' + businessDate();
    await notify(db, { type: 'USER', id: to.userId, phone: to.phone }, {
      kind: 'CHAT_MESSAGE', dedupeKey, whatsappBody: 'Ada pesan baru untuk order ' + order.orderCode + '. Buka aplikasi Cak Ed untuk membalas.',
      pushTitle: title, pushBody: text.length > 90 ? text.slice(0, 87) + '…' : text, pushTag: 'chat-merchant:' + order.id, pushUrl: url, entityType: 'order', entityId: order.id, ttlHours: 24,
    });
  }

  return {
    async driverList(principal: Principal, orderId: string) {
      const { driver } = await requireOwnDriver(db, principal, 'orders.read.own');
      await ownOrder(db, orderId, driver.id);
      // Opening the thread is what "read" means here (no per-message ack from the UI) — mark every unread message
      // from the other side as read now, same convention on both ends of the conversation.
      await db.update(orderMessages).set({ readAt: new Date() }).where(and(eq(orderMessages.orderId, orderId), eq(orderMessages.channel, 'CUSTOMER'), eq(orderMessages.senderType, 'CUSTOMER'), isNull(orderMessages.readAt)));
      const rows = await db.select().from(orderMessages).where(and(eq(orderMessages.orderId, orderId), eq(orderMessages.channel, 'CUSTOMER'))).orderBy(asc(orderMessages.createdAt)).limit(200);
      return rows.map(shape);
    },

    async driverSend(principal: Principal, orderId: string, body: string) {
      const { driver } = await requireOwnDriver(db, principal, 'orders.read.own');
      const order = await ownOrder(db, orderId, driver.id);
      if ((TERMINAL as readonly string[]).includes(order.status)) throw new AppError(422, 'ORDER_INVALID_STATE', 'Pesanan sudah berstatus akhir, chat ditutup.', { current_status: order.status });
      const [row] = await db.insert(orderMessages).values({ orderId: order.id, senderType: 'DRIVER', body }).returning();
      emit('chat', [keys.order(order.id)]);
      await notifyOther(order, 'CUSTOMER', row!.id, body);
      return shape(row!);
    },

    async driverMerchantList(principal: Principal, orderId: string) {
      const { driver } = await requireOwnDriver(db, principal, 'orders.read.own');
      await driverMerchantOrder(db, orderId, driver.id);
      await db.update(orderMessages).set({ readAt: new Date() }).where(and(eq(orderMessages.orderId, orderId), eq(orderMessages.channel, 'MERCHANT'), eq(orderMessages.senderType, 'MERCHANT'), isNull(orderMessages.readAt)));
      return merchantThread(db, orderId);
    },

    async driverMerchantSend(principal: Principal, orderId: string, body: string) {
      const { driver } = await requireOwnDriver(db, principal, 'orders.read.own');
      const order = await driverMerchantOrder(db, orderId, driver.id);
      if ((TERMINAL as readonly string[]).includes(order.status)) throw new AppError(422, 'ORDER_INVALID_STATE', 'Pesanan sudah berstatus akhir, chat ditutup.', { current_status: order.status });
      body = hidePhoneNumbers(body);
      await assertMerchantChannelRate(db, order.id, 'DRIVER');
      const [row] = await db.insert(orderMessages).values({ orderId: order.id, senderType: 'DRIVER', channel: 'MERCHANT', body }).returning();
      const [owner] = await db.select({ id: users.id, phone: users.whatsappNumber }).from(merchantBranches).innerJoin(merchants, eq(merchants.id, merchantBranches.merchantId)).innerJoin(users, eq(users.id, merchants.ownerId)).where(eq(merchantBranches.id, order.merchantBranchId!));
      if (owner) await nudge({ userId: owner.id, phone: owner.phone }, order, row!.id, body, 'Pesan Baru Dari Driver', (config.merchantOrigin ?? config.allowedOrigin).replace(/\/+$/, '') + '/#/orders');
      emit('chat', [keys.staff]);
      return shape(row!);
    },

    async merchantList(principal: Principal, orderId: string) {
      const { order } = await merchantSideOrder(db, principal, orderId);
      await db.update(orderMessages).set({ readAt: new Date() }).where(and(eq(orderMessages.orderId, order.id), eq(orderMessages.channel, 'MERCHANT'), eq(orderMessages.senderType, 'DRIVER'), isNull(orderMessages.readAt)));
      return merchantThread(db, order.id);
    },

    async merchantSend(principal: Principal, orderId: string, body: string) {
      const { order } = await merchantSideOrder(db, principal, orderId);
      if ((TERMINAL as readonly string[]).includes(order.status)) throw new AppError(422, 'ORDER_INVALID_STATE', 'Pesanan sudah berstatus akhir, chat ditutup.', { current_status: order.status });
      body = hidePhoneNumbers(body);
      await assertMerchantChannelRate(db, order.id, 'MERCHANT');
      const [row] = await db.insert(orderMessages).values({ orderId: order.id, senderType: 'MERCHANT', channel: 'MERCHANT', body }).returning();
      emit('chat', [order.assignedDriverId ? keys.driver(order.assignedDriverId) : null, keys.staff]);
      emit('cue_customer_chat', [order.assignedDriverId ? keys.driver(order.assignedDriverId) : null], { text: 'Merchant mengirimkan pesan untuk order ' + order.orderCode });
      if (order.assignedDriverId) {
        const [target] = await db.select({ id: users.id, phone: users.whatsappNumber }).from(drivers).innerJoin(users, eq(users.id, drivers.userId)).where(eq(drivers.id, order.assignedDriverId));
        if (target) await nudge({ userId: target.id, phone: target.phone }, order, row!.id, body, 'Pesan Baru Dari Merchant', (config.driverBaseUrl ?? config.allowedOrigin).replace(/\/+$/, '') + '/#/order/' + order.id + '?chat=merchant');
      }
      return shape(row!);
    },

    /** Admin watches the driver-merchant thread of an order (read only). */
    async adminMerchantList(principal: Principal, orderId: string) {
      await authorize(db, principal.userId, principal.sessionId, 'orders.read.all');
      return merchantThread(db, orderId);
    },

    async portalList(token: string) {
      const order = await resolvePortal(token);
      await db.update(orderMessages).set({ readAt: new Date() }).where(and(eq(orderMessages.orderId, order.id), eq(orderMessages.channel, 'CUSTOMER'), eq(orderMessages.senderType, 'DRIVER'), isNull(orderMessages.readAt)));
      const rows = await db.select().from(orderMessages).where(and(eq(orderMessages.orderId, order.id), eq(orderMessages.channel, 'CUSTOMER'))).orderBy(asc(orderMessages.createdAt)).limit(200);
      return rows.map(shape);
    },

    async portalSend(token: string, body: string) {
      const order = await resolvePortal(token);
      if ((TERMINAL as readonly string[]).includes(order.status)) throw new AppError(422, 'ORDER_INVALID_STATE', 'Pesanan sudah berstatus akhir, chat ditutup.', { current_status: order.status });
      const [recent] = await db.select({ total: count() }).from(orderMessages).where(and(eq(orderMessages.orderId, order.id), eq(orderMessages.channel, 'CUSTOMER'), eq(orderMessages.senderType, 'CUSTOMER'), gt(orderMessages.createdAt, new Date(Date.now() - 60 * 60_000))));
      if ((recent?.total ?? 0) >= CUSTOMER_MESSAGES_PER_HOUR) throw new AppError(429, 'RATE_LIMITED', 'Terlalu banyak pesan untuk order ini. Coba lagi dalam beberapa menit.');
      const [row] = await db.insert(orderMessages).values({ orderId: order.id, senderType: 'CUSTOMER', body }).returning();
      emit('chat', [order.assignedDriverId ? keys.driver(order.assignedDriverId) : null]);
      emit('cue_customer_chat', [order.assignedDriverId ? keys.driver(order.assignedDriverId) : null], { text: 'Kak ' + order.customerNameSnapshot + ' mengirimkan pesan, segera balas ya' });
      await notifyOther(order, 'DRIVER', row!.id, body);
      return shape(row!);
    },
  };
}
export type ChatService = ReturnType<typeof createChatService>;
