export type PortalKind = 'admin' | 'driver' | 'merchant' | 'generic';

const NAMES: Record<PortalKind, string> = {
  admin: 'Portal Admin Cak Ed',
  driver: 'Portal Driver Cak Ed',
  merchant: 'Portal Merchant Cak Ed',
  generic: 'Portal Mitra Cak Ed',
};

/** Which portal this page is: decided by the subdomain (admin./driver./merchant.caked.id); any other host shows the shared name. */
export function portalKind(): PortalKind {
  const first = window.location.hostname.toLowerCase().split('.')[0];
  return first === 'admin' || first === 'driver' || first === 'merchant' ? first : 'generic';
}

export const portalName = (): string => NAMES[portalKind()];

/** Registration links that make sense on this portal: nothing on Admin, one on Driver/Merchant, both on the shared host. */
export function registrationKinds(): ('driver' | 'merchant')[] {
  const kind = portalKind();
  return kind === 'admin' ? [] : kind === 'driver' ? ['driver'] : kind === 'merchant' ? ['merchant'] : ['driver', 'merchant'];
}
