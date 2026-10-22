import type { AppContext } from '../session.js';
import { h, mount } from '../ui/dom.js';
import { renderMerchantBanners } from './merchant-banners.js';
import { renderMerchantPromos } from './merchant-promos.js';

type Tab = 'promo' | 'banner';

/** "Promosi" (merchant HP design, 21 Okt 2026): Promo and Banner Iklan share one bottom-nav slot as two tabs; each tab
 * is the existing view unchanged. */
export function renderMerchantPromotions(host: HTMLElement, app: AppContext, initial: Tab): void {
  const tabs = h('div', { class: 'ce-tabs ce-mh-segment', role: 'group', 'aria-label': 'Jenis promosi' });
  const body = h('div');
  const show = (tab: Tab): void => {
    mount(tabs, (['promo', 'banner'] as const).map((value) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(tab === value), onClick: () => { window.location.hash = value === 'promo' ? '/promosi' : '/banner'; } }, value === 'promo' ? 'Promo' : 'Banner Iklan')));
    if (tab === 'promo') renderMerchantPromos(body, app); else renderMerchantBanners(body, app);
  };
  mount(host, h('div', { class: 'ce-stack' }, tabs, body));
  show(initial);
}
