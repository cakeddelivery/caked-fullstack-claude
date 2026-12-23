import { randomBytes, randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import type { Config } from '../src/config/env.js';
import type { Database } from '../src/db/client.js';
import { areas, customers, orders, devices, drivers, notificationOutbox, permissions, rolePermissions, roles, sessions, userRoles, users } from '../src/db/schema.js';
import { nextDriverCode } from '../src/modules/drivers/codes.js';
import { STEP_UP_WINDOW_MS } from '../src/modules/auth/elevation.js';
import { ensureFinanceDefaults } from '../src/modules/finance/service.js';
import { ensureMasterDefaults } from '../src/modules/master/defaults.js';
import { PERMISSION_KEYS, REGISTRY } from '../src/modules/rbac/registry.js';
import type { RainReading } from '../src/modules/weather/rain-satellite.js';
import { hashToken } from '../src/shared/security.js';

export const TOKEN_SECRET = 'test-only-secret-longer-than-thirty-two-characters';

export function testConfig(databaseUrl: string, storageDir: string, port = 3003): Config {
  return { databaseUrl, nodeEnv: 'test', host: '127.0.0.1', port, allowedOrigin: 'http://localhost:' + port, tokenSecret: TOKEN_SECRET, otpTtlSeconds: 300, sessionTtlSeconds: 3600, storageDir };
}

export function requireTestDatabase(): string | undefined {
  const url = process.env.TEST_DATABASE_URL;
  if (url && !new URL(url).pathname.endsWith('_auth_test')) throw new Error('Integration tests require a dedicated auth_test database');
  return url;
}

/** An outbox run takes the oldest 500 messages first. The files before this one leave hundreds waiting, which would push this file's own messages out of the run. */
export async function expireWaitingMessages(db: Database): Promise<void> {
  await db.update(notificationOutbox).set({ status: 'EXPIRED' }).where(eq(notificationOutbox.status, 'PENDING'));
}

/** Applies migrations and the canonical RBAC registry exactly like scripts/seed.ts does. */
export async function prepareDatabase(db: Database): Promise<{ areaId: string }> {
  await migrate(db, { migrationsFolder: './migrations' });
  for (const entry of REGISTRY) await db.insert(roles).values({ code: entry.code, name: entry.name }).onConflictDoNothing({ target: roles.code });
  for (const code of PERMISSION_KEYS) {
    const separator = code.lastIndexOf('.');
    await db.insert(permissions).values({ code, resource: code.slice(0, separator), action: code.slice(separator + 1), scope: code.endsWith('.own') ? 'SELF' : 'GLOBAL' }).onConflictDoNothing({ target: permissions.code });
  }
  const permissionRows = await db.select().from(permissions);
  const permissionByCode = new Map(permissionRows.map((row) => [row.code, row.id]));
  for (const entry of REGISTRY) {
    const [role] = await db.select().from(roles).where(eq(roles.code, entry.code));
    for (const key of entry.permissionKeys) {
      const permissionId = permissionByCode.get(key);
      if (role && permissionId) await db.insert(rolePermissions).values({ roleId: role.id, permissionId }).onConflictDoNothing();
    }
  }
  await db.insert(areas).values({ code: 'LMG', name: 'Lamongan' }).onConflictDoNothing({ target: areas.code });
  const [area] = await db.select().from(areas).where(eq(areas.code, 'LMG'));
  await ensureMasterDefaults(db);
  await ensureFinanceDefaults(db);
  return { areaId: area!.id };
}

// A random (not sequential) suffix: the local test database is never reset between separate `vitest run`
// invocations, and a counter that restarts at 0 every process collides with an earlier run's counter at the same
// millisecond-timestamp tail (seen breaking tests/insights.test.ts and tests/announcements.test.ts).
const randomDigits = (count: number): string => Array.from({ length: count }, () => Math.floor(Math.random() * 10)).join('');
// Several numbers are often minted within one millisecond (3 random digits left to tell them apart), so a repeat inside
// this process is re-rolled instead of left to chance.
const issuedPhones = new Set<string>();
export const uniquePhone = (): string => {
  let phone = '';
  do phone = '+6285' + String(Date.now()).slice(-7) + randomDigits(3); while (issuedPhones.has(phone));
  issuedPhones.add(phone);
  return phone;
};
export const uniqueNik = (): string => '35' + String(Date.now()).slice(-8) + randomDigits(6);

export function withDriverParties<T extends { service_code: string; customer_name: string; customer_whatsapp: string }>(payload: T) {
  const contact = { name: payload.customer_name, whatsapp: payload.customer_whatsapp };
  return {
    ...payload,
    parties: payload.service_code === 'ED_SEND'
      ? { customer_role: 'SENDER', sender: contact, delivery_fee_payer: 'SENDER' }
      : { customer_role: 'CUSTOMER', service_recipient: contact },
  };
}

/** A verified account session for tests that need an actor without walking the OTP flow. */
export async function issueSession(db: Database, userId: string, options: { elevated?: boolean } = {}): Promise<string> {
  const deviceId = randomUUID();
  const token = randomBytes(32).toString('base64url');
  await db.insert(devices).values({ id: deviceId, userId, name: 'test', platform: 'test' });
  await db.insert(sessions).values({ id: randomUUID(), userId, deviceId, tokenHash: hashToken(token, TOKEN_SECRET), kind: 'ACCOUNT', verificationLevel: options.elevated ? 'ELEVATED' : 'VERIFIED', ...(options.elevated ? { elevatedUntil: new Date(Date.now() + STEP_UP_WINDOW_MS) } : {}), expiresAt: new Date(Date.now() + 3_600_000) });
  return token;
}

export async function createActor(db: Database, roleCode: string, label: string, scope: { type: 'GLOBAL' | 'SELF'; id?: string } = { type: 'GLOBAL' }, options: { elevated?: boolean } = {}): Promise<{ userId: string; token: string }> {
  const userId = randomUUID();
  await db.insert(users).values({ id: userId, userType: roleCode, displayName: label, whatsappNumber: uniquePhone() });
  const [role] = await db.select().from(roles).where(eq(roles.code, roleCode));
  if (!role) throw new Error('canonical role missing: ' + roleCode);
  await db.insert(userRoles).values({ userId, roleId: role.id, scopeType: scope.type, ...(scope.id ? { scopeId: scope.id } : {}), assignedBy: userId, reason: 'test fixture', effectiveFrom: new Date() });
  return { userId, token: await issueSession(db, userId, options) };
}

/** Smallest payload that passes the JPEG magic-byte check. */
export const tinyJpeg = (seed = 0): string => 'data:image/jpeg;base64,' + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(120, seed), randomBytes(6)]).toString('base64');
export const tinyPng = (): string => 'data:image/png;base64,' + Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(120, 1)]).toString('base64');
export const authHeader = (token: string) => ({ authorization: 'Bearer ' + token });
export const idem = () => ({ 'idempotency-key': 'test-' + randomUUID() });

/** An active, verified driver with a SELF-scoped DRIVER role, like an approved application would produce. */
export async function createDriver(db: Database, areaId: string, overrides: Partial<typeof drivers.$inferInsert> = {}): Promise<{ userId: string; driverId: string; token: string }> {
  const userId = randomUUID();
  await db.insert(users).values({ id: userId, userType: 'DRIVER', displayName: 'Driver Uji', whatsappNumber: uniquePhone() });
  const driver = await db.transaction(async (tx) => {
    const [row] = await tx.insert(drivers).values({ userId, driverCode: await nextDriverCode(tx), areaId, balanceAmount: 1_000_000, ...overrides }).returning();
    return row!;
  });
  const [role] = await db.select().from(roles).where(eq(roles.code, 'DRIVER'));
  await db.insert(userRoles).values({ userId, roleId: role!.id, scopeType: 'SELF', scopeId: driver.id, assignedBy: userId, reason: 'test fixture', effectiveFrom: new Date() });
  return { userId, driverId: driver.id, token: await issueSession(db, userId) };
}

/** A verified customer account (as if converted from Guest via WhatsApp OTP), with a SELF-scoped CUSTOMER role and an ACCOUNT session — bypasses the OTP flow, same shortcut createDriver takes. */
export async function createCustomer(db: Database, overrides: Partial<typeof customers.$inferInsert> = {}): Promise<{ userId: string; customerId: string; whatsappNumber: string; token: string }> {
  const userId = randomUUID();
  const whatsappNumber = overrides.whatsappNumber ?? uniquePhone();
  await db.insert(users).values({ id: userId, userType: 'CUSTOMER', displayName: 'Pelanggan Uji', whatsappNumber });
  const [customer] = await db.insert(customers).values({ userId, whatsappNumber, name: 'Pelanggan Uji', accountConvertedAt: new Date(), ...overrides }).returning();
  const [role] = await db.select().from(roles).where(eq(roles.code, 'CUSTOMER'));
  if (!role) throw new Error('canonical role missing: CUSTOMER');
  await db.insert(userRoles).values({ userId, roleId: role.id, scopeType: 'SELF', scopeId: customer!.id, assignedBy: userId, reason: 'test fixture', effectiveFrom: new Date() });
  const deviceId = randomUUID();
  const token = randomBytes(32).toString('base64url');
  await db.insert(devices).values({ id: deviceId, userId, customerId: customer!.id, name: 'test', platform: 'test' });
  await db.insert(sessions).values({ id: randomUUID(), userId, customerId: customer!.id, deviceId, tokenHash: hashToken(token, TOKEN_SECRET), kind: 'ACCOUNT', verificationLevel: 'VERIFIED', expiresAt: new Date(Date.now() + 3_600_000) });
  return { userId, customerId: customer!.id, whatsappNumber, token };
}

export async function createArea(db: Database, label: string): Promise<string> {
  const [area] = await db.insert(areas).values({ code: label + '-' + randomBytes(3).toString('hex'), name: 'Area ' + label }).returning();
  return area!.id;
}

/** A signed-in customer session for the customer of an existing order (the invoice page needs it for rating, Bantuan and the reward claim, Cak Ed 1 Des 2026). */
export async function customerTokenForOrder(db: Database, orderId: string): Promise<string> {
  const [order] = await db.select({ customerId: orders.customerId }).from(orders).where(eq(orders.id, orderId));
  const [customer] = await db.select().from(customers).where(eq(customers.id, order!.customerId));
  let userId = customer!.userId;
  if (!userId) {
    userId = randomUUID();
    await db.insert(users).values({ id: userId, userType: 'CUSTOMER', displayName: customer!.name, whatsappNumber: customer!.whatsappNumber });
    await db.update(customers).set({ userId }).where(eq(customers.id, customer!.id));
    const [role] = await db.select().from(roles).where(eq(roles.code, 'CUSTOMER'));
    await db.insert(userRoles).values({ userId, roleId: role!.id, scopeType: 'SELF', scopeId: customer!.id, assignedBy: userId, reason: 'test fixture', effectiveFrom: new Date() });
  }
  const deviceId = randomUUID();
  const token = randomBytes(32).toString('base64url');
  await db.insert(devices).values({ id: deviceId, userId, customerId: customer!.id, name: 'test', platform: 'test' });
  await db.insert(sessions).values({ id: randomUUID(), userId, customerId: customer!.id, deviceId, tokenHash: hashToken(token, TOKEN_SECRET), kind: 'ACCOUNT', verificationLevel: 'VERIFIED', expiresAt: new Date(Date.now() + 3_600_000) });
  return token;
}

type Sky = 'HERE' | 'NEAR' | 'NONE' | null;
/** What the rain satellite says at one place; null: no picture. */
export function sky(level: Sky, at: Date | string = new Date(Date.now() - 20 * 60_000), over: { mm_per_hour?: number; nearest_km?: number } = {}): RainReading {
  if (level === null) return { available: false, reason: 'NO_DATA' };
  const seen = { HERE: { mm_per_hour: 3.2, nearest_km: 1.4 }, NEAR: { mm_per_hour: 0, nearest_km: 8.3 }, NONE: { mm_per_hour: 0, nearest_km: null } }[level];
  return { available: true, level, raining: level === 'HERE', ...seen, ...over, observed_at: new Date(at).toISOString() };
}

/** A rain satellite for tests: `now` answers read() and `past` answers readAt(); both get the place, so a test can make it rain in one spot. */
export function fakeSatellite() {
  const calls: { latitude: number; longitude: number; at?: Date }[] = [];
  const fake = {
    calls,
    now: (_latitude: number, _longitude: number): RainReading | Promise<RainReading> => sky('NONE'),
    past: (_latitude: number, _longitude: number, _at: Date): RainReading | Promise<RainReading> => sky(null),
    async read(latitude: number, longitude: number) { calls.push({ latitude, longitude }); return fake.now(latitude, longitude); },
    async readAt(latitude: number, longitude: number, at: Date) { calls.push({ latitude, longitude, at }); return fake.past(latitude, longitude, at); },
    async check() { return { newest_at: null as string | null, error: null as string | null }; },
  };
  return fake;
}
