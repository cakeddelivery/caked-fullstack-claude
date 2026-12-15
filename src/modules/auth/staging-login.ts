import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Config } from '../../config/env.js';
import { clearRefreshCookie, hintCookie, refreshCookie } from './cookies.js';

/**
 * Uji Staging (Pantau Rilis): the Owner's admin page shows the four staging apps in frames, already signed in as the test accounts.
 * The admin page asks for one short-lived, one-time ticket per app; the staging server swaps the ticket for a normal session of
 * the configured test account. Tickets are HMAC-signed with a secret both servers share, and the redeeming side only exists on a
 * staging host that lists its test accounts (config rejects STAGING_LOGIN_ACCOUNTS anywhere else).
 */
export const STAGING_ROLES = ['customer', 'merchant', 'driver', 'admin'] as const;
export type StagingRole = typeof STAGING_ROLES[number];
const TICKET_TTL_MS = 60_000;

const sign = (secret: string, payload: string): string => createHmac('sha256', secret).update('staging-login:' + payload).digest('base64url');

export function signTicket(secret: string, role: StagingRole, now = Date.now()): string {
  const payload = role + '.' + (now + TICKET_TTL_MS) + '.' + randomBytes(12).toString('base64url');
  return payload + '.' + sign(secret, payload);
}

/** Returns the role of a genuine, unexpired ticket, or null. `used` remembers redeemed tickets so each works once. */
export function checkTicket(secret: string, ticket: string, used: Map<string, number>, now = Date.now()): StagingRole | null {
  const parts = ticket.split('.');
  if (parts.length !== 4) return null;
  const [role, expires, nonce, signature] = parts as [string, string, string, string];
  if (!(STAGING_ROLES as readonly string[]).includes(role) || !/^\d{10,15}$/.test(expires) || !/^[A-Za-z0-9_-]{16}$/.test(nonce)) return null;
  const expected = Buffer.from(sign(secret, role + '.' + expires + '.' + nonce));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  const expiresAt = Number(expires);
  if (expiresAt < now || expiresAt - now > TICKET_TTL_MS + 5_000) return null;
  for (const [key, until] of used) if (until < now) used.delete(key);
  if (used.has(nonce)) return null;
  used.set(nonce, expiresAt);
  return role as StagingRole;
}

type StagingSessions = {
  /** Signs in as the configured test account; null when no such account exists. */
  createStagingSession(identifier: string, role: StagingRole, requestId: string): Promise<{ refresh: { token: string; max_age_seconds: number } | null } | null>;
};

export function registerStagingLoginRoutes(app: FastifyInstance, service: StagingSessions, config: Config): void {
  const secret = config.stagingLogin?.secret;
  const accounts = config.stagingLogin?.accounts ?? {};
  if (!secret || !Object.keys(accounts).length) return; // not a staging host: the endpoint does not exist
  const used = new Map<string, number>();
  const secure = config.nodeEnv === 'production';
  app.get('/api/v1/auth/staging-login', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (request, reply) => {
    const { t } = z.object({ t: z.string().max(300) }).parse(request.query);
    const role = checkTicket(secret, t, used);
    const identifier = role ? accounts[role] : undefined;
    if (!role || !identifier) { reply.header('set-cookie', [clearRefreshCookie(secure)]); return reply.redirect('/?error=staging_login'); }
    try {
      const result = await service.createStagingSession(identifier, role, request.id);
      if (!result) return reply.redirect('/?error=staging_login');
      const { refresh } = result;
      if (refresh) reply.header('set-cookie', [refreshCookie(refresh.token, refresh.max_age_seconds, secure), hintCookie(refresh.max_age_seconds, secure)]);
      return reply.redirect('/');
    } catch {
      return reply.redirect('/?error=staging_login');
    }
  });
}
