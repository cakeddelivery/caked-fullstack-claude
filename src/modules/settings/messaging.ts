import type { FastifyInstance, FastifyRequest } from 'fastify';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { checkFonnteDevice, createFonnteSender, disabledSender, MessageError, type DeviceCheck, type MessageSender } from '../../adapters/messaging.js';
import { checkWhatsAppCloudNumber, createWhatsAppCloudSender, type CloudNumberCheck } from '../../adapters/whatsapp-cloud.js';
import { otpProviderReady } from '../../adapters/otp-provider.js';
import { whatsappOtpAllowed, type Config } from '../../config/env.js';
import type { Database } from '../../db/client.js';
import { appSettings } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { openValue, sealValue } from '../../shared/security.js';
import type { Principal } from '../auth/service.js';
import { authorize } from '../rbac/policy.js';

const KEY = 'messaging';
const OTP_SWITCH_KEY = 'whatsapp_otp';
const PURPOSE = 'fonnte-token';
const PURPOSE_CLOUD = 'whatsapp-cloud-token';
const CACHE_MS = 10_000;
const LIVE_CACHE_MS = 8_000;

type Checked = { at: string; connected: boolean; name: string | null; number: string | null } | null;
export type LiveStatus = {
  /** CONNECTED = Fonnte accepts the token and the WhatsApp device is linked, so OTP codes can be delivered. */
  state: 'CONNECTED' | 'DISCONNECTED' | 'TOKEN_REJECTED' | 'UNREACHABLE' | 'NOT_CONFIGURED';
  source: 'database' | 'environment' | 'none';
  device_name: string | null; device_number: string | null; message: string; checked_at: string;
  /** Package, remaining quota and expiry reported by Fonnte (null fields when it does not say). */
  subscription?: { package: string | null; quota: number | null; expires_on: string | null } | null;
};
type LastTest = { at: string; ok: boolean; message: string } | null;
type Stored =
  | { provider: 'FONNTE'; token_sealed: string; checked: Checked; last_test: LastTest }
  | { provider: 'WHATSAPP_CLOUD'; access_token_sealed: string; phone_number_id: string; checked: Checked; last_test: LastTest };

// Second notification provider (Meta Cloud API) alongside Fonnte — for invoice/top-up/claim/profile-change messages
// only. Never touches OTP delivery to customers, which stays Fonnte/environment-only (see `otpConfig()` below).
const fonnteInputSchema = z.object({ provider: z.literal('FONNTE'), token: z.string().trim().min(8).max(200).regex(/^\S+$/, 'Token tidak boleh mengandung spasi') }).strict();
const cloudInputSchema = z.object({ provider: z.literal('WHATSAPP_CLOUD'), access_token: z.string().trim().min(8).max(500).regex(/^\S+$/, 'Access Token tidak boleh mengandung spasi'), phone_number_id: z.string().trim().regex(/^\d{5,20}$/, 'Phone Number ID hanya berisi angka') }).strict();
const tokenSchema = z.discriminatedUnion('provider', [fonnteInputSchema, cloudInputSchema]);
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
  let liveCache: { at: number; value: LiveStatus } | null = null;
  let switchCache: { at: number; enabled: boolean | null } | null = null;
  let delivers: { at: number; ok: boolean } | null = null;
  let asking: Promise<void> | null = null;
  const forget = () => { cache = null; liveCache = null; switchCache = null; delivers = null; };

  /** The Owner's on/off choice for WhatsApp codes, saved in Settings; null = never chosen, so the environment flag decides. */
  async function savedOtpSwitch(): Promise<boolean | null> {
    if (switchCache && Date.now() - switchCache.at < CACHE_MS) return switchCache.enabled;
    const [row] = await db.select().from(appSettings).where(eq(appSettings.key, OTP_SWITCH_KEY));
    const value = row?.value as { enabled?: unknown } | undefined;
    switchCache = { at: Date.now(), enabled: typeof value?.enabled === 'boolean' ? value.enabled : null };
    return switchCache.enabled;
  }
  async function otpSwitchState(): Promise<{ enabled: boolean; source: 'database' | 'environment' }> {
    const saved = await savedOtpSwitch();
    return saved === null ? { enabled: whatsappOtpAllowed(config), source: 'environment' } : { enabled: saved, source: 'database' };
  }

  /** OTP delivery to customers stays Fonnte/environment-only — a stored WHATSAPP_CLOUD row (notifications only) never affects this. */
  async function effectiveOtp(): Promise<{ source: 'database' | 'environment' | 'none'; token: string | undefined }> {
    const stored = await load();
    const token = stored?.provider === 'FONNTE' ? openValue(stored.token_sealed, config.tokenSecret, PURPOSE) : null;
    if (token) return { source: 'database', token };
    if (config.otpProvider === 'fonnte' && config.fonnteToken) return { source: 'environment', token: config.fonnteToken };
    return { source: otpProviderReady(config) ? 'environment' : 'none', token: undefined };
  }

  type SenderInfo =
    | { source: 'database' | 'environment'; provider: 'FONNTE'; token: string }
    | { source: 'database'; provider: 'WHATSAPP_CLOUD'; accessToken: string; phoneNumberId: string }
    | { source: 'none'; provider: null };
  /** Which provider actually sends notifications (invoice/top-up/claim/profile-change) — separate from OTP above. */
  async function effectiveSender(): Promise<SenderInfo> {
    const stored = await load();
    if (stored?.provider === 'FONNTE') {
      const token = openValue(stored.token_sealed, config.tokenSecret, PURPOSE);
      if (token) return { source: 'database', provider: 'FONNTE', token };
    }
    if (stored?.provider === 'WHATSAPP_CLOUD') {
      const accessToken = openValue(stored.access_token_sealed, config.tokenSecret, PURPOSE_CLOUD);
      if (accessToken) return { source: 'database', provider: 'WHATSAPP_CLOUD', accessToken, phoneNumberId: stored.phone_number_id };
    }
    if (config.otpProvider === 'fonnte' && config.fonnteToken) return { source: 'environment', provider: 'FONNTE', token: config.fonnteToken };
    return { source: 'none', provider: null };
  }

  const senderFrom = (info: SenderInfo): MessageSender => {
    if (info.provider === 'FONNTE') return createFonnteSender({ token: info.token, ...(options.fetcher ? { fetcher: options.fetcher } : {}) });
    if (info.provider === 'WHATSAPP_CLOUD') return createWhatsAppCloudSender({ accessToken: info.accessToken, phoneNumberId: info.phoneNumberId, ...(options.fetcher ? { fetcher: options.fetcher } : {}) });
    return disabledSender;
  };
  async function liveStatus(): Promise<LiveStatus> {
    if (liveCache && Date.now() - liveCache.at < LIVE_CACHE_MS) return liveCache.value;
    const current = await effectiveOtp();
    const checkedAt = new Date().toISOString();
    let value: LiveStatus;
    if (!current.token) value = { state: 'NOT_CONFIGURED', source: 'none', device_name: null, device_number: null, message: 'Token Fonnte belum diisi, kode OTP tidak bisa terkirim.', checked_at: checkedAt };
    else {
      try {
        const device = await checkFonnteDevice(current.token, fetcherOption);
        value = { state: !device.valid ? 'TOKEN_REJECTED' : device.connected ? 'CONNECTED' : 'DISCONNECTED', source: current.source === 'database' ? 'database' : 'environment', device_name: device.name, device_number: device.number, message: device.message, checked_at: checkedAt, subscription: device.subscription ?? null };
      } catch (error) {
        value = { state: 'UNREACHABLE', source: current.source === 'database' ? 'database' : 'environment', device_name: null, device_number: null, message: error instanceof Error ? error.message : 'Fonnte tidak dapat dihubungi.', checked_at: checkedAt };
      }
    }
    liveCache = { at: Date.now(), value };
    return value;
  }

  const admin = (principal: Principal, elevated: boolean) => authorize(db, principal.userId, principal.sessionId, 'masterdata.manage', elevated);

  async function view() {
    const stored = await load();
    const current = await effectiveSender();
    return {
      source: current.source,
      provider: current.provider === 'FONNTE' ? 'Fonnte' : current.provider === 'WHATSAPP_CLOUD' ? 'WhatsApp Resmi (Meta)' : null,
      ready: current.provider !== null,
      token_saved: Boolean(stored),
      environment_token: config.otpProvider === 'fonnte' && Boolean(config.fonnteToken),
      device: stored?.checked ?? null,
      last_test: stored?.last_test ?? null,
      phone_number_id: stored?.provider === 'WHATSAPP_CLOUD' ? stored.phone_number_id : null,
      whatsapp_otp: await otpSwitchState(),
    };
  }
  async function keep(stored: Stored, actorId: string) {
    await db.insert(appSettings).values({ key: KEY, value: stored, updatedBy: actorId }).onConflictDoUpdate({ target: appSettings.key, set: { value: stored, updatedBy: actorId, updatedAt: new Date() } });
    forget();
  }
  const fetcherOption = options.fetcher ? { fetcher: options.fetcher } : {};

  return {
    /** Read by the OTP flows at send time: environment config with the database token laid over it. Never sees WHATSAPP_CLOUD. */
    async otpConfig(): Promise<Config> {
      const current = await effectiveOtp();
      return current.source === 'database' && current.token ? { ...config, otpProvider: 'fonnte', fonnteToken: current.token } : config;
    },
    async sender(): Promise<MessageSender> {
      return senderFrom(await effectiveSender());
    },

    /** Real-time health of the Fonnte device that delivers OTP codes (asks Fonnte itself, never a stored result). Read-only, so no step-up; cached a few seconds so a polling admin screen cannot hammer Fonnte. */
    async live(principal: Principal): Promise<LiveStatus> {
      await admin(principal, false);
      return liveStatus();
    },
    /** Same check without a signed-in user, for the monitoring alert scheduler. */
    async systemLive(): Promise<LiveStatus> { return liveStatus(); },

    /** Whether WhatsApp codes may be requested/verified right now: the Owner's saved choice wins over the environment flag. */
    async whatsappOtpAllowed(): Promise<boolean> {
      return (await otpSwitchState()).enabled;
    },
    /** False when Fonnte says the sending number is cut off, so the sign-in page stops offering a code that cannot arrive. Answers from memory; only the first reader waits, and briefly. */
    async otpDelivers(): Promise<boolean> {
      if (!(await effectiveOtp()).token) return true;
      if (!delivers || Date.now() - delivers.at >= 30_000) {
        asking ??= liveStatus().then((status) => { delivers = { at: Date.now(), ok: status.state !== 'DISCONNECTED' && status.state !== 'TOKEN_REJECTED' }; }, () => undefined).finally(() => { asking = null; });
        if (!delivers) {
          let timer: NodeJS.Timeout | undefined;
          await Promise.race([asking, new Promise<void>((resolve) => { timer = setTimeout(resolve, 1_500); })]);
          clearTimeout(timer);
        }
      }
      return delivers?.ok ?? true;
    },
    /** Turns WhatsApp codes (customer sign-up, portal login) on or off from Settings, no restart or server file edit needed. */
    async setWhatsappOtp(principal: Principal, enabled: boolean, requestId: string) {
      const actor = await admin(principal, true);
      const before = await otpSwitchState();
      await db.insert(appSettings).values({ key: OTP_SWITCH_KEY, value: { enabled }, updatedBy: actor.user.id }).onConflictDoUpdate({ target: appSettings.key, set: { value: { enabled }, updatedBy: actor.user.id, updatedAt: new Date() } });
      forget();
      await writeAudit(db, { correlationId: requestId, actorId: actor.user.id, action: 'settings.whatsapp_otp.updated', entityType: 'app_setting', entityId: null, before: { enabled: before.enabled, source: before.source }, after: { enabled } });
      return otpSwitchState();
    },

    async status(principal: Principal) {
      await admin(principal, false);
      return view();
    },

    /** Saves a new provider config after it's verified live. The secret is stored encrypted and never returned. */
    async save(principal: Principal, input: z.infer<typeof tokenSchema>, requestId: string) {
      const actor = await admin(principal, true);
      const before = await load();
      if (input.provider === 'FONNTE') {
        let device: DeviceCheck;
        try { device = await checkFonnteDevice(input.token, fetcherOption); }
        catch (error) { throw new AppError(502, 'PROVIDER_ERROR', error instanceof Error ? error.message : 'Fonnte tidak dapat dihubungi.'); }
        if (!device.valid) throw new AppError(422, 'TOKEN_REJECTED', device.message);
        await keep({ provider: 'FONNTE', token_sealed: sealValue(input.token, config.tokenSecret, PURPOSE), checked: { at: new Date().toISOString(), connected: device.connected, name: device.name, number: device.number }, last_test: null }, actor.user.id);
        await writeAudit(db, { correlationId: requestId, actorId: actor.user.id, action: 'settings.messaging.updated', entityType: 'app_setting', entityId: null, before: { token_saved: Boolean(before) }, after: { provider: 'FONNTE', token_saved: true, connected: device.connected } });
        return { ...(await view()), message: device.message };
      }
      let check: CloudNumberCheck;
      try { check = await checkWhatsAppCloudNumber(input.access_token, input.phone_number_id, fetcherOption); }
      catch (error) { throw new AppError(502, 'PROVIDER_ERROR', error instanceof Error ? error.message : 'WhatsApp resmi tidak dapat dihubungi.'); }
      if (!check.valid) throw new AppError(422, 'TOKEN_REJECTED', check.message);
      await keep({ provider: 'WHATSAPP_CLOUD', access_token_sealed: sealValue(input.access_token, config.tokenSecret, PURPOSE_CLOUD), phone_number_id: input.phone_number_id, checked: { at: new Date().toISOString(), connected: true, name: check.displayName, number: check.displayNumber }, last_test: null }, actor.user.id);
      await writeAudit(db, { correlationId: requestId, actorId: actor.user.id, action: 'settings.messaging.updated', entityType: 'app_setting', entityId: null, before: { token_saved: Boolean(before) }, after: { provider: 'WHATSAPP_CLOUD', token_saved: true } });
      return { ...(await view()), message: check.message };
    },

    /** Removes the saved provider config; the server falls back to the environment settings (Fonnte-only). */
    async remove(principal: Principal, requestId: string) {
      const actor = await admin(principal, true);
      const before = await load();
      await db.delete(appSettings).where(eq(appSettings.key, KEY));
      forget();
      await writeAudit(db, { correlationId: requestId, actorId: actor.user.id, action: 'settings.messaging.removed', entityType: 'app_setting', entityId: null, before: { provider: before?.provider ?? null } });
      return view();
    },

    /** Re-checks the saved provider and optionally sends one message to prove the whole path works. */
    async test(principal: Principal, input: z.infer<typeof testSchema> | null, requestId: string) {
      const actor = await admin(principal, true);
      const stored = await load();
      if (!stored) throw new AppError(422, 'NOT_CONFIGURED', 'Belum ada provider WhatsApp yang dikonfigurasi. Simpan pengaturan terlebih dahulu.');
      let result: { valid: boolean; connected: boolean; name: string | null; number: string | null; message: string };
      let sendTo: ((to: string) => Promise<void>) | null = null;
      if (stored.provider === 'FONNTE') {
        const token = openValue(stored.token_sealed, config.tokenSecret, PURPOSE);
        if (!token) throw new AppError(422, 'NOT_CONFIGURED', 'Token Fonnte tidak terbaca. Simpan ulang.');
        let device: DeviceCheck;
        try { device = await checkFonnteDevice(token, fetcherOption); }
        catch (error) { throw new AppError(502, 'PROVIDER_ERROR', error instanceof Error ? error.message : 'Fonnte tidak dapat dihubungi.'); }
        result = { valid: device.valid, connected: device.connected, name: device.name, number: device.number, message: device.message };
        if (device.valid) sendTo = (to) => createFonnteSender({ token, ...fetcherOption }).sendText(to, 'Tes koneksi Cak Ed: pesan ini menandakan WhatsApp gateway sudah tersambung.');
      } else {
        const accessToken = openValue(stored.access_token_sealed, config.tokenSecret, PURPOSE_CLOUD);
        if (!accessToken) throw new AppError(422, 'NOT_CONFIGURED', 'Access Token WhatsApp resmi tidak terbaca. Simpan ulang.');
        let check: CloudNumberCheck;
        try { check = await checkWhatsAppCloudNumber(accessToken, stored.phone_number_id, fetcherOption); }
        catch (error) { throw new AppError(502, 'PROVIDER_ERROR', error instanceof Error ? error.message : 'WhatsApp resmi tidak dapat dihubungi.'); }
        result = { valid: check.valid, connected: check.valid, name: check.displayName, number: check.displayNumber, message: check.message };
        if (check.valid) sendTo = (to) => createWhatsAppCloudSender({ accessToken, phoneNumberId: stored.phone_number_id, ...fetcherOption }).sendText(to, 'Tes koneksi Cak Ed: pesan ini menandakan WhatsApp gateway sudah tersambung.');
      }
      let sent: { ok: boolean; message: string } | null = null;
      if (result.valid && input && sendTo) {
        try { await sendTo(toE164(input.to)); sent = { ok: true, message: 'Pesan tes terkirim.' }; }
        catch (error) { sent = { ok: false, message: error instanceof MessageError ? error.message : 'Pesan tes gagal dikirim.' }; }
      }
      await keep({ ...stored, checked: { at: new Date().toISOString(), connected: result.connected, name: result.name, number: result.number }, last_test: sent ? { at: new Date().toISOString(), ok: sent.ok, message: sent.message } : stored.last_test } as Stored, actor.user.id);
      await writeAudit(db, { correlationId: requestId, actorId: actor.user.id, action: 'settings.messaging.tested', entityType: 'app_setting', entityId: null, after: { provider: stored.provider, valid: result.valid, connected: result.connected, message_sent: sent?.ok ?? null } });
      return { valid: result.valid, connected: result.connected, device_name: result.name, device_number: result.number, message: result.message, sent, source: 'database' as const, provider: stored.provider };
    },
  };
}

export type MessagingSettings = ReturnType<typeof createMessagingSettings>;

type Authenticate = (request: FastifyRequest) => Promise<Principal>;

export function registerMessagingRoutes(app: FastifyInstance, settings: MessagingSettings, authenticate: Authenticate) {
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  const limit = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } };
  app.get('/api/v1/admin/settings/messaging', async (request) => envelope(request, await settings.status(await authenticate(request))));
  app.get('/api/v1/admin/settings/messaging/live', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (request) => envelope(request, await settings.live(await authenticate(request))));
  app.put('/api/v1/admin/settings/messaging/whatsapp-otp', limit, async (request) => envelope(request, await settings.setWhatsappOtp(await authenticate(request), z.object({ enabled: z.boolean() }).strict().parse(request.body).enabled, request.id)));
  app.put('/api/v1/admin/settings/messaging', limit, async (request) => envelope(request, await settings.save(await authenticate(request), tokenSchema.parse(request.body), request.id)));
  app.delete('/api/v1/admin/settings/messaging', limit, async (request) => envelope(request, await settings.remove(await authenticate(request), request.id)));
  app.post('/api/v1/admin/settings/messaging/test', limit, async (request) => {
    const principal = await authenticate(request);
    const body = z.object({ to: z.string().trim().max(20).optional() }).strict().parse(request.body ?? {});
    return envelope(request, await settings.test(principal, body.to ? testSchema.parse({ to: body.to }) : null, request.id));
  });
}
