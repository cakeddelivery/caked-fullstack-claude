import Fastify, { LogController, type FastifyInstance, type FastifyRequest } from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import { sql } from 'drizzle-orm';
import { join } from 'node:path';
import { z, ZodError } from 'zod';
import type { Config } from './config/env.js';
import { createDatabase } from './db/client.js';
import { clearHintCookie, clearRefreshCookie, hintCookie, readCookie, REFRESH_COOKIE, refreshCookie } from './modules/auth/cookies.js';
import { createAuthService } from './modules/auth/service.js';
import { createStepUpService, createSelfStepUpService } from './modules/auth/step-up.js';
import { createGoogleAuthService, registerGoogleAuthRoutes } from './modules/auth/google.js';
import { createLocalStorage, createObjectStorage, createR2Client } from './adapters/storage.js';
import { registerCatalogRoutes } from './modules/catalog/service.js';
import { registerImportRoutes } from './modules/import/routes.js';
import { registerOperationRoutes } from './modules/operations/service.js';
import { createClaudeParser, disabledParser, type OrderParser } from './adapters/order-parser.js';
import { registerParserRoutes } from './modules/orders/parser.js';
import { registerDashboardRoutes } from './modules/dashboard/service.js';
import { registerNotificationRoutes } from './modules/notifications/routes.js';
import { registerSettingsRoutes } from './modules/settings/service.js';
import { createMessagingSettings, registerMessagingRoutes, type MessagingSettings } from './modules/settings/messaging.js';
import { createSystemStatus, registerSystemRoutes } from './modules/settings/system.js';
import { registerInsightRoutes } from './modules/insights/service.js';
import { registerDriverChangeRoutes } from './modules/drivers/changes.js';
import { registerDriverRoutes } from './modules/drivers/routes.js';
import { registerClaimRoutes } from './modules/finance/claims.js';
import { registerFinanceRoutes } from './modules/finance/routes.js';
import { registerMasterRoutes } from './modules/master/routes.js';
import { registerOrderRoutes } from './modules/orders/routes.js';
import { registerPortalRoutes } from './modules/portal/routes.js';
import { registerRbacRoutes } from './modules/rbac/routes.js';
import { AppError } from './shared/errors.js';
import { ProviderError } from './adapters/otp-provider.js';
import { normalizeWhatsapp, requestId } from './shared/security.js';

const phone = z.string().min(8).max(30).transform(normalizeWhatsapp).pipe(z.string().regex(/^\+[1-9]\d{7,14}$/));
const guestSchema = z.object({ whatsapp_number: phone, name: z.string().trim().min(1).max(120) }).strict();
const otpRequestSchema = z.object({ whatsapp_number: phone, purpose: z.literal('LOGIN') }).strict();
const otpVerifySchema = z.object({ challenge_id: z.string().uuid(), otp: z.string().regex(/^\d{6}$/), device: z.object({ name: z.string().trim().min(1).max(100), platform: z.string().trim().min(1).max(30) }).strict() }).strict();
const emailOtpRequestSchema = z.object({ email: z.string().trim().toLowerCase().email().max(200) }).strict();
const emailOtpVerifySchema = z.object({ challenge_id: z.string().uuid(), otp: z.string().regex(/^\d{6}$/), device: z.object({ name: z.string().trim().min(1).max(100), platform: z.string().trim().min(1).max(30) }).strict() }).strict();
const guestConvertSchema = z.object({ challenge_id: z.string().uuid(), otp: z.string().regex(/^\d{6}$/), device: z.object({ name: z.string().trim().min(1).max(100), platform: z.string().trim().min(1).max(30) }).strict() }).strict();
const pagingSchema = z.object({ limit: z.coerce.number().int().min(1).max(100).default(25), cursor: z.string().max(500).optional() }).strict();

export type AppOptions = { orderParser?: OrderParser; messaging?: MessagingSettings; googleFetcher?: typeof fetch; emailFetcher?: typeof fetch };

export async function buildApp(config: Config, options: AppOptions = {}): Promise<FastifyInstance> {
  const resources = createDatabase(config.databaseUrl);
  const messaging = options.messaging ?? createMessagingSettings(resources.db, config);
  const service = createAuthService(resources.db, config, messaging, options.emailFetcher ? { fetcher: options.emailFetcher } : {});
  const stepUp = createStepUpService(resources.db, config, messaging, options.emailFetcher ? { fetcher: options.emailFetcher } : {});
  const selfStepUp = createSelfStepUpService(resources.db, config, messaging, options.emailFetcher ? { fetcher: options.emailFetcher } : {});
  const googleAuth = createGoogleAuthService(resources.db, config, service, options.googleFetcher ? { fetcher: options.googleFetcher } : {});
  const app = Fastify({ trustProxy: config.trustProxy ?? false, logger: config.nodeEnv === 'production' ? { level: 'info', redact: ['req.headers.authorization', 'req.headers.cookie'] } : false, logController: new LogController({ disableRequestLogging: true }), bodyLimit: 16384, genReqId: request => requestId(typeof request.headers['x-request-id'] === 'string' ? request.headers['x-request-id'] : undefined) });
  // Only the configured tile server is added, and only for images and tile requests: no script from any third party is ever allowed.
  const tileOrigin = config.map ? new URL(config.map.tileUrl.replace(/\{[^}]+\}/g, '0')).origin : null;
  await app.register(helmet, { contentSecurityPolicy: { directives: { defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'"], fontSrc: ["'self'"], imgSrc: ["'self'", 'data:', 'blob:', ...(tileOrigin ? [tileOrigin] : [])], connectSrc: ["'self'", ...(tileOrigin ? [tileOrigin] : [])], workerSrc: ["'self'", 'blob:'], childSrc: ["'self'", 'blob:'], objectSrc: ["'none'"], frameAncestors: ["'none'"] } } });
  await app.register(cors, { origin: config.allowedOrigin });
  await app.register(rateLimit, { max: 100, timeWindow: '1 minute' });
  await app.register(fastifyStatic, { root: join(process.cwd(), 'public'), wildcard: false });
  app.addHook('onRequest', async (request, reply) => { reply.header('x-request-id', request.id); if (request.url.startsWith('/api/')) reply.header('cache-control', 'no-store'); });
  app.setErrorHandler((error, request, reply) => {
    let status = 500; let code = 'INTERNAL_ERROR'; let message = 'Terjadi kesalahan internal.'; let details: unknown = null;
    const httpStatus = (error as { statusCode?: number }).statusCode;
    if (error instanceof ZodError) { status = 400; code = 'VALIDATION_ERROR'; message = 'Input tidak valid.'; details = error.issues.map(issue => ({ field: issue.path.join('.'), code: issue.code })); }
    else if (error instanceof AppError) { status = error.statusCode; code = error.code; message = error.message; details = error.details; }
    else if (error instanceof ProviderError) { status = 502; code = 'PROVIDER_ERROR'; message = 'Layanan pengiriman OTP belum tersedia. Coba lagi nanti.'; }
    else if (httpStatus === 429) { status = 429; code = 'RATE_LIMITED'; message = 'Terlalu banyak permintaan. Coba lagi nanti.'; }
    else if (httpStatus && httpStatus >= 400 && httpStatus < 500) { status = httpStatus; code = 'VALIDATION_ERROR'; message = 'Permintaan tidak valid.'; }
    if (status >= 500) request.log.error({ code, request_id: request.id }, 'request failed');
    return reply.code(status).send({ error: { code, message, details, request_id: request.id }, meta: { request_id: request.id } });
  });
  app.setNotFoundHandler((request, reply) => reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Endpoint tidak ditemukan.', details: null, request_id: request.id }, meta: { request_id: request.id } }));
  const live = async () => ({ status: 'ok' });
  for (const path of ['/health', '/health/live', '/api/v1/health/live']) app.get(path, live);
  for (const path of ['/health/ready', '/api/v1/health/ready']) app.get(path, async (_request, reply) => {
    try {
      await resources.db.execute(sql`select id from users limit 0`);
      await resources.db.execute(sql`select id from sessions limit 0`);
      await resources.db.execute(sql`select id from otp_challenges limit 0`);
      await resources.db.execute(sql`select id from audit_logs limit 0`);
      await resources.db.execute(sql`select id from orders limit 0`);
      await resources.db.execute(sql`select id from drivers limit 0`);
      await resources.db.execute(sql`select id from setup_charges limit 0`);
      return reply.send({ status: 'ok', database: 'ready' });
    } catch { return reply.code(503).send({ status: 'unavailable', database: 'unavailable' }); }
  });
  const authenticate = (request: FastifyRequest) => {
    const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(request.headers.authorization ?? '');
    if (!match) throw new AppError(401, 'UNAUTHENTICATED', 'Sesi diperlukan.');
    return service.authenticate(match[1]!);
  };
  const result = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  const authLimit = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } };
  app.post('/api/v1/auth/guest', authLimit, async (request, reply) => { const input = guestSchema.parse(request.body); return reply.code(201).send(result(request, await service.guest(input.whatsapp_number, input.name, request.id))); });
  app.post('/api/v1/auth/otp/request', authLimit, async (request, reply) => { const input = otpRequestSchema.parse(request.body); return reply.code(202).send(result(request, await service.requestOtp(input.whatsapp_number, request.id))); });
  const secureCookie = config.nodeEnv === 'production';
  app.post('/api/v1/auth/otp/verify', authLimit, async (request, reply) => {
    const input = otpVerifySchema.parse(request.body);
    const { refresh, ...data } = await service.verifyOtp(input.challenge_id, input.otp, input.device, request.id);
    if (refresh) reply.header('set-cookie', [refreshCookie(refresh.token, refresh.max_age_seconds, secureCookie), hintCookie(refresh.max_age_seconds, secureCookie)]);
    return result(request, data);
  });
  // Mandatory login path for Admin/Driver, independent of WhatsApp. Never creates an account — only an email already on an existing Admin/Driver account works.
  app.post('/api/v1/auth/email-otp/request', authLimit, async (request, reply) => { const input = emailOtpRequestSchema.parse(request.body); return reply.code(202).send(result(request, await service.requestEmailOtp(input.email, request.id))); });
  app.post('/api/v1/auth/email-otp/verify', authLimit, async (request, reply) => {
    const input = emailOtpVerifySchema.parse(request.body);
    const { refresh, ...data } = await service.verifyEmailOtp(input.challenge_id, input.otp, input.device, request.id);
    if (refresh) reply.header('set-cookie', [refreshCookie(refresh.token, refresh.max_age_seconds, secureCookie), hintCookie(refresh.max_age_seconds, secureCookie)]);
    return result(request, data);
  });
  // Page loads and returning tabs call this: the httpOnly cookie is exchanged for a fresh in-memory access token.
  // A custom header keeps cross-site form posts out (SameSite=Strict already blocks the cookie), and CORS blocks reading the answer.
  app.post('/api/v1/auth/refresh', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (request, reply) => {
    if (request.headers['x-requested-with'] !== 'cak-ed-web') throw new AppError(403, 'FORBIDDEN', 'Permintaan tidak valid.');
    const raw = readCookie(request.headers.cookie, REFRESH_COOKIE);
    if (!raw) throw new AppError(401, 'UNAUTHENTICATED', 'Sesi diperlukan.');
    try {
      const out = await service.refresh(raw, request.id);
      if (out.refresh) reply.header('set-cookie', [refreshCookie(out.refresh.token, out.refresh.max_age_seconds, secureCookie), hintCookie(out.refresh.max_age_seconds, secureCookie)]);
      return result(request, { session: out.session });
    } catch (error) {
      reply.header('set-cookie', [clearRefreshCookie(secureCookie), clearHintCookie(secureCookie)]);
      throw error;
    }
  });
  app.post('/api/v1/auth/guest/convert', authLimit, async request => {
    const principal = await authenticate(request);
    if (!principal.guest || !principal.customerId) throw new AppError(409, 'INVALID_STATE', 'Sesi Guest diperlukan.');
    const input = guestConvertSchema.parse(request.body);
    const { refresh: converted, ...data } = await service.verifyOtp(input.challenge_id, input.otp, input.device, request.id, principal.customerId);
    void converted;
    return result(request, data);
  });
  app.get('/api/v1/auth/me', async request => result(request, await service.me(await authenticate(request))));
  app.put('/api/v1/auth/email', authLimit, async request => {
    const principal = await authenticate(request);
    const input = z.object({ email: z.string().trim().toLowerCase().email().max(200) }).strict().parse(request.body);
    return result(request, await service.updateEmail(principal, input.email, request.id));
  });
  app.get('/api/v1/auth/sessions', async request => { const principal = await authenticate(request); const list = await service.list(principal, 'session', pagingSchema.parse(request.query)); return { data: list.data, meta: { request_id: request.id, page: list.page } }; });
  app.get('/api/v1/auth/devices', async request => { const principal = await authenticate(request); const list = await service.list(principal, 'device', pagingSchema.parse(request.query)); return { data: list.data, meta: { request_id: request.id, page: list.page } }; });
  app.post('/api/v1/auth/sessions/:session_id/revoke', async request => { const principal = await authenticate(request); const params = z.object({ session_id: z.string().uuid() }).parse(request.params); return result(request, await service.revoke(principal, 'session', params.session_id, request.id)); });
  app.post('/api/v1/auth/devices/:device_id/revoke', async request => { const principal = await authenticate(request); const params = z.object({ device_id: z.string().uuid() }).parse(request.params); return result(request, await service.revoke(principal, 'device', params.device_id, request.id)); });
  app.post('/api/v1/auth/logout', async (request, reply) => { const principal = await authenticate(request); const revoked = await service.revoke(principal, 'session', principal.sessionId, request.id); reply.header('set-cookie', [clearRefreshCookie(secureCookie), clearHintCookie(secureCookie)]); return result(request, revoked); });
  app.post('/api/v1/auth/step-up/request', authLimit, async (request, reply) => {
    const principal = await authenticate(request);
    z.object({}).strict().parse(request.body);
    return reply.code(202).send(result(request, await stepUp.request(principal, request.id)));
  });
  app.post('/api/v1/auth/step-up/verify', authLimit, async request => {
    const principal = await authenticate(request);
    const input = z.object({ challenge_id: z.string().uuid(), code: z.string().regex(/^\d{6}$/) }).strict().parse(request.body);
    return result(request, await stepUp.verify(principal, input.challenge_id, input.code, request.id));
  });
  // Same OTP verification flow as above, but for any authenticated account (not just Owner) — used before linking/unlinking Google.
  app.post('/api/v1/auth/self-step-up/request', authLimit, async (request, reply) => {
    const principal = await authenticate(request);
    z.object({}).strict().parse(request.body);
    return reply.code(202).send(result(request, await selfStepUp.request(principal, request.id)));
  });
  app.post('/api/v1/auth/self-step-up/verify', authLimit, async request => {
    const principal = await authenticate(request);
    const input = z.object({ challenge_id: z.string().uuid(), code: z.string().regex(/^\d{6}$/) }).strict().parse(request.body);
    return result(request, await selfStepUp.verify(principal, input.challenge_id, input.code, request.id));
  });
  registerGoogleAuthRoutes(app, googleAuth, config, authenticate);
  registerRbacRoutes(app, resources.db, authenticate);
  const storage = config.objectStorage
    ? createObjectStorage({ bucket: config.objectStorage.bucket, client: createR2Client(config.objectStorage) })
    : createLocalStorage(config.storageDir ?? join(process.cwd(), 'storage'));
  registerDriverRoutes(app, resources.db, storage, authenticate);
  registerDriverChangeRoutes(app, resources.db, storage, authenticate);
  registerMasterRoutes(app, resources.db, authenticate);
  registerCatalogRoutes(app, resources.db, authenticate);
  registerImportRoutes(app, resources.db, storage, authenticate);
  registerInsightRoutes(app, resources.db, authenticate);
  registerSettingsRoutes(app, resources.db, storage, authenticate);
  registerMessagingRoutes(app, messaging, authenticate);
  registerSystemRoutes(app, createSystemStatus(resources.db, storage, config, messaging), authenticate);
  registerDashboardRoutes(app, resources.db, authenticate);
  registerOperationRoutes(app, resources.db, authenticate, config);
  registerNotificationRoutes(app, resources.db, authenticate);
  const orderParser = options.orderParser ?? (config.aiApiKey ? createClaudeParser({ apiKey: config.aiApiKey, model: config.aiParserModel ?? 'claude-haiku-4-5-20251001' }) : disabledParser);
  registerParserRoutes(app, resources.db, orderParser, authenticate);
  registerFinanceRoutes(app, resources.db, storage, authenticate);
  registerClaimRoutes(app, resources.db, storage, authenticate);
  registerOrderRoutes(app, resources.db, storage, config, authenticate);
  registerPortalRoutes(app, resources.db, config);
  app.get('/portal/:token', async (request, reply) => {
    z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) }).parse(request.params);
    return reply.sendFile('portal.html');
  });
  app.addHook('onClose', async () => { await resources.client.end({ timeout: 5 }); });
  return app;
}
