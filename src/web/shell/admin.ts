import { createOwnerAccess } from '../rbac.js';
import type { AppContext } from '../session.js';
import { credentials } from '../ui/api.js';
import { emptyState } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { icon, type IconName } from '../ui/icons.js';
import { createRouter } from '../ui/router.js';
import { renderAccount } from '../views/account.js';
import { renderAdminCollector } from '../views/admin-collector.js';
import { renderAdminAttendance } from '../views/admin-attendance.js';
import { DATA_HUB_PERMISSIONS, renderAdminDataHub } from '../views/admin-data-hub.js';
import { renderDriverApplications, renderDriverDirectory } from '../views/admin-drivers.js';
import { renderAdminCustomers } from '../views/admin-customers.js';
import { renderAdminShippingCheck } from '../views/admin-shipping-check.js';
import { renderOwnerPeople } from '../views/owner-people.js';
import { renderOwnerApiKeys } from '../views/owner-api-keys.js';
import { renderOwnerAiActions } from '../views/owner-ai-actions.js';
import { renderAdminDashboard } from '../views/admin-dashboard.js';
import { renderDriverChanges, renderDriverRatings } from '../views/admin-driver-extra.js';
import { renderAdminFinance } from '../views/admin-finance.js';
import { renderHub } from '../views/admin-hub.js';
import { renderAdminStaff } from '../views/admin-staff.js';
import { renderStaffAttendance } from '../views/staff-attendance.js';
import { renderAdminMessages } from '../views/admin-messages.js';
import { renderAdminOrders } from '../views/admin-orders.js';
import { renderLoyaltyPage } from '../views/admin-settings.js';
import { renderAdminMerchants } from '../views/admin-merchants.js';
import { renderAdminReports } from '../views/admin-reports.js';
import { renderAdminDriverRisk } from '../views/admin-driver-risk.js';
import { renderAdminSupport } from '../views/admin-support.js';
import { renderAdminAnnouncements } from '../views/admin-announcements.js';
import { createAdminTools } from '../views/admin-topbar.js';

type NavItem = { path: string; label: string; icon: IconName; permission?: string | readonly string[]; hint?: string; short?: string };
type NavGroup = { label: string; items: NavItem[] };
/** A group holding a single item of the same name (Dashboard) is a plain link, not an accordion with one row inside. */
const isDirectLink = (group: NavGroup): boolean => group.items.length === 1 && group.items[0]!.label === group.label;

/** Desktop collapsible sidebar; DESIGN_SYSTEM.md §8.4 collapses to bottom nav + More under 768px via CSS. */
export function mountAdminShell(root: HTMLElement, app: AppContext): () => void {
  const can = (permission?: string | readonly string[]) => !permission || (typeof permission === 'string' ? app.identity.permissions.includes(permission) : permission.some((key) => app.identity.permissions.includes(key)));
  // Five groups by what the admin is doing: watch the business, run the day's orders, handle drivers,
  // handle money, and configure the system. Owner decision (4 Okt 2026 redesign review): fewer, clearer groups.
  const groups: NavGroup[] = [
    // Owner, 20 Okt 2026: one Dashboard entry; Dashboard Operasional and Live Tracking are sections of its Ringkasan group.
    { label: 'Dashboard', items: [{ path: '/dashboard', label: 'Dashboard', icon: 'grid' }] },
    { label: 'Operasi', items: [
      { path: '/order', label: 'Order dan Invoice', hint: 'Order, invoice, dan penugasan driver', icon: 'package', permission: 'orders.read.all' },
      { path: '/cek-ongkir', label: 'Cek Ongkir', hint: 'Hitung ongkir cepat', icon: 'search', permission: 'orders.read.all' },
      { path: '/bantuan', label: 'Bantuan Pelanggan', hint: 'Keluhan dari halaman invoice', icon: 'chat', permission: 'orders.read.all' },
      { path: '/pesan', label: 'Pesan WhatsApp', hint: 'Pesan terkirim dan gagal', icon: 'whatsapp', permission: 'notifications.manage' },
      { path: '/informasi', label: 'Informasi Driver', hint: 'Banner informasi ke driver', icon: 'bell', permission: 'notifications.manage' },
      { path: '/absensi', label: 'Absensi', hint: 'Absensi staf', icon: 'history', permission: 'staff.attendance.submit.own' },
    ] },
    // Owner, 25 Okt 2026: customers get their own group (list with filters, plus Loyalty), like Driver.
    { label: 'Pelanggan', items: [
      { path: '/pelanggan', label: 'Daftar Pelanggan', hint: 'Pelanggan, akun, dan riwayat order', icon: 'users', permission: 'orders.read.all' },
      { path: '/pelanggan/loyalty', label: 'Loyalty', hint: 'Aturan gratis ongkir pelanggan', icon: 'star', permission: 'masterdata.read' },
    ] },
    { label: 'Driver', items: [
      { path: '/driver', label: 'Data Driver', hint: 'Daftar, saldo, dan status driver', icon: 'users', permission: 'drivers.read.all' },
      { path: '/driver/verifikasi', label: 'Verifikasi Pendaftaran', hint: 'Pendaftaran driver baru', icon: 'shield', permission: 'drivers.applications.review' },
      { path: '/driver/perubahan', label: 'Verifikasi Perubahan', hint: 'Pengajuan ubah data driver', icon: 'file', permission: 'drivers.changes.review' },
      { path: '/driver/risiko', label: 'Papan Risiko', hint: 'Driver yang perlu perhatian', icon: 'alert', permission: 'drivers.read.all' },
      { path: '/driver/rating', label: 'Rating Driver', hint: 'Penilaian driver dari pelanggan', icon: 'star', permission: 'drivers.read.all' },
      { path: '/driver/absensi', label: 'Riwayat Absensi', hint: 'Absen dan jaket driver', icon: 'history', permission: 'drivers.attendance.read.all' },
      { path: '/driver/collector', label: 'Collector Outlet', hint: 'Collector dan outlet', icon: 'pin', permission: 'catalog.manage' },
    ] },
    // Owner, 21 Okt 2026: outlet directory by claim status + merchant registrations; seed of the later Merchant portal.
    // Owner, 25 Okt 2026: Merchant is an accordion like the other groups (it was a lone link with an icon), one sub menu per tab.
    { label: 'Merchant', items: [
      { path: '/merchant', label: 'Daftar Outlet', hint: 'Outlet hasil collect data dan status klaim', icon: 'shop', permission: 'catalog.manage' },
      { path: '/merchant/pendaftaran', label: 'Pendaftaran Merchant', hint: 'Pendaftaran merchant baru', icon: 'file', permission: 'catalog.manage' },
    ] },
    { label: 'Keuangan', items: [
      { path: '/keuangan', label: 'Verifikasi & Saldo', hint: 'Top-up, klaim, refund, saldo, tutup hari', icon: 'wallet', permission: 'settlements.read.all' },
      { path: '/laporan', label: 'Laporan', hint: 'Omset, laba rugi, arus kas, dan lainnya', icon: 'chart', permission: 'settlements.read.all' },
      { path: '/absensi-gaji', label: 'Absensi & Gaji', hint: 'Absensi dan gaji staf', icon: 'users', permission: 'staff.attendance.read.all' },
    ] },
    { label: 'Pengaturan', items: [
      { path: '/master', label: 'Master Data', hint: 'Tarif, katalog, banner, impor, reward', icon: 'sliders', permission: DATA_HUB_PERMISSIONS },
      { path: '/akses-owner', label: 'Data Pengguna', hint: 'Akun, peran, dan persetujuan akses', icon: 'shield', permission: 'owner.users.manage' },
      { path: '/akses-api', label: 'Akses API Hermes', hint: 'Kunci akses API', icon: 'key', permission: 'owner.users.manage' },
      { path: '/aksi-ai', label: 'Aksi AI', hint: 'Persetujuan aksi AI', icon: 'shield', permission: 'owner.ai_actions.approve' },
      { path: '/profil', label: 'Profil Saya', hint: 'Akun dan verifikasi tambahan', icon: 'user' },
    ] },
  ];

  const crumb = h('nav', { class: 'ce-breadcrumb', 'aria-label': 'Jejak halaman' });
  const body = h('div', { class: 'ce-admin-body' });
  const displayName = app.identity.display_name?.trim() || 'Admin';
  const initials = displayName.split(/\s+/).slice(0, 2).map((word) => word[0]?.toUpperCase() ?? '').join('');
  const roleLabel = app.identity.roles.some((grant) => grant.role === 'OWNER') ? 'Owner' : app.identity.roles.some((grant) => grant.role === 'FINANCE_ADMIN') ? 'Admin Keuangan' : 'Admin Operasional';
  const userChip = h('button', { type: 'button', class: 'ce-user-chip', 'aria-label': 'Profil saya: ' + displayName, onClick: () => router.navigate('/profil') },
    h('span', { class: 'ce-user-avatar', 'aria-hidden': 'true' }, initials), h('span', { class: 'ce-user-text' }, h('strong', null, displayName), h('small', null, roleLabel)));
  const tools = createAdminTools({ can, navigate: (path) => router.navigate(path) });
  const content = h('div', { class: 'ce-admin-content', id: 'main', tabindex: -1 }, h('div', { class: 'ce-admin-top' }, crumb, tools.root, userChip), body);
  const asideList = h('nav', { class: 'ce-sidebar-nav', 'aria-label': 'Navigasi admin' });
  const navNodes: { item: NavItem; node: HTMLButtonElement; size: number }[] = [];
  let collapsed = false;

  const sidebar = h('aside', { class: 'ce-sidebar' },
    h('div', { class: 'ce-sidebar-head' },
      h('span', { class: 'ce-brand', 'aria-label': 'Cak Ed Indonesia' }, h('span', { class: 'ce-brand-mark', 'aria-hidden': 'true' }, 'ce'), h('span', { class: 'ce-brand-name' }, 'CAK ED')),
      h('button', { type: 'button', class: 'ce-icon-btn', 'aria-label': 'Ciutkan menu', onClick: () => { collapsed = !collapsed; sidebar.classList.toggle('is-collapsed', collapsed); } }, icon('menu', { size: 18 })),
    ),
    asideList,
  );

  // Accordion, not a flat always-open list: only one group's submenu is ever expanded at a time, so opening
  // another one collapses whichever was open before it — the whole sidebar never dumps every submenu at once.
  const groupSections: { label: string; toggle: HTMLButtonElement; items: HTMLElement }[] = [];
  function setOpenGroup(label: string | null): void {
    for (const section of groupSections) {
      const open = section.label === label;
      section.items.hidden = !open;
      section.toggle.setAttribute('aria-expanded', String(open));
      section.toggle.classList.toggle('is-open', open);
    }
  }
  for (const group of groups) {
    const visible = group.items.filter((item) => can(item.permission));
    if (!visible.length) continue;
    if (isDirectLink(group)) {
      const direct = visible[0]!;
      const directButton = h('button', { type: 'button', class: 'ce-sidebar-item', onClick: () => router.navigate(direct.path) }, icon(direct.icon, { size: 18 }), h('span', null, direct.label));
      navNodes.push({ item: direct, node: directButton, size: 18 });
      asideList.append(directButton);
      continue;
    }
    const items = h('div', { class: 'ce-sidebar-group-items', hidden: true });
    const toggle = h('button', { type: 'button', class: 'ce-sidebar-label ce-sidebar-group-toggle', 'aria-expanded': 'false', onClick: () => setOpenGroup(toggle.classList.contains('is-open') ? null : group.label) },
      h('span', null, group.label), icon('chevron', { size: 14 }));
    groupSections.push({ label: group.label, toggle, items });
    asideList.append(toggle, items);
    for (const item of visible) {
      const navButton = h('button', { type: 'button', class: 'ce-sidebar-item', onClick: () => router.navigate(item.path) }, icon(item.icon, { size: 18 }), h('span', null, item.label));
      navNodes.push({ item, node: navButton, size: 18 });
      items.append(navButton);
    }
  }

  // Live Tracking has no sidebar entry of its own any more (it is a Dashboard section) but stays a bottom-nav candidate.
  const extraItems: NavItem[] = [{ path: '/live', label: 'Live Tracking', icon: 'radar', permission: 'operations.read' }];
  const allItems = groups.flatMap((group) => group.items).filter((item) => can(item.permission));
  // Owner decision, 4 Okt 2026 (revisi 11 Okt 2026): 4 bottom-nav priorities plus "Lainnya" — each role sees only
  // what it actually runs day to day. The gate here is stricter than the page's own access permission on purpose:
  // Finance Admin can still open Data Driver (it holds `drivers.read.all`, e.g. to correct a deposit) but that is
  // not its everyday screen. Slot 3 and slot 4 each try a primary candidate first, then fall back to whichever the
  // role actually has — without this, Admin Operasional (no `settlements.read.all`) and Admin Keuangan (no
  // `drivers.manage`) each lost a slot to a page they cannot open, leaving only 3 of 4 filled (Owner is unaffected:
  // it passes every primary gate, so its bar is unchanged from before this revision).
  const PRIMARY_SLOTS: { path: string; gate?: string }[][] = [
    [{ path: '/dashboard' }],
    [{ path: '/order', gate: 'orders.read.all' }],
    [{ path: '/driver', gate: 'drivers.manage' }, { path: '/laporan', gate: 'settlements.read.all' }],
    [{ path: '/keuangan', gate: 'settlements.read.all' }, { path: '/live', gate: 'operations.read' }],
  ];
  const primaryItems = PRIMARY_SLOTS
    .map((candidates) => candidates.find((candidate) => !candidate.gate || can(candidate.gate)))
    .filter((candidate): candidate is { path: string; gate?: string } => Boolean(candidate))
    .map((candidate) => [...allItems, ...extraItems.filter((item) => can(item.permission))].find((item) => item.path === candidate.path)).filter((item): item is NavItem => Boolean(item));
  // Owner, 22 Okt 2026 (desain Admin HP): the bottom bar carries short labels so none is cut off, and "Menu" is a full page
  // listing EVERY menu of every group (nothing is left out on a phone): one chip per group, one row per menu with a hint.
  const SHORT_LABELS: Record<string, string> = { '/dashboard': 'Dashboard', '/order': 'Order', '/driver': 'Driver', '/laporan': 'Laporan', '/keuangan': 'Keuangan', '/live': 'Live' };
  // Only Dashboard has its own bottom-bar tab; every other group (a single-item one such as Merchant included) is a chip here.
  const menuGroups = groups.filter((group) => !group.items.every((item) => item.path === '/dashboard'));
  let menuGroup = '';
  let menuNode: HTMLButtonElement | null = null;
  const showMore = () => {
    for (const { node } of navNodes) { node.classList.remove('is-active'); node.setAttribute('aria-current', 'false'); }
    menuNode?.classList.add('is-active');
    crumb.replaceChildren();
    const available = menuGroups.filter((group) => group.items.some((item) => can(item.permission)));
    if (!available.some((group) => group.label === menuGroup)) menuGroup = available[0]?.label ?? '';
    const paint = () => {
      const shown = available.find((group) => group.label === menuGroup);
      mount(body, h('div', { class: 'ce-stack ce-adm-menu' },
        h('div', { class: 'ce-adm-menu-head' }, h('span', null, 'Admin'), h('h1', { class: 'ce-page-title' }, 'Menu')),
        h('div', { class: 'ce-adm-chips', role: 'group', 'aria-label': 'Kelompok menu' }, available.map((group) =>
          h('button', { type: 'button', class: 'ce-adm-chip', 'aria-pressed': String(group.label === menuGroup), onClick: () => { menuGroup = group.label; paint(); } }, group.label))),
        h('div', { class: 'ce-adm-menu-list' }, (shown?.items ?? []).filter((item) => can(item.permission)).map((item) =>
          h('button', { type: 'button', class: 'ce-adm-menu-row', onClick: () => router.navigate(item.path) },
            icon(item.icon, { size: 20 }),
            h('span', { class: 'ce-adm-menu-text' }, h('strong', null, item.label), item.hint ? h('small', null, item.hint) : null),
            icon('chevron', { size: 16 }))))));
    };
    paint();
    window.scrollTo(0, 0);
  };
  const mobileBar = h('nav', { class: 'ce-bottom-nav ce-bottom-nav-admin', 'aria-label': 'Navigasi utama' },
    ...primaryItems.map((item) => {
      const node = h('button', { type: 'button', class: 'ce-nav-item', onClick: () => router.navigate(item.path) }, icon(item.icon, { size: 20 }), h('span', null, SHORT_LABELS[item.path] ?? item.short ?? item.label));
      navNodes.push({ item, node, size: 20 });
      return node;
    }),
    menuGroups.some((group) => group.items.some((item) => can(item.permission))) ? (menuNode = h('button', { type: 'button', class: 'ce-nav-item', onClick: showMore }, icon('more', { size: 20 }), h('span', null, 'Menu'))) : null);

  // Active items use the filled icon, inactive ones the outline (DESIGN_SYSTEM.md).
  function setActive(path: string): void {
    menuNode?.classList.remove('is-active');
    for (const { item, node, size } of navNodes) {
      const active = item.path === path;
      node.classList.toggle('is-active', active);
      node.setAttribute('aria-current', active ? 'page' : 'false');
      node.firstElementChild?.replaceWith(icon(item.icon, { size, filled: active }));
    }
    crumb.replaceChildren();
    const group = groups.find((entry) => entry.items.some((item) => item.path === path));
    setOpenGroup(group?.label ?? null);
    const current = group?.items.find((item) => item.path === path);
    if (!group || !current) return;
    const sep = () => h('span', { class: 'ce-breadcrumb-sep', 'aria-hidden': 'true' }, '/');
    crumb.append(h('span', null, 'Cak Ed'), sep(), ...(isDirectLink(group) ? [] : [h('span', null, group.label), sep()]), h('strong', { 'aria-current': 'page' }, current.label));
  }

  /** A route the account may not open shows an explanation instead of a failed request. */
  function guarded(path: string, permission: string | readonly string[] | undefined, render: (host: HTMLElement) => void): (route: unknown, host: HTMLElement) => void {
    return (_route, host) => {
      setActive(path);
      if (can(permission)) render(host);
      else mount(host, emptyState('shield', 'Akses tidak tersedia', 'Peran akun Anda tidak memiliki izin untuk membuka halaman ini. Hubungi Owner bila Anda memerlukannya.'));
    };
  }

  const ownerAccessHost = h('section', { class: 'ce-stack', id: 'owner-access' });
  const ownerPeopleHost = h('section', { class: 'ce-stack', id: 'owner-people' });
  const ownerAccess = createOwnerAccess(ownerAccessHost, () => credentials.token, () => { void app.logout(); });
  const setOwnerAccessIdentity = () => ownerAccess.setIdentity({ guest: false, ...(app.identity.id ? { id: app.identity.id } : {}), roles: app.identity.roles, permissions: app.identity.permissions, ...(app.identity.verification_level ? { verification_level: app.identity.verification_level } : {}), elevated_until: app.identity.elevated_until ?? null });

  const openDashboardSection = (host: HTMLElement, tab: string): void => {
    window.history.replaceState(null, '', '#/dashboard?tab=' + tab);
    setActive('/dashboard');
    renderAdminDashboard(host, app, (path) => router.navigate(path));
  };

  const router = createRouter(
    body,
    {
      '/dashboard': guarded('/dashboard', undefined, (host) => renderAdminDashboard(host, app, (path) => router.navigate(path))),
      // Old links (bookmarks, the bell, the bottom bar) open the Dashboard on the matching Ringkasan section.
      '/operasional': (_route, host) => openDashboardSection(host, 'ops'),
      '/live': (_route, host) => openDashboardSection(host, 'tracking'),
      '/order': guarded('/order', 'orders.read.all', (host) => renderAdminOrders(host, app)),
      '/driver': guarded('/driver', 'drivers.read.all', (host) => renderDriverDirectory(host, app)),
      '/driver/verifikasi': guarded('/driver/verifikasi', 'drivers.applications.review', (host) => renderDriverApplications(host, app)),
      '/driver/perubahan': guarded('/driver/perubahan', 'drivers.changes.review', (host) => renderDriverChanges(host, app)),
      '/driver/risiko': guarded('/driver/risiko', 'drivers.read.all', (host) => renderAdminDriverRisk(host, app, (path) => router.navigate(path))),
      '/bantuan': guarded('/bantuan', 'orders.read.all', (host) => renderAdminSupport(host, app, (path) => router.navigate(path))),
      '/driver/rating': guarded('/driver/rating', 'drivers.read.all', (host) => renderDriverRatings(host, app)),
      '/pelanggan': guarded('/pelanggan', 'orders.read.all', (host) => renderAdminCustomers(host, app)),
      '/pelanggan/loyalty': guarded('/pelanggan/loyalty', 'masterdata.read', (host) => renderLoyaltyPage(host, app)),
      '/cek-ongkir': guarded('/cek-ongkir', 'orders.read.all', (host) => renderAdminShippingCheck(host, app)),
      '/master': guarded('/master', DATA_HUB_PERMISSIONS, (host) => renderAdminDataHub(host, app)),
      '/master/ongkir': guarded('/master', DATA_HUB_PERMISSIONS, (host) => renderAdminDataHub(host, app, 'ongkir')),
      '/master/katalog': guarded('/master', DATA_HUB_PERMISSIONS, (host) => renderAdminDataHub(host, app, 'outlets')),
      '/master/banner': guarded('/master', DATA_HUB_PERMISSIONS, (host) => renderAdminDataHub(host, app, 'banner-placements')),
      '/master/impor': guarded('/master', DATA_HUB_PERMISSIONS, (host) => renderAdminDataHub(host, app, 'import')),
      '/pengaturan': guarded('/master', DATA_HUB_PERMISSIONS, (host) => renderAdminDataHub(host, app, 'loyalty')),
      '/pesan': guarded('/pesan', 'notifications.manage', (host) => renderAdminMessages(host, app)),
      '/informasi': guarded('/informasi', 'notifications.manage', (host) => renderAdminAnnouncements(host, app)),
      '/merchant': guarded('/merchant', 'catalog.manage', (host) => renderAdminMerchants(host, can('catalog.manage'), 'outlet')),
      '/merchant/pendaftaran': guarded('/merchant/pendaftaran', 'catalog.manage', (host) => renderAdminMerchants(host, can('catalog.manage'), 'pendaftaran')),
      '/driver/collector': guarded('/driver/collector', 'catalog.manage', (host) => renderAdminCollector(host, app)),
      '/driver/absensi': guarded('/driver/absensi', 'drivers.attendance.read.all', (host) => renderAdminAttendance(host, app)),
      '/absensi': guarded('/absensi', 'staff.attendance.submit.own', (host) => renderStaffAttendance(host, app)),
      '/absensi-gaji': guarded('/absensi-gaji', 'staff.attendance.read.all', (host) => renderAdminStaff(host, app)),
      '/keuangan': guarded('/keuangan', 'settlements.read.all', (host) => renderAdminFinance(host, app)),
      '/laporan': guarded('/laporan', 'settlements.read.all', (host) => renderAdminReports(host, app)),
      '/keuangan/biaya': guarded('/keuangan', 'settlements.adjust', (host) => renderAdminFinance(host, app, 'expenses')),
      '/keuangan/rekening': guarded('/keuangan', 'settlements.read.all', (host) => renderAdminFinance(host, app, 'accounts')),
      '/profil': guarded('/profil', undefined, (host) => {
        const accountHost = h('div', { class: 'ce-stack' });
        mount(host, accountHost);
        renderAccount(accountHost, app);
      }),
      // Owner, 12 Okt 2026: was one long page (person list immediately followed by the whole Akses Owner panel) —
      // now the same one-row-per-section, tap-to-expand pattern as Keuangan/Laporan/Absensi & Gaji.
      '/akses-owner': guarded('/akses-owner', 'owner.users.manage', (host) => {
        renderHub(host, {
          title: 'Data Pengguna', subtitle: 'Ubah data akun, driver, dan kendaraan, atau atur peran dan persetujuan akses.',
          sections: [
            { id: 'people', label: 'Data Pengguna', group: 'Pengguna', icon: 'users', render: (panel) => { mount(panel, ownerPeopleHost); renderOwnerPeople(ownerPeopleHost, app); } },
            { id: 'access', label: 'Peran dan Persetujuan Akses', group: 'Pengguna', icon: 'shield', render: (panel) => { mount(panel, ownerAccessHost); setOwnerAccessIdentity(); } },
          ],
        });
      }),
      '/akses-api': guarded('/akses-api', 'owner.users.manage', (host) => renderOwnerApiKeys(host, app)),
      '/aksi-ai': guarded('/aksi-ai', 'owner.ai_actions.approve', (host) => renderOwnerAiActions(host, app)),
    },
    '/dashboard',
  );

  mount(root, h('div', { class: 'ce-shell ce-shell-admin' }, sidebar, content, mobileBar));
  router.start();
  return () => { router.stop(); tools.destroy(); ownerAccess.reset(); };
}
