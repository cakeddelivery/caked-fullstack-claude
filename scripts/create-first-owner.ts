/**
 * One-time production bootstrap: creates the very first Owner so someone can sign in with WhatsApp OTP.
 * It refuses to run once any active Owner exists; every later account goes through the Owner approval flow.
 *
 * Usage (on the server):
 *   docker compose -f docker-compose.prod.yml run --rm app node dist/scripts/create-first-owner.js --name "Nama Owner" --phone 081234567890
 */
import { and, eq, isNull } from 'drizzle-orm';
import { loadConfig } from '../src/config/env.js';
import { createDatabase } from '../src/db/client.js';
import { auditLogs, roles, userRoles, users } from '../src/db/schema.js';
import { normalizeWhatsapp } from '../src/shared/security.js';

function argument(name: string): string {
  const index = process.argv.indexOf(`--${name}`);
  const value = index >= 0 ? process.argv[index + 1] : undefined;
  if (!value || value.startsWith('--')) throw new Error(`Missing --${name}. Example: --name "Nama Owner" --phone 081234567890`);
  return value;
}

const displayName = argument('name').trim();
const whatsappNumber = normalizeWhatsapp(argument('phone'));
if (displayName.length < 2) throw new Error('Name is too short.');
if (!/^\+[1-9]\d{7,14}$/.test(whatsappNumber)) throw new Error('Phone must resolve to E.164, for example 081234567890.');

const { db, client } = createDatabase(loadConfig().databaseUrl);
try {
  await db.transaction(async (tx) => {
    const [role] = await tx.select().from(roles).where(and(eq(roles.code, 'OWNER'), isNull(roles.deletedAt)));
    if (!role) throw new Error('Role OWNER is missing. Run the seed first (node dist/scripts/seed.js).');
    const [existing] = await tx.select({ id: userRoles.id }).from(userRoles).where(and(eq(userRoles.roleId, role.id), isNull(userRoles.deletedAt), isNull(userRoles.revokedAt)));
    if (existing) throw new Error('An active Owner already exists. Add other accounts through the Owner approval flow.');

    let [user] = await tx.select().from(users).where(and(eq(users.whatsappNumber, whatsappNumber), isNull(users.deletedAt)));
    if (!user) [user] = await tx.insert(users).values({ userType: 'OWNER', displayName, whatsappNumber, status: 'ACTIVE' }).returning();
    await tx.insert(userRoles).values({ userId: user!.id, roleId: role.id, scopeType: 'GLOBAL', assignedBy: user!.id, reason: 'First Owner bootstrap', effectiveFrom: new Date() });
    await tx.insert(auditLogs).values({ actorType: 'SYSTEM', source: 'system', action: 'owner.bootstrap.created', entityType: 'user', entityId: user!.id, correlationId: 'first-owner', afterData: { role: 'OWNER' } });
  });
  console.info('First Owner created for ' + whatsappNumber + '. Sign in with WhatsApp OTP.');
} finally {
  await client.end({ timeout: 5 });
}
