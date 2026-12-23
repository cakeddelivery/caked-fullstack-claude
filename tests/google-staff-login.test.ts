import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import type { InjectOptions } from 'fastify';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { accountGoogleIdentities, auditLogs, merchantCategories, users } from '../src/db/schema.js';
import { authHeader, createActor, createCustomer, idem, issueSession, prepareDatabase, requireTestDatabase, testConfig, tinyJpeg, tinyPng, uniqueNik, uniquePhone } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Google-only sign-in for Driver and Admin (PostgreSQL integration)', () => {
  const resources = createDatabase(databaseUrl!);
  const google = { clientId: 'test-client-id', clientSecret: 'test-client-secret', redirectUri: 'http://localhost:3097/api/v1/auth/google/callback' };
  const googleOnly = { ...testConfig(databaseUrl!, '/tmp/google-staff-test', 3097), google, staffOtpLoginEnabled: false, email: { provider: 'resend' as const, resendApiKey: 'test-key', from: 'test@example.com' } };

  // Stands in for Google's token + userinfo endpoints — no real network call is ever made.
  let googleUserinfo = { sub: 'sub-default', email: 'default@example.com', email_verified: true };
  const fetcher: typeof fetch = async (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith('https://oauth2.googleapis.com/token')) return new Response(JSON.stringify({ access_token: 'test-access-token' }), { status: 200 });
    if (url.startsWith('https://openidconnect.googleapis.com/v1/userinfo')) return new Response(JSON.stringify(googleUserinfo), { status: 200 });
    if (url.startsWith('https://api.resend.com/emails')) return new Response('{}', { status: 200 });
    throw new Error('unexpected fetch in test: ' + url);
  };

  let app: Awaited<ReturnType<typeof buildApp>>;
  let clientNumber = 0;
  beforeAll(async () => {
    await prepareDatabase(resources.db);
    app = await buildApp(googleOnly, { googleFetcher: fetcher, emailFetcher: fetcher });
  });
  afterAll(async () => { await app.close(); await resources.client.end(); });

  const inject = (options: InjectOptions) => app.inject({ ...options, remoteAddress: `127.0.4.${++clientNumber % 250}` });
  const stateFrom = (location: string | undefined) => new URL(location!, 'http://localhost').searchParams.get('state')!;
  const callback = (state: string) => inject({ method: 'GET', url: '/api/v1/auth/google/callback?' + new URLSearchParams({ code: 'code', state }).toString() });
  const loginWith = async (info: typeof googleUserinfo) => {
    googleUserinfo = info;
    const start = await inject({ url: '/api/v1/auth/google/login/start' });
    return callback(stateFrom(start.headers.location as string));
  };
  async function actorWithEmail(role: string, email: string, options: { elevated?: boolean } = {}) {
    const actor = await createActor(resources.db, role, role + ' uji', { type: 'GLOBAL' }, options);
    await resources.db.update(users).set({ email }).where(eq(users.id, actor.userId));
    return actor;
  }
  const activeIdentity = (userId: string) => resources.db.select().from(accountGoogleIdentities).where(and(eq(accountGoogleIdentities.userId, userId), isNull(accountGoogleIdentities.revokedAt)));

  for (const role of ['OWNER', 'OPS_ADMIN', 'FINANCE_ADMIN', 'DRIVER']) {
    it(`signs in a registered ${role} by its email and links the Google account on first use`, async () => {
      const email = role.toLowerCase() + '-' + randomUUID() + '@example.com';
      const actor = await actorWithEmail(role, email);
      const sub = 'sub-' + randomUUID();
      const first = await loginWith({ sub, email: email.toUpperCase(), email_verified: true });
      expect(first.headers.location).toBe('/');
      expect(first.headers['set-cookie']).toBeDefined();
      expect(await activeIdentity(actor.userId)).toHaveLength(1);
      const [audit] = await resources.db.select().from(auditLogs).where(and(eq(auditLogs.action, 'auth.google.auto_linked'), eq(auditLogs.entityId, actor.userId)));
      expect(audit).toBeDefined();

      // Second sign-in matches by the linked Google account, even if the registered email later changes.
      await resources.db.update(users).set({ email: 'changed-' + randomUUID() + '@example.com' }).where(eq(users.id, actor.userId));
      const second = await loginWith({ sub, email, email_verified: true });
      expect(second.headers.location).toBe('/');
      expect(second.headers['set-cookie']).toBeDefined();
    });
  }

  it('rejects a Google account whose email is not registered, without creating a user', async () => {
    const before = await resources.db.select({ id: users.id }).from(users);
    const res = await loginWith({ sub: 'sub-' + randomUUID(), email: 'nobody-' + randomUUID() + '@example.com', email_verified: true });
    expect(res.headers.location).toBe('/?error=GOOGLE_NOT_REGISTERED');
    expect(res.headers['set-cookie']).toBeDefined(); // cookies are cleared, never issued
    expect((await resources.db.select({ id: users.id }).from(users)).length).toBe(before.length);
  });

  it('rejects an email shared by two accounts, and a Customer account with a matching email', async () => {
    const shared = 'shared-' + randomUUID() + '@example.com';
    await actorWithEmail('OPS_ADMIN', shared);
    const other = await createActor(resources.db, 'FINANCE_ADMIN', 'Kembar');
    // Nothing in the database forbids a case-variant duplicate, so the match must refuse to guess between the two.
    await resources.db.update(users).set({ email: shared.toUpperCase() }).where(eq(users.id, other.userId));
    const dup = await loginWith({ sub: 'sub-' + randomUUID(), email: shared, email_verified: true });
    expect(dup.headers.location).toBe('/?error=GOOGLE_NOT_REGISTERED');

    const customer = await createCustomer(resources.db);
    const customerEmail = 'cust-' + randomUUID() + '@example.com';
    await resources.db.update(users).set({ email: customerEmail }).where(eq(users.id, customer.userId));
    const res = await loginWith({ sub: 'sub-' + randomUUID(), email: customerEmail, email_verified: true });
    expect(res.headers.location).toBe('/?error=GOOGLE_NOT_REGISTERED');
  });

  it('rejects a Google account whose email Google has not verified', async () => {
    const email = 'unverified-' + randomUUID() + '@example.com';
    await actorWithEmail('OWNER', email);
    const res = await loginWith({ sub: 'sub-' + randomUUID(), email, email_verified: false });
    expect(res.headers.location).toBe('/?error=PROVIDER_ERROR');
  });

  // The applicant's first instinct is often to try signing in before Admin has approved them. Telling them their
  // application is still pending (instead of the generic "not registered") matches what they actually did.
  it('tells a driver applicant their pending application is still being reviewed, instead of the generic not-registered message', async () => {
    const email = 'pending-driver-' + randomUUID() + '@example.com';
    const payload = {
      whatsapp_number: uniquePhone(), full_name: 'Calon Driver', email, nik: uniqueNik(), gender: 'L', birth_date: '1995-04-12',
      address_text: 'Jl. Merdeka No. 10, Lamongan', region_name: 'Lamongan Kota', vehicle_brand_model: 'Honda Vario 125', plate_number: 'S 1234 AB', vehicle_year: 2021,
      sim_expires_on: '2031-01-01', stnk_expires_on: '2030-06-30', selfie_photo: tinyJpeg(1), sim_photo: tinyJpeg(2), stnk_photo: tinyJpeg(3), vehicle_photo: tinyPng(), ktp_photo: tinyJpeg(4), platform_experience: 'NO', consent: true,
    };
    const submitted = await inject({ method: 'POST', url: '/api/v1/public/driver-applications', headers: { 'content-type': 'application/json', ...idem() }, payload: JSON.stringify(payload) });
    expect(submitted.statusCode).toBe(201);
    const res2 = await loginWith({ sub: 'sub-' + randomUUID(), email, email_verified: true });
    expect(res2.headers.location).toBe('/?error=APPLICATION_PENDING');
  });

  it('tells a merchant applicant their pending application is still being reviewed, instead of the generic not-registered message', async () => {
    const email = 'pending-merchant-' + randomUUID() + '@example.com';
    const [category] = await resources.db.select({ id: merchantCategories.id }).from(merchantCategories).where(eq(merchantCategories.merchantType, 'FOOD')).limit(1);
    const payload = { category_id: category!.id, logo: tinyJpeg(43), front_photo: tinyJpeg(44), owner_name: 'Ibu Sari', whatsapp_number: uniquePhone(), email, outlet_name: 'Warung Sari ' + randomUUID().slice(0, 8), merchant_type: 'FOOD', address_text: 'Jl. Pahlawan No. 5, Lamongan', region_name: 'Lamongan Kota', consent: true, no_markup_pledge: true };
    const submitted = await inject({ method: 'POST', url: '/api/v1/public/merchant-applications', headers: { 'content-type': 'application/json', ...idem() }, payload: JSON.stringify(payload) });
    expect(submitted.statusCode).toBe(201);
    const res2 = await loginWith({ sub: 'sub-' + randomUUID(), email, email_verified: true });
    expect(res2.headers.location).toBe('/?error=APPLICATION_PENDING');
  });

  it('reports Google-only capabilities and refuses staff OTP routes, while a lone Google-less server keeps OTP', async () => {
    expect((await inject({ url: '/api/v1/auth/capabilities' })).json().data).toMatchObject({ google_login: true, email_login: true, staff_otp_login: false, password_login: true });
    const emailRequest = await inject({ method: 'POST', url: '/api/v1/auth/email-otp/request', payload: { email: 'x@example.com' } });
    expect(emailRequest.statusCode).toBe(403);
    expect(emailRequest.json().error.code).toBe('STAFF_OTP_DISABLED');
    const emailVerify = await inject({ method: 'POST', url: '/api/v1/auth/email-otp/verify', payload: { challenge_id: randomUUID(), otp: '123456', device: { name: 'x', platform: 'test' } } });
    expect(emailVerify.statusCode).toBe(403);

    const actor = await actorWithEmail('OPS_ADMIN', 'otp-' + randomUUID() + '@example.com');
    const stepUp = await inject({ method: 'POST', url: '/api/v1/auth/self-step-up/request', headers: authHeader(actor.token), payload: {} });
    expect(stepUp.statusCode).toBe(403);
    expect(stepUp.json().error.code).toBe('STEP_UP_USE_GOOGLE');

    const { google: _google, ...withoutGoogle } = googleOnly;
    void _google;
    const fallback = await buildApp(withoutGoogle, { emailFetcher: fetcher });
    try { expect((await fallback.inject({ url: '/api/v1/auth/capabilities' })).json().data.staff_otp_login).toBe(true); }
    finally { await fallback.close(); }
  });

  it('sends Google back to the portal host the person started on, and never to an unlisted host', async () => {
    const multi = await buildApp({ ...googleOnly, corsOrigins: [googleOnly.allowedOrigin, 'https://admin.example.test', 'https://merchant.example.test'] }, { googleFetcher: fetcher, emailFetcher: fetcher });
    try {
      const redirectUriFor = async (host: string) => {
        const res = await multi.inject({ url: '/api/v1/auth/google/login/start', headers: { host }, remoteAddress: '127.0.6.' + (++clientNumber % 250) });
        return new URL(res.headers.location as string).searchParams.get('redirect_uri');
      };
      expect(await redirectUriFor('merchant.example.test')).toBe('https://merchant.example.test/api/v1/auth/google/callback');
      expect(await redirectUriFor('admin.example.test')).toBe('https://admin.example.test/api/v1/auth/google/callback');
      expect(await redirectUriFor('evil.example.test')).toBe(google.redirectUri);
    } finally { await multi.close(); }
  });

  it('elevates the session after a forced Google re-login by the linked account', async () => {
    const email = 'stepup-' + randomUUID() + '@example.com';
    const actor = await actorWithEmail('FINANCE_ADMIN', email);
    expect((await inject({ url: '/api/v1/auth/google/step-up/start' })).statusCode).toBe(401);

    const start = await inject({ url: '/api/v1/auth/google/step-up/start?return_to=' + encodeURIComponent('#/profil'), headers: authHeader(actor.token) });
    expect(start.statusCode).toBe(200);
    const url = new URL(start.json().data.url);
    expect(url.searchParams.get('prompt')).toBe('login');
    expect(url.searchParams.get('max_age')).toBe('0');
    expect((await inject({ url: '/api/v1/auth/me', headers: authHeader(actor.token) })).json().data.verification_level).toBe('VERIFIED');

    googleUserinfo = { sub: 'sub-' + randomUUID(), email, email_verified: true };
    const done = await callback(url.searchParams.get('state')!);
    // The page was reloaded on the way through Google, so the address tells it that the check succeeded.
    expect(done.headers.location).toBe('/?stepup=ok#/profil');
    expect((await inject({ url: '/api/v1/auth/me', headers: authHeader(actor.token) })).json().data.verification_level).toBe('ELEVATED');
    const changed = await inject({ method: 'PUT', url: '/api/v1/auth/email', headers: authHeader(actor.token), payload: { email: 'baru-' + randomUUID() + '@example.com' } });
    expect(changed.statusCode).toBe(200);
  });

  it('keeps the session unelevated and signed in when a different Google account confirms', async () => {
    const email = 'mismatch-' + randomUUID() + '@example.com';
    const actor = await actorWithEmail('OPS_ADMIN', email);
    await loginWith({ sub: 'sub-real-' + randomUUID(), email, email_verified: true });
    const start = await inject({ url: '/api/v1/auth/google/step-up/start', headers: authHeader(actor.token) });
    googleUserinfo = { sub: 'sub-other-' + randomUUID(), email: 'other-' + randomUUID() + '@example.com', email_verified: true };
    const res = await callback(new URL(start.json().data.url).searchParams.get('state')!);
    expect(res.headers.location).toBe('/?stepup_error=GOOGLE_MISMATCH');
    expect(res.headers['set-cookie']).toBeUndefined();
    expect((await inject({ url: '/api/v1/auth/me', headers: authHeader(actor.token) })).json().data.verification_level).toBe('VERIFIED');
  });

  // 22 Des 2026: leaving for Google forgets the page, so the way back carries where the person was and what they came to do.
  it('comes back to the page the check started from, also when it failed or was cancelled', async () => {
    const email = 'kembali-' + randomUUID() + '@example.com';
    const actor = await actorWithEmail('FINANCE_ADMIN', email);
    const page = '#/keuangan?tab=claims';
    const startState = async () => new URL((await inject({ url: '/api/v1/auth/google/step-up/start?return_to=' + encodeURIComponent(page), headers: authHeader(actor.token) })).json().data.url).searchParams.get('state')!;
    googleUserinfo = { sub: 'sub-lain-' + randomUUID(), email: 'lain-' + randomUUID() + '@example.com', email_verified: true };
    expect((await callback(await startState())).headers.location).toBe('/?stepup_error=GOOGLE_MISMATCH' + page);
    const cancelled = await inject({ url: '/api/v1/auth/google/callback?' + new URLSearchParams({ error: 'access_denied', state: await startState() }).toString() });
    expect(cancelled.headers.location).toBe('/?stepup_error=google_denied' + page);
  });

  it('remembers through Google that the person forgot the PIN, so a new one can be made right after', async () => {
    const email = 'lupa-pin-' + randomUUID() + '@example.com';
    const actor = await actorWithEmail('OWNER', email);
    const start = await inject({ url: '/api/v1/auth/google/step-up/start?forgot_pin=1&return_to=' + encodeURIComponent('#/profil'), headers: authHeader(actor.token) });
    expect(start.statusCode).toBe(200);
    googleUserinfo = { sub: 'sub-' + randomUUID(), email, email_verified: true };
    const done = await callback(new URL(start.json().data.url).searchParams.get('state')!);
    expect(done.headers.location).toBe('/?stepup=ok&forgot_pin=1#/profil');
    expect((await inject({ method: 'DELETE', url: '/api/v1/auth/step-up-pin', headers: authHeader(actor.token) })).statusCode).toBe(200);
  });

  it('does not let a step-up state elevate another session or an unrelated user', async () => {
    const email = 'other-session-' + randomUUID() + '@example.com';
    const actor = await actorWithEmail('OWNER', email);
    const start = await inject({ url: '/api/v1/auth/google/step-up/start', headers: authHeader(actor.token) });
    const secondToken = await issueSession(resources.db, actor.userId);
    googleUserinfo = { sub: 'sub-' + randomUUID(), email, email_verified: true };
    await callback(new URL(start.json().data.url).searchParams.get('state')!);
    expect((await inject({ url: '/api/v1/auth/me', headers: authHeader(secondToken) })).json().data.verification_level).toBe('VERIFIED');
  });
});
