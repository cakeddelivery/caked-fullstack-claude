import type { AppContext } from '../session.js';
import { createRouter } from '../ui/router.js';
import { h, mount } from '../ui/dom.js';
import { icon, type IconName } from '../ui/icons.js';
import { renderMerchantProfile } from '../views/merchant-profile.js';
import { renderMerchantBranches } from '../views/merchant-branches.js';
import { renderMerchantProducts } from '../views/merchant-products.js';

type NavItem = { path: string; label: string; icon: IconName };
// "Cabang" is deliberately off the nav (Owner decision, 25 Sep 2026): most Merchants have one location, which
// createProfile already gives them automatically, so multi-branch management is postponed rather than shown as
// a required step. The route/view/backend stay in place for whenever it's needed — nothing here was thrown away.
const ITEMS: NavItem[] = [{ path: '/profil', label: 'Profil', icon: 'user' }, { path: '/produk', label: 'Produk', icon: 'package' }];

/** Mobile-first shell for the Merchant portal, matching the Driver shell's bottom-navigation pattern. Only the
 * pages backed by a real API today (profile, products) — Orders/Promo/Performance/Finance from SITEMAP_FINAL.md
 * follow once their own backend exists (Orders in particular needs the Marketplace to create any). */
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
      '/profil': (_route, host) => { setActive('/profil'); renderMerchantProfile(host, app); },
      '/cabang': (_route, host) => { setActive('/cabang'); renderMerchantBranches(host, app); },
      '/produk': (_route, host) => { setActive('/produk'); renderMerchantProducts(host, app); },
    },
    '/profil',
  );

  mount(root, h('div', { class: 'ce-shell ce-shell-driver' }, content, nav));
  router.start();
  return () => { router.stop(); };
}
