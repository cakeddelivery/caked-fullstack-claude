import type { AppContext } from '../session.js';
import { get } from '../ui/api.js';
import { gpsBar } from '../ui/gps-guard.js';
import { locationReporter } from '../ui/location-reporter.js';
import { watchOrderOffers } from '../ui/order-offer.js';
import { watchListChrome } from '../ui/list-chrome.js';
import { createRouter } from '../ui/router.js';
import { h, mount } from '../ui/dom.js';
import { icon, type IconName } from '../ui/icons.js';
import { lazyView } from '../ui/lazy-view.js';
import { renderDriverCollect } from '../views/driver-collect.js';
import { renderDriverHome } from '../views/driver-home.js';
import { renderDriverOrderDetail } from '../views/driver-order-detail.js';
import { LOCAL_ORDER_PREFIX, renderQueuedOrder } from '../views/queued-order.js';
import { renderDriverOrderForm } from '../views/driver-order-form.js';
import { renderDriverOrders } from '../views/driver-orders.js';
import { renderDriverPartner } from '../views/driver-partner.js';
import { renderDriverProfile } from '../views/driver-profile.js';
import { renderDriverKlasemen } from '../views/driver-klasemen.js';
import { renderDriverLeaves } from '../views/leaves.js';
import { renderDriverKasbon } from '../views/kasbon.js';
import { renderDriverWallet } from '../views/driver-wallet.js';

type NavItem = { path: string; label: string; icon: IconName };
const LEFT: NavItem[] = [{ path: '/beranda', label: 'Beranda', icon: 'home' }, { path: '/riwayat', label: 'Riwayat', icon: 'history' }];
const RIGHT: NavItem[] = [{ path: '/saldo', label: 'Saldo', icon: 'wallet' }, { path: '/profil', label: 'Profil', icon: 'user' }];

/** Mobile-first shell: bottom navigation with a centre "+" for a new order, as in the legacy driver app. */
export function mountDriverShell(root: HTMLElement, app: AppContext): () => void {
  const content = h('div', { class: 'ce-driver-content', id: 'main', tabindex: -1 });
  const nav = h('nav', { class: 'ce-bottom-nav ce-bottom-nav-driver', 'aria-label': 'Navigasi Utama' });
  const buttons = new Map<string, HTMLButtonElement>();

  const fab = h('button', { type: 'button', class: 'ce-fab', 'aria-label': 'Order Baru', onClick: () => router.navigate('/order-baru') }, icon('plus', { size: 32 }));

  function paint(item: NavItem, active: boolean): void {
    const node = buttons.get(item.path)!;
    node.classList.toggle('is-active', active);
    node.setAttribute('aria-current', active ? 'page' : 'false');
    mount(node, icon(item.icon, { filled: active, size: 22 }), h('span', null, item.label));
  }
  /** A route (order detail) can hide the bottom nav via a bubbling custom event instead of a threaded callback,
   * since the router gives every view a fresh host but never a reference to shell-level chrome like `nav`. */
  function setNavVisible(visible: boolean): void {
    nav.hidden = !visible;
    shell.classList.toggle('is-nav-hidden', !visible);
  }
  function setActive(path: string): void {
    setNavVisible(true);
    for (const item of [...LEFT, ...RIGHT]) paint(item, item.path === path);
    fab.classList.toggle('is-active', path === '/order-baru');
  }

  for (const item of LEFT) { const node = h('button', { type: 'button', class: 'ce-nav-item', onClick: () => router.navigate(item.path) }); buttons.set(item.path, node); nav.append(node); }
  nav.append(h('div', { class: 'ce-fab-slot' }, fab));
  for (const item of RIGHT) { const node = h('button', { type: 'button', class: 'ce-nav-item', onClick: () => router.navigate(item.path) }); buttons.set(item.path, node); nav.append(node); }

  const router = createRouter(
    content,
    {
      '/beranda': (_route, host) => { setActive('/beranda'); renderDriverHome(host, app, router.navigate); },
      '/riwayat': (_route, host) => { setActive('/riwayat'); renderDriverOrders(host, app, router.navigate); },
      '/order-baru': (_route, host) => { setActive('/order-baru'); renderDriverOrderForm(host, app, router.navigate); },
      '/order/:id': (route, host) => { setActive('/riwayat'); const id = route.params.id ?? ''; if (id.startsWith(LOCAL_ORDER_PREFIX)) renderQueuedOrder(host, id.slice(LOCAL_ORDER_PREFIX.length), router.navigate); else renderDriverOrderDetail(host, app, id, router.navigate); },
      // The push of a dispatch offer opens this address; the offer itself is shown over any screen by watchOrderOffers.
      '/penawaran': (_route, host) => { setActive('/beranda'); renderDriverHome(host, app, router.navigate); },
      '/collect': (_route, host) => { setActive('/beranda'); renderDriverCollect(host, app, router.navigate); },
      '/mitra': (_route, host) => { setActive('/beranda'); renderDriverPartner(host, app, router.navigate); },
      '/saldo': (_route, host) => { setActive('/saldo'); renderDriverWallet(host, app); },
      '/kasbon': (_route, host) => { setActive('/saldo'); renderDriverKasbon(host, () => router.navigate('/saldo')); },
      '/klasemen': (_route, host) => { setActive('/saldo'); renderDriverKlasemen(host, app, 'klasemen', router.navigate); },
      '/hadiah': (_route, host) => { setActive('/saldo'); renderDriverKlasemen(host, app, 'hadiah', router.navigate); },
      '/profil': (_route, host) => { setActive('/profil'); renderDriverProfile(host, app); },
      '/izin': (_route, host) => { setActive('/profil'); renderDriverLeaves(host, () => router.navigate('/profil')); },
      // Panduan dan FAQ (Cak Ed, 15 Nov 2026): loaded on first use so the text and mockups do not weigh on the first screen.
      '/panduan': (route, host) => { setActive('/profil'); lazyView(host, () => import('../guide/driver-view.js'), (module) => { module.renderDriverGuideList(host, router.navigate, route.query.get('tab') === 'faq' ? 'faq' : 'panduan'); }); },
      '/panduan/:bab': (route, host) => { setActive('/profil'); lazyView(host, () => import('../guide/driver-view.js'), (module) => { module.renderDriverGuideChapter(host, route.params.bab ?? '', router.navigate); }); },
    },
    '/beranda',
  );

  const gps = gpsBar();
  const shell = h('div', { class: 'ce-shell ce-shell-driver' }, gps.root, content, nav);
  content.addEventListener('ce:nav-visibility', (event) => setNavVisible((event as CustomEvent<{ visible: boolean }>).detail.visible));
  document.documentElement.classList.add('is-driver-portal');
  mount(root, shell);
  router.start();
  watchOrderOffers(shell, router.navigate);
  // Reopening the app on any screen must resume sharing the position when the driver is still ON BID.
  void get<{ driver: { bid_status: 'OFF_BID' | 'ON_BID' | 'BREAK' } }>('driver/home').then(({ data }) => locationReporter.sync(data.driver.bid_status), () => undefined);
  const stopChrome = watchListChrome(content);
  return () => { stopChrome(); document.documentElement.classList.remove('is-driver-portal'); router.stop(); gps.stop(); locationReporter.stop() };
}
