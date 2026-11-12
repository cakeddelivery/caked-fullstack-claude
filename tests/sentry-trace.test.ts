import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config/env.js';
import { startRequestTrace } from '../src/shared/sentry.js';

describe('Sentry request tracing', () => {
  it('is a harmless no-op while Sentry is not initialised (dev, test)', () => {
    const trace = startRequestTrace('GET', '/api/v1/orders/123?x=1');
    expect(() => trace.finish(200, '/api/v1/orders/:id')).not.toThrow();
  });

  it('defaults to 5% sampling and accepts an override, only when SENTRY_DSN is set', () => {
    const base = { DATABASE_URL: process.env.DATABASE_URL ?? 'postgres://x:y@localhost:5432/z', TOKEN_SECRET: 'x'.repeat(40), ALLOWED_ORIGIN: 'http://localhost:3000' };
    expect(loadConfig({ ...base } as NodeJS.ProcessEnv).sentry).toBeUndefined();
    expect(loadConfig({ ...base, SENTRY_DSN: 'https://k@o1.ingest.sentry.io/1' } as NodeJS.ProcessEnv).sentry?.tracesSampleRate).toBe(0.05);
    expect(loadConfig({ ...base, SENTRY_DSN: 'https://k@o1.ingest.sentry.io/1', SENTRY_TRACES_SAMPLE_RATE: '0' } as NodeJS.ProcessEnv).sentry?.tracesSampleRate).toBe(0);
  });
});
