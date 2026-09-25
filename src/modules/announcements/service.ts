import { and, desc, eq, isNull, lt, or } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { driverAnnouncementReads, driverAnnouncements } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { decodeCursor, pageOf } from '../../shared/pagination.js';
import type { Principal } from '../auth/service.js';
import { authorize } from '../rbac/policy.js';
import { requireOwnDriver } from '../drivers/access.js';

/**
 * Owner/admin broadcast to every driver — replaces the removed "setoran hari ini" / "aksi cepat" strip on
 * Beranda. One composed message goes to all drivers; each driver's own read state is tracked separately so the
 * "belum dibaca" badge is per-driver, not global.
 */
export function createAnnouncementService(db: Database) {
  return {
    async adminList(principal: Principal, query: { limit: number; cursor?: string | undefined }) {
      await authorize(db, principal.userId, principal.sessionId, 'notifications.manage');
      const cursor = decodeCursor(query.cursor);
      const rows = await db.select().from(driverAnnouncements)
        .where(and(isNull(driverAnnouncements.deletedAt), cursor ? or(lt(driverAnnouncements.createdAt, new Date(cursor.t)), and(eq(driverAnnouncements.createdAt, new Date(cursor.t)), lt(driverAnnouncements.id, cursor.id))) : undefined))
        .orderBy(desc(driverAnnouncements.createdAt), desc(driverAnnouncements.id)).limit(query.limit + 1);
      return pageOf(rows.map((row) => ({ id: row.id, title: row.title, body: row.body, created_at: row.createdAt })), query.limit, (row) => ({ t: new Date(row.created_at).toISOString(), id: row.id }));
    },

    async create(principal: Principal, input: { title: string; body: string }, requestId: string) {
      await authorize(db, principal.userId, principal.sessionId, 'notifications.manage');
      const [row] = await db.insert(driverAnnouncements).values({ title: input.title, body: input.body, createdBy: principal.userId! }).returning();
      await writeAudit(db, { correlationId: requestId, actorId: principal.userId, action: 'announcement.created', entityType: 'driver_announcement', entityId: row!.id, after: { title: input.title } });
      return { id: row!.id, title: row!.title, body: row!.body, created_at: row!.createdAt };
    },

    async driverList(principal: Principal) {
      const { driver } = await requireOwnDriver(db, principal, 'drivers.profile.read.own');
      const rows = await db.select({ id: driverAnnouncements.id, title: driverAnnouncements.title, body: driverAnnouncements.body, created_at: driverAnnouncements.createdAt, read_at: driverAnnouncementReads.readAt })
        .from(driverAnnouncements)
        .leftJoin(driverAnnouncementReads, and(eq(driverAnnouncementReads.announcementId, driverAnnouncements.id), eq(driverAnnouncementReads.driverId, driver.id)))
        .where(isNull(driverAnnouncements.deletedAt))
        .orderBy(desc(driverAnnouncements.createdAt)).limit(20);
      return rows.map((row) => ({ id: row.id, title: row.title, body: row.body, created_at: row.created_at, read: Boolean(row.read_at) }));
    },

    async markRead(principal: Principal, announcementId: string) {
      const { driver } = await requireOwnDriver(db, principal, 'drivers.profile.read.own');
      await db.insert(driverAnnouncementReads).values({ announcementId, driverId: driver.id }).onConflictDoNothing();
      return { read: true };
    },
  };
}
export type AnnouncementService = ReturnType<typeof createAnnouncementService>;
