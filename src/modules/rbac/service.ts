import { createHash, randomUUID } from 'node:crypto';
import { and, asc, eq, gt, ilike, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import type { Database, Transaction } from '../../db/client.js';
import { aiActionApprovals, aiActionRequests, auditLogs, customers, permissions, rbacIdempotency, rolePermissions, roles, sessions, userRoles, users } from '../../db/schema.js';
import type { Principal } from '../auth/service.js';
import { AppError } from '../../shared/errors.js';
import { authorize } from './policy.js';
import { commandSchema, decisionSchema, pagingSchema, permissionFor, POLICY_VERSION, PERMISSION_KEYS, REGISTRY, ROLE_CODES, type Command, type PermissionKey } from './registry.js';
import { pageOffset } from '../../shared/pagination.js';

type RequestRow = typeof aiActionRequests.$inferSelect;
const fail = (code: string, message: string, status = 409): never => { throw new AppError(status, code, message); };
const json = (value: unknown): unknown => JSON.parse(JSON.stringify(value));
// PostgreSQL JSONB reorders object keys. Normalize JSON values first (including
// Dates), then sort every object's keys while preserving array order.
const canonicalJson = (value: unknown): string => {
  const encode = (item: unknown): string => {
    if (Array.isArray(item)) return `[${item.map(encode).join(',')}]`;
    if (item !== null && typeof item === 'object') return `{${Object.entries(item).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, entry]) => `${JSON.stringify(key)}:${encode(entry)}`).join(',')}}`;
    return JSON.stringify(item);
  };
  return encode(json(value));
};
const fingerprint = (value: unknown) => createHash('sha256').update(canonicalJson(value)).digest('hex');
const redact = (command: Command) => { const copy = { ...command } as Record<string, unknown>; if ('whatsapp_number' in copy) copy.whatsapp_number = '[REDACTED]'; if ('email' in copy) copy.email = '[REDACTED]'; return copy; };
const isAccessChange = (command: Command) => command.kind === 'ASSIGN_ROLE' || command.kind === 'REVOKE_SESSION' || (command.kind === 'UPDATE_USER' && command.status !== undefined);
const targetType = (command: Command) => command.kind === 'CREATE_ROLE' || command.kind === 'UPDATE_ROLE' ? 'role' : 'user';
const preview = (row: RequestRow) => ({ action_request_id: row.id, status: row.status, action_key: row.actionKey, risk_level: 'CRITICAL', requester: { actor_type: 'HUMAN', actor_id: row.requesterId, role: 'OWNER' }, target: { type: row.targetType, id: row.targetId }, scope: { type: 'GLOBAL', id: null }, proposed_changes: redact(commandSchema.parse(row.command)), current_state_snapshot: row.targetSnapshot, reason: commandSchema.parse(row.command).reason, evidence_refs: [row.evidenceId], required_approver_role: 'OWNER', permissions_version: row.requesterVersion, policy_version: row.policyVersion, expires_at: row.expiresAt, created_at: row.createdAt, executed_at: row.executedAt });

/** Coarse transaction locks deliberately serialize governance and concurrent auth revocation.
 * This bounded milestone favors correctness over governance write throughput. */
async function lockGovernance(tx: Transaction) {
  await tx.execute(sql`select pg_advisory_xact_lock(723104211)`);
  await tx.execute(sql`lock table users, customers, roles, permissions, role_permissions, user_roles, sessions, devices in share row exclusive mode`);
}
const userProjection = { id: users.id, display_name: users.displayName, user_type: users.userType, status: users.status, permissions_version: users.permissionsVersion };
const assignmentProjection = { id: userRoles.id, role_id: userRoles.roleId, role_code: roles.code, scope_type: userRoles.scopeType, scope_id: userRoles.scopeId, status: userRoles.status, effective_from: userRoles.effectiveFrom, effective_until: userRoles.effectiveUntil, revoked_at: userRoles.revokedAt };

async function snapshot(tx: Transaction, command: Command, targetId: string) {
  if (command.kind === 'CREATE_USER') {
    const [existing] = await tx.select({ id: users.id }).from(users).where(and(eq(users.whatsappNumber, command.whatsapp_number), isNull(users.deletedAt)));
    if (existing) fail('IDENTITY_CONFLICT', 'Identitas sudah terdaftar.');
    const [emailTaken] = await tx.select({ id: users.id }).from(users).where(and(eq(users.email, command.email), isNull(users.deletedAt)));
    if (emailTaken) fail('EMAIL_CONFLICT', 'Email ini sudah dipakai akun lain.');
    return { id: targetId, state: 'ABSENT' };
  }
  if (command.kind === 'CREATE_ROLE') {
    const [existing] = await tx.select({ id: roles.id }).from(roles).where(eq(roles.code, command.code));
    if (existing) fail('ROLE_EXISTS', 'Role kanonis sudah tersedia.');
    return { id: targetId, state: 'ABSENT' };
  }
  if (command.kind === 'UPDATE_ROLE') {
    const [role] = await tx.select({ id: roles.id, code: roles.code, name: roles.name, status: roles.status, updated_at: roles.updatedAt }).from(roles).where(and(eq(roles.id, targetId), isNull(roles.deletedAt)));
    if (!role || !ROLE_CODES.includes(role.code as typeof ROLE_CODES[number])) return fail('NOT_FOUND', 'Role kanonis tidak ditemukan.', 404);
    return role;
  }
  const [user] = await tx.select(userProjection).from(users).where(and(eq(users.id, targetId), isNull(users.deletedAt)));
  if (!user) return fail('NOT_FOUND', 'User tidak ditemukan.', 404);
  const assignments = await tx.select(assignmentProjection).from(userRoles).innerJoin(roles, eq(roles.id, userRoles.roleId)).where(and(eq(userRoles.userId, targetId), isNull(userRoles.deletedAt))).orderBy(userRoles.id);
  if (command.kind === 'ASSIGN_ROLE') {
    const [role] = await tx.select({ id: roles.id, code: roles.code, status: roles.status, updated_at: roles.updatedAt }).from(roles).where(and(eq(roles.id, command.role_id), isNull(roles.deletedAt), eq(roles.status, 'ACTIVE')));
    if (!role) return fail('NOT_FOUND', 'Role aktif tidak ditemukan.', 404);
    if (role.code !== 'CUSTOMER') {
      if (command.scope_type !== 'GLOBAL' || command.scope_id) fail('UNSUPPORTED_SCOPE', 'Role staf memerlukan GLOBAL tanpa scope_id untuk MVP.', 422);
    } else if (role.code === 'CUSTOMER') {
      const [customer] = await tx.select({ id: customers.id }).from(customers).where(and(eq(customers.userId, targetId), eq(customers.status, 'ACTIVE'), isNull(customers.deletedAt)));
      if (!customer || command.scope_type !== 'SELF' || command.scope_id !== customer.id) fail('UNSUPPORTED_SCOPE', 'SELF harus merujuk Customer milik target yang tersimpan di server.', 422);
    }
    if (command.effective_until && new Date(command.effective_until) <= new Date(command.effective_from ?? Date.now())) fail('INVALID_EFFECTIVE_PERIOD', 'Effective period tidak valid.', 422);
    const matching = assignments.find(a => a.role_id === command.role_id && a.scope_type === command.scope_type && a.scope_id === (command.scope_id ?? null));
    if (command.operation === 'GRANT' && matching?.status === 'ACTIVE' && !matching.revoked_at) fail('ASSIGNMENT_EXISTS', 'Assignment sudah tersedia.');
    if (command.operation === 'REVOKE' && (!matching || matching.status !== 'ACTIVE' || matching.revoked_at)) fail('NOT_FOUND', 'Assignment aktif tidak ditemukan.', 404);
    return { user, assignments, role };
  }
  if (command.kind === 'REVOKE_SESSION') {
    const [session] = await tx.select({ id: sessions.id, user_id: sessions.userId, revoked_at: sessions.revokedAt, expires_at: sessions.expiresAt }).from(sessions).where(and(eq(sessions.id, command.session_id), eq(sessions.userId, targetId)));
    if (!session) return fail('NOT_FOUND', 'Session target tidak ditemukan.', 404);
    return { user, session };
  }
  if (!command.display_name && !command.status) fail('VALIDATION_ERROR', 'Pilih field yang akan diubah.', 400);
  return { user, assignments };
}

async function protectOwner(tx: Transaction, command: Command, targetId: string) {
  if (!(command.kind === 'UPDATE_USER' && command.status === 'INACTIVE') && !(command.kind === 'ASSIGN_ROLE' && command.operation === 'REVOKE')) return;
  const now = new Date();
  const owners = await tx.select({ userId: users.id, roleId: roles.id, until: userRoles.effectiveUntil }).from(userRoles).innerJoin(users, eq(users.id, userRoles.userId)).innerJoin(roles, eq(roles.id, userRoles.roleId)).where(and(eq(roles.code, 'OWNER'), eq(roles.status, 'ACTIVE'), isNull(roles.deletedAt), eq(users.status, 'ACTIVE'), isNull(users.deletedAt), eq(userRoles.status, 'ACTIVE'), isNull(userRoles.revokedAt), isNull(userRoles.deletedAt), eq(userRoles.scopeType, 'GLOBAL'), isNull(userRoles.scopeId), lte(userRoles.effectiveFrom, now), or(isNull(userRoles.effectiveUntil), gt(userRoles.effectiveUntil, now))));
  const affectsOwner = owners.some(o => o.userId === targetId && (command.kind === 'UPDATE_USER' || o.roleId === command.role_id));
  if (affectsOwner && !owners.some(o => o.userId !== targetId && o.until === null)) fail('LAST_OWNER_PROTECTED', 'Tidak boleh menghilangkan Owner terakhir dengan akses permanen.');
}

async function replay(tx: Transaction, actorId: string, path: string, key: string, hash: string) {
  const [prior] = await tx.select().from(rbacIdempotency).where(and(eq(rbacIdempotency.actorId, actorId), eq(rbacIdempotency.path, path), eq(rbacIdempotency.key, key)));
  if (!prior) return null;
  if (prior.fingerprint !== hash) return fail('IDEMPOTENCY_CONFLICT', 'Idempotency-Key sudah digunakan untuk payload berbeda.');
  // Never reconstruct a replay from the mutable request: its status and
  // execution timestamp can change after the original response was returned.
  if (!prior.result) return fail('INVALID_STATE', 'Respons idempotency lama tidak tersedia; gunakan key baru.');
  return prior.result;
}

async function execute(tx: Transaction, row: RequestRow, command: Command, actorId: string) {
  const now = new Date();
  if (command.kind === 'CREATE_USER') {
    await tx.insert(users).values({ id: row.targetId, userType: command.user_type, displayName: command.display_name, whatsappNumber: command.whatsapp_number, email: command.email });
  } else if (command.kind === 'CREATE_ROLE') {
    await tx.insert(roles).values({ id: row.targetId, code: command.code, name: command.name });
    const registry = REGISTRY.find(entry => entry.code === command.code);
    if (registry?.permissionKeys.length) {
      const grants = await tx.select({ id: permissions.id }).from(permissions).where(inArray(permissions.code, registry.permissionKeys));
      if (grants.length !== registry.permissionKeys.length) fail('REGISTRY_NOT_READY', 'Registry permission belum lengkap.', 503);
      await tx.insert(rolePermissions).values(grants.map(p => ({ roleId: row.targetId, permissionId: p.id })));
    }
  } else if (command.kind === 'UPDATE_ROLE') {
    await tx.update(roles).set({ name: command.name, updatedAt: now }).where(eq(roles.id, row.targetId));
    const affected = await tx.select({ id: userRoles.userId }).from(userRoles).where(and(eq(userRoles.roleId, row.targetId), isNull(userRoles.deletedAt)));
    for (const { id } of affected) await tx.update(users).set({ permissionsVersion: randomUUID(), updatedAt: now }).where(eq(users.id, id));
  } else {
    if (command.kind === 'UPDATE_USER') {
      await tx.update(users).set({ ...(command.display_name ? { displayName: command.display_name } : {}), ...(command.status ? { status: command.status } : {}) }).where(eq(users.id, row.targetId));
      if (command.status === 'INACTIVE') await tx.update(sessions).set({ revokedAt: now }).where(and(eq(sessions.userId, row.targetId), isNull(sessions.revokedAt)));
    } else if (command.kind === 'REVOKE_SESSION') {
      await tx.update(sessions).set({ revokedAt: now }).where(and(eq(sessions.id, command.session_id), eq(sessions.userId, row.targetId), isNull(sessions.revokedAt)));
    } else {
      const predicate = and(eq(userRoles.userId, row.targetId), eq(userRoles.roleId, command.role_id), eq(userRoles.scopeType, command.scope_type), command.scope_id ? eq(userRoles.scopeId, command.scope_id) : isNull(userRoles.scopeId), isNull(userRoles.deletedAt));
      if (command.operation === 'REVOKE') await tx.update(userRoles).set({ status: 'REVOKED', revokedAt: now, reason: command.reason, updatedAt: now }).where(predicate);
      else {
        const data = { userId: row.targetId, roleId: command.role_id, scopeType: command.scope_type, scopeId: command.scope_id ?? null, status: 'ACTIVE', revokedAt: null, assignedBy: actorId, reason: command.reason, effectiveFrom: command.effective_from ? new Date(command.effective_from) : now, effectiveUntil: command.effective_until ? new Date(command.effective_until) : null, updatedAt: now };
        const [existing] = await tx.select({ id: userRoles.id }).from(userRoles).where(predicate);
        if (existing) await tx.update(userRoles).set(data).where(eq(userRoles.id, existing.id));
        else await tx.insert(userRoles).values(data);
      }
    }
    await tx.update(users).set({ permissionsVersion: randomUUID(), updatedAt: now }).where(eq(users.id, row.targetId));
  }
}

export function createRbacService(db: Database) {
  return {
    async list(principal: Principal, resource: 'users' | 'roles' | 'permissions', query: unknown) {
      const permission: PermissionKey = resource === 'users' ? 'owner.users.manage' : resource === 'roles' ? 'owner.roles.manage' : 'owner.permissions.manage';
      await authorize(db, principal.userId, principal.sessionId, permission);
      const p = pagingSchema.parse(query);
      let data: Array<{ id: string } & Record<string, unknown>>;
      if (resource === 'users') {
        // Batched instead of one role_assignments query per row (true N+1 — perf audit, 13 Okt 2026): same shape
        // already used correctly below for the "roles" branch's own batching, and by insights/service.ts.
        const rows = await db.select(userProjection).from(users).where(and(isNull(users.deletedAt), p.cursor ? gt(users.id, p.cursor) : undefined, p.q ? or(ilike(users.displayName, `%${p.q.replace(/[\\%_]/g, '\\$&')}%`), ilike(users.email, `%${p.q.replace(/[\\%_]/g, '\\$&')}%`)) : undefined)).orderBy(asc(users.id)).limit(p.limit + 1).offset(pageOffset(p));
        const ids = rows.map(row => row.id);
        const assignments = ids.length ? await db.select({ ...assignmentProjection, user_id: userRoles.userId }).from(userRoles).innerJoin(roles, eq(roles.id, userRoles.roleId)).where(and(inArray(userRoles.userId, ids), isNull(userRoles.deletedAt))).orderBy(userRoles.id) : [];
        const byUser = new Map<string, typeof assignments>();
        for (const { user_id, ...rest } of assignments) (byUser.get(user_id) ?? byUser.set(user_id, []).get(user_id)!).push(rest as (typeof assignments)[number]);
        data = rows.map(row => ({ ...row, role_assignments: byUser.get(row.id) ?? [] }));
      } else if (resource === 'roles') {
        const rows = await db.select({ id: roles.id, code: roles.code, name: roles.name, status: roles.status }).from(roles).where(and(isNull(roles.deletedAt), inArray(roles.code, [...ROLE_CODES]), p.cursor ? gt(roles.id, p.cursor) : undefined)).orderBy(roles.id).limit(p.limit + 1).offset(pageOffset(p));
        const roleIds = rows.map(row => row.id);
        const grants = roleIds.length ? await db.select({ role_id: rolePermissions.roleId, code: permissions.code }).from(rolePermissions).innerJoin(permissions, eq(permissions.id, rolePermissions.permissionId)).where(and(inArray(rolePermissions.roleId, roleIds), inArray(permissions.code, [...PERMISSION_KEYS]))) : [];
        const byRole = new Map<string, string[]>();
        for (const { role_id, code } of grants) (byRole.get(role_id) ?? byRole.set(role_id, []).get(role_id)!).push(code);
        data = rows.map(row => ({ ...row, permission_keys: byRole.get(row.id) ?? [] }));
      } else data = await db.select({ id: permissions.id, code: permissions.code, resource: permissions.resource, action: permissions.action, scope: permissions.scope }).from(permissions).where(and(inArray(permissions.code, [...PERMISSION_KEYS]), p.cursor ? gt(permissions.id, p.cursor) : undefined)).orderBy(permissions.id).limit(p.limit + 1).offset(pageOffset(p));
      return { data: data.slice(0, p.limit), pagination: { limit: p.limit, next_cursor: data.length > p.limit ? data[p.limit - 1]!.id : null, has_more: data.length > p.limit } };
    },
    async propose(principal: Principal, path: string, key: string, raw: unknown, correlationId: string, requestedTarget?: string) {
      const command = commandSchema.parse(raw);
      const permission = permissionFor(command);
      return db.transaction(async tx => {
        await lockGovernance(tx);
        const context = await authorize(tx, principal.userId, principal.sessionId, permission, true);
        const hash = fingerprint({ target: requestedTarget ?? null, command });
        const prior = await replay(tx, context.user.id, path, key, hash);
        if (prior) return prior;
        const targetId = requestedTarget ?? randomUUID();
        if (isAccessChange(command) && targetId === context.user.id) fail('SEGREGATION_OF_DUTIES', 'Perubahan akses sendiri tidak diizinkan.', 403);
        const before = json(await snapshot(tx, command, targetId));
        await protectOwner(tx, command, targetId);
        const id = randomUUID(); const evidenceId = randomUUID();
        // Not tied to the access token, which the portal renews all day: `decide` checks again that the requester is still signed in and verified.
        const expiresAt = new Date(Math.min(Date.now() + 15 * 60_000, context.session.elevatedUntil!.getTime()));
        const [row] = await tx.insert(aiActionRequests).values({ id, actorType: 'HUMAN', requesterId: context.user.id, requesterSessionId: principal.sessionId, requesterVersion: context.user.permissionsVersion, actionKey: permission, targetType: targetType(command), targetId, command, targetSnapshot: before, evidenceId, policyVersion: POLICY_VERSION, expiresAt }).returning();
        await tx.insert(auditLogs).values({ id: evidenceId, actorType: 'USER', actorId: context.user.id, source: 'human', action: 'rbac.proposed', entityType: 'ai_action_request', entityId: id, correlationId, beforeData: before, afterData: { action_key: permission, target: { type: targetType(command), id: targetId }, proposed_changes: redact(command), status: 'PENDING_APPROVAL' }, metadata: { policy_version: POLICY_VERSION, permissions_version: context.user.permissionsVersion, command_fingerprint: fingerprint(command) } });
        const result = json(preview(row!)) as Record<string, unknown>;
        await tx.insert(rbacIdempotency).values({ actorId: context.user.id, path, key, fingerprint: hash, requestId: id, result });
        return result;
      });
    },
    async getRequest(principal: Principal, id: string) {
      await authorize(db, principal.userId, principal.sessionId, 'owner.access.approve');
      const [row] = await db.select().from(aiActionRequests).where(and(eq(aiActionRequests.id, id), eq(aiActionRequests.actorType, 'HUMAN'), eq(aiActionRequests.policyVersion, POLICY_VERSION)));
      if (!row) return fail('NOT_FOUND', 'RBAC request tidak ditemukan.', 404);
      commandSchema.parse(row.command);
      return preview(row);
    },
    async decide(principal: Principal, path: string, key: string, id: string, decision: 'APPROVED' | 'REJECTED', raw: unknown, correlationId: string) {
      const input = decisionSchema.parse(raw);
      return db.transaction(async tx => {
        await lockGovernance(tx);
        const approver = await authorize(tx, principal.userId, principal.sessionId, 'owner.access.approve', true);
        const hash = fingerprint({ id, decision, input });
        const prior = await replay(tx, approver.user.id, path, key, hash);
        if (prior) return prior;
        const [row] = await tx.select().from(aiActionRequests).where(eq(aiActionRequests.id, id)).for('update');
        if (!row || row.actorType !== 'HUMAN' || row.policyVersion !== POLICY_VERSION) return fail('NOT_FOUND', 'RBAC request tidak ditemukan.', 404);
        const command = commandSchema.parse(row.command);
        if (row.actionKey !== permissionFor(command) || row.targetType !== targetType(command)) fail('INVALID_STATE', 'Kontrak request tidak cocok.');
        if (row.requesterId === approver.user.id || (isAccessChange(command) && row.targetId === approver.user.id)) fail('SEGREGATION_OF_DUTIES', 'Owner approver harus independen dari requester dan akses target.', 403);
        if (row.status !== 'PENDING_APPROVAL' || row.expiresAt <= new Date()) fail('STALE_REQUEST', 'Request sudah diproses atau kedaluwarsa.');
        // A refusal here is about the requester (signed out, permission gone, verification lapsed). Passed on as is, the approver's portal would sign the approver out or ask for a PIN that cannot help.
        const requester = await authorize(tx, row.requesterId, row.requesterSessionId, permissionFor(command), true)
          .catch((error: unknown) => (error instanceof AppError ? fail('STALE_REQUEST', 'Pengaju sudah keluar, izinnya berubah, atau verifikasinya berakhir. Minta pengaju mengirim ulang permintaan ini.') : Promise.reject(error)));
        if (requester.user.permissionsVersion !== row.requesterVersion) fail('STALE_REQUEST', 'Permission requester berubah.');
        if (isAccessChange(command) && row.targetId === row.requesterId) fail('SEGREGATION_OF_DUTIES', 'Requester tidak boleh mengubah akses sendiri.', 403);
        const current = json(await snapshot(tx, command, row.targetId));
        if (fingerprint(current) !== fingerprint(row.targetSnapshot)) fail('STALE_REQUEST', 'State target berubah; buat request baru.');
        if (input.evidence_refs.length !== 1 || input.evidence_refs[0] !== row.evidenceId) fail('INVALID_EVIDENCE', 'Gunakan evidence audit yang terikat ke request.', 422);
        const [evidence] = await tx.select().from(auditLogs).where(and(eq(auditLogs.id, row.evidenceId), eq(auditLogs.actorId, row.requesterId), eq(auditLogs.actorType, 'USER'), eq(auditLogs.source, 'human'), eq(auditLogs.action, 'rbac.proposed'), eq(auditLogs.entityType, 'ai_action_request'), eq(auditLogs.entityId, row.id)));
        const expectedAfter = { action_key: permissionFor(command), target: { type: targetType(command), id: row.targetId }, proposed_changes: redact(command), status: 'PENDING_APPROVAL' };
        const expectedMetadata = { policy_version: row.policyVersion, permissions_version: row.requesterVersion, command_fingerprint: fingerprint(command) };
        if (!evidence || row.actionKey !== permissionFor(command) || row.targetType !== targetType(command) || fingerprint(evidence.beforeData) !== fingerprint(row.targetSnapshot) || fingerprint(evidence.afterData) !== fingerprint(expectedAfter) || fingerprint(evidence.metadata) !== fingerprint(expectedMetadata)) fail('INVALID_EVIDENCE', 'Evidence request tidak tersedia atau telah berubah.', 422);
        await protectOwner(tx, command, row.targetId);
        await tx.insert(aiActionApprovals).values({ requestId: id, approverId: approver.user.id, decision, reason: input.reason, evidenceRefs: input.evidence_refs });
        if (decision === 'APPROVED') await execute(tx, row, command, approver.user.id);
        const status = decision === 'APPROVED' ? 'EXECUTED' : 'REJECTED';
        const [updated] = await tx.update(aiActionRequests).set({ status, executedAt: decision === 'APPROVED' ? new Date() : null }).where(eq(aiActionRequests.id, id)).returning();
        await tx.insert(auditLogs).values({ actorType: 'USER', actorId: approver.user.id, source: 'human', action: decision === 'APPROVED' ? 'rbac.executed' : 'rbac.rejected', entityType: row.targetType, entityId: row.targetId, correlationId, beforeData: row.targetSnapshot, afterData: { status, proposed_changes: redact(command) }, metadata: { action_request_id: id, requester_id: row.requesterId, reason: input.reason, evidence_refs: input.evidence_refs, policy_version: POLICY_VERSION, permissions_version: approver.user.permissionsVersion } });
        const result = json(preview(updated!)) as Record<string, unknown>;
        await tx.insert(rbacIdempotency).values({ actorId: approver.user.id, path, key, fingerprint: hash, requestId: id, result });
        return result;
      });
    },
  };
}
