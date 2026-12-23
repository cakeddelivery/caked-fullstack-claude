import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Database, Transaction } from '../../db/client.js';
import { roles, sessions, userPasswords, userRoles, users } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { DUTY_ROLE, DUTY_USERNAME } from '../../shared/duty-phone.js';
import { AppError } from '../../shared/errors.js';
import { hashSecret } from '../../shared/security.js';
import type { Principal } from '../auth/service.js';
import { authorize } from '../rbac/policy.js';

/**
 * The one account that signs in on HP Cak Ed, made and managed by the Owner alone (Cak Ed, 23 Des 2026). It belongs to a
 * phone, not to a person: a fixed username, no email or WhatsApp number, and a password that is set here, never on the phone.
 */
const password = z.string().min(8, 'Kata sandi minimal 8 karakter.').max(128).regex(/[A-Za-z]/, 'Kata sandi harus memuat huruf dan angka.').regex(/\d/, 'Kata sandi harus memuat huruf dan angka.');
const createSchema = z.object({ password }).strict();
const updateSchema = z.object({ password: password.optional(), status: z.enum(['ACTIVE', 'INACTIVE']).optional() }).strict().refine((value) => Object.values(value).some((item) => item !== undefined), 'Tidak ada yang diubah.');

export function createDutyPhoneAccountService(db: Database) {
  const find = async (store: Database | Transaction) => (await store.select({ id: users.id, username: users.whatsappNumber, status: users.status, last_login_at: users.lastLoginAt }).from(users)
    .innerJoin(userRoles, eq(userRoles.userId, users.id)).innerJoin(roles, eq(roles.id, userRoles.roleId))
    .where(and(eq(roles.code, DUTY_ROLE), eq(userRoles.status, 'ACTIVE'), isNull(userRoles.revokedAt), isNull(userRoles.deletedAt), isNull(users.deletedAt))).orderBy(users.createdAt).limit(1))[0] ?? null;
  const lock = (tx: Transaction) => tx.execute(sql`select pg_advisory_xact_lock(hashtext('duty-phone-account'))`);

  return {
    async read(principal: Principal) {
      await authorize(db, principal.userId, principal.sessionId, 'owner.users.manage');
      return find(db);
    },

    async create(principal: Principal, input: z.infer<typeof createSchema>, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'owner.users.manage', true);
        await lock(tx);
        if (await find(tx)) throw new AppError(409, 'DUTY_PHONE_EXISTS', 'Akun HP Cak Ed sudah ada.');
        const [role] = await tx.select({ id: roles.id }).from(roles).where(and(eq(roles.code, DUTY_ROLE), isNull(roles.deletedAt), eq(roles.status, 'ACTIVE')));
        if (!role) throw new AppError(503, 'SERVICE_NOT_READY', 'Role belum tersedia. Jalankan seed RBAC.');
        const id = randomUUID();
        await tx.insert(users).values({ id, userType: DUTY_ROLE, displayName: 'HP Cak Ed', whatsappNumber: DUTY_USERNAME });
        await tx.insert(userRoles).values({ userId: id, roleId: role.id, scopeType: 'GLOBAL', scopeId: null, assignedBy: actor.user.id, reason: 'Akun HP Cak Ed dibuat Owner', effectiveFrom: new Date() });
        await tx.insert(userPasswords).values({ userId: id, passwordHash: await hashSecret(input.password) });
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'owner.duty_phone.created', entityType: 'user', entityId: id, after: { role: DUTY_ROLE } });
        return find(tx);
      });
    },

    /** A new password or status signs the phone out, so a lost phone is shut off from here. */
    async update(principal: Principal, input: z.infer<typeof updateSchema>, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'owner.users.manage', true);
        await lock(tx);
        const account = await find(tx);
        if (!account) throw new AppError(404, 'NOT_FOUND', 'Akun HP Cak Ed belum dibuat.');
        const now = new Date();
        await tx.update(users).set({ ...(input.status ? { status: input.status } : {}), updatedAt: now }).where(eq(users.id, account.id));
        if (input.password) {
          const passwordHash = await hashSecret(input.password);
          await tx.insert(userPasswords).values({ userId: account.id, passwordHash, updatedAt: now }).onConflictDoUpdate({ target: userPasswords.userId, set: { passwordHash, mustChange: false, failedAttempts: 0, lockedUntil: null, updatedAt: now } });
        }
        await tx.update(sessions).set({ revokedAt: now }).where(and(eq(sessions.userId, account.id), isNull(sessions.revokedAt)));
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'owner.duty_phone.updated', entityType: 'user', entityId: account.id, before: { status: account.status }, after: { status: input.status ?? account.status, password_changed: Boolean(input.password) } });
        return find(tx);
      });
    },
  };
}

export function registerDutyPhoneAccountRoutes(app: FastifyInstance, db: Database, authenticate: (request: FastifyRequest) => Promise<Principal>): void {
  const service = createDutyPhoneAccountService(db);
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  const limit = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } };
  app.get('/api/v1/owner/duty-phone', async (request) => envelope(request, await service.read(await authenticate(request))));
  app.post('/api/v1/owner/duty-phone', limit, async (request, reply) => {
    const principal = await authenticate(request);
    return reply.code(201).send(envelope(request, await service.create(principal, createSchema.parse(request.body), request.id)));
  });
  app.patch('/api/v1/owner/duty-phone', limit, async (request) => {
    const principal = await authenticate(request);
    return envelope(request, await service.update(principal, updateSchema.parse(request.body), request.id));
  });
}
