import { badge, errorState, skeleton } from '../ui/components.js';
import { h, mount, type Child } from '../ui/dom.js';
import { icon, type IconName } from '../ui/icons.js';
import { routeQuery } from '../ui/router.js';

export type HubSection = {
  id: string; label: string; group: string; icon: IconName;
  /** A count shown next to the label (e.g. pending verifications); null hides it. */
  badge?: () => number | null;
  render: (panel: HTMLElement, refresh: () => void) => void | Promise<void>;
};
type HubOptions = {
  title: string; subtitle: string; sections: HubSection[]; initial?: string; toolbar?: Child;
  /** Summary cards above the sections; re-run on every refresh. */
  kpis?: () => Promise<HTMLElement | null>;
};

/**
 * One page, one navigation. On desktop: a grouped side list of sections beside the chosen one. On a phone: the same
 * sections as a grouped list of rows (not a wrapping run of pills); tapping one opens it with a back button.
 * The chosen section is kept in the URL (`?tab=`), so a reload or a link from the bell or search lands on the right one.
 */
export function renderHub(host: HTMLElement, options: HubOptions): { select: (id: string) => void; refresh: () => void } {
  const sections = options.sections;
  const requested = routeQuery('tab') ?? options.initial;
  let active = sections.find((item) => item.id === requested)?.id ?? sections[0]?.id ?? '';
  const root = h('div', { class: 'ce-stack ce-hub' + (requested ? ' is-detail' : '') });
  const nav = h('nav', { class: 'ce-hub-nav', 'aria-label': options.title });
  const mobileList = h('nav', { class: 'ce-hub-mobile', 'aria-label': 'Pilih bagian ' + options.title });
  const panel = h('section', { class: 'ce-hub-panel' });
  const kpiHost = h('div', null);
  let token = 0;

  const groupsOf = () => [...new Set(sections.map((item) => item.group))];

  function paintNav(): void {
    mount(nav, groupsOf().map((group) => h('div', { class: 'ce-hub-group' },
      h('span', { class: 'ce-hub-group-label' }, group),
      sections.filter((item) => item.group === group).map((item) => {
        const count = item.badge?.() ?? null;
        return h('button', { type: 'button', class: 'ce-hub-item' + (item.id === active ? ' is-active' : ''), 'aria-current': item.id === active ? 'page' : 'false', onClick: () => select(item.id) },
          icon(item.icon, { size: 18, filled: item.id === active }), h('span', { class: 'ce-hub-item-label' }, item.label), count !== null && count > 0 ? badge(String(count), 'warning') : null);
      }))));
    // Phone list: one row per section, grouped under its heading; tapping a row opens that section.
    mount(mobileList, groupsOf().map((group) => h('div', { class: 'ce-hub-mobile-group' },
      h('span', { class: 'ce-hub-mobile-label' }, group),
      sections.filter((item) => item.group === group).map((item) => {
        const count = item.badge?.() ?? null;
        return h('button', { type: 'button', class: 'ce-hub-row', onClick: () => { select(item.id); window.scrollTo(0, 0); } },
          icon(item.icon, { size: 20 }), h('span', { class: 'ce-hub-row-label' }, item.label),
          count !== null && count > 0 ? badge(String(count), 'warning') : null, icon('chevron', { size: 16 }));
      }))));
  }
  async function paintPanel(): Promise<void> {
    const mine = ++token;
    const section = sections.find((item) => item.id === active);
    if (!section) return;
    mount(panel, skeleton(4));
    // The back button sits outside the section's own host: some sections replace their host's contents themselves.
    const back = h('button', { type: 'button', class: 'ce-hub-back', onClick: () => { root.classList.remove('is-detail'); window.scrollTo(0, 0); } }, icon('chevron', { size: 16 }), h('span', null, 'Semua bagian'));
    const body = h('div', { class: 'ce-stack' });
    try {
      await section.render(body, () => { void paintPanel(); });
      if (mine === token) mount(panel, back, body);
    } catch (error) { if (mine === token) mount(panel, errorState(error instanceof Error ? error.message : 'Data tidak dapat dimuat.', () => { void paintPanel(); })); }
  }
  function select(id: string): void {
    // Owner, 11 Okt 2026: a KPI card or any other caller outside this file expects select() alone to actually show
    // the section — not just load it. Without this, the chosen panel rendered but stayed display:none on a phone
    // (only the in-list row's own onClick used to also flip .is-detail), which looked like the click did nothing.
    root.classList.add('is-detail');
    if (id === active) return;
    active = id;
    const base = window.location.hash.split('?')[0] || '#/';
    window.history.replaceState(null, '', base + '?tab=' + encodeURIComponent(id));
    paintNav();
    void paintPanel();
  }
  async function paintKpis(): Promise<void> {
    if (!options.kpis) return;
    try { const node = await options.kpis(); mount(kpiHost, node); paintNav(); } catch { mount(kpiHost); }
  }
  function refresh(): void { paintNav(); void paintKpis(); void paintPanel(); }

  mount(host, root);
  mount(root,
    h('div', { class: 'ce-page-head' }, h('div', null, h('h1', { class: 'ce-page-title' }, options.title), h('p', { class: 'ce-muted' }, options.subtitle)), options.toolbar ?? null),
    kpiHost, h('div', { class: 'ce-hub-body' }, nav, mobileList, panel));
  paintNav();
  void paintKpis();
  void paintPanel();
  return { select, refresh };
}
