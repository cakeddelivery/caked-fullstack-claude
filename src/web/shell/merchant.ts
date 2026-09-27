import type { AppContext } from '../session.js';
import { createRouter } from '../ui/router.js';
import { h, mount } from '../ui/dom.js';
import { icon, type IconName } from '../ui/icons.js';
import { renderMerchantProfile } from '../views/merchant-profile.js';
import { renderMerchantBranches } from '../views/merchant-branches.js';
import { renderMerchantProducts } from '../views/merchant-products.js';
import { renderMerchantOrders } from '../views/merchant-orders.js';
import { renderMerchantPromos } from '../views/merchant-promos.js';
import { renderMerchantBanners } from '../views/merchant-banners.js';

type NavItem = { path: string; label: string; icon: IconName };
// "Cabang" is back on the nav (27 Sep 2026): it now also holds jam operasional, not just multi-location management,
// so a Merchant needs a real way to reach it — not just a URL only the backend/tests know about.
const ITEMS: NavItem[] = [
  { path: '/order', label: 'Order', icon: 'bell' },
  { path: '/produk', label: 'Produk', icon: 'package' },
  { path: '/promo', label: 'Promo', icon: 'star' },
  { path: '/banner', label: 'Banner', icon: 'camera' },
  { path: '/cabang', label: 'Cabang', icon: 'pin' },
  { path: '/profil', label: 'Profil', icon: 'user' },
];

/** Mobile-first shell for the Merchant portal, matching the Driver shell's bottom-navigation pattern. Performance/
 * Finance from SITEMAP_FINAL.md follow once their own backend exists. */
export function mountMerchantShell(root: HTMLElement, app: AppContext): () => void {
  const content = h('div', { class: 'ce-driver-content', id: 'main', tabindex: -1 });
  const nav = h('nav', { class: 'ce-bottom-nav ce-bottom-nav-driver', 'aria-label': 'Navigasi utama' });
  const buttons = new Map<string, HTMLButtonElement>();

  function setActive(path: string): void {
    for (const item of ITEMS) {
      const node = buttons.get(item.path)!;
      const active = item.path === path;
      node.classList.toggle('is-active', active);
      node.setAttribute('aria-current', active ? 'page' : 'false');
      mount(node, icon(item.icon, { filled: active, size: 22 }), h('span', null, item.label));
    }
  }

  for (const item of ITEMS) { const node = h('button', { type: 'button', class: 'ce-nav-item', onClick: () => router.navigate(item.path) }); buttons.set(item.path, node); nav.append(node); }

  const router = createRouter(
    content,
    {
      '/order': (_route, host) => { setActive('/order'); renderMerchantOrders(host, app); },
      '/profil': (_route, host) => { setActive('/profil'); renderMerchantProfile(host, app); },
      '/cabang': (_route, host) => { setActive('/cabang'); renderMerchantBranches(host, app); },
      '/produk': (_route, host) => { setActive('/produk'); renderMerchantProducts(host, app); },
      '/promo': (_route, host) => { setActive('/promo'); renderMerchantPromos(host, app); },
      '/banner': (_route, host) => { setActive('/banner'); renderMerchantBanners(host, app); },
    },
    '/profil',
  );

  mount(root, h('div', { class: 'ce-shell ce-shell-driver' }, content, nav));
  router.start();
  return () => { router.stop(); };
}
