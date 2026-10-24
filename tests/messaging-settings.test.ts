import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { checkFonnteDevice } from '../src/adapters/messaging.js';
import { createDatabase } from '../src/db/client.js';
import { appSettings, otpChallenges } from '../src/db/schema.js';
import { createAuthService } from '../src/modules/auth/service.js';
import { createMessagingSettings } from '../src/modules/settings/messaging.js';
import { authHeader, createActor, prepareDatabase, requireTestDatabase, testConfig, uniquePhone } from './helpers.js';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('Fonnte device check', () => {
  it('reads a connected device, a disconnected device and a rejected token', async () => {
    const connected = await checkFonnteDevice('tok-12345678', { fetcher: async () => json({ status: true, device: '6281200000009', name: 'Cak Ed', device_status: 'connect' }) });
    expect(connected).toMatchObject({ valid: true, connected: true, name: 'Cak Ed', number: '6281200000009' });
    const offline = await checkFonnteDevice('tok-12345678', { fetcher: async () => json({ status: true, device_status: 'disconnect' }) });
    expect(offline).toMatchObject({ valid: true, connected: false });
    expect(offline.message).toContain('QR');
    const rejected = await checkFonnteDevice('bad', { fetcher: async () => json({ status: false, reason: 'invalid token' }) });
    expect(rejected.valid).toBe(false);
    await expect(checkFonnteDevice('x', { fetcher: async () => json({}, 500) })).rejects.toMatchObject({ code: 'PROVIDER_ERROR' });
    await expect(checkFonnteDevice('x', { fetcher: async () => { throw new Error('offline'); } })).rejects.toMatchObject({ code: 'PROVIDER_ERROR' });
  });
});

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Messaging settings and system status', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  const db = resources.db;
  const calls: { url: string; auth: string; body: string }[] = [];
  let deviceReply: () => Response = () => json({ status: true, device: '6281200000009', name: 'Cak Ed', device_status: 'connect' });
  let sendReply: () => Response = () => json({ status: true });
  let app: Awaited<ReturnType<typeof buildApp>>;
  let messaging: ReturnType<typeof createMessagingSettings>;
  let owner: { token: string };
  let plainOwner: { token: string };
  let ops: { token: string };
  // No OTP provider in the environment: the only gateway is the one saved in Settings.
  const config = { ...testConfig(databaseUrl!, storageDir, 3022) } as Record<string, unknown>;
  delete config.otpProviderUrl; delete config.otpProviderToken;
  const TOKEN = 'FonnteToken-' + Date.now().toString(36);

  const call = (method: 'GET' | 'PUT' | 'POST' | 'DELETE', url: string, token: string, payload?: unknown) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...authHeader(token), ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });

  beforeAll(async () => {
    await prepareDatabase(db);
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      calls.push({ url: String(url), auth: String((init.headers as Record<string, string>).authorization ?? ''), body: String(init.body ?? '') });
      return String(url).endsWith('/device') ? deviceReply() : sendReply();
    });
    messaging = createMessagingSettings(db, config as never);
    app = await buildApp(config as never, { messaging });
    owner = await createActor(db, 'OWNER', 'Owner Pesan', { type: 'GLOBAL' }, { elevated: true });
    plainOwner = await createActor(db, 'OWNER', 'Owner Biasa Pesan');
    ops = await createActor(db, 'OPS_ADMIN', 'Ops Pesan');
    await db.delete(appSettings).where(eq(appSettings.key, 'messaging'));
  });
  afterEach(() => { calls.length = 0; });
  afterAll(async () => {
    await db.delete(appSettings).where(eq(appSettings.key, 'messaging'));
    vi.unstubAllGlobals();
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('starts with no gateway, and only the Owner can see or change it', async () => {
    const status = await call('GET', '/admin/settings/messaging', plainOwner.token);
    expect(status.statusCode).toBe(200);
    expect(status.json().data).toMatchObject({ source: 'none', ready: false, token_saved: false });
    expect((await call('GET', '/admin/settings/messaging', ops.token)).statusCode).toBe(403);
    expect((await call('PUT', '/admin/settings/messaging', ops.token, { provider: 'FONNTE', token: TOKEN })).statusCode).toBe(403);
    const refused = await call('PUT', '/admin/settings/messaging', plainOwner.token, { provider: 'FONNTE', token: TOKEN });
    expect(refused.statusCode).toBe(403);
    expect(refused.json().error.code).toBe('ELEVATION_REQUIRED');
    expect(calls).toHaveLength(0);
  });

  it('refuses a token Fonnte rejects and does not store it', async () => {
    deviceReply = () => json({ status: false, reason: 'invalid token' });
    const response = await call('PUT', '/admin/settings/messaging', owner.token, { provider: 'FONNTE', token: TOKEN });
    expect(response.statusCode).toBe(422);
    expect(response.json().error.code).toBe('TOKEN_REJECTED');
    expect(await db.select().from(appSettings).where(eq(appSettings.key, 'messaging'))).toHaveLength(0);
    expect((await call('PUT', '/admin/settings/messaging', owner.token, { provider: 'FONNTE', token: 'has space in it' })).statusCode).toBe(400);
    deviceReply = () => json({ status: true, device: '6281200000009', name: 'Cak Ed', device_status: 'connect' });
  });

  it('saves the token encrypted, never returns it, and uses it for messages', async () => {
    const saved = await call('PUT', '/admin/settings/messaging', owner.token, { provider: 'FONNTE', token: TOKEN });
    expect(saved.statusCode).toBe(200);
    expect(saved.json().data).toMatchObject({ source: 'database', provider: 'Fonnte', ready: true, token_saved: true, device: { connected: true, name: 'Cak Ed' } });
    expect(saved.body).not.toContain(TOKEN);
    expect((await call('GET', '/admin/settings/messaging', owner.token)).body).not.toContain(TOKEN);
    const [row] = await db.select().from(appSettings).where(eq(appSettings.key, 'messaging'));
    expect(JSON.stringify(row!.value)).not.toContain(TOKEN);

    const sender = await messaging.sender();
    expect(sender.enabled).toBe(true);
    calls.length = 0;
    await sender.sendText('+6281234567890', 'halo');
    expect(calls[0]).toMatchObject({ url: 'https://api.fonnte.com/send', auth: TOKEN });
    expect(calls[0]!.body).toContain('target=6281234567890');
    expect(await messaging.otpConfig()).toMatchObject({ otpProvider: 'fonnte', fonnteToken: TOKEN });
  });

  it('sends login codes through the saved token without a restart', async () => {
    const auth = createAuthService(db, config as never, messaging);
    const phone = uniquePhone();
    calls.length = 0;
    const { challenge_id } = await auth.requestOtp(phone, randomUUID());
    const send = calls.find((item) => item.url.endsWith('/send'));
    expect(send?.auth).toBe(TOKEN);
    expect(new URLSearchParams(send!.body).get('message')).toContain('Kode OTP Cak Ed Anda');
    const [challenge] = await db.select().from(otpChallenges).where(eq(otpChallenges.id, challenge_id));
    expect(challenge!.deliveryStatus).toBe('SENT');
  });

  it('tests the connection and one message, recording the outcome', async () => {
    const check = await call('POST', '/admin/settings/messaging/test', owner.token, {});
    expect(check.json().data).toMatchObject({ valid: true, connected: true, sent: null });
    calls.length = 0;
    const withMessage = await call('POST', '/admin/settings/messaging/test', owner.token, { to: '081234567890' });
    expect(withMessage.json().data.sent).toMatchObject({ ok: true });
    expect(calls.find((item) => item.url.endsWith('/send'))!.body).toContain('target=6281234567890');
    sendReply = () => json({ status: false, reason: 'device disconnected' });
    const failed = await call('POST', '/admin/settings/messaging/test', owner.token, { to: '081234567890' });
    expect(failed.json().data.sent).toMatchObject({ ok: false });
    expect((await call('GET', '/admin/settings/messaging', owner.token)).json().data.last_test).toMatchObject({ ok: false });
    sendReply = () => json({ status: true });
    expect((await call('POST', '/admin/settings/messaging/test', owner.token, { to: '12345' })).statusCode).toBe(400);
    expect((await call('POST', '/admin/settings/messaging/test', ops.token, {})).statusCode).toBe(403);
  });

  it('shows what the server is connected to, without any secret', async () => {
    const response = await call('GET', '/admin/system/status', owner.token);
    expect(response.statusCode).toBe(200);
    const data = response.json().data;
    expect(data.database).toMatchObject({ ok: true });
    expect(data.database.size_bytes).toBeGreaterThan(0);
    expect(data.storage).toMatchObject({ kind: 'LOCAL', ok: true });
    expect(data.messaging).toMatchObject({ source: 'database' });
    expect(response.body).not.toContain(TOKEN);
    expect(response.body).not.toContain('postgresql://');
    expect((await call('GET', '/admin/system/status', ops.token)).statusCode).toBe(403);
  });

  it('removes the saved token and falls back to the environment', async () => {
    expect((await call('DELETE', '/admin/settings/messaging', plainOwner.token)).statusCode).toBe(403);
    const removed = await call('DELETE', '/admin/settings/messaging', owner.token);
    expect(removed.statusCode).toBe(200);
    expect(removed.json().data).toMatchObject({ token_saved: false, source: 'none' });
    expect((await messaging.sender()).enabled).toBe(false);
    await expect(createAuthService(db, config as never, messaging).requestOtp(uniquePhone(), randomUUID())).rejects.toMatchObject({ code: 'PROVIDER_ERROR' });
  });

  it('reports the Fonnte device state in real time for the OTP gateway, read-only for any Owner/Admin', async () => {
    await db.delete(appSettings).where(eq(appSettings.key, 'messaging'));
    await call('DELETE', '/admin/settings/messaging', owner.token);
    const none = await call('GET', '/admin/settings/messaging/live', plainOwner.token);
    expect(none.statusCode).toBe(200);
    expect(none.json().data).toMatchObject({ state: 'NOT_CONFIGURED', source: 'none' });

    expect((await call('PUT', '/admin/settings/messaging', owner.token, { provider: 'FONNTE', token: TOKEN })).statusCode).toBe(200);
    const connected = await call('GET', '/admin/settings/messaging/live', plainOwner.token);
    expect(connected.json().data).toMatchObject({ state: 'CONNECTED', source: 'database', device_name: 'Cak Ed' });
    expect(connected.body).not.toContain(TOKEN);

    deviceReply = () => json({ status: true, device_status: 'disconnect' });
    expect((await call('PUT', '/admin/settings/messaging', owner.token, { provider: 'FONNTE', token: TOKEN })).statusCode).toBe(200);
    expect((await call('GET', '/admin/settings/messaging/live', plainOwner.token)).json().data.state).toBe('DISCONNECTED');

    deviceReply = () => json({}, 500);
    expect((await call('DELETE', '/admin/settings/messaging', owner.token)).statusCode).toBe(200);
    deviceReply = () => json({ status: true, device: '6281200000009', name: 'Cak Ed', device_status: 'connect' });
    expect((await call('GET', '/admin/settings/messaging/live', ops.token)).statusCode).toBe(403);
  });

  it('lets the Owner switch WhatsApp codes on and off from Settings, overriding the environment flag', async () => {
    await db.delete(appSettings).where(eq(appSettings.key, 'whatsapp_otp'));
    try {
      const start = await call('GET', '/admin/settings/messaging', plainOwner.token);
      expect(start.json().data.whatsapp_otp).toEqual({ enabled: true, source: 'environment' });

      expect((await call('PUT', '/admin/settings/messaging/whatsapp-otp', plainOwner.token, { enabled: false })).statusCode).toBe(403); // needs the elevated session
      expect((await call('PUT', '/admin/settings/messaging/whatsapp-otp', ops.token, { enabled: false })).statusCode).toBe(403);
      const off = await call('PUT', '/admin/settings/messaging/whatsapp-otp', owner.token, { enabled: false });
      expect(off.statusCode).toBe(200);
      expect(off.json().data).toEqual({ enabled: false, source: 'database' });
      expect((await app.inject({ url: '/api/v1/auth/capabilities' })).json().data.whatsapp_otp).toBe(false);
      const frozen = await app.inject({ method: 'POST', url: '/api/v1/auth/otp/request', headers: { 'content-type': 'application/json' }, payload: JSON.stringify({ whatsapp_number: uniquePhone(), purpose: 'LOGIN' }) });
      expect(frozen.statusCode).toBe(503);
      expect(frozen.json().error.code).toBe('WHATSAPP_OTP_FROZEN');

      expect((await call('PUT', '/admin/settings/messaging/whatsapp-otp', owner.token, { enabled: true })).json().data).toEqual({ enabled: true, source: 'database' });
      expect((await app.inject({ url: '/api/v1/auth/capabilities' })).json().data.whatsapp_otp).toBe(true);
      expect((await call('PUT', '/admin/settings/messaging/whatsapp-otp', owner.token, { enabled: 'yes' })).statusCode).toBe(400);
    } finally {
      await db.delete(appSettings).where(eq(appSettings.key, 'whatsapp_otp'));
    }
  });
});
