import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { checkWhatsAppCloudNumber } from '../src/adapters/whatsapp-cloud.js';
import { createDatabase } from '../src/db/client.js';
import { appSettings, otpChallenges } from '../src/db/schema.js';
import { createAuthService } from '../src/modules/auth/service.js';
import { createMessagingSettings } from '../src/modules/settings/messaging.js';
import { authHeader, createActor, prepareDatabase, requireTestDatabase, testConfig, uniquePhone } from './helpers.js';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('WhatsApp Cloud (Meta) number check', () => {
  it('reads a valid number, a rejected token and a provider outage', async () => {
    const valid = await checkWhatsAppCloudNumber('tok', '1234567890', { fetcher: async () => json({ verified_name: 'Cak Ed', display_phone_number: '+15554875829' }) });
    expect(valid).toMatchObject({ valid: true, displayName: 'Cak Ed', displayNumber: '+15554875829' });
    const rejected = await checkWhatsAppCloudNumber('bad', '1234567890', { fetcher: async () => json({ error: { message: 'Invalid OAuth access token' } }, 401) });
    expect(rejected.valid).toBe(false);
    await expect(checkWhatsAppCloudNumber('x', '1', { fetcher: async () => { throw new Error('offline'); } })).rejects.toMatchObject({ code: 'PROVIDER_ERROR' });
  });
});

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Messaging settings: WhatsApp Cloud as a second provider', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-cloud-'));
  const resources = createDatabase(databaseUrl!);
  const db = resources.db;
  const calls: { url: string; auth: string; body: string }[] = [];
  let numberReply: () => Response = () => json({ verified_name: 'Cak Ed Test', display_phone_number: '+15554875829' });
  let sendReply: () => Response = () => json({ messages: [{ id: 'wamid.test' }] });
  let app: Awaited<ReturnType<typeof buildApp>>;
  let messaging: ReturnType<typeof createMessagingSettings>;
  let owner: { token: string };
  const config = { ...testConfig(databaseUrl!, storageDir, 3023) } as Record<string, unknown>;
  delete config.otpProviderUrl; delete config.otpProviderToken;
  const ACCESS_TOKEN = 'CloudToken-' + Date.now().toString(36);
  const PHONE_NUMBER_ID = '112233445566';

  const call = (method: 'GET' | 'PUT' | 'POST' | 'DELETE', url: string, token: string, payload?: unknown) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...authHeader(token), ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });

  beforeAll(async () => {
    await prepareDatabase(db);
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      calls.push({ url: String(url), auth: String((init.headers as Record<string, string>).authorization ?? ''), body: String(init.body ?? '') });
      return String(url).includes('/messages') ? sendReply() : numberReply();
    });
    messaging = createMessagingSettings(db, config as never);
    app = await buildApp(config as never, { messaging });
    owner = await createActor(db, 'OWNER', 'Owner Pesan Cloud', { type: 'GLOBAL' }, { elevated: true });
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

  it('refuses an access token Meta rejects and does not store it', async () => {
    numberReply = () => json({ error: { message: 'Invalid OAuth access token' } }, 401);
    const response = await call('PUT', '/admin/settings/messaging', owner.token, { provider: 'WHATSAPP_CLOUD', access_token: ACCESS_TOKEN, phone_number_id: PHONE_NUMBER_ID });
    expect(response.statusCode).toBe(422);
    expect(response.json().error.code).toBe('TOKEN_REJECTED');
    expect(await db.select().from(appSettings).where(eq(appSettings.key, 'messaging'))).toHaveLength(0);
    numberReply = () => json({ verified_name: 'Cak Ed Test', display_phone_number: '+15554875829' });
  });

  it('saves the access token encrypted, never returns it, and uses it for messages — without touching OTP', async () => {
    const saved = await call('PUT', '/admin/settings/messaging', owner.token, { provider: 'WHATSAPP_CLOUD', access_token: ACCESS_TOKEN, phone_number_id: PHONE_NUMBER_ID });
    expect(saved.statusCode).toBe(200);
    expect(saved.json().data).toMatchObject({ source: 'database', provider: 'WhatsApp Resmi (Meta)', ready: true, token_saved: true, phone_number_id: PHONE_NUMBER_ID, device: { connected: true, name: 'Cak Ed Test' } });
    expect(saved.body).not.toContain(ACCESS_TOKEN);
    const [row] = await db.select().from(appSettings).where(eq(appSettings.key, 'messaging'));
    expect(JSON.stringify(row!.value)).not.toContain(ACCESS_TOKEN);

    const sender = await messaging.sender();
    expect(sender.enabled).toBe(true);
    calls.length = 0;
    await sender.sendText('+6281234567890', 'halo');
    expect(calls[0]!.url).toContain(PHONE_NUMBER_ID + '/messages');
    expect(calls[0]!.auth).toBe('Bearer ' + ACCESS_TOKEN);
    expect(JSON.parse(calls[0]!.body)).toMatchObject({ to: '6281234567890', type: 'text' });

    // Customer OTP stays Fonnte/environment-only — a WhatsApp Cloud row saved for notifications must not enable it.
    expect(await messaging.otpConfig()).not.toMatchObject({ otpProvider: 'fonnte' });
    const phone = uniquePhone();
    await expect(createAuthService(db, config as never, messaging).requestOtp(phone, randomUUID())).rejects.toMatchObject({ code: 'PROVIDER_ERROR' });
    expect(await db.select().from(otpChallenges).where(eq(otpChallenges.whatsappNumber, phone))).toHaveLength(0);
  });

  it('tests the connection and one message, recording the outcome', async () => {
    const check = await call('POST', '/admin/settings/messaging/test', owner.token, {});
    expect(check.json().data).toMatchObject({ valid: true, connected: true, provider: 'WHATSAPP_CLOUD', sent: null });
    calls.length = 0;
    const withMessage = await call('POST', '/admin/settings/messaging/test', owner.token, { to: '081234567890' });
    expect(withMessage.json().data.sent).toMatchObject({ ok: true });
    sendReply = () => json({ error: { message: 'Recipient not in allowed list' } }, 400);
    const failed = await call('POST', '/admin/settings/messaging/test', owner.token, { to: '081234567890' });
    expect(failed.json().data.sent).toMatchObject({ ok: false });
    expect((await call('GET', '/admin/settings/messaging', owner.token)).json().data.last_test).toMatchObject({ ok: false });
    sendReply = () => json({ messages: [{ id: 'wamid.test' }] });
  });

  it('removes the saved config and falls back to disabled', async () => {
    const removed = await call('DELETE', '/admin/settings/messaging', owner.token);
    expect(removed.statusCode).toBe(200);
    expect(removed.json().data).toMatchObject({ token_saved: false, source: 'none' });
    expect((await messaging.sender()).enabled).toBe(false);
  });
});
