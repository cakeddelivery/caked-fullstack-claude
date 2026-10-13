import { and, asc, eq, gt, isNull } from 'drizzle-orm';
import type { Config } from '../../config/env.js';
import { renderMessage } from '../notifications/templates.js';
import type { Database, Transaction } from '../../db/client.js';
import { drivers, orderMessages, orderPortalLinks, orders, users } from '../../db/schema.js';
import { requireOwnDriver } from '../drivers/access.js';
import { notify, PORTAL_TOKEN_PURPOSE } from '../notifications/triggers.js';
import { AppError } from '../../shared/errors.js';
import { hashToken, openValue } from '../../shared/security.js';
import { businessDate } from '../../shared/time.js';
import type { Principal } from '../auth/service.js';
import { TERMINAL } from '../orders/service.js';

type Store = Database | Transaction;
type Order = typeof orders.$inferSelect;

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
  async function notifyOther(order: Order, to: 'DRIVER' | 'CUSTOMER'): Promise<void> {
    const dedupeKey = 'chat:' + to.toLowerCase() + ':' + order.id + ':' + businessDate();
    if (to === 'CUSTOMER') {
      const [link] = await db.select().from(orderPortalLinks).where(eq(orderPortalLinks.orderId, order.id));
      const token = link?.tokenSealed ? openValue(link.tokenSealed, config.tokenSecret, PORTAL_TOKEN_PURPOSE) : null;
      const url = token ? config.allowedOrigin.replace(/\/+$/, '') + '/portal/' + token : null;
      await notify(db, { type: 'ORDER', id: order.id, phone: order.customerWhatsappSnapshot }, {
        kind: 'CHAT_MESSAGE', dedupeKey,
        whatsappBody: await renderMessage(db, 'CHAT_MESSAGE', { nama: order.customerNameSnapshot, kode_order: order.orderCode, link: url ?? '-' }),
        pushTitle: 'Pesan Baru', pushBody: 'Ada pesan baru dari driver untuk pesanan ' + order.orderCode + '.', pushUrl: url,
        entityType: 'order', entityId: order.id, ttlHours: 24,
      });
      return;
    }
    if (!order.assignedDriverId) return;
    const [row] = await db.select({ id: users.id, phone: users.whatsappNumber }).from(drivers).innerJoin(users, eq(users.id, drivers.userId)).where(eq(drivers.id, order.assignedDriverId));
    if (!row) return;
    await notify(db, { type: 'USER', id: row.id, phone: row.phone }, {
      kind: 'CHAT_MESSAGE', dedupeKey,
      whatsappBody: 'Ada pesan baru dari pelanggan untuk order ' + order.orderCode + '. Buka aplikasi Cak Ed untuk membalas.',
      pushTitle: 'Pesan Baru', pushBody: 'Ada pesan baru dari pelanggan untuk order ' + order.orderCode + '.', pushUrl: (config.driverBaseUrl ?? config.allowedOrigin).replace(/\/+$/, '') + '/#/order/' + order.id,
      entityType: 'order', entityId: order.id, ttlHours: 24,
    });
  }

  return {
    async driverList(principal: Principal, orderId: string) {
      const { driver } = await requireOwnDriver(db, principal, 'orders.read.own');
      await ownOrder(db, orderId, driver.id);
      // Opening the thread is what "read" means here (no per-message ack from the UI) — mark every unread message
      // from the other side as read now, same convention on both ends of the conversation.
      await db.update(orderMessages).set({ readAt: new Date() }).where(and(eq(orderMessages.orderId, orderId), eq(orderMessages.senderType, 'CUSTOMER'), isNull(orderMessages.readAt)));
      const rows = await db.select().from(orderMessages).where(eq(orderMessages.orderId, orderId)).orderBy(asc(orderMessages.createdAt)).limit(200);
      return rows.map(shape);
    },

    async driverSend(principal: Principal, orderId: string, body: string) {
      const { driver } = await requireOwnDriver(db, principal, 'orders.read.own');
      const order = await ownOrder(db, orderId, driver.id);
      if ((TERMINAL as readonly string[]).includes(order.status)) throw new AppError(422, 'ORDER_INVALID_STATE', 'Pesanan sudah berstatus akhir, chat ditutup.', { current_status: order.status });
      const [row] = await db.insert(orderMessages).values({ orderId: order.id, senderType: 'DRIVER', body }).returning();
      await notifyOther(order, 'CUSTOMER');
      return shape(row!);
    },

    async portalList(token: string) {
      const order = await resolvePortal(token);
      await db.update(orderMessages).set({ readAt: new Date() }).where(and(eq(orderMessages.orderId, order.id), eq(orderMessages.senderType, 'DRIVER'), isNull(orderMessages.readAt)));
      const rows = await db.select().from(orderMessages).where(eq(orderMessages.orderId, order.id)).orderBy(asc(orderMessages.createdAt)).limit(200);
      return rows.map(shape);
    },

    async portalSend(token: string, body: string) {
      const order = await resolvePortal(token);
      if ((TERMINAL as readonly string[]).includes(order.status)) throw new AppError(422, 'ORDER_INVALID_STATE', 'Pesanan sudah berstatus akhir, chat ditutup.', { current_status: order.status });
      const [row] = await db.insert(orderMessages).values({ orderId: order.id, senderType: 'CUSTOMER', body }).returning();
      await notifyOther(order, 'DRIVER');
      return shape(row!);
    },
  };
}
export type ChatService = ReturnType<typeof createChatService>;
