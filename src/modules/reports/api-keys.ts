import { createHash, randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Database } from '../../db/client.js';
import { serviceApiKeys } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { businessDate, previousBusinessDate } from '../../shared/time.js';
import type { Principal } from '../auth/service.js';
import { authorize } from '../rbac/policy.js';
import { buildDailyReport, type DailyReport } from './daily-report.js';

/**
 * API keys for Hermes (Owner, 6 Okt 2026): 90 days by default, a daily request quota, revocable, and only for the daily
 * report. The key is shown once; the database keeps a SHA-256 hash. Each use is counted against today's quota.
 */
type Authenticate = (request: FastifyRequest) => Promise<Principal>;

const KEY_PREFIX = 'cak_';
const KEY_HEADER = 'x-cak-api-key';
const ROLE_PERMISSION: Record<string, string> = { REPORT_READER: 'reports.daily.read' };
const DEFAULT_DAYS = 90;
const DEFAULT_QUOTA = 30;

const hashKey = (key: string): string => createHash('sha256').update(key).digest('hex');

export type KeyStatus = 'ACTIVE' | 'EXPIRED' | 'REVOKED';

export function keyStatus(row: { revokedAt: Date | null; expiresAt: Date }, now = new Date()): KeyStatus {
  if (row.revokedAt) return 'REVOKED';
  return row.expiresAt.getTime() <= now.getTime() ? 'EXPIRED' : 'ACTIVE';
}

/** The dashboard view: remaining days, today's usage against the quota, last use. Never the key or its hash. */
export function keyView(row: typeof serviceApiKeys.$inferSelect, now = new Date()) {
  const today = businessDate(now);
  const used = row.usageDate === today ? row.usageCount : 0;
  const daysLeft = Math.max(0, Math.ceil((row.expiresAt.getTime() - now.getTime()) / (24 * 60 * 60 * 1000)));
  return {
    id: row.id, name: row.name, status: keyStatus(row, now), created_at: row.createdAt, expires_at: row.expiresAt, days_left: daysLeft,
    daily_quota: row.dailyQuota, used_today: used, remaining_today: Math.max(0, row.dailyQuota - used), last_used_at: row.lastUsedAt,
  };
}

/** Checks the key, counts one use against today's quota, and returns the role's permission. */
export async function useApiKey(db: Database, key: string, now = new Date()): Promise<{ id: string; permission: string }> {
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(serviceApiKeys).where(eq(serviceApiKeys.keyHash, hashKey(key))).for('update');
    if (!row || keyStatus(row, now) !== 'ACTIVE') throw new AppError(401, 'UNAUTHENTICATED', 'API key tidak berlaku.');
    const permission = ROLE_PERMISSION[row.roleCode];
    if (!permission) throw new AppError(403, 'FORBIDDEN', 'API key ini tidak punya izin.');
    const today = businessDate(now);
    const used = row.usageDate === today ? row.usageCount : 0;
    if (used >= row.dailyQuota) throw new AppError(429, 'API_QUOTA_EXCEEDED', 'Kuota API hari ini sudah habis. Coba lagi besok.', { daily_quota: row.dailyQuota });
    await tx.update(serviceApiKeys).set({ usageDate: today, usageCount: used + 1, lastUsedAt: now }).where(eq(serviceApiKeys.id, row.id));
    return { id: row.id, permission };
  });
}

/** The operational scope: everything except the money (commission, omset, payments awaiting verification). */
export function operationalOnly(report: DailyReport): Omit<DailyReport, 'omset' | 'commission' | 'payments_waiting_verification'> {
  const { omset, commission, payments_waiting_verification, ...rest } = report;
  void omset; void commission; void payments_waiting_verification;
  return rest;
}

const createSchema = z.object({
  name: z.string().trim().min(3).max(60),
  days: z.number().int().min(1).max(365).default(DEFAULT_DAYS),
  daily_quota: z.number().int().min(1).max(1000).default(DEFAULT_QUOTA),
}).strict();

export function registerApiKeyRoutes(app: FastifyInstance, db: Database, authenticate: Authenticate): void {
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });

  // Owner dashboard: the list with quota and remaining validity.
  app.get('/api/v1/owner/api-keys', async (request) => {
    const principal = await authenticate(request);
    await authorize(db, principal.userId, principal.sessionId, 'owner.users.manage');
    const rows = await db.select().from(serviceApiKeys).orderBy(desc(serviceApiKeys.createdAt));
    return envelope(request, rows.map((row) => keyView(row)));
  });

  // Create: the key is returned once, and never stored in clear.
  app.post('/api/v1/owner/api-keys', async (request, reply) => {
    const principal = await authenticate(request);
    const input = createSchema.parse(request.body);
    return db.transaction(async (tx) => {
      await authorize(tx, principal.userId, principal.sessionId, 'owner.users.manage', true);
      const key = KEY_PREFIX + randomBytes(32).toString('base64url');
      const now = new Date();
      const [row] = await tx.insert(serviceApiKeys).values({
        name: input.name, keyHash: hashKey(key), roleCode: 'REPORT_READER', expiresAt: new Date(now.getTime() + input.days * 24 * 60 * 60 * 1000),
        dailyQuota: input.daily_quota, createdBy: principal.userId,
      }).returning();
      await writeAudit(tx, { correlationId: request.id, actorId: principal.userId, action: 'api_key.created', entityType: 'service_api_key', entityId: row!.id, after: { name: input.name, days: input.days, daily_quota: input.daily_quota } });
      reply.code(201);
      return envelope(request, { ...keyView(row!, now), key });
    });
  });

  app.post('/api/v1/owner/api-keys/:id/revoke', async (request) => {
    const principal = await authenticate(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    return db.transaction(async (tx) => {
      await authorize(tx, principal.userId, principal.sessionId, 'owner.users.manage', true);
      const [row] = await tx.select().from(serviceApiKeys).where(eq(serviceApiKeys.id, id)).for('update');
      if (!row) throw new AppError(404, 'NOT_FOUND', 'API key tidak ditemukan.');
      if (!row.revokedAt) {
        await tx.update(serviceApiKeys).set({ revokedAt: new Date() }).where(eq(serviceApiKeys.id, id));
        await writeAudit(tx, { correlationId: request.id, actorId: principal.userId, action: 'api_key.revoked', entityType: 'service_api_key', entityId: id, before: { status: 'ACTIVE' }, after: { status: 'REVOKED' } });
      }
      const [after] = await tx.select().from(serviceApiKeys).where(eq(serviceApiKeys.id, id));
      return envelope(request, keyView(after!));
    });
  });

  // The daily report: a session with settlement access gets the full report; an API key gets the operational one.
  app.get('/api/v1/reports/daily', async (request) => {
    const query = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).strict().parse(request.query);
    const date = query.date ?? previousBusinessDate(businessDate());
    const key = request.headers[KEY_HEADER];
    if (typeof key === 'string' && key.startsWith(KEY_PREFIX)) {
      await useApiKey(db, key);
      return envelope(request, operationalOnly(await buildDailyReport(db, date)));
    }
    const principal = await authenticate(request);
    await authorize(db, principal.userId, principal.sessionId, 'settlements.read.all');
    return envelope(request, await buildDailyReport(db, date));
  });
}
