import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Database } from '../../db/client.js';
import { fileAssets, roles, staffApplications, staffInviteLinks, userPasswords, userRoles, users } from '../../db/schema.js';
import type { FileStorage } from '../../adapters/storage.js';
import { decodeImageDataUrl } from '../../shared/images.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { withIdempotency } from '../../shared/idempotency.js';
import { normalizeWhatsapp, safeHash, hashSecret } from '../../shared/security.js';
import type { Principal } from '../auth/service.js';
import { queueStaffApprovedNotice } from '../notifications/triggers.js';
import { authorize } from './policy.js';

/**
 * Permanent staff registration link (Cak Ed, 14 Des 2026). ONE link for every staff Posisi whose token never expires; only the Owner
 * can reset it. A registrant picks the Posisi and lands as a PENDING applicant; it becomes an account only when HRD or the Owner approves (same idea as driver
 * and merchant registration). Registration asks for no password: on approval a random starting password is created, sent by WhatsApp
 * with the login link, and the first sign-in forces a new one (Cak Ed, 14 Des 2026).
 */
export const STAFF_INVITE_ROLES = ['OPS_ADMIN', 'HRD', 'FINANCE_ADMIN'] as const;
type StaffRole = (typeof STAFF_INVITE_ROLES)[number];
export const STAFF_ROLE_NAME: Record<StaffRole, string> = { OPS_ADMIN: 'Admin OPS', HRD: 'HRD', FINANCE_ADMIN: 'Admin Keuangan' };

const phone = z.string().min(8).max(30).transform(normalizeWhatsapp).pipe(z.string().regex(/^\+[1-9]\d{7,14}$/));
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Isi tanggal dengan benar.').refine((value) => !Number.isNaN(Date.parse(value)), 'Isi tanggal dengan benar.');
const roleCode = z.enum(STAFF_INVITE_ROLES);
export const staffApplicationSchema = z.object({
  role_code: roleCode, display_name: z.string().trim().min(2).max(120), nickname: z.string().trim().min(2).max(40), whatsapp_number: phone, email: z.string().trim().toLowerCase().email().max(200),
  address_text: z.string().trim().min(5).max(500), birth_place: z.string().trim().min(2).max(80),
  birth_date: isoDate.refine((value) => value < new Date().toISOString().slice(0, 10) && value > '1900-01-01', 'Tanggal lahir tidak masuk akal.'),
  nik: z.string().regex(/^\d{16}$/, 'NIK harus 16 digit angka.'),
  sim_photo: z.string().min(64).max(700_000), sim_expires_on: isoDate, consent: z.literal(true),
}).strict();
const decideSchema = z.object({ note: z.string().trim().min(3).max(500).optional(), role_code: roleCode.optional() }).strict();
const roleChangeSchema = z.object({ role_code: roleCode }).strict();
const rejectSchema = z.object({ note: z.string().trim().min(3).max(500) }).strict();
const tokenParam = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{20,64}$/) });

const newToken = () => randomBytes(24).toString('base64url');
/** Posisi that carry money or people powers: only the Owner may assign, change or take them away (audit 19 Des 2026, N28). HRD verifies applicants but cannot create these accounts. */
export const OWNER_ONLY_ROLES: readonly StaffRole[] = ['FINANCE_ADMIN', 'HRD'];
async function requireOwnerFor(tx: Parameters<typeof authorize>[0], principal: Principal, roles: readonly (string | null | undefined)[]): Promise<void> {
  if (!roles.some((role) => OWNER_ONLY_ROLES.includes(role as StaffRole))) return;
  try { await authorize(tx, principal.userId, principal.sessionId, 'owner.users.manage', true); }
  catch (error) {
    if (error instanceof AppError && error.statusCode === 403 && error.code === 'FORBIDDEN') throw new AppError(403, 'OWNER_REQUIRED', 'Posisi HRD dan Admin Keuangan hanya bisa ditetapkan atau diubah oleh Owner.');
    throw error;
  }
}
/** One-time starting password: random per person (letters and digits, no look-alike characters). The first login forces a new one. */
const ALPHABET = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789';
const startingPassword = () => 'Ed' + Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('') + String(randomInt(10));
const NOT_FOUND = () => new AppError(404, 'NOT_FOUND', 'Link pendaftaran ini tidak dikenal atau sudah diganti. Minta link terbaru ke HRD.');
const IDENTITY_TAKEN = () => new AppError(409, 'APPLICATION_NOT_ALLOWED', 'Pendaftaran tidak dapat diproses. Pastikan nomor WhatsApp dan email belum dipakai akun lain atau pendaftaran lain yang masih menunggu.');

export function createStaffInviteService(db: Database, storage: FileStorage) {
  /** The single link is created once, the first time the Owner opens the panel. */
  async function ensureLink() {
    await db.insert(staffInviteLinks).values({ roleCode: 'STAFF', token: newToken() }).onConflictDoNothing();
    const [row] = await db.select().from(staffInviteLinks).where(eq(staffInviteLinks.roleCode, 'STAFF'));
    return row!;
  }
  const rolesList = STAFF_INVITE_ROLES.map((code) => ({ code, name: STAFF_ROLE_NAME[code] }));
  const shapeApplication = (row: typeof staffApplications.$inferSelect) => ({
    id: row.id, role_code: row.roleCode, role_name: STAFF_ROLE_NAME[row.roleCode as StaffRole] ?? row.roleCode, status: row.status, display_name: row.displayName, nickname: row.nickname, whatsapp_number: row.whatsappNumber, email: row.email,
    submitted_at: row.submittedAt, reviewed_at: row.reviewedAt, review_note: row.reviewNote, user_id: row.userId,
    address_text: row.addressText, birth_place: row.birthPlace, birth_date: row.birthDate, nik: row.nik, sim_file_id: row.simAssetId, sim_expires_on: row.simExpiresOn,
  });
  return {
    async link(principal: Principal) {
      await authorize(db, principal.userId, principal.sessionId, 'staff.applications.review');
      const row = await ensureLink();
      return { token: row.token, path: '/daftar-staf/' + row.token, rotated_at: row.rotatedAt, roles: rolesList };
    },
    async reset(principal: Principal, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'owner.users.manage', true);
        const now = new Date();
        const token = newToken();
        await tx.insert(staffInviteLinks).values({ roleCode: 'STAFF', token, rotatedAt: now }).onConflictDoUpdate({ target: staffInviteLinks.roleCode, set: { token, rotatedAt: now } });
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'owner.staff_invite.reset', entityType: 'staff_invite_link', entityId: actor.user.id, after: { link: 'STAFF' } });
        return { token, path: '/daftar-staf/' + token, rotated_at: now, roles: rolesList };
      });
    },
    async describe(token: string) {
      const [row] = await db.select({ roleCode: staffInviteLinks.roleCode }).from(staffInviteLinks).where(eq(staffInviteLinks.token, token));
      if (!row) throw NOT_FOUND();
      return { roles: rolesList };
    },
    async submit(token: string, input: z.infer<typeof staffApplicationSchema>, requestId: string) {
      // The link is checked before any file is written, so a made-up token cannot leave stray photos in storage (audit 19 Des 2026, N29).
      const [linkRow] = await db.select({ roleCode: staffInviteLinks.roleCode }).from(staffInviteLinks).where(eq(staffInviteLinks.token, token));
      if (!linkRow) throw NOT_FOUND();
      const decoded = decodeImageDataUrl(input.sim_photo, 'sim_photo');
      const stored = await storage.put(decoded.bytes, decoded.extension, 'staff-applications');
      return db.transaction(async (tx) => {
        const [link] = await tx.select({ roleCode: staffInviteLinks.roleCode }).from(staffInviteLinks).where(eq(staffInviteLinks.token, token));
        if (!link) throw NOT_FOUND();
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'staff-application:' + input.whatsapp_number}))`);
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'staff-application:' + input.email}))`);
        const [userHit] = await tx.select({ id: users.id }).from(users).where(and(isNull(users.deletedAt), sql`(${users.whatsappNumber} = ${input.whatsapp_number} or lower(${users.email}) = ${input.email})`)).limit(1);
        const [pendingHit] = await tx.select({ id: staffApplications.id }).from(staffApplications).where(and(eq(staffApplications.status, 'PENDING'), sql`(${staffApplications.whatsappNumber} = ${input.whatsapp_number} or lower(${staffApplications.email}) = ${input.email})`)).limit(1);
        if (userHit || pendingHit) throw IDENTITY_TAKEN();
        const applicationId = randomUUID();
        // The SIM photo is private: only a person who may manage users can open it (see readFile in drivers/service.ts).
        const [asset] = await tx.insert(fileAssets).values({ objectKey: stored.objectKey, mimeType: decoded.mimeType, sizeBytes: stored.sizeBytes, checksum: stored.checksum, ownerType: 'STAFF_APPLICATION', ownerId: applicationId, uploadedBy: null }).returning({ id: fileAssets.id });
        const [created] = await tx.insert(staffApplications).values({ id: applicationId, roleCode: input.role_code, displayName: input.display_name, nickname: input.nickname, whatsappNumber: input.whatsapp_number, email: input.email,
          addressText: input.address_text, birthPlace: input.birth_place, birthDate: input.birth_date, nik: input.nik, simAssetId: asset!.id, simExpiresOn: input.sim_expires_on }).returning({ id: staffApplications.id, status: staffApplications.status });
        await writeAudit(tx, { correlationId: requestId, actorId: null, action: 'staff_application.submitted', entityType: 'staff_application', entityId: created!.id, after: { role: input.role_code, display_name: input.display_name } });
        return { id: created!.id, status: created!.status, role_name: STAFF_ROLE_NAME[input.role_code] };
      });
    },
    async list(principal: Principal, status: 'PENDING' | 'APPROVED' | 'REJECTED') {
      await authorize(db, principal.userId, principal.sessionId, 'staff.applications.review');
      const rows = await db.select().from(staffApplications).where(eq(staffApplications.status, status)).orderBy(desc(staffApplications.submittedAt)).limit(100);
      return rows.map(shapeApplication);
    },
    async approve(principal: Principal, applicationId: string, input: { note?: string | undefined; role_code?: StaffRole | undefined }, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'staff.applications.review', true);
        const [application] = await tx.select().from(staffApplications).where(eq(staffApplications.id, applicationId)).for('update');
        if (!application) throw new AppError(404, 'NOT_FOUND', 'Pendaftaran tidak ditemukan.');
        if (application.status !== 'PENDING') throw new AppError(422, 'APPLICATION_INVALID_STATE', 'Pendaftaran ini sudah diproses.', { current_status: application.status });
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${application.whatsappNumber}))`);
        const [taken] = await tx.select({ id: users.id }).from(users).where(and(isNull(users.deletedAt), sql`(${users.whatsappNumber} = ${application.whatsappNumber} or lower(${users.email}) = ${application.email.toLowerCase()})`)).limit(1);
        if (taken) throw new AppError(409, 'IDENTITY_TAKEN', 'Nomor WhatsApp atau email pendaftar kini sudah dipakai akun lain. Tolak pendaftaran ini.');
        const finalRole = input.role_code ?? (application.roleCode as StaffRole);
        await requireOwnerFor(tx, principal, [finalRole]);
        const [role] = await tx.select({ id: roles.id }).from(roles).where(and(eq(roles.code, finalRole), isNull(roles.deletedAt), eq(roles.status, 'ACTIVE')));
        if (!role) throw new AppError(503, 'SERVICE_NOT_READY', 'Role belum tersedia. Jalankan seed RBAC.');
        const now = new Date();
        const [user] = await tx.insert(users).values({ userType: finalRole, displayName: application.displayName, whatsappNumber: application.whatsappNumber, email: application.email.toLowerCase() }).returning();
        await tx.insert(userRoles).values({ userId: user!.id, roleId: role.id, scopeType: 'GLOBAL', scopeId: null, assignedBy: actor.user.id, reason: 'Pendaftaran staf lewat link disetujui', effectiveFrom: now });
        const initialPassword = startingPassword();
        await tx.insert(userPasswords).values({ userId: user!.id, passwordHash: await hashSecret(initialPassword), mustChange: true });
        await tx.update(users).set({ permissionsVersion: randomUUID(), updatedAt: now }).where(eq(users.id, user!.id));
        await tx.update(staffApplications).set({ status: 'APPROVED', reviewedBy: actor.user.id, reviewedAt: now, reviewNote: input.note ?? null, roleCode: finalRole, userId: user!.id }).where(eq(staffApplications.id, application.id));
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'staff_application.approved', entityType: 'staff_application', entityId: application.id, before: { status: 'PENDING' }, after: { status: 'APPROVED', user_id: user!.id, role: finalRole, applied_as: application.roleCode } });
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'role.assigned', entityType: 'user', entityId: user!.id, after: { role: finalRole, scope: 'GLOBAL' } });
        await queueStaffApprovedNotice(tx, { userId: user!.id, phone: application.whatsappNumber, name: application.nickname ?? application.displayName, roleName: STAFF_ROLE_NAME[finalRole], email: application.email.toLowerCase(), password: initialPassword, applicationId: application.id });
        // The starting password is shown to the approver once, as a fallback if the WhatsApp message does not arrive.
        return { application_id: application.id, status: 'APPROVED', user_id: user!.id, role: finalRole, login_email: application.email.toLowerCase(), initial_password: initialPassword };
      });
    },
    /** HRD or the Owner may change the Posisi of an applicant (still PENDING) or of an account already accepted: the old staff role is revoked and the new one granted on the same login. */
    async changeRole(principal: Principal, applicationId: string, newRole: StaffRole, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'staff.applications.review', true);
        const [application] = await tx.select().from(staffApplications).where(eq(staffApplications.id, applicationId)).for('update');
        if (!application) throw new AppError(404, 'NOT_FOUND', 'Pendaftaran tidak ditemukan.');
        if (application.status === 'REJECTED') throw new AppError(422, 'APPLICATION_INVALID_STATE', 'Pendaftaran yang ditolak tidak bisa diubah jabatannya.');
        if (application.roleCode === newRole) throw new AppError(409, 'NO_CHANGE', 'Posisi sudah seperti itu.');
        await requireOwnerFor(tx, principal, [application.roleCode, newRole]);
        const now = new Date();
        if (application.status === 'APPROVED' && application.userId) {
          const [role] = await tx.select({ id: roles.id }).from(roles).where(and(eq(roles.code, newRole), isNull(roles.deletedAt), eq(roles.status, 'ACTIVE')));
          if (!role) throw new AppError(503, 'SERVICE_NOT_READY', 'Role belum tersedia. Jalankan seed RBAC.');
          const held = await tx.select({ grantId: userRoles.id, code: roles.code }).from(userRoles).innerJoin(roles, eq(roles.id, userRoles.roleId))
            .where(and(eq(userRoles.userId, application.userId), eq(userRoles.scopeType, 'GLOBAL'), eq(userRoles.status, 'ACTIVE'), isNull(userRoles.revokedAt), isNull(userRoles.deletedAt), inArray(roles.code, [...STAFF_INVITE_ROLES])));
          for (const grant of held) if (grant.code !== newRole) await tx.update(userRoles).set({ status: 'REVOKED', revokedAt: now, reason: 'Posisi diubah lewat Pendaftaran Staf', updatedAt: now }).where(eq(userRoles.id, grant.grantId));
          if (!held.some((grant) => grant.code === newRole)) {
            const [previous] = await tx.select({ id: userRoles.id }).from(userRoles).where(and(eq(userRoles.userId, application.userId), eq(userRoles.roleId, role.id), eq(userRoles.scopeType, 'GLOBAL'), isNull(userRoles.scopeId), isNull(userRoles.deletedAt)));
            const data = { userId: application.userId, roleId: role.id, scopeType: 'GLOBAL', scopeId: null, status: 'ACTIVE', revokedAt: null, assignedBy: actor.user.id, reason: 'Posisi diubah lewat Pendaftaran Staf', effectiveFrom: now, effectiveUntil: null, updatedAt: now };
            if (previous) await tx.update(userRoles).set(data).where(eq(userRoles.id, previous.id)); else await tx.insert(userRoles).values(data);
          }
          await tx.update(users).set({ userType: newRole, permissionsVersion: randomUUID(), updatedAt: now }).where(eq(users.id, application.userId));
        }
        await tx.update(staffApplications).set({ roleCode: newRole }).where(eq(staffApplications.id, applicationId));
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'staff_application.role_changed', entityType: 'staff_application', entityId: applicationId, before: { role: application.roleCode }, after: { role: newRole, status: application.status } });
        if (application.userId) await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'role.assigned', entityType: 'user', entityId: application.userId, before: { role: application.roleCode }, after: { role: newRole, scope: 'GLOBAL' } });
        return { application_id: applicationId, status: application.status, role: newRole, role_name: STAFF_ROLE_NAME[newRole] };
      });
    },

    async reject(principal: Principal, applicationId: string, note: string, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'staff.applications.review', true);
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

export function registerStaffInviteRoutes(app: FastifyInstance, db: Database, authenticate: (request: FastifyRequest) => Promise<Principal>, storage: FileStorage): void {
  const service = createStaffInviteService(db, storage);
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  const key = (request: FastifyRequest): string | undefined => { const value = request.headers['idempotency-key']; return typeof value === 'string' ? value : undefined; };
  const idParam = (params: unknown) => z.object({ application_id: z.string().uuid() }).parse(params).application_id;

  app.get('/api/v1/owner/staff-invite', async (request) => envelope(request, await service.link(await authenticate(request))));
  app.post('/api/v1/owner/staff-invite/reset', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (request) => envelope(request, await service.reset(await authenticate(request), request.id)));
  app.get('/api/v1/owner/staff-applications', async (request) => {
    const principal = await authenticate(request);
    const { status } = z.object({ status: z.enum(['PENDING', 'APPROVED', 'REJECTED']).default('PENDING') }).parse(request.query);
    return envelope(request, await service.list(principal, status));
  });
  app.post('/api/v1/owner/staff-applications/:application_id/approve', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (request) => {
    const principal = await authenticate(request);
    const input = decideSchema.parse(request.body ?? {});
    return envelope(request, await service.approve(principal, idParam(request.params), input, request.id));
  });
  app.post('/api/v1/owner/staff-applications/:application_id/reject', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (request) => {
    const principal = await authenticate(request);
    return envelope(request, await service.reject(principal, idParam(request.params), rejectSchema.parse(request.body).note, request.id));
  });
  app.patch('/api/v1/owner/staff-applications/:application_id/role', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (request) => {
    const principal = await authenticate(request);
    return envelope(request, await service.changeRole(principal, idParam(request.params), roleChangeSchema.parse(request.body).role_code, request.id));
  });
  app.get('/api/v1/public/staff-invites/:token', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (request) => envelope(request, await service.describe(tokenParam.parse(request.params).token)));
  app.post('/api/v1/public/staff-invites/:token/applications', { bodyLimit: 2_000_000, config: { rateLimit: { max: 5, timeWindow: '1 hour' } } }, async (request, reply) => {
    const { token } = tokenParam.parse(request.params);
    const input = staffApplicationSchema.parse(request.body);
    const result = await withIdempotency(db, { actorKey: 'public', path: '/public/staff-invites/applications', key: key(request), payload: safeHash(JSON.stringify({ token, ...input, sim_photo: undefined })) }, async () => ({
      status: 201, body: envelope(request, await service.submit(token, input, request.id)),
    }));
    if (result.replayed) reply.header('idempotent-replayed', 'true');
    return reply.code(result.status).send(result.body ?? envelope(request, null));
  });
}
