import type { FastifyInstance, FastifyRequest } from 'fastify';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Database, Transaction } from '../../db/client.js';
import { appSettings } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import type { Principal } from '../auth/service.js';
import { authorize } from '../rbac/policy.js';

export const CUSTOMER_NOTIFICATIONS_KEY = 'customer_notifications';

/**
 * Cak Ed, 8 Nov 2026: during the trial customers must not learn about the website, so every automated message to a customer
 * (WhatsApp or push, currently the "pesanan diproses" invoice link) is OFF unless the Owner switches it on. Staff, driver,
 * applicant notifications and OTP codes are not affected.
 */
export async function customerNotificationsOn(store: Database | Transaction): Promise<boolean> {
  const [row] = await store.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, CUSTOMER_NOTIFICATIONS_KEY));
  return (row?.value as { enabled?: unknown } | undefined)?.enabled === true;
}

export function registerCustomerNotificationSwitch(app: FastifyInstance, db: Database, authenticate: (request: FastifyRequest) => Promise<Principal>) {
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  app.get('/api/v1/admin/settings/customer-notifications', async (request) => {
    const principal = await authenticate(request);
    await authorize(db, principal.userId, principal.sessionId, 'masterdata.manage');
    return envelope(request, { enabled: await customerNotificationsOn(db) });
  });
  app.put('/api/v1/admin/settings/customer-notifications', async (request) => {
    const principal = await authenticate(request);
    const actor = await authorize(db, principal.userId, principal.sessionId, 'masterdata.manage', true);
    const { enabled } = z.object({ enabled: z.boolean() }).strict().parse(request.body);
    const before = await customerNotificationsOn(db);
    await db.transaction(async (tx) => {
      await tx.insert(appSettings).values({ key: CUSTOMER_NOTIFICATIONS_KEY, value: { enabled }, updatedBy: actor.user.id })
        .onConflictDoUpdate({ target: appSettings.key, set: { value: { enabled }, updatedBy: actor.user.id, updatedAt: new Date() } });
      await writeAudit(tx, { actorId: actor.user.id, action: 'settings.customer_notifications.updated', entityType: 'app_setting', entityId: null, correlationId: request.id, before: { enabled: before }, after: { enabled } });
    });
    return envelope(request, { enabled });
  });
}
