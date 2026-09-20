import { and, eq, isNull } from 'drizzle-orm';
import type { Database, Transaction } from '../../db/client.js';
import { drivers } from '../../db/schema.js';
import { AppError } from '../../shared/errors.js';
import type { Principal } from '../auth/service.js';
import { authorize } from '../rbac/policy.js';
import type { PermissionKey } from '../rbac/registry.js';

/** Resolves the caller to their own driver profile after the permission check. Ownership never comes from the request. */
export async function requireOwnDriver(store: Database | Transaction, principal: Principal, permission: PermissionKey) {
  const actor = await authorize(store, principal.userId, principal.sessionId, permission);
  const [driver] = await store.select().from(drivers).where(and(eq(drivers.userId, actor.user.id), isNull(drivers.deletedAt)));
  if (!driver) throw new AppError(403, 'FORBIDDEN', 'Akun ini belum terdaftar sebagai driver.');
  return { actor, driver };
}
