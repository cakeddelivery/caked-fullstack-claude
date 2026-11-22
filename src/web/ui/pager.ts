import { h, mount } from './dom.js';

/**
 * Numbered pagination (Cak Ed, 22 Nov 2026, poin 11): ‹ 1 … 4 5 [6] 7 … 20 ›. With a total the last page is known; without one the
 * pager shows the pages seen so far and the next one while the server says there is more.
 * The current page of a list is remembered for the session, so coming back from a detail screen opens the same page.
 */
export type Pager = { root: HTMLElement; page: () => number; set: (info: { has_more: boolean; total?: number | undefined; limit: number }) => void; reset: () => void };

const KEY = 'ce:page:';
function remembered(key: string): number {
  try { const value = Number(sessionStorage.getItem(KEY + key)); return Number.isInteger(value) && value > 0 ? value : 1; } catch { return 1; }
}
function remember(key: string, page: number): void {
  try { if (page > 1) sessionStorage.setItem(KEY + key, String(page)); else sessionStorage.removeItem(KEY + key); } catch { /* private mode: page is simply not kept */ }
}

/** The page numbers to show: always the first and last, two around the current one, and gaps as null. */
export function pageNumbers(current: number, last: number): (number | null)[] {
  const wanted = new Set([1, last, current - 1, current, current + 1].filter((page) => page >= 1 && page <= last));
  if (current <= 3) for (let page = 1; page <= Math.min(4, last); page += 1) wanted.add(page);
  if (current >= last - 2) for (let page = Math.max(1, last - 3); page <= last; page += 1) wanted.add(page);
  const sorted = [...wanted].sort((a, b) => a - b);
  const out: (number | null)[] = [];
  for (const [index, page] of sorted.entries()) { if (index && page - sorted[index - 1]! > 1) out.push(null); out.push(page); }
  return out;
}

/** `key` names the list (with its tab and filters) so each keeps its own remembered page; `onPage` loads a page. */
export function pager(key: string | (() => string), onPage: (page: number) => void): Pager {
  const keyOf = typeof key === 'function' ? key : () => key;
  let current = remembered(keyOf());
  let last = current;
  const root = h('nav', { class: 'ce-pager', 'aria-label': 'Halaman' });
  const go = (page: number) => { if (page < 1 || page > last || page === current) return; current = page; remember(keyOf(), page); onPage(page); };
  const draw = () => {
    root.hidden = last <= 1;
    const pages = pageNumbers(current, last);
    mount(root,
      h('button', { type: 'button', class: 'ce-pager-step', disabled: current <= 1, 'aria-label': 'Halaman Sebelumnya', onClick: () => go(current - 1) }, '‹'),
      pages.map((page) => page === null ? h('span', { class: 'ce-pager-gap' }, '…')
        : h('button', { type: 'button', class: 'ce-pager-page', 'aria-current': page === current ? 'page' : undefined, onClick: () => go(page) }, String(page))),
      h('button', { type: 'button', class: 'ce-pager-step', disabled: current >= last, 'aria-label': 'Halaman Berikutnya', onClick: () => go(current + 1) }, '›'));
  };
  draw();
  return {
    root,
    page: () => current,
    set(info) {
      // Without a total: the page after this one exists while has_more says so; the pages already seen stay reachable.
      last = info.total !== undefined ? Math.max(1, Math.ceil(info.total / info.limit)) : info.has_more ? Math.max(last, current + 1) : current;
      // A remembered page past the end (rows were removed meanwhile) falls back to the last page.
      if (current > last) { current = last; remember(keyOf(), current); onPage(current); return; }
      draw();
    },
    /** Back to page 1 (a tab or filter changed). */
    reset() { current = 1; last = 1; remember(keyOf(), 1); draw(); },
  };
}

/** `&page=N` for a list request; nothing for the first page. */
export const pageParam = (page: number): string => (page > 1 ? '&page=' + page : '');

/** A small per-session value (the open tab of a list), so coming back from a detail screen shows the same tab. */
export function sessionValue<T extends string>(key: string, allowed: readonly T[], fallback: T): { get: () => T; set: (value: T) => void } {
  let value = fallback;
  try { const stored = sessionStorage.getItem('ce:tab:' + key); if (stored && (allowed as readonly string[]).includes(stored)) value = stored as T; } catch { /* default tab */ }
  return { get: () => value, set: (next) => { value = next; try { sessionStorage.setItem('ce:tab:' + key, next); } catch { /* not kept */ } } };
}
