export type PortalKind = 'admin' | 'driver' | 'merchant' | 'app' | 'generic';

const NAMES: Record<PortalKind, string> = {
  admin: 'Portal Admin Cak Ed',
  driver: 'Portal Driver Cak Ed',
  merchant: 'Portal Merchant Cak Ed',
  app: 'Portal Mitra Cak Ed',
  generic: 'Portal Mitra Cak Ed',
};

/** Production and explicitly supported staging portals; unknown hosts (including localhost) stay generic. */
export function portalKind(): PortalKind {
  const first = window.location.hostname.toLowerCase().split('.')[0];
  if (first === 'staging-app') return 'app';
  if (first === 'staging-admin') return 'admin';
  if (first === 'staging-driver') return 'driver';
  if (first === 'staging-merchant') return 'merchant';
  return first === 'admin' || first === 'driver' || first === 'merchant' || first === 'app' ? first : 'generic';
}

export const portalName = (): string => NAMES[portalKind()];

/** Registration links that make sense on this portal: nothing on Admin, one on Driver/Merchant, both elsewhere. Registration itself lives on the customer host. */
export function registrationKinds(): ('driver' | 'merchant')[] {
  const kind = portalKind();
  return kind === 'admin' ? [] : kind === 'driver' ? ['driver'] : kind === 'merchant' ? ['merchant'] : ['driver', 'merchant'];
}

/** Registration pages are served at /daftar/driver and /daftar/merchant on the customer host, and at the bare
 * /daftar on their own driver./merchant. host (the host itself picks the kind, 13 Okt 2026); older links used #/daftar. */
export function registrationRoute(): 'driver' | 'merchant' | null {
  const match = /^\/daftar\/(driver|merchant)\/?$/.exec(window.location.pathname);
  if (match) return match[1] as 'driver' | 'merchant';
  if (/^\/daftar\/?$/.test(window.location.pathname)) {
    const kind = portalKind();
    if (kind === 'driver' || kind === 'merchant') return kind;
  }
  if (window.location.hash.startsWith('#/daftar-merchant')) return 'merchant';
  return window.location.hash.startsWith('#/daftar') ? 'driver' : null;
}

/** Permanent staff registration link (/daftar-staf/<token>): returns the token, or null on any other page. */
export function staffRegistrationToken(): string | null {
  const match = /^\/daftar-staf\/([A-Za-z0-9_-]{20,64})\/?$/.exec(window.location.pathname);
  return match ? match[1]! : null;
}

/** The public company profile (caked.id) for a customer host such as app.caked.id (staging: staging-app. -> staging.); null when the host does not follow that pattern. */
export function companyUrl(): string | null {
  const host = window.location.hostname.toLowerCase();
  if (host.startsWith('staging-app.')) return window.location.protocol + '//staging.' + host.slice('staging-app.'.length) + (window.location.port ? ':' + window.location.port : '');
  return host.startsWith('app.') ? window.location.protocol + '//' + host.slice(4) + (window.location.port ? ':' + window.location.port : '') : null;
}

/** The address of a sibling portal (admin./driver./merchant.) that sits next to this one, keeping the staging- prefix and port;
 * null when this host is not itself one of the three portal hosts. Used when one login holds roles for two portals. */
export function siblingPortalUrl(target: 'admin' | 'driver' | 'merchant'): string | null {
  const here = portalKind();
  if (here !== 'admin' && here !== 'driver' && here !== 'merchant') return null;
  const labels = window.location.hostname.toLowerCase().split('.');
  labels[0] = labels[0]!.startsWith('staging-') ? 'staging-' + target : target;
  return window.location.protocol + '//' + labels.join('.') + (window.location.port ? ':' + window.location.port : '') + '/';
}
