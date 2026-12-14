import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { authHeader, createActor, idem, prepareDatabase, requireTestDatabase, testConfig, uniquePhone } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Permanent staff registration links (PostgreSQL integration)', () => {
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  beforeAll(async () => {
    await prepareDatabase(resources.db);
    app = await buildApp(testConfig(databaseUrl!, '/tmp/staff-invites-test', 3089));
  });
  afterAll(async () => { await app?.close(); await resources.client.end(); });

  let counter = 0;
  const ip = () => `10.71.${Math.floor(++counter / 250)}.${counter % 250}`;
  const links = (token: string) => app.inject({ method: 'GET', url: '/api/v1/owner/staff-invites', headers: authHeader(token) });
  const apply = (token: string, payload: Record<string, unknown>) => app.inject({ method: 'POST', url: `/api/v1/public/staff-invites/${token}/applications`, remoteAddress: ip(), headers: idem(), payload });
  const person = (overrides: Record<string, unknown> = {}) => ({ display_name: 'Calon Staf', whatsapp_number: uniquePhone(), email: 'staf-' + randomUUID() + '@example.com', password: 'sandi-aman123', consent: true, ...overrides });

  it('shows one stable link per role to the Owner only, and the link survives repeated reads', async () => {
    const owner = await createActor(resources.db, 'OWNER', 'Owner Link', { type: 'GLOBAL' });
    const first = (await links(owner.token)).json().data as { role_code: string; token: string; path: string }[];
    expect(first.map((row) => row.role_code)).toEqual(['OPS_ADMIN', 'HRD', 'FINANCE_ADMIN']);
    expect(first.every((row) => row.path === '/daftar-staf/' + row.token)).toBe(true);
    const second = (await links(owner.token)).json().data as { token: string }[];
    expect(second.map((row) => row.token)).toEqual(first.map((row) => row.token));
    const other = await createActor(resources.db, 'OPS_ADMIN', 'Bukan Owner', { type: 'GLOBAL' });
    expect((await links(other.token)).statusCode).toBe(403);
  });

  it('registers a pending applicant, then the Owner approves and the applicant can sign in with the chosen password', async () => {
    const owner = await createActor(resources.db, 'OWNER', 'Owner Setuju', { type: 'GLOBAL' }, { elevated: true });
    const hrd = ((await links(owner.token)).json().data as { role_code: string; token: string }[]).find((row) => row.role_code === 'HRD')!;
    const info = await app.inject({ method: 'GET', url: `/api/v1/public/staff-invites/${hrd.token}`, remoteAddress: ip() });
    expect(info.json().data).toMatchObject({ role_code: 'HRD', role_name: 'HRD' });

    const input = person();
    const sent = await apply(hrd.token, input);
    expect(sent.statusCode).toBe(201);
    expect(sent.json().data.status).toBe('PENDING');
    // The same number cannot apply twice while pending.
    expect((await apply(hrd.token, { ...person(), whatsapp_number: input.whatsapp_number })).statusCode).toBe(409);
    // A weak password is refused.
    expect((await apply(hrd.token, person({ password: 'hurufsaja' }))).statusCode).toBe(400);

    const pending = (await app.inject({ method: 'GET', url: '/api/v1/owner/staff-applications', headers: authHeader(owner.token) })).json().data as { id: string; email: string }[];
    const row = pending.find((item) => item.email === input.email)!;
    expect(row).toBeDefined();
    const login = await app.inject({ method: 'POST', url: '/api/v1/auth/password/login', payload: { email: input.email, password: input.password, device: { name: 'x', platform: 'test' } } });
    expect(login.statusCode).not.toBe(200);

    const approved = await app.inject({ method: 'POST', url: `/api/v1/owner/staff-applications/${row.id}/approve`, headers: authHeader(owner.token), payload: {} });
    expect(approved.statusCode).toBe(200);
    const signIn = await app.inject({ method: 'POST', url: '/api/v1/auth/password/login', payload: { email: input.email, password: input.password, device: { name: 'x', platform: 'test' } } });
    expect(signIn.statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: `/api/v1/owner/staff-applications/${row.id}/approve`, headers: authHeader(owner.token), payload: {} })).statusCode).toBe(422);
  });

  it('rejects an applicant, and a reset link kills the old token but keeps the new one stable', async () => {
    const owner = await createActor(resources.db, 'OWNER', 'Owner Tolak', { type: 'GLOBAL' }, { elevated: true });
    const ops = ((await links(owner.token)).json().data as { role_code: string; token: string }[]).find((row) => row.role_code === 'OPS_ADMIN')!;
    const input = person();
    expect((await apply(ops.token, input)).statusCode).toBe(201);
    const row = ((await app.inject({ method: 'GET', url: '/api/v1/owner/staff-applications', headers: authHeader(owner.token) })).json().data as { id: string; email: string }[]).find((item) => item.email === input.email)!;
    expect((await app.inject({ method: 'POST', url: `/api/v1/owner/staff-applications/${row.id}/reject`, headers: authHeader(owner.token), payload: {} })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: `/api/v1/owner/staff-applications/${row.id}/reject`, headers: authHeader(owner.token), payload: { note: 'Data tidak lengkap' } })).statusCode).toBe(200);

    const reset = await app.inject({ method: 'POST', url: '/api/v1/owner/staff-invites/OPS_ADMIN/reset', headers: authHeader(owner.token), payload: {} });
    expect(reset.statusCode).toBe(200);
    const fresh = reset.json().data.token as string;
    expect(fresh).not.toBe(ops.token);
    expect((await app.inject({ method: 'GET', url: `/api/v1/public/staff-invites/${ops.token}`, remoteAddress: ip() })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: `/api/v1/public/staff-invites/${fresh}`, remoteAddress: ip() })).statusCode).toBe(200);
    const after = ((await links(owner.token)).json().data as { role_code: string; token: string }[]).find((item) => item.role_code === 'OPS_ADMIN')!;
    expect(after.token).toBe(fresh);
  });
});
