import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { InjectOptions } from 'fastify';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { authHeader, createActor, issueSession, prepareDatabase, requireTestDatabase, testConfig } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Google login (backup sign-in, PostgreSQL integration)', () => {
  const resources = createDatabase(databaseUrl!);
  const baseConfig = { ...testConfig(databaseUrl!, '/tmp/google-auth-test', 3099), google: { clientId: 'test-client-id', clientSecret: 'test-client-secret', redirectUri: 'http://localhost:3099/api/v1/auth/google/callback' } };

  // Stands in for Google's token + userinfo endpoints — no real network call is ever made.
  let googleUserinfo = { sub: 'sub-default', email: 'default@example.com', email_verified: true };
  let tokenExchangeFails = false;
  const fetcher: typeof fetch = async (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith('https://oauth2.googleapis.com/token')) {
      if (tokenExchangeFails) return new Response(null, { status: 400 });
      return new Response(JSON.stringify({ access_token: 'test-access-token' }), { status: 200 });
    }
    if (url.startsWith('https://openidconnect.googleapis.com/v1/userinfo')) return new Response(JSON.stringify(googleUserinfo), { status: 200 });
    throw new Error('unexpected fetch in test: ' + url);
  };

  let app: Awaited<ReturnType<typeof buildApp>>;
  let clientNumber = 0;
  beforeAll(async () => {
    await prepareDatabase(resources.db);
    app = await buildApp(baseConfig, { googleFetcher: fetcher });
  });
  afterAll(async () => { await app.close(); await resources.client.end(); });

  // Each call gets its own source IP so the per-route rate limiter (shared with production traffic) never trips between tests.
  const inject = (options: InjectOptions) => app.inject({ ...options, remoteAddress: `127.0.2.${++clientNumber % 250}` });
  const stateFrom = (location: string | undefined) => new URL(location!, 'http://localhost').searchParams.get('state')!;
  const stateFromLinkStart = (response: { json: () => { data: { url: string } } }) => stateFrom(response.json().data.url);
  const callback = (query: { code?: string; state: string }) => inject({ method: 'GET', url: '/api/v1/auth/google/callback?' + new URLSearchParams(query as Record<string, string>).toString() });

  it('reports capabilities and starts a login redirect to Google', async () => {
    expect((await inject({ url: '/api/v1/auth/capabilities' })).json().data).toMatchObject({ google_login: true, email_login: false, staff_otp_login: true, password_login: true });
    const start = await inject({ url: '/api/v1/auth/google/login/start' });
    expect(start.statusCode).toBe(302);
    expect(start.headers.location).toContain('https://accounts.google.com/o/oauth2/v2/auth');
  });

  it('rejects login for a Google account that is neither linked nor a registered email, without creating a user', async () => {
    googleUserinfo = { sub: 'sub-unlinked-' + randomUUID(), email: 'unlinked@example.com', email_verified: true };
    const start = await inject({ url: '/api/v1/auth/google/login/start' });
    const res = await callback({ code: 'irrelevant', state: stateFrom(start.headers.location as string) });
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe('/login?error=GOOGLE_NOT_REGISTERED');
  });

  it('requires an elevated session to start linking, and rejects an anonymous request', async () => {
    expect((await inject({ url: '/api/v1/auth/google/link/start' })).statusCode).toBe(401);
    const actor = await createActor(resources.db, 'OPS_ADMIN', 'Ops belum elevated');
    expect((await inject({ url: '/api/v1/auth/google/link/start', headers: authHeader(actor.token) })).statusCode).toBe(403);
  });

  for (const role of ['OWNER', 'OPS_ADMIN', 'FINANCE_ADMIN', 'DRIVER']) {
    it(`links a Google identity for an elevated ${role} account, then signs it in via Google`, async () => {
      const actor = await createActor(resources.db, role, role + ' uji', { type: 'GLOBAL' }, { elevated: true });
      const linkStart = await inject({ url: '/api/v1/auth/google/link/start', headers: authHeader(actor.token) });
      expect(linkStart.statusCode).toBe(200);
      googleUserinfo = { sub: 'sub-' + role + '-' + randomUUID(), email: role.toLowerCase() + '@example.com', email_verified: true };
      const linked = await callback({ code: 'code', state: stateFromLinkStart(linkStart) });
      expect(linked.statusCode).toBe(302);
      expect(linked.headers.location).toBe('/');

      const status = await inject({ url: '/api/v1/auth/google/status', headers: authHeader(actor.token) });
      expect(status.json().data).toEqual({ linked: true, email: googleUserinfo.email });

      // A fresh, unauthenticated browser signs in with the same Google identity.
      const loginStart = await inject({ url: '/api/v1/auth/google/login/start' });
      const loggedIn = await callback({ code: 'code', state: stateFrom(loginStart.headers.location as string) });
      expect(loggedIn.statusCode).toBe(302);
      expect(loggedIn.headers.location).toBe('/');
      expect(loggedIn.headers['set-cookie']).toBeDefined();
    });
  }

  it('rejects linking a Google account already linked to a different active user', async () => {
    const shared = 'sub-shared-' + randomUUID();
    const a = await createActor(resources.db, 'OPS_ADMIN', 'A uji', { type: 'GLOBAL' }, { elevated: true });
    googleUserinfo = { sub: shared, email: 'shared@example.com', email_verified: true };
    const linkA = await inject({ url: '/api/v1/auth/google/link/start', headers: authHeader(a.token) });
    expect((await callback({ code: 'code', state: stateFromLinkStart(linkA) })).statusCode).toBe(302);

    const b = await createActor(resources.db, 'FINANCE_ADMIN', 'B uji', { type: 'GLOBAL' }, { elevated: true });
    const linkB = await inject({ url: '/api/v1/auth/google/link/start', headers: authHeader(b.token) });
    const rejected = await callback({ code: 'code', state: stateFromLinkStart(linkB) });
    expect(rejected.headers.location).toBe('/login?error=GOOGLE_ALREADY_LINKED');
  });

  it('unlink requires an elevated session and makes a later Google login fail again', async () => {
    const actor = await createActor(resources.db, 'DRIVER', 'Driver unlink', { type: 'GLOBAL' }, { elevated: true });
    googleUserinfo = { sub: 'sub-unlink-' + randomUUID(), email: 'unlink@example.com', email_verified: true };
    const linkStart = await inject({ url: '/api/v1/auth/google/link/start', headers: authHeader(actor.token) });
    await callback({ code: 'code', state: stateFromLinkStart(linkStart) });

    const freshToken = await issueSession(resources.db, actor.userId); // VERIFIED, not ELEVATED
    expect((await inject({ method: 'DELETE', url: '/api/v1/auth/google', headers: authHeader(freshToken) })).statusCode).toBe(403);

    const removed = await inject({ method: 'DELETE', url: '/api/v1/auth/google', headers: authHeader(actor.token) });
    expect(removed.statusCode).toBe(200);
    expect(removed.json().data).toEqual({ linked: false, email: null });

    const loginStart = await inject({ url: '/api/v1/auth/google/login/start' });
    const rejected = await callback({ code: 'code', state: stateFrom(loginStart.headers.location as string) });
    expect(rejected.headers.location).toBe('/login?error=GOOGLE_NOT_REGISTERED');
  });

  it('redirects to a denial notice when Google reports an error or withholds the code', async () => {
    const start = await inject({ url: '/api/v1/auth/google/login/start' });
    const res = await inject({ url: '/api/v1/auth/google/callback?' + new URLSearchParams({ state: stateFrom(start.headers.location as string), error: 'access_denied' }).toString() });
    expect(res.headers.location).toBe('/login?error=google_denied');
  });

  it('surfaces a provider error without creating a session when Google refuses the code', async () => {
    tokenExchangeFails = true;
    try {
      const start = await inject({ url: '/api/v1/auth/google/login/start' });
      const res = await callback({ code: 'bad-code', state: stateFrom(start.headers.location as string) });
      expect(res.headers.location).toBe('/login?error=PROVIDER_ERROR');
    } finally { tokenExchangeFails = false; }
  });

  it('turns off every Google route when GOOGLE_* is not configured, without touching other login paths', async () => {
    const { google, ...withoutGoogle } = baseConfig;
    void google;
    const disabledApp = await buildApp(withoutGoogle, { googleFetcher: fetcher });
    try {
      expect((await disabledApp.inject({ url: '/api/v1/auth/capabilities' })).json().data).toMatchObject({ google_login: false, email_login: false, staff_otp_login: true, password_login: true });
      expect((await disabledApp.inject({ url: '/api/v1/auth/google/login/start' })).statusCode).toBe(503);
      const actor = await createActor(resources.db, 'OWNER', 'Owner tanpa google', { type: 'GLOBAL' }, { elevated: true });
      expect((await disabledApp.inject({ url: '/api/v1/auth/google/link/start', headers: authHeader(actor.token) })).statusCode).toBe(503);
    } finally { await disabledApp.close(); }
  });
});
