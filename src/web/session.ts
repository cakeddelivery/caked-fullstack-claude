import { get } from './ui/api.js';
import { portalKind } from './ui/portal.js';

export type RoleGrant = { role: string; scope: string; scope_id?: string | null };
export type Identity = {
  id?: string;
  display_name?: string;
  user_type?: string;
  status?: string;
  email?: string | null;
  customer_id?: string | null;
  guest: boolean;
  must_change_password?: boolean;
  roles: RoleGrant[];
  permissions: string[];
  permissions_version?: string | number | null;
  verification_level?: string;
  /** Until when the PIN entered on this device counts for sensitive actions (12 hours). */
  elevated_until?: string | null;
  /** Until when it also counts for changing the login email, password, Google link and the PIN itself (10 minutes). */
  account_change_until?: string | null;
  has_pin?: boolean;
};

export const ADMIN_ROLES = ['OWNER', 'OPS_ADMIN', 'HRD', 'FINANCE_ADMIN'] as const;
export type ShellKind = 'driver' | 'admin' | 'duty' | 'merchant' | 'none';

export async function loadIdentity(): Promise<Identity> {
  const { data } = await get<Partial<Identity>>('auth/me');
  return { guest: Boolean(data.guest), roles: data.roles ?? [], permissions: data.permissions ?? [], ...data };
}

export const hasRole = (identity: Identity, role: string): boolean => identity.roles.some((grant) => grant.role === role);
export const can = (identity: Identity, permission: string): boolean => identity.permissions.includes(permission);

/** What this device knows about the PIN entered earlier; the server has the last word on every action. */
const counts = (identity: Identity, until: string | null | undefined): boolean => identity.verification_level === 'ELEVATED' && Date.parse(until ?? '') > Date.now();
export const isElevated = (identity: Identity): boolean => counts(identity, identity.elevated_until);
export const mayChangeAccount = (identity: Identity): boolean => counts(identity, identity.account_change_until);

const isAdmin = (identity: Identity): boolean => identity.roles.some((grant) => (ADMIN_ROLES as readonly string[]).includes(grant.role));

/** One login may hold roles for two portals (a Driver designated Ops/Finance Admin, Owner decision 20 Okt 2026), so on a
 * portal host the shell follows the host; elsewhere (unknown host) the old precedence applies. */
export function shellFor(identity: Identity): ShellKind {
  if (identity.guest) return 'none';
  if (hasRole(identity, 'DUTY_PHONE')) return 'duty';
  const host = portalKind();
  if (host === 'driver' && hasRole(identity, 'DRIVER')) return 'driver';
  if (host === 'admin' && isAdmin(identity)) return 'admin';
  if (host === 'merchant' && hasRole(identity, 'MERCHANT')) return 'merchant';
  if (identity.roles.some((grant) => (ADMIN_ROLES as readonly string[]).includes(grant.role))) return 'admin';
  if (hasRole(identity, 'DRIVER')) return 'driver';
  if (hasRole(identity, 'MERCHANT')) return 'merchant';
  return 'none';
}

export type AppContext = {
  identity: Identity;
  logout: () => Promise<void>;
  reloadIdentity: () => Promise<void>;
};
