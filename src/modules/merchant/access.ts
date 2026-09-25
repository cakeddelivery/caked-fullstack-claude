import { and, eq, isNull } from 'drizzle-orm';
import type { Database, Transaction } from '../../db/client.js';
import { merchants } from '../../db/schema.js';
import { AppError } from '../../shared/errors.js';
import type { Principal } from '../auth/service.js';
import { authorize } from '../rbac/policy.js';
import type { PermissionKey } from '../rbac/registry.js';

/** Resolves the caller to their own merchant profile after the permission check. Ownership never comes from the request. */
export async function requireOwnMerchant(store: Database | Transaction, principal: Principal, permission: PermissionKey) {
  const actor = await authorize(store, principal.userId, principal.sessionId, permission);
  const [merchant] = await store.select().from(merchants).where(and(eq(merchants.ownerId, actor.user.id), isNull(merchants.deletedAt)));
  if (!merchant) throw new AppError(403, 'FORBIDDEN', 'Akun ini belum terdaftar sebagai merchant.');
  return { actor, merchant };
}
