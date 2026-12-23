import { badge, errorState, skeleton } from '../ui/components.js';
import { h, mount, type Child } from '../ui/dom.js';
import { icon, type IconName } from '../ui/icons.js';
import { liveRefresh, type RealtimeTopic } from '../ui/realtime.js';
import { routeQuery } from '../ui/router.js';

export type HubSection = {
  id: string; label: string; group: string; icon: IconName;
  /** Page title while this section is open (only with `titleFollowsSection`); defaults to the label. */
  heading?: string;
  /** Older ids of this section (bookmarks, links in messages); a URL that names one opens this section under its current id. */
  aliases?: readonly string[];
  /** A count shown next to the label (e.g. pending verifications); null hides it. */
  badge?: () => number | null;
  render: (panel: HTMLElement, refresh: () => void) => void | Promise<void>;
};
type HubOptions = {
  title: string; subtitle: string; sections: HubSection[]; initial?: string; toolbar?: Child;
  /** Summary cards above the sections; re-run on every refresh. */
  kpis?: () => Promise<HTMLElement | null>;
  /** Sections that already show their own summary cards: the hub strip is hidden there so the same numbers never appear twice (Cak Ed, 14 Des 2026). */
  kpiHiddenOn?: readonly string[];
  /** Sections with their own period control: the hub's toolbar (period pills) is hidden there so the page never shows two time filters. */
  toolbarHiddenOn?: readonly string[];
  /** Phone only: the section list lives in the menu drawer, so no dropdown here. A section is the first page of its submenu, so it has no back button either (Cak Ed, 22 Des 2026). */
  phoneMenu?: boolean;
  /** Desktop and tablet: the sections are submenus of the sidebar group, so the pills are not drawn on the page. */
  inSidebar?: boolean;
  /** Cards of the summary strip are centred, without icons (Cak Ed, 21 Des 2026). */
  centered?: boolean;
  /** The page title is the open section's name, not the hub's, so a submenu never carries another menu's title (Cak Ed, 22 Des 2026). */
  titleFollowsSection?: boolean;
  /** Signals that change the summary cards: the cards are read again by themselves, the open section is left alone (Cak Ed, 22 Des 2026). */
  liveKpis?: readonly RealtimeTopic[];
};

/**
 * One page, one navigation. Owner, 25 Okt 2026 (artboard Admin): every section is a pill in one wrapping row above the
 * chosen section, on desktop and phone alike, so no section is hidden behind a list or a back button.
 * The chosen section is kept in the URL (`?tab=`), so a reload or a link from the bell or search lands on the right one.
 */
export function renderHub(host: HTMLElement, options: HubOptions): { select: (id: string) => void; refresh: () => void; refreshCounts: () => void } {
  const sections = options.sections;
  const requested = routeQuery('tab') ?? options.initial;
  const matched = sections.find((item) => item.id === requested) ?? sections.find((item) => requested !== undefined && item.aliases?.includes(requested));
  let active = matched?.id ?? sections[0]?.id ?? '';
  if (matched && requested !== matched.id && routeQuery('tab') !== null) {
    window.history.replaceState(null, '', (window.location.hash.split('?')[0] || '#/') + '?tab=' + encodeURIComponent(matched.id));
    window.dispatchEvent(new Event('ce-hub-tab'));
  }
  const root = h('div', { class: 'ce-stack ce-hub' + (options.phoneMenu ? ' ce-hub-phone-menu' : '') + (options.inSidebar ? ' ce-hub-in-sidebar' : '') + (options.centered ? ' ce-ctr' : '') });
  const nav = h('nav', { class: 'ce-hub-nav', 'aria-label': options.title });
  const titleNode = h('h1', { class: 'ce-page-title' }, options.title);
  const subtitleNode = h('p', { class: 'ce-muted ce-desc-hide' }, options.subtitle);
  const paintTitle = (): void => {
    if (!options.titleFollowsSection) return;
    const current = sections.find((item) => item.id === active);
    titleNode.textContent = current?.heading ?? current?.label ?? options.title;
    subtitleNode.hidden = true;
  };
  const panel = h('section', { class: 'ce-hub-panel' });
  const kpiHost = h('div', null);
  const toolbarHost = h('div', { class: 'ce-hub-toolbar' }, options.toolbar ?? null);
  const paintToolbar = (): void => { toolbarHost.hidden = !!options.toolbarHiddenOn?.includes(active); };
  let token = 0;
  let open = false;

  const groupsOf = () => [...new Set(sections.map((item) => item.group))];

  function paintNav(): void {
    const current = sections.find((item) => item.id === active);
    nav.classList.toggle('is-open', open);
    mount(nav, h('button', { type: 'button', class: 'ce-hub-trigger', 'aria-expanded': String(open), onClick: () => { open = !open; paintNav(); } },
      current ? icon(current.icon, { size: 18 }) : null, h('span', { class: 'ce-hub-trigger-label' }, current?.label ?? ''), icon('chevron', { size: 18 })),
    ...groupsOf().map((group) => h('div', { class: 'ce-hub-group' },
      h('span', { class: 'ce-hub-group-label' }, group),
      sections.filter((item) => item.group === group).map((item) => {
        const count = item.badge?.() ?? null;
        return h('button', { type: 'button', class: 'ce-hub-item' + (item.id === active ? ' is-active' : ''), 'aria-current': item.id === active ? 'page' : 'false', onClick: () => select(item.id) },
          icon(item.icon, { size: 18, filled: item.id === active }), h('span', { class: 'ce-hub-item-label' }, item.label), count !== null && count > 0 ? badge(String(count), 'warning') : null);
      }))));
  }
  async function paintPanel(): Promise<void> {
    const mine = ++token;
    const section = sections.find((item) => item.id === active);
    if (!section) return;
    mount(panel, skeleton(4));
    const body = h('div', { class: 'ce-stack' });
    try {
      await section.render(body, () => { void paintPanel(); });
      if (mine === token) mount(panel, body);
    } catch (error) { if (mine === token) mount(panel, errorState(error instanceof Error ? error.message : 'Data Tidak Dapat Dimuat.', () => { void paintPanel(); })); }
  }
  function select(id: string): void {
    open = false;
    if (id === active) { paintNav(); return; }
    active = id;
    const base = window.location.hash.split('?')[0] || '#/';
    window.history.replaceState(null, '', base + '?tab=' + encodeURIComponent(id));
    // replaceState raises no hashchange, so the sidebar is told which section is now open.
    window.dispatchEvent(new Event('ce-hub-tab'));
    paintNav();
    paintTitle();
    paintToolbar();
    showKpis();
    void paintPanel();
  }
  // The strip is fetched on load, on refresh and on a live signal; switching sections just hides or shows the last one fetched,
  // unless a signal came in while it was hidden: then it is read again before it shows old numbers.
  let kpiNode: HTMLElement | null = null;
  let kpiToken = 0;
  let kpiStale = false;
  const kpiHidden = (): boolean => !!options.kpiHiddenOn?.includes(active);
  function showKpis(): void { if (!kpiHidden() && kpiStale) { void paintKpis(); return; } if (kpiHidden() || !kpiNode) mount(kpiHost); else if (kpiHost.firstChild !== kpiNode) mount(kpiHost, kpiNode); }
  async function paintKpis(quiet = false): Promise<void> {
    if (!options.kpis) return;
    const mine = ++kpiToken;
    kpiStale = false;
    try { const node = await options.kpis(); if (mine !== kpiToken) return; kpiNode = node; showKpis(); paintNav(); } catch { if (mine === kpiToken && !quiet) { kpiNode = null; mount(kpiHost); } }
  }
  function refresh(): void { paintNav(); void paintKpis(); void paintPanel(); }

  mount(host, root);
  mount(root,
    h('div', { class: 'ce-page-head ce-page-top' }, h('div', null, titleNode, subtitleNode), options.toolbar ? toolbarHost : null),
    kpiHost, h('div', { class: 'ce-hub-body' }, nav, panel));
  paintNav();
  paintTitle();
  paintToolbar();
  void paintKpis();
  void paintPanel();
  if (options.liveKpis) liveRefresh(root, [...options.liveKpis], () => { if (!kpiHidden()) return paintKpis(true); kpiStale = true; return undefined; }, 60_000);
  /** New numbers for the summary cards and the section badges; the open section is left alone. */
  const refreshCounts = (): void => { void paintKpis(true); };
  return { select, refresh, refreshCounts };
}
