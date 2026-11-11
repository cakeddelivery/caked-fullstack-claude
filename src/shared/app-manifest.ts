import type { PortalKind } from './portal-host.js';

/** One installable app per portal host (admin./driver./merchant.), so each gets its own name and icon on the home screen. */
export type AppRole = 'admin' | 'driver' | 'merchant';
export const APP_ROLES: readonly AppRole[] = ['admin', 'driver', 'merchant'];
export const isAppRole = (value: string): value is AppRole => (APP_ROLES as readonly string[]).includes(value);

const NAMES: Record<AppRole, { name: string; short: string; description: string }> = {
  admin: { name: 'Cak Ed Admin', short: 'Cak Ed Admin', description: 'Portal admin Cak Ed Delivery: operasional, order, keuangan, dan laporan.' },
  driver: { name: 'Cak Ed Driver', short: 'Cak Ed Driver', description: 'Aplikasi mitra driver Cak Ed Delivery.' },
  merchant: { name: 'Cak Ed Merchant', short: 'Cak Ed Merchant', description: 'Kelola outlet Anda sebagai merchant Cak Ed Delivery.' },
};

/** Short name shown under the icon (also the iOS home-screen title). */
export const appShortName = (kind: PortalKind): string => (isAppRole(kind) ? NAMES[kind].short : 'Cak Ed');

const DEFAULT_ICONS = [
  { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
  { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
  { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
];

/** `customVersion` is set when that role's Admin-uploaded icon exists; the same image then serves every size and the maskable slot. */
export function buildManifest(kind: PortalKind, customVersion: number | null): Record<string, unknown> {
  const role = isAppRole(kind) ? kind : null;
  const names = role ? NAMES[role] : kind === 'app' ? { name: 'Cak Ed', short: 'Cak Ed', description: 'Pesan makanan, belanja, dan kirim barang lewat Cak Ed Delivery.' } : { name: 'Cak Ed Mitra', short: 'Cak Ed', description: 'Portal mitra driver dan admin Cak Ed.' };
  const src = role && customVersion !== null ? '/api/v1/public/app-icon/' + role + '?v=' + customVersion : null;
  return {
    id: '/', name: names.name, short_name: names.short, description: names.description, lang: 'id', start_url: '/', scope: '/', display: 'standalone', orientation: 'portrait',
    background_color: '#51159b', theme_color: '#6834a6', categories: ['business', 'productivity'],
    icons: src
      ? [{ src, sizes: '512x512', type: 'image/png', purpose: 'any' }, { src, sizes: '512x512', type: 'image/png', purpose: 'maskable' }, { src, sizes: '192x192', type: 'image/png', purpose: 'any' }]
      : DEFAULT_ICONS,
  };
}
