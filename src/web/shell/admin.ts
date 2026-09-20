import { createOwnerAccess } from '../rbac.js';
import type { AppContext } from '../session.js';
import { credentials } from '../ui/api.js';
import { openDialog } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { icon, type IconName } from '../ui/icons.js';
import { createRouter } from '../ui/router.js';
import { renderAccount } from '../views/account.js';
import { renderAdminAttendance } from '../views/admin-attendance.js';
import { renderAdminMaster } from '../views/admin-master.js';
import { renderDriverApplications, renderDriverDirectory } from '../views/admin-drivers.js';
import { renderAdminCatalog } from '../views/admin-catalog.js';
import { renderAdminCustomers } from '../views/admin-customers.js';
import { renderAdminDashboard } from '../views/admin-dashboard.js';
import { renderDriverChanges, renderDriverRatings } from '../views/admin-driver-extra.js';
import { renderAdminFinance } from '../views/admin-finance.js';
import { renderAdminMessages } from '../views/admin-messages.js';
import { renderAdminSettings } from '../views/admin-settings.js';
import { renderAdminOrders } from '../views/admin-orders.js';

type NavItem = { path: string; label: string; icon: IconName; permission?: string };
type NavGroup = { label: string; items: NavItem[] };

/** Desktop collapsible sidebar; DESIGN_SYSTEM.md §8.4 collapses to bottom nav + More under 768px via CSS. */
export function mountAdminShell(root: HTMLElement, app: AppContext): () => void {
  const can = (permission?: string) => !permission || app.identity.permissions.includes(permission);
  const groups: NavGroup[] = [
    { label: 'Ringkasan', items: [{ path: '/dashboard', label: 'Dashboard', icon: 'grid' }] },
    { label: 'Order', items: [{ path: '/order', label: 'Order dan Invoice', icon: 'package', permission: 'orders.read.all' }, { path: '/pelanggan', label: 'Pelanggan', icon: 'users', permission: 'orders.read.all' }] },
    { label: 'Driver', items: [{ path: '/driver', label: 'Data Driver', icon: 'users', permission: 'drivers.read.all' }, { path: '/driver/verifikasi', label: 'Verifikasi Pendaftaran', icon: 'shield', permission: 'drivers.applications.review' }, { path: '/driver/perubahan', label: 'Verifikasi Perubahan', icon: 'file', permission: 'drivers.changes.review' }, { path: '/driver/rating', label: 'Rating Driver', icon: 'star', permission: 'drivers.read.all' }, { path: '/driver/absensi', label: 'Riwayat Absensi', icon: 'history', permission: 'drivers.attendance.read.all' }] },
    { label: 'Keuangan', items: [{ path: '/keuangan', label: 'Saldo dan Top-up', icon: 'wallet', permission: 'settlements.read.all' }] },
    { label: 'Master Data', items: [{ path: '/master/ongkir', label: 'Ongkir dan Layanan', icon: 'sliders', permission: 'masterdata.read' }, { path: '/master/katalog', label: 'Outlet dan Produk', icon: 'pin', permission: 'masterdata.read' }, { path: '/pengaturan', label: 'Pengaturan', icon: 'key', permission: 'masterdata.read' }] },
    { label: 'Pesan', items: [{ path: '/pesan', label: 'Pesan WhatsApp', icon: 'bell', permission: 'notifications.manage' }] },
    { label: 'Akun', items: [{ path: '/profil', label: 'Profil Saya', icon: 'user' }] },
  ];

  const content = h('div', { class: 'ce-admin-content', id: 'main', tabindex: -1 });
  const asideList = h('nav', { class: 'ce-sidebar-nav', 'aria-label': 'Navigasi admin' });
  const buttons = new Map<string, HTMLButtonElement>();
  let collapsed = false;

  const sidebar = h('aside', { class: 'ce-sidebar' },
    h('div', { class: 'ce-sidebar-head' },
      h('span', { class: 'ce-brand', 'aria-label': 'Cak Ed Indonesia' }, h('span', { class: 'ce-brand-mark', 'aria-hidden': 'true' }, 'ce'), h('span', { class: 'ce-brand-name' }, 'CAK ED')),
      h('button', { type: 'button', class: 'ce-icon-btn', 'aria-label': 'Ciutkan menu', onClick: () => { collapsed = !collapsed; sidebar.classList.toggle('is-collapsed', collapsed); } }, icon('menu', { size: 18 })),
    ),
    asideList,
  );

  for (const group of groups) {
    const visible = group.items.filter((item) => can(item.permission));
    if (!visible.length) continue;
    asideList.append(h('span', { class: 'ce-sidebar-label' }, group.label));
    for (const item of visible) {
      const navButton = h('button', { type: 'button', class: 'ce-sidebar-item', onClick: () => router.navigate(item.path) }, icon(item.icon, { size: 18 }), h('span', null, item.label));
      buttons.set(item.path, navButton);
      asideList.append(navButton);
    }
  }

  const allItems = groups.flatMap((group) => group.items).filter((item) => can(item.permission));
  const primaryItems = allItems.length > 4 ? allItems.slice(0, 3) : allItems;
  const openMore = () => {
    const dialog = openDialog({
      title: 'Menu lainnya', variant: 'sheet',
      body: h('div', { class: 'ce-more-list' }, allItems.map((item) => h('button', { type: 'button', class: 'ce-sidebar-item', onClick: () => { dialog.close(); router.navigate(item.path); } }, icon(item.icon, { size: 18 }), h('span', null, item.label)))),
    });
  };
  const mobileBar = h('nav', { class: 'ce-bottom-nav ce-bottom-nav-admin', 'aria-label': 'Navigasi utama' },
    ...primaryItems.map((item) => h('button', { type: 'button', class: 'ce-nav-item', onClick: () => router.navigate(item.path) }, icon(item.icon, { size: 20 }), h('span', null, item.label))),
    allItems.length > 4 ? h('button', { type: 'button', class: 'ce-nav-item', onClick: openMore }, icon('more', { size: 20 }), h('span', null, 'Lainnya')) : null);

  function setActive(path: string): void {
    for (const [itemPath, node] of buttons) { node.classList.toggle('is-active', itemPath === path); node.setAttribute('aria-current', itemPath === path ? 'page' : 'false'); }
  }

  const isOwner = app.identity.roles.some((grant) => grant.role === 'OWNER');
  const ownerAccessHost = h('section', { class: 'ce-stack', id: 'owner-access' });
  const ownerAccess = createOwnerAccess(ownerAccessHost, () => credentials.token, () => { void app.logout(); });

  const router = createRouter(
    {
      '/dashboard': () => { setActive('/dashboard'); renderAdminDashboard(content, app, (path) => router.navigate(path)); },
      '/order': () => { setActive('/order'); renderAdminOrders(content, app); },
      '/driver': () => { setActive('/driver'); renderDriverDirectory(content, app); },
      '/driver/verifikasi': () => { setActive('/driver/verifikasi'); renderDriverApplications(content, app); },
      '/driver/perubahan': () => { setActive('/driver/perubahan'); renderDriverChanges(content, app); },
      '/driver/rating': () => { setActive('/driver/rating'); renderDriverRatings(content, app); },
      '/pelanggan': () => { setActive('/pelanggan'); renderAdminCustomers(content, app); },
      '/master/katalog': () => { setActive('/master/katalog'); renderAdminCatalog(content, app); },
      '/pesan': () => { setActive('/pesan'); renderAdminMessages(content, app); },
      '/pengaturan': () => { setActive('/pengaturan'); renderAdminSettings(content, app); },
      '/driver/absensi': () => { setActive('/driver/absensi'); renderAdminAttendance(content, app); },
      '/keuangan': () => { setActive('/keuangan'); renderAdminFinance(content, app); },
      '/master/ongkir': () => { setActive('/master/ongkir'); renderAdminMaster(content, app); },
      '/profil': () => {
        setActive('/profil');
        const accountHost = h('div', { class: 'ce-stack' });
        mount(content, accountHost, isOwner ? ownerAccessHost : null);
        renderAccount(accountHost, app);
        if (isOwner) ownerAccess.setIdentity({ guest: false, ...(app.identity.id ? { id: app.identity.id } : {}), roles: app.identity.roles, permissions: app.identity.permissions, ...(app.identity.verification_level ? { verification_level: app.identity.verification_level } : {}), elevated_until: app.identity.elevated_until ?? null });
      },
    },
    '/dashboard',
  );

  mount(root, h('div', { class: 'ce-shell ce-shell-admin' }, sidebar, content, mobileBar));
  router.start();
  return () => { router.stop(); ownerAccess.reset(); };
}
