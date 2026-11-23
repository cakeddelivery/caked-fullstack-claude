import { pushAnnouncement } from './push.js';
import { randomUUID } from 'node:crypto';
import { and, desc, eq, isNull, lt, or } from 'drizzle-orm';
import type { FileStorage } from '../../adapters/storage.js';
import type { Database } from '../../db/client.js';
import { driverAnnouncementReads, driverAnnouncements, fileAssets } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { decodeImageDataUrl } from '../../shared/images.js';
import { decodeCursor, pageOf, pageOffset } from '../../shared/pagination.js';
import type { Principal } from '../auth/service.js';
import { authorize } from '../rbac/policy.js';
import { requireOwnDriver } from '../drivers/access.js';

/**
 * Owner/admin broadcast to every driver — replaces the removed "setoran hari ini" / "aksi cepat" strip on
 * Beranda. One composed message goes to all drivers; each driver's own read state is tracked separately so the
 * "belum dibaca" badge is per-driver, not global.
 */
export function createAnnouncementService(db: Database, storage: FileStorage) {
  return {
    async adminList(principal: Principal, query: { limit: number; cursor?: string | undefined; page?: number | undefined }) {
      await authorize(db, principal.userId, principal.sessionId, 'notifications.manage');
      const cursor = decodeCursor(query.cursor);
      const rows = await db.select().from(driverAnnouncements)
        .where(and(isNull(driverAnnouncements.deletedAt), cursor ? or(lt(driverAnnouncements.createdAt, new Date(cursor.t)), and(eq(driverAnnouncements.createdAt, new Date(cursor.t)), lt(driverAnnouncements.id, cursor.id))) : undefined))
        .orderBy(desc(driverAnnouncements.createdAt), desc(driverAnnouncements.id)).limit(query.limit + 1).offset(pageOffset(query));
      return pageOf(rows.map((row) => ({ id: row.id, title: row.title, body: row.body, image_file_id: row.imageAssetId, created_at: row.createdAt })), query.limit, (row) => ({ t: new Date(row.created_at).toISOString(), id: row.id }));
    },

    async create(principal: Principal, input: { title: string; body: string; image?: string | undefined }, requestId: string) {
      await authorize(db, principal.userId, principal.sessionId, 'notifications.manage');
      const image = input.image ? decodeImageDataUrl(input.image, 'image') : null;
      const stored = image ? await storage.put(image.bytes, image.extension, 'announcements') : null; // uploaded before the transaction opens (perf audit, 13 Okt 2026)
      return db.transaction(async (tx) => {
        const id = randomUUID();
        let imageAssetId: string | null = null;
        if (stored) {
          const [asset] = await tx.insert(fileAssets).values({ objectKey: stored.objectKey, mimeType: image!.mimeType, sizeBytes: stored.sizeBytes, checksum: stored.checksum, ownerType: 'ANNOUNCEMENT', ownerId: id, uploadedBy: principal.userId! }).returning({ id: fileAssets.id });
          imageAssetId = asset!.id;
        }
        const [row] = await tx.insert(driverAnnouncements).values({ id, title: input.title, body: input.body, imageAssetId, createdBy: principal.userId! }).returning();
        await pushAnnouncement(tx, row!.id, input.title, input.body);
        await writeAudit(tx, { correlationId: requestId, actorId: principal.userId, action: 'announcement.created', entityType: 'driver_announcement', entityId: row!.id, after: { title: input.title, has_image: Boolean(imageAssetId) } });
        return { id: row!.id, title: row!.title, body: row!.body, image_file_id: row!.imageAssetId, created_at: row!.createdAt };
      });
    },

    async driverList(principal: Principal) {
      const { driver } = await requireOwnDriver(db, principal, 'drivers.profile.read.own');
      const rows = await db.select({ id: driverAnnouncements.id, title: driverAnnouncements.title, body: driverAnnouncements.body, image_file_id: driverAnnouncements.imageAssetId, created_at: driverAnnouncements.createdAt, read_at: driverAnnouncementReads.readAt })
        .from(driverAnnouncements)
        .leftJoin(driverAnnouncementReads, and(eq(driverAnnouncementReads.announcementId, driverAnnouncements.id), eq(driverAnnouncementReads.driverId, driver.id)))
        .where(isNull(driverAnnouncements.deletedAt))
        .orderBy(desc(driverAnnouncements.createdAt)).limit(20);
      return rows.map((row) => ({ id: row.id, title: row.title, body: row.body, image_file_id: row.image_file_id, created_at: row.created_at, read: Boolean(row.read_at) }));
    },

    async markRead(principal: Principal, announcementId: string) {
      const { driver } = await requireOwnDriver(db, principal, 'drivers.profile.read.own');
      await db.insert(driverAnnouncementReads).values({ announcementId, driverId: driver.id }).onConflictDoNothing();
      return { read: true };
    },
  };
}
export type AnnouncementService = ReturnType<typeof createAnnouncementService>;
