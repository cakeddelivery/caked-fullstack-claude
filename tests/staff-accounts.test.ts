import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { auditLogs, roles, userRoles, users } from '../src/db/schema.js';
import { authHeader, createActor, createDriver, idem, issueSession, prepareDatabase, requireTestDatabase, testConfig, uniquePhone } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Owner adds an Ops Admin / Finance Admin directly (PostgreSQL integration)', () => {
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId: string;
  beforeAll(async () => {
    ({ areaId } = await prepareDatabase(resources.db));
    app = await buildApp(testConfig(databaseUrl!, '/tmp/staff-accounts-test', 3088));
  });
  afterAll(async () => { await app?.close(); await resources.client.end(); });

  const body = (overrides: Record<string, unknown> = {}) => ({
    display_name: 'Admin Baru', whatsapp_number: uniquePhone(), email: 'admin-' + randomUUID() + '@example.com', role_code: 'OPS_ADMIN', ...overrides,
  });
  let counter = 0;
  // Each call gets its own source IP so the route's own 10/min rate limit never trips between unrelated tests.
  const create = (token: string | null, payload: unknown, headers: Record<string, string> = idem()) =>
    app.inject({ method: 'POST', url: '/api/v1/owner/staff-accounts', remoteAddress: `10.61.${Math.floor(++counter / 250)}.${counter % 250}`, headers: { ...(token ? authHeader(token) : {}), ...headers, 'content-type': 'application/json' }, payload: JSON.stringify(payload) });

  it('requires owner.users.manage and an elevated session — no second approver needed', async () => {
    const notElevated = await createActor(resources.db, 'OWNER', 'Owner belum elevated');
    expect((await create(notElevated.token, body())).statusCode).toBe(403);
    expect((await create(notElevated.token, body())).json().error.code).toBe('ELEVATION_REQUIRED');

    const stranger = await createActor(resources.db, 'OPS_ADMIN', 'Bukan Owner', { type: 'GLOBAL' }, { elevated: true });
    expect((await create(stranger.token, body())).statusCode).toBe(403);
    expect((await create(null, body())).statusCode).toBe(401);
  });

  it('creates the user and grants the role in one step, with no PENDING_APPROVAL step and no second Owner', async () => {
    const owner = await createActor(resources.db, 'OWNER', 'Solo Owner', { type: 'GLOBAL' }, { elevated: true });
    const payload = body({ role_code: 'FINANCE_ADMIN' });
    const res = await create(owner.token, payload);
    expect(res.statusCode).toBe(201);
    expect(res.json().data).toMatchObject({ display_name: 'Admin Baru', email: payload.email, whatsapp_number: payload.whatsapp_number, role: 'FINANCE_ADMIN' });

    const [user] = await resources.db.select().from(users).where(and(eq(users.whatsappNumber, payload.whatsapp_number), isNull(users.deletedAt)));
    expect(user).toMatchObject({ userType: 'FINANCE_ADMIN', displayName: 'Admin Baru', email: payload.email, status: 'ACTIVE' });
    const [role] = await resources.db.select().from(roles).where(eq(roles.code, 'FINANCE_ADMIN'));
    const [assignment] = await resources.db.select().from(userRoles).where(and(eq(userRoles.userId, user!.id), eq(userRoles.roleId, role!.id)));
    expect(assignment).toMatchObject({ scopeType: 'GLOBAL', scopeId: null, status: 'ACTIVE' });
    const created = await resources.db.select().from(auditLogs).where(and(eq(auditLogs.action, 'owner.staff_account.created'), eq(auditLogs.entityId, user!.id)));
    expect(created.length).toBe(1);

    // The new account can sign in on its own (password fallback) immediately, no separate approval step.
    const elevatedNewAccount = await issueSession(resources.db, user!.id, { elevated: true });
    const setPassword = await app.inject({ method: 'PUT', url: '/api/v1/auth/password', headers: authHeader(elevatedNewAccount), payload: { new_password: 'kata-sandi-panjang' } });
    expect(setPassword.statusCode).toBe(200);
    const login = await app.inject({ method: 'POST', url: '/api/v1/auth/password/login', payload: { email: payload.email, password: 'kata-sandi-panjang', device: { name: 'x', platform: 'test' } } });
    expect(login.statusCode).toBe(200);
  });

  it('refuses OWNER as a role, and refuses a WhatsApp number or email already used by another account', async () => {
    const owner = await createActor(resources.db, 'OWNER', 'Owner Uji', { type: 'GLOBAL' }, { elevated: true });
    expect((await create(owner.token, body({ role_code: 'OWNER' }))).statusCode).toBe(400);
    expect((await create(owner.token, body({ role_code: 'DRIVER' }))).statusCode).toBe(400);

    const driver = await createDriver(resources.db, areaId);
    const [driverUser] = await resources.db.select().from(users).where(eq(users.id, driver.userId));
    const dup = await create(owner.token, body({ whatsapp_number: driverUser!.whatsappNumber }));
    expect(dup.statusCode).toBe(409);
    expect(dup.json().error.code).toBe('IDENTITY_TAKEN');

    const email = 'taken-' + randomUUID() + '@example.com';
    await resources.db.update(users).set({ email }).where(eq(users.id, driver.userId));
    const dupEmail = await create(owner.token, body({ email }));
    expect(dupEmail.statusCode).toBe(409);
    expect(dupEmail.json().error.code).toBe('IDENTITY_TAKEN');
  });

  it('is idempotent: replaying the same key returns the same result without creating a second account', async () => {
    const owner = await createActor(resources.db, 'OWNER', 'Owner Idem', { type: 'GLOBAL' }, { elevated: true });
    const payload = body();
    const headers = idem();
    const first = await create(owner.token, payload, headers);
    expect(first.statusCode).toBe(201);
    const second = await create(owner.token, payload, headers);
    expect(second.statusCode).toBe(201);
    expect(second.json().data.user_id).toBe(first.json().data.user_id);
    expect(second.headers['idempotent-replayed']).toBe('true');
    const matches = await resources.db.select({ id: users.id }).from(users).where(and(eq(users.whatsappNumber, payload.whatsapp_number), isNull(users.deletedAt)));
    expect(matches).toHaveLength(1);
  });
});
