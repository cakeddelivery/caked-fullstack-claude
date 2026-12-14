import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { randomBytes, randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Database } from '../../db/client.js';
import { roles, staffApplications, staffInviteLinks, userPasswords, userRoles, users } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { withIdempotency } from '../../shared/idempotency.js';
import { normalizeWhatsapp, safeHash, hashSecret } from '../../shared/security.js';
import type { Principal } from '../auth/service.js';
import { authorize } from './policy.js';

/**
 * Permanent staff registration links (Cak Ed, 14 Des 2026). Each staff role has ONE link whose token never expires; only the Owner
 * can reset it. A registrant lands as a PENDING applicant and becomes an account only when the Owner approves (same idea as driver
 * and merchant registration). The password the registrant picks is stored hashed and is the login once approved.
 */
export const STAFF_INVITE_ROLES = ['OPS_ADMIN', 'HRD', 'FINANCE_ADMIN'] as const;
type StaffRole = (typeof STAFF_INVITE_ROLES)[number];
export const STAFF_ROLE_NAME: Record<StaffRole, string> = { OPS_ADMIN: 'Admin OPS', HRD: 'HRD', FINANCE_ADMIN: 'Admin Keuangan' };

const phone = z.string().min(8).max(30).transform(normalizeWhatsapp).pipe(z.string().regex(/^\+[1-9]\d{7,14}$/));
const password = z.string().min(8, 'Kata sandi minimal 8 karakter.').max(128).regex(/[A-Za-z]/, 'Kata sandi harus memuat huruf dan angka.').regex(/\d/, 'Kata sandi harus memuat huruf dan angka.');
export const staffApplicationSchema = z.object({
  display_name: z.string().trim().min(2).max(120), whatsapp_number: phone, email: z.string().trim().toLowerCase().email().max(200), password, consent: z.literal(true),
}).strict();
const decideSchema = z.object({ note: z.string().trim().min(3).max(500).optional() }).strict();
const rejectSchema = z.object({ note: z.string().trim().min(3).max(500) }).strict();
const tokenParam = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{20,64}$/) });

const newToken = () => randomBytes(24).toString('base64url');
const NOT_FOUND = () => new AppError(404, 'NOT_FOUND', 'Link pendaftaran ini tidak dikenal atau sudah diganti. Minta link terbaru ke Owner.');
const IDENTITY_TAKEN = () => new AppError(409, 'APPLICATION_NOT_ALLOWED', 'Pendaftaran tidak dapat diproses. Pastikan nomor WhatsApp dan email belum dipakai akun lain atau pendaftaran lain yang masih menunggu.');

export function createStaffInviteService(db: Database) {
  /** Makes sure every role has its link (created once, the first time the Owner opens the panel). */
  async function ensureLinks() {
    for (const role of STAFF_INVITE_ROLES) await db.insert(staffInviteLinks).values({ roleCode: role, token: newToken() }).onConflictDoNothing();
    return db.select().from(staffInviteLinks);
  }
  const shapeApplication = (row: typeof staffApplications.$inferSelect) => ({
    id: row.id, role_code: row.roleCode, role_name: STAFF_ROLE_NAME[row.roleCode as StaffRole] ?? row.roleCode, status: row.status, display_name: row.displayName, whatsapp_number: row.whatsappNumber, email: row.email,
    submitted_at: row.submittedAt, reviewed_at: row.reviewedAt, review_note: row.reviewNote, user_id: row.userId,
  });
  return {
    async links(principal: Principal) {
      await authorize(db, principal.userId, principal.sessionId, 'owner.users.manage');
      const rows = await ensureLinks();
      return STAFF_INVITE_ROLES.map((role) => { const row = rows.find((item) => item.roleCode === role)!; return { role_code: role, role_name: STAFF_ROLE_NAME[role], token: row.token, path: '/daftar-staf/' + row.token, rotated_at: row.rotatedAt }; });
    },
    async reset(principal: Principal, role: StaffRole, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'owner.users.manage', true);
        const now = new Date();
        const token = newToken();
        await tx.insert(staffInviteLinks).values({ roleCode: role, token, rotatedAt: now }).onConflictDoUpdate({ target: staffInviteLinks.roleCode, set: { token, rotatedAt: now } });
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'owner.staff_invite.reset', entityType: 'staff_invite_link', entityId: actor.user.id, after: { role } });
        return { role_code: role, role_name: STAFF_ROLE_NAME[role], token, path: '/daftar-staf/' + token, rotated_at: now };
      });
    },
    async describe(token: string) {
      const [row] = await db.select({ roleCode: staffInviteLinks.roleCode }).from(staffInviteLinks).where(eq(staffInviteLinks.token, token));
      if (!row) throw NOT_FOUND();
      return { role_code: row.roleCode, role_name: STAFF_ROLE_NAME[row.roleCode as StaffRole] };
    },
    async submit(token: string, input: z.infer<typeof staffApplicationSchema>, requestId: string) {
      const passwordHash = await hashSecret(input.password);
      const lowered = input.password.toLowerCase();
      if (lowered === input.email || input.password.replace(/\D/g, '') === input.whatsapp_number.replace(/\D/g, '')) throw new AppError(422, 'PASSWORD_TOO_WEAK', 'Kata sandi tidak boleh sama dengan email atau nomor WhatsApp.');
      return db.transaction(async (tx) => {
        const [link] = await tx.select({ roleCode: staffInviteLinks.roleCode }).from(staffInviteLinks).where(eq(staffInviteLinks.token, token));
        if (!link) throw NOT_FOUND();
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'staff-application:' + input.whatsapp_number}))`);
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'staff-application:' + input.email}))`);
        const [userHit] = await tx.select({ id: users.id }).from(users).where(and(isNull(users.deletedAt), sql`(${users.whatsappNumber} = ${input.whatsapp_number} or lower(${users.email}) = ${input.email})`)).limit(1);
        const [pendingHit] = await tx.select({ id: staffApplications.id }).from(staffApplications).where(and(eq(staffApplications.status, 'PENDING'), sql`(${staffApplications.whatsappNumber} = ${input.whatsapp_number} or lower(${staffApplications.email}) = ${input.email})`)).limit(1);
        if (userHit || pendingHit) throw IDENTITY_TAKEN();
        const [created] = await tx.insert(staffApplications).values({ roleCode: link.roleCode, displayName: input.display_name, whatsappNumber: input.whatsapp_number, email: input.email, passwordHash }).returning({ id: staffApplications.id, status: staffApplications.status });
        await writeAudit(tx, { correlationId: requestId, actorId: null, action: 'staff_application.submitted', entityType: 'staff_application', entityId: created!.id, after: { role: link.roleCode, display_name: input.display_name } });
        return { id: created!.id, status: created!.status, role_name: STAFF_ROLE_NAME[link.roleCode as StaffRole] };
      });
    },
    async list(principal: Principal, status: 'PENDING' | 'APPROVED' | 'REJECTED') {
      await authorize(db, principal.userId, principal.sessionId, 'owner.users.manage');
      const rows = await db.select().from(staffApplications).where(eq(staffApplications.status, status)).orderBy(desc(staffApplications.submittedAt)).limit(100);
      return rows.map(shapeApplication);
    },
    async approve(principal: Principal, applicationId: string, note: string | undefined, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'owner.users.manage', true);
        const [application] = await tx.select().from(staffApplications).where(eq(staffApplications.id, applicationId)).for('update');
        if (!application) throw new AppError(404, 'NOT_FOUND', 'Pendaftaran tidak ditemukan.');
        if (application.status !== 'PENDING') throw new AppError(422, 'APPLICATION_INVALID_STATE', 'Pendaftaran ini sudah diproses.', { current_status: application.status });
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${application.whatsappNumber}))`);
        const [taken] = await tx.select({ id: users.id }).from(users).where(and(isNull(users.deletedAt), sql`(${users.whatsappNumber} = ${application.whatsappNumber} or lower(${users.email}) = ${application.email.toLowerCase()})`)).limit(1);
        if (taken) throw new AppError(409, 'IDENTITY_TAKEN', 'Nomor WhatsApp atau email pendaftar kini sudah dipakai akun lain. Tolak pendaftaran ini.');
        const [role] = await tx.select({ id: roles.id }).from(roles).where(and(eq(roles.code, application.roleCode), isNull(roles.deletedAt), eq(roles.status, 'ACTIVE')));
        if (!role) throw new AppError(503, 'SERVICE_NOT_READY', 'Role belum tersedia. Jalankan seed RBAC.');
        const now = new Date();
        const [user] = await tx.insert(users).values({ userType: application.roleCode, displayName: application.displayName, whatsappNumber: application.whatsappNumber, email: application.email.toLowerCase() }).returning();
        await tx.insert(userRoles).values({ userId: user!.id, roleId: role.id, scopeType: 'GLOBAL', scopeId: null, assignedBy: actor.user.id, reason: 'Pendaftaran staf lewat link disetujui Owner', effectiveFrom: now });
        await tx.insert(userPasswords).values({ userId: user!.id, passwordHash: application.passwordHash, mustChange: false });
        await tx.update(users).set({ permissionsVersion: randomUUID(), updatedAt: now }).where(eq(users.id, user!.id));
        await tx.update(staffApplications).set({ status: 'APPROVED', reviewedBy: actor.user.id, reviewedAt: now, reviewNote: note ?? null, userId: user!.id }).where(eq(staffApplications.id, application.id));
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'staff_application.approved', entityType: 'staff_application', entityId: application.id, before: { status: 'PENDING' }, after: { status: 'APPROVED', user_id: user!.id, role: application.roleCode } });
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'role.assigned', entityType: 'user', entityId: user!.id, after: { role: application.roleCode, scope: 'GLOBAL' } });
        return { application_id: application.id, status: 'APPROVED', user_id: user!.id, role: application.roleCode };
      });
    },
    async reject(principal: Principal, applicationId: string, note: string, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'owner.users.manage', true);
        const [application] = await tx.select({ id: staffApplications.id, status: staffApplications.status }).from(staffApplications).where(eq(staffApplications.id, applicationId)).for('update');
        if (!application) throw new AppError(404, 'NOT_FOUND', 'Pendaftaran tidak ditemukan.');
        if (application.status !== 'PENDING') throw new AppError(422, 'APPLICATION_INVALID_STATE', 'Pendaftaran ini sudah diproses.', { current_status: application.status });
        await tx.update(staffApplications).set({ status: 'REJECTED', reviewedBy: actor.user.id, reviewedAt: new Date(), reviewNote: note }).where(eq(staffApplications.id, applicationId));
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'staff_application.rejected', entityType: 'staff_application', entityId: applicationId, before: { status: 'PENDING' }, after: { status: 'REJECTED' } });
        return { application_id: applicationId, status: 'REJECTED' };
      });
    },
  };
}

export function registerStaffInviteRoutes(app: FastifyInstance, db: Database, authenticate: (request: FastifyRequest) => Promise<Principal>): void {
  const service = createStaffInviteService(db);
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  const key = (request: FastifyRequest): string | undefined => { const value = request.headers['idempotency-key']; return typeof value === 'string' ? value : undefined; };
  const idParam = (params: unknown) => z.object({ application_id: z.string().uuid() }).parse(params).application_id;

  app.get('/api/v1/owner/staff-invites', async (request) => envelope(request, await service.links(await authenticate(request))));
  app.post('/api/v1/owner/staff-invites/:role_code/reset', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (request) => {
    const principal = await authenticate(request);
    const { role_code } = z.object({ role_code: z.enum(STAFF_INVITE_ROLES) }).parse(request.params);
    return envelope(request, await service.reset(principal, role_code, request.id));
  });
  app.get('/api/v1/owner/staff-applications', async (request) => {
    const principal = await authenticate(request);
    const { status } = z.object({ status: z.enum(['PENDING', 'APPROVED', 'REJECTED']).default('PENDING') }).parse(request.query);
    return envelope(request, await service.list(principal, status));
  });
  app.post('/api/v1/owner/staff-applications/:application_id/approve', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (request) => {
    const principal = await authenticate(request);
    return envelope(request, await service.approve(principal, idParam(request.params), decideSchema.parse(request.body ?? {}).note, request.id));
  });
  app.post('/api/v1/owner/staff-applications/:application_id/reject', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (request) => {
    const principal = await authenticate(request);
    return envelope(request, await service.reject(principal, idParam(request.params), rejectSchema.parse(request.body).note, request.id));
  });
  app.get('/api/v1/public/staff-invites/:token', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (request) => envelope(request, await service.describe(tokenParam.parse(request.params).token)));
  app.post('/api/v1/public/staff-invites/:token/applications', { config: { rateLimit: { max: 5, timeWindow: '1 hour' } } }, async (request, reply) => {
    const { token } = tokenParam.parse(request.params);
    const input = staffApplicationSchema.parse(request.body);
    const result = await withIdempotency(db, { actorKey: 'public', path: '/public/staff-invites/applications', key: key(request), payload: safeHash(JSON.stringify({ token, ...input, password: undefined })) }, async () => ({
      status: 201, body: envelope(request, await service.submit(token, input, request.id)),
    }));
    if (result.replayed) reply.header('idempotent-replayed', 'true');
    return reply.code(result.status).send(result.body ?? envelope(request, null));
  });
}
