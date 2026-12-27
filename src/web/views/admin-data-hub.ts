import type { AppContext } from '../session.js';
import { emptyState } from '../ui/components.js';
import { routeQuery } from '../ui/router.js';
import { renderHub, type HubSection } from './admin-hub.js';
import { bannerSections } from './admin-banners.js';
import { catalogSections } from './admin-catalog.js';
import { renderAdminImport } from './admin-import.js';
import { masterSections } from './admin-master.js';
import { settingsSections } from './admin-settings.js';
import { regionMapSections } from './admin-region-map.js';

export const IMPORT_PERMISSIONS = ['masterdata.manage', 'catalog.manage', 'finance.rules.manage'] as const;
export const DATA_HUB_PERMISSIONS = ['masterdata.read', 'catalog.manage', ...IMPORT_PERMISSIONS] as const;

/** Every section of the Master Data hub the signed-in account may open. */
export function dataHubSections(app: AppContext): HubSection[] {
  const can = (permission: string) => app.identity.permissions.includes(permission);
  return [
    ...(can('settings.tariff.read') ? [...masterSections(app), ...regionMapSections(app)] : []),
    ...(can('masterdata.read') ? catalogSections(app) : []),
    ...(can('catalog.manage') ? bannerSections(app) : []),
    ...(can('settings.system.read') && IMPORT_PERMISSIONS.some(can) ? [{ id: 'import', label: 'Impor Massal', group: 'Sistem & Tampilan', icon: 'upload' as const, render: (panel: HTMLElement) => { renderAdminImport(panel, app, true); } }] : []),
    ...settingsSections(app),
  ];
}

/** Master Data hub: tariffs and services, operating areas, catalogue, banner ads, bulk import and settings, on one page. */
export function renderAdminDataHub(host: HTMLElement, app: AppContext, initial?: string): void {
  const sections = dataHubSections(app);
  if (!sections.length) { host.replaceChildren(emptyState('shield', 'Akses Tidak Tersedia', 'Peran Akun Anda Tidak Memiliki Izin Untuk Membuka Master Data.')); return; }
  // A link to a section this account may not open says so, instead of quietly showing another section (Cak Ed, 27 Des 2026).
  const requested = routeQuery('tab') ?? initial;
  if (requested && !sections.some((section) => section.id === requested)) { host.replaceChildren(emptyState('shield', 'Akses Tidak Tersedia', 'Peran Akun Anda Tidak Memiliki Izin Untuk Membuka Halaman Ini. Hubungi Owner Bila Anda Memerlukannya.')); return; }
  // Phone: Menu > Master Data lists every section; a section opens as its own full page with a way back, no dropdown (Owner, 27 Okt 2026).
  renderHub(host, { title: 'Master Data', titleFollowsSection: true, subtitle: 'Tarif, Layanan, Katalog, Banner, Impor, Dan Pengaturan Cak Ed Dalam Satu Tempat.', sections, phoneMenu: true, inSidebar: true, ...(initial ? { initial } : {}) });
}
