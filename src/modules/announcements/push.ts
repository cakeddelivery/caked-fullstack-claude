import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { Transaction } from '../../db/client.js';
import { drivers, pushSubscriptions } from '../../db/schema.js';
import { OPERATIONAL_DRIVER_STATUSES } from '../drivers/status.js';
import { driverBase } from '../notifications/triggers.js';
import { enqueueMessage } from '../notifications/outbox.js';

/**
 * An admin's broadcast ("Informasi Driver") also reaches every operational driver as a push notification, so it is seen
 * even when the app is closed. Push only: a drivers' WhatsApp stays untouched, and a driver with no subscription still sees the banner in the app.
 */
export async function pushAnnouncement(tx: Transaction, announcementId: string, title: string, body: string): Promise<void> {
  const rows = await tx.selectDistinct({ userId: drivers.userId }).from(drivers)
    .innerJoin(pushSubscriptions, and(eq(pushSubscriptions.ownerType, 'USER'), eq(pushSubscriptions.ownerId, drivers.userId), isNull(pushSubscriptions.revokedAt)))
    .where(and(inArray(drivers.status, [...OPERATIONAL_DRIVER_STATUSES]), isNull(drivers.deletedAt)));
  const snippet = body.length > 110 ? body.slice(0, 107) + '…' : body;
  for (const { userId } of rows) {
    await enqueueMessage(tx, { kind: 'ANNOUNCEMENT', recipient: 'user:' + userId, channel: 'PUSH', dedupeKey: 'announcement:' + announcementId + ':' + userId, entityType: 'driver_announcement', entityId: announcementId, ttlHours: 24,
      body: JSON.stringify({ title, body: snippet, url: driverBase() + '/#/beranda', tag: 'announcement' }) });
  }
}
