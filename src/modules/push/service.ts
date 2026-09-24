import { and, eq, gt, isNull } from 'drizzle-orm';
import { z } from 'zod';
import type { Config } from '../../config/env.js';
import type { Database, Transaction } from '../../db/client.js';
import { orderPortalLinks, orders, pushSubscriptions } from '../../db/schema.js';
import { AppError } from '../../shared/errors.js';
import { hashToken } from '../../shared/security.js';
import type { Principal } from '../auth/service.js';

type Store = Database | Transaction;

export const subscriptionSchema = z.object({
  endpoint: z.string().url().max(500),
  keys: z.object({ p256dh: z.string().min(20).max(300), auth: z.string().min(10).max(200) }).strict(),
}).strict();
export type SubscriptionInput = z.infer<typeof subscriptionSchema>;

/** True when a target (a user or an order) has at least one live push subscription — checked before enqueueing, so the outbox row already knows which channel to use. */
export async function hasActivePush(store: Store, ownerType: 'USER' | 'ORDER', ownerId: string): Promise<boolean> {
  const [row] = await store.select({ id: pushSubscriptions.id }).from(pushSubscriptions).where(and(eq(pushSubscriptions.ownerType, ownerType), eq(pushSubscriptions.ownerId, ownerId), isNull(pushSubscriptions.revokedAt))).limit(1);
  return Boolean(row);
}

async function upsert(db: Database, ownerType: 'USER' | 'ORDER', ownerId: string, input: SubscriptionInput, userAgent: string | undefined): Promise<void> {
  await db.insert(pushSubscriptions).values({ ownerType, ownerId, endpoint: input.endpoint, p256dh: input.keys.p256dh, auth: input.keys.auth, userAgent: userAgent ?? null })
    .onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: { ownerType, ownerId, p256dh: input.keys.p256dh, auth: input.keys.auth, userAgent: userAgent ?? null, lastSeenAt: new Date(), revokedAt: null } });
}

export function createPushService(db: Database, config: Config) {
  return {
    vapidKey() {
      if (!config.push) throw new AppError(404, 'NOT_FOUND', 'Push notification belum diaktifkan Owner.');
      return { public_key: config.push.publicKey };
    },

    /** Driver/admin: subscribe the current browser to push, keyed by their own userId (AGENTS.md: ownership never comes from the request body). */
    async subscribe(principal: Principal, input: SubscriptionInput, userAgent: string | undefined) {
      if (!principal.userId) throw new AppError(403, 'FORBIDDEN', 'Akun ini tidak dapat menerima push notification.');
      await upsert(db, 'USER', principal.userId, input, userAgent);
      return { subscribed: true };
    },

    /** Portal (no login): subscribe keyed by the order the link belongs to, the same token-scoped pattern as chat and location share. */
    async portalSubscribe(token: string, input: SubscriptionInput, userAgent: string | undefined) {
      const [row] = await db.select({ order: orders }).from(orderPortalLinks).innerJoin(orders, eq(orders.id, orderPortalLinks.orderId))
        .where(and(eq(orderPortalLinks.tokenHash, hashToken(token, config.tokenSecret)), isNull(orderPortalLinks.revokedAt), gt(orderPortalLinks.expiresAt, new Date()), isNull(orders.deletedAt)));
      if (!row) throw new AppError(404, 'PORTAL_LINK_INVALID', 'Link invoice tidak ditemukan atau sudah kedaluwarsa.');
      await upsert(db, 'ORDER', row.order.id, input, userAgent);
      return { subscribed: true };
    },
  };
}
export type PushService = ReturnType<typeof createPushService>;
