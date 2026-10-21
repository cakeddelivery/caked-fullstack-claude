import Fastify, { LogController, type FastifyInstance, type FastifyRequest } from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import { and, eq, gte, lt, sql } from 'drizzle-orm';
import { join } from 'node:path';
import { z, ZodError } from 'zod';
import type { Config } from './config/env.js';
import { createDatabase } from './db/client.js';
import { clearHintCookie, clearRefreshCookie, hintCookie, readCookie, REFRESH_COOKIE, refreshCookie } from './modules/auth/cookies.js';
import { createAuthService } from './modules/auth/service.js';
import { createStepUpService, createSelfStepUpService } from './modules/auth/step-up.js';
import { createGoogleAuthService, registerGoogleAuthRoutes } from './modules/auth/google.js';
import { createPasswordAuthService, registerPasswordRoutes } from './modules/auth/password.js';
import { portalKindOf, signInRoles } from './shared/portal-host.js';
import { whatsappOtpAllowed } from './config/env.js';
import { createLocalStorage, createObjectStorage, createR2Client } from './adapters/storage.js';
import { registerCollectorRoutes } from './modules/catalog/collector.js';
import { registerMerchantOutletRoutes } from './modules/catalog/merchant-outlets.js';
import { registerCatalogRoutes } from './modules/catalog/service.js';
import { registerImportRoutes } from './modules/import/routes.js';
import { registerOperationRoutes } from './modules/operations/service.js';
import { createFallbackParser, createGeminiParser, type OrderParser } from './adapters/order-parser.js';
import { createFinanceAdvisor, type FinanceAdvisor } from './adapters/finance-advisor.js';
import { registerAdvisorRoutes } from './modules/reports/advisor.js';
import { createRuleParser } from './adapters/rule-order-parser.js';
import { registerItemAssessRoutes, registerParserRoutes } from './modules/orders/parser.js';
import { createOrderParserSettings, registerOrderParserSettings } from './modules/settings/order-parser.js';
import { createGeminiItemAssessor, disabledItemAssessor } from './adapters/item-photo-assessor.js';
import { registerDashboardRoutes } from './modules/dashboard/service.js';
import { registerReportRoutes } from './modules/reports/service.js';
import { registerExpenseRoutes } from './modules/reports/expenses.js';
import { registerPlacesRoutes } from './modules/places/routes.js';
import { registerAccountRoutes } from './modules/finance/accounts.js';
import { registerAiGovernanceRoutes } from './modules/ai/governance.js';
import { registerNotificationRoutes } from './modules/notifications/routes.js';
import { registerTemplateRoutes } from './modules/notifications/templates.js';
import { registerApiKeyRoutes } from './modules/reports/api-keys.js';
import { registerAnnouncementRoutes } from './modules/announcements/routes.js';
import { registerMerchantRoutes } from './modules/merchant/routes.js';
import { registerMerchantApplicationRoutes } from './modules/merchant/applications.js';
import { registerMarketplaceRoutes } from './modules/marketplace/routes.js';
import { registerSettingsRoutes } from './modules/settings/service.js';
import { createMessagingSettings, registerMessagingRoutes, type MessagingSettings } from './modules/settings/messaging.js';
import { createSystemStatus, registerSystemRoutes } from './modules/settings/system.js';
import { registerInsightRoutes } from './modules/insights/service.js';
import { registerDriverChangeRoutes } from './modules/drivers/changes.js';
import { registerDriverRoutes } from './modules/drivers/routes.js';
import { registerClaimRoutes } from './modules/finance/claims.js';
import { registerFinanceRoutes } from './modules/finance/routes.js';
import { registerRefundRoutes } from './modules/finance/refunds.js';
import { registerReconciliationRoutes } from './modules/finance/reconciliation.js';
import { registerAttendanceRoutes } from './modules/hr/attendance.js';
import { registerPayrollRoutes } from './modules/hr/payroll.js';
import { registerMasterRoutes } from './modules/master/routes.js';
import { registerOrderRoutes } from './modules/orders/routes.js';
import { registerPortalRoutes } from './modules/portal/routes.js';
import { registerChatRoutes } from './modules/chat/routes.js';
import { registerPushRoutes } from './modules/push/routes.js';
import { registerRbacRoutes } from './modules/rbac/routes.js';
import { registerStaffAccountRoutes } from './modules/rbac/staff.js';
import { registerPersonDataRoutes } from './modules/rbac/person-data.js';
import { AppError } from './shared/errors.js';
import { ProviderError } from './adapters/otp-provider.js';
import { normalizeWhatsapp, requestId } from './shared/security.js';
import { captureError } from './shared/sentry.js';
import { jakartaHourMinute, previousBusinessDate, businessDate } from './shared/time.js';
import { statfsSync } from 'node:fs';
import { dailyCloseRuns, notificationOutbox } from './db/schema.js';

const phone = z.string().min(8).max(30).transform(normalizeWhatsapp).pipe(z.string().regex(/^\+[1-9]\d{7,14}$/));
const guestSchema = z.object({ whatsapp_number: phone, name: z.string().trim().min(1).max(120) }).strict();
const otpRequestSchema = z.object({ whatsapp_number: phone, purpose: z.literal('LOGIN') }).strict();
const otpVerifySchema = z.object({ challenge_id: z.string().uuid(), otp: z.string().regex(/^\d{6}$/), device: z.object({ name: z.string().trim().min(1).max(100), platform: z.string().trim().min(1).max(30) }).strict() }).strict();
const emailOtpRequestSchema = z.object({ email: z.string().trim().toLowerCase().email().max(200) }).strict();
const emailOtpVerifySchema = z.object({ challenge_id: z.string().uuid(), otp: z.string().regex(/^\d{6}$/), device: z.object({ name: z.string().trim().min(1).max(100), platform: z.string().trim().min(1).max(30) }).strict() }).strict();
const guestConvertSchema = z.object({ challenge_id: z.string().uuid(), otp: z.string().regex(/^\d{6}$/), device: z.object({ name: z.string().trim().min(1).max(100), platform: z.string().trim().min(1).max(30) }).strict() }).strict();
const pagingSchema = z.object({ limit: z.coerce.number().int().min(1).max(100).default(25), cursor: z.string().max(500).optional() }).strict();

export type AppOptions = { orderParser?: OrderParser; financeAdvisor?: FinanceAdvisor | null; messaging?: MessagingSettings; googleFetcher?: typeof fetch; emailFetcher?: typeof fetch };

export async function buildApp(config: Config, options: AppOptions = {}): Promise<FastifyInstance> {
  const resources = createDatabase(config.databaseUrl, config.dbPoolMax);
  const messaging = options.messaging ?? createMessagingSettings(resources.db, config);
  const service = createAuthService(resources.db, config, messaging, options.emailFetcher ? { fetcher: options.emailFetcher } : {});
  const stepUp = createStepUpService(resources.db, config, messaging, options.emailFetcher ? { fetcher: options.emailFetcher } : {});
  const selfStepUp = createSelfStepUpService(resources.db, config, messaging, options.emailFetcher ? { fetcher: options.emailFetcher } : {});
  const googleAuth = createGoogleAuthService(resources.db, config, service, options.googleFetcher ? { fetcher: options.googleFetcher } : {});
  const app = Fastify({ trustProxy: config.trustProxy ?? false, logger: config.nodeEnv === 'production' ? { level: 'info', redact: ['req.headers.authorization', 'req.headers.cookie'] } : false, logController: new LogController({ disableRequestLogging: true }), bodyLimit: 16384, genReqId: request => requestId(typeof request.headers['x-request-id'] === 'string' ? request.headers['x-request-id'] : undefined) });
  // The configured map style's own origin is added (style, vector tiles, sprites and glyphs are fetched from it):
  // no script from any third party is ever allowed. A style's TileJSON source can point its actual tile/sprite/glyph
  // requests at a sibling subdomain of the same provider (a CDN split, e.g. a.example.com vs tiles.example.com) —
  // the style JSON itself loading while the map stays blank, with the browser console showing CSP "Refused to
  // connect" for a sibling host, is exactly that case. A same-provider subdomain wildcard covers it without opening
  // CSP to unrelated hosts (Owner, 12 Okt 2026 — Live Tracking map blank in production).
  const mapOrigin = config.map ? new URL(config.map.styleUrl).origin : null;
  const mapWildcard = (() => {
    if (!config.map) return null;
    const parts = new URL(config.map.styleUrl).hostname.split('.');
    return parts.length > 2 ? 'https://*.' + parts.slice(-2).join('.') : null;
  })();
  const mapSources = [...(mapOrigin ? [mapOrigin] : []), ...(mapWildcard ? [mapWildcard] : [])];
  await app.register(helmet, { contentSecurityPolicy: { directives: { defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'"], fontSrc: ["'self'"], imgSrc: ["'self'", 'data:', 'blob:', ...mapSources], connectSrc: ["'self'", ...mapSources], workerSrc: ["'self'", 'blob:'], childSrc: ["'self'", 'blob:'], manifestSrc: ["'self'", 'blob:'], objectSrc: ["'none'"], frameAncestors: ["'none'"] } } });
  await app.register(cors, { origin: config.corsOrigins ?? [config.allowedOrigin] });
  // The default budget is a production anti-abuse limit; the test suite runs many legitimate sequential admin
  // requests per file well within a few seconds of wall-clock time, so it needs a much higher ceiling to avoid
  // spurious 429s that have nothing to do with the behavior under test.
  // One page load fetches 100+ script modules, so counting static files in this budget made a plain refresh return
  // RATE_LIMITED. Only real requests (API, invoice pages) are counted.
  const STATIC_PREFIXES = ['/assets/', '/icons/', '/fonts/', '/brand/', '/vendor/', '/daftar/'];
  const STATIC_FILES = new Set(['/', '/index.html', '/manifest.webmanifest', '/sw.js', '/portal-sw.js', '/boot-guard.js', '/favicon.ico', '/marketplace', '/riwayat', '/masuk', '/daftar']);
  await app.register(rateLimit, {
    max: config.nodeEnv === 'test' ? 2000 : 100, timeWindow: '1 minute',
    allowList: (request) => { const path = request.url.split('?')[0] ?? ''; return STATIC_FILES.has(path) || STATIC_PREFIXES.some((prefix) => path.startsWith(prefix)); },
  });
  // `/` is routed by host below (marketplace on the customer host, the portal app on the portal hosts), so the static plugin must not claim it.
  await app.register(fastifyStatic, { root: join(process.cwd(), 'public'), wildcard: false, index: false });
  app.addHook('onRequest', async (request, reply) => { reply.header('x-request-id', request.id); if (request.url.startsWith('/api/')) reply.header('cache-control', 'no-store'); });
  app.setErrorHandler((error, request, reply) => {
    let status = 500; let code = 'INTERNAL_ERROR'; let message = 'Terjadi kesalahan internal.'; let details: unknown = null;
    const httpStatus = (error as { statusCode?: number }).statusCode;
    if (error instanceof ZodError) { status = 400; code = 'VALIDATION_ERROR'; message = 'Input tidak valid.'; details = error.issues.map(issue => ({ field: issue.path.join('.'), code: issue.code })); }
    else if (error instanceof AppError) { status = error.statusCode; code = error.code; message = error.message; details = error.details; }
    else if (error instanceof ProviderError) { status = 502; code = 'PROVIDER_ERROR'; message = 'Layanan pengiriman OTP belum tersedia. Coba lagi nanti.'; }
    else if (httpStatus === 429) { status = 429; code = 'RATE_LIMITED'; message = 'Terlalu banyak permintaan. Coba lagi nanti.'; }
    else if (httpStatus && httpStatus >= 400 && httpStatus < 500) { status = httpStatus; code = 'VALIDATION_ERROR'; message = 'Permintaan tidak valid.'; }
    if (status >= 500) { request.log.error({ code, request_id: request.id }, 'request failed'); captureError(error); }
    return reply.code(status).send({ error: { code, message, details, request_id: request.id }, meta: { request_id: request.id } });
  });
  app.setNotFoundHandler((request, reply) => reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Endpoint tidak ditemukan.', details: null, request_id: request.id }, meta: { request_id: request.id } }));
  const live = async () => ({ status: 'ok' });
  for (const path of ['/health', '/health/live', '/api/v1/health/live']) app.get(path, live);
  // Backlogs beyond these counts point to a stuck outbox worker or a dead notification provider, not normal traffic noise.
  const OUTBOX_FAILED_THRESHOLD = 5;
  // Only recent failures count: old ones that were never retried say nothing about whether delivery works today, and counting them forever kept the check red for good.
  const OUTBOX_FAILED_WINDOW_MS = 24 * 60 * 60_000;
  const OUTBOX_STUCK_PENDING_THRESHOLD = 20;
  const OUTBOX_STUCK_AGE_MS = 10 * 60_000;
  const DISK_FREE_RATIO_MIN = 0.1;
  for (const path of ['/health/ready', '/api/v1/health/ready']) app.get(path, async (_request, reply) => {
    const checks: Record<string, { status: 'ok' | 'fail'; detail?: unknown }> = {};
    try {
      await resources.db.execute(sql`select id from users limit 0`);
      await resources.db.execute(sql`select id from sessions limit 0`);
      await resources.db.execute(sql`select id from otp_challenges limit 0`);
      await resources.db.execute(sql`select id from audit_logs limit 0`);
      await resources.db.execute(sql`select id from orders limit 0`);
      await resources.db.execute(sql`select id from drivers limit 0`);
      await resources.db.execute(sql`select id from setup_charges limit 0`);
      checks.db = { status: 'ok' };
    } catch { checks.db = { status: 'fail' }; }
    try {
      const [failed] = await resources.db.select({ count: sql<number>`count(*)::int` }).from(notificationOutbox).where(and(eq(notificationOutbox.status, 'FAILED'), gte(notificationOutbox.createdAt, new Date(Date.now() - OUTBOX_FAILED_WINDOW_MS))));
      const [stuck] = await resources.db.select({ count: sql<number>`count(*)::int` }).from(notificationOutbox).where(and(eq(notificationOutbox.status, 'PENDING'), lt(notificationOutbox.createdAt, new Date(Date.now() - OUTBOX_STUCK_AGE_MS))));
      const failedCount = failed?.count ?? 0; const stuckCount = stuck?.count ?? 0;
      checks.outbox = { status: failedCount > OUTBOX_FAILED_THRESHOLD || stuckCount > OUTBOX_STUCK_PENDING_THRESHOLD ? 'fail' : 'ok', detail: { failed: failedCount, stuck_pending: stuckCount } };
    } catch { checks.outbox = { status: 'fail' }; }
    try {
      const free = statfsSync('/');
      const freeRatio = Number(free.bavail) / Number(free.blocks);
      checks.disk = { status: freeRatio < DISK_FREE_RATIO_MIN ? 'fail' : 'ok', detail: { free_ratio: Math.round(freeRatio * 100) / 100 } };
    } catch { /* statfsSync unsupported on this platform (e.g. local Windows dev) — skip rather than report a false failure */ }
    try {
      const [hour] = jakartaHourMinute();
      if (hour >= 1) {
        const yesterday = previousBusinessDate(businessDate());
        const [run] = await resources.db.select({ status: dailyCloseRuns.status, startedAt: dailyCloseRuns.startedAt }).from(dailyCloseRuns).where(eq(dailyCloseRuns.businessDate, yesterday));
        // A missing row is not itself a failure — the scheduler's catch-up runs it within a minute of restart (and
        // tests never start the scheduler at all). Only a persisted FAILED row, or a RUNNING one stuck well past the
        // scheduler's own re-entry window, indicates a real problem worth waking someone up for.
        const stuckRunning = run?.status === 'RUNNING' && Date.now() - run.startedAt.getTime() > 15 * 60_000;
        const failed = run?.status === 'FAILED' || stuckRunning;
        checks.daily_close = { status: failed ? 'fail' : 'ok', detail: { business_date: yesterday, status: run?.status ?? 'MISSING' } };
      } else checks.daily_close = { status: 'ok', detail: { skipped: 'before 01:00 WIB catch-up window' } };
    } catch { checks.daily_close = { status: 'fail' }; }
    const healthy = Object.values(checks).every((check) => check.status === 'ok');
    return reply.code(healthy ? 200 : 503).send({ status: healthy ? 'ok' : 'unavailable', database: checks.db!.status === 'ok' ? 'ready' : 'unavailable', checks });
  });
  const authenticate = (request: FastifyRequest) => {
    const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(request.headers.authorization ?? '');
    if (!match) throw new AppError(401, 'UNAUTHENTICATED', 'Sesi diperlukan.');
    return service.authenticate(match[1]!);
  };
  const result = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  const authLimit = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } };
  const allowedRolesFor = (request: FastifyRequest) => signInRoles(config, portalKindOf(config, request.headers.host));
  app.post('/api/v1/auth/guest', authLimit, async (request, reply) => { const input = guestSchema.parse(request.body); return reply.code(201).send(result(request, await service.guest(input.whatsapp_number, input.name, request.id))); });
  const assertWhatsappOtp = () => { if (!whatsappOtpAllowed(config)) throw new AppError(503, 'WHATSAPP_OTP_FROZEN', 'Masuk dengan kode WhatsApp sedang dinonaktifkan sementara.'); };
  app.post('/api/v1/auth/otp/request', authLimit, async (request, reply) => { assertWhatsappOtp(); const input = otpRequestSchema.parse(request.body); return reply.code(202).send(result(request, await service.requestOtp(input.whatsapp_number, request.id))); });
  const secureCookie = config.nodeEnv === 'production';
  app.post('/api/v1/auth/otp/verify', authLimit, async (request, reply) => {
    assertWhatsappOtp();
    const input = otpVerifySchema.parse(request.body);
    const { refresh, ...data } = await service.verifyOtp(input.challenge_id, input.otp, input.device, request.id, undefined, allowedRolesFor(request));
    if (refresh) reply.header('set-cookie', [refreshCookie(refresh.token, refresh.max_age_seconds, secureCookie), hintCookie(refresh.max_age_seconds, secureCookie)]);
    return result(request, data);
  });
  // Mandatory login path for Admin/Driver, independent of WhatsApp. Never creates an account — only an email already on an existing Admin/Driver account works.
  app.post('/api/v1/auth/email-otp/request', authLimit, async (request, reply) => { const input = emailOtpRequestSchema.parse(request.body); return reply.code(202).send(result(request, await service.requestEmailOtp(input.email, request.id))); });
  app.post('/api/v1/auth/email-otp/verify', authLimit, async (request, reply) => {
    const input = emailOtpVerifySchema.parse(request.body);
    const { refresh, ...data } = await service.verifyEmailOtp(input.challenge_id, input.otp, input.device, request.id, allowedRolesFor(request));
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
    assertWhatsappOtp();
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
  registerPasswordRoutes(app, createPasswordAuthService(resources.db, config, service), config, authenticate);
  registerRbacRoutes(app, resources.db, authenticate);
  registerStaffAccountRoutes(app, resources.db, authenticate);
  registerPersonDataRoutes(app, resources.db, authenticate);
  const storage = config.objectStorage
    ? createObjectStorage({ bucket: config.objectStorage.bucket, client: createR2Client(config.objectStorage) })
    : createLocalStorage(config.storageDir ?? join(process.cwd(), 'storage'));
  registerDriverRoutes(app, resources.db, storage, authenticate);
  registerDriverChangeRoutes(app, resources.db, storage, authenticate);
  registerMasterRoutes(app, resources.db, authenticate);
  registerCatalogRoutes(app, resources.db, authenticate);
  registerCollectorRoutes(app, resources.db, storage, authenticate);
  registerMerchantOutletRoutes(app, resources.db, authenticate);
  registerImportRoutes(app, resources.db, storage, authenticate);
  registerInsightRoutes(app, resources.db, authenticate);
  registerSettingsRoutes(app, resources.db, storage, authenticate);
  registerMessagingRoutes(app, messaging, authenticate);
  registerSystemRoutes(app, createSystemStatus(resources.db, storage, config, messaging), authenticate);
  registerDashboardRoutes(app, resources.db, authenticate);
  registerReportRoutes(app, resources.db, authenticate);
  registerExpenseRoutes(app, resources.db, authenticate);
  registerPlacesRoutes(app, config);
  registerAccountRoutes(app, resources.db, authenticate);
  registerAiGovernanceRoutes(app, resources.db, authenticate);
  registerReconciliationRoutes(app, resources.db, authenticate);
  registerAttendanceRoutes(app, resources.db, storage, authenticate);
  registerPayrollRoutes(app, resources.db, storage, authenticate);
  registerOperationRoutes(app, resources.db, authenticate, config);
  registerNotificationRoutes(app, resources.db, authenticate);
  registerTemplateRoutes(app, resources.db, authenticate);
  registerApiKeyRoutes(app, resources.db, authenticate);
  registerAnnouncementRoutes(app, resources.db, storage, authenticate);
  registerMerchantRoutes(app, resources.db, storage, authenticate);
  registerMerchantApplicationRoutes(app, resources.db, authenticate, storage);
  // Map style for the public registration pin (no login needed; the style itself is public).
  app.get('/api/v1/public/map-config', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (request) => ({ data: config.map ? { style_url: config.map.styleUrl, attribution: config.map.attribution } : null, meta: { request_id: request.id } }));
  registerMarketplaceRoutes(app, resources.db);
  // Without an Anthropic key, paste-WhatsApp still works via plain keyword/regex extraction instead of being fully disabled.
  // AI extraction is better when it works, but must never be the only way to fill the form: any failure (bad key,
  // provider outage, timeout) falls back to the rule-based parser instead of leaving the driver stuck.
  // The order parser runs on Gemini now (Claude is kept only for the finance advisor). Without a Gemini key it uses the rule-based parser.
  const orderParser = options.orderParser ?? (config.geminiApiKey
    ? createFallbackParser(createGeminiParser({ apiKey: config.geminiApiKey, model: config.geminiModel ?? 'gemini-1.5-flash' }), createRuleParser())
    : createRuleParser());
  const financeAdvisor = options.financeAdvisor !== undefined ? options.financeAdvisor : (config.aiApiKey ? createFinanceAdvisor({ apiKey: config.aiApiKey, model: config.aiParserModel ?? 'claude-haiku-4-5-20251001' }) : null);
  registerAdvisorRoutes(app, resources.db, financeAdvisor, authenticate);
  const orderParserSettings = createOrderParserSettings(resources.db, config.tokenSecret);
  registerOrderParserSettings(app, resources.db, orderParserSettings, authenticate);
  registerParserRoutes(app, resources.db, orderParser, authenticate, orderParserSettings);
  // Ed Send photo check: advice from Gemini only (Owner, 5 Okt 2026); the driver's own measurement stays the record.
  const itemAssessor = config.geminiApiKey ? createGeminiItemAssessor({ apiKey: config.geminiApiKey, model: config.geminiModel ?? 'gemini-1.5-flash' }) : disabledItemAssessor;
  registerItemAssessRoutes(app, resources.db, itemAssessor, authenticate);
  registerFinanceRoutes(app, resources.db, storage, authenticate);
  registerClaimRoutes(app, resources.db, storage, authenticate);
  registerRefundRoutes(app, resources.db, storage, authenticate);
  registerOrderRoutes(app, resources.db, storage, config, authenticate);
  registerPortalRoutes(app, resources.db, config, storage);
  registerChatRoutes(app, resources.db, config, authenticate);
  registerPushRoutes(app, resources.db, config, authenticate);
  // Each host shows only its own face: the customer host (app.) has the marketplace and the registration forms, every
  // dedicated portal host (admin./driver./merchant.) has only the portal app. A page that belongs to another host is sent there.
  const isPortalHost = (request: FastifyRequest) => ['admin', 'driver', 'merchant'].includes(portalKindOf(config, request.headers.host));
  const appOrigin = config.allowedOrigin.replace(/\/+$/, '');
  app.get('/', async (request, reply) => reply.sendFile(portalKindOf(config, request.headers.host) === 'app' ? 'marketplace.html' : 'index.html'));
  app.get('/portal/:token', async (request, reply) => {
    z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) }).parse(request.params);
    return isPortalHost(request) ? reply.redirect(appOrigin + request.url) : reply.sendFile('portal.html');
  });
  app.get('/riwayat', async (request, reply) => (isPortalHost(request) ? reply.redirect(appOrigin + '/riwayat') : reply.sendFile('riwayat.html')));
  app.get('/marketplace', async (request, reply) => (isPortalHost(request) ? reply.redirect(appOrigin + '/marketplace') : reply.sendFile('marketplace.html')));
  const daftarKind = z.object({ kind: z.enum(['driver', 'merchant']) });
  app.get('/daftar/:kind', async (request, reply) => {
    const { kind } = daftarKind.parse(request.params);
    const hostKind = portalKindOf(config, request.headers.host);
    // A portal host now serves its OWN kind directly (driver.caked.id/daftar/driver), not just app.; any other
    // kind on a portal host (driver.caked.id/daftar/merchant) still redirects to app. — a host never shows a
    // registration form that is not its own (Owner, 13 Okt 2026).
    return hostKind === 'app' || hostKind === kind ? reply.sendFile('index.html') : reply.redirect(appOrigin + '/daftar/' + kind);
  });
  // Canonical short link on a portal's own host (driver.caked.id/daftar, merchant.caked.id/daftar). 'other' (dev/
  // localhost) is served like '/' and '/masuk' already are, so local development is not broken; admin./app. have
  // no single "own kind" to default to, so they fall back to the driver form on app. — same default order as
  // registrationKinds()/NAMES elsewhere in the codebase.
  app.get('/daftar', async (request, reply) => {
    const hostKind = portalKindOf(config, request.headers.host);
    return hostKind === 'driver' || hostKind === 'merchant' || hostKind === 'other' ? reply.sendFile('index.html') : reply.redirect(appOrigin + '/daftar/driver');
  });
  // Portal sign-in on the customer host exists only while some portal has no host of its own yet (see signInRoles).
  app.get('/masuk', async (request, reply) => {
    const kind = portalKindOf(config, request.headers.host);
    const open = kind === 'other' || (kind === 'app' && (signInRoles(config, kind)?.length ?? 0) > 0);
    return open ? reply.sendFile('index.html') : reply.redirect('/');
  });
  app.addHook('onClose', async () => { await resources.client.end({ timeout: 5 }); });
  return app;
}
