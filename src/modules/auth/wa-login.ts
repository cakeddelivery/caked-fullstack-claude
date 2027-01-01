import { randomBytes, randomInt } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, count, eq, gt, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Config } from '../../config/env.js';
import type { Database } from '../../db/client.js';
import { waLoginChallenges } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { originForPortal, portalKindOf } from '../../shared/portal-host.js';
import { hashToken, normalizeWhatsapp } from '../../shared/security.js';
import { enqueueMessage } from '../notifications/outbox.js';
import { hasActivePush } from '../push/service.js';
import { hintCookie, readCookie, refreshCookie, waLoginCookie, WA_LOGIN_COOKIE } from './cookies.js';
import type { createAuthService, Principal } from './service.js';
import type { WaLoginSettings } from './wa-login-settings.js';

export const WA_LOGIN_TTL_MS = 5 * 60_000;
/** Only keeps the table small: nothing is sent, and one mobile-carrier address can stand for hundreds of customers. */
const PER_IP_HOUR = 300;
const MAX_REJECTED = 5;
/** No 0/O, 1/I/L: people sometimes type the code over by hand. */
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

type Portal = 'app' | 'merchant';
type AuthService = ReturnType<typeof createAuthService>;
export type WaSignup = { name: string; address: string; region_name: string };

const TITLE: Record<Portal, string> = { app: 'MASUK CAK ED', merchant: 'MASUK MERCHANT CAK ED' };
const WARNING = 'Jangan kirim pesan ini bila diminta orang lain.';

/** The whole message the person sends. It says what it does, and the server insists on that text: a swindler cannot hand out the bare code. */
export const waLoginText = (portal: Portal, code: string, host: string): string =>
  TITLE[portal] + ' ' + code + '\nSaya sendiri yang membuka ' + host + (portal === 'merchant' ? ' untuk masuk ke akun toko saya. ' : '. ') + WARNING;

const plain = (text: string): string => text.toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
const CODE = new RegExp('CAK ED ([' + ALPHABET + ']{4}) ?([' + ALPHABET + ']{4})(?: |$)');

/** What a received text asks for: the code, and whether the sentences around it were left alone. */
export function readWaLoginText(text: string): { code: string; portal: Portal | null } | null {
  const message = plain(text);
  const found = CODE.exec(message);
  if (!found) return null;
  const intact = message.includes(plain(WARNING));
  return { code: found[1]! + '-' + found[2]!, portal: !intact ? null : message.startsWith(TITLE.merchant) ? 'merchant' : message.startsWith(TITLE.app) ? 'app' : null };
}

const newCode = (): string => {
  const part = () => Array.from({ length: 4 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
  return part() + '-' + part();
};

export type WaLoginStatus = 'WAITING' | 'OTHER_NUMBER' | 'TEXT_CHANGED' | 'READY' | 'EXPIRED';

/**
 * Reversed WhatsApp sign-in: a page asks for a code, the person sends it from the number they typed, Fonnte hands the message to our
 * webhook, and the page that asked (and only that browser, by an httpOnly cookie) is let in. Nothing is ever sent from our number.
 */
export function createWaLoginService(db: Database, config: Config, auth: AuthService, settings: WaLoginSettings) {
  const hash = (kind: 'code' | 'browser' | 'ip', value: string) => hashToken('wa-login-' + kind + ':' + value, config.tokenSecret);

  async function own(id: string, browser: string | null) {
    if (!browser) return null;
    const [row] = await db.select().from(waLoginChallenges).where(and(eq(waLoginChallenges.id, id), eq(waLoginChallenges.browserHash, hash('browser', browser)), isNull(waLoginChallenges.consumedAt), gt(waLoginChallenges.expiresAt, new Date())));
    return row ?? null;
  }

  return {
    async start(input: { portal: Portal; phone: string; signup: WaSignup | null; host: string; ip: string; browser: string | null }, requestId: string) {
      const receiver = await settings.receiver();
      if (!receiver || !(await settings.available())) throw new AppError(503, 'WHATSAPP_LOGIN_UNAVAILABLE', 'Masuk dengan WhatsApp sedang tidak tersedia. Coba lagi nanti.');
      const ipHash = hash('ip', input.ip);
      const [recent] = await db.select({ total: count() }).from(waLoginChallenges).where(and(eq(waLoginChallenges.ipHash, ipHash), gt(waLoginChallenges.issuedAt, new Date(Date.now() - 60 * 60_000))));
      if ((recent?.total ?? 0) >= PER_IP_HOUR && config.nodeEnv !== 'test') throw new AppError(429, 'RATE_LIMITED', 'Terlalu banyak permintaan kode dari jaringan ini. Coba lagi nanti.');
      // One secret per browser, so a second tab does not shut out the first.
      const browser = input.browser && /^[A-Za-z0-9_-]{43}$/.test(input.browser) ? input.browser : randomBytes(32).toString('base64url');
      const code = newCode();
      const expiresAt = new Date(Date.now() + WA_LOGIN_TTL_MS);
      const [row] = await db.insert(waLoginChallenges).values({ portal: input.portal, whatsappNumber: input.phone, codeHash: hash('code', code), browserHash: hash('browser', browser), ipHash, signup: input.signup, expiresAt }).returning({ id: waLoginChallenges.id });
      await writeAudit(db, { correlationId: requestId, actorId: null, action: 'wa_login.requested', entityType: 'wa_login_challenge', entityId: row!.id, after: { portal: input.portal } });
      const text = waLoginText(input.portal, code, input.host);
      return { browser, data: { challenge_id: row!.id, expires_at: expiresAt, text, receiver, whatsapp_url: 'https://wa.me/' + receiver.slice(1) + '?text=' + encodeURIComponent(text) } };
    },

    async status(id: string, browser: string | null, opened: boolean): Promise<WaLoginStatus> {
      const row = await own(id, browser);
      if (!row) return 'EXPIRED';
      if (opened && !row.openedAt) await db.update(waLoginChallenges).set({ openedAt: new Date() }).where(eq(waLoginChallenges.id, id));
      if (row.verifiedAt) return 'READY';
      if (row.rejectedCount >= MAX_REJECTED) return 'EXPIRED';
      return (row.issue as 'OTHER_NUMBER' | 'TEXT_CHANGED' | null) ?? 'WAITING';
    },

    async complete(id: string, browser: string | null, device: { name: string; platform: string }, requestId: string) {
      const row = await own(id, browser);
      if (!row?.verifiedAt) throw new AppError(422, 'WA_LOGIN_NOT_READY', 'Pesan WhatsApp belum diterima atau kodenya sudah habis. Buat kode baru.');
      const proof = { waLogin: id, browserHash: row.browserHash };
      const signup = row.signup as WaSignup | null;
      if (row.portal === 'app' && signup) return auth.completeCustomerSignup(null, row.whatsappNumber, signup.name, proof, device, requestId, { address: signup.address, regionName: signup.region_name });
      if (row.portal === 'app') return auth.verifyOtp(proof, device, requestId, undefined, [], null, true);
      const signedIn = await auth.verifyOtp(proof, device, requestId, undefined, ['MERCHANT'], ['MERCHANT']);
      // Someone talked into sending a code would otherwise never know: their own phone says so at once (push in the app, never WhatsApp).
      if (await hasActivePush(db, 'USER', signedIn.user_id)) {
        await enqueueMessage(db, { kind: 'MERCHANT_WA_LOGIN', recipient: 'user:' + signedIn.user_id, channel: 'PUSH', dedupeKey: 'merchant-wa-login:' + id, entityType: 'user', entityId: signedIn.user_id, ttlHours: 24,
          body: JSON.stringify({ title: 'Akun Toko Baru Saja Dimasuki', body: 'Lewat WhatsApp dari ' + (KNOWN_DEVICE.test(device.name) ? device.name : 'perangkat lain') + '. Bukan Anda? Keluarkan perangkat itu di Profil, lalu hubungi Cak Ed.', url: (originForPortal(config, 'merchant') ?? '') + '/', tag: 'wa-login' }) });
      }
      return signedIn;
    },

    /** One message from Fonnte. Anything that is not a sign-in text is forgotten: not stored, not logged. */
    async receive(body: Record<string, unknown>, requestId: string): Promise<void> {
      const text = (key: string) => (typeof body[key] === 'string' || typeof body[key] === 'number' ? String(body[key]).slice(0, 2000) : '');
      const sender = text('sender');
      const phone = /^[+0-9][0-9\s-]{7,}$/.test(sender) ? normalizeWhatsapp(sender) : null;
      const device = text('device');
      if (device && normalizeWhatsapp(device) !== await settings.receiver()) return;
      await settings.markReceived(phone);
      const read = readWaLoginText(text('message'));
      // A code that passed through a group was seen by others, and the "sender" there is the group.
      if (!read || text('member') || !phone) return;
      await db.transaction(async (tx) => {
        const [row] = await tx.select().from(waLoginChallenges).where(eq(waLoginChallenges.codeHash, hash('code', read.code))).for('update');
        if (!row || row.verifiedAt || row.consumedAt || row.expiresAt <= new Date() || row.rejectedCount >= MAX_REJECTED) return;
        // Once the message is in, the page gets a fresh five minutes: people linger in WhatsApp before they come back.
        const issue = row.whatsappNumber !== phone ? 'OTHER_NUMBER' : read.portal !== row.portal ? 'TEXT_CHANGED' : null;
        await tx.update(waLoginChallenges).set(issue ? { issue, rejectedCount: sql`${waLoginChallenges.rejectedCount} + 1` } : { verifiedAt: new Date(), issue: null, expiresAt: new Date(Date.now() + WA_LOGIN_TTL_MS) }).where(eq(waLoginChallenges.id, row.id));
        await writeAudit(tx, { correlationId: requestId, actorId: null, action: issue ? 'wa_login.rejected' : 'wa_login.verified', entityType: 'wa_login_challenge', entityId: row.id, after: { portal: row.portal, issue } });
      });
    },
  };
}
export type WaLoginService = ReturnType<typeof createWaLoginService>;

/** The browser names itself, so only the names our own page uses reach the owner's phone: a swindler must not write half of the warning. */
const KNOWN_DEVICE = /^(Chrome|Edge|Firefox|Safari|Samsung Internet|Browser) (Android|iPhone|Windows|Mac|Web)$/;

type Authenticate = (request: FastifyRequest) => Promise<Principal>;

export function registerWaLoginRoutes(app: FastifyInstance, service: WaLoginService, settings: WaLoginSettings, auth: AuthService, config: Config, authenticate: Authenticate): void {
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  const perAddress = (max: number) => ({ config: { rateLimit: { max, timeWindow: '1 minute', keyGenerator: (request: FastifyRequest) => request.ip } } });
  const secure = config.nodeEnv === 'production';
  const phone = z.string().min(8).max(30).transform(normalizeWhatsapp).pipe(z.string().regex(/^\+[1-9]\d{7,14}$/));
  const startSchema = z.object({ whatsapp_number: phone, signup: z.object({ name: z.string().trim().min(1).max(120), address: z.string().trim().min(3).max(300), region_name: z.string().trim().min(1).max(120) }).strict().optional() }).strict();
  const checkSchema = z.object({ challenge_id: z.string().uuid(), opened: z.boolean().optional() }).strict();
  const completeSchema = z.object({ challenge_id: z.string().uuid(), device: z.object({ name: z.string().trim().min(1).max(100), platform: z.string().trim().min(1).max(30) }).strict() }).strict();
  const browserOf = (request: FastifyRequest) => readCookie(request.headers.cookie, WA_LOGIN_COOKIE);
  const portalOf = (request: FastifyRequest): Portal => {
    const kind = portalKindOf(config, request.headers.host);
    if (kind === 'admin' || kind === 'driver') throw new AppError(403, 'PORTAL_NOT_ALLOWED', 'Portal ini memakai Google atau username.');
    return kind === 'merchant' ? 'merchant' : 'app';
  };

  app.post('/api/v1/auth/wa-login/start', perAddress(30), async (request, reply) => {
    const portal = portalOf(request);
    const input = startSchema.parse(request.body);
    if (portal === 'app') {
      const known = await auth.phoneHasAccount(input.whatsapp_number);
      if (!known && !input.signup) return envelope(request, { registered: false });
      if (known && input.signup) throw new AppError(409, 'IDENTITY_VERIFICATION_REQUIRED', 'Nomor WhatsApp ini sudah terdaftar. Silakan masuk.');
    } else if (input.signup) throw new AppError(400, 'VALIDATION_ERROR', 'Input tidak valid.');
    const host = new URL(originForPortal(config, portal) ?? config.allowedOrigin).host;
    const { browser, data } = await service.start({ portal, phone: input.whatsapp_number, signup: input.signup ?? null, host, ip: request.ip, browser: browserOf(request) }, request.id);
    return reply.code(201).header('set-cookie', waLoginCookie(browser, secure)).send(envelope(request, { registered: true, ...data }));
  });
  // Asked every few seconds while the person is in WhatsApp; many phones share one mobile-carrier address.
  app.post('/api/v1/auth/wa-login/check', perAddress(300), async (request) => {
    const input = checkSchema.parse(request.body);
    return envelope(request, { status: await service.status(input.challenge_id, browserOf(request), input.opened ?? false) });
  });
  app.post('/api/v1/auth/wa-login/complete', perAddress(30), async (request, reply) => {
    portalOf(request);
    const input = completeSchema.parse(request.body);
    const { refresh, ...data } = await service.complete(input.challenge_id, browserOf(request), input.device, request.id);
    if (refresh) reply.header('set-cookie', [refreshCookie(refresh.token, refresh.max_age_seconds, secure), hintCookie(refresh.max_age_seconds, secure)]);
    return envelope(request, data);
  });

  // Fonnte signs nothing, so the address itself carries the secret. It is never written to our log (routes are logged by pattern) nor to Caddy's (log_skip).
  void app.register(async (hooks) => {
    hooks.removeAllContentTypeParsers();
    hooks.addContentTypeParser('*', { parseAs: 'string', bodyLimit: 262_144 }, (_request, raw, done) => {
      const text = String(raw);
      try { done(null, JSON.parse(text)); } catch { done(null, Object.fromEntries(new URLSearchParams(text))); }
    });
    const limits = { bodyLimit: 262_144, ...perAddress(1200) };
    const secretOf = async (request: FastifyRequest) => {
      const { secret } = request.params as { secret: string };
      if (secret.length > 100 || !(await settings.webhookSecretMatches(secret))) throw new AppError(404, 'NOT_FOUND', 'Endpoint tidak ditemukan.');
    };
    hooks.get('/api/v1/webhooks/fonnte/:secret', limits, async (request) => { await secretOf(request); return { status: true }; });
    hooks.post('/api/v1/webhooks/fonnte/:secret', limits, async (request) => {
      await secretOf(request);
      const body = request.body;
      if (body && typeof body === 'object' && !Array.isArray(body)) await service.receive(body as Record<string, unknown>, request.id);
      return { status: true };
    });
  });

  const limit = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } };
  const base = '/api/v1/admin/settings/whatsapp-login';
  app.get(base, async (request) => envelope(request, await settings.status(await authenticate(request))));
  app.put(base, limit, async (request) => envelope(request, await settings.connect(await authenticate(request), z.object({ token: z.string().trim().min(8).max(200).regex(/^\S+$/).nullable().optional() }).strict().parse(request.body), request.id)));
  app.post(base + '/rotate', limit, async (request) => { const principal = await authenticate(request); z.object({}).strict().parse(request.body ?? {}); return envelope(request, await settings.rotate(principal, request.id)); });
  app.put(base + '/enabled', limit, async (request) => envelope(request, await settings.setEnabled(await authenticate(request), z.object({ enabled: z.boolean() }).strict().parse(request.body).enabled, request.id)));
}
