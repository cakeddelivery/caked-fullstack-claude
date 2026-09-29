import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Database } from '../../db/client.js';
import { roles, sessions, userRoles, users } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { withIdempotency } from '../../shared/idempotency.js';
import { normalizeWhatsapp, safeHash } from '../../shared/security.js';
import type { Principal } from '../auth/service.js';
import { authorize } from './policy.js';

/**
 * Owner-only, direct staff onboarding (Owner decision, 29 Sep 2026): the RBAC governance module (service.ts) always
 * requires a SECOND Owner to approve a proposal (segregation of duties), which is unusable for a deployment with a
 * single Owner account. This is a separate, narrower path — Owner alone, elevated session required, restricted to
 * OPS_ADMIN and FINANCE_ADMIN only (never OWNER) — for exactly that reason. It never touches the ai_action_requests
 * governance flow, which stays intact for anything requiring the two-person control once a second Owner exists.
 */
const phone = z.string().min(8).max(30).transform(normalizeWhatsapp).pipe(z.string().regex(/^\+[1-9]\d{7,14}$/));
const STAFF_ROLE_CODES = ['OPS_ADMIN', 'FINANCE_ADMIN'] as const;
export const staffAccountSchema = z.object({
  display_name: z.string().trim().min(2).max(120),
  whatsapp_number: phone,
  email: z.string().trim().toLowerCase().email().max(200),
  role_code: z.enum(STAFF_ROLE_CODES),
}).strict();
export const staffStatusSchema = z.object({ status: z.enum(['ACTIVE', 'INACTIVE']), reason: z.string().trim().min(3).max(300) }).strict();

export function createStaffAccountService(db: Database) {
  return {
    async create(principal: Principal, input: z.infer<typeof staffAccountSchema>, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'owner.users.manage', true);
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${input.whatsapp_number}))`);
        const [phoneTaken] = await tx.select({ id: users.id }).from(users).where(and(eq(users.whatsappNumber, input.whatsapp_number), isNull(users.deletedAt)));
        if (phoneTaken) throw new AppError(409, 'IDENTITY_TAKEN', 'Nomor WhatsApp ini sudah dipakai akun lain.');
        const [emailTaken] = await tx.select({ id: users.id }).from(users).where(and(eq(users.email, input.email), isNull(users.deletedAt)));
        if (emailTaken) throw new AppError(409, 'IDENTITY_TAKEN', 'Email ini sudah dipakai akun lain.');
        const [role] = await tx.select({ id: roles.id }).from(roles).where(and(eq(roles.code, input.role_code), isNull(roles.deletedAt), eq(roles.status, 'ACTIVE')));
        if (!role) throw new AppError(503, 'SERVICE_NOT_READY', 'Role belum tersedia. Jalankan seed RBAC.');
        const now = new Date();
        const [user] = await tx.insert(users).values({ userType: input.role_code, displayName: input.display_name, whatsappNumber: input.whatsapp_number, email: input.email }).returning();
        await tx.insert(userRoles).values({ userId: user!.id, roleId: role.id, scopeType: 'GLOBAL', scopeId: null, assignedBy: actor.user.id, reason: 'Ditambahkan langsung oleh Owner (tanpa persetujuan kedua, hanya satu akun Owner aktif)', effectiveFrom: now });
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'owner.staff_account.created', entityType: 'user', entityId: user!.id, after: { display_name: input.display_name, role: input.role_code } });
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'role.assigned', entityType: 'user', entityId: user!.id, after: { role: input.role_code, scope: 'GLOBAL' } });
        return { user_id: user!.id, display_name: user!.displayName, email: user!.email, whatsapp_number: user!.whatsappNumber, role: input.role_code };
      });
    },

    /**
     * Owner alone, elevated, may flip a staff account between ACTIVE and INACTIVE — the same direct path as
     * creation, and for the same reason (no second Owner to approve UPDATE_USER through the governance module).
     * Restricted to accounts that currently hold OPS_ADMIN or FINANCE_ADMIN (GLOBAL, active) — never Owner, and never
     * Driver/Merchant/Customer, which already have their own dedicated status flows with their own business rules.
     */
    async setStatus(principal: Principal, targetId: string, input: z.infer<typeof staffStatusSchema>, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'owner.users.manage', true);
        const [target] = await tx.select({ id: users.id, displayName: users.displayName, status: users.status }).from(users).where(and(eq(users.id, targetId), isNull(users.deletedAt))).for('update');
        if (!target) throw new AppError(404, 'NOT_FOUND', 'Pengguna tidak ditemukan.');
        const staffRoles = await tx.select({ roleCode: roles.code }).from(userRoles).innerJoin(roles, eq(roles.id, userRoles.roleId))
          .where(and(eq(userRoles.userId, targetId), eq(userRoles.scopeType, 'GLOBAL'), eq(userRoles.status, 'ACTIVE'), isNull(userRoles.revokedAt), isNull(userRoles.deletedAt), inArray(roles.code, STAFF_ROLE_CODES)));
        if (!staffRoles.length) throw new AppError(403, 'FORBIDDEN', 'Hanya akun Ops Admin atau Finance Admin yang statusnya bisa diubah lewat sini.');
        if (target.status === input.status) throw new AppError(409, 'NO_CHANGE', 'Status akun sudah seperti itu.');
        const now = new Date();
        await tx.update(users).set({ status: input.status, updatedAt: now }).where(eq(users.id, targetId));
        if (input.status === 'INACTIVE') await tx.update(sessions).set({ revokedAt: now }).where(and(eq(sessions.userId, targetId), isNull(sessions.revokedAt)));
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'owner.staff_account.status_changed', entityType: 'user', entityId: targetId, before: { status: target.status }, after: { status: input.status }, metadata: { reason: input.reason } });
        return { user_id: targetId, display_name: target.displayName, status: input.status };
      });
    },
  };
}

export function registerStaffAccountRoutes(app: FastifyInstance, db: Database, authenticate: (request: FastifyRequest) => Promise<Principal>): void {
  const service = createStaffAccountService(db);
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  const key = (request: FastifyRequest): string | undefined => { const value = request.headers['idempotency-key']; return typeof value === 'string' ? value : undefined; };
  app.post('/api/v1/owner/staff-accounts', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (request, reply) => {
    const principal = await authenticate(request);
    const input = staffAccountSchema.parse(request.body);
    const result = await withIdempotency(db, { actorKey: principal.userId ?? principal.sessionId, path: '/owner/staff-accounts', key: key(request), payload: safeHash(JSON.stringify(input)) }, async () => ({
      status: 201, body: envelope(request, await service.create(principal, input, request.id)),
    }));
    if (result.replayed) reply.header('idempotent-replayed', 'true');
    return reply.code(result.status).send(result.body ?? envelope(request, null));
  });
  app.patch('/api/v1/owner/staff-accounts/:user_id/status', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async request => {
    const principal = await authenticate(request);
    const { user_id } = z.object({ user_id: z.string().uuid() }).parse(request.params);
    const input = staffStatusSchema.parse(request.body);
    return envelope(request, await service.setStatus(principal, user_id, input, request.id));
  });
}
