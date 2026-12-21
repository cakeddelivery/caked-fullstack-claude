import { h } from './dom.js';
import { icon } from './icons.js';

/**
 * Filter tabs and search on every list page (Cak Ed, 22 Des 2026): the tabs stay on one row (scrolled sideways when they are
 * wider than the screen), and on a phone the search box is a magnifier beside them; pressing it swaps the tabs for the
 * field and an X, and the X brings the tabs back. Pages only write `.ce-toolbar > (.ce-tabs …) + .ce-toolbar-search`;
 * this watcher adds the buttons, so no page needs to know about it.
 */
const STRIP = '.ce-tabs.ce-seg, .ce-pills';

function enhanceToolbar(bar: HTMLElement): void {
  bar.dataset.fbar = '1';
  const searchWrap = bar.querySelector<HTMLElement>(':scope > .ce-toolbar-search');
  const input = searchWrap?.querySelector<HTMLInputElement>('input[type="search"]');
  if (!searchWrap || !input) return;
  const others = Array.from(bar.children).filter((child) => child !== searchWrap && !child.classList.contains('ce-fbar-keep'));
  const hasTabs = others.some((child) => child.matches(STRIP) || child.querySelector(STRIP));
  bar.classList.add('ce-fbar');
  if (!hasTabs) { bar.classList.add('is-plain'); return; }
  const tabs = h('div', { class: 'ce-fbar-tabs' });
  for (const child of others) tabs.append(child);
  const sync = (): void => { open.classList.toggle('is-set', input.value.trim() !== ''); };
  const show = (on: boolean): void => {
    bar.classList.toggle('is-search', on);
    open.setAttribute('aria-expanded', String(on));
    if (on) input.focus({ preventScroll: true });
    else sync();
  };
  const close = (): void => {
    if (input.value) { input.value = ''; input.dispatchEvent(new Event('input', { bubbles: true })); }
    show(false);
  };
  const open = h('button', { type: 'button', class: 'ce-icon-btn ce-fbar-open', 'aria-label': 'Cari', 'aria-expanded': 'false', onClick: () => show(true) }, icon('search', { size: 20 }));
  const cancel = h('button', { type: 'button', class: 'ce-icon-btn ce-fbar-close', 'aria-label': 'Tutup Pencarian', onClick: close }, icon('x', { size: 20 }));
  input.addEventListener('input', sync);
  input.addEventListener('keydown', (event) => { if (event.key === 'Escape') { event.stopPropagation(); close(); } });
  bar.insertBefore(tabs, bar.firstChild);
  searchWrap.before(open);
  searchWrap.after(cancel);
  sync();
  if (input.value.trim()) bar.classList.add('is-search');
}

function fade(strip: HTMLElement): void {
  const more = strip.scrollWidth > strip.clientWidth + 2;
  const atStart = strip.scrollLeft <= 2;
  const atEnd = strip.scrollLeft + strip.clientWidth >= strip.scrollWidth - 2;
  strip.dataset.fade = !more ? '' : atStart ? 'end' : atEnd ? 'start' : 'both';
}

function reveal(strip: HTMLElement): void {
  if (strip.scrollWidth <= strip.clientWidth + 2) { fade(strip); return; }
  const active = strip.querySelector<HTMLElement>('[aria-pressed="true"]');
  if (active) strip.scrollLeft = Math.max(0, active.offsetLeft - (strip.clientWidth - active.offsetWidth) / 2);
  fade(strip);
}

const watched = new WeakSet<HTMLElement>();
function watchStrip(strip: HTMLElement): void {
  if (!watched.has(strip)) { watched.add(strip); strip.addEventListener('scroll', () => fade(strip), { passive: true }); }
  reveal(strip);
  // The first paint may not have laid the strip out yet (it is mounted before it is attached).
  requestAnimationFrame(() => reveal(strip));
}

/** Keeps the tabs and search of every list inside `root` in the one-row form; returns the cleanup. */
export function watchListChrome(root: HTMLElement): () => void {
  const scan = (scope: ParentNode): void => {
    for (const bar of Array.from(scope.querySelectorAll<HTMLElement>('.ce-toolbar:not([data-fbar])'))) enhanceToolbar(bar);
    for (const strip of Array.from(scope.querySelectorAll<HTMLElement>(STRIP))) watchStrip(strip);
  };
  const observer = new MutationObserver((records) => {
    const strips = new Set<HTMLElement>();
    let fresh = false;
    for (const record of records) {
      const owner = record.target instanceof Element ? record.target.closest<HTMLElement>(STRIP) : null;
      if (owner) strips.add(owner);
      if (record.addedNodes.length) fresh = true;
    }
    if (fresh) scan(root);
    for (const strip of strips) watchStrip(strip);
  });
  observer.observe(root, { childList: true, subtree: true });
  const onResize = (): void => { for (const strip of Array.from(root.querySelectorAll<HTMLElement>(STRIP))) reveal(strip); };
  window.addEventListener('resize', onResize);
  scan(root);
  return () => { observer.disconnect(); window.removeEventListener('resize', onResize); };
}
