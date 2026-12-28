import { watchDispatchForAdmin } from '../ui/dispatch-admin.js';
import { createOwnerAccess } from '../rbac.js';
import type { AppContext } from '../session.js';
import { ApiError, get } from '../ui/api.js';
import { backHead, confirmDialog, emptyState, pageHead } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { brandLogo } from '../ui/brand-logo.js';
import { icon, type IconName } from '../ui/icons.js';
import { watchListChrome } from '../ui/list-chrome.js';
import { soundSwitch } from '../ui/sounds.js';
import { themeSwitch } from '../ui/theme.js';
import { liveRefresh } from '../ui/realtime.js';
import { createRouter, routeQuery } from '../ui/router.js';
import { latestWaiting, offBarCount, publishWaiting, waitingFor, waitingIn, waitingOnBar, type WaitingCounts } from '../ui/waiting.js';
import { lazyView } from '../ui/lazy-view.js';
import { renderAccount } from '../views/account.js';
import { renderAdminCollector } from '../views/admin-collector.js';
import { renderAdminAttendance } from '../views/admin-attendance.js';
import { DATA_HUB_PERMISSIONS, dataHubSections, renderAdminDataHub } from '../views/admin-data-hub.js';
import { renderDriverApplications, renderDriverDirectory } from '../views/admin-drivers.js';
import { renderAdminCustomers } from '../views/admin-customers.js';
import { renderAdminShippingCheck } from '../views/admin-shipping-check.js';
import { renderOwnerPeople } from '../views/owner-people.js';
import { renderOwnerDutyPhone } from '../views/owner-duty-phone.js';
import { renderOwnerStaffInvites } from '../views/owner-staff-invites.js';
import { renderOwnerApiKeys } from '../views/owner-api-keys.js';
import { renderOwnerPlacesUsage } from '../views/owner-places-usage.js';
import { renderOwnerAiActions } from '../views/owner-ai-actions.js';
import { renderAdminDashboard } from '../views/admin-dashboard.js';
import { renderDriverChanges, renderDriverRatings } from '../views/admin-driver-extra.js';
import { financeSectionLinks, renderAdminFinance } from '../views/admin-finance.js';
import { renderHub } from '../views/admin-hub.js';
import { renderAdminStaff, staffSectionLinks } from '../views/admin-staff.js';
import { renderStaffAttendance } from '../views/staff-attendance.js';
import { renderAdminMessages } from '../views/admin-messages.js';
import { renderAdminOrders } from '../views/admin-orders.js';
import { renderLoyaltyPage } from '../views/admin-settings.js';
import { renderAdminAudit } from '../views/admin-audit.js';
import { renderAdminMonitoring } from '../views/admin-monitoring.js';
import { renderAdminMerchants } from '../views/admin-merchants.js';
import { renderAdminReports, reportSectionLinks } from '../views/admin-reports.js';
import { renderAdminDriverRisk } from '../views/admin-driver-risk.js';
import { renderAdminGame } from '../views/admin-game.js';
import { renderAdminVoucher } from '../views/admin-voucher.js';
import { renderAdminKlasemen, renderAdminKlasemenDetail } from '../views/admin-klasemen.js';
import { renderAdminLeaves } from '../views/leaves.js';
import { renderAdminKasbon } from '../views/kasbon.js';
import { renderAdminGacor } from '../views/admin-gacor.js';
import { renderAdminPartnerMaster, renderAdminPartnerOrders } from '../views/admin-partners.js';
import { renderAdminAnomalies } from '../views/admin-anomalies.js';
import { renderAdminSupport } from '../views/admin-support.js';
import { renderAdminAnnouncements } from '../views/admin-announcements.js';
import { createAdminTools } from '../views/admin-topbar.js';

/** `tabDefault` marks the first section of a hub page: the one it opens when the URL names no `?tab=`. */
type NavItem = { path: string; label: string; icon: IconName; permission?: string | readonly string[]; hint?: string; short?: string; tabDefault?: boolean; heading?: string };
/** `hub` is a page (Keuangan, Laporan) whose submenus (opened with `?tab=`) the group lists; `section` is the small heading above neighbouring groups. */
type NavGroup = { label: string; items: NavItem[]; hub?: NavItem; section?: string };
/** A group holding a single item of the same name (Dashboard) is a plain link, not an accordion with one row inside. */
const isDirectLink = (group: NavGroup): boolean => group.items.length === 1 && group.items[0]!.label === group.label;

/** Desktop collapsible sidebar; DESIGN_SYSTEM.md §8.4 collapses to bottom nav + More under 768px via CSS. */
export function mountAdminShell(root: HTMLElement, app: AppContext, partnerMenu: readonly { id: string; code: string; name: string }[] = []): () => void {
  const can = (permission?: string | readonly string[]) => !permission || (typeof permission === 'string' ? app.identity.permissions.includes(permission) : permission.some((key) => app.identity.permissions.includes(key)));
  // Owner, 15 Nov 2026 (susunan menu baru): menus are grouped by function, under small section headings (Harian, Mitra,
  // Finance, Tim, Pengaturan). The sections of the four hub pages (Keuangan, Laporan, Absensi & Gaji, Master Data) are
  // submenus of whichever group fits them best, so a group can list tabs of several pages; each item still opens its own
  // `?tab=` of its page. A tab no group names stays reachable: it lands in the catch-all group of its page.
  const byId = <T extends { id: string }>(list: readonly T[]): Map<string, T> => new Map(list.map((entry) => [entry.id, entry]));
  const financeLinks = byId(financeSectionLinks(app));
  const reportLinks = byId(reportSectionLinks(app));
  const staffLinks = byId(staffSectionLinks(app));
  const dataLinks = byId(dataHubSections(app));
  const claimed = new Set<string>();
  type Link = { id: string; label: string; icon: IconName; permission?: string };
  /** Items for the named tabs of one hub page (skipping tabs the account does not have); `rename` only changes the sidebar label. */
  const tabs = (page: string, links: Map<string, Link>, ids: readonly string[], permission?: string | readonly string[], rename: Record<string, string> = {}): NavItem[] => ids.flatMap((id) => {
    const link = links.get(id);
    if (!link) return [];
    claimed.add(page + ':' + id);
    const itemPermission = permission ?? link.permission;
    return [{ path: page + '?tab=' + encodeURIComponent(id), label: rename[id] ?? link.label, icon: link.icon, ...(itemPermission ? { permission: itemPermission } : {}), ...(id === [...links.keys()][0] ? { tabDefault: true } : {}) }];
  });
  /** Every tab of a hub page that no group named, so a new section can never disappear from the sidebar. */
  const leftover = (page: string, links: Map<string, Link>, permission?: string | readonly string[]): NavItem[] => tabs(page, links, [...links.keys()].filter((id) => !claimed.has(page + ':' + id)), permission);
  const financePage = '/keuangan', reportPage = '/laporan', staffPage = '/absensi-gaji', dataPage = '/master';
  const financeTabs = (ids: readonly string[]): NavItem[] => tabs(financePage, financeLinks, ids);
  const reportTabs = (ids: readonly string[]): NavItem[] => tabs(reportPage, reportLinks, ids, 'settlements.read.all');
  const dataTabs = (ids: readonly string[], rename: Record<string, string> = {}): NavItem[] => tabs(dataPage, dataLinks, ids, DATA_HUB_PERMISSIONS, rename);

  // Cak Ed, 29 Nov 2026 (rombak menu): eight top-level menus, one level deep (no section headings). Duplicate entries were
  // folded into one place; their tabs are still "claimed" below so nothing falls into the catch-all lists.
  const hide = (items: NavItem[]): void => { void items; };
  // Duplicates kept reachable by their page but not listed twice: Outlet Dan Toko and Pendaftaran Akun Merchant (Merchant group has
  // Daftar Outlet / Pendaftaran Merchant), Loyalty page (Aturan Dan Program), Top-up Dan Klaim and Setoran reports (Keuangan).
  hide(dataTabs(['outlets', 'merchant-applications']));
  hide(reportTabs(['topup-klaim', 'setoran']));
  const groups: NavGroup[] = [
    { label: 'Dashboard', items: [{ path: '/dashboard', label: 'Dashboard', icon: 'grid' }] },
    { label: 'Order', items: [
      { path: '/order', label: 'Order Dan Invoice', hint: 'Order, Invoice, Dan Penugasan Driver', icon: 'package', permission: 'orders.read.all' },
      { path: '/cek-ongkir', label: 'Cek Ongkir', hint: 'Hitung Ongkir Cepat', icon: 'search', permission: 'orders.read.all' },
      { path: '/live', label: 'Live Tracking', hint: 'Peta Posisi Driver Di Lapangan', icon: 'radar', permission: 'operations.read' },
      { path: '/bantuan', label: 'Bantuan Pelanggan', hint: 'Keluhan Dari Halaman Invoice', icon: 'chat', permission: 'orders.read.all' },
      { path: '/pesan', label: 'Pesan WhatsApp', hint: 'Pesan Terkirim Dan Gagal', icon: 'whatsapp', permission: 'notifications.manage' },
      { path: '/informasi', label: 'Informasi Driver', hint: 'Banner Informasi Ke Driver', icon: 'bell', permission: 'notifications.manage' },
    ] },
    { label: 'Driver', items: [
      { path: '/driver', label: 'Data Driver', hint: 'Daftar, Saldo, Dan Status Driver', icon: 'users', permission: 'drivers.read.all', heading: 'Data Dan Verifikasi' },
      { path: '/driver/verifikasi', label: 'Verifikasi Pendaftaran', hint: 'Pendaftaran Driver Baru', icon: 'shield', permission: 'drivers.applications.review' },
      { path: '/pendaftaran-staf', label: 'Pendaftaran Staf', hint: 'Link Dan Verifikasi Staf Baru', icon: 'users', permission: 'staff.applications.review' },
      { path: '/interview', label: 'Jadwal Interview', hint: 'Undangan Interview Pelamar Driver', icon: 'chat', permission: 'drivers.applications.review' },
      { path: '/driver/perubahan', label: 'Verifikasi Perubahan', hint: 'Pengajuan Ubah Data Driver', icon: 'file', permission: 'drivers.changes.review' },
      { path: '/driver/absensi', label: 'Riwayat Absensi', hint: 'Absen Dan Jaket Driver', icon: 'history', permission: 'drivers.attendance.read.all', heading: 'Absensi Dan Izin' },
      { path: '/driver/izin', label: 'Izin Driver', hint: 'Izin Acara Keluarga, Sakit, Atau Musibah', icon: 'file', permission: 'drivers.read.all' },
      { path: '/driver/rating', label: 'Rating Driver', hint: 'Skor Gabungan Driver Dan Ulasan Pelanggan', icon: 'star', permission: 'drivers.read.all', heading: 'Performa' },
      { path: '/driver/gacor', label: 'Gacor', hint: 'Driver Pilihan, Rekomendasi, Dan Performa', icon: 'star', permission: 'drivers.read.all' },
      { path: '/driver/klasemen', label: 'Klasemen Dan Hadiah', hint: 'Juara Order Dan Ongkir Terbanyak Tiap Bulan', icon: 'chart', permission: 'drivers.read.all' },
      { path: '/driver/risiko', label: 'Papan Risiko', hint: 'Driver Yang Perlu Perhatian', icon: 'alert', permission: 'drivers.read.all' },
      { path: '/driver/anomali', label: 'Peringatan Anomali', hint: 'Bukti TF Dobel Dan Pola Janggal', icon: 'alert', permission: 'drivers.read.all' },
      ...reportTabs(['performa']),
    ] },
    { label: 'Mitra', items: [
      { path: '/pelanggan', label: 'Daftar Pelanggan', hint: 'Pelanggan, Akun, Dan Riwayat Order', icon: 'users', permission: 'orders.read.all', heading: 'Pelanggan' },
      { path: '/game', label: 'Game Balap', hint: 'Ranking, Skor, Dan Hadiah Game Pelanggan', icon: 'star', permission: 'game.manage' },
      { path: '/voucher', label: 'Voucher Ongkir', hint: 'Kartu Voucher QR Dan Kode Promo Potongan Ongkir', icon: 'tag', permission: 'vouchers.manage' },
      { path: '/merchant', label: 'Daftar Outlet', hint: 'Outlet Hasil Collect Data Dan Status Klaim', icon: 'shop', permission: 'catalog.manage', heading: 'Merchant' },
      { path: '/merchant/pendaftaran', label: 'Pendaftaran Merchant', hint: 'Pendaftaran Merchant Baru', icon: 'file', permission: 'catalog.manage' },
      { path: '/driver/collector', label: 'Collector Outlet', hint: 'Collector Dan Outlet', icon: 'pin', permission: 'catalog.manage' },
      ...dataTabs(['merchant-branches', 'products', 'merchant-categories', 'banner-submissions'], { 'banner-submissions': 'Pengajuan Banner' }),
      // Cak Ed, 15 Nov 2026: Mitra > Rumah Sakit, one submenu per partner (RSINU, RSIM, Prodia ...); the list comes from Master Mitra.
      ...partnerMenu.map((partner, index): NavItem => ({ path: '/mitra/' + partner.id, label: partner.name, hint: 'Transaksi ' + partner.name, icon: 'package', permission: 'orders.read.all', ...(index === 0 ? { heading: 'Rumah Sakit' } : {}) })),
      { path: '/mitra-master', label: 'Master Mitra', hint: 'Tujuan, Ongkir, Dan Driver Terpilih Tiap Mitra', icon: 'shop', permission: 'orders.read.all', ...(partnerMenu.length ? {} : { heading: 'Rumah Sakit' }) },
    ] },
    { label: 'Keuangan', hub: { path: financePage, label: 'Keuangan', hint: 'Top-up, Klaim, Refund, Saldo, Tutup Hari', icon: 'wallet', permission: 'settlements.read.all' },
      items: [...financeTabs(['summary', 'deposits', 'claims', 'refunds', 'balances', 'all-entries', 'merchants', 'transactions', 'accounts', 'close'])] },
    { label: 'Laporan', hub: { path: reportPage, label: 'Laporan', hint: 'Omset, Performa, Dan Ringkasan Bisnis', icon: 'chart', permission: 'settlements.read.all' },
      items: [...reportTabs(['omset', 'ringkasan', 'bulanan', 'tahunan', 'reward', 'kepadatan', 'laba-rugi', 'arus-kas', 'neraca', 'jurnal', 'pajak', 'advisor']), ...leftover(reportPage, reportLinks, 'settlements.read.all')] },
    { label: 'Tim', items: [
      ...tabs(staffPage, staffLinks, ['staff'], undefined, { staff: 'Data Karyawan' }),
      { path: '/absensi', label: 'Absensi Saya', hint: 'Absen Masuk Dan Pulang Staf', icon: 'history', permission: 'staff.attendance.submit.own' },
      { path: '/kasbon', label: 'Kasbon', hint: 'Kasbon Karyawan Dan Driver', icon: 'wallet', permission: ['payroll.read.own', 'payroll.manage'] },
      ...tabs(staffPage, staffLinks, ['shift-reports', 'recap', 'payroll']),
      ...leftover(staffPage, staffLinks),
    ] },
    { label: 'Pengaturan', items: [
      ...dataTabs(['ongkir', 'region-map', 'layanan', 'biaya', 'satuan', 'area', 'operasional', 'merchant'], { merchant: 'Biaya Merchant' }).map((item, index) => index === 0 ? { ...item, heading: 'Tarif Dan Layanan' } : item),
      ...[...financeTabs(['rules']), ...dataTabs(['office-location', 'min-balance', 'dispatch', 'progress-gaps', 'rating', 'loyalty'], { rating: 'Pengaturan Rating', loyalty: 'Loyalty Pelanggan' })].map((item, index) => index === 0 ? { ...item, heading: 'Aturan Dan Program' } : item),
      ...[...dataTabs(['branding', 'app-icons', 'sounds', 'company-site', 'whatsapp', 'order-parser', 'system', 'import', 'banner-placements'], { 'banner-placements': 'Opsi Penempatan Banner' }), ...leftover(dataPage, dataLinks, DATA_HUB_PERMISSIONS), ...leftover(financePage, financeLinks)].map((item, index) => index === 0 ? { ...item, heading: 'Tampilan Dan Sistem' } : item),
      { path: '/akses-owner', label: 'Data Pengguna', hint: 'Akun, Peran, Dan Persetujuan Akses', icon: 'shield', permission: 'owner.users.manage', heading: 'Akun Dan Keamanan' },
      { path: '/monitoring', label: 'Monitoring Sistem', hint: 'Server, Cadangan, Cloudflare, Dan Langganan', icon: 'gauge', permission: 'owner.users.manage' },
      { path: '/pantau-rilis', label: 'Pantau Rilis', hint: 'Tes, Staging, Produksi, Dan Keputusan Deploy', icon: 'gauge', permission: 'owner.users.manage' },
      { path: '/uji-staging', label: 'Uji Staging', hint: 'Coba Semua Aplikasi Staging Dan Putuskan', icon: 'gauge', permission: 'owner.users.manage' },
      { path: '/log-audit', label: 'Log Audit', hint: 'Siapa Mengubah Apa Dan Kapan', icon: 'history', permission: 'owner.users.manage' },
      { path: '/akses-api', label: 'Akses API Hermes', hint: 'Kunci Akses API', icon: 'key', permission: 'owner.users.manage' },
      { path: '/saran-alamat', label: 'Saran Alamat', hint: 'Kuota Google Dan Photon', icon: 'pin', permission: 'owner.users.manage' },
      { path: '/aksi-ai', label: 'Aksi AI', hint: 'Persetujuan Aksi AI', icon: 'shield', permission: 'owner.ai_actions.approve' },
      { path: '/profil', label: 'Profil Saya', hint: 'Akun Dan Verifikasi Tambahan', icon: 'user', heading: 'Akun Saya' },
      { path: '/panduan', label: 'Panduan Dan FAQ', hint: 'Cara Memakai Portal Admin', icon: 'file' },
    ] },
  ];

  const crumb = h('nav', { class: 'ce-breadcrumb', 'aria-label': 'Jejak Halaman' });
  const body = h('div', { class: 'ce-admin-body' });
  const displayName = app.identity.display_name?.trim() || 'Admin';
  const initials = displayName.split(/\s+/).slice(0, 2).map((word) => word[0]?.toUpperCase() ?? '').join('');
  const roleLabel = app.identity.roles.some((grant) => grant.role === 'OWNER') ? 'Owner' : app.identity.roles.some((grant) => grant.role === 'FINANCE_ADMIN') ? 'Admin Keuangan' : app.identity.roles.some((grant) => grant.role === 'HRD') ? 'HRD' : 'Admin OPS';
  // Cak Ed, 14 Des 2026: the profile chip opens a small menu under it (Profil Saya, Panduan Dan FAQ, Keluar) instead of
  // going straight to the Profile page, so Keluar is one tap away on every Admin page.
  const accountMenu = h('div', { class: 'ce-account-menu', role: 'menu', hidden: true });
  const userButton = h('button', { type: 'button', class: 'ce-user-chip', 'aria-label': 'Menu Akun: ' + displayName, 'aria-haspopup': 'menu', 'aria-expanded': 'false' },
    h('span', { class: 'ce-user-avatar', 'aria-hidden': 'true' }, initials), h('span', { class: 'ce-user-text' }, h('strong', null, displayName), h('small', null, roleLabel)));
  const setAccountMenu = (open: boolean): void => { accountMenu.hidden = !open; userButton.setAttribute('aria-expanded', String(open)); };
  const accountItem = (iconName: IconName, label: string, onPick: () => void, danger = false): HTMLElement =>
    h('button', { type: 'button', role: 'menuitem', class: 'ce-account-item' + (danger ? ' is-danger' : ''), onClick: () => { setAccountMenu(false); onPick(); } }, icon(iconName, { size: 18 }), label);
  accountMenu.append(
    accountItem('user', 'Profil Saya', () => router.navigate('/profil')),
    accountItem('file', 'Panduan Dan FAQ', () => router.navigate('/panduan')),
    themeSwitch({ class: 'ce-account-item' }),
    soundSwitch({ class: 'ce-account-item ce-sound-row' }),
    accountItem('logout', 'Keluar', () => { void confirmDialog('Keluar', 'Anda Akan Keluar Dari Akun Ini Di Perangkat Ini.', 'Keluar', true).then((ok) => { if (ok) void app.logout(); }); }, true),
  );
  userButton.addEventListener('click', () => setAccountMenu(accountMenu.hidden));
  const onOutsideClick = (event: MouseEvent): void => { if (!accountMenu.hidden && !userChip.contains(event.target as Node)) setAccountMenu(false); };
  const onMenuEscape = (event: KeyboardEvent): void => { if (event.key === 'Escape' && !accountMenu.hidden) { setAccountMenu(false); userButton.focus(); } };
  document.addEventListener('click', onOutsideClick);
  document.addEventListener('keydown', onMenuEscape);
  const userChip = h('div', { class: 'ce-account-wrap' }, userButton, accountMenu);
  const tools = createAdminTools({ can, navigate: (path) => router.navigate(path) });
  // Cak Ed, 21 Des 2026 (HP): the menu is a drawer opened from the icon at the top left, not a tab of the bottom bar.
  const drawerBtn = h('button', { type: 'button', class: 'ce-icon-btn ce-pdrawer-btn', 'aria-label': 'Buka Menu', 'aria-haspopup': 'dialog', 'aria-expanded': 'false' }, icon('menu', { size: 22 })) as HTMLButtonElement;
  const content = h('div', { class: 'ce-admin-content', id: 'main', tabindex: -1 }, h('div', { class: 'ce-admin-top' }, drawerBtn, crumb, tools.root, userChip), body);
  const asideList = h('nav', { class: 'ce-sidebar-nav', 'aria-label': 'Navigasi Admin' });
  const panelTitle = h('div', { class: 'ce-navpanel-title' });
  const navNodes: { item: NavItem; node: HTMLButtonElement; size: number }[] = [];
  // Owner, 1 Nov 2026: the collapsed sidebar needs its own way back, so the toggle stays visible (stacked under the logo)
  // and the choice is remembered on this browser.
  let collapsed = false;
  try { collapsed = window.localStorage.getItem('ce_admin_sidebar') === 'collapsed'; } catch { /* storage blocked: start expanded */ }
  const toggle = h('button', { type: 'button', class: 'ce-icon-btn ce-sidebar-toggle' }, icon('chevron', { size: 18 })) as HTMLButtonElement;
  const applyCollapsed = (): void => {
    sidebar.classList.toggle('is-collapsed', collapsed);
    shell.classList.toggle('is-sidebar-collapsed', collapsed);
    const label = collapsed ? 'Perluas Menu' : 'Ciutkan Menu';
    toggle.setAttribute('aria-label', label);
    toggle.setAttribute('aria-expanded', String(!collapsed));
    toggle.title = label;
  };
  toggle.addEventListener('click', () => {
    collapsed = !collapsed;
    applyCollapsed();
    try { window.localStorage.setItem('ce_admin_sidebar', collapsed ? 'collapsed' : 'expanded'); } catch { /* not remembered */ }
  });

  const sidebar = h('aside', { class: 'ce-sidebar' },
    h('div', { class: 'ce-sidebar-head' },
      h('span', { class: 'ce-brand' }, h('span', { class: 'ce-brand-mark', 'aria-hidden': 'true' }, 'ce'), brandLogo('ce-sidebar-logo')),
      toggle,
    ),
    panelTitle,
    asideList,
  );

  // Groups open and close with a soft slide (grid rows 0fr -> 1fr); the group of the current page opens by itself.
  const sections: { heading: HTMLElement; items: { item: NavItem; node: HTMLButtonElement }[] }[] = [];
  const groupPanels = new Map<string, { toggle: HTMLButtonElement; wrap: HTMLElement }>();
  const setGroupOpen = (label: string, open: boolean): void => {
    const panel = groupPanels.get(label);
    if (!panel) return;
    panel.wrap.classList.toggle('is-open', open);
    panel.toggle.classList.toggle('is-open', open);
    panel.toggle.setAttribute('aria-expanded', String(open));
  };
  const menuSearch = h('input', { type: 'search', class: 'ce-sidebar-search', placeholder: 'Cari Menu…', 'aria-label': 'Cari Menu' }) as HTMLInputElement;
  const noMenu = h('p', { class: 'ce-muted ce-sidebar-empty ce-keep', hidden: true }, 'Menu Tidak Ditemukan.');
  const matches = (item: NavItem, query: string): boolean => !query || (item.label + ' ' + (item.hint ?? '')).toLowerCase().includes(query);
  function filterSidebar(): void {
    const query = menuSearch.value.trim().toLowerCase();
    asideList.classList.toggle('is-filtering', query !== '');
    let shown = 0;
    for (const section of sections) {
      let any = false;
      for (const { item, node } of section.items) { const show = matches(item, query); node.hidden = !show; any = any || show; if (show) shown += 1; }
      section.heading.hidden = !any;
    }
    noMenu.hidden = shown > 0;
  }
  menuSearch.addEventListener('input', filterSidebar);
  asideList.append(menuSearch);
  // Owner, 15 Nov 2026: each section heading (Harian, Mitra, Finance, Tim, Pengaturan) opens and closes its groups, and only
  // one section is open at a time (accordion). The section of the current page opens by itself.
  const sectionPanels = new Map<string, { toggle: HTMLButtonElement; wrap: HTMLElement }>();
  const setSectionOpen = (name: string, open: boolean): void => {
    for (const [key, panel] of sectionPanels) {
      const on = open && key === name;
      if (!on && key !== name) { panel.wrap.classList.remove('is-open'); panel.toggle.classList.remove('is-open'); panel.toggle.setAttribute('aria-expanded', 'false'); continue; }
      panel.wrap.classList.toggle('is-open', on);
      panel.toggle.classList.toggle('is-open', on);
      panel.toggle.setAttribute('aria-expanded', String(on));
    }
  };
  let lastSection: string | undefined;
  let target: HTMLElement = asideList;
  for (const group of groups) {
    const visible = group.items.filter((item) => can(item.permission));
    if (!visible.length) continue;
    // A section is drawn only when one of its groups is visible to this account.
    if (group.section !== lastSection) {
      lastSection = group.section;
      target = asideList;
      if (group.section) {
        const name = group.section;
        const sectionToggle = h('button', { type: 'button', class: 'ce-sidebar-section ce-sidebar-section-toggle', 'aria-expanded': 'false' }, h('span', null, name), icon('chevron', { size: 16 })) as HTMLButtonElement;
        const sectionList = h('div', { class: 'ce-sidebar-section-items' });
        const sectionWrap = h('div', { class: 'ce-sidebar-collapse', id: 'ce-sec-' + name.toLowerCase().replace(/[^a-z0-9]+/g, '-') }, h('div', null, sectionList));
        sectionToggle.setAttribute('aria-controls', sectionWrap.id);
        sectionPanels.set(name, { toggle: sectionToggle, wrap: sectionWrap });
        sectionToggle.addEventListener('click', () => setSectionOpen(name, !sectionWrap.classList.contains('is-open')));
        asideList.append(sectionToggle, sectionWrap);
        target = sectionList;
      }
    }
    if (isDirectLink(group)) {
      const direct = visible[0]!;
      const directButton = h('button', { type: 'button', class: 'ce-sidebar-item ce-sidebar-direct', title: direct.label, onClick: () => router.navigate(direct.path) }, icon(direct.icon, { size: 18 }), h('span', null, direct.label));
      navNodes.push({ item: direct, node: directButton, size: 18 });
      sections.push({ heading: directButton, items: [{ item: direct, node: directButton }] });
      target.append(directButton);
      continue;
    }
    // Owner, 15 Nov 2026: a section with one group (Karyawan) has no group heading of its own; its menus sit right under the section.
    if (group.section && groups.filter((entry) => entry.section === group.section && entry.items.some((item) => can(item.permission))).length === 1) {
      for (const item of visible) {
        const flatButton = h('button', { type: 'button', class: 'ce-sidebar-item', title: item.label, onClick: () => router.navigate(item.path) }, icon(item.icon, { size: 18 }), h('span', null, item.label));
        navNodes.push({ item, node: flatButton, size: 18 });
        sections.push({ heading: flatButton, items: [{ item, node: flatButton }] });
        target.append(flatButton);
      }
      continue;
    }
    const toggleButton = h('button', { type: 'button', class: 'ce-sidebar-label ce-sidebar-group-toggle', 'aria-expanded': 'false' }, h('span', null, group.label), icon('chevron', { size: 16 })) as HTMLButtonElement;
    const list = h('div', { class: 'ce-sidebar-group-items' });
    const wrap = h('div', { class: 'ce-sidebar-collapse' }, h('div', null, list));
    const section: (typeof sections)[number] = { heading: h('div', { class: 'ce-sidebar-group', 'data-group': group.label }, toggleButton, wrap), items: [] };
    sections.push(section);
    groupPanels.set(group.label, { toggle: toggleButton, wrap });
    toggleButton.addEventListener('click', () => { if (!wrap.classList.contains('is-open')) setPanelGroup(group.label); const willOpen = !wrap.classList.contains('is-open'); if (willOpen) for (const other of groupPanels.keys()) if (other !== group.label) setGroupOpen(other, false); setGroupOpen(group.label, willOpen); });
    target.append(section.heading);
    for (const item of visible) {
      if (item.heading) list.append(h('div', { class: 'ce-sidebar-subhead' }, item.heading));
      const navButton = h('button', { type: 'button', class: 'ce-sidebar-item', title: item.label, onClick: () => router.navigate(item.path) }, icon(item.icon, { size: 18 }), h('span', null, item.label));
      navNodes.push({ item, node: navButton, size: 18 });
      section.items.push({ item, node: navButton });
      list.append(navButton);
    }
  }
  asideList.append(noMenu);

  // Redesain Admin (Cak Ed, 14-15 Des 2026, sesuai artefak): desktop dan tablet memakai rel ikon grup di kiri, dan submenu
  // grup yang dipilih tampil di panel di sebelahnya (bukan akordeon). Mulai 1100 px panel selalu tampil; 768-1099 px panel
  // membuka ke samping saat grup diketuk dan mendorong halaman. Grup satu menu (Dashboard) langsung membuka halamannya.
  const RAIL_ICON: Record<string, IconName> = { Dashboard: 'grid', Order: 'package', Driver: 'bike', Mitra: 'shop', Keuangan: 'wallet', Laporan: 'chart', Tim: 'users', Pengaturan: 'sliders' };
  const railButtons = new Map<string, HTMLButtonElement>();
  let panelGroup: string | null = null;
  function setPanelGroup(label: string | null): void {
    panelGroup = label;
    const group = groups.find((entry) => entry.label === label);
    const solo = !group || isDirectLink(group) || group.items.filter((item) => can(item.permission)).length <= 1;
    shell.classList.toggle('is-nav-solo', solo);
    panelTitle.textContent = label ?? '';
    for (const node of Array.from(asideList.querySelectorAll<HTMLElement>('.ce-sidebar-group'))) node.classList.toggle('is-panel', node.dataset.group === label);
    if (label && !solo) setGroupOpen(label, true);
    for (const [key, node] of railButtons) node.classList.toggle('is-open', key === label);
  }
  const closeFly = (): void => { shell.classList.remove('is-nav-fly'); };
  const rail = h('nav', { class: 'ce-rail', 'aria-label': 'Grup Menu Admin' }, brandLogo('ce-rail-brand'));
  for (const group of groups) {
    const visible = group.items.filter((item) => can(item.permission));
    if (!visible.length) continue;
    const single = isDirectLink(group) || visible.length === 1;
    const railButton = h('button', { type: 'button', class: 'ce-rail-item', title: group.label, 'aria-label': group.label }, icon(RAIL_ICON[group.label] ?? 'grid', { size: 22 }), h('span', null, group.label)) as HTMLButtonElement;
    railButton.addEventListener('click', () => {
      if (single) { closeFly(); router.navigate(visible[0]!.path); return; }
      const narrow = window.matchMedia('(max-width: 1099px)').matches;
      if (narrow && shell.classList.contains('is-nav-fly') && panelGroup === group.label) { closeFly(); return; }
      setPanelGroup(group.label);
      if (narrow) shell.classList.add('is-nav-fly');
    });
    railButtons.set(group.label, railButton);
    rail.append(railButton);
  }
  const firstSection = sectionPanels.keys().next().value;
  if (firstSection) setSectionOpen(firstSection, true);

  const allItems = groups.flatMap((group) => (group.hub ? [group.hub, ...group.items] : group.items)).filter((item) => can(item.permission));
  // Owner decision, 4 Okt 2026 (revisi 11 Okt 2026): 4 bottom-nav priorities plus "Lainnya" — each role sees only
  // what it actually runs day to day. The gate here is stricter than the page's own access permission on purpose:
  // Finance Admin can still open Data Driver (it holds `drivers.read.all`, e.g. to correct a deposit) but that is
  // not its everyday screen. Slot 3 and slot 4 each try a primary candidate first, then fall back to whichever the
  // role actually has — without this, Admin Operasional (no `settlements.read.all`) and Admin Keuangan (no
  // `drivers.manage`) each lost a slot to a page they cannot open, leaving only 3 of 4 filled (Owner is unaffected:
  // it passes every primary gate, so its bar is unchanged from before this revision).
  type Slot = { path: string; gate?: string };
  const OWNER_SLOTS: Slot[][] = [
    [{ path: '/dashboard' }],
    [{ path: '/order', gate: 'orders.read.all' }],
    [{ path: '/driver', gate: 'drivers.manage' }, { path: '/laporan', gate: 'settlements.read.all' }],
    [{ path: '/keuangan', gate: 'settlements.read.all' }, { path: '/live', gate: 'operations.read' }],
  ];
  // Owner, 15 Nov 2026: the bottom bar differs per role. Admin Operasional: Dashboard, Order, Absensi (middle, highlighted),
  // Live (STAY queue and each driver's stage). HRD: Dashboard, Driver (applicants, active, resigned), Order, Interview.
  // Admin Keuangan: Dashboard, Verifikasi (Keuangan), Rekening, Transaksi (Cak Ed, 23 Des 2026). Owner keeps the bar above. A role without a page falls back to the next candidate.
  const SLOTS_BY_LAYOUT: Record<string, Slot[][]> = {
    owner: OWNER_SLOTS,
    ops: [
      [{ path: '/dashboard' }],
      [{ path: '/order', gate: 'orders.read.all' }],
      [{ path: '/absensi', gate: 'staff.attendance.submit.own' }, { path: '/driver', gate: 'drivers.read.all' }],
      [{ path: '/live', gate: 'operations.read' }, { path: '/driver', gate: 'drivers.read.all' }],
    ],
    hrd: [
      [{ path: '/dashboard' }],
      [{ path: '/driver', gate: 'drivers.read.all' }],
      [{ path: '/order', gate: 'orders.read.all' }],
      [{ path: '/interview', gate: 'drivers.applications.review' }, { path: '/live', gate: 'operations.read' }],
    ],
    finance: [
      [{ path: '/dashboard' }],
      [{ path: '/keuangan', gate: 'settlements.read.all' }],
      [{ path: '/keuangan?tab=accounts', gate: 'settlements.read.all' }],
      [{ path: '/keuangan?tab=transactions', gate: 'settlements.adjust' }, { path: '/laporan', gate: 'settlements.read.all' }],
    ],
  };
  const heldRoles = new Set(app.identity.roles.map((grant) => grant.role));
  const barLayout = heldRoles.has('OWNER') ? 'owner' : heldRoles.has('HRD') ? 'hrd' : heldRoles.has('OPS_ADMIN') ? 'ops' : heldRoles.has('FINANCE_ADMIN') ? 'finance' : 'owner';
  const PRIMARY_SLOTS = SLOTS_BY_LAYOUT[barLayout] ?? OWNER_SLOTS;
  const primaryItems = PRIMARY_SLOTS
    .map((candidates) => candidates.find((candidate) => !candidate.gate || can(candidate.gate)))
    .filter((candidate): candidate is { path: string; gate?: string } => Boolean(candidate))
    .map((candidate) => allItems.find((item) => item.path === candidate.path)).filter((item): item is NavItem => Boolean(item));
  // Owner, 22 Okt 2026 (desain Admin HP): the bottom bar carries short labels so none is cut off, and "Menu" is a full page
  // listing EVERY menu of every group (nothing is left out on a phone): one chip per group, one row per menu with a hint.
  const SHORT_LABELS: Record<string, string> = { '/dashboard': 'Dashboard', '/order': 'Order', '/driver': 'Driver', '/laporan': 'Laporan', '/keuangan': 'Verifikasi', '/live': 'Live', '/absensi': 'Absensi', '/interview': 'Interview' };
  // Only Dashboard has its own bottom-bar tab; every other group (a single-item one such as Merchant included) is a chip here.
  const menuGroups = groups.filter((group) => !group.items.every((item) => item.path === '/dashboard'));
  // Phone "Menu" (Owner, 27 Okt 2026): first the group names; a group opens its list of menus. Master Data lists its
  // sections here, and each opens as a full page. Typing in "Cari menu" lists matching menus from every group instead.
  const GROUP_ICON: Record<string, IconName> = { Operasi: 'radar', Order: 'package', Driver: 'users', Pelanggan: 'users', Merchant: 'shop', 'Rumah Sakit': 'package', Keuangan: 'wallet', Laporan: 'chart', Akuntansi: 'file', Karyawan: 'users', Mitra: 'shop', Tim: 'history', Pengaturan: 'gauge', 'Tarif Dan Layanan': 'route', 'Aturan Dan Program': 'sliders', 'Sistem Dan Tampilan': 'gauge', 'Akun Dan Keamanan': 'key' };
  const slug = (label: string): string => label.toLowerCase().replace(/\s+/g, '-');
  const markMenuActive = () => {
    for (const { node } of navNodes) { node.classList.remove('is-active'); node.setAttribute('aria-current', 'false'); }
    crumb.replaceChildren();
  };
  const menuRow = (iconName: IconName, title: string, hint: string | undefined, onClick: () => void): HTMLElement =>
    h('button', { type: 'button', class: 'ce-adm-menu-row', onClick }, icon(iconName, { size: 20 }), h('span', { class: 'ce-adm-menu-text' }, h('strong', null, title), hint ? h('small', null, hint) : null), icon('chevron', { size: 16 }));
  const renderMenu = (host: HTMLElement, groupSlug?: string) => {
    markMenuActive();
    const open = groupSlug ? menuGroups.find((group) => slug(group.label) === groupSlug) : undefined;
    const list = h('div', { class: 'ce-adm-menu-list' });
    if (open) {
      const rows = open.items.filter((item) => can(item.permission)).flatMap((item) => [...(item.heading ? [h('p', { class: 'ce-adm-menu-subhead' }, item.heading)] : []), menuRow(item.icon, item.label, item.hint, () => router.navigate(item.path))]);
      mount(list, rows);
      mount(host, h('div', { class: 'ce-stack ce-adm-menu' },
        backHead(open.label, () => router.navigate('/menu')), list));
      window.scrollTo(0, 0);
      return;
    }
    let query = '';
    const paint = () => {
      const needle = query.trim().toLowerCase();
      if (!needle) {
        mount(list, menuGroups.filter((group) => group.items.some((item) => can(item.permission)))
          .map((group) => menuRow(GROUP_ICON[group.label] ?? 'grid', group.label, group.items.length === 1 ? group.items[0]!.hint : group.items.filter((item) => can(item.permission)).map((item) => item.label).slice(0, 3).join(', '),
            // A group of one page opens that page; a group with several lists them first.
            () => router.navigate(group.items.filter((item) => can(item.permission)).length === 1 ? group.items.find((item) => can(item.permission))!.path : '/menu/' + slug(group.label)))));
        return;
      }
      const hits = menuGroups.flatMap((group) => group.items.filter((item) => can(item.permission) && matches(item, needle)));
      mount(list, hits.length ? hits.map((item) => menuRow(item.icon, item.label, item.hint, () => router.navigate(item.path))) : h('p', { class: 'ce-muted ce-keep' }, 'Menu Tidak Ditemukan.'));
    };
    const search = h('input', { type: 'search', class: 'ce-sidebar-search ce-adm-menu-search', placeholder: 'Cari Menu…', 'aria-label': 'Cari Menu' }) as HTMLInputElement;
    search.addEventListener('input', () => { query = search.value; paint(); });
    mount(host, h('div', { class: 'ce-stack ce-adm-menu' }, h('h1', { class: 'ce-page-title' }, 'Menu'), search, list));
    paint();
    window.scrollTo(0, 0);
  };
  const barNodes = new Map<string, HTMLButtonElement>();
  const barTabs = new Set(primaryItems.map((item) => item.path));
  const mobileBar = h('nav', { class: 'ce-bottom-nav ce-bottom-nav-admin', 'aria-label': 'Navigasi Utama' },
    ...primaryItems.map((item) => {
      // The Keuangan tab opens the verification queues, so on the bar it is "Verifikasi" with a shield, not the group's wallet (Cak Ed, 22 Des 2026).
      const barItem: NavItem = item.path === '/keuangan' ? { ...item, icon: 'shield' } : item;
      const node = h('button', { type: 'button', class: 'ce-nav-item' + (item.path === '/absensi' ? ' ce-nav-item-hot' : ''), onClick: () => router.navigate(item.path) }, icon(barItem.icon, { size: 20 }), h('span', null, SHORT_LABELS[item.path] ?? item.short ?? item.label));
      navNodes.push({ item: barItem, node, size: 20 });
      barNodes.set(item.path, node);
      return node;
    }));


  // Drawer menu (HP): an accordion per group; menus that already sit in the bottom bar are not repeated here.
  const barPaths = new Set(primaryItems.map((item) => item.path));
  const drawerClose = h('button', { type: 'button', class: 'ce-icon-btn', 'aria-label': 'Tutup Menu' }, icon('cross', { size: 20 })) as HTMLButtonElement;
  const drawerSearch = h('input', { type: 'search', class: 'ce-sidebar-search ce-pdrawer-search', placeholder: 'Cari Menu…', 'aria-label': 'Cari Menu' }) as HTMLInputElement;
  const drawerList = h('div', { class: 'ce-pdrawer-list' });
  const drawerPanel = h('aside', { class: 'ce-pdrawer', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Menu', hidden: true },
    h('div', { class: 'ce-pdrawer-head' }, brandLogo('ce-pdrawer-logo'), drawerClose), drawerSearch, drawerList);
  const drawerScrim = h('div', { class: 'ce-pdrawer-scrim', hidden: true });
  let drawerOpen = false;
  let drawerGroup: string | null = null;
  const closeDrawer = (): void => {
    if (!drawerOpen) return;
    drawerOpen = false;
    drawerBtn.setAttribute('aria-expanded', 'false'); drawerBtn.focus();
    // The drawer slides back and the scrim fades before both are hidden (Cak Ed, 22 Des 2026).
    drawerPanel.classList.add('is-leaving'); drawerScrim.classList.add('is-leaving');
    window.setTimeout(() => {
      if (drawerOpen) return;
      drawerPanel.hidden = true; drawerScrim.hidden = true;
      drawerPanel.classList.remove('is-leaving'); drawerScrim.classList.remove('is-leaving');
    }, 200);
  };
  // What waits for this account, next to the menu that opens it; the numbers change in place, so an open drawer never jumps.
  let drawerCounts: { node: HTMLElement; paths: string[] }[] = [];
  const setMenuCount = (node: HTMLElement, count: number): void => {
    const old = node.querySelector(':scope > .ce-menu-count');
    if (count <= 0) { old?.remove(); return; }
    const mark = old ?? h('i', { class: 'ce-menu-count' });
    mark.textContent = count > 99 ? '99+' : String(count);
    mark.setAttribute('aria-label', count + ' Menunggu');
    // In front of the chevron of a group heading, at the end of a menu row.
    if (!old) { const tail = node.lastElementChild; if (tail?.tagName.toLowerCase() === 'svg' && tail !== node.firstElementChild) tail.before(mark); else node.append(mark); }
  };
  const paintDrawerCounts = (): void => { for (const { node, paths } of drawerCounts) setMenuCount(node, waitingIn(paths, latestWaiting())); };
  const drawerRow = (item: NavItem): HTMLElement => {
    const row = h('button', { type: 'button', class: 'ce-pdrawer-row' + (item.path === router.path ? ' is-active' : ''), onClick: () => { closeDrawer(); router.navigate(item.path); } }, icon(item.icon, { size: 18 }), h('span', null, item.label));
    drawerCounts.push({ node: row, paths: [item.path] });
    return row;
  };
  const paintDrawer = (): void => {
    const needle = drawerSearch.value.trim().toLowerCase();
    drawerCounts = [];
    const entries = menuGroups.map((group) => ({ group, items: group.items.filter((item) => can(item.permission) && !barPaths.has(item.path)) })).filter((entry) => entry.items.length > 0);
    if (needle) {
      const hits = entries.flatMap((entry) => entry.items.filter((item) => matches(item, needle)));
      mount(drawerList, hits.length ? hits.map(drawerRow) : h('p', { class: 'ce-muted ce-keep' }, 'Menu Tidak Ditemukan.'));
      paintDrawerCounts();
      return;
    }
    mount(drawerList, entries.map((entry) => {
      const key = slug(entry.group.label);
      const open = drawerGroup === key;
      const heading = h('button', { type: 'button', class: 'ce-pdrawer-gh', 'aria-expanded': String(open), onClick: (event: MouseEvent) => { if (!open) { drawerGroup = key; paintDrawer(); return; } const items = (event.currentTarget as HTMLElement).parentElement?.querySelector('.ce-pdrawer-items'); items?.classList.add('is-collapsing'); window.setTimeout(() => { drawerGroup = null; paintDrawer(); }, items ? 150 : 0); } }, icon(GROUP_ICON[entry.group.label] ?? 'grid', { size: 18 }), h('span', null, entry.group.label), icon('chevron', { size: 16 }));
      drawerCounts.push({ node: heading, paths: entry.items.map((item) => item.path) });
      return h('section', { class: 'ce-pdrawer-group' + (open ? ' is-open' : '') },
        heading,
        open ? h('div', { class: 'ce-pdrawer-items' }, entry.items.flatMap((item) => [...(item.heading ? [h('p', { class: 'ce-pdrawer-sub' }, item.heading)] : []), drawerRow(item)])) : null);
    }));
    paintDrawerCounts();
  };
  const openDrawer = (groupLabel?: string | null): void => {
    drawerGroup = slug(groupLabel ?? activeGroup ?? '') || null;
    drawerSearch.value = '';
    drawerOpen = true; drawerPanel.hidden = false; drawerScrim.hidden = false;
    drawerPanel.classList.remove('is-leaving'); drawerScrim.classList.remove('is-leaving');
    drawerBtn.setAttribute('aria-expanded', 'true');
    paintDrawer();
    drawerClose.focus();
  };
  drawerBtn.addEventListener('click', () => { if (drawerOpen) closeDrawer(); else openDrawer(); });
  drawerClose.addEventListener('click', closeDrawer);
  drawerScrim.addEventListener('click', closeDrawer);
  drawerSearch.addEventListener('input', paintDrawer);
  const onDrawerKey = (event: KeyboardEvent): void => { if (event.key === 'Escape' && drawerOpen) closeDrawer(); };
  document.addEventListener('keydown', onDrawerKey);
  const onDrawerRoute = (): void => { if (drawerOpen) { drawerOpen = false; drawerPanel.hidden = true; drawerScrim.hidden = true; drawerBtn.setAttribute('aria-expanded', 'false'); } };
  window.addEventListener('hashchange', onDrawerRoute);

  // Waiting counts (Cak Ed, 22 Des 2026): the bottom bar (applicants on Driver, top-ups, claims and refunds on Verifikasi, a red
  // dot on Interview while one is planned today), the menu, and the phone's menu button for everything the bar does not show.
  // One light request after every signal; a failed one leaves the last numbers. Absensi keeps its dot until today's check-in.
  const setBarMark = (path: string, mark: { count?: number; dot?: boolean }): void => {
    const node = barNodes.get(path);
    if (!node) return;
    node.querySelector('.ce-nav-mark')?.remove();
    const text = mark.count ? (mark.count > 99 ? '99+' : String(mark.count)) : '';
    if (text || mark.dot) node.append(h('i', { class: 'ce-nav-mark' + (text ? ' has-count' : ''), 'aria-label': text ? text + ' Menunggu' : 'Perlu Perhatian' }, text));
  };
  const menuPaths = allItems.map((item) => item.path);
  const announce = (node: HTMLElement, count: number): void => { if (count > 0) node.setAttribute('aria-description', count + ' Menunggu'); else node.removeAttribute('aria-description'); };
  const paintWaiting = (counts: WaitingCounts): void => {
    for (const path of barPaths) if (path !== '/absensi') setBarMark(path, path === '/interview' ? { dot: (counts.interviews_today ?? 0) > 0 } : { count: waitingOnBar(path, counts) });
    for (const { item, node } of navNodes) if (!barNodes.has(item.path) || barNodes.get(item.path) !== node) setMenuCount(node, waitingFor(item.path, counts));
    for (const [label, node] of railButtons) {
      const total = waitingIn(groups.find((group) => group.label === label)?.items.filter((item) => can(item.permission)).map((item) => item.path) ?? [], counts);
      setMenuCount(node, total); announce(node, total);
    }
    const behindMenu = offBarCount(menuPaths, [...barPaths], counts);
    setMenuCount(drawerBtn, behindMenu); announce(drawerBtn, behindMenu);
    paintDrawerCounts();
  };
  let decidesNothing = false;
  const refreshWaiting = async (): Promise<void> => {
    if (decidesNothing) return;
    try { const { data } = await get<WaitingCounts>('admin/queues'); publishWaiting(data); paintWaiting(data); } catch (error) { if (error instanceof ApiError && error.status === 403) decidesNothing = true; }
  };
  const refreshCheckIn = async (): Promise<void> => {
    if (!barNodes.has('/absensi')) return;
    try { const { data } = await get<{ checked_in: unknown }>('staff/attendance/today'); setBarMark('/absensi', { dot: !data.checked_in }); } catch { /* keep the last mark */ }
  };
  const refreshMarks = (): Promise<unknown> => Promise.all([refreshWaiting(), refreshCheckIn()]);
  void refreshMarks();
  const stopMarks = liveRefresh(mobileBar, ['review'], refreshMarks, 20_000);
  const onRouteChange = (): void => { void refreshMarks(); };
  window.addEventListener('hashchange', onRouteChange);

  // Active items use the filled icon, inactive ones the outline (DESIGN_SYSTEM.md).
  let activeGroup: string | null = null;
  function setActive(path: string): void {
    activeGroup = null;
    // A hub page (Keuangan, Laporan, Absensi & Gaji, Master Data) is shown by its submenus, which may sit in several groups:
    // the one named by ?tab= (else the page's default section) is current.
    const tabPrefix = path + '?tab=';
    const tabItems = groups.flatMap((entry) => entry.items).filter((item) => item.path.startsWith(tabPrefix));
    const tab = tabItems.length ? routeQuery('tab') : null;
    const activeTab = tabItems.find((item) => item.path === tabPrefix + encodeURIComponent(tab ?? '')) ?? (tab ? undefined : tabItems.find((item) => item.tabDefault) ?? tabItems[0]);
    const activePath = activeTab?.path ?? path;
    for (const { item, node, size } of navNodes) {
      // A submenu with its own tab on the bar (Rekening, Transaksi) lights that tab only, not the hub's tab too.
      const active = item.path === activePath || (tabItems.length > 0 && item.path === path && !barTabs.has(activePath));
      node.classList.toggle('is-active', active);
      node.setAttribute('aria-current', active ? 'page' : 'false');
      node.firstElementChild?.replaceWith(icon(item.icon, { size, filled: active }));
    }
    crumb.replaceChildren();
    const group = groups.find((entry) => entry.items.some((item) => item.path === activePath)) ?? groups.find((entry) => entry.hub?.path === path);
    const current = group?.items.find((item) => item.path === activePath) ?? group?.hub;
    activeGroup = group?.label ?? null;
    for (const [key, node] of railButtons) { node.classList.toggle('is-active', key === activeGroup); node.setAttribute('aria-current', key === activeGroup ? 'page' : 'false'); }
    closeFly();
    setPanelGroup(activeGroup);
    if (!group || !current) return;
    if (group.section) setSectionOpen(group.section, true);
    for (const other of groupPanels.keys()) if (other !== group.label) setGroupOpen(other, false);
    setGroupOpen(group.label, true);
    const sep = () => h('span', { class: 'ce-breadcrumb-sep', 'aria-hidden': 'true' }, '/');
    crumb.append(h('span', null, 'Cak Ed'), sep(), ...(isDirectLink(group) ? [] : [h('span', null, group.label), sep()]), h('strong', { 'aria-current': 'page' }, current.label));
  }

  /** A route the account may not open shows an explanation instead of a failed request. */
  function guarded(path: string, permission: string | readonly string[] | undefined, render: (host: HTMLElement) => void): (route: unknown, host: HTMLElement) => void {
    return (_route, host) => {
      setActive(path);
      if (can(permission)) render(host);
      else mount(host, emptyState('shield', 'Akses Tidak Tersedia', 'Peran Akun Anda Tidak Memiliki Izin Untuk Membuka Halaman Ini. Hubungi Owner Bila Anda Memerlukannya.'));
    };
  }

  const ownerAccessHost = h('section', { class: 'ce-stack', id: 'owner-access' });
  const ownerPeopleHost = h('section', { class: 'ce-stack', id: 'owner-people' });
  const ownerAccess = createOwnerAccess(ownerAccessHost);
  const setOwnerAccessIdentity = () => ownerAccess.setIdentity({ guest: false, ...(app.identity.id ? { id: app.identity.id } : {}), roles: app.identity.roles, permissions: app.identity.permissions });

  const openDashboardSection = (host: HTMLElement, tab: string, active = '/dashboard'): void => {
    window.history.replaceState(null, '', '#/dashboard?tab=' + tab);
    setActive(active);
    renderAdminDashboard(host, app, (path) => router.navigate(path));
  };

  // Old links (/master/ongkir ...) open Master Data on the matching section; the URL is set first so the sidebar marks it.
  const openMasterTab = (tab: string): ((route: unknown, host: HTMLElement) => void) => (route, host) => {
    window.history.replaceState(null, '', '#/master?tab=' + tab);
    guarded('/master', DATA_HUB_PERMISSIONS, (target) => renderAdminDataHub(target, app, tab))(route, host);
  };

  const router = createRouter(
    body,
    {
      '/dashboard': guarded('/dashboard', undefined, (host) => renderAdminDashboard(host, app, (path) => router.navigate(path))),
      // Old links (bookmarks, the bell, the bottom bar) open the Dashboard on the matching Ringkasan section.
      '/operasional': (_route, host) => openDashboardSection(host, 'ops'),
      '/live': (_route, host) => openDashboardSection(host, 'tracking', can('operations.read') ? '/live' : '/dashboard'),
      '/menu': (_route, host) => renderMenu(host),
      '/menu/:group': (route, host) => renderMenu(host, route.params.group),
      '/order': guarded('/order', 'orders.read.all', (host) => renderAdminOrders(host, app)),
      '/driver': guarded('/driver', 'drivers.read.all', (host) => renderDriverDirectory(host, app)),
      '/driver/verifikasi': guarded('/driver/verifikasi', 'drivers.applications.review', (host) => renderDriverApplications(host, app)),
      '/pendaftaran-staf': guarded('/pendaftaran-staf', 'staff.applications.review', (host) => { const inner = h('section', { class: 'ce-stack' }); mount(host, h('div', { class: 'ce-stack' }, pageHead('Pendaftaran Staf', 'Satu Link Untuk Calon Staf, Lalu Verifikasi Datanya Di Sini.'), inner)); renderOwnerStaffInvites(inner, app); }),
      '/interview': guarded('/interview', 'drivers.applications.review', (host) => renderDriverApplications(host, app, { initial: 'INTERVIEW', title: 'Jadwal Interview' })),
      '/driver/perubahan': guarded('/driver/perubahan', 'drivers.changes.review', (host) => renderDriverChanges(host, app)),
      '/driver/anomali': guarded('/driver/anomali', 'drivers.read.all', (host) => renderAdminAnomalies(host, app, (path) => router.navigate(path))),
      '/driver/risiko': guarded('/driver/risiko', 'drivers.read.all', (host) => renderAdminDriverRisk(host, app, (path) => router.navigate(path))),
      '/bantuan': guarded('/bantuan', 'orders.read.all', (host) => renderAdminSupport(host, app, (path) => router.navigate(path))),
      '/driver/izin': (route, host) => guarded('/driver/izin', 'drivers.read.all', (target) => renderAdminLeaves(target, app))(route, host),
      '/game': guarded('/game', 'game.manage', (target) => renderAdminGame(target, app)),
      '/voucher': guarded('/voucher', 'vouchers.manage', (target) => renderAdminVoucher(target, app)),
      '/driver/klasemen': (route, host) => guarded('/driver/klasemen', 'drivers.read.all', (target) => renderAdminKlasemen(target, app, (path) => router.navigate(path), (route as { query?: URLSearchParams }).query?.get('tab') === 'klaim' ? 'klaim' : 'ringkasan'))(route, host),
      '/driver/klasemen/:month': (route, host) => guarded('/driver/klasemen', 'drivers.read.all', (target) => renderAdminKlasemenDetail(target, app, (route as { params: Record<string, string> }).params.month ?? '', (path) => router.navigate(path)))(route, host),
      '/driver/gacor': guarded('/driver/gacor', 'drivers.read.all', (host) => renderAdminGacor(host, app)),
      '/mitra-master': guarded('/mitra-master', 'orders.read.all', (host) => renderAdminPartnerMaster(host, app)),
      '/mitra/:id': (route, host) => { const id = (route as { params: Record<string, string> }).params.id ?? ''; guarded('/mitra/' + id, 'orders.read.all', (target) => renderAdminPartnerOrders(target, app, id, partnerMenu.find((partner) => partner.id === id)?.name))(route, host); },
      '/driver/rating': guarded('/driver/rating', 'drivers.read.all', (host) => renderDriverRatings(host, app)),
      '/pelanggan': guarded('/pelanggan', 'orders.read.all', (host) => renderAdminCustomers(host, app)),
      '/pelanggan/loyalty': guarded('/pelanggan/loyalty', 'settings.tariff.read', (host) => renderLoyaltyPage(host, app)),
      '/cek-ongkir': guarded('/cek-ongkir', 'orders.read.all', (host) => renderAdminShippingCheck(host, app)),
      '/master': guarded('/master', DATA_HUB_PERMISSIONS, (host) => renderAdminDataHub(host, app)),
      '/master/ongkir': openMasterTab('ongkir'),
      '/master/katalog': openMasterTab('outlets'),
      '/master/banner': openMasterTab(can('masterdata.manage') ? 'banner-placements' : 'banner-submissions'),
      '/master/impor': openMasterTab('import'),
      '/pengaturan': openMasterTab('loyalty'),
      '/pesan': guarded('/pesan', 'notifications.manage', (host) => renderAdminMessages(host, app)),
      '/informasi': guarded('/informasi', 'notifications.manage', (host) => renderAdminAnnouncements(host, app)),
      '/merchant': guarded('/merchant', 'catalog.manage', (host) => renderAdminMerchants(host, can('catalog.manage'), 'outlet')),
      '/merchant/pendaftaran': guarded('/merchant/pendaftaran', 'catalog.manage', (host) => renderAdminMerchants(host, can('catalog.manage'), 'pendaftaran')),
      '/driver/collector': guarded('/driver/collector', 'catalog.manage', (host) => renderAdminCollector(host, app)),
      '/driver/absensi': guarded('/driver/absensi', 'drivers.attendance.read.all', (host) => renderAdminAttendance(host, app)),
      '/kasbon': guarded('/kasbon', ['payroll.read.own', 'payroll.manage'], (host) => renderAdminKasbon(host, app)),
      '/absensi': guarded('/absensi', 'staff.attendance.submit.own', (host) => renderStaffAttendance(host, app)),
      '/absensi-gaji': guarded('/absensi-gaji', 'staff.attendance.read.all', (host) => renderAdminStaff(host, app)),
      '/keuangan': guarded('/keuangan', 'settlements.read.all', (host) => renderAdminFinance(host, app)),
      '/laporan': guarded('/laporan', 'settlements.read.all', (host) => renderAdminReports(host, app)),
      '/keuangan/biaya': guarded('/keuangan', 'settlements.adjust', (host) => renderAdminFinance(host, app, 'transactions')),
      '/keuangan/rekening': guarded('/keuangan', 'settlements.read.all', (host) => renderAdminFinance(host, app, 'accounts')),
      '/profil': guarded('/profil', undefined, (host) => {
        renderAccount(host, app, { heading: pageHead('Profil Saya', 'Akun Dan Verifikasi Tambahan.') });
      }),
      // Panduan Dan FAQ (Cak Ed, 16 Nov 2026): loaded on demand; the chapters shown follow the account's permissions.
      '/panduan': (route, host) => { setActive('/panduan'); lazyView(host, () => import('../guide/admin-view.js'), (module) => { module.renderAdminGuideList(host, app, (path) => router.navigate(path), route.query.get('tab') === 'faq' ? 'faq' : 'panduan'); }); },
      '/panduan/:bab': (route, host) => { setActive('/panduan'); lazyView(host, () => import('../guide/admin-view.js'), (module) => { module.renderAdminGuideChapter(host, app, route.params.bab ?? '', (path) => router.navigate(path)); }); },
      // Owner, 12 Okt 2026: was one long page (person list immediately followed by the whole Akses Owner panel) —
      // now the same one-row-per-section, tap-to-expand pattern as Keuangan/Laporan/Absensi & Gaji.
      '/akses-owner': guarded('/akses-owner', 'owner.users.manage', (host) => {
        renderHub(host, {
          title: 'Data Pengguna', titleFollowsSection: true, subtitle: 'Ubah Data Akun, Driver, Dan Kendaraan, Atau Atur Peran Dan Persetujuan Akses.',
          sections: [
            { id: 'people', label: 'Data Pengguna', group: 'Pengguna', icon: 'users', render: (panel) => { mount(panel, ownerPeopleHost); renderOwnerPeople(ownerPeopleHost, app); } },
            { id: 'staff-links', label: 'Link Pendaftaran Staf', group: 'Pengguna', icon: 'key', render: (panel) => { const inner = h('section', { class: 'ce-stack' }); mount(panel, inner); renderOwnerStaffInvites(inner, app); } },
            { id: 'duty-phone', label: 'Akun HP Cak Ed', group: 'Pengguna', icon: 'phone', render: (panel) => { const inner = h('section', { class: 'ce-stack' }); mount(panel, inner); renderOwnerDutyPhone(inner); } },
            { id: 'access', label: 'Peran Dan Persetujuan Akses', group: 'Pengguna', icon: 'shield', render: (panel) => { mount(panel, ownerAccessHost); setOwnerAccessIdentity(); } },
          ],
        });
      }),
      '/monitoring': guarded('/monitoring', 'owner.users.manage', (host) => renderAdminMonitoring(host, app)),
      '/pantau-rilis': guarded('/pantau-rilis', 'owner.users.manage', (host) => renderAdminMonitoring(host, app, 'release')),
      '/uji-staging': guarded('/uji-staging', 'owner.users.manage', (host) => renderAdminMonitoring(host, app, 'staging')),
      '/log-audit': guarded('/log-audit', 'owner.users.manage', (host) => renderAdminAudit(host, app)),
      '/akses-api': guarded('/akses-api', 'owner.users.manage', (host) => renderOwnerApiKeys(host, app)),
      '/saran-alamat': guarded('/saran-alamat', 'owner.users.manage', (host) => renderOwnerPlacesUsage(host, app)),
      '/aksi-ai': guarded('/aksi-ai', 'owner.ai_actions.approve', (host) => renderOwnerAiActions(host, app)),
    },
    '/dashboard',
  );

  const shell = h('div', { class: 'ce-shell ce-shell-admin has-rail' }, rail, sidebar, content, mobileBar, drawerScrim, drawerPanel);
  applyCollapsed();
  mount(root, shell);
  // A section picked inside the page (a Laporan card) changes ?tab= without a navigation; keep the sidebar in step.
  const onHubTab = (): void => setActive(router.path);
  window.addEventListener('ce-hub-tab', onHubTab);
  router.start();
  if (app.identity.permissions.includes('orders.correct')) watchDispatchForAdmin(shell);
  const stopChrome = watchListChrome(body);
  return () => { stopChrome(); document.removeEventListener('click', onOutsideClick); document.removeEventListener('keydown', onMenuEscape); document.removeEventListener('keydown', onDrawerKey); window.removeEventListener('hashchange', onDrawerRoute); stopMarks(); publishWaiting({}); window.removeEventListener('hashchange', onRouteChange); window.removeEventListener('ce-hub-tab', onHubTab); router.stop(); tools.destroy(); ownerAccess.reset(); };
}
