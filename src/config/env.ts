import { z } from 'zod';
import { normalizeWhatsapp } from '../shared/security.js';

/** Model Gemini untuk cadangan parser dan penilai foto. Google mematikan seri 1.x (29 Sep 2025) dan menyarankan model ini sebagai penggantinya. */
export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
/** Model Groq bawaan untuk cadangan pembaca chat (tersedia di paket gratis per Des 2026). Bisa diganti lewat GROQ_MODEL. */
export const DEFAULT_GROQ_MODEL = 'openai/gpt-oss-120b';
/** Model Groq yang bisa membaca gambar, cadangan untuk foto nota yang tidak terbaca di HP (paket gratis, Des 2026). Bisa diganti lewat GROQ_VISION_MODEL. */
export const DEFAULT_GROQ_VISION_MODEL = 'qwen/qwen3.8-27b';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_URL: z.string().url(),
  /** Postgres connection pool size for the app's single long-running instance (not the one-off migrate/seed
   * scripts, which never need more than a couple). Default headroom under Postgres's own default
   * max_connections=100, leaving room for manual psql/backup access (Owner audit 12 Okt 2026: 150+ concurrent
   * order submissions are safe either way — this only shortens the queueing latency under heavy bursts). */
  DB_POOL_MAX: z.coerce.number().int().min(1).max(100).default(20),
  ALLOWED_ORIGIN: z.string().url().default('http://localhost:3000'),
  /** Extra CORS origins for the Admin/Driver/Merchant subdomains (Tahap 5 rollout). Each is optional and additive:
   * leaving all three unset reproduces today's exact single-origin behavior, so this is safe to deploy before the
   * corresponding DNS records and Caddy host blocks exist. */
  ADMIN_ORIGIN: z.string().url().optional(),
  DRIVER_ORIGIN: z.string().url().optional(),
  MERCHANT_ORIGIN: z.string().url().optional(),
  TOKEN_SECRET: z.string().min(32),
  OTP_TTL_SECONDS: z.coerce.number().int().min(60).max(600).default(300),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(300).max(86400).default(1800),
  SESSION_TTL_SECONDS: z.coerce.number().int().min(300).max(2592000).default(604800),
  OTP_PROVIDER: z.enum(['generic', 'fonnte']).default('generic'),
  FONNTE_TOKEN: z.string().min(8).optional(),
  OTP_PROVIDER_URL: z.string().url().optional(),
  OTP_PROVIDER_TOKEN: z.string().min(1).optional(),
  /** Staging only: fixed 6-digit code for the numbers in OTP_TEST_NUMBERS, so test accounts can log in without WhatsApp. Never set in production. */
  OTP_TEST_CODE: z.string().regex(/^\d{6}$/).optional(),
  OTP_TEST_NUMBERS: z.string().optional(),
  /** Uji Staging (Pantau Rilis): shared secret that signs one-time tickets. Set on the host that issues them (admin) and on staging, which redeems them. */
  STAGING_LOGIN_SECRET: z.string().min(32).optional(),
  /** Staging only: which test account each app signs in as, e.g. `customer=6289745000000,merchant=stg-merchant,driver=rhafa,admin=stg-owner`. */
  STAGING_LOGIN_ACCOUNTS: z.string().optional(),
  /** Staging only: comma list of https origins allowed to show this app inside a frame (the admin portals that host Uji Staging). */
  EMBED_ANCESTORS: z.string().optional(),
  STORAGE_DIR: z.string().min(1).optional(),
  COMPANY_SITE_DIR: z.string().min(1).optional(),
  R2_ENDPOINT: z.string().url().optional(),
  R2_BUCKET: z.string().min(3).optional(),
  R2_ACCESS_KEY_ID: z.string().min(8).optional(),
  R2_SECRET_ACCESS_KEY: z.string().min(16).optional(),
  /** 'false' (default) = trust nobody. 'true' = trust every hop in X-Forwarded-For — only safe if NOTHING but the
   * reverse proxy can ever reach this process, and even then lets a client-injected X-Forwarded-For prefix spoof
   * request.ip (defeats per-IP rate limiting) unless the deploy topology guarantees that. Anything else is passed
   * straight to Fastify's trustProxy as a CIDR/preset string (e.g. 'uniquelocal' for RFC1918 — the Docker bridge
   * range Caddy reaches this app from in docker-compose.prod.yml, where `app` publishes no port of its own): only
   * hops inside that range are trusted, so a spoofed X-Forwarded-For prefix is discarded and the real client
   * address (appended by Caddy, which the client cannot control) is used instead (audit, 12 Okt 2026). */
  TRUST_PROXY: z.string().default('false'),
  /** Comma-separated client IPs exempt from every rate limit (load testing from the server itself on staging). Empty = none. Never set in production. */
  RATE_LIMIT_ALLOW_IPS: z.string().default(''),
  /** Minimum seconds between two progress steps of one order (Cak Ed, 22 Nov 2026: 2 menit). Not shown to the driver. 0 = off. */
  PROGRESS_GAP_SECONDS: z.coerce.number().int().min(0).max(1800).default(120),
  ANTHROPIC_API_KEY: z.string().min(10).optional(),
  /** Google AI Studio key for the order parser and the Ed Send item photo check (Owner, 5 Okt 2026). */
  GEMINI_API_KEY: z.string().min(10).optional(),
  GROQ_API_KEY: z.string().min(10).optional(),
  GROQ_MODEL: z.string().min(3).default(DEFAULT_GROQ_MODEL),
  GROQ_VISION_MODEL: z.string().min(3).default(DEFAULT_GROQ_VISION_MODEL),
  /** Nama model seri 1.x yang masih tertinggal di .env diganti sendiri, karena setiap panggilannya pasti ditolak Google. */
  GEMINI_MODEL: z.string().min(3).default(DEFAULT_GEMINI_MODEL).transform((model) => (/^gemini-1\./.test(model) ? DEFAULT_GEMINI_MODEL : model)),
  AI_PARSER_MODEL: z.string().min(3).default('claude-haiku-4-5-20251001'),
  /** Only required when ANTHROPIC_API_KEY is an organization-level key not scoped to one workspace (Anthropic then
   * rejects every request with "not scoped to a workspace" unless this header is supplied). */
  ANTHROPIC_WORKSPACE_ID: z.string().min(3).optional(),
  // Vector style for the Live Tracking map (MapLibre). OpenFreeMap is free and needs no key; its style carries its own attribution.
  MAP_STYLE_URL: z.string().url().default('https://tiles.openfreemap.org/styles/liberty'),
  MAP_ATTRIBUTION: z.string().min(3).max(300).default('OpenFreeMap, OpenMapTiles, OpenStreetMap contributors'),
  // Self-hosted Photon (address suggestions). Unset = suggestions off, the address stays a plain text field.
  PHOTON_URL: z.string().url().optional(),
  // Google Places (saran alamat utama, Photon cadangan). Comma-separated keys rotate every 7 days (Senin 00.00 WIB); the monthly limit counts Place Details (the billed call) per key, 9.500 stays under the free 10.000.
  GOOGLE_PLACES_API_KEYS: z.string().min(10).optional(),
  GOOGLE_PLACES_MONTHLY_LIMIT: z.coerce.number().int().min(1).max(1_000_000).default(9500),
  GOOGLE_CLIENT_ID: z.string().min(8).optional(),
  GOOGLE_CLIENT_SECRET: z.string().min(8).optional(),
  GOOGLE_REDIRECT_URI: z.string().url().optional(),
  /** false (default) = Driver/Admin sign in with Google only; OTP by email/WhatsApp and emailed step-up codes are switched off for them. */
  STAFF_OTP_LOGIN_ENABLED: z.enum(['true', 'false']).default('false'),
  /** Username (registered email) and password sign-in, the fallback for when Google is unavailable. */
  PASSWORD_LOGIN_ENABLED: z.enum(['true', 'false']).default('true'),
  /** false (default) = WhatsApp OTP is frozen for everyone: no code is requested or verified. Notifications over WhatsApp are unaffected. */
  WHATSAPP_OTP_ENABLED: z.enum(['true', 'false']).default('false'),
  EMAIL_PROVIDER: z.enum(['resend']).optional(),
  RESEND_API_KEY: z.string().min(8).optional(),
  EMAIL_FROM: z.string().min(3).optional(),
  SENTRY_DSN: z.string().url().optional(),
  /** Share of requests Sentry records for performance tracing (0 to 1). Default 0.05 = 5%; 0 switches tracing off. */
  SENTRY_TRACES_SAMPLE_RATE: z.coerce.number().min(0).max(1).default(0.05),
  VAPID_PUBLIC_KEY: z.string().min(20).optional(),
  VAPID_PRIVATE_KEY: z.string().min(20).optional(),
  VAPID_SUBJECT: z.string().min(5).optional(),
});

export interface Config {
  databaseUrl: string;
  /** Postgres pool size for the app's own long-running connection pool. Defaults to 10 (today's hardcoded value)
   * when unset — tests and scripts that build a Config by hand never need to set this. */
  dbPoolMax?: number;
  host: string;
  port: number;
  nodeEnv: 'development' | 'test' | 'production';
  /** The Customer identity's own origin (app.caked.id) — used both as the primary CORS origin and to build
   * customer-facing links (the /portal/:token invoice link sent over WhatsApp). */
  allowedOrigin: string;
  /** Every origin CORS accepts: allowedOrigin plus whichever of ADMIN_ORIGIN/DRIVER_ORIGIN/MERCHANT_ORIGIN are set.
   * Defaults to [allowedOrigin] when unset (tests, and any Config built without loadConfig()). */
  corsOrigins?: string[];
  /** Dedicated portal origins (admin./driver./merchant.). When set, that portal only takes its own roles and the customer host stops offering its login. */
  adminOrigin?: string;
  driverOrigin?: string;
  merchantOrigin?: string;
  /** Base URL for Driver-facing deep links (push notification "#/order/:id"). Falls back to allowedOrigin when unset
   * (tests), matching today's single-domain behavior exactly until DRIVER_ORIGIN (driver.caked.id) is configured. */
  driverBaseUrl?: string;
  tokenSecret: string;
  otpTtlSeconds: number;
  sessionTtlSeconds: number;
  /** Lifetime of the in-memory access token; the refresh cookie renews it. Defaults to sessionTtlSeconds when unset (tests). */
  accessTtlSeconds?: number;
  /** 'fonnte' sends OTP and notifications through Fonnte; 'generic' posts to OTP_PROVIDER_URL (used by the local dev sink). */
  otpProvider?: 'generic' | 'fonnte';
  fonnteToken?: string;
  otpProviderUrl?: string;
  otpProviderToken?: string;
  otpTestCode?: string;
  otpTestNumbers?: string[];
  /** Uji Staging: ticket secret and, on staging only, the test accounts the tickets sign in as. */
  stagingLogin?: { secret: string; accounts: Partial<Record<'customer' | 'merchant' | 'driver' | 'admin', string>> };
  /** Staging only: origins allowed to embed this app in a frame (CSP frame-ancestors). Empty = nobody. */
  embedAncestors?: string[];
  /** Private file directory for the local storage adapter; production uses object storage instead. */
  storageDir?: string;
  /** Folder the static company site reads its hero config from; unset in development, where saving only updates the database. */
  companySiteDir?: string;
  /** Enables the AI order parser when set. Without it the feature reports itself as inactive. */
  aiApiKey?: string;
  geminiApiKey?: string;
  groqApiKey?: string;
  groqModel?: string;
  groqVisionModel?: string;
  geminiModel?: string;
  /** See ANTHROPIC_WORKSPACE_ID above. */
  aiWorkspaceId?: string;
  /** Set all four to store media in Cloudflare R2 (or any S3-compatible bucket) instead of the local folder. */
  objectStorage?: { endpoint: string; bucket: string; accessKeyId: string; secretAccessKey: string };
  /** Behind a reverse proxy (Caddy) so rate limits and audit use the real client address. `true` trusts every hop
   * (only safe if the app is truly unreachable except via that proxy); a string is a CIDR/preset (e.g.
   * 'uniquelocal') naming exactly which hop to trust, so a client-supplied X-Forwarded-For prefix can't spoof it. */
  trustProxy?: boolean | string;
  rateLimitAllowIps?: string[];
  /** Minimum seconds between two progress steps of one order. Undefined = no gap (tests, hand-built configs). */
  progressGapSeconds?: number;
  aiParserModel?: string;
  /** Vector style URL for the Live Tracking map (OpenFreeMap by default). */
  map?: { styleUrl: string; attribution: string };
  /** Photon geocoder base URL for address suggestions; undefined means suggestions are off. */
  photonUrl?: string;
  googlePlaces?: { keys: string[]; monthlyLimit: number };
  /** Set all three to enable "Sign in with Google" as a backup login path. Google can only sign in to an account already linked from Profil — it never creates one. */
  google?: { clientId: string; clientSecret: string; redirectUri: string };
  /** false = Google-only sign-in for Driver/Admin. Ignored (OTP stays available) while Google is not configured, so a server can never lock everyone out. Undefined counts as enabled (tests, hand-built configs). */
  staffOtpLoginEnabled?: boolean;
  /** false switches the password fallback off. Undefined counts as enabled. */
  passwordLoginEnabled?: boolean;
  /** false freezes WhatsApp OTP entirely (login codes for customer history and guest conversion). Undefined counts as enabled (tests, hand-built configs). */
  whatsappOtpEnabled?: boolean;
  /** Set all three to enable Email OTP login (mandatory path for Admin/Driver) and to send step-up codes by email instead of WhatsApp. */
  email?: { provider: 'resend'; resendApiKey: string; from: string };
  /** Set to report 5xx errors and uncaught exceptions to Sentry. Absent in development/test — the app runs identically without it. */
  sentry?: { dsn: string; tracesSampleRate?: number };
  /** Set all three to enable Web Push (a `mailto:` or `https://` VAPID subject). Without it, notifications stay WhatsApp-only — the app runs identically. */
  push?: { publicKey: string; privateKey: string; subject: string };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((issue) => issue.path.join('.'));
    throw new Error(`Invalid or missing environment variables: ${fields.join(', ')}`);
  }
  const value = parsed.data;
  if ((value.OTP_TEST_CODE || value.OTP_TEST_NUMBERS) && value.NODE_ENV === 'production' && !new URL(value.ALLOWED_ORIGIN).hostname.startsWith('staging')) {
    throw new Error('OTP_TEST_CODE and OTP_TEST_NUMBERS are only allowed on a staging host (ALLOWED_ORIGIN must start with staging)');
  }
  const stagingHost = new URL(value.ALLOWED_ORIGIN).hostname.startsWith('staging');
  if ((value.STAGING_LOGIN_ACCOUNTS || value.EMBED_ANCESTORS) && value.NODE_ENV === 'production' && !stagingHost) {
    throw new Error('STAGING_LOGIN_ACCOUNTS and EMBED_ANCESTORS are only allowed on a staging host (ALLOWED_ORIGIN must start with staging)');
  }
  const embedAncestors = (value.EMBED_ANCESTORS ?? '').split(',').map((item) => item.trim()).filter(Boolean);
  for (const origin of embedAncestors) if (!/^https:\/\/[a-z0-9.-]+$/i.test(origin)) throw new Error('EMBED_ANCESTORS must be a comma list of https origins without a path');
  const loginAccounts: Partial<Record<'customer' | 'merchant' | 'driver' | 'admin', string>> = {};
  for (const pair of (value.STAGING_LOGIN_ACCOUNTS ?? '').split(',').map((item) => item.trim()).filter(Boolean)) {
    const [role, ...rest] = pair.split('=');
    const identifier = rest.join('=').trim();
    if (!role || !['customer', 'merchant', 'driver', 'admin'].includes(role.trim()) || !identifier) throw new Error('STAGING_LOGIN_ACCOUNTS must look like customer=...,merchant=...,driver=...,admin=...');
    loginAccounts[role.trim() as 'customer'] = identifier;
  }
  if (value.OTP_PROVIDER === 'fonnte' && !value.FONNTE_TOKEN) throw new Error('FONNTE_TOKEN is required when OTP_PROVIDER=fonnte');
  if (value.OTP_PROVIDER === 'generic' && Boolean(value.OTP_PROVIDER_URL) !== Boolean(value.OTP_PROVIDER_TOKEN)) {
    throw new Error('OTP_PROVIDER_URL and OTP_PROVIDER_TOKEN must be set together');
  }
  if (value.NODE_ENV === 'production' && value.OTP_PROVIDER_URL && !value.OTP_PROVIDER_URL.startsWith('https://')) {
    throw new Error('OTP_PROVIDER_URL must use HTTPS in production');
  }
  const r2 = [value.R2_ENDPOINT, value.R2_BUCKET, value.R2_ACCESS_KEY_ID, value.R2_SECRET_ACCESS_KEY];
  if (r2.some(Boolean) && !r2.every(Boolean)) throw new Error('R2_ENDPOINT, R2_BUCKET, R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY must be set together');
  const google = [value.GOOGLE_CLIENT_ID, value.GOOGLE_CLIENT_SECRET, value.GOOGLE_REDIRECT_URI];
  if (google.some(Boolean) && !google.every(Boolean)) throw new Error('GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and GOOGLE_REDIRECT_URI must be set together');
  const email = [value.EMAIL_PROVIDER, value.RESEND_API_KEY, value.EMAIL_FROM];
  if (email.some(Boolean) && !email.every(Boolean)) throw new Error('EMAIL_PROVIDER, RESEND_API_KEY and EMAIL_FROM must be set together');
  const vapid = [value.VAPID_PUBLIC_KEY, value.VAPID_PRIVATE_KEY, value.VAPID_SUBJECT];
  if (vapid.some(Boolean) && !vapid.every(Boolean)) throw new Error('VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT must be set together');
  if (value.NODE_ENV === 'production' && value.STORAGE_DIR === undefined && !r2.every(Boolean)) console.warn('Media uses the local folder. Configure R2_* for production so files survive a server rebuild.');
  return {
    databaseUrl: value.DATABASE_URL,
    dbPoolMax: value.DB_POOL_MAX,
    host: value.HOST,
    port: value.PORT,
    nodeEnv: value.NODE_ENV,
    allowedOrigin: value.ALLOWED_ORIGIN,
    corsOrigins: [value.ALLOWED_ORIGIN, value.ADMIN_ORIGIN, value.DRIVER_ORIGIN, value.MERCHANT_ORIGIN].filter((origin): origin is string => Boolean(origin)),
    driverBaseUrl: value.DRIVER_ORIGIN ?? value.ALLOWED_ORIGIN,
    ...(value.ADMIN_ORIGIN ? { adminOrigin: value.ADMIN_ORIGIN } : {}),
    ...(value.DRIVER_ORIGIN ? { driverOrigin: value.DRIVER_ORIGIN } : {}),
    ...(value.MERCHANT_ORIGIN ? { merchantOrigin: value.MERCHANT_ORIGIN } : {}),
    tokenSecret: value.TOKEN_SECRET,
    otpTtlSeconds: value.OTP_TTL_SECONDS,
    sessionTtlSeconds: value.SESSION_TTL_SECONDS,
    accessTtlSeconds: value.ACCESS_TOKEN_TTL_SECONDS,
    otpProvider: value.OTP_PROVIDER,
    ...(value.FONNTE_TOKEN ? { fonnteToken: value.FONNTE_TOKEN } : {}),
    ...(value.OTP_PROVIDER_URL ? { otpProviderUrl: value.OTP_PROVIDER_URL } : {}),
    ...(value.OTP_PROVIDER_TOKEN ? { otpProviderToken: value.OTP_PROVIDER_TOKEN } : {}),
    ...(value.OTP_TEST_CODE ? { otpTestCode: value.OTP_TEST_CODE } : {}),
    otpTestNumbers: (value.OTP_TEST_NUMBERS ?? '').split(',').map((item) => item.trim()).filter(Boolean).map((item) => normalizeWhatsapp(item)),
    ...(value.STAGING_LOGIN_SECRET ? { stagingLogin: { secret: value.STAGING_LOGIN_SECRET, accounts: loginAccounts } } : {}),
    ...(embedAncestors.length ? { embedAncestors } : {}),
    ...(value.STORAGE_DIR ? { storageDir: value.STORAGE_DIR } : {}),
    ...(value.COMPANY_SITE_DIR ? { companySiteDir: value.COMPANY_SITE_DIR } : {}),
    ...(value.R2_ENDPOINT && value.R2_BUCKET && value.R2_ACCESS_KEY_ID && value.R2_SECRET_ACCESS_KEY ? { objectStorage: { endpoint: value.R2_ENDPOINT, bucket: value.R2_BUCKET, accessKeyId: value.R2_ACCESS_KEY_ID, secretAccessKey: value.R2_SECRET_ACCESS_KEY } } : {}),
    progressGapSeconds: value.PROGRESS_GAP_SECONDS,
    rateLimitAllowIps: value.RATE_LIMIT_ALLOW_IPS.split(',').map(ip => ip.trim()).filter(Boolean),
    trustProxy: value.TRUST_PROXY === 'false' ? false : value.TRUST_PROXY === 'true' ? true : value.TRUST_PROXY,
    ...(value.ANTHROPIC_API_KEY ? { aiApiKey: value.ANTHROPIC_API_KEY } : {}),
    ...(value.GEMINI_API_KEY ? { geminiApiKey: value.GEMINI_API_KEY } : {}),
    geminiModel: value.GEMINI_MODEL,
    ...(value.GROQ_API_KEY ? { groqApiKey: value.GROQ_API_KEY } : {}),
    groqModel: value.GROQ_MODEL,
    groqVisionModel: value.GROQ_VISION_MODEL,
    ...(value.ANTHROPIC_WORKSPACE_ID ? { aiWorkspaceId: value.ANTHROPIC_WORKSPACE_ID } : {}),
    aiParserModel: value.AI_PARSER_MODEL,
    map: { styleUrl: value.MAP_STYLE_URL, attribution: value.MAP_ATTRIBUTION },
    ...(value.PHOTON_URL ? { photonUrl: value.PHOTON_URL } : {}),
    ...(value.GOOGLE_PLACES_API_KEYS ? { googlePlaces: { keys: value.GOOGLE_PLACES_API_KEYS.split(',').map((key) => key.trim()).filter(Boolean), monthlyLimit: value.GOOGLE_PLACES_MONTHLY_LIMIT } } : {}),
    staffOtpLoginEnabled: value.STAFF_OTP_LOGIN_ENABLED === 'true',
    passwordLoginEnabled: value.PASSWORD_LOGIN_ENABLED === 'true',
    whatsappOtpEnabled: value.WHATSAPP_OTP_ENABLED === 'true',
    ...(value.GOOGLE_CLIENT_ID && value.GOOGLE_CLIENT_SECRET && value.GOOGLE_REDIRECT_URI ? { google: { clientId: value.GOOGLE_CLIENT_ID, clientSecret: value.GOOGLE_CLIENT_SECRET, redirectUri: value.GOOGLE_REDIRECT_URI } } : {}),
    ...(value.EMAIL_PROVIDER && value.RESEND_API_KEY && value.EMAIL_FROM ? { email: { provider: value.EMAIL_PROVIDER, resendApiKey: value.RESEND_API_KEY, from: value.EMAIL_FROM } } : {}),
    ...(value.SENTRY_DSN ? { sentry: { dsn: value.SENTRY_DSN, tracesSampleRate: value.SENTRY_TRACES_SAMPLE_RATE } } : {}),
    ...(value.VAPID_PUBLIC_KEY && value.VAPID_PRIVATE_KEY && value.VAPID_SUBJECT ? { push: { publicKey: value.VAPID_PUBLIC_KEY, privateKey: value.VAPID_PRIVATE_KEY, subject: value.VAPID_SUBJECT } } : {}),
  };
}

/** Whether Driver/Admin may still use OTP (email/WhatsApp) sign-in and emailed step-up codes. */
export const staffOtpAllowed = (config: Config): boolean => config.staffOtpLoginEnabled !== false || !config.google;

/** Whether WhatsApp OTP codes may be requested and verified at all. */
export const whatsappOtpAllowed = (config: Config): boolean => config.whatsappOtpEnabled !== false;
