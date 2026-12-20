import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import { createDatabase } from '../src/db/client.js';
import { appSettings, users } from '../src/db/schema.js';
import { checkTicket, signTicket } from '../src/modules/auth/staging-login.js';
import { createRelease, STAGING_APPS } from '../src/modules/release/service.js';
import { parseChecklist } from '../src/modules/release/snapshot.js';
import { authHeader, createActor, prepareDatabase, requireTestDatabase, testConfig } from './helpers.js';

const SECRET = 'rahasia-uji-staging-0123456789abcdef0123';
const NOW = Date.parse('2026-12-14T13:00:00Z');

describe('Uji Staging: tickets', () => {
  it('accepts a genuine ticket once and names its app', () => {
    const used = new Map<string, number>();
    const ticket = signTicket(SECRET, 'driver', NOW);
    expect(checkTicket(SECRET, ticket, used, NOW + 1_000)).toBe('driver');
    expect(checkTicket(SECRET, ticket, used, NOW + 2_000)).toBeNull();
  });
  it('refuses a ticket that is forged, for another secret, expired, or for an unknown app', () => {
    const used = new Map<string, number>();
    const ticket = signTicket(SECRET, 'admin', NOW);
    expect(checkTicket('lain-lain-lain-lain-lain-lain-lain-lain', ticket, used, NOW)).toBeNull();
    expect(checkTicket(SECRET, ticket.replace('admin', 'driver'), used, NOW)).toBeNull();
    expect(checkTicket(SECRET, ticket, used, NOW + 61_000)).toBeNull();
    expect(checkTicket(SECRET, 'admin.1.2.3', used, NOW)).toBeNull();
    expect(checkTicket(SECRET, signTicket(SECRET, 'owner' as never, NOW), used, NOW)).toBeNull();
  });
});

describe('Uji Staging: configuration', () => {
  const base = { NODE_ENV: 'production', DATABASE_URL: 'postgres://u:p@localhost/db', TOKEN_SECRET: 'x'.repeat(40) };
  it('only loads staging accounts and embedding on a staging host', () => {
    expect(() => loadConfig({ ...base, ALLOWED_ORIGIN: 'https://app.caked.id', STAGING_LOGIN_ACCOUNTS: 'admin=stg-owner', STAGING_LOGIN_SECRET: SECRET })).toThrow(/staging host/);
    expect(() => loadConfig({ ...base, ALLOWED_ORIGIN: 'https://app.caked.id', EMBED_ANCESTORS: 'https://admin.caked.id' })).toThrow(/staging host/);
    const staging = loadConfig({ ...base, ALLOWED_ORIGIN: 'https://staging-app.caked.id', STAGING_LOGIN_SECRET: SECRET, STAGING_LOGIN_ACCOUNTS: 'admin=stg-owner, driver=rhafa', EMBED_ANCESTORS: 'https://admin.caked.id,https://staging-admin.caked.id' });
    expect(staging.stagingLogin?.accounts).toEqual({ admin: 'stg-owner', driver: 'rhafa' });
    expect(staging.embedAncestors).toEqual(['https://admin.caked.id', 'https://staging-admin.caked.id']);
    const issuer = loadConfig({ ...base, ALLOWED_ORIGIN: 'https://app.caked.id', STAGING_LOGIN_SECRET: SECRET });
    expect(issuer.stagingLogin).toEqual({ secret: SECRET, accounts: {} });
  });
  it('rejects a malformed account list or ancestor', () => {
    const staging = { ...base, ALLOWED_ORIGIN: 'https://staging-app.caked.id' };
    expect(() => loadConfig({ ...staging, STAGING_LOGIN_ACCOUNTS: 'owner=x' })).toThrow();
    expect(() => loadConfig({ ...staging, EMBED_ANCESTORS: 'https://admin.caked.id/path' })).toThrow();
  });
});

describe('Uji Staging: checklist from a PR description', () => {
  it('reads the "Daftar cek staging" section and stops at the next heading', () => {
    const body = '## Ringkasan\n- [ ] bukan ini: x\n\n## Daftar cek staging\n- [ ] Buka staging-admin sebagai stg-owner, Dashboard: 4 kartu tampil\n- [x] Login tampil rapi\n* [ ] Buka https://staging-app.caked.id: halaman terbuka\ncatatan biasa\n\n## Tes\n- [ ] jangan ikut: x';
    expect(parseChecklist(body)).toEqual([
      { text: 'Buka staging-admin sebagai stg-owner, Dashboard', indicator: '4 kartu tampil' },
      { text: 'Login tampil rapi', indicator: '' },
      { text: 'Buka https://staging-app.caked.id', indicator: 'halaman terbuka' },
    ]);
    expect(parseChecklist('tanpa bagian itu')).toEqual([]);
    expect(parseChecklist(null)).toEqual([]);
  });
});

const databaseUrl = requireTestDatabase();
describe.skipIf(!databaseUrl)('Uji Staging: sign-in and Owner endpoints', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-staging-login-'));
  const resources = createDatabase(databaseUrl!);
  const main = 'b'.repeat(40);
  const body = '## Daftar cek staging\n- [ ] Buka admin: tampil\n- [ ] Buka driver: tampil';
  const fetcher = (async (input: string | URL | Request) => {
    const url = String(input);
    const json = (data: unknown) => new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } });
    const staging = { id: 1, name: 's', path: '.github/workflows/staging.yml', status: 'completed', conclusion: 'success', head_sha: main, head_branch: 'main', event: 'push', display_title: 'Deploy staging ' + main, created_at: '2026-12-14T12:00:00Z', updated_at: '2026-12-14T12:05:00Z', html_url: 'x' };
    const production = { id: 2, name: 'p', path: '.github/workflows/production.yml', status: 'completed', conclusion: 'success', head_sha: 'a'.repeat(40), head_branch: 'main', event: 'workflow_dispatch', display_title: 'Deploy production', created_at: '2026-12-13T12:00:00Z', updated_at: '2026-12-13T12:05:00Z', html_url: 'x' };
    if (url.includes('/workflows/staging.yml/runs')) return json({ workflow_runs: [staging] });
    if (url.includes('/workflows/production.yml/runs')) return json({ workflow_runs: [production] });
    if (url.includes('/actions/runs?') || url.includes('/workflows/ci.yml/runs')) return json({ workflow_runs: [] });
    if (url.includes('/pulls?')) return json([]);
    if (url.endsWith('/commits/main')) return json({ sha: main, commit: { message: 'Satu (#388)' } });
    if (url.includes('/compare/')) return json({ commits: [{ commit: { message: 'Satu (#388)' } }] });
    if (url.endsWith('/pulls/388')) return json({ title: 'Perbaiki login', body });
    return new Response('{}', { status: 404 });
  }) as typeof fetch;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let adminPhone = '';
  beforeAll(async () => {
    await prepareDatabase(resources.db);
    await resources.db.delete(appSettings).where(eq(appSettings.key, 'release.checks'));
    const owner = await createActor(resources.db, 'OWNER', 'Owner Staging Uji');
    const [row] = await resources.db.select({ phone: users.whatsappNumber }).from(users).where(eq(users.id, owner.userId));
    adminPhone = row!.phone;
    const config = { ...testConfig(databaseUrl!, storageDir, 3095), stagingLogin: { secret: SECRET, accounts: { admin: adminPhone } }, embedAncestors: ['https://admin.caked.id'] };
    app = await buildApp(config, { release: createRelease({ db: resources.db, env: { RELEASE_GITHUB_TOKEN: 'ghp_test', STAGING_LOGIN_SECRET: SECRET }, fetcher }) });
  });
  afterAll(async () => { await app?.close(); await resources.client.end(); rmSync(storageDir, { recursive: true, force: true }); });

  it('swaps a ticket for a real session once, and refuses replays and forgeries', async () => {
    const ticket = signTicket(SECRET, 'admin');
    const ok = await app.inject({ url: '/api/v1/auth/staging-login?t=' + encodeURIComponent(ticket) });
    expect(ok.statusCode).toBe(302);
    expect(ok.headers.location).toBe('/');
    expect(String(ok.headers['set-cookie'])).toContain('ce_rt=');
    const replay = await app.inject({ url: '/api/v1/auth/staging-login?t=' + encodeURIComponent(ticket) });
    expect(replay.headers.location).toBe('/?error=staging_login');
    expect(String(replay.headers['set-cookie'] ?? '')).not.toMatch(/ce_rt=[^;]+;.*Max-Age=[1-9]/);
    const forged = await app.inject({ url: '/api/v1/auth/staging-login?t=' + encodeURIComponent(signTicket('x'.repeat(40), 'admin')) });
    expect(forged.headers.location).toBe('/?error=staging_login');
    const noAccount = await app.inject({ url: '/api/v1/auth/staging-login?t=' + encodeURIComponent(signTicket(SECRET, 'driver')) });
    expect(noAccount.headers.location).toBe('/?error=staging_login');
  });
  it('lets the staging app be framed only by the listed origins', async () => {
    const response = await app.inject({ url: '/api/v1/health/live' });
    const csp = String(response.headers['content-security-policy']);
    expect(csp).toContain("frame-ancestors 'self' https://admin.caked.id");
    // X-Frame-Options would forbid the frame in browsers that still read it; frame-ancestors replaces it here.
    expect(response.headers['x-frame-options']).toBeUndefined();
    for (const staging of Object.values(STAGING_APPS)) expect(csp).toContain(staging.origin);
  });
  it('hands out one ticket per app to the Owner only', async () => {
    const ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops Staging Uji');
    expect((await app.inject({ method: 'POST', url: '/api/v1/admin/release/embed-tickets', headers: authHeader(ops.token) })).statusCode).toBe(403);
    const owner = await createActor(resources.db, 'OWNER', 'Owner Tiket');
    const response = await app.inject({ method: 'POST', url: '/api/v1/admin/release/embed-tickets', headers: authHeader(owner.token) });
    const data = response.json().data as { enabled: boolean; apps: { role: string; url: string }[] };
    expect(data.enabled).toBe(true);
    expect(data.apps.map((item) => item.role)).toEqual(['customer', 'merchant', 'driver', 'admin']);
    expect(data.apps[2]!.url).toMatch(/^https:\/\/staging-driver\.caked\.id\/api\/v1\/auth\/staging-login\?t=/);
  });
  it('lists the checks of what is on staging and remembers the Owner marks', async () => {
    const owner = await createActor(resources.db, 'OWNER', 'Owner Cek');
    const first = await app.inject({ url: '/api/v1/admin/release/checklist', headers: authHeader(owner.token) });
    expect(first.json().data).toMatchObject({ total: 2, done: 0, groups: [{ number: 388, title: 'Perbaiki login', items: [{ key: '388:0', text: 'Buka admin', indicator: 'tampil', status: null }, { key: '388:1' }] }] });
    const mark = await app.inject({ method: 'PUT', url: '/api/v1/admin/release/checklist', headers: { ...authHeader(owner.token), 'content-type': 'application/json' }, payload: JSON.stringify({ key: '388:0', status: 'ok' }) });
    expect(mark.statusCode).toBe(200);
    expect((await app.inject({ method: 'PUT', url: '/api/v1/admin/release/checklist', headers: { ...authHeader(owner.token), 'content-type': 'application/json' }, payload: JSON.stringify({ key: '../x', status: 'ok' }) })).statusCode).toBe(400);
    const again = await app.inject({ url: '/api/v1/admin/release/checklist', headers: authHeader(owner.token) });
    expect(again.json().data).toMatchObject({ total: 2, done: 1 });
  });
});
