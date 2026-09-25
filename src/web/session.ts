import { get } from './ui/api.js';

export type RoleGrant = { role: string; scope: string; scope_id?: string | null };
export type Identity = {
  id?: string;
  display_name?: string;
  user_type?: string;
  status?: string;
  email?: string | null;
  customer_id?: string | null;
  guest: boolean;
  roles: RoleGrant[];
  permissions: string[];
  permissions_version?: string | number | null;
  verification_level?: string;
  elevated_until?: string | null;
};

export const ADMIN_ROLES = ['OWNER', 'OPS_ADMIN', 'FINANCE_ADMIN'] as const;
export type ShellKind = 'driver' | 'admin' | 'merchant' | 'none';

export async function loadIdentity(): Promise<Identity> {
  const { data } = await get<Partial<Identity>>('auth/me');
  return { guest: Boolean(data.guest), roles: data.roles ?? [], permissions: data.permissions ?? [], ...data };
}

export const hasRole = (identity: Identity, role: string): boolean => identity.roles.some((grant) => grant.role === role);
export const can = (identity: Identity, permission: string): boolean => identity.permissions.includes(permission);

export function shellFor(identity: Identity): ShellKind {
  if (identity.guest) return 'none';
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
