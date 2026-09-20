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

  it('lets a second tab that read the cookie a moment earlier through, but treats a stale copy as theft', async () => {
    const driver = await createDriver(resources.db, areaId);
    const first = await loginAs(driver.userId);
    const tabA = await refreshRequest(first.refresh!);
    expect(tabA.statusCode).toBe(200);
    // Tab B still holds the pre-rotation cookie and asks within the grace window: it gets a token but no new cookie.
    const tabB = await refreshRequest(first.refresh!);
    expect(tabB.statusCode).toBe(200);
    expect(cookieOf(tabB)).toBeNull();
    expect((await send('GET', '/auth/me', { token: tabB.json().data.session.access_token })).statusCode).toBe(200);

    // Later, the same old cookie appears again: someone copied it. The whole session dies.
    await resources.db.update(sessions).set({ refreshRotatedAt: new Date(Date.now() - 5 * 60 * 1000) }).where(eq(sessions.id, first.sessionId));
    const stolen = await refreshRequest(first.refresh!);
    expect(stolen.statusCode).toBe(401);
    expect(setCookieHeader(stolen)).toMatch(/Max-Age=0/);
    const [row] = await resources.db.select().from(sessions).where(eq(sessions.id, first.sessionId));
    expect(row!.revokedAt).toBeInstanceOf(Date);
    expect((await refreshRequest(cookieOf(tabA)!)).statusCode).toBe(401);
    expect((await send('GET', '/auth/me', { token: tabB.json().data.session.access_token })).statusCode).toBe(401);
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
