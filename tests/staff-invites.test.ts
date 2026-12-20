import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { notificationOutbox, roles, userRoles, users } from '../src/db/schema.js';
import { authHeader, createActor, idem, issueSession, prepareDatabase, requireTestDatabase, testConfig, tinyJpeg, uniquePhone } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('One permanent staff registration link (PostgreSQL integration)', () => {
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  beforeAll(async () => {
    await prepareDatabase(resources.db);
    app = await buildApp(testConfig(databaseUrl!, '/tmp/staff-invites-test', 3089));
  });
  afterAll(async () => { await app?.close(); await resources.client.end(); });

  let counter = 0;
  const ip = () => `10.71.${Math.floor(++counter / 250)}.${counter % 250}`;
  const link = (token: string) => app.inject({ method: 'GET', url: '/api/v1/owner/staff-invite', headers: authHeader(token) });
  const apply = (token: string, payload: Record<string, unknown>) => app.inject({ method: 'POST', url: `/api/v1/public/staff-invites/${token}/applications`, remoteAddress: ip(), headers: idem(), payload });
  const person = (overrides: Record<string, unknown> = {}) => ({
    role_code: 'HRD', display_name: 'Calon Staf', nickname: 'Calon', whatsapp_number: uniquePhone(), email: 'staf-' + randomUUID() + '@example.com', consent: true,
    address_text: 'Jl. Sunan Giri No. 3, Tumenggungan, Lamongan', birth_place: 'Lamongan', birth_date: '1995-05-17', nik: '3524' + String(Math.floor(Math.random() * 1e12)).padStart(12, '0'),
    sim_photo: tinyJpeg(), sim_expires_on: '2030-01-31', ...overrides,
  });
  const pending = async (owner: string) => (await app.inject({ method: 'GET', url: '/api/v1/owner/staff-applications', headers: authHeader(owner) })).json().data as { id: string; email: string; sim_file_id: string }[];

  it('shows one stable link to the Owner only', async () => {
    const owner = await createActor(resources.db, 'OWNER', 'Owner Link', { type: 'GLOBAL' });
    const first = (await link(owner.token)).json().data as { token: string; path: string; roles: { code: string }[] };
    expect(first.path).toBe('/daftar-staf/' + first.token);
    expect(first.roles.map((row) => row.code)).toEqual(['OPS_ADMIN', 'HRD', 'FINANCE_ADMIN']);
    expect(((await link(owner.token)).json().data as { token: string }).token).toBe(first.token);
    const other = await createActor(resources.db, 'OPS_ADMIN', 'Bukan Owner', { type: 'GLOBAL' });
    expect((await link(other.token)).statusCode).toBe(403);
  });

  it('applicant picks the Jabatan, Owner changes it, approves, and the applicant signs in with the chosen password', async () => {
    const owner = await createActor(resources.db, 'OWNER', 'Owner Setuju', { type: 'GLOBAL' }, { elevated: true });
    const { token } = (await link(owner.token)).json().data as { token: string };
    expect((await app.inject({ method: 'GET', url: `/api/v1/public/staff-invites/${token}`, remoteAddress: ip() })).json().data.roles).toHaveLength(3);

    const input = person();
    const sent = await apply(token, input);
    expect(sent.statusCode).toBe(201);
    expect((await apply(token, { ...person(), whatsapp_number: input.whatsapp_number })).statusCode).toBe(409);
    expect((await apply(token, { ...person(), nickname: undefined })).statusCode).toBe(400);
    expect((await apply(token, person({ nik: '123' }))).statusCode).toBe(400);
    expect((await apply(token, { ...person(), sim_photo: undefined })).statusCode).toBe(400);

    const row = (await pending(owner.token)).find((item) => item.email === input.email)!;
    expect(row.sim_file_id).toBeTruthy();
    const photo = await app.inject({ method: 'GET', url: `/api/v1/files/${row.sim_file_id}`, headers: authHeader(owner.token) });
    expect(photo.statusCode).toBe(200);
    const other = await createActor(resources.db, 'OPS_ADMIN', 'Bukan Owner Foto', { type: 'GLOBAL' });
    expect((await app.inject({ method: 'GET', url: `/api/v1/files/${row.sim_file_id}`, headers: authHeader(other.token) })).statusCode).toBe(404);

    const attempt = (password: string) => ({ method: 'POST' as const, url: '/api/v1/auth/password/login', payload: { email: input.email, password, device: { name: 'x', platform: 'test' } } });
    expect((await app.inject(attempt('Apapun12345'))).statusCode).not.toBe(200);
    // Applied as HRD, the Owner approves the account as Admin OPS instead.
    const approved = await app.inject({ method: 'POST', url: `/api/v1/owner/staff-applications/${row.id}/approve`, headers: authHeader(owner.token), payload: { role_code: 'OPS_ADMIN' } });
    expect(approved.statusCode).toBe(200);
    expect(approved.json().data.role).toBe('OPS_ADMIN');
    // No password was chosen at registration: a random starting password is created, queued by WhatsApp, and must be changed at first login.
    const initial = approved.json().data.initial_password as string;
    expect(initial).toMatch(/^Ed[A-Za-z2-9]{8}\d$/);
    const [queued] = await resources.db.select().from(notificationOutbox).where(and(eq(notificationOutbox.entityId, row.id), eq(notificationOutbox.kind, 'STAFF_APPROVED')));
    expect(queued!.body).toContain(initial);
    expect(queued!.body).toContain(input.email);
    expect((await app.inject(attempt(initial))).statusCode).toBe(200);
    const me = await app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: authHeader(await issueSession(resources.db, approved.json().data.user_id)) });
    expect(me.json().data.must_change_password).toBe(true);
    expect((await app.inject({ method: 'POST', url: `/api/v1/owner/staff-applications/${row.id}/approve`, headers: authHeader(owner.token), payload: {} })).statusCode).toBe(422);

    // Even after acceptance the Owner can change the Jabatan: the old staff role is revoked, the new one granted.
    const change = await app.inject({ method: 'PATCH', url: `/api/v1/owner/staff-applications/${row.id}/role`, headers: authHeader(owner.token), payload: { role_code: 'FINANCE_ADMIN' } });
    expect(change.statusCode).toBe(200);
    const [user] = await resources.db.select().from(users).where(and(eq(users.email, input.email), isNull(users.deletedAt)));
    expect(user!.userType).toBe('FINANCE_ADMIN');
    const grants = await resources.db.select({ code: roles.code, status: userRoles.status }).from(userRoles).innerJoin(roles, eq(roles.id, userRoles.roleId)).where(eq(userRoles.userId, user!.id));
    expect(grants.filter((grant) => grant.status === 'ACTIVE').map((grant) => grant.code)).toEqual(['FINANCE_ADMIN']);
    expect(grants.find((grant) => grant.code === 'OPS_ADMIN')?.status).toBe('REVOKED');
    expect((await app.inject({ method: 'PATCH', url: `/api/v1/owner/staff-applications/${row.id}/role`, headers: authHeader(owner.token), payload: { role_code: 'FINANCE_ADMIN' } })).statusCode).toBe(409);
  });

  it('lets HRD (not Admin OPS) read the link, verify and approve applicants', async () => {
    const owner = await createActor(resources.db, 'OWNER', 'Owner Untuk HRD', { type: 'GLOBAL' });
    const { token } = (await link(owner.token)).json().data as { token: string };
    const input = person({ role_code: 'OPS_ADMIN' });
    expect((await apply(token, input)).statusCode).toBe(201);
    const hrd = await createActor(resources.db, 'HRD', 'HRD Verifikator', { type: 'GLOBAL' }, { elevated: true });
    const ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops Bukan Verifikator', { type: 'GLOBAL' }, { elevated: true });
    expect((await link(hrd.token)).statusCode).toBe(200);
    expect((await link(ops.token)).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: '/api/v1/owner/staff-invite/reset', headers: authHeader(hrd.token), payload: {} })).statusCode).toBe(403);
    const row = (await pending(hrd.token)).find((item) => item.email === input.email)!;
    expect(row).toBeDefined();
    expect((await app.inject({ method: 'POST', url: `/api/v1/owner/staff-applications/${row.id}/approve`, headers: authHeader(ops.token), payload: {} })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: `/api/v1/owner/staff-applications/${row.id}/approve`, headers: authHeader(hrd.token), payload: {} })).statusCode).toBe(200);
  });

  it('HRD verifies but cannot make or change HRD / Admin Keuangan accounts; a made-up link stores nothing (audit N28, N29)', async () => {
    const owner = await createActor(resources.db, 'OWNER', 'Owner Batas HRD', { type: 'GLOBAL' }, { elevated: true });
    const hrd = await createActor(resources.db, 'HRD', 'HRD Terbatas', { type: 'GLOBAL' }, { elevated: true });
    const { token } = (await link(owner.token)).json().data as { token: string };
    const keuangan = person({ role_code: 'FINANCE_ADMIN' });
    const biasa = person({ role_code: 'OPS_ADMIN' });
    expect((await apply(token, keuangan)).statusCode).toBe(201);
    expect((await apply(token, biasa)).statusCode).toBe(201);
    const rows = await pending(hrd.token);
    const rowKeuangan = rows.find((item) => item.email === keuangan.email)!;
    const rowBiasa = rows.find((item) => item.email === biasa.email)!;
    const approve = (id: string, who: string, payload: Record<string, unknown> = {}) => app.inject({ method: 'POST', url: `/api/v1/owner/staff-applications/${id}/approve`, headers: authHeader(who), payload });
    const denied = await approve(rowKeuangan.id, hrd.token);
    expect(denied.statusCode).toBe(403);
    expect(denied.json().error.code).toBe('OWNER_REQUIRED');
    expect((await approve(rowBiasa.id, hrd.token, { role_code: 'HRD' })).statusCode).toBe(403);
    expect((await approve(rowBiasa.id, hrd.token)).statusCode).toBe(200);
    expect((await app.inject({ method: 'PATCH', url: `/api/v1/owner/staff-applications/${rowBiasa.id}/role`, headers: authHeader(hrd.token), payload: { role_code: 'FINANCE_ADMIN' } })).statusCode).toBe(403);
    expect((await approve(rowKeuangan.id, owner.token)).statusCode).toBe(200);
    const bad = await app.inject({ method: 'POST', url: `/api/v1/public/staff-invites/${'x'.repeat(32)}/applications`, remoteAddress: ip(), headers: idem(), payload: person() });
    expect(bad.statusCode).toBe(404);
  });

  it('rejects an applicant, and a reset link kills the old token but keeps the new one stable', async () => {
    const owner = await createActor(resources.db, 'OWNER', 'Owner Tolak', { type: 'GLOBAL' }, { elevated: true });
    const { token } = (await link(owner.token)).json().data as { token: string };
    const input = person({ role_code: 'OPS_ADMIN' });
    expect((await apply(token, input)).statusCode).toBe(201);
    const row = (await pending(owner.token)).find((item) => item.email === input.email)!;
    expect((await app.inject({ method: 'POST', url: `/api/v1/owner/staff-applications/${row.id}/reject`, headers: authHeader(owner.token), payload: {} })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: `/api/v1/owner/staff-applications/${row.id}/reject`, headers: authHeader(owner.token), payload: { note: 'Data tidak lengkap' } })).statusCode).toBe(200);

    const reset = await app.inject({ method: 'POST', url: '/api/v1/owner/staff-invite/reset', headers: authHeader(owner.token), payload: {} });
    expect(reset.statusCode).toBe(200);
    const fresh = reset.json().data.token as string;
    expect(fresh).not.toBe(token);
    expect((await app.inject({ method: 'GET', url: `/api/v1/public/staff-invites/${token}`, remoteAddress: ip() })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: `/api/v1/public/staff-invites/${fresh}`, remoteAddress: ip() })).statusCode).toBe(200);
    expect(((await link(owner.token)).json().data as { token: string }).token).toBe(fresh);
  });
});
