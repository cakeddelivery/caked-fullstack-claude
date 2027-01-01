import Fastify, { LogController, type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { closedPage, createAccessClosure } from './modules/settings/access-closure.js';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import { PANEL_EXTENSION_ORIGIN } from './shared/panel-extension.js';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { and, asc, eq, gte, inArray, isNotNull, isNull } from 'drizzle-orm';
import { z, ZodError } from 'zod';
import { areas, driverApplications, driverDeposits, drivers, fileAssets, payments, transferClaims, users } from './db/schema.js';
import { DEFAULT_GEMINI_MODEL, DEFAULT_GROQ_MODEL, DEFAULT_GROQ_VISION_MODEL, type Config } from './config/env.js';
import { createDatabase } from './db/client.js';
import { clearHintCookie, clearRefreshCookie, hintCookie, readCookie, REFRESH_COOKIE, refreshCookie } from './modules/auth/cookies.js';
import { createAuthService } from './modules/auth/service.js';
import { createWaLoginService, registerWaLoginRoutes } from './modules/auth/wa-login.js';
import { createWaLoginSettings } from './modules/auth/wa-login-settings.js';
import { createCustomerOtpGuard, defaultCustomerOtpLimits } from './modules/auth/customer-otp-guard.js';
import { createStepUpService, createSelfStepUpService } from './modules/auth/step-up.js';
import { createGoogleAuthService, registerGoogleAuthRoutes } from './modules/auth/google.js';
import { createPasswordAuthService, registerPasswordRoutes } from './modules/auth/password.js';
import { registerStagingLoginRoutes } from './modules/auth/staging-login.js';
import { createStepUpPinService, registerStepUpPinRoutes } from './modules/auth/step-up-pin.js';
import { portalKindOf, signInRoles } from './shared/portal-host.js';
import { assetVersion } from './shared/asset-version.js';
import { staticCachePolicy } from './shared/static-cache.js';
import { renderHtml } from './shared/share-meta.js';
import { renderLanding } from './shared/landing.js';
import { createLocalStorage, createObjectStorage, createR2Client } from './adapters/storage.js';
import { createLocalVideoStorage, createObjectVideoStorage } from './adapters/video-storage.js';
import { registerCollectorRoutes } from './modules/catalog/collector.js';
import { registerMerchantOutletRoutes } from './modules/catalog/merchant-outlets.js';
import { registerOutletTidyRoutes } from './modules/catalog/outlet-tidy.js';
import { registerCatalogRoutes } from './modules/catalog/service.js';
import { registerImportRoutes } from './modules/import/routes.js';
import { registerOperationRoutes } from './modules/operations/service.js';
import { createOrderAssistant, type OrderParser } from './adapters/order-parser.js';
import { createGroqNotaReader, type NotaReader } from './adapters/nota-reader.js';
import { createFinanceAdvisor, type FinanceAdvisor } from './adapters/finance-advisor.js';
import { registerAdvisorRoutes } from './modules/reports/advisor.js';
import { createRuleParser } from './adapters/rule-order-parser.js';
import { registerItemAssessRoutes, registerParserRoutes } from './modules/orders/parser.js';
import { registerSoundSettings } from './modules/settings/sounds.js';
import { registerRouteFareRoutes } from './modules/pricing/route-fare.js';
import { registerRouteDetectRoutes } from './modules/pricing/route-detect.js';
import { registerRoutePlacesRoutes } from './modules/pricing/route-places.js';
import { registerOpsPayRules } from './modules/hr/ops-pay.js';
import { registerProgressGapSettings } from './modules/settings/progress-gaps.js';
import { registerOfficeLocationSettings } from './modules/settings/office-location.js';
import { registerMinBalanceSettings } from './modules/finance/min-balance.js';
import { registerCustomerNotificationSwitch } from './modules/notifications/customer-switch.js';
import { registerWhatsappSwitches } from './modules/notifications/whatsapp-switches.js';
import { registerExtraRecipients } from './modules/notifications/extra-recipients.js';
import { createOrderParserSettings, registerOrderParserSettings } from './modules/settings/order-parser.js';
import { createGeminiItemAssessor, disabledItemAssessor } from './adapters/item-photo-assessor.js';
import { createGeminiRainPhotoAssessor, disabledRainPhotoAssessor, type RainPhotoAssessor } from './adapters/rain-photo-assessor.js';
import { registerDashboardRoutes } from './modules/dashboard/service.js';
import { registerReportRoutes } from './modules/reports/service.js';
import { registerExpenseRoutes } from './modules/reports/expenses.js';
import { registerPeriodLockRoutes } from './modules/reports/period-lock.js';
import { registerAccountingRoutes } from './modules/accounting/routes.js';
import { registerIncomeRoutes } from './modules/reports/incomes.js';
import { registerPlacesRoutes } from './modules/places/routes.js';
import { registerAccountRoutes } from './modules/finance/accounts.js';
import { registerAiGovernanceRoutes } from './modules/ai/governance.js';
import { registerNotificationRoutes } from './modules/notifications/routes.js';
import { registerTemplateRoutes } from './modules/notifications/templates.js';
import { registerApiKeyRoutes } from './modules/reports/api-keys.js';
import { registerAnnouncementRoutes } from './modules/announcements/routes.js';
import { registerTutorialVideoRoutes } from './modules/tutorial/routes.js';
import { registerMerchantRoutes } from './modules/merchant/routes.js';
import { registerMerchantApplicationRoutes } from './modules/merchant/applications.js';
import { registerMarketplaceRoutes } from './modules/marketplace/routes.js';
import { createMarketplaceService } from './modules/marketplace/service.js';
import { registerSettingsRoutes } from './modules/settings/service.js';
import { registerAppIconRoutes } from './modules/settings/app-icons.js';
import { registerCompanySiteRoutes } from './modules/settings/company-site.js';
import { createMessagingSettings, registerMessagingRoutes, type MessagingSettings } from './modules/settings/messaging.js';
import { createSystemStatus, registerSystemRoutes } from './modules/settings/system.js';
import { createMonitoring, registerMonitoringRoutes, type Monitoring } from './modules/monitoring/service.js';
import { createRequestMetrics } from './modules/monitoring/metrics.js';
import { createRelease, registerReleaseRoutes, STAGING_APPS, type Release } from './modules/release/service.js';
import { registerInsightRoutes } from './modules/insights/service.js';
import { registerDriverChangeRoutes } from './modules/drivers/changes.js';
import { registerDriverRoutes } from './modules/drivers/routes.js';
import { registerClaimRoutes } from './modules/finance/claims.js';
import { registerLeaveRoutes } from './modules/finance/leaves.js';
import { registerFinanceRoutes } from './modules/finance/routes.js';
import { registerRefundRoutes } from './modules/finance/refunds.js';
import { registerMoneyMapRoutes } from './modules/finance/money-map.js';
import { registerReconciliationRoutes } from './modules/finance/reconciliation.js';
import { registerQrisRoutes } from './modules/finance/qris.js';
import { registerAttendanceRoutes } from './modules/hr/attendance.js';
import { createDutyPhoneService, registerDutyPhoneRoutes } from './modules/hr/duty-phone.js';
import { registerDutyPhoneAccountRoutes } from './modules/hr/duty-phone-account.js';
import { registerPayrollRoutes } from './modules/hr/payroll.js';
import { registerStaffKasbonRoutes } from './modules/hr/kasbon.js';
import { registerDriverKasbonRoutes } from './modules/finance/driver-kasbon.js';
import { registerMasterRoutes } from './modules/master/routes.js';
import { registerRegionMapRoutes } from './modules/regionmap/routes.js';
import { registerOrderRoutes } from './modules/orders/routes.js';
import { createRainSatellite, rainSatelliteOff, type RainSatellite } from './modules/weather/rain-satellite.js';
import { registerRouteSuggestRoutes } from './modules/orders/route-suggest.js';
import { registerCustomerAddressRoutes } from './modules/customer-addresses/routes.js';
import { registerPortalRoutes } from './modules/portal/routes.js';
import { registerInsightReportRoutes } from './modules/reports/insights.js';
import { registerDriverRiskRoutes } from './modules/insights/driver-risk.js';
import { registerGacorRoutes } from './modules/drivers/gacor.js';
import { registerGameRoutes } from './modules/game/routes.js';
import { registerVoucherRoutes } from './modules/vouchers/routes.js';
import { registerMonthlyRewardRoutes } from './modules/rewards/monthly.js';
import { registerPartnerRoutes } from './modules/partners/routes.js';
import { registerAnomalyRoutes } from './modules/insights/anomalies.js';
import { registerAuditLogRoutes } from './modules/audit/service.js';
import { registerSupportRoutes } from './modules/support/service.js';
import { registerChatRoutes } from './modules/chat/routes.js';
import { registerPushRoutes } from './modules/push/routes.js';
import { registerRealtimeRoutes } from './modules/realtime/routes.js';
import type { Lifecycle } from './shared/lifecycle.js';
import { configureCustomerPush } from './modules/notifications/customer-push.js';
import { registerRbacRoutes } from './modules/rbac/routes.js';
import { registerStaffAccountRoutes } from './modules/rbac/staff.js';
import { registerStaffInviteRoutes } from './modules/rbac/staff-invites.js';
import { registerPersonDataRoutes } from './modules/rbac/person-data.js';
import { AppError } from './shared/errors.js';
import { ProviderError } from './adapters/otp-provider.js';
import { normalizeWhatsapp, requestId } from './shared/security.js';
import { errorTrace } from './shared/error-trace.js';
import { captureError, startRequestTrace, type RequestTrace } from './shared/sentry.js';
import { isHealthy, runHealthChecks } from './modules/health/checks.js';

const phone = z.string().min(8).max(30).transform(normalizeWhatsapp).pipe(z.string().regex(/^\+[1-9]\d{7,14}$/));
const guestSchema = z.object({ whatsapp_number: phone, name: z.string().trim().min(1).max(120) }).strict();
const otpRequestSchema = z.object({ whatsapp_number: phone, purpose: z.literal('LOGIN') }).strict();
const otpVerifySchema = z.object({ challenge_id: z.string().uuid(), otp: z.string().regex(/^\d{6}$/), device: z.object({ name: z.string().trim().min(1).max(100), platform: z.string().trim().min(1).max(30) }).strict() }).strict();
const customerLoginRequestSchema = z.object({ whatsapp_number: phone }).strict();
const customerRegisterRequestSchema = z.object({ whatsapp_number: phone, name: z.string().trim().min(2).max(120), address: z.string().trim().min(5).max(300), region_name: z.string().trim().min(2).max(120) }).strict();
const customerRegisterCompleteSchema = customerRegisterRequestSchema.extend({ challenge_id: z.string().uuid(), otp: z.string().regex(/^\d{6}$/), device: z.object({ name: z.string().trim().min(1).max(100), platform: z.string().trim().min(1).max(30) }).strict() }).strict();
const emailOtpRequestSchema = z.object({ email: z.string().trim().toLowerCase().email().max(200) }).strict();
const emailOtpVerifySchema = z.object({ challenge_id: z.string().uuid(), otp: z.string().regex(/^\d{6}$/), device: z.object({ name: z.string().trim().min(1).max(100), platform: z.string().trim().min(1).max(30) }).strict() }).strict();
const guestConvertSchema = z.object({ challenge_id: z.string().uuid(), otp: z.string().regex(/^\d{6}$/), device: z.object({ name: z.string().trim().min(1).max(100), platform: z.string().trim().min(1).max(30) }).strict() }).strict();
const pagingSchema = z.object({ limit: z.coerce.number().int().min(1).max(100).default(25), cursor: z.string().max(500).optional(), page: z.coerce.number().int().min(1).max(10_000).optional() }).strict();

export type AppOptions = { orderParser?: OrderParser; orderAssistant?: OrderParser | null; financeAdvisor?: FinanceAdvisor | null; messaging?: MessagingSettings; googleFetcher?: typeof fetch; emailFetcher?: typeof fetch; fonnteFetcher?: typeof fetch; monitoring?: Monitoring; release?: Release; overpassFetcher?: Parameters<typeof registerRegionMapRoutes>[3]; routeFetcher?: typeof fetch; rainSatellite?: RainSatellite; rainPhotoAssessor?: RainPhotoAssessor; notaReader?: NotaReader | null; lifecycle?: Lifecycle };

export async function buildApp(config: Config, options: AppOptions = {}): Promise<FastifyInstance> {
  const resources = createDatabase(config.databaseUrl, config.dbPoolMax);
  const messaging = options.messaging ?? createMessagingSettings(resources.db, config);
  // The test suite never asks the real satellite; a test that needs rain brings its own.
  const rainSatellite = options.rainSatellite ?? (config.nodeEnv === 'test' ? rainSatelliteOff : createRainSatellite());
  const monitoring = options.monitoring ?? createMonitoring({ db: resources.db, config, messaging, metrics: createRequestMetrics(), rainSatellite });
  const release = options.release ?? createRelease({ db: resources.db });
  const service = createAuthService(resources.db, config, messaging, options.emailFetcher ? { fetcher: options.emailFetcher } : {});
  const waLoginSettings = createWaLoginSettings(resources.db, config, messaging, options.fonnteFetcher ? { fetcher: options.fonnteFetcher } : {});
  const waLogin = createWaLoginService(resources.db, config, service, waLoginSettings);
  const closure = createAccessClosure(resources.db);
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
  await app.register(helmet, { contentSecurityPolicy: { directives: { defaultSrc: ["'self'"], scriptSrc: ["'self'", "'wasm-unsafe-eval'"], styleSrc: ["'self'"], fontSrc: ["'self'"], imgSrc: ["'self'", 'data:', 'blob:', ...mapSources], connectSrc: ["'self'", ...mapSources], workerSrc: ["'self'", 'blob:'], childSrc: ["'self'", 'blob:'], manifestSrc: ["'self'", 'blob:'], objectSrc: ["'none'"], frameAncestors: config.embedAncestors?.length ? ["'self'", ...config.embedAncestors] : ["'none'"], ...(config.stagingLogin ? { frameSrc: ["'self'", ...Object.values(STAGING_APPS).map((app) => app.origin)] } : {}) } }, ...(config.embedAncestors?.length ? { xFrameOptions: false } : {}) });
  await app.register(cors, { origin: config.corsOrigins ?? [config.allowedOrigin] });
  // The default budget is a production anti-abuse limit; the test suite runs many legitimate sequential admin
  // requests per file well within a few seconds of wall-clock time, so it needs a much higher ceiling to avoid
  // spurious 429s that have nothing to do with the behavior under test.
  // One page load fetches 100+ script modules, so counting static files in this budget made a plain refresh return
  // RATE_LIMITED. Only real requests (API, invoice pages) are counted.
  const STATIC_PREFIXES = ['/assets/', '/icons/', '/fonts/', '/brand/', '/vendor/', '/daftar/', '/gabung/', '/daftar-staf/', '/pratinjau/', '/game/'];
  const STATIC_FILES = new Set(['/', '/index.html', '/manifest.webmanifest', '/sw.js', '/portal-sw.js', '/push-handlers.js', '/boot-guard.js', '/favicon.ico', '/panel', '/marketplace', '/game', '/riwayat', '/masuk', '/daftar']);
  // Signed-in requests are counted per session (a hash of the bearer token), not per address: drivers and staff who share one
  // office/base network or one mobile-carrier address (CGNAT) used to share a single 100/min bucket. The token is only an
  // opaque value checked against the database later, so anyone can send made-up tokens to open new buckets; that is why every
  // address also has a hard ceiling (IP_CEILING_PER_MINUTE) across all its tokens.
  const IP_CEILING_PER_MINUTE = config.nodeEnv === 'test' ? 20_000 : 1500;
  const ipWindows = new Map<string, { count: number; resetAt: number }>();
  const sessionBucket = (request: FastifyRequest): string | null => {
    const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(request.headers.authorization ?? '');
    return match ? 'session:' + createHash('sha256').update(match[1]!).digest('hex').slice(0, 24) : null;
  };
  const isCounted = (request: FastifyRequest): boolean => {
    if (config.rateLimitAllowIps?.includes(request.ip)) return false;
    const path = request.url.split('?')[0] ?? '';
    return !(STATIC_FILES.has(path) || STATIC_PREFIXES.some((prefix) => path.startsWith(prefix)));
  };
  // Hanya berkas aset yang tetap dilayani saat ditutup; halaman (/, /masuk, /marketplace, /gabung/ dst.) menampilkan halaman tertutup.
  const CLOSED_PASS_PREFIXES = ['/assets/', '/icons/', '/fonts/', '/brand/', '/vendor/'];
  const CLOSED_PASS_FILES = new Set(['/manifest.webmanifest', '/sw.js', '/portal-sw.js', '/push-handlers.js', '/boot-guard.js', '/favicon.ico']);
  // Mode Tutup Akses (Cak Ed, 15 Des 2026): sampai waktu pembukaan, portal pelanggan, driver, dan merchant tertutup; portal admin hanya untuk Owner
  // (login dibatasi di allowedRolesFor, sesi lama ditolak di authenticate). Kesehatan server dan berkas statis tetap jalan.
  app.addHook('onRequest', async (request, reply) => {
    // Health and static files are never closed, so they do not wait for the database either: Caddy takes every portal offline when /health/live is late.
    const path = request.url.split('?')[0] ?? '';
    if (path.startsWith('/health') || path.startsWith('/api/v1/health') || CLOSED_PASS_FILES.has(path) || CLOSED_PASS_PREFIXES.some((prefix) => path.startsWith(prefix))) return;
    await closure.refresh();
    if (!closure.active()) return;
    const kind = portalKindOf(config, request.headers.host);
    if (kind === 'other' || kind === 'admin') return;
    const state = closure.current();
    if (path.startsWith('/api/')) {
      return reply.code(503).send({ error: { code: 'ACCESS_CLOSED', message: state?.message || 'Aplikasi sedang ditutup sementara.', details: { opens_at: state?.opens_at ?? null }, request_id: request.id }, meta: { request_id: request.id } });
    }
    return reply.code(503).header('content-type', 'text/html; charset=utf-8').header('cache-control', 'no-store').send(closedPage(state));
  });
  app.addHook('onRequest', async (request, reply) => {
    if (!sessionBucket(request) || !isCounted(request)) return;
    const now = Date.now();
    if (ipWindows.size > 5000) for (const [key, window] of ipWindows) if (window.resetAt <= now) ipWindows.delete(key);
    let window = ipWindows.get(request.ip);
    if (!window || window.resetAt <= now) { window = { count: 0, resetAt: now + 60_000 }; ipWindows.set(request.ip, window); }
    window.count += 1;
    if (window.count > IP_CEILING_PER_MINUTE) {
      reply.header('retry-after', Math.ceil((window.resetAt - now) / 1000));
      throw new AppError(429, 'RATE_LIMITED', 'Terlalu banyak permintaan. Coba lagi sebentar.');
    }
  });
  await app.register(rateLimit, {
    max: config.nodeEnv === 'test' ? 2000 : 100, timeWindow: '1 minute',
    // Public routes are counted per address: the Bearer header is not checked there, so a random token per request would otherwise get a fresh bucket each time.
    keyGenerator: (request) => (request.url.startsWith('/api/v1/public/') ? null : sessionBucket(request)) ?? request.ip,
    allowList: (request) => { if (config.rateLimitAllowIps?.includes(request.ip)) return true; const path = request.url.split('?')[0] ?? ''; return path === '/health/route' || STATIC_FILES.has(path) || STATIC_PREFIXES.some((prefix) => path.startsWith(prefix)); },
  });
  // `/` is routed by host below (marketplace on the customer host, the portal app on the portal hosts), so the static plugin must not claim it.
  // Pictures and fonts keep their address across deploys, so the phone may keep a copy for a while instead of asking about each one
  // on every visit (scripts and styles have their own versioned, immutable address below).
  await app.register(fastifyStatic, { root: join(process.cwd(), 'public'), wildcard: false, index: false, setHeaders: (reply, filePath) => {
    const policy = staticCachePolicy(filePath);
    if (policy) reply.header('cache-control', policy);
  } });
  // Versioned, immutable copies of the built web assets (see shared/asset-version.ts). A stale version (an old tab after a deploy)
  // still gets the current file, but is not cached, so nothing wrong is ever pinned in a browser under an old name.
  app.get('/assets/:version/*', async (request, reply) => {
    const { version, '*': rest } = request.params as { version: string; '*': string };
    if (!/^v[0-9a-f]{10}$/.test(version) || !rest) return reply.callNotFound();
    return reply.sendFile('assets/' + rest, version === assetVersion() ? { maxAge: 31_536_000_000, immutable: true } : { maxAge: 0 });
  });
  // Request counters for the Owner's Monitoring page (health probes and the page's own polling are not traffic worth counting).
  const traces = new WeakMap<object, RequestTrace>();
  app.addHook('onRequest', async (request) => { traces.set(request, startRequestTrace(request.method, request.url)); });
  app.addHook('onResponse', async (request, reply) => { traces.get(request)?.finish(reply.statusCode, request.routeOptions.url); });
  app.addHook('onResponse', async (request, reply) => { if (!request.url.startsWith('/health') && !request.url.startsWith('/api/v1/health') && !request.url.startsWith('/api/v1/admin/monitoring')) monitoring.metrics.record(reply.statusCode, reply.elapsedTime); });
  app.addHook('onRequest', async (request, reply) => { reply.header('x-request-id', request.id); if (request.url.startsWith('/api/')) reply.header('cache-control', 'no-store'); });
  app.setErrorHandler((error, request, reply) => {
    let status = 500; let code = 'INTERNAL_ERROR'; let message = 'Terjadi kesalahan internal.'; let details: unknown = null;
    const httpStatus = (error as { statusCode?: number }).statusCode;
    if (error instanceof ZodError) { status = 400; code = 'VALIDATION_ERROR'; message = 'Input tidak valid.'; details = error.issues.map(issue => ({ field: issue.path.join('.'), code: issue.code })); }
    else if (error instanceof AppError) { status = error.statusCode; code = error.code; message = error.message; details = error.details; }
    else if (error instanceof ProviderError) { status = 502; code = 'PROVIDER_ERROR'; message = 'Layanan pengiriman OTP belum tersedia. Coba lagi nanti.'; }
    else if (httpStatus === 429) { status = 429; code = 'RATE_LIMITED'; message = 'Terlalu banyak permintaan. Coba lagi nanti.'; }
    else if (httpStatus === 413) { status = 413; code = 'PAYLOAD_TOO_LARGE'; message = 'Ukuran kiriman terlalu besar. Perkecil foto lalu coba lagi.'; }
    else if (httpStatus && httpStatus >= 400 && httpStatus < 500) { status = httpStatus; code = 'VALIDATION_ERROR'; message = 'Permintaan tidak valid.'; }
    if (status >= 500) { request.log.error({ code, request_id: request.id, method: request.method, route: request.routeOptions.url, ...errorTrace(error) }, 'request failed'); captureError(error); }
    return reply.code(status).send({ error: { code, message, details, request_id: request.id }, meta: { request_id: request.id } });
  });
  app.setNotFoundHandler((request, reply) => reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Endpoint tidak ditemukan.', details: null, request_id: request.id }, meta: { request_id: request.id } }));
  const live = async () => ({ status: 'ok' });
  for (const path of ['/health', '/health/live', '/api/v1/health/live']) app.get(path, live);
  // For Caddy's choice between two app containers during a rolling deploy: 503 until this process has reached the database
  // once, and again as soon as it is shutting down. Deliberately not tied to the database after that (see deploy/Caddyfile).
  let warmed = false;
  app.get('/health/route', async (_request, reply) => {
    if (!options.lifecycle?.draining() && !warmed) warmed = (await runHealthChecks(resources.db)).db!.status === 'ok';
    const open = warmed && !options.lifecycle?.draining();
    return reply.code(open ? 200 : 503).send({ status: open ? 'ok' : 'unavailable' });
  });
  for (const path of ['/health/ready', '/api/v1/health/ready']) app.get(path, async (_request, reply) => {
    const checks = await runHealthChecks(resources.db);
    const healthy = isHealthy(checks);
    return reply.code(healthy ? 200 : 503).send({ status: healthy ? 'ok' : 'unavailable', database: checks.db!.status === 'ok' ? 'ready' : 'unavailable', checks });
  });
  const authenticate = (request: FastifyRequest) => {
    const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(request.headers.authorization ?? '');
    if (!match) throw new AppError(401, 'UNAUTHENTICATED', 'Sesi diperlukan.');
    return service.authenticate(match[1]!).then(async (principal) => {
      if (closure.active() && !(await closure.isOwner(principal.userId))) throw new AppError(423, 'ACCESS_CLOSED', closure.current()?.message || 'Aplikasi sedang ditutup sementara. Hanya Owner yang dapat masuk.');
      return principal;
    });
  };
  // Registered before the other routes: its request hooks collect realtime events for every write below.
  registerRealtimeRoutes(app, resources.db, config, authenticate);
  configureCustomerPush({ tokenSecret: config.tokenSecret, baseUrl: config.allowedOrigin });
  const result = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  // Sign-in routes also count per address, never per (unchecked) Bearer token.
  const authLimit = { config: { rateLimit: { max: 10, timeWindow: '1 minute', keyGenerator: (request: FastifyRequest) => request.ip } } };
  const allowedRolesFor = (request: FastifyRequest) => (closure.active() ? ['OWNER'] : signInRoles(config, portalKindOf(config, request.headers.host)));
  /** Roles of the dedicated portal host (admin/driver/merchant) a request came in on; null on the customer host or anywhere else. */
  const portalOnlyRolesFor = (request: FastifyRequest) => { const kind = portalKindOf(config, request.headers.host); return kind === 'admin' || kind === 'driver' || kind === 'merchant' ? (closure.active() ? ['OWNER'] : signInRoles(config, kind)) : null; };
  app.post('/api/v1/auth/guest', authLimit, async (request, reply) => { const input = guestSchema.parse(request.body); return reply.code(201).send(result(request, await service.guest(input.whatsapp_number, input.name, request.id))); });
  // With the reversed sign-in on (wa-login.ts) no code is sent to anyone any more, so every route that sends or checks one is closed.
  const whatsappCodeOn = async () => !(await waLoginSettings.enabled()) && messaging.whatsappOtpAllowed();
  const assertWhatsappOtp = async () => { if (!(await whatsappCodeOn())) throw new AppError(503, 'WHATSAPP_OTP_FROZEN', 'Masuk dengan kode WhatsApp sedang dinonaktifkan sementara.'); };
  app.post('/api/v1/auth/otp/request', authLimit, async (request, reply) => { await assertWhatsappOtp(); const input = otpRequestSchema.parse(request.body); return reply.code(202).send(result(request, await service.requestOtp(input.whatsapp_number, request.id, portalOnlyRolesFor(request)))); });
  const secureCookie = config.nodeEnv === 'production';
  app.post('/api/v1/auth/otp/verify', authLimit, async (request, reply) => {
    await assertWhatsappOtp();
    const input = otpVerifySchema.parse(request.body);
    const { refresh, ...data } = await service.verifyOtp({ challengeId: input.challenge_id, code: input.otp }, input.device, request.id, undefined, allowedRolesFor(request), portalOnlyRolesFor(request), portalKindOf(config, request.headers.host) === 'app');
    if (refresh) reply.header('set-cookie', [refreshCookie(refresh.token, refresh.max_age_seconds, secureCookie), hintCookie(refresh.max_age_seconds, secureCookie)]);
    return result(request, data);
  });
  // Customer sign-in is WhatsApp only (Owner, 25 Okt 2026): a registered number gets a login code; an unknown number is told to register first (name, number, address, region) and only then receives a code.
  const customerOnly = (request: FastifyRequest) => { if (portalOnlyRolesFor(request)) throw new AppError(403, 'PORTAL_NOT_ALLOWED', 'Masuk pelanggan hanya tersedia di halaman pelanggan.'); };
  const assertCustomerOtpBudget = createCustomerOtpGuard(resources.db, config.nodeEnv === 'test' ? { perIpHour: 10_000, perIpDay: 10_000, totalDay: 10_000 } : defaultCustomerOtpLimits, (total) => app.log.warn({ total }, 'customer OTP daily cap reached: possible abuse of the WhatsApp sender, check Fonnte quota'));
  app.post('/api/v1/auth/customer/otp/request', authLimit, async (request, reply) => {
    customerOnly(request); await assertWhatsappOtp(); await assertCustomerOtpBudget(request);
    const input = customerLoginRequestSchema.parse(request.body);
    if (!(await service.phoneHasAccount(input.whatsapp_number))) return reply.code(200).send(result(request, { registered: false }));
    return reply.code(202).send(result(request, { registered: true, ...(await service.requestOtp(input.whatsapp_number, request.id)) }));
  });
  app.post('/api/v1/auth/customer/register/otp', authLimit, async (request, reply) => {
    customerOnly(request); await assertWhatsappOtp(); await assertCustomerOtpBudget(request);
    const input = customerRegisterRequestSchema.parse(request.body);
    if (await service.phoneHasAccount(input.whatsapp_number)) throw new AppError(409, 'IDENTITY_VERIFICATION_REQUIRED', 'Nomor WhatsApp ini sudah terdaftar. Silakan masuk dengan kode WhatsApp.');
    return reply.code(202).send(result(request, await service.requestOtp(input.whatsapp_number, request.id)));
  });
  app.post('/api/v1/auth/customer/register/complete', authLimit, async (request, reply) => {
    customerOnly(request); await assertWhatsappOtp();
    const input = customerRegisterCompleteSchema.parse(request.body);
    const { refresh, ...data } = await service.completeCustomerSignup(null, input.whatsapp_number, input.name, { challengeId: input.challenge_id, code: input.otp }, input.device, request.id, { address: input.address, regionName: input.region_name });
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
      // Only a refused cookie is removed. After a server fault (database busy, restart) the session is still good and the app tries again.
      if (error instanceof AppError && error.statusCode === 401) reply.header('set-cookie', [clearRefreshCookie(secureCookie), clearHintCookie(secureCookie)]);
      throw error;
    }
  });
  app.post('/api/v1/auth/guest/convert', authLimit, async request => {
    await assertWhatsappOtp();
    const principal = await authenticate(request);
    if (!principal.guest || !principal.customerId) throw new AppError(409, 'INVALID_STATE', 'Sesi Guest diperlukan.');
    const input = guestConvertSchema.parse(request.body);
    const { refresh: converted, ...data } = await service.verifyOtp({ challengeId: input.challenge_id, code: input.otp }, input.device, request.id, principal.customerId);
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
  registerWaLoginRoutes(app, waLogin, waLoginSettings, service, config, authenticate);
  registerGoogleAuthRoutes(app, googleAuth, config, authenticate, { codeOn: whatsappCodeOn, codeDelivers: () => messaging.otpDelivers(), inboundOn: () => waLoginSettings.enabled(), inboundShown: () => waLoginSettings.available() });
  registerPasswordRoutes(app, createPasswordAuthService(resources.db, config, service), config, authenticate);
  registerStagingLoginRoutes(app, service, config);
  const stepUpPins = createStepUpPinService(resources.db, config, service);
  registerStepUpPinRoutes(app, stepUpPins, authenticate);
  registerRbacRoutes(app, resources.db, authenticate);
  registerStaffAccountRoutes(app, resources.db, authenticate);
  registerPersonDataRoutes(app, resources.db, authenticate);
  const storage = config.objectStorage
    ? createObjectStorage({ bucket: config.objectStorage.bucket, client: createR2Client(config.objectStorage) })
    : createLocalStorage(config.storageDir ?? join(process.cwd(), 'storage'));
  // Video tutorial: berkas besar disimpan di bucket media yang sama (R2) agar tidak memenuhi disk server.
  const videoStorage = config.objectStorage
    ? createObjectVideoStorage({ bucket: config.objectStorage.bucket, client: createR2Client(config.objectStorage) })
    : createLocalVideoStorage(config.storageDir ?? join(process.cwd(), 'storage'));
  registerTutorialVideoRoutes(app, resources.db, videoStorage, config, authenticate);
  registerDriverRoutes(app, resources.db, storage, authenticate);
  registerDriverChangeRoutes(app, resources.db, storage, authenticate);
  registerMasterRoutes(app, resources.db, authenticate);
  registerRegionMapRoutes(app, resources.db, authenticate, options.overpassFetcher);
  registerCatalogRoutes(app, resources.db, authenticate);
  registerCollectorRoutes(app, resources.db, storage, authenticate);
  registerMerchantOutletRoutes(app, resources.db, authenticate);
  registerOutletTidyRoutes(app, resources.db, authenticate);
  registerImportRoutes(app, resources.db, storage, authenticate);
  registerInsightRoutes(app, resources.db, authenticate);
  registerDriverRiskRoutes(app, resources.db, authenticate);
  registerGacorRoutes(app, resources.db, authenticate);
  registerMonthlyRewardRoutes(app, resources.db, authenticate);
  registerGameRoutes(app, resources.db, authenticate);
  registerVoucherRoutes(app, resources.db, authenticate);
  registerAnomalyRoutes(app, resources.db, authenticate);
  registerSettingsRoutes(app, resources.db, storage, authenticate);
  registerAppIconRoutes(app, resources.db, storage, config, authenticate);
  registerCompanySiteRoutes(app, resources.db, storage, config.companySiteDir, authenticate);
  registerMessagingRoutes(app, messaging, authenticate);
  registerSystemRoutes(app, createSystemStatus(resources.db, storage, config, messaging), authenticate);
  registerMonitoringRoutes(app, monitoring, authenticate);
  registerReleaseRoutes(app, release, authenticate);
  registerDashboardRoutes(app, resources.db, authenticate);
  registerReportRoutes(app, resources.db, authenticate);
  registerInsightReportRoutes(app, resources.db, authenticate);
  registerExpenseRoutes(app, resources.db, authenticate);
  registerPeriodLockRoutes(app, resources.db, authenticate);
  registerAccountingRoutes(app, resources.db, authenticate);
  registerIncomeRoutes(app, resources.db, authenticate);
  registerPlacesRoutes(app, config, undefined, resources.db, authenticate);
  registerAccountRoutes(app, resources.db, authenticate);
  registerAiGovernanceRoutes(app, resources.db, authenticate);
  registerReconciliationRoutes(app, resources.db, authenticate);
  registerQrisRoutes(app, resources.db, authenticate);
  registerMoneyMapRoutes(app, resources.db, authenticate);
  registerAttendanceRoutes(app, resources.db, storage, authenticate);
  registerDutyPhoneRoutes(app, createDutyPhoneService(resources.db, storage, stepUpPins), authenticate);
  registerDutyPhoneAccountRoutes(app, resources.db, authenticate);
  registerPayrollRoutes(app, resources.db, storage, authenticate);
  registerStaffKasbonRoutes(app, resources.db, storage, authenticate);
  registerDriverKasbonRoutes(app, resources.db, storage, authenticate);
  registerOperationRoutes(app, resources.db, authenticate, config);
  registerNotificationRoutes(app, resources.db, authenticate);
  registerTemplateRoutes(app, resources.db, authenticate);
  registerApiKeyRoutes(app, resources.db, authenticate);
  registerAnnouncementRoutes(app, resources.db, storage, authenticate);
  registerMerchantRoutes(app, resources.db, storage, authenticate);
  registerMerchantApplicationRoutes(app, resources.db, authenticate, storage);
  registerStaffInviteRoutes(app, resources.db, authenticate, storage);
  // Map style for the public registration pin (no login needed; the style itself is public).
  app.get('/api/v1/public/map-config', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (request) => ({ data: config.map ? { style_url: config.map.styleUrl, attribution: config.map.attribution } : null, meta: { request_id: request.id } }));
  registerMarketplaceRoutes(app, resources.db);
  // Chat WhatsApp selalu dibaca pembaca lokal lebih dulu, jadi form tetap terisi tanpa AI. AI bawaan server (Groq atau Gemini) hanya melengkapi yang kosong; AI yang disetel Owner
  // (Pengaturan > Parser Order) dipakai lebih dulu bila aktif. (Claude is kept only for the finance advisor.)
  const orderParser = options.orderParser ?? createRuleParser();
  const orderAssistant = options.orderAssistant !== undefined ? options.orderAssistant
    : !options.orderParser ? createOrderAssistant({ ...config, groqModel: config.groqModel ?? DEFAULT_GROQ_MODEL, geminiModel: config.geminiModel ?? DEFAULT_GEMINI_MODEL }) : null;
  const financeAdvisor = options.financeAdvisor !== undefined ? options.financeAdvisor : (config.aiApiKey ? createFinanceAdvisor({ apiKey: config.aiApiKey, model: config.aiParserModel ?? 'claude-haiku-4-5-20251001' }) : null);
  registerAdvisorRoutes(app, resources.db, financeAdvisor, authenticate);
  const orderParserSettings = createOrderParserSettings(resources.db, config.tokenSecret);
  registerOrderParserSettings(app, resources.db, orderParserSettings, authenticate);
  registerMinBalanceSettings(app, resources.db, authenticate);
  registerSoundSettings(app, resources.db, authenticate);
  registerRouteFareRoutes(app, resources.db, authenticate, options.routeFetcher);
  registerRouteDetectRoutes(app, resources.db, authenticate, options.routeFetcher);
  registerRoutePlacesRoutes(app, resources.db, authenticate, options.routeFetcher);
  registerOpsPayRules(app, resources.db, authenticate);
  registerProgressGapSettings(app, resources.db, config.progressGapSeconds ?? 0, authenticate);
  registerOfficeLocationSettings(app, resources.db, authenticate);
  registerCustomerNotificationSwitch(app, resources.db, authenticate);
  registerWhatsappSwitches(app, resources.db, authenticate);
  registerExtraRecipients(app, resources.db, authenticate);
  registerParserRoutes(app, resources.db, orderParser, authenticate, orderParserSettings, orderAssistant);
  // Ed Send photo check: advice from Gemini only (Owner, 5 Okt 2026); the driver's own measurement stays the record.
  const itemAssessor = config.geminiApiKey ? createGeminiItemAssessor({ apiKey: config.geminiApiKey, model: config.geminiModel ?? DEFAULT_GEMINI_MODEL }) : disabledItemAssessor;
  registerItemAssessRoutes(app, resources.db, itemAssessor, authenticate);
  registerFinanceRoutes(app, resources.db, storage, authenticate);
  registerClaimRoutes(app, resources.db, storage, authenticate);
  registerLeaveRoutes(app, resources.db, storage, authenticate);
  registerRefundRoutes(app, resources.db, storage, authenticate);
  // Weather photos of the charge hujan: the same Gemini, advice for the driver and Admin (Cak Ed, 22 Des 2026).
  const rainPhotoAssessor = options.rainPhotoAssessor ?? (config.geminiApiKey ? createGeminiRainPhotoAssessor({ apiKey: config.geminiApiKey, model: config.geminiModel ?? DEFAULT_GEMINI_MODEL }) : disabledRainPhotoAssessor);
  // Cadangan AI untuk foto nota: hanya bila kunci Groq ada; pembaca utamanya berjalan di HP driver (Cak Ed, 28 Des 2026).
  const notaReader = options.notaReader !== undefined ? options.notaReader
    : config.groqApiKey ? createGroqNotaReader({ apiKey: config.groqApiKey, model: config.groqVisionModel ?? DEFAULT_GROQ_VISION_MODEL }) : null;
  const orderService = registerOrderRoutes(app, resources.db, storage, config, authenticate, { rainSatellite, rainPhotoAssessor, notaReader });
  registerPartnerRoutes(app, resources.db, storage, authenticate, (principal, input) => orderService.quote(principal, input));
  registerRouteSuggestRoutes(app, resources.db, authenticate, options.routeFetcher);
  registerCustomerAddressRoutes(app, resources.db, authenticate);
  registerPortalRoutes(app, resources.db, config, storage, authenticate);
  registerSupportRoutes(app, resources.db, config, authenticate);
  registerAuditLogRoutes(app, resources.db, authenticate);
  registerChatRoutes(app, resources.db, config, authenticate);
  registerPushRoutes(app, resources.db, config, authenticate);
  // Each host shows only its own face: the customer host (app.) has the marketplace and the registration forms, every
  // dedicated portal host (admin./driver./merchant.) has only the portal app. A page that belongs to another host is sent there.
  const isPortalHost = (request: FastifyRequest) => ['admin', 'driver', 'merchant'].includes(portalKindOf(config, request.headers.host));
  const appOrigin = config.allowedOrigin.replace(/\/+$/, '');
  // Pages are sent with link-preview tags and favicon for the host they were requested on (see share-meta.ts).
  const sendPage = (request: FastifyRequest, reply: FastifyReply, file: string, own?: { title: string; description: string; image?: string }) =>
    reply.type('text/html; charset=utf-8').send(renderHtml(file, portalKindOf(config, request.headers.host), request.headers.host, own));
  const MARKETPLACE_FACE = { title: 'Marketplace · Cak Ed', description: 'Belanja di Marketplace Cak Ed: pesan dari Merchant Food dan Shop favorit Anda.', image: '/brand/logo.png' };
  // Side panel Chrome (Cak Ed, 29 Des 2026): only this page may be framed, and only by the Cak Ed extension. Every other
  // page keeps the global frame-ancestors rule.
  app.get('/panel', async (request, reply) => {
    const kind = portalKindOf(config, request.headers.host);
    if (kind !== 'admin' && kind !== 'other') return reply.redirect('/');
    const policy = String(reply.getHeader('content-security-policy') ?? '');
    reply.header('content-security-policy', policy.replace(/frame-ancestors [^;]*/, "frame-ancestors " + PANEL_EXTENSION_ORIGIN));
    reply.removeHeader('x-frame-options');
    return sendPage(request, reply, 'index.html');
  });
  app.get('/favicon.ico', async (_request, reply) => reply.sendFile('icons/icon-192.png'));
  app.get('/', async (request, reply) => sendPage(request, reply, portalKindOf(config, request.headers.host) === 'app' ? 'marketplace.html' : 'index.html', portalKindOf(config, request.headers.host) === 'app' ? MARKETPLACE_FACE : undefined));
  // One address per new driver applicant (sent to admins by WhatsApp): the page carries a link preview with the applicant's
  // selfie and then forwards to that applicant's review popup. The id is a random UUID (the address is the secret) and the
  // preview exists only while the application is still open for review and at most 14 days old (audit 7 Nov 2026, N4); the selfie is the only document ever shown here.
  const applicantParams = z.object({ id: z.string().uuid() });
  const openApplicant = async (id: string) => {
    const [row] = await resources.db.select({ name: driverApplications.fullName, region: driverApplications.regionName, selfie: driverApplications.selfieAssetId })
      .from(driverApplications).where(and(eq(driverApplications.id, id), inArray(driverApplications.status, ['PENDING', 'INTERVIEW']), gte(driverApplications.submittedAt, new Date(Date.now() - 14 * 86_400_000))));
    return row ?? null;
  };
  app.get('/driver/verifikasi/:id', async (request, reply) => {
    const { id } = applicantParams.parse(request.params);
    const kind = portalKindOf(config, request.headers.host);
    if (kind !== 'admin' && kind !== 'other') return reply.redirect(config.adminOrigin ? config.adminOrigin.replace(/\/+$/, '') + request.url : '/');
    const row = await openApplicant(id);
    const target = '/#/driver/verifikasi?buka=' + id;
    if (!row) return reply.redirect(target);
    const face = { title: 'Pendaftar Driver Baru · Cak Ed', description: row.name + ' (' + row.region + ') menunggu diperiksa. Buka untuk meninjau pendaftaran.', image: '/pratinjau/pendaftar/' + id };
    return reply.type('text/html; charset=utf-8').header('cache-control', 'no-store').header('x-robots-tag', 'noindex')
      // This page only carries the link preview and forwards: it must NOT run the app. If it did, it would use up the one-time
      // refresh cookie and then reload mid-request, so the real page afterwards found a spent cookie and showed the login.
      .send(renderHtml('index.html', kind, request.headers.host, face, `<meta http-equiv="refresh" content="0;url=${target}" />\n    <meta name="robots" content="noindex" />`).replace(/<script\b[^>]*>\s*<\/script>/g, ''));
  });
  app.get('/pratinjau/pendaftar/:id', { config: { rateLimit: { max: 60, timeWindow: '1 hour' } } }, async (request, reply) => {
    const { id } = applicantParams.parse(request.params);
    const row = await openApplicant(id);
    if (!row) return reply.code(404).send();
    const [asset] = await resources.db.select({ objectKey: fileAssets.objectKey, mimeType: fileAssets.mimeType }).from(fileAssets).where(eq(fileAssets.id, row.selfie));
    if (!asset) return reply.code(404).send();
    return reply.type(asset.mimeType).header('cache-control', 'private, max-age=300').header('x-robots-tag', 'noindex').send(await storage.read(asset.objectKey));
  });
  // Top-up and Klaim TF notices to admins carry one address per submission (same idea as the applicant address above): a page whose link
  // preview shows the proof of transfer, then forwards to that submission's review popup. The id is a random UUID, and the preview exists only
  // while the submission still waits for review and at most 3 days; once processed both addresses answer 404 and the proof stays behind login.
  const PROOF_PREVIEW_DAYS = 3;
  const proofSince = () => new Date(Date.now() - PROOF_PREVIEW_DAYS * 86_400_000);
  const openDepositProof = async (id: string) => {
    const [row] = await resources.db.select({ number: driverDeposits.depositNumber, amount: driverDeposits.amount, name: users.displayName, username: drivers.username, code: drivers.driverCode, proof: driverDeposits.proofAssetId })
      .from(driverDeposits).innerJoin(drivers, eq(drivers.id, driverDeposits.driverId)).innerJoin(users, eq(users.id, drivers.userId))
      .where(and(eq(driverDeposits.id, id), eq(driverDeposits.status, 'PENDING_REVIEW'), gte(driverDeposits.submittedAt, proofSince())));
    return row && row.proof ? { title: 'Top-up Driver · Cak Ed', description: row.number + ' dari ' + row.name + ' (' + (row.username ?? row.code) + ') sebesar Rp ' + row.amount.toLocaleString('id-ID') + ' menunggu verifikasi.', asset: row.proof, target: '/#/keuangan?tab=deposits&open=' + id } : null;
  };
  const openClaimProof = async (id: string) => {
    const [row] = await resources.db.select({ number: transferClaims.claimNumber, amount: transferClaims.totalAmount, items: transferClaims.items, name: users.displayName, username: drivers.username, code: drivers.driverCode })
      .from(transferClaims).innerJoin(drivers, eq(drivers.id, transferClaims.driverId)).innerJoin(users, eq(users.id, drivers.userId))
      .where(and(eq(transferClaims.id, id), eq(transferClaims.status, 'SUBMITTED'), gte(transferClaims.submittedAt, proofSince())));
    if (!row) return null;
    const orderIds = (row.items as { order_id: string }[]).map((item) => item.order_id);
    const [proof] = orderIds.length ? await resources.db.select({ asset: payments.proofAssetId }).from(payments).where(and(inArray(payments.orderId, orderIds), isNotNull(payments.proofAssetId))).limit(1) : [];
    return proof?.asset ? { title: 'Klaim TF Driver · Cak Ed', description: row.number + ' dari ' + row.name + ' (' + (row.username ?? row.code) + ') sebesar Rp ' + row.amount.toLocaleString('id-ID') + ' menunggu verifikasi.', asset: proof.asset, target: '/#/keuangan?tab=claims&open=' + id } : null;
  };
  const proofKinds = { 'top-up': openDepositProof, klaim: openClaimProof } as const;
  const proofParams = z.object({ kind: z.enum(['top-up', 'klaim']), id: z.string().uuid() });
  app.get('/keuangan/:kind/:id', async (request, reply) => {
    const { kind, id } = proofParams.parse(request.params);
    const portal = portalKindOf(config, request.headers.host);
    if (portal !== 'admin' && portal !== 'other') return reply.redirect(config.adminOrigin ? config.adminOrigin.replace(/\/+$/, '') + request.url : '/');
    const row = await proofKinds[kind](id);
    const target = row?.target ?? '/#/keuangan?tab=' + (kind === 'klaim' ? 'claims' : 'deposits') + '&open=' + id;
    if (!row) return reply.redirect(target);
    const face = { title: row.title, description: row.description, image: '/pratinjau/' + kind + '/' + id };
    return reply.type('text/html; charset=utf-8').header('cache-control', 'no-store').header('x-robots-tag', 'noindex')
      .send(renderHtml('index.html', portal, request.headers.host, face, `<meta http-equiv="refresh" content="0;url=${target}" />\n    <meta name="robots" content="noindex" />`).replace(/<script\b[^>]*>\s*<\/script>/g, ''));
  });
  app.get('/pratinjau/:kind/:id', { config: { rateLimit: { max: 60, timeWindow: '1 hour' } } }, async (request, reply) => {
    const { kind, id } = proofParams.parse(request.params);
    const row = await proofKinds[kind](id);
    if (!row) return reply.code(404).send();
    const [asset] = await resources.db.select({ objectKey: fileAssets.objectKey, mimeType: fileAssets.mimeType }).from(fileAssets).where(eq(fileAssets.id, row.asset));
    if (!asset) return reply.code(404).send();
    return reply.type(asset.mimeType).header('cache-control', 'private, max-age=300').header('x-robots-tag', 'noindex').send(await storage.read(asset.objectKey));
  });
  app.get('/portal/:token', async (request, reply) => {
    z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) }).parse(request.params);
    return isPortalHost(request) ? reply.redirect(appOrigin + request.url) : sendPage(request, reply, 'portal.html', { title: 'Invoice Pengiriman · Cak Ed', description: 'Cek invoice pengiriman Cak Ed dan klaim gratis ongkir Anda.', image: '/brand/logo.png' });
  });
  app.get('/interview/:token', async (request, reply) => {
    z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) }).parse(request.params);
    if (isPortalHost(request)) return reply.redirect(appOrigin + request.url);
    return sendPage(request, reply, 'interview.html', { title: 'Konfirmasi Interview · Cak Ed', description: 'Konfirmasi kehadiran Anda pada interview driver Cak Ed.', image: '/brand/logo.png' });
  });
  app.get('/riwayat', async (request, reply) => (isPortalHost(request) ? reply.redirect(appOrigin + '/riwayat') : sendPage(request, reply, 'riwayat.html', { title: 'Riwayat Order · Cak Ed', description: 'Lihat riwayat order Anda di Cak Ed.', image: '/brand/logo.png' })));
  // Store QR codes (and the catalog PDF) point here: one address per store, /toko/<slug>. The page is the Marketplace, which
  // opens that store straight away; the link preview carries the store's name.
  app.get('/toko/:slug', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (request, reply) => {
    const { slug } = z.object({ slug: z.string().trim().min(1).max(160) }).parse(request.params);
    if (isPortalHost(request)) return reply.redirect(appOrigin + request.url);
    let face = MARKETPLACE_FACE;
    try {
      const store = await createMarketplaceService(resources.db).getMerchantBySlug(slug);
      face = { ...MARKETPLACE_FACE, title: store.name + ' · Cak Ed', description: 'Lihat menu dan pesan dari ' + store.name + ' lewat Marketplace Cak Ed.' };
    } catch { /* an unknown store still opens the Marketplace, which says the store was not found */ }
    return sendPage(request, reply, 'marketplace.html', face);
  });
  // Voucher Potongan Ongkir: a QR card or shared link opens /v/<kode>; /v lists the customer's own vouchers.
  const voucherFace = { title: 'Voucher Potongan Ongkir · Cak Ed', description: 'Simpan voucher potongan ongkir Cak Ed dan pakai otomatis di pesanan berikutnya.', image: '/brand/logo.png' };
  app.get('/v', async (request, reply) => (isPortalHost(request) ? reply.redirect(appOrigin + '/v') : sendPage(request, reply, 'voucher.html', voucherFace)));
  app.get('/v/:code', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (request, reply) => {
    z.object({ code: z.string().trim().min(4).max(20) }).parse(request.params);
    return isPortalHost(request) ? reply.redirect(appOrigin + request.url) : sendPage(request, reply, 'voucher.html', voucherFace);
  });
  app.get('/game', async (request, reply) => (isPortalHost(request) ? reply.redirect(appOrigin + '/game') : sendPage(request, reply, 'game.html', { title: 'Balap Motor · Cak Ed', description: 'Main Balap Motor Cak Ed, kumpulkan skor tertinggi bulan ini dan menangkan voucher potongan ongkir.', image: '/brand/logo.png' })));
  app.get('/marketplace', async (request, reply) => (isPortalHost(request) ? reply.redirect(appOrigin + '/marketplace') : sendPage(request, reply, 'marketplace.html', MARKETPLACE_FACE)));
  // Education landing pages before the registration forms (Cak Ed, 1 Des 2026): /gabung/driver and /gabung/merchant; their "Daftar Sekarang" buttons open /daftar/<kind>.
  const landingKind = z.enum(['driver', 'merchant']);
  const landingArea = async (code?: string) => {
    const rows = await resources.db.select({ code: areas.code, name: areas.name }).from(areas).where(and(eq(areas.status, 'ACTIVE'), isNull(areas.deletedAt), ...(code ? [eq(areas.code, code.toUpperCase())] : []))).orderBy(asc(areas.createdAt)).limit(1);
    return rows[0] ?? null;
  };
  app.get('/gabung/:kind', async (request, reply) => {
    const kind = landingKind.parse((request.params as { kind: string }).kind);
    if (isPortalHost(request)) return reply.redirect(appOrigin + '/gabung/' + kind);
    // Without a code the oldest active Area is the default, so the old shared link keeps working.
    const area = await landingArea();
    return area ? reply.redirect('/gabung/' + kind + '/' + encodeURIComponent(area.code)) : reply.type('text/html; charset=utf-8').send(renderLanding(kind, { code: 'LMG', name: 'Lamongan Kota' }));
  });
  app.get('/gabung/:kind/:code', async (request, reply) => {
    const params = z.object({ kind: landingKind, code: z.string().trim().regex(/^[A-Za-z0-9_-]{2,12}$/) }).parse(request.params);
    if (isPortalHost(request)) return reply.redirect(appOrigin + '/gabung/' + params.kind + '/' + params.code);
    const area = await landingArea(params.code);
    if (!area) throw new AppError(404, 'NOT_FOUND', 'Link pendaftaran ini tidak dikenal. Periksa kode area pada link Anda.');
    return reply.type('text/html; charset=utf-8').header('cache-control', 'public, max-age=300').send(renderLanding(params.kind, area));
  });
  const daftarKind = z.object({ kind: z.enum(['driver', 'merchant']) });
  const tokenPage = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{20,64}$/) });
  app.get('/daftar/:kind', async (request, reply) => {
    const { kind } = daftarKind.parse(request.params);
    const hostKind = portalKindOf(config, request.headers.host);
    // A portal host now serves its OWN kind directly (driver.caked.id/daftar/driver), not just app.; any other
    // kind on a portal host (driver.caked.id/daftar/merchant) still redirects to app. — a host never shows a
    // registration form that is not its own (Owner, 13 Okt 2026).
    return hostKind === 'app' || hostKind === kind ? sendPage(request, reply, 'index.html') : reply.redirect(appOrigin + '/daftar/' + kind);
  });
  // Canonical short link on a portal's own host (driver.caked.id/daftar, merchant.caked.id/daftar). 'other' (dev/
  // localhost) is served like '/' and '/masuk' already are, so local development is not broken; admin./app. have
  // no single "own kind" to default to, so they fall back to the driver form on app. — same default order as
  // registrationKinds()/NAMES elsewhere in the codebase.
  app.get('/daftar', async (request, reply) => {
    const hostKind = portalKindOf(config, request.headers.host);
    return hostKind === 'driver' || hostKind === 'merchant' || hostKind === 'other' ? sendPage(request, reply, 'index.html') : reply.redirect(appOrigin + '/daftar/driver');
  });
  // Permanent staff registration link (Cak Ed, 14 Des 2026): /daftar-staf/<token>, any host; the page asks the API which role the token is for.
  app.get('/daftar-staf/:token', async (request, reply) => { tokenPage.parse(request.params); return sendPage(request, reply, 'index.html'); });
  // Portal sign-in on the customer host exists only while some portal has no host of its own yet (see signInRoles).
  app.get('/masuk', async (request, reply) => {
    const kind = portalKindOf(config, request.headers.host);
    const open = kind === 'other' || (kind === 'app' && (signInRoles(config, kind)?.length ?? 0) > 0);
    return open ? sendPage(request, reply, 'index.html') : reply.redirect('/');
  });
  app.addHook('onClose', async () => { await resources.client.end({ timeout: 5 }); });
  return app;
}
