import { eq, inArray } from 'drizzle-orm';
import { createDatabase } from '../src/db/client.js';
import { areas, auditLogs, permissions, rolePermissions, roles } from '../src/db/schema.js';
import { loadConfig } from '../src/config/env.js';
import { ensureFinanceDefaults } from '../src/modules/finance/service.js';
import { ensureMasterDefaults } from '../src/modules/master/defaults.js';
import { ensureAiAgentDefaults } from '../src/modules/ai/service.js';
import { PERMISSION_KEYS, ROLE_CODES, REGISTRY, POLICY_VERSION } from '../src/modules/rbac/registry.js';

const { db, client } = createDatabase(loadConfig().databaseUrl);
try {
  await db.transaction(async (tx) => {
    const existing = await tx.select({ id: roles.id, code: roles.code }).from(roles).where(inArray(roles.code, [...ROLE_CODES]));
    const roleByCode = new Map(existing.map(row => [row.code, row.id]));
    for (const entry of REGISTRY) {
      let roleId = roleByCode.get(entry.code);
      if (!roleId) {
        const [created] = await tx.insert(roles).values({ code: entry.code, name: entry.name, status: 'ACTIVE' }).returning({ id: roles.id });
        roleId = created!.id;
        await tx.insert(auditLogs).values({ actorType: 'SYSTEM', source: 'system', action: 'rbac.registry.role.initialized', entityType: 'role', entityId: roleId, correlationId: 'rbac-registry-bootstrap', afterData: { code: entry.code, policy_version: POLICY_VERSION } });
      }
    }
    for (const code of PERMISSION_KEYS) {
      const separator = code.lastIndexOf('.');
      const resource = code.slice(0, separator);
      const action = code.slice(separator + 1);
      const inserted = await tx.insert(permissions).values({ code, resource, action, scope: code.endsWith('.own') ? 'SELF' : 'GLOBAL' }).onConflictDoNothing({ target: permissions.code }).returning({ id: permissions.id });
      if (inserted.length) await tx.insert(auditLogs).values({ actorType: 'SYSTEM', source: 'system', action: 'rbac.registry.permission.initialized', entityType: 'permission', entityId: inserted[0]!.id, correlationId: 'rbac-registry-bootstrap', afterData: { code, policy_version: POLICY_VERSION } });
    }
    const permissionRows = await tx.select({ id: permissions.id, code: permissions.code }).from(permissions).where(inArray(permissions.code, [...PERMISSION_KEYS]));
    const permissionByCode = new Map(permissionRows.map(row => [row.code, row.id]));
    for (const entry of REGISTRY) {
      const roleId = roleByCode.get(entry.code) ?? (await tx.select({ id: roles.id }).from(roles).where(eq(roles.code, entry.code)))[0]!.id;
      const existingGrants = await tx.select({ permissionId: rolePermissions.permissionId }).from(rolePermissions).where(eq(rolePermissions.roleId, roleId));
      const granted = new Set(existingGrants.map(row => row.permissionId));
      const missing = entry.permissionKeys.map(code => permissionByCode.get(code)).filter((id): id is string => typeof id === 'string' && !granted.has(id));
      if (missing.length) await tx.insert(rolePermissions).values(missing.map(permissionId => ({ roleId, permissionId })));
    }
    // Launch operates in Lamongan; more areas are added by the Owner through master data.
    await tx.insert(areas).values({ code: 'LMG', name: 'Lamongan' }).onConflictDoNothing({ target: areas.code });
    await ensureMasterDefaults(tx);
    await ensureFinanceDefaults(tx);
    await ensureAiAgentDefaults(tx);
  });
  console.info('Canonical RBAC registry initialized. No users, sessions, passwords, or elevated accounts created.');
} finally {
  await client.end({ timeout: 5 });
}
