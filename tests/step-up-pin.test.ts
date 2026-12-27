import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { InjectOptions } from 'fastify';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { notificationOutbox, userStepUpPins } from '../src/db/schema.js';
import { isWeakPin } from '../src/modules/auth/step-up-pin.js';
import { authHeader, createActor, issueSession, prepareDatabase, requireTestDatabase, testConfig } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe('PIN weakness rules', () => {
  it('refuses repeated and sequential PINs only', () => {
    for (const weak of ['000000', '111111', '123456', '654321', '234567']) expect(isWeakPin(weak)).toBe(true);
    for (const fine of ['482913', '123457', '135791']) expect(isWeakPin(fine)).toBe(false);
  });
});

describe.skipIf(!databaseUrl)('Verifikasi tambahan dengan PIN 6 digit (PostgreSQL integration)', () => {
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let clientNumber = 0;
  beforeAll(async () => {
    await prepareDatabase(resources.db);
    app = await buildApp(testConfig(databaseUrl!, '/tmp/step-up-pin-test', 3096));
  });
  afterAll(async () => { await app.close(); await resources.client.end(); });

  const inject = (options: InjectOptions) => app.inject({ ...options, remoteAddress: `127.0.6.${++clientNumber % 250}` });
  const setPin = (token: string, new_pin: string, current_pin?: string) => inject({ method: 'PUT', url: '/api/v1/auth/step-up-pin', headers: authHeader(token), payload: { new_pin, ...(current_pin ? { current_pin } : {}) } });
  const verify = (token: string, pin: string) => inject({ method: 'POST', url: '/api/v1/auth/step-up-pin/verify', headers: authHeader(token), payload: { pin } });

  it('needs an elevated session to create the first PIN, then elevates a plain session with that PIN', async () => {
    const actor = await createActor(resources.db, 'OWNER', 'Owner PIN', { type: 'GLOBAL' });
    expect((await setPin(actor.token, '482913')).json().error.code).toBe('ELEVATION_REQUIRED');
    const elevated = await issueSession(resources.db, actor.userId, { elevated: true });
    expect((await inject({ url: '/api/v1/auth/step-up-pin', headers: authHeader(elevated) })).json().data).toEqual({ has_pin: false });
    expect((await setPin(elevated, '123456')).json().error.code).toBe('PIN_TOO_WEAK');
    expect((await setPin(elevated, '12345')).statusCode).toBe(400);
    expect((await setPin(elevated, '482913')).statusCode).toBe(200);
    const [stored] = await resources.db.select().from(userStepUpPins).where(eq(userStepUpPins.userId, actor.userId));
    expect(stored?.pinHash).not.toContain('482913');

    const plain = await issueSession(resources.db, actor.userId);
    expect((await verify(plain, '111222')).json().error.code).toBe('PIN_INVALID');
    const ok = await verify(plain, '482913');
    expect(ok.statusCode).toBe(200);
    const me = await inject({ url: '/api/v1/auth/me', headers: authHeader(plain) });
    expect(me.json().data.verification_level).toBe('ELEVATED');
  });

  // 22 Des 2026: the PIN box opens at once instead of after another request.
  it('tells the portal with the profile whether a PIN exists', async () => {
    const actor = await createActor(resources.db, 'HRD', 'HRD PIN', { type: 'GLOBAL' }, { elevated: true });
    const hasPin = async () => (await inject({ url: '/api/v1/auth/me', headers: authHeader(actor.token) })).json().data.has_pin;
    expect(await hasPin()).toBe(false);
    expect((await setPin(actor.token, '482913')).statusCode).toBe(200);
    expect(await hasPin()).toBe(true);
  });

  it('answers a right PIN with how long it counts, so the portal needs no second request to know', async () => {
    const actor = await createActor(resources.db, 'FINANCE_ADMIN', 'Finance PIN', { type: 'GLOBAL' }, { elevated: true });
    expect((await setPin(actor.token, '482913')).statusCode).toBe(200);
    const plain = await issueSession(resources.db, actor.userId);
    const { data } = (await verify(plain, '482913')).json();
    const me = (await inject({ url: '/api/v1/auth/me', headers: authHeader(plain) })).json().data;
    expect(data).toEqual({ verification_level: 'ELEVATED', elevated_until: me.elevated_until, account_change_until: me.account_change_until });
    expect((Date.parse(data.account_change_until) - Date.now()) / 60_000).toBeCloseTo(10, 0);
  });

  // 23 Des 2026: the portals read every 401 as an ended session. A wrong PIN was sent a second time (two tries gone at once) and signed the person out.
  it('answers a wrong PIN as a mistake in the field, never as an ended session', async () => {
    const actor = await createActor(resources.db, 'HRD', 'HRD Salah PIN', { type: 'GLOBAL' }, { elevated: true });
    expect((await setPin(actor.token, '482913')).statusCode).toBe(200);
    for (const wrong of [await verify(actor.token, '111222'), await setPin(actor.token, '735192', '111222')]) {
      expect(wrong.statusCode).toBe(422);
      expect(wrong.json().error).toMatchObject({ code: 'PIN_INVALID', message: 'PIN salah.' });
    }
    expect((await inject({ url: '/api/v1/auth/me', headers: authHeader(actor.token) })).statusCode).toBe(200);
  });

  // Audit 27 Des 2026, N35: guesses sent at the same moment used to be counted as one.
  it('counts every guess sent at the same moment, so only five are ever looked at', async () => {
    const actor = await createActor(resources.db, 'OPS_ADMIN', 'PIN Serentak', { type: 'GLOBAL' }, { elevated: true });
    expect((await setPin(actor.token, '482913')).statusCode).toBe(200);
    // One session each: the request limit is per session, the five tries belong to the account.
    const sessions = await Promise.all(Array.from({ length: 12 }, () => issueSession(resources.db, actor.userId)));
    const answers = await Promise.all(sessions.map((token, index) => verify(token, String(100200 + index))));
    expect(answers.filter((answer) => answer.statusCode === 422)).toHaveLength(5);
    expect(answers.filter((answer) => answer.statusCode === 429)).toHaveLength(7);
    expect((await verify(actor.token, '482913')).statusCode).toBe(429);
  });

  it('needs the current PIN to change it and locks after five wrong tries', async () => {
    const actor = await createActor(resources.db, 'OPS_ADMIN', 'Admin PIN', { type: 'GLOBAL' }, { elevated: true });
    expect((await setPin(actor.token, '482913')).statusCode).toBe(200);
    expect((await setPin(actor.token, '735192')).json().error.code).toBe('CURRENT_PIN_REQUIRED');
    expect((await setPin(actor.token, '735192', '000111')).json().error.code).toBe('PIN_INVALID');
    expect((await setPin(actor.token, '735192', '482913')).statusCode).toBe(200);
    const plain = await issueSession(resources.db, actor.userId);
    expect((await verify(plain, '482913')).statusCode).toBe(422);
    for (let i = 0; i < 4; i++) expect((await verify(plain, '999000')).statusCode).toBe(422);
    expect((await verify(plain, '735192')).statusCode).toBe(429);
    // Audit 7 Nov 2026 (N6): the locked account's owner is told by WhatsApp.
    const notices = await resources.db.select().from(notificationOutbox).where(eq(notificationOutbox.kind, 'STEP_UP_PIN_LOCKED'));
    expect(notices.filter((row) => row.entityId === actor.userId)).toHaveLength(1);
  });

  it('lets a forgotten PIN be removed only from an elevated session', async () => {
    const actor = await createActor(resources.db, 'FINANCE_ADMIN', 'Finance PIN', { type: 'GLOBAL' }, { elevated: true });
    expect((await setPin(actor.token, '482913')).statusCode).toBe(200);
    const plain = await issueSession(resources.db, actor.userId);
    expect((await inject({ method: 'DELETE', url: '/api/v1/auth/step-up-pin', headers: authHeader(plain) })).json().error.code).toBe('ELEVATION_REQUIRED');
    expect((await inject({ method: 'DELETE', url: '/api/v1/auth/step-up-pin', headers: authHeader(actor.token) })).statusCode).toBe(200);
    expect((await inject({ url: '/api/v1/auth/step-up-pin', headers: authHeader(plain) })).json().data).toEqual({ has_pin: false });
  });
});
