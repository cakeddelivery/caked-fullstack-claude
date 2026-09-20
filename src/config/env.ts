import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_URL: z.string().url(),
  ALLOWED_ORIGIN: z.string().url().default('http://localhost:3000'),
  TOKEN_SECRET: z.string().min(32),
  OTP_TTL_SECONDS: z.coerce.number().int().min(60).max(600).default(300),
  SESSION_TTL_SECONDS: z.coerce.number().int().min(300).max(2592000).default(604800),
  OTP_PROVIDER_URL: z.string().url().optional(),
  OTP_PROVIDER_TOKEN: z.string().min(1).optional(),
  STORAGE_DIR: z.string().min(1).optional(),
  ANTHROPIC_API_KEY: z.string().min(10).optional(),
  AI_PARSER_MODEL: z.string().min(3).default('claude-haiku-4-5-20251001'),
});

export interface Config {
  databaseUrl: string;
  host: string;
  port: number;
  nodeEnv: 'development' | 'test' | 'production';
  allowedOrigin: string;
  tokenSecret: string;
  otpTtlSeconds: number;
  sessionTtlSeconds: number;
  otpProviderUrl?: string;
  otpProviderToken?: string;
  /** Private file directory for the local storage adapter; production uses object storage instead. */
  storageDir?: string;
  /** Enables the AI order parser when set. Without it the feature reports itself as inactive. */
  aiApiKey?: string;
  aiParserModel?: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((issue) => issue.path.join('.'));
    throw new Error(`Invalid or missing environment variables: ${fields.join(', ')}`);
  }
  const value = parsed.data;
  if (Boolean(value.OTP_PROVIDER_URL) !== Boolean(value.OTP_PROVIDER_TOKEN)) {
    throw new Error('OTP_PROVIDER_URL and OTP_PROVIDER_TOKEN must be set together');
  }
  if (value.NODE_ENV === 'production' && value.OTP_PROVIDER_URL && !value.OTP_PROVIDER_URL.startsWith('https://')) {
    throw new Error('OTP_PROVIDER_URL must use HTTPS in production');
  }
  return {
    databaseUrl: value.DATABASE_URL,
    host: value.HOST,
    port: value.PORT,
    nodeEnv: value.NODE_ENV,
    allowedOrigin: value.ALLOWED_ORIGIN,
    tokenSecret: value.TOKEN_SECRET,
    otpTtlSeconds: value.OTP_TTL_SECONDS,
    sessionTtlSeconds: value.SESSION_TTL_SECONDS,
    ...(value.OTP_PROVIDER_URL ? { otpProviderUrl: value.OTP_PROVIDER_URL } : {}),
    ...(value.OTP_PROVIDER_TOKEN ? { otpProviderToken: value.OTP_PROVIDER_TOKEN } : {}),
    ...(value.STORAGE_DIR ? { storageDir: value.STORAGE_DIR } : {}),
    ...(value.ANTHROPIC_API_KEY ? { aiApiKey: value.ANTHROPIC_API_KEY } : {}),
    aiParserModel: value.AI_PARSER_MODEL,
  };
}
