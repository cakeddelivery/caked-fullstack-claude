import type { AppContext } from '../session.js';
import { emptyState } from '../ui/components.js';
import { renderHub, type HubSection } from './admin-hub.js';
import { bannerSections } from './admin-banners.js';
import { catalogSections } from './admin-catalog.js';
import { renderAdminImport } from './admin-import.js';
import { masterSections } from './admin-master.js';
import { settingsSections } from './admin-settings.js';

export const IMPORT_PERMISSIONS = ['masterdata.manage', 'catalog.manage', 'finance.rules.manage'] as const;
export const DATA_HUB_PERMISSIONS = ['masterdata.read', 'catalog.manage', ...IMPORT_PERMISSIONS] as const;

/** Master Data hub: tariffs and services, operating areas, catalogue, banner ads, bulk import and settings, on one page. */
export function renderAdminDataHub(host: HTMLElement, app: AppContext, initial?: string): void {
  const can = (permission: string) => app.identity.permissions.includes(permission);
  const sections: HubSection[] = [
    ...(can('masterdata.read') ? [...masterSections(app), ...catalogSections(app)] : []),
    ...(can('catalog.manage') ? bannerSections(app) : []),
    ...(IMPORT_PERMISSIONS.some(can) ? [{ id: 'import', label: 'Impor massal', group: 'Sistem & Tampilan', icon: 'upload' as const, render: (panel: HTMLElement) => { renderAdminImport(panel, app, true); } }] : []),
    ...(can('masterdata.read') ? settingsSections(app) : []),
  ];
  if (!sections.length) { host.replaceChildren(emptyState('shield', 'Akses tidak tersedia', 'Peran akun Anda tidak memiliki izin untuk membuka master data.')); return; }
  renderHub(host, { title: 'Master Data', subtitle: 'Tarif, layanan, katalog, banner, impor, dan pengaturan Cak Ed dalam satu tempat.', sections, ...(initial ? { initial } : {}) });
}
