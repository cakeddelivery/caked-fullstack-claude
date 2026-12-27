import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, desc, eq, gte, ilike, lt, or, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import type { Database } from '../../db/client.js';
import { auditLogs, users } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { decodeCursor, pageOf, pageQuery, pageOffset } from '../../shared/pagination.js';
import type { Principal } from '../auth/service.js';
import { authorize } from '../rbac/policy.js';

/**
 * Audit log viewer (Owner only, `owner.users.manage`). Read-only: every change in the app already writes an audit row inside the same
 * transaction; this is the screen to read them. Before/after snapshots are only returned for one row at a time, and any field whose
 * name looks like a secret is masked, so the screen can never become a way to read a password hash, token, PIN or code.
 */
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => !Number.isNaN(Date.parse(value + 'T00:00:00Z')), 'invalid date');
/** Escaped, not stripped: action names contain underscores (`session.refresh_reuse_detected`). */
const like = (value: string) => '%' + value.replace(/[%_\\]/g, '\\$&') + '%';
const listQuery = pageQuery.extend({
  action: z.string().trim().max(80).optional(), entity_type: z.string().trim().max(60).optional(), actor: z.string().trim().max(80).optional(),
  q: z.string().trim().max(80).optional(), from: isoDate.optional(), to: isoDate.optional(), source: z.enum(['human', 'system', 'ai']).optional(),
}).strict();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const idParams = z.object({ id: z.string().uuid() }).strict();

const SECRET_KEY = /pass(word)?|secret|token|hash|salt|credential|authorization|api[_-]?key|private[_-]?key|(^|[_-])(pin|otp)($|[_-])|(otp|verification|auth)[_-]?code/i;
const MASK = '••••••';
/** Replaces the value of every secret-looking key, at any depth. Exported for the test. */
export function maskSecrets(value: unknown, depth = 0): unknown {
  if (depth > 8) return '…';
  if (Array.isArray(value)) return value.map((item) => maskSecrets(item, depth + 1));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, SECRET_KEY.test(key) ? MASK : maskSecrets(item, depth + 1)]));
  return value;
}

/** Jakarta calendar day boundaries (UTC+7, no daylight saving) as instants. */
const dayStart = (date: string): Date => new Date(date + 'T00:00:00+07:00');
const nextDay = (date: string): Date => new Date(dayStart(date).getTime() + 86_400_000);

export function createAuditLogService(db: Database) {
  const row = {
    id: auditLogs.id, occurred_at: auditLogs.occurredAt, action: auditLogs.action, entity_type: auditLogs.entityType, entity_id: auditLogs.entityId, source: auditLogs.source,
    actor_type: auditLogs.actorType, actor_id: auditLogs.actorId, actor_name: users.displayName, correlation_id: auditLogs.correlationId,
  };
  return {
    async list(principal: Principal, query: z.infer<typeof listQuery>) {
      await authorize(db, principal.userId, principal.sessionId, 'owner.users.manage');
      const cursor = decodeCursor(query.cursor);
      // Stored with microseconds but the cursor carries milliseconds: compare and sort on the millisecond value so rows inside one millisecond are never skipped.
      const ms = sql`date_trunc('milliseconds', ${auditLogs.occurredAt})`;
      const filters: (SQL | undefined)[] = [
        query.action ? ilike(auditLogs.action, like(query.action)) : undefined,
        query.entity_type ? eq(auditLogs.entityType, query.entity_type) : undefined,
        query.source ? eq(auditLogs.source, query.source) : undefined,
        query.actor ? ilike(users.displayName, like(query.actor)) : undefined,
        query.q ? or(ilike(auditLogs.action, like(query.q)), ilike(auditLogs.correlationId, like(query.q)), UUID.test(query.q) ? eq(auditLogs.entityId, query.q) : undefined) : undefined,
        query.from ? gte(auditLogs.occurredAt, dayStart(query.from)) : undefined,
        query.to ? lt(auditLogs.occurredAt, nextDay(query.to)) : undefined,
        cursor ? or(sql`${ms} < ${cursor.t}::timestamptz`, and(sql`${ms} = ${cursor.t}::timestamptz`, lt(auditLogs.id, cursor.id))) : undefined,
      ];
      const rows = await db.select(row).from(auditLogs).leftJoin(users, eq(users.id, auditLogs.actorId))
        .where(and(...filters)).orderBy(desc(ms), desc(auditLogs.id)).limit(query.limit + 1).offset(pageOffset(query));
      return pageOf(rows, query.limit, (item) => ({ t: item.occurred_at.toISOString(), id: item.id }));
    },
    async detail(principal: Principal, id: string) {
      await authorize(db, principal.userId, principal.sessionId, 'owner.users.manage');
      const [found] = await db.select({ ...row, before: auditLogs.beforeData, after: auditLogs.afterData, metadata: auditLogs.metadata }).from(auditLogs).leftJoin(users, eq(users.id, auditLogs.actorId)).where(eq(auditLogs.id, id));
      if (!found) throw new AppError(404, 'NOT_FOUND', 'Catatan audit tidak ditemukan.');
      return { ...found, before: maskSecrets(found.before), after: maskSecrets(found.after), metadata: maskSecrets(found.metadata) };
    },
    /** Distinct action and entity names seen in the last 30 days, for the filter lists. */
    async facets(principal: Principal) {
      await authorize(db, principal.userId, principal.sessionId, 'owner.users.manage');
      const since = new Date(Date.now() - 30 * 86_400_000);
      const actions = await db.selectDistinct({ value: auditLogs.action }).from(auditLogs).where(gte(auditLogs.occurredAt, since)).orderBy(auditLogs.action).limit(2000);
      const entities = await db.selectDistinct({ value: auditLogs.entityType }).from(auditLogs).where(gte(auditLogs.occurredAt, since)).orderBy(auditLogs.entityType).limit(100);
      return { actions: actions.map((item) => item.value), entity_types: entities.map((item) => item.value) };
    },
    /** Opening the detail of someone's change is itself recorded, so the viewer leaves a trail too. */
    async recordView(principal: Principal, id: string, requestId: string) {
      await writeAudit(db, { correlationId: requestId, actorId: principal.userId, action: 'audit.view', entityType: 'audit_log', entityId: id });
    },
  };
}

export function registerAuditLogRoutes(app: FastifyInstance, db: Database, authenticate: (request: FastifyRequest) => Promise<Principal>): void {
  const service = createAuditLogService(db);
  const limit = { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } };
  app.get('/api/v1/admin/audit-logs', limit, async (request) => { const result = await service.list(await authenticate(request), listQuery.parse(request.query)); return { data: result.data, meta: { request_id: request.id, page: result.page } }; });
  app.get('/api/v1/admin/audit-logs/facets', limit, async (request) => ({ data: await service.facets(await authenticate(request)), meta: { request_id: request.id } }));
  app.get('/api/v1/admin/audit-logs/:id', limit, async (request) => {
    const principal = await authenticate(request);
    const { id } = idParams.parse(request.params);
    const data = await service.detail(principal, id);
    await service.recordView(principal, id, request.id);
    return { data, meta: { request_id: request.id } };
  });
}
