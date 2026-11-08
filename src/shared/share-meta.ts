import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { versionAssets } from './asset-version.js';
import type { PortalKind } from './portal-host.js';

/**
 * Link-preview (WhatsApp, Telegram, Facebook, ...) and favicon tags, per host. The portal app is one HTML file shared by
 * admin./driver./merchant., so the tags are filled in per request from the Host header; crawlers do not run JavaScript.
 */
type Face = { title: string; description: string; image: string };
const BRAND = '/brand/logo.png';
const FACES: Record<PortalKind, Face> = {
  admin: { title: 'Portal Admin · Cak Ed', description: 'Portal admin Cak Ed Delivery: operasional, order, keuangan, dan laporan.', image: BRAND },
  driver: { title: 'Portal Driver · Cak Ed', description: 'Daftar dan masuk sebagai mitra driver Cak Ed Delivery di Lamongan.', image: '/brand/driver-mascot.png' },
  merchant: { title: 'Portal Merchant · Cak Ed', description: 'Daftar dan kelola outlet Anda sebagai merchant Cak Ed Delivery.', image: BRAND },
  // The customer host serves the marketplace (which passes its own face) and the partner registration forms.
  app: { title: 'Portal Mitra · Cak Ed', description: 'Daftar dan masuk sebagai mitra driver atau merchant Cak Ed Delivery.', image: BRAND },
  other: { title: 'Portal Mitra · Cak Ed', description: 'Portal mitra driver dan admin Cak Ed.', image: BRAND },
};
const esc = (value: string) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const FAVICON = '<link rel="icon" type="image/png" sizes="192x192" href="/icons/icon-192.png" />\n    <link rel="apple-touch-icon" href="/icons/icon-192.png" />';
const cache = new Map<string, string>();

export function shareMetaTags(kind: PortalKind, host: string | undefined, own?: Partial<Face>): string {
  const face = { ...FACES[kind], ...own };
  const safeHost = /^[a-z0-9.-]+(:\d+)?$/i.test(host ?? '') ? host : undefined;
  const origin = safeHost ? `${kind === 'other' ? 'http' : 'https'}://${safeHost}` : '';
  const absolute = (value: string) => origin + value;
  return [
    FAVICON,
    `<meta property="og:site_name" content="Cak Ed Delivery" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:title" content="${esc(face.title)}" />`,
    `<meta property="og:description" content="${esc(face.description)}" />`,
    ...(origin ? [`<meta property="og:image" content="${esc(absolute(face.image))}" />`, `<meta name="twitter:image" content="${esc(absolute(face.image))}" />`] : []),
    `<meta name="twitter:card" content="summary" />`,
    `<meta name="twitter:title" content="${esc(face.title)}" />`,
    `<meta name="twitter:description" content="${esc(face.description)}" />`,
  ].join('\n    ');
}

/** Reads a public HTML page once and swaps its `<!--share-meta-->` marker (and, for portal faces, its title and description) for this host's tags. */
export function renderHtml(file: string, kind: PortalKind, host: string | undefined, own?: Partial<Face>, extraHead = ''): string {
  let html = cache.get(file);
  if (html === undefined) { html = readFileSync(join(process.cwd(), 'public', file), 'utf8'); cache.set(file, html); }
  const face = { ...FACES[kind], ...own };
  if (own === undefined) html = html.replace(/<title>[^<]*<\/title>/, `<title>${esc(face.title)}</title>`).replace(/<meta name="description" content="[^"]*" \/>/, `<meta name="description" content="${esc(face.description)}" />`);
  return versionAssets(html.replace('<!--share-meta-->', () => shareMetaTags(kind, host, own) + (extraHead ? '\n    ' + extraHead : '')));
}
