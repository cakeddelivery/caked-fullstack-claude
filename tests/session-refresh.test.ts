import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { sessions, users } from '../src/db/schema.js';
import { authHeader, createActor, createArea, createDriver, prepareDatabase, requireTestDatabase, testConfig } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Persistent sessions: httpOnly refresh cookie', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  const codes = new Map<string, string>();
  const provider = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += String(chunk);
    const input = JSON.parse(body) as { to: string; code: string };
    codes.set(input.to, input.code);
    response.writeHead(200).end('{}');
  });
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let counter = 10;

  const send = (method: 'GET' | 'POST', url: string, options: { token?: string; cookie?: string; headers?: Record<string, string>; payload?: unknown } = {}) =>
    app.inject({
      method, url: '/api/v1' + url, remoteAddress: '10.20.' + Math.floor(counter / 250) + '.' + (counter++ % 250),
      headers: { ...(options.token ? authHeader(options.token) : {}), ...(options.cookie ? { cookie: options.cookie } : {}), ...options.headers, ...(options.payload === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(options.payload === undefined ? {} : { payload: JSON.stringify(options.payload) }),
    });
  const refreshRequest = (cookie?: string, header = 'cak-ed-web') => send('POST', '/auth/refresh', { ...(cookie ? { cookie: 'ce_rt=' + cookie } : {}), headers: header ? { 'x-requested-with': header } : {} });
  const cookieOf = (response: { headers: Record<string, unknown> }): string | null => {
    const raw = ([] as string[]).concat((response.headers['set-cookie'] as string | string[] | undefined) ?? []).find((value) => value.startsWith('ce_rt='));
    return raw ? decodeURIComponent(raw.split(';')[0]!.slice('ce_rt='.length)) : null;
  };
  const setCookieHeader = (response: { headers: Record<string, unknown> }): string => ([] as string[]).concat((response.headers['set-cookie'] as string | string[] | undefined) ?? []).find((value) => value.startsWith('ce_rt=')) ?? '';

  async function loginAs(userId: string) {
    const [user] = await resources.db.select().from(users).where(eq(users.id, userId));
    const requested = await send('POST', '/auth/otp/request', { payload: { whatsapp_number: user!.whatsappNumber, purpose: 'LOGIN' } });
    expect(requested.statusCode).toBe(202);
    const verified = await send('POST', '/auth/otp/verify', { payload: { challenge_id: requested.json().data.challenge_id, otp: codes.get(user!.whatsappNumber), device: { name: 'HP uji', platform: 'web' } } });
    expect(verified.statusCode).toBe(200);
    return { verified, access: verified.json().data.session.access_token as string, sessionId: verified.json().data.session.session_id as string, refresh: cookieOf(verified) };
  }

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    areaId = await createArea(resources.db, 'SES');
    provider.listen(0, '127.0.0.1');
    await once(provider, 'listening');
    app = await buildApp({ ...testConfig(databaseUrl!, storageDir, 3017), otpProviderUrl: 'http://127.0.0.1:' + (provider.address() as AddressInfo).port, otpProviderToken: 'test-only', accessTtlSeconds: 600 });
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    provider.close();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('sets an httpOnly, strict, path-scoped refresh cookie at login and never puts it in the response body', async () => {
    const driver = await createDriver(resources.db, areaId);
    const { verified, access, refresh } = await loginAs(driver.userId);
    const header = setCookieHeader(verified);
    expect(header).toMatch(/HttpOnly/);
    expect(header).toMatch(/SameSite=Strict/);
    expect(header).toMatch(/Path=\/api\/v1\/auth/);
    expect(header).toMatch(/Max-Age=2592000/); // 30 days for drivers
    expect(refresh).toMatch(/^[0-9a-f-]{36}\.[A-Za-z0-9_-]{43}$/);
    // A readable companion flag (no secret) lets the page skip a pointless refresh call when nobody is signed in.
    const all = ([] as string[]).concat(verified.headers['set-cookie'] as string | string[]);
    expect(all.some((value) => /^ce_s=1;.*Path=\/;/.test(value) && !/HttpOnly/.test(value))).toBe(true);
    expect(verified.body).not.toContain(refresh!.split('.')[1]!);
    expect((await send('GET', '/auth/me', { token: access })).statusCode).toBe(200);
  });

  it('exchanges the cookie for a fresh access token and rotates the cookie', async () => {
    const driver = await createDriver(resources.db, areaId);
    const first = await loginAs(driver.userId);
    expect((await refreshRequest(first.refresh!, '')).statusCode).toBe(403);
    expect((await refreshRequest(undefined)).statusCode).toBe(401);

    const renewed = await refreshRequest(first.refresh!);
    expect(renewed.statusCode).toBe(200);
    const next = renewed.json().data.session;
    expect(next.session_id).toBe(first.sessionId);
    expect(next.access_token).not.toBe(first.access);
    const rotated = cookieOf(renewed);
    expect(rotated).not.toBe(first.refresh);
    expect((await send('GET', '/auth/me', { token: next.access_token })).statusCode).toBe(200);
    expect((await send('GET', '/auth/me', { token: first.access })).statusCode).toBe(401);
    // The rotated cookie keeps working, one step at a time.
    expect((await refreshRequest(rotated!)).statusCode).toBe(200);
  });

  /** Moves the last rotation (and the idle window with it) into the past. */
  const passTime = async (sessionId: string, ms: number) => {
    const [row] = await resources.db.select().from(sessions).where(eq(sessions.id, sessionId));
    await resources.db.update(sessions).set({ refreshRotatedAt: new Date(row!.refreshRotatedAt!.getTime() - ms), refreshExpiresAt: new Date(row!.refreshExpiresAt!.getTime() - ms) }).where(eq(sessions.id, sessionId));
  };
  const MINUTE = 60 * 1000;

  it('gives two tabs that ask at the same moment the same new cookie, whichever answer arrives last', async () => {
    const first = await loginAs((await createDriver(resources.db, areaId)).userId);
    const [tabA, tabB] = await Promise.all([refreshRequest(first.refresh!), refreshRequest(first.refresh!)]);
    expect([tabA.statusCode, tabB.statusCode]).toEqual([200, 200]);
    expect(cookieOf(tabA)).not.toBe(first.refresh);
    expect(cookieOf(tabB)).toBe(cookieOf(tabA));
    await passTime(first.sessionId, 28 * MINUTE);
    expect((await refreshRequest(cookieOf(tabB)!)).statusCode).toBe(200);
  });

  it('keeps a phone signed in when the answer to a renewal never arrived, however late it asks again', async () => {
    for (const wait of [0, 31 * 1000, 31 * MINUTE, 8 * 60 * MINUTE]) {
      const first = await loginAs((await createDriver(resources.db, areaId)).userId);
      expect((await refreshRequest(first.refresh!)).statusCode).toBe(200); // lost on the way: the phone still holds the old cookie
      if (wait) await passTime(first.sessionId, wait);
      const again = await refreshRequest(first.refresh!);
      expect(again.statusCode).toBe(200);
      const cookie = cookieOf(again);
      expect(cookie).not.toBeNull();
      expect(cookie).not.toBe(first.refresh);
      expect((await send('GET', '/auth/me', { token: again.json().data.session.access_token })).statusCode).toBe(200);
      // The cookie it got this time carries it through the next routine renewals.
      await passTime(first.sessionId, 28 * MINUTE);
      const next = await refreshRequest(cookie!);
      expect(next.statusCode).toBe(200);
      await passTime(first.sessionId, 28 * MINUTE);
      expect((await refreshRequest(cookieOf(next)!)).statusCode).toBe(200);
    }
  });

  it('recovers a session whose last cookie was rotated by the previous version of the app', async () => {
    const first = await loginAs((await createDriver(resources.db, areaId)).userId);
    await refreshRequest(first.refresh!);
    await resources.db.update(sessions).set({ refreshHash: 'random-successor-' + first.sessionId }).where(eq(sessions.id, first.sessionId));
    const soon = await refreshRequest(first.refresh!);
    expect(soon.statusCode).toBe(200);
    expect(cookieOf(soon)).toBeNull();
    await passTime(first.sessionId, 28 * MINUTE);
    const later = await refreshRequest(first.refresh!);
    expect(later.statusCode).toBe(200);
    expect(cookieOf(later)).not.toBeNull();
  });

  it('treats a cookie whose successor was already used as theft', async () => {
    const first = await loginAs((await createDriver(resources.db, areaId)).userId);
    const second = await refreshRequest(first.refresh!);
    const third = await refreshRequest(cookieOf(second)!);
    expect(third.statusCode).toBe(200);
    const stolen = await refreshRequest(first.refresh!);
    expect(stolen.statusCode).toBe(401);
    expect(setCookieHeader(stolen)).toMatch(/Max-Age=0/);
    const [row] = await resources.db.select().from(sessions).where(eq(sessions.id, first.sessionId));
    expect(row!.revokedAt).toBeInstanceOf(Date);
    expect((await refreshRequest(cookieOf(third)!)).statusCode).toBe(401);
    expect((await send('GET', '/auth/me', { token: third.json().data.session.access_token })).statusCode).toBe(401);
  });

  it('ends the session when a copied old cookie and the real phone both go on using it', async () => {
    const first = await loginAs((await createDriver(resources.db, areaId)).userId);
    const phone = await refreshRequest(first.refresh!);
    await passTime(first.sessionId, 5 * MINUTE);
    const thief = await refreshRequest(first.refresh!);
    expect(thief.statusCode).toBe(200);
    expect((await refreshRequest(cookieOf(phone)!)).statusCode).toBe(401);
    expect((await refreshRequest(cookieOf(thief)!)).statusCode).toBe(401);
  });

  it('keeps the cookie when the server itself fails, so the app can simply try again', async () => {
    const first = await loginAs((await createDriver(resources.db, areaId)).userId);
    await resources.client.unsafe(`create or replace function test_refresh_fault() returns trigger language plpgsql as $$ begin raise exception 'database busy'; end $$;
      create trigger test_refresh_fault before update on sessions for each row when (old.id = '${first.sessionId}') execute function test_refresh_fault()`);
    try {
      const failed = await refreshRequest(first.refresh!);
      expect(failed.statusCode).toBe(500);
      expect(failed.headers['set-cookie']).toBeUndefined();
    } finally { await resources.client.unsafe('drop trigger test_refresh_fault on sessions; drop function test_refresh_fault()'); }
    expect((await refreshRequest(first.refresh!)).statusCode).toBe(200);
  });

  it('keeps staff sessions shorter than drivers and enforces idle and absolute limits', async () => {
    const staff = await createActor(resources.db, 'OPS_ADMIN', 'Ops Session');
    const login = await loginAs(staff.userId);
    expect(setCookieHeader(login.verified)).toMatch(/Max-Age=604800/); // 7 days
    const [before] = await resources.db.select().from(sessions).where(eq(sessions.id, login.sessionId));
    expect(before!.refreshAbsoluteExpiresAt!.getTime() - before!.issuedAt.getTime()).toBeCloseTo(30 * 24 * 60 * 60 * 1000, -4);

    await resources.db.update(sessions).set({ refreshExpiresAt: new Date(Date.now() - 1000) }).where(eq(sessions.id, login.sessionId));
    expect((await refreshRequest(login.refresh!)).statusCode).toBe(401);

    const other = await loginAs((await createActor(resources.db, 'FINANCE_ADMIN', 'Finance Session')).userId);
    await resources.db.update(sessions).set({ refreshAbsoluteExpiresAt: new Date(Date.now() - 1000) }).where(eq(sessions.id, other.sessionId));
    expect((await refreshRequest(other.refresh!)).statusCode).toBe(401);
  });

  it('refuses to renew for disabled accounts, and logout clears the cookie for good', async () => {
    const disabled = await createDriver(resources.db, areaId);
    const login = await loginAs(disabled.userId);
    await resources.db.update(users).set({ status: 'INACTIVE' }).where(eq(users.id, disabled.userId));
    expect((await refreshRequest(login.refresh!)).statusCode).toBe(401);

    const driver = await createDriver(resources.db, areaId);
    const session = await loginAs(driver.userId);
    const out = await send('POST', '/auth/logout', { token: session.access, payload: {} });
    expect(out.statusCode).toBe(200);
    expect(setCookieHeader(out)).toMatch(/Max-Age=0/);
    expect(([] as string[]).concat(out.headers['set-cookie'] as string | string[]).some((value) => value.startsWith('ce_s=;') && /Max-Age=0/.test(value))).toBe(true);
    expect((await refreshRequest(session.refresh!)).statusCode).toBe(401);
    expect((await send('GET', '/auth/me', { token: session.access })).statusCode).toBe(401);
  });

  it('rejects malformed cookies without touching any session', async () => {
    expect((await refreshRequest('garbage')).statusCode).toBe(401);
    expect((await refreshRequest('00000000-0000-4000-8000-000000000000.' + 'A'.repeat(43))).statusCode).toBe(401);
  });
});
