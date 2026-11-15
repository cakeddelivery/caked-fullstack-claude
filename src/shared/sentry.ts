import * as Sentry from '@sentry/node';
import type { Config } from '../config/env.js';

let initialized = false;
let tracing = false;

/** Share of requests traced when SENTRY_TRACES_SAMPLE_RATE is unset: small enough to stay free, large enough to show slow endpoints. */
export const DEFAULT_TRACES_SAMPLE_RATE = 0.05;

/** No-op when SENTRY_DSN is unset (dev, test, or Owner has not configured it yet) — the app behaves identically either way. */
export function initSentry(config: Config): void {
  if (!config.sentry || initialized) return;
  const tracesSampleRate = config.sentry.tracesSampleRate ?? DEFAULT_TRACES_SAMPLE_RATE;
  Sentry.init({ dsn: config.sentry.dsn, environment: config.nodeEnv, tracesSampleRate });
  initialized = true;
  tracing = tracesSampleRate > 0;
}

export function captureError(error: unknown): void {
  if (!initialized) return;
  Sentry.captureException(error);
}

export interface RequestTrace { finish(statusCode: number, route: string | undefined): void }

const NO_TRACE: RequestTrace = { finish() {} };

/**
 * One Sentry transaction per HTTP request (sampled by tracesSampleRate), named "GET /api/v1/orders/:id" so slow endpoints group by route, not by id.
 * Fastify runs as ESM here, where Sentry's automatic HTTP instrumentation cannot hook in, so requests are traced by hand.
 * Health checks are skipped. A no-op unless Sentry is configured with a rate above 0.
 */
/** The raw path is only a placeholder until the route is known; link tokens, ids and numbers in it must never reach Sentry. */
export const safeTraceName = (url: string): string => (url.split('?')[0] ?? '').split('/').map((part) => (/^[A-Za-z0-9_-]{20,}$/.test(part) || /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(part) || /^\d+$/.test(part) ? ':id' : part)).join('/');

export function startRequestTrace(method: string, url: string): RequestTrace {
  if (!tracing || url.startsWith('/health') || url.startsWith('/api/v1/health')) return NO_TRACE;
  const span = Sentry.startInactiveSpan({ name: `${method} ${safeTraceName(url)}`, op: 'http.server', forceTransaction: true, attributes: { 'http.request.method': method } });
  return {
    finish(statusCode, route) {
      if (route) span.updateName(`${method} ${route}`);
      span.setAttribute('http.response.status_code', statusCode);
      if (statusCode >= 500) span.setStatus({ code: 2, message: 'internal_error' });
      span.end();
    },
  };
}
