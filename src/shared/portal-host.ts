import type { Config } from '../config/env.js';

/** Which face of Cak Ed a request came in on, decided by the Host header against the configured origins. */
export type PortalKind = 'admin' | 'driver' | 'merchant' | 'app' | 'other';
type Dedicated = 'admin' | 'driver' | 'merchant';

const DEDICATED: readonly Dedicated[] = ['admin', 'driver', 'merchant'];
const ROLES_OF: Record<Dedicated, readonly string[]> = { admin: ['OWNER', 'OPS_ADMIN', 'HRD', 'FINANCE_ADMIN', 'DUTY_PHONE'], driver: ['DRIVER'], merchant: ['MERCHANT'] };
export const PORTAL_ROLE_CODES: readonly string[] = DEDICATED.flatMap((kind) => ROLES_OF[kind]);

const originOf = (config: Config, kind: Dedicated): string | undefined => (kind === 'admin' ? config.adminOrigin : kind === 'driver' ? config.driverOrigin : config.merchantOrigin);
const hostOf = (origin: string | undefined): string | null => { try { return origin ? new URL(origin).host.toLowerCase() : null; } catch { return null; } };

/** `admin`/`driver`/`merchant` for their own host, `app` for the customer host, `other` for anything else (localhost, an IP, a host nobody configured). */
export function portalKindOf(config: Config, hostHeader: string | undefined): PortalKind {
  const host = (hostHeader ?? '').toLowerCase();
  if (!host) return 'other';
  for (const kind of DEDICATED) if (host === hostOf(originOf(config, kind))) return kind;
  return host === hostOf(config.allowedOrigin) ? 'app' : 'other';
}

/**
 * Roles allowed to sign in on a host; null means no restriction. Each portal host takes only its own roles. The customer
 * host takes none, except for roles whose own portal host is not configured yet, so an unfinished rollout never locks anyone out.
 */
export function signInRoles(config: Config, kind: PortalKind): readonly string[] | null {
  if (kind === 'other') return null;
  if (kind !== 'app') return ROLES_OF[kind];
  return DEDICATED.filter((portal) => !originOf(config, portal)).flatMap((portal) => ROLES_OF[portal]);
}

export const originForPortal = (config: Config, kind: Dedicated | 'app'): string | undefined => (kind === 'app' ? config.allowedOrigin : originOf(config, kind));
