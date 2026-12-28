import { get, post } from '../ui/api.js';
import { liveRefresh } from '../ui/realtime.js';
import { setSoundsMuted, SOUND_EVENT, soundsMuted } from '../ui/sounds.js';
import { toast } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { dateTime } from '../ui/format.js';
import { icon, type IconName } from '../ui/icons.js';
import { openAdminOrderDialog } from './admin-order-create.js';

type FeedItem = { id: string; source: 'DRIVER' | 'CUSTOMER' | 'MERCHANT' | 'SISTEM'; kind: string; title: string; body: string; at: string; path: string; unread: boolean };
type Feed = { generated_at: string; seen_at: string; unread: number; items: FeedItem[] };
type SearchHit = { type: 'order' | 'customer' | 'driver'; title: string; detail: string; path: string };

const POLL_MS = 20_000;
const SOURCE: Record<FeedItem['source'], { label: string; icon: IconName }> = { DRIVER: { label: 'Driver', icon: 'bike' }, CUSTOMER: { label: 'Pelanggan', icon: 'users' }, MERCHANT: { label: 'Merchant', icon: 'shop' }, SISTEM: { label: 'Sistem', icon: 'bell' } };
const FILTERS: { key: 'ALL' | FeedItem['source']; label: string }[] = [{ key: 'ALL', label: 'Semua' }, { key: 'DRIVER', label: 'Driver' }, { key: 'CUSTOMER', label: 'Pelanggan' }, { key: 'MERCHANT', label: 'Merchant' }];
const GROUP: Record<SearchHit['type'], { label: string; icon: IconName }> = { order: { label: 'Order', icon: 'package' }, customer: { label: 'Pelanggan', icon: 'users' }, driver: { label: 'Driver', icon: 'bike' } };

function timeAgo(value: string): string {
  const seconds = Math.max(0, Math.round((Date.now() - new Date(value).getTime()) / 1000));
  if (seconds < 60) return 'Baru Saja';
  if (seconds < 3600) return Math.round(seconds / 60) + ' Menit Lalu';
  if (seconds < 86_400) return Math.round(seconds / 3600) + ' Jam Lalu';
  return dateTime(value);
}

/**
 * The tools on the Admin top bar (Owner request, 28 Sep 2026): global search, the notification bell and "Order manual".
 * The bell polls the feed every 20 seconds while the tab is visible and toasts anything new, so news from Drivers,
 * Customers and Merchants reaches the admin without reloading.
 */
export function createAdminTools(options: { can: (permission: string) => boolean; navigate: (path: string) => void }): { root: HTMLElement; destroy: () => void } {
  const { can, navigate } = options;
  const root = h('div', { class: 'ce-topbar-tools' });
  const cleanups: (() => void)[] = [];

  // ---- Search ------------------------------------------------------------------------------------------------
  const searchable = can('orders.read.all') || can('drivers.read.all');
  if (searchable) {
    const input = h('input', { type: 'search', class: 'ce-search-input', placeholder: window.matchMedia('(max-width: 767px)').matches ? 'Cari…' : 'Cari Order, Pelanggan, Atau Driver…', 'aria-label': 'Cari Order, Pelanggan, Atau Driver', autocomplete: 'off', maxlength: 80 }) as HTMLInputElement;
    const results = h('div', { class: 'ce-search-results', role: 'listbox', hidden: true });
    const box = h('div', { class: 'ce-search' }, icon('search', { size: 18 }), input, results);
    let debounce = 0; let token = 0; let hits: SearchHit[] = [];
    const close = () => { results.hidden = true; };
    const go = (hit: SearchHit) => { close(); input.value = ''; navigate(hit.path); };
    async function run(): Promise<void> {
      const query = input.value.trim();
      if (query.length < 2) { close(); return; }
      const mine = ++token;
      try {
        const { data } = await get<SearchHit[]>('admin/search?q=' + encodeURIComponent(query));
        if (mine !== token) return;
        hits = data;
        mount(results, hits.length
          ? (['order', 'customer', 'driver'] as const).flatMap((type) => {
            const group = hits.filter((hit) => hit.type === type);
            return group.length ? [h('div', { class: 'ce-search-group' }, GROUP[type].label), ...group.map((hit) => h('button', { type: 'button', role: 'option', class: 'ce-search-hit', onClick: () => go(hit) }, icon(GROUP[type].icon, { size: 18 }), h('span', null, h('strong', null, hit.title), h('small', null, hit.detail))))] : [];
          })
          : [h('p', { class: 'ce-search-empty' }, 'Tidak Ada Hasil Untuk "' + query + '".')]);
        results.hidden = false;
      } catch { close(); }
    }
    input.addEventListener('input', () => { window.clearTimeout(debounce); debounce = window.setTimeout(() => { void run(); }, 250); });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') { close(); input.blur(); }
      if (event.key === 'Enter' && hits[0] && !results.hidden) { event.preventDefault(); go(hits[0]); }
    });
    const outside = (event: MouseEvent) => { if (!event.composedPath().includes(box)) close(); };
    document.addEventListener('click', outside);
    cleanups.push(() => document.removeEventListener('click', outside));
    root.append(box);
  }

  // ---- Order manual --------------------------------------------------------------------------------------------
  if (can('orders.correct')) {
    root.append(h('button', { type: 'button', class: 'ce-btn ce-btn-primary ce-topbar-order', 'aria-label': 'Order Manual', onClick: () => openAdminOrderDialog(navigate, () => { void load(); }) }, icon('plus', { size: 18 }), h('span', { class: 'ce-topbar-label' }, 'Order Manual')));
  }

  // ---- Bell ----------------------------------------------------------------------------------------------------
  const badgeNode = h('span', { class: 'ce-bell-badge', hidden: true });
  const bell = h('button', { type: 'button', class: 'ce-bell', 'aria-label': 'Notifikasi', 'aria-expanded': 'false', 'aria-haspopup': 'dialog' }, icon('bell', { size: 20 }), badgeNode) as HTMLButtonElement;
  const panelList = h('div', { class: 'ce-bell-list' });
  const filters = h('div', { class: 'ce-pills', role: 'group', 'aria-label': 'Saring Notifikasi' });
  const live = h('small', { class: 'ce-muted', role: 'status' }, 'Memuat…');
  const panel = h('section', { class: 'ce-bell-panel', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Notifikasi', hidden: true },
    h('header', { class: 'ce-bell-head' }, h('strong', null, 'Notifikasi'), live), filters, panelList);
  const wrap = h('div', { class: 'ce-bell-wrap' }, bell, panel);
  let feed: Feed | null = null; let filter: (typeof FILTERS)[number]['key'] = 'ALL'; let highlight = new Set<string>(); let known: Set<string> | null = null; let open = false;

  const setBadge = (count: number) => { badgeNode.hidden = count <= 0; badgeNode.textContent = count > 99 ? '99+' : String(count); bell.setAttribute('aria-label', count > 0 ? 'Notifikasi, ' + count + ' Belum Dibaca' : 'Notifikasi'); };
  function paint(): void {
    if (!feed) return;
    mount(filters, FILTERS.map((item) => h('button', { type: 'button', class: 'ce-pill', 'aria-pressed': String(item.key === filter), onClick: () => { filter = item.key; paint(); } }, item.label)));
    const rows = feed.items.filter((item) => filter === 'ALL' || item.source === filter);
    live.textContent = 'Diperbarui Otomatis';
    mount(panelList, rows.length
      ? rows.map((item) => h('button', { type: 'button', class: 'ce-bell-item' + (highlight.has(item.id) || (!open && item.unread) ? ' is-unread' : ''), onClick: () => { setOpen(false); navigate(item.path); } },
        h('span', { class: 'ce-bell-icon ce-bell-' + item.source.toLowerCase() }, icon(SOURCE[item.source].icon, { size: 18 })),
        h('span', { class: 'ce-bell-text' }, h('strong', null, item.title), h('span', null, item.body), h('small', null, SOURCE[item.source].label + ' · ' + timeAgo(item.at)))))
      : [h('p', { class: 'ce-search-empty' }, 'Belum Ada Notifikasi Untuk Saringan Ini.')]);
  }
  async function load(): Promise<void> {
    try {
      const { data } = await get<Feed>('admin/feed');
      const fresh = known ? data.items.filter((item) => item.unread && !known!.has(item.id)) : [];
      known = new Set(data.items.map((item) => item.id));
      feed = data;
      // While the panel is open everything counts as read, so the badge only tracks what arrives while it is closed.
      setBadge(open ? 0 : data.unread);
      for (const item of fresh.slice(0, 2)) toast(item.title + ' — ' + item.body, 'info');
      paint();
    } catch { live.textContent = 'Notifikasi Tidak Dapat Dimuat Sekarang.'; }
  }
  // Focusable rows inside the panel, in DOM order — used both for the initial focus on open and for trapping Tab.
  const panelFocusables = (): HTMLElement[] => Array.from(panel.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')).filter((el) => el.offsetParent !== null);
  function setOpen(next: boolean): void {
    open = next;
    panel.hidden = !next;
    bell.setAttribute('aria-expanded', String(next));
    if (next) {
      highlight = new Set(feed?.items.filter((item) => item.unread).map((item) => item.id) ?? []);
      setBadge(0);
      paint();
      void post('admin/feed/seen', {}).catch(() => undefined);
      panelFocusables()[0]?.focus();
    } else highlight = new Set();
  }
  bell.addEventListener('click', () => setOpen(!open));
  // composedPath, not contains(): clicking a filter pill re-renders (and detaches) the pill before this handler runs.
  const outsideBell = (event: MouseEvent) => { if (open && !event.composedPath().includes(wrap)) setOpen(false); };
  // Escape closes and returns focus to the bell; Tab/Shift+Tab wrap inside the panel so focus never escapes it silently.
  const keydownBell = (event: KeyboardEvent) => {
    if (!open) return;
    if (event.key === 'Escape') { setOpen(false); bell.focus(); return; }
    if (event.key !== 'Tab') return;
    const items = panelFocusables();
    if (!items.length) return;
    const first = items[0]!; const last = items[items.length - 1]!;
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  };
  document.addEventListener('click', outsideBell);
  document.addEventListener('keydown', keydownBell);
  cleanups.push(() => { document.removeEventListener('click', outsideBell); document.removeEventListener('keydown', keydownBell); });
  const muteButton = h('button', { type: 'button', class: 'ce-bell ce-sound-btn', title: 'Suara Notifikasi Di Perangkat Ini' }) as HTMLButtonElement;
  const paintMute = (): void => {
    const muted = soundsMuted();
    muteButton.setAttribute('aria-label', muted ? 'Suara senyap, ketuk untuk menyalakan' : 'Suara nyala, ketuk untuk membisukan');
    muteButton.setAttribute('aria-pressed', muted ? 'true' : 'false');
    muteButton.classList.toggle('is-muted', muted);
    muteButton.replaceChildren(icon(muted ? 'volume-off' : 'volume', { size: 20 }));
  };
  paintMute();
  muteButton.addEventListener('click', () => setSoundsMuted(!soundsMuted()));
  window.addEventListener(SOUND_EVENT, paintMute);
  cleanups.push(() => window.removeEventListener(SOUND_EVENT, paintMute));
  root.append(muteButton, wrap);

  // New activity (a top-up request, an order, a driver joining the queue) refreshes the bell at once; POLL_MS is the fallback while the stream is down.
  cleanups.push(liveRefresh(wrap, ['review', 'finance', 'orders', 'queue', 'wallet'], load, POLL_MS));
  void load();

  return { root, destroy: () => { for (const cleanup of cleanups) cleanup(); } };
}
