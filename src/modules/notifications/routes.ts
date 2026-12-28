import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, desc, eq, lt, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Database } from '../../db/client.js';
import { notificationOutbox } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { countByColumn, decodeCursor, pageOf, pageQuery, withStats, pageOffset } from '../../shared/pagination.js';
import type { Principal } from '../auth/service.js';
import { authorize } from '../rbac/policy.js';
import { outboxKindLabel } from './whatsapp-switches.js';

const listQuery = pageQuery.extend({ status: z.enum(['PENDING', 'SENT', 'FAILED', 'EXPIRED']).optional() });

/** Support needs to recognise a number, not read it: the middle digits are hidden. */
const mask = (phone: string): string => (phone.length > 8 ? phone.slice(0, 5) + '•'.repeat(phone.length - 8) + phone.slice(-3) : phone);

export function registerNotificationRoutes(app: FastifyInstance, db: Database, authenticate: Authenticate) {
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  const view = (row: typeof notificationOutbox.$inferSelect) => ({
    id: row.id, kind: row.kind, label: outboxKindLabel(row.kind), recipient: row.channel === 'PUSH' ? 'Notifikasi aplikasi' : mask(row.recipient), status: row.status, attempts: row.attempts, last_error: row.lastError, created_at: row.createdAt, sent_at: row.sentAt,
    next_attempt_at: row.status === 'PENDING' ? row.nextAttemptAt : null, can_retry: row.status === 'FAILED' && row.body !== '',
  });

  app.get('/api/v1/admin/notifications', async (request) => {
    const principal = await authenticate(request);
    await authorize(db, principal.userId, principal.sessionId, 'notifications.manage');
    const query = listQuery.parse(request.query);
    const cursor = decodeCursor(query.cursor);
    const rows = await db.select().from(notificationOutbox).where(and(query.status ? eq(notificationOutbox.status, query.status) : undefined,
      cursor ? or(lt(notificationOutbox.createdAt, new Date(cursor.t)), and(eq(notificationOutbox.createdAt, new Date(cursor.t)), lt(notificationOutbox.id, cursor.id))) : undefined))
      .orderBy(desc(notificationOutbox.createdAt), desc(notificationOutbox.id)).limit(query.limit + 1).offset(pageOffset(query));
    const page = withStats(pageOf(rows.map(view), query.limit, (row) => ({ t: row.created_at.toISOString(), id: row.id })), { counts: await countByColumn(db, notificationOutbox, notificationOutbox.status) });
    return { data: page.data, meta: { request_id: request.id, page: page.page } };
  });

  app.post('/api/v1/admin/notifications/:notification_id/retry', async (request) => {
    const principal = await authenticate(request);
    const { notification_id } = z.object({ notification_id: z.string().uuid() }).parse(request.params);
    return db.transaction(async (tx) => {
      const actor = await authorize(tx, principal.userId, principal.sessionId, 'notifications.manage');
      const [row] = await tx.select().from(notificationOutbox).where(eq(notificationOutbox.id, notification_id)).for('update');
      if (!row) throw new AppError(404, 'NOT_FOUND', 'Pesan tidak ditemukan.');
      if (row.status !== 'FAILED' || row.body === '') throw new AppError(422, 'NOTIFICATION_NOT_RETRYABLE', 'Hanya pesan gagal yang isinya masih tersimpan yang dapat dikirim ulang.');
      const now = new Date();
      const [updated] = await tx.update(notificationOutbox).set({ status: 'PENDING', attempts: 0, nextAttemptAt: now, expiresAt: new Date(now.getTime() + 24 * 60 * 60 * 1000), lastError: null }).where(eq(notificationOutbox.id, row.id)).returning();
      await writeAudit(tx, { correlationId: request.id, actorId: actor.user.id, action: 'notification.retry_requested', entityType: 'notification', entityId: row.id, before: { status: 'FAILED' }, after: { status: 'PENDING' } });
      return envelope(request, view(updated!));
    });
  });

  app.get('/api/v1/admin/notifications/summary', async (request) => {
    const principal = await authenticate(request);
    await authorize(db, principal.userId, principal.sessionId, 'notifications.manage');
    const rows = await db.select({ status: notificationOutbox.status, total: sql<number>`count(*)::int` }).from(notificationOutbox).where(sql`${notificationOutbox.createdAt} > now() - interval '7 days'`).groupBy(notificationOutbox.status);
    return envelope(request, Object.fromEntries(rows.map((row) => [row.status, row.total])));
  });
}

type Authenticate = (request: FastifyRequest) => Promise<Principal>;
