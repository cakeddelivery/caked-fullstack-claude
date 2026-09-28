/**
 * Provisions a staff account (Driver, Ops Admin, Finance Admin, Owner) so a
 * WhatsApp OTP login lands on the right role. Idempotent: an existing number
 * keeps its user record and only gains the requested GLOBAL role assignment.
 *
 * Usage: npm run staff:local -- --role DRIVER --name "Cak Driver" --phone 081234567890 [--email nama@gmail.com]
 * Driver and Admin sign in with Google, so --email must be the Google account's address.
 */
import { and, eq, isNull } from 'drizzle-orm';
import { createDatabase } from '../src/db/client.js';
import { loadConfig } from '../src/config/env.js';
import { areas, auditLogs, drivers, roles, userRoles, users } from '../src/db/schema.js';
import { nextDriverCode } from '../src/modules/drivers/codes.js';
import { normalizeWhatsapp } from '../src/shared/security.js';
import { ROLE_CODES } from '../src/modules/rbac/registry.js';

function argument(name: string): string {
  const index = process.argv.indexOf(`--${name}`);
  const value = index >= 0 ? process.argv[index + 1] : undefined;
  if (!value || value.startsWith('--')) throw new Error(`Missing --${name}. Example: --role DRIVER --name "Cak Driver" --phone 081234567890`);
  return value;
}

const roleCode = argument('role').toUpperCase();
if (!ROLE_CODES.includes(roleCode as (typeof ROLE_CODES)[number])) {
  throw new Error(`Unknown role ${roleCode}. Use one of: ${ROLE_CODES.join(', ')}`);
}
const displayName = argument('name').trim();
const whatsappNumber = normalizeWhatsapp(argument('phone'));
const emailIndex = process.argv.indexOf('--email');
const email = emailIndex >= 0 ? process.argv[emailIndex + 1]?.trim().toLowerCase() : undefined;
if (email !== undefined && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('--email must be a valid email address.');
if (!/^\+[1-9]\d{7,14}$/.test(whatsappNumber)) throw new Error('Phone must resolve to E.164, for example 081234567890.');

const config = loadConfig();
if (config.nodeEnv === 'production') throw new Error('Refusing to provision staff directly in production; use the Owner approval flow.');

const { db, client } = createDatabase(config.databaseUrl);
try {
  const summary = await db.transaction(async (tx) => {
    const [role] = await tx.select().from(roles).where(and(eq(roles.code, roleCode), isNull(roles.deletedAt)));
    if (!role) throw new Error(`Role ${roleCode} is missing. Run the RBAC seed first.`);

    let [user] = await tx.select().from(users).where(and(eq(users.whatsappNumber, whatsappNumber), isNull(users.deletedAt)));
    let created = false;
    if (!user) {
      [user] = await tx.insert(users).values({ userType: roleCode, displayName, whatsappNumber, status: 'ACTIVE', ...(email ? { email } : {}) }).returning();
      created = true;
      await tx.insert(auditLogs).values({
        actorType: 'SYSTEM', source: 'system', action: 'staff.bootstrap.user_created', entityType: 'user',
        entityId: user!.id, correlationId: 'staff-bootstrap', afterData: { user_type: roleCode },
      });
    }

    // Drivers get a real driver record and a SELF-scoped role, exactly like an approved application.
    let scope: { type: 'GLOBAL' | 'SELF'; id: string | null } = { type: 'GLOBAL', id: null };
    if (roleCode === 'DRIVER') {
      const [area] = await tx.select().from(areas).where(eq(areas.code, 'LMG'));
      if (!area) throw new Error('Area LMG is missing. Run the RBAC seed first.');
      let [driver] = await tx.select().from(drivers).where(and(eq(drivers.userId, user!.id), isNull(drivers.deletedAt)));
      if (!driver) {
        [driver] = await tx.insert(drivers).values({ userId: user!.id, driverCode: await nextDriverCode(tx), areaId: area.id, regionName: 'Lamongan' }).returning();
      }
      scope = { type: 'SELF', id: driver!.id };
    }
    const [existing] = await tx
      .select()
      .from(userRoles)
      .where(and(eq(userRoles.userId, user!.id), eq(userRoles.roleId, role.id), eq(userRoles.scopeType, scope.type), isNull(userRoles.deletedAt), isNull(userRoles.revokedAt)));
    if (!existing) {
      await tx.insert(userRoles).values({
        userId: user!.id, roleId: role.id, scopeType: scope.type, ...(scope.id ? { scopeId: scope.id } : {}), assignedBy: user!.id,
        reason: 'Local bootstrap for manual testing', effectiveFrom: new Date(),
      });
      await tx.insert(auditLogs).values({
        actorType: 'SYSTEM', source: 'system', action: 'staff.bootstrap.role_assigned', entityType: 'user',
        entityId: user!.id, correlationId: 'staff-bootstrap', afterData: { role: roleCode, scope: scope.type },
      });
    }
    return { userId: user!.id, created, roleAlreadyPresent: Boolean(existing) };
  });

  console.info(
    `${summary.created ? 'Created' : 'Reused'} user ${summary.userId} for ${whatsappNumber}; ` +
      `${summary.roleAlreadyPresent ? 'role already assigned' : `${roleCode} role assigned`}. ${email ? `Sign in with Google (${email}).` : 'No email set, so it cannot sign in with Google yet.'}`,
  );
} finally {
  await client.end({ timeout: 5 });
}
