import type { AppContext } from '../session.js';
import { createRouter } from '../ui/router.js';
import { h, mount } from '../ui/dom.js';
import { icon, type IconName } from '../ui/icons.js';
import { lazyView } from '../ui/lazy-view.js';
import { renderMerchantBills, renderMerchantMe, renderMerchantSales } from '../views/merchant-profile.js';
import { renderMerchantBranches } from '../views/merchant-branches.js';
import { renderMerchantProducts } from '../views/merchant-products.js';
import { renderMerchantOrders } from '../views/merchant-orders.js';
import { renderMerchantHome } from '../views/merchant-home.js';
import { renderMerchantPromotions } from '../views/merchant-promotions.js';

type NavItem = { path: string; label: string; icon: IconName };
// Merchant HP design (Owner, 21 Okt 2026): Promo + Banner share "Promosi"; Cabang dan jadwal moved under "Saya".
const ITEMS: NavItem[] = [
  { path: '/beranda', label: 'Beranda', icon: 'home' },
  { path: '/order', label: 'Order', icon: 'bell' },
  { path: '/produk', label: 'Produk', icon: 'package' },
  { path: '/promosi', label: 'Promosi', icon: 'star' },
  { path: '/saya', label: 'Saya', icon: 'user' },
];

/** Mobile-first shell for the Merchant portal: a coloured header band with the page title (Beranda draws its own
 * larger hero), the page body, and a five-item bottom navigation. */
export function mountMerchantShell(root: HTMLElement, app: AppContext): () => void {
  const title = h('h1', { class: 'ce-mh-bar-title' });
  const back = h('button', { type: 'button', class: 'ce-mh-back', 'aria-label': 'Kembali Ke Saya', onClick: () => router.navigate(backTo) }, icon('back', { size: 22 }));
  let backTo = '/saya';
  const bar = h('header', { class: 'ce-mh-hero ce-mh-bar' }, back, title);
  const body = h('div', { class: 'ce-mh-body' });
  const content = h('div', { class: 'ce-driver-content ce-mh', id: 'main', tabindex: -1 }, bar, body);
  const nav = h('nav', { class: 'ce-bottom-nav ce-bottom-nav-merchant', 'aria-label': 'Navigasi Utama' });
  const buttons = new Map<string, HTMLButtonElement>();

  /** `tab` is the bottom-nav item to highlight; `heading` null means the page draws its own hero (Beranda). */
  function page(host: HTMLElement, tab: string, heading: string | null, sub = false, parent = '/saya'): HTMLElement {
    backTo = parent;
    back.setAttribute('aria-label', parent === '/saya' ? 'Kembali Ke Saya' : 'Kembali Ke Daftar Bab');
    for (const item of ITEMS) {
      const node = buttons.get(item.path)!;
      const active = item.path === tab;
      node.classList.toggle('is-active', active);
      node.setAttribute('aria-current', active ? 'page' : 'false');
      mount(node, icon(item.icon, { filled: active, size: 22 }), h('span', null, item.label));
    }
    bar.hidden = heading === null;
    back.hidden = !sub;
    title.textContent = heading ?? '';
    content.classList.toggle('is-home', heading === null);
    return host;
  }

  for (const item of ITEMS) { const node = h('button', { type: 'button', class: 'ce-nav-item', onClick: () => router.navigate(item.path) }); buttons.set(item.path, node); nav.append(node); }

  const router = createRouter(
    body,
    {
      '/beranda': (_route, host) => { renderMerchantHome(page(host, '/beranda', null), app); },
      '/order': (_route, host) => { renderMerchantOrders(page(host, '/order', 'Order Masuk'), app); },
      '/produk': (_route, host) => { renderMerchantProducts(page(host, '/produk', 'Produk'), app); },
      '/promosi': (_route, host) => { renderMerchantPromotions(page(host, '/promosi', 'Promosi'), app, 'promo'); },
      '/promo': (_route, host) => { renderMerchantPromotions(page(host, '/promosi', 'Promosi'), app, 'promo'); },
      '/banner': (_route, host) => { renderMerchantPromotions(page(host, '/promosi', 'Promosi'), app, 'banner'); },
      '/saya': (_route, host) => { renderMerchantMe(page(host, '/saya', 'Saya'), app); },
      '/profil': (_route, host) => { renderMerchantMe(page(host, '/saya', 'Saya'), app); },
      '/cabang': (_route, host) => { renderMerchantBranches(page(host, '/saya', 'Cabang Dan Jadwal', true), app); },
      '/ringkasan': (_route, host) => { renderMerchantSales(page(host, '/saya', 'Ringkasan Penjualan', true)); },
      '/tagihan': (_route, host) => { renderMerchantBills(page(host, '/saya', 'Tagihan Mingguan', true)); },
      '/panduan': (route, host) => { page(host, '/saya', 'Panduan Dan FAQ', true); lazyView(host, () => import('../guide/merchant-view.js'), (module) => { module.renderMerchantGuideList(host, router.navigate, route.query.get('tab') === 'faq' ? 'faq' : 'panduan'); }); },
      '/panduan/:bab': (route, host) => { page(host, '/saya', 'Panduan Dan FAQ', true, '/panduan'); lazyView(host, () => import('../guide/merchant-view.js'), (module) => { title.textContent = module.merchantChapterTitle(route.params.bab ?? '') ?? 'Panduan Dan FAQ'; module.renderMerchantGuideChapter(host, route.params.bab ?? '', router.navigate); }); },
    },
    '/beranda',
  );

  mount(root, h('div', { class: 'ce-shell ce-shell-driver' }, content, nav));
  // Cak Ed, 13 Des 2026: popup Merchant selebar kolom HP di desktop juga (aturan dialog/toast yang sama dengan portal Driver).
  document.documentElement.classList.add('is-driver-portal');
  router.start();
  return () => { document.documentElement.classList.remove('is-driver-portal'); router.stop(); };
}
