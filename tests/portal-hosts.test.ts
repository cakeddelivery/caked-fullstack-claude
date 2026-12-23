import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { InjectOptions } from 'fastify';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { users } from '../src/db/schema.js';
import { authHeader, createActor, prepareDatabase, requireTestDatabase, testConfig } from './helpers.js';

const databaseUrl = requireTestDatabase();
const APP = 'app.example.test';
const ADMIN = 'admin.example.test';
const DRIVER = 'driver.example.test';
const MERCHANT = 'merchant.example.test';

describe.skipIf(!databaseUrl)('Each host shows only its own portal, and sign-in is limited to the roles that belong there (PostgreSQL integration)', () => {
  const resources = createDatabase(databaseUrl!);
  const google = { clientId: 'test-client-id', clientSecret: 'test-client-secret', redirectUri: 'https://app.example.test/api/v1/auth/google/callback' };
  const full = {
    ...testConfig(databaseUrl!, '/tmp/portal-hosts-test', 3092), allowedOrigin: 'https://' + APP, adminOrigin: 'https://' + ADMIN, driverOrigin: 'https://' + DRIVER, merchantOrigin: 'https://' + MERCHANT,
    corsOrigins: ['https://' + APP, 'https://' + ADMIN, 'https://' + DRIVER, 'https://' + MERCHANT], google,
  };
  let googleUserinfo = { sub: 'sub-default', email: 'default@example.com', email_verified: true };
  const fetcher: typeof fetch = async (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith('https://oauth2.googleapis.com/token')) return new Response(JSON.stringify({ access_token: 'test-access-token' }), { status: 200 });
    if (url.startsWith('https://openidconnect.googleapis.com/v1/userinfo')) return new Response(JSON.stringify(googleUserinfo), { status: 200 });
    throw new Error('unexpected fetch in test: ' + url);
  };
  let app: Awaited<ReturnType<typeof buildApp>>;
  let counter = 0;
  const device = { name: 'Test device', platform: 'test' };
  beforeAll(async () => {
    await prepareDatabase(resources.db);
    app = await buildApp(full, { googleFetcher: fetcher });
  });
  afterAll(async () => { await app.close(); await resources.client.end(); });

  const on = (host: string, options: InjectOptions) => app.inject({ ...options, headers: { ...(options.headers ?? {}), host }, remoteAddress: `10.7.${Math.floor(++counter / 250)}.${counter % 250}` });

  async function accountWithPassword(role: string) {
    const email = role.toLowerCase() + '-' + randomUUID() + '@example.com';
    const actor = await createActor(resources.db, role, role + ' uji', { type: 'GLOBAL' }, { elevated: true });
    await resources.db.update(users).set({ email }).where(eq(users.id, actor.userId));
    const set = await app.inject({ method: 'PUT', url: '/api/v1/auth/password', headers: authHeader(actor.token), payload: { new_password: 'kata-sandi-panjang1' }, remoteAddress: '10.8.0.' + (++counter % 250) });
    expect(set.statusCode).toBe(200);
    return { ...actor, email };
  }
  const passwordLogin = (host: string, email: string) => on(host, { method: 'POST', url: '/api/v1/auth/password/login', payload: { email, password: 'kata-sandi-panjang1', device } });

  it('serves the marketplace on the customer host and the portal app on every portal host', async () => {
    const root = async (host: string) => (await on(host, { url: '/' })).body;
    expect(await root(APP)).toContain('Marketplace');
    for (const host of [ADMIN, DRIVER, MERCHANT, 'localhost:3000']) expect(await root(host)).toMatch(/Portal (Mitra|Admin|Driver|Merchant)/);
  });

  it('sends a page that belongs to the customer host away from a portal host', async () => {
    for (const host of [ADMIN, DRIVER, MERCHANT]) {
      const marketplace = await on(host, { url: '/marketplace' });
      expect(marketplace.statusCode).toBe(302);
      expect(marketplace.headers.location).toBe('https://' + APP + '/marketplace');
    }
    expect((await on(APP, { url: '/marketplace' })).statusCode).toBe(200);
    // A store QR code opens /toko/<slug> on the customer host; an unknown store still serves the Marketplace page.
    expect((await on(APP, { url: '/toko/belum-ada-toko-ini' })).statusCode).toBe(200);
    const store = await on(MERCHANT, { url: '/toko/belum-ada-toko-ini' });
    expect(store.statusCode).toBe(302);
    expect(store.headers.location).toBe('https://' + APP + '/toko/belum-ada-toko-ini');
    const invoice = await on(DRIVER, { url: '/portal/' + 'a'.repeat(43) });
    expect(invoice.headers.location).toBe('https://' + APP + '/portal/' + 'a'.repeat(43));
  });

  it('serves each registration form on the customer host, and on its own portal host at the short canonical link (13 Okt 2026)', async () => {
    // Old links (shared before this change) keep working on the customer host, for both kinds.
    expect((await on(APP, { url: '/daftar/driver' })).statusCode).toBe(200);
    expect((await on(APP, { url: '/daftar/merchant' })).body).toContain('Portal Mitra');
    expect((await on(APP, { url: '/daftar/bukan-portal' })).statusCode).toBe(400);

    // A portal host now serves its OWN kind directly, at both the long and the new short path.
    expect((await on(DRIVER, { url: '/daftar/driver' })).statusCode).toBe(200);
    expect((await on(DRIVER, { url: '/daftar' })).statusCode).toBe(200);
    expect((await on(MERCHANT, { url: '/daftar/merchant' })).statusCode).toBe(200);
    expect((await on(MERCHANT, { url: '/daftar' })).statusCode).toBe(200);

    // A host never shows a registration form that is not its own — the WRONG kind on a portal host still redirects.
    expect((await on(DRIVER, { url: '/daftar/merchant' })).headers.location).toBe('https://' + APP + '/daftar/merchant');
    expect((await on(MERCHANT, { url: '/daftar/driver' })).headers.location).toBe('https://' + APP + '/daftar/driver');

    // Admin has no registration form of its own at all — always redirected, including the bare short path.
    expect((await on(ADMIN, { url: '/daftar/driver' })).headers.location).toBe('https://' + APP + '/daftar/driver');
    expect((await on(ADMIN, { url: '/daftar/merchant' })).headers.location).toBe('https://' + APP + '/daftar/merchant');
    expect((await on(ADMIN, { url: '/daftar' })).statusCode).toBe(302);

    // app. itself has no single default kind to collapse the bare short path to — redirected to the long driver link.
    const appBare = await on(APP, { url: '/daftar' });
    expect(appBare.statusCode).toBe(302);
    expect(appBare.headers.location).toBe('https://' + APP + '/daftar/driver');

    // A development host (localhost, an IP, an unconfigured domain) stays unrestricted, like '/' and '/masuk' already are.
    expect((await on('localhost:3000', { url: '/daftar' })).statusCode).toBe(200);
  });

  it('offers portal sign-in on the customer host only for portals that have no host of their own yet', async () => {
    expect((await on(APP, { url: '/masuk' })).statusCode).toBe(302); // every portal has its own host
    expect((await on('localhost:3000', { url: '/masuk' })).statusCode).toBe(200);
    const { driverOrigin: unsetDriver, ...withoutDriver } = full;
    void unsetDriver;
    const partial = await buildApp({ ...withoutDriver, corsOrigins: full.corsOrigins.filter((origin) => !origin.includes('driver')) }, { googleFetcher: fetcher });
    try {
      expect((await partial.inject({ url: '/masuk', headers: { host: APP } })).statusCode).toBe(200);
      const caps = (await partial.inject({ url: '/api/v1/auth/capabilities', headers: { host: APP } })).json().data.portal;
      expect(caps).toMatchObject({ kind: 'app', sign_in_roles: ['DRIVER'] });
    } finally { await partial.close(); }
  });

  it('reports which roles a host accepts, and where the other portals live', async () => {
    const info = async (host: string) => (await on(host, { url: '/api/v1/auth/capabilities' })).json().data.portal;
    expect(await info(DRIVER)).toMatchObject({ kind: 'driver', sign_in_roles: ['DRIVER'], driver_origin: 'https://' + DRIVER, merchant_origin: 'https://' + MERCHANT, app_origin: 'https://' + APP });
    expect((await info(MERCHANT)).sign_in_roles).toEqual(['MERCHANT']);
    expect((await info(ADMIN)).sign_in_roles).toEqual(['OWNER', 'OPS_ADMIN', 'HRD', 'FINANCE_ADMIN', 'DUTY_PHONE']);
    expect((await info(APP)).sign_in_roles).toEqual([]);
  });

  it('lets each role sign in only on its own portal host', async () => {
    const driver = await accountWithPassword('DRIVER');
    const merchant = await accountWithPassword('MERCHANT');
    const owner = await accountWithPassword('OWNER');

    expect((await passwordLogin(DRIVER, driver.email)).statusCode).toBe(200);
    for (const host of [MERCHANT, ADMIN, APP]) {
      const res = await passwordLogin(host, driver.email);
      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe('PORTAL_NOT_ALLOWED');
    }
    expect((await passwordLogin(MERCHANT, merchant.email)).statusCode).toBe(200);
    expect((await passwordLogin(DRIVER, merchant.email)).json().error.code).toBe('PORTAL_NOT_ALLOWED');
    expect((await passwordLogin(ADMIN, owner.email)).statusCode).toBe(200);
    expect((await passwordLogin(MERCHANT, owner.email)).json().error.code).toBe('PORTAL_NOT_ALLOWED');
    // A development host (localhost, an IP, an unconfigured domain) stays unrestricted.
    expect((await passwordLogin('localhost:3000', driver.email)).statusCode).toBe(200);
  });

  it('applies the same host rule to Google sign-in', async () => {
    const email = 'driver-google-' + randomUUID() + '@example.com';
    const driver = await createActor(resources.db, 'DRIVER', 'Driver Google', { type: 'GLOBAL' });
    await resources.db.update(users).set({ email }).where(eq(users.id, driver.userId));
    googleUserinfo = { sub: 'sub-' + randomUUID(), email, email_verified: true };
    const attempt = async (host: string) => {
      const start = await on(host, { url: '/api/v1/auth/google/login/start' });
      expect(new URL(start.headers.location as string).searchParams.get('redirect_uri')).toBe('https://' + host + '/api/v1/auth/google/callback');
      const state = new URL(start.headers.location as string).searchParams.get('state')!;
      return on(host, { url: '/api/v1/auth/google/callback?' + new URLSearchParams({ code: 'code', state }).toString() });
    };
    expect((await attempt(MERCHANT)).headers.location).toBe('/?error=PORTAL_NOT_ALLOWED');
    const ok = await attempt(DRIVER);
    expect(ok.headers.location).toBe('/');
    expect(ok.headers['set-cookie']).toBeDefined();
  });
});
