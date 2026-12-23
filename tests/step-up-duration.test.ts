import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { InjectOptions } from 'fastify';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { accountGoogleIdentities, sessions, userPasswords, users } from '../src/db/schema.js';
import { authorize } from '../src/modules/rbac/policy.js';
import type { PermissionKey } from '../src/modules/rbac/registry.js';
import { hashSecret } from '../src/shared/security.js';
import { authHeader, createActor, issueSession, prepareDatabase, requireTestDatabase, testConfig } from './helpers.js';

const databaseUrl = requireTestDatabase();
const PIN = '482913';
const PASSWORD = 'kata-sandi-panjang1';
const HOUR = 60;

/**
 * Cak Ed, 22 Des 2026: one PIN lasts 12 hours, "cukup sekali sehari". It used to end with the access token, so a PIN
 * lasted anywhere between a few seconds and 30 minutes, depending on when the token had last been renewed.
 */
describe.skipIf(!databaseUrl)('Masa berlaku Verifikasi Tambahan (PostgreSQL integration)', () => {
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let clientNumber = 0;
  beforeAll(async () => {
    await prepareDatabase(resources.db);
    app = await buildApp({
      ...testConfig(databaseUrl!, '/tmp/step-up-duration-test', 3098), accessTtlSeconds: 1800,
      google: { clientId: 'client.apps.googleusercontent.com', clientSecret: 'shhh', redirectUri: 'http://localhost:3098/api/v1/auth/google/callback' },
    });
  });
  afterAll(async () => { await app.close(); await resources.client.end(); });

  const inject = (options: InjectOptions) => app.inject({ ...options, remoteAddress: `127.${Math.floor(++clientNumber / 250)}.9.${clientNumber % 250}` });
  const cookieOf = (response: { headers: Record<string, unknown> }): string =>
    decodeURIComponent(([] as string[]).concat(response.headers['set-cookie'] as string | string[]).find((value) => value.startsWith('ce_rt='))!.split(';')[0]!.slice('ce_rt='.length));

  /** Time passes for one session: every moment it has recorded moves this many minutes into the past. */
  async function passTime(sessionId: string, minutes: number) {
    const earlier = (value: Date) => new Date(value.getTime() - minutes * 60_000);
    const maybe = (value: Date | null) => (value ? earlier(value) : null);
    const [row] = await resources.db.select().from(sessions).where(eq(sessions.id, sessionId));
    await resources.db.update(sessions).set({
      issuedAt: earlier(row!.issuedAt), expiresAt: earlier(row!.expiresAt), lastSeenAt: earlier(row!.lastSeenAt), elevatedUntil: maybe(row!.elevatedUntil),
      refreshRotatedAt: maybe(row!.refreshRotatedAt), refreshExpiresAt: maybe(row!.refreshExpiresAt), refreshAbsoluteExpiresAt: maybe(row!.refreshAbsoluteExpiresAt),
    }).where(eq(sessions.id, sessionId));
  }

  type SignedIn = { userId: string; sessionId: string; token: string; cookie: string };
  async function signIn(userId: string): Promise<SignedIn> {
    const [user] = await resources.db.select().from(users).where(eq(users.id, userId));
    const response = await inject({ method: 'POST', url: '/api/v1/auth/password/login', payload: { identifier: user!.email!, password: PASSWORD, device: { name: 'HP uji', platform: 'web' } } });
    expect(response.statusCode).toBe(200);
    const { session } = response.json().data;
    return { userId, sessionId: session.session_id, token: session.access_token, cookie: cookieOf(response) };
  }
  /** A staff member who signs in with a password and already has a PIN, like every account in production. */
  async function staff(role: string): Promise<SignedIn> {
    const actor = await createActor(resources.db, role, role + ' uji', { type: 'GLOBAL' });
    await resources.db.update(users).set({ email: role.toLowerCase() + '-' + randomUUID() + '@example.com' }).where(eq(users.id, actor.userId));
    await resources.db.insert(userPasswords).values({ userId: actor.userId, passwordHash: await hashSecret(PASSWORD) });
    const elevated = await issueSession(resources.db, actor.userId, { elevated: true });
    expect((await inject({ method: 'PUT', url: '/api/v1/auth/step-up-pin', headers: authHeader(elevated), payload: { new_pin: PIN } })).statusCode).toBe(200);
    return signIn(actor.userId);
  }
  async function renew(who: SignedIn) {
    const response = await inject({ method: 'POST', url: '/api/v1/auth/refresh', headers: { 'x-requested-with': 'cak-ed-web', cookie: 'ce_rt=' + encodeURIComponent(who.cookie) } });
    expect(response.statusCode).toBe(200);
    who.token = response.json().data.session.access_token;
    who.cookie = cookieOf(response);
  }
  /** The portal stays open for this long: the web renews the 30-minute access token before it ends, again and again. */
  async function work(who: SignedIn, minutes: number) {
    for (let left = minutes; left > 0; left -= 25) { await passTime(who.sessionId, Math.min(25, left)); await renew(who); }
  }
  const enterPin = (who: SignedIn) => inject({ method: 'POST', url: '/api/v1/auth/step-up-pin/verify', headers: authHeader(who.token), payload: { pin: PIN } });
  const me = async (who: SignedIn) => (await inject({ url: '/api/v1/auth/me', headers: authHeader(who.token) })).json().data as { verification_level: string; elevated_until: string | null };

  it.each<[string, PermissionKey]>([['OWNER', 'masterdata.manage'], ['OPS_ADMIN', 'drivers.manage'], ['HRD', 'drivers.manage'], ['FINANCE_ADMIN', 'settlements.verify']])('%s: one PIN covers a 12-hour working day, then it is asked again', async (role, permission) => {
    const who = await staff(role);
    const sensitive = () => authorize(resources.db, who.userId, who.sessionId, permission, true);
    await expect(sensitive()).rejects.toMatchObject({ code: 'ELEVATION_REQUIRED' });
    expect((await enterPin(who)).statusCode).toBe(200);

    await work(who, HOUR);
    expect((await me(who)).verification_level).toBe('ELEVATED');
    await expect(sensitive()).resolves.toBeTruthy();

    await work(who, 11 * HOUR - 5);
    expect((await me(who)).verification_level).toBe('ELEVATED');
    await expect(sensitive()).resolves.toBeTruthy();

    await work(who, 10);
    expect(await me(who)).toMatchObject({ verification_level: 'VERIFIED', elevated_until: null });
    await expect(sensitive()).rejects.toMatchObject({ code: 'ELEVATION_REQUIRED' });
  });

  it('lasts just as long when the PIN is entered seconds before the access token ends', async () => {
    const who = await staff('FINANCE_ADMIN');
    await passTime(who.sessionId, 29.5);
    const verified = await enterPin(who);
    expect(verified.statusCode).toBe(200);
    const left = (Date.parse(verified.json().data.elevated_until) - Date.now()) / 60_000;
    expect(left).toBeGreaterThan(12 * HOUR - 1);
    expect(left).toBeLessThanOrEqual(12 * HOUR);
    expect((await me(who)).elevated_until).toBe(verified.json().data.elevated_until);
  });

  it('counts the 12 hours from the latest PIN', async () => {
    const who = await staff('OPS_ADMIN');
    await enterPin(who);
    await work(who, 8 * HOUR);
    await enterPin(who);
    await work(who, 8 * HOUR);
    expect((await me(who)).verification_level).toBe('ELEVATED');
  });

  it('ends with the session: after signing out, the next sign-in starts without it', async () => {
    const who = await staff('OWNER');
    await enterPin(who);
    expect((await inject({ method: 'POST', url: '/api/v1/auth/logout', headers: authHeader(who.token) })).statusCode).toBe(200);
    expect((await inject({ url: '/api/v1/auth/me', headers: authHeader(who.token) })).statusCode).toBe(401);
    expect((await me(await signIn(who.userId))).verification_level).toBe('VERIFIED');
  });

  describe('changes that could take over the account', () => {
    const google = (userId: string) => resources.db.insert(accountGoogleIdentities).values({ userId, googleSub: 'sub-' + randomUUID(), email: 'g-' + randomUUID() + '@example.com' });
    const changes: [name: string, request: (who: SignedIn) => InjectOptions][] = [
      ['changing the login email', () => ({ method: 'PUT', url: '/api/v1/auth/email', payload: { email: 'baru-' + randomUUID() + '@example.com' } })],
      ['changing the password', () => ({ method: 'PUT', url: '/api/v1/auth/password', payload: { new_password: 'kata-sandi-baru-9', current_password: PASSWORD } })],
      ['removing the password', () => ({ method: 'DELETE', url: '/api/v1/auth/password' })],
      ['linking a Google account', () => ({ method: 'GET', url: '/api/v1/auth/google/link/start' })],
      ['unlinking the Google account', () => ({ method: 'DELETE', url: '/api/v1/auth/google' })],
      ['removing the PIN', () => ({ method: 'DELETE', url: '/api/v1/auth/step-up-pin' })],
    ];

    it.each(changes)('%s needs a verification from the last 10 minutes, not one from this morning', async (_name, request) => {
      const who = await staff('OWNER');
      await google(who.userId);
      await enterPin(who);
      await work(who, 3 * HOUR);
      expect((await me(who)).verification_level).toBe('ELEVATED');
      const late = await inject({ ...request(who), headers: authHeader(who.token) });
      expect(late.statusCode).toBe(403);
      expect(late.json().error.code).toBe('ELEVATION_REQUIRED');

      await enterPin(who);
      await passTime(who.sessionId, 9);
      expect((await inject({ ...request(who), headers: authHeader(who.token) })).statusCode).toBe(200);
    });

    it('tells the portal until when such a change is allowed, so it can ask first instead of failing', async () => {
      const who = await staff('OWNER');
      const allowed = async () => (await inject({ url: '/api/v1/auth/me', headers: authHeader(who.token) })).json().data.account_change_until as string | null;
      expect(await allowed()).toBeNull();
      await enterPin(who);
      const minutes = (Date.parse((await allowed())!) - Date.now()) / 60_000;
      expect(minutes).toBeGreaterThan(9);
      expect(minutes).toBeLessThanOrEqual(10);
      await work(who, HOUR);
      expect(Date.parse((await allowed())!)).toBeLessThan(Date.now());
    });

    it('creating the first PIN needs a fresh check too', async () => {
      const actor = await createActor(resources.db, 'HRD', 'HRD tanpa PIN', { type: 'GLOBAL' });
      const token = await issueSession(resources.db, actor.userId, { elevated: true });
      const [session] = await resources.db.select().from(sessions).where(eq(sessions.userId, actor.userId)).then((rows) => rows.filter((row) => row.verificationLevel === 'ELEVATED'));
      await resources.db.update(sessions).set({ expiresAt: new Date(Date.now() + 24 * HOUR * 60_000) }).where(eq(sessions.id, session!.id));
      const create = () => inject({ method: 'PUT', url: '/api/v1/auth/step-up-pin', headers: authHeader(token), payload: { new_pin: PIN } });
      await passTime(session!.id, 20);
      const late = await create();
      expect(late.statusCode).toBe(403);
      expect(late.json().error.code).toBe('ELEVATION_REQUIRED');
      await passTime(session!.id, -15);
      expect((await create()).statusCode).toBe(200);
    });
  });
});
