import { and, eq, gt, inArray, isNull, lte, or } from 'drizzle-orm';
import type { Database, Transaction } from '../../db/client.js';
import { devices, permissions, rolePermissions, roles, sessions, userRoles, users } from '../../db/schema.js';
import { AppError } from '../../shared/errors.js';
import { PERMISSION_KEYS, ROLE_CODES, scopeMatches, type PermissionKey } from './registry.js';

type Store = Database | Transaction;
export async function accessContext(db: Store, userId: string, sessionId: string) {
  const now = new Date();
  const [identity] = await db.select({ user: users, session: sessions }).from(users)
    .innerJoin(sessions, eq(sessions.userId, users.id)).innerJoin(devices, eq(devices.id, sessions.deviceId))
    .where(and(eq(users.id, userId), eq(sessions.id, sessionId), eq(users.status, 'ACTIVE'), isNull(users.deletedAt), isNull(sessions.revokedAt), gt(sessions.expiresAt, now), isNull(devices.revokedAt)));
  if (!identity) throw new AppError(401, 'UNAUTHENTICATED', 'Sesi tidak aktif.');
  const assignments = await db.select({ assignment: userRoles, role: roles }).from(userRoles).innerJoin(roles, eq(roles.id, userRoles.roleId))
    .where(and(eq(userRoles.userId, userId), eq(userRoles.status, 'ACTIVE'), isNull(userRoles.deletedAt), isNull(userRoles.revokedAt), lte(userRoles.effectiveFrom, now), or(isNull(userRoles.effectiveUntil), gt(userRoles.effectiveUntil, now)), eq(roles.status, 'ACTIVE'), isNull(roles.deletedAt)));
  // A customer-host session of someone who also holds partner roles (role_scope 'CUSTOMER') only ever gets the CUSTOMER role.
  const active = assignments.filter(({ role }) => ROLE_CODES.includes(role.code as typeof ROLE_CODES[number]) && (identity.session.roleScope !== 'CUSTOMER' || role.code === 'CUSTOMER'));
  const activeRoleIds = [...new Set(active.map(({ role }) => role.id))];
  const globalRoleIds = new Set(active.filter(({ assignment }) => scopeMatches(assignment, { type: 'GLOBAL' })).map(({ role }) => role.id));
  const grants = activeRoleIds.length
    ? await db.select({ code: permissions.code, scope: permissions.scope, roleId: rolePermissions.roleId }).from(rolePermissions).innerJoin(permissions, eq(permissions.id, rolePermissions.permissionId)).where(inArray(rolePermissions.roleId, activeRoleIds))
    : [];
  // A GLOBAL permission only counts when it arrives through a GLOBAL role assignment;
  // a SELF-scoped assignment never widens into platform-wide authority.
  const permissionKeys = grants.filter(row => row.scope !== 'GLOBAL' || globalRoleIds.has(row.roleId)).map(row => row.code).filter((code): code is PermissionKey => PERMISSION_KEYS.includes(code as PermissionKey));
  const verificationLevel = identity.session.verificationLevel === 'ELEVATED' && identity.session.elevatedUntil && identity.session.elevatedUntil > now ? 'ELEVATED' : identity.session.kind === 'GUEST' ? 'BASIC' : 'VERIFIED';
  return { user: identity.user, session: identity.session, assignments: active, roleCodes: [...new Set(active.map(row => row.role.code))], permissionKeys, verificationLevel };
}
export async function authorize(db: Store, userId: string | null, sessionId: string, permission: PermissionKey, elevated = false) {
  if (!userId) throw new AppError(403, 'FORBIDDEN', 'Akun dengan izin yang sesuai diperlukan.');
  const context = await accessContext(db, userId, sessionId);
  if (!context.permissionKeys.includes(permission)) throw new AppError(403, 'FORBIDDEN', 'Permission yang sesuai diperlukan.');
  if (elevated && context.verificationLevel !== 'ELEVATED') throw new AppError(403, 'ELEVATION_REQUIRED', 'Verifikasi tambahan yang masih berlaku diperlukan.');
  return context;
}
