import * as Sentry from '@sentry/node';
import type { Config } from '../config/env.js';

let initialized = false;

/** No-op when SENTRY_DSN is unset (dev, test, or Owner has not configured it yet) — the app behaves identically either way. */
export function initSentry(config: Config): void {
  if (!config.sentry || initialized) return;
  Sentry.init({ dsn: config.sentry.dsn, environment: config.nodeEnv, tracesSampleRate: 0 });
  initialized = true;
}

export function captureError(error: unknown): void {
  if (!initialized) return;
  Sentry.captureException(error);
}
