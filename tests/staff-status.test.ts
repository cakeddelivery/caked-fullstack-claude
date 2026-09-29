import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { InjectOptions } from 'fastify';
import { and, eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { auditLogs, users } from '../src/db/schema.js';
import { authHeader, createActor, createDriver, idem, issueSession, prepareDatabase, requireTestDatabase, testConfig, uniquePhone } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Owner toggles an Ops Admin / Finance Admin account status directly (PostgreSQL integration)', () => {
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId: string;
  let counter = 0;
  beforeAll(async () => {
    ({ areaId } = await prepareDatabase(resources.db));
    app = await buildApp(testConfig(databaseUrl!, '/tmp/staff-status-test', 3087));
  });
  afterAll(async () => { await app?.close(); await resources.client.end(); });

  const inject = (options: InjectOptions) => app.inject({ ...options, remoteAddress: `10.62.${Math.floor(++counter / 250)}.${counter % 250}` });
  async function createStaff(owner: { token: string }, roleCode: 'OPS_ADMIN' | 'FINANCE_ADMIN' = 'OPS_ADMIN') {
    const payload = { display_name: 'Staf Uji', whatsapp_number: uniquePhone(), email: 'staf-' + randomUUID() + '@example.com', role_code: roleCode };
    const res = await inject({ method: 'POST', url: '/api/v1/owner/staff-accounts', headers: { ...authHeader(owner.token), ...idem(), 'content-type': 'application/json' }, payload: JSON.stringify(payload) });
    expect(res.statusCode).toBe(201);
    return res.json().data.user_id as string;
  }
  const setStatus = (token: string | null, userId: string, payload: unknown) =>
    inject({ method: 'PATCH', url: `/api/v1/owner/staff-accounts/${userId}/status`, headers: { ...(token ? authHeader(token) : {}), 'content-type': 'application/json' }, payload: JSON.stringify(payload) });

  it('deactivates a staff account, revokes its sessions, and reactivates it, both audited', async () => {
    const owner = await createActor(resources.db, 'OWNER', 'Owner Status', { type: 'GLOBAL' }, { elevated: true });
    const staffId = await createStaff(owner);
    const staffSession = await issueSession(resources.db, staffId);

    const off = await setStatus(owner.token, staffId, { status: 'INACTIVE', reason: 'Uji nonaktifkan' });
    expect(off.statusCode).toBe(200);
    expect(off.json().data).toMatchObject({ user_id: staffId, status: 'INACTIVE' });
    const [afterOff] = await resources.db.select({ status: users.status }).from(users).where(eq(users.id, staffId));
    expect(afterOff!.status).toBe('INACTIVE');
    const staffMe = await app.inject({ url: '/api/v1/auth/me', headers: authHeader(staffSession) });
    expect(staffMe.statusCode).toBe(401); // its session was revoked

    const on = await setStatus(owner.token, staffId, { status: 'ACTIVE', reason: 'Uji aktifkan lagi' });
    expect(on.statusCode).toBe(200);
    const [afterOn] = await resources.db.select({ status: users.status }).from(users).where(eq(users.id, staffId));
    expect(afterOn!.status).toBe('ACTIVE');

    const audits = await resources.db.select().from(auditLogs).where(and(eq(auditLogs.action, 'owner.staff_account.status_changed'), eq(auditLogs.entityId, staffId)));
    expect(audits.length).toBe(2);
  });

  it('requires owner.users.manage and elevation, and refuses setting the same status twice', async () => {
    const owner = await createActor(resources.db, 'OWNER', 'Owner Status B', { type: 'GLOBAL' }, { elevated: true });
    const staffId = await createStaff(owner);
    const notElevated = await createActor(resources.db, 'OWNER', 'Owner belum elevated');
    expect((await setStatus(notElevated.token, staffId, { status: 'INACTIVE', reason: 'coba' })).statusCode).toBe(403);
    const stranger = await createActor(resources.db, 'FINANCE_ADMIN', 'Bukan Owner', { type: 'GLOBAL' }, { elevated: true });
    expect((await setStatus(stranger.token, staffId, { status: 'INACTIVE', reason: 'coba' })).statusCode).toBe(403);
    expect((await setStatus(null, staffId, { status: 'INACTIVE', reason: 'coba' })).statusCode).toBe(401);
    expect((await setStatus(owner.token, staffId, { status: 'ACTIVE', reason: 'sudah aktif' })).statusCode).toBe(409);
  });

  it('refuses a target that is not an active Ops Admin / Finance Admin, and an unknown user', async () => {
    const owner = await createActor(resources.db, 'OWNER', 'Owner Status C', { type: 'GLOBAL' }, { elevated: true });
    const driver = await createDriver(resources.db, areaId);
    expect((await setStatus(owner.token, driver.userId, { status: 'INACTIVE', reason: 'coba' })).statusCode).toBe(403);
    const otherOwner = await createActor(resources.db, 'OWNER', 'Owner Lain', { type: 'GLOBAL' });
    expect((await setStatus(owner.token, otherOwner.userId, { status: 'INACTIVE', reason: 'coba' })).statusCode).toBe(403);
    expect((await setStatus(owner.token, randomUUID(), { status: 'INACTIVE', reason: 'coba' })).statusCode).toBe(404);
    expect((await setStatus(owner.token, driver.userId, { status: 'not-a-status', reason: 'x' })).statusCode).toBe(400);
  });
});
