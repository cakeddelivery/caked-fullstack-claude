import type { FastifyInstance, FastifyRequest } from 'fastify';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { checkFonnteDevice, createFonnteSender, disabledSender, MessageError, type DeviceCheck, type MessageSender } from '../../adapters/messaging.js';
import { otpProviderReady } from '../../adapters/otp-provider.js';
import type { Config } from '../../config/env.js';
import type { Database } from '../../db/client.js';
import { appSettings } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { openValue, sealValue } from '../../shared/security.js';
import type { Principal } from '../auth/service.js';
import { authorize } from '../rbac/policy.js';

const KEY = 'messaging';
const PURPOSE = 'fonnte-token';
const CACHE_MS = 10_000;

type Stored = { provider: 'FONNTE'; token_sealed: string; checked: { at: string; connected: boolean; name: string | null; number: string | null } | null; last_test: { at: string; ok: boolean; message: string } | null };

const tokenSchema = z.object({ token: z.string().trim().min(8).max(200).regex(/^\S+$/, 'Token tidak boleh mengandung spasi') }).strict();
const testSchema = z.object({ to: z.string().trim().regex(/^(\+62|62|0)8\d{7,12}$/, 'Nomor WhatsApp Indonesia tidak valid') }).strict();

const toE164 = (value: string): string => '+62' + value.replace(/^(\+62|62|0)/, '');

/**
 * Where the WhatsApp gateway credentials come from. A token saved by the Owner in Settings (encrypted in the database)
 * wins over the environment, so the connection can be changed without editing files or restarting the server.
 */
export function createMessagingSettings(db: Database, config: Config, options: { fetcher?: typeof fetch } = {}) {
  let cache: { at: number; stored: Stored | null } | null = null;

  async function load(): Promise<Stored | null> {
    if (cache && Date.now() - cache.at < CACHE_MS) return cache.stored;
    const [row] = await db.select().from(appSettings).where(eq(appSettings.key, KEY));
    cache = { at: Date.now(), stored: (row?.value as Stored | undefined) ?? null };
    return cache.stored;
  }
  const forget = () => { cache = null; };
  const tokenOf = (stored: Stored | null): string | null => (stored ? openValue(stored.token_sealed, config.tokenSecret, PURPOSE) : null);

  async function effective(): Promise<{ source: 'database' | 'environment' | 'none'; provider: 'fonnte' | 'generic' | undefined; token: string | undefined }> {
    const token = tokenOf(await load());
    if (token) return { source: 'database', provider: 'fonnte', token };
    if (config.otpProvider === 'fonnte' && config.fonnteToken) return { source: 'environment', provider: 'fonnte', token: config.fonnteToken };
    return { source: otpProviderReady(config) ? 'environment' : 'none', provider: config.otpProvider, token: undefined };
  }

  const senderFor = (token: string): MessageSender => createFonnteSender({ token, ...(options.fetcher ? { fetcher: options.fetcher } : {}) });
  const admin = (principal: Principal, elevated: boolean) => authorize(db, principal.userId, principal.sessionId, 'masterdata.manage', elevated);

  async function view() {
    const stored = await load();
    const current = await effective();
    return {
      source: current.source,
      provider: current.provider === 'fonnte' ? 'Fonnte' : current.provider === 'generic' ? 'Penyedia OTP kustom' : null,
      ready: current.source !== 'none',
      token_saved: Boolean(stored),
      environment_token: config.otpProvider === 'fonnte' && Boolean(config.fonnteToken),
      device: stored?.checked ?? null,
      last_test: stored?.last_test ?? null,
    };
  }
  async function keep(stored: Stored, actorId: string) {
    await db.insert(appSettings).values({ key: KEY, value: stored, updatedBy: actorId }).onConflictDoUpdate({ target: appSettings.key, set: { value: stored, updatedBy: actorId, updatedAt: new Date() } });
    forget();
  }

  return {
    /** Read by the OTP flows at send time: environment config with the database token laid over it. */
    async otpConfig(): Promise<Config> {
      const current = await effective();
      return current.source === 'database' && current.token ? { ...config, otpProvider: 'fonnte', fonnteToken: current.token } : config;
    },
    async sender(): Promise<MessageSender> {
      const current = await effective();
      return current.provider === 'fonnte' && current.token ? senderFor(current.token) : disabledSender;
    },

    async status(principal: Principal) {
      await admin(principal, false);
      return view();
    },

    /** Saves a new token after Fonnte accepts it. The token is stored encrypted and never returned. */
    async save(principal: Principal, input: z.infer<typeof tokenSchema>, requestId: string) {
      const actor = await admin(principal, true);
      let device: DeviceCheck;
      try { device = await checkFonnteDevice(input.token, options.fetcher ? { fetcher: options.fetcher } : {}); }
      catch (error) { throw new AppError(502, 'PROVIDER_ERROR', error instanceof Error ? error.message : 'Fonnte tidak dapat dihubungi.'); }
      if (!device.valid) throw new AppError(422, 'TOKEN_REJECTED', device.message);
      const before = await load();
      await keep({ provider: 'FONNTE', token_sealed: sealValue(input.token, config.tokenSecret, PURPOSE), checked: { at: new Date().toISOString(), connected: device.connected, name: device.name, number: device.number }, last_test: null }, actor.user.id);
      await writeAudit(db, { correlationId: requestId, actorId: actor.user.id, action: 'settings.messaging.updated', entityType: 'app_setting', entityId: null, before: { token_saved: Boolean(before) }, after: { token_saved: true, connected: device.connected } });
      return { ...(await view()), message: device.message };
    },

    /** Removes the saved token; the server falls back to the environment settings. */
    async remove(principal: Principal, requestId: string) {
      const actor = await admin(principal, true);
      await db.delete(appSettings).where(eq(appSettings.key, KEY));
      forget();
      await writeAudit(db, { correlationId: requestId, actorId: actor.user.id, action: 'settings.messaging.removed', entityType: 'app_setting', entityId: null });
      return view();
    },

    /** Re-checks the device and optionally sends one message to prove the whole path works. */
    async test(principal: Principal, input: z.infer<typeof testSchema> | null, requestId: string) {
      const actor = await admin(principal, true);
      const current = await effective();
      if (current.provider !== 'fonnte' || !current.token) throw new AppError(422, 'NOT_CONFIGURED', 'Fonnte belum dikonfigurasi. Simpan token terlebih dahulu.');
      let device: DeviceCheck;
      try { device = await checkFonnteDevice(current.token, options.fetcher ? { fetcher: options.fetcher } : {}); }
      catch (error) { throw new AppError(502, 'PROVIDER_ERROR', error instanceof Error ? error.message : 'Fonnte tidak dapat dihubungi.'); }
      let sent: { ok: boolean; message: string } | null = null;
      if (device.valid && input) {
        try { await senderFor(current.token).sendText(toE164(input.to), 'Tes koneksi Cak Ed: pesan ini menandakan WhatsApp gateway sudah tersambung.'); sent = { ok: true, message: 'Pesan tes terkirim.' }; }
        catch (error) { sent = { ok: false, message: error instanceof MessageError ? error.message : 'Pesan tes gagal dikirim.' }; }
      }
      const stored = await load();
      if (stored) await keep({ ...stored, checked: { at: new Date().toISOString(), connected: device.connected, name: device.name, number: device.number }, last_test: sent ? { at: new Date().toISOString(), ok: sent.ok, message: sent.message } : stored.last_test }, actor.user.id);
      await writeAudit(db, { correlationId: requestId, actorId: actor.user.id, action: 'settings.messaging.tested', entityType: 'app_setting', entityId: null, after: { valid: device.valid, connected: device.connected, message_sent: sent?.ok ?? null } });
      return { valid: device.valid, connected: device.connected, device_name: device.name, device_number: device.number, message: device.message, sent, source: current.source };
    },
  };
}

export type MessagingSettings = ReturnType<typeof createMessagingSettings>;

type Authenticate = (request: FastifyRequest) => Promise<Principal>;

export function registerMessagingRoutes(app: FastifyInstance, settings: MessagingSettings, authenticate: Authenticate) {
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  const limit = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } };
  app.get('/api/v1/admin/settings/messaging', async (request) => envelope(request, await settings.status(await authenticate(request))));
  app.put('/api/v1/admin/settings/messaging', limit, async (request) => envelope(request, await settings.save(await authenticate(request), tokenSchema.parse(request.body), request.id)));
  app.delete('/api/v1/admin/settings/messaging', limit, async (request) => envelope(request, await settings.remove(await authenticate(request), request.id)));
  app.post('/api/v1/admin/settings/messaging/test', limit, async (request) => {
    const principal = await authenticate(request);
    const body = z.object({ to: z.string().trim().max(20).optional() }).strict().parse(request.body ?? {});
    return envelope(request, await settings.test(principal, body.to ? testSchema.parse({ to: body.to }) : null, request.id));
  });
}
