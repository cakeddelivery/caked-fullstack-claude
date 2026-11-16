import { h, mount } from '../ui/dom.js';
import type { Child } from '../ui/dom.js';

/** Mockup HP with an animated hand cursor (Cak Ed, 15 Nov 2026): a phone drawn from small DOM pieces, not a bitmap, so it stays a few KB
 * and costs nothing on a low-RAM phone. The cursor moves to the `data-t` target of each step, taps it, and the screen changes like the real app. */
export type DemoStep = { screen: string; /** Value of `data-t` on the element the hand taps; none = just show the result. */ target?: string; title: string; text: string; hold?: number };
export type DemoSpec = { id: string; title: string; summary: string; screens: Record<string, () => HTMLElement>; steps: readonly DemoStep[] };

const SVG_NS = 'http://www.w3.org/2000/svg';
function hand(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 34 34');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', 'M10 3.5c-1.4 0-2.5 1.1-2.5 2.5v13.2l-1.5-1.6a2.3 2.3 0 0 0-3.4.1c-.8.9-.7 2.2.1 3l6.5 7.3c1.3 1.5 3.2 2.4 5.2 2.4h5.1c3.6 0 6.5-2.9 6.5-6.5v-7.1c0-1.2-1-2.1-2.1-2.1s-2.1.9-2.1 2.1v-1.4c0-1.2-1-2.1-2.1-2.1s-2.1.9-2.1 2.1v-1.9c0-1.2-1-2.1-2.1-2.1-.9 0-1.6.5-2 1.2V6c0-1.4-1.1-2.5-2.5-2.5z');
  path.setAttribute('fill', '#fff');
  path.setAttribute('stroke', '#262237');
  path.setAttribute('stroke-width', '1.6');
  path.setAttribute('stroke-linejoin', 'round');
  svg.append(path);
  return svg;
}

const reduced = (): boolean => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const sleep = (ms: number): Promise<void> => new Promise((resolve) => { window.setTimeout(resolve, reduced() ? Math.min(ms, 200) : ms); });

export function renderDemo(spec: DemoSpec): HTMLElement {
  const screen = h('div', { class: 'ce-gm-screen' });
  const cursor = h('div', { class: 'ce-gm-cursor', 'aria-hidden': 'true' }, hand());
  const ripple = h('div', { class: 'ce-gm-ripple', 'aria-hidden': 'true' });
  const caption = h('p', { class: 'ce-gm-caption', role: 'status', 'aria-live': 'polite' });
  const list = h('ol', { class: 'ce-gm-steps' });
  let run = 0;
  let paused = false;
  let started = false;

  const pauseButton = h('button', { type: 'button', class: 'ce-btn ce-btn-secondary ce-gm-btn' }, 'Jeda') as HTMLButtonElement;
  const replayButton = h('button', { type: 'button', class: 'ce-btn ce-btn-primary ce-gm-btn' }, 'Putar Ulang') as HTMLButtonElement;

  function drawSteps(active: number): void {
    mount(list, spec.steps.map((step, index) => h('li', { class: index === active ? 'is-on' : index < active ? 'is-done' : '', 'data-i': index },
      h('button', { type: 'button', class: 'ce-gm-step', onClick: () => { run += 1; paused = true; pauseButton.textContent = 'Lanjut'; jump(index); } },
        h('span', { class: 'ce-gm-n' }, index < active ? '✓' : String(index + 1)),
        h('span', null, h('strong', null, step.title), h('small', null, step.text))))));
  }
  function show(step: DemoStep): void {
    const build = spec.screens[step.screen];
    mount(screen, build ? build() : null, ripple, cursor);
  }
  function targetPoint(step: DemoStep): { x: number; y: number } | null {
    if (!step.target) return null;
    const node = screen.querySelector<HTMLElement>('[data-t="' + step.target + '"]');
    if (!node) return null;
    const base = screen.getBoundingClientRect();
    const box = node.getBoundingClientRect();
    return { x: box.left - base.left + Math.min(box.width * 0.6, box.width - 8), y: box.top - base.top + box.height * 0.55 };
  }
  function place(point: { x: number; y: number } | null, instant: boolean): void {
    if (instant) cursor.style.transition = 'none';
    if (point) { cursor.style.transform = 'translate(' + (point.x - 8) + 'px,' + (point.y - 4) + 'px)'; cursor.style.opacity = '1'; } else cursor.style.opacity = '0';
    if (instant) { void cursor.offsetWidth; cursor.style.transition = ''; }
  }
  function jump(index: number): void {
    const step = spec.steps[index]!;
    drawSteps(index);
    caption.textContent = 'Langkah ' + (index + 1) + ' dari ' + spec.steps.length + ': ' + step.title;
    show(step);
    place(targetPoint(step), true);
  }

  async function play(from: number): Promise<void> {
    const mine = ++run;
    paused = false;
    pauseButton.textContent = 'Jeda';
    const alive = (): boolean => mine === run && screen.isConnected;
    for (let index = from; index < spec.steps.length; index += 1) {
      const step = spec.steps[index]!;
      drawSteps(index);
      caption.textContent = 'Langkah ' + (index + 1) + ' dari ' + spec.steps.length + ': ' + step.title;
      show(step);
      const point = targetPoint(step);
      if (point) place({ x: point.x + (index === from ? 60 : 28), y: point.y + (index === from ? 110 : 60) }, true); else place(null, true);
      await sleep(550);
      if (!alive()) return;
      if (!point) { await sleep(step.hold ?? 2000); if (!alive()) return; continue; }
      place(point, false);
      await sleep(1050);
      while (paused && alive()) await sleep(200);
      if (!alive()) return;
      cursor.classList.add('is-tap');
      ripple.style.left = point.x + 'px';
      ripple.style.top = point.y + 'px';
      ripple.classList.remove('is-go');
      void ripple.offsetWidth;
      ripple.classList.add('is-go');
      screen.querySelector<HTMLElement>('[data-t="' + step.target + '"]')?.classList.toggle('is-on');
      await sleep(520);
      cursor.classList.remove('is-tap');
      if (!alive()) return;
    }
    if (mine === run) { drawSteps(spec.steps.length); caption.textContent = 'Selesai. Tekan Putar Ulang untuk mengulang.'; }
  }

  pauseButton.addEventListener('click', () => { paused = !paused; pauseButton.textContent = paused ? 'Lanjut' : 'Jeda'; });
  replayButton.addEventListener('click', () => { void play(0); });

  const root = h('section', { class: 'ce-gm', 'aria-label': 'Contoh Bergambar: ' + spec.title },
    h('div', { class: 'ce-gm-head' }, h('strong', null, spec.title), h('small', null, spec.summary)),
    h('div', { class: 'ce-gm-body' },
      h('div', { class: 'ce-gm-phonecol' }, h('div', { class: 'ce-gm-phone' }, screen), h('div', { class: 'ce-gm-ctl' }, replayButton, pauseButton), caption),
      list));
  jump(0);
  // Starts when the card scrolls into view; with "reduce motion" the driver steps through it with the buttons.
  const start = (): void => { if (started) return; started = true; if (!reduced()) void play(0); };
  if ('IntersectionObserver' in window) {
    const watcher = new IntersectionObserver((entries) => { if (entries.some((entry) => entry.isIntersecting)) { start(); watcher.disconnect(); } }, { threshold: 0.4 });
    watcher.observe(root);
  } else start();
  return root;
}

/** Small kit that draws the pieces every screen is made of (status bar, purple header, card, row, bottom nav, sheet, toast). */
type Attrs = Record<string, unknown>;
const el = (tag: 'div' | 'span' | 'button' | 'strong' | 'small', cls: string, attrs: Attrs | null, ...kids: Child[]): HTMLElement => h(tag, { class: cls, ...(attrs ?? {}) }, ...kids);
export const kit = {
  bar: (): HTMLElement => el('div', 'ce-gm-bar', null, el('span', '', null, '09.41'), el('span', '', null, '●●●')),
  hero: (...kids: Child[]): HTMLElement => el('div', 'ce-gm-hero', null, ...kids),
  page: (...kids: Child[]): HTMLElement => el('div', 'ce-gm-page', null, ...kids),
  body: (...kids: Child[]): HTMLElement => el('div', 'ce-gm-bodyin', null, ...kids),
  card: (...kids: Child[]): HTMLElement => el('div', 'ce-gm-card', null, ...kids),
  /** A card that the hand cursor can tap (a list row that opens a detail). */
  tapCard: (target: string, ...kids: Child[]): HTMLElement => el('div', 'ce-gm-card', { 'data-t': target }, ...kids),
  row: (...kids: Child[]): HTMLElement => el('div', 'ce-gm-row', null, ...kids),
  small: (text: Child): HTMLElement => el('small', '', null, text),
  strong: (text: Child): HTMLElement => el('strong', '', null, text),
  pill: (text: string, tone: '' | 'ok' | 'warn' | 'info' = ''): HTMLElement => el('span', 'ce-gm-pill ' + tone, null, text),
  chip: (text: string, target?: string, selected = false): HTMLElement => el('span', 'ce-gm-chip' + (selected ? ' is-sel' : ''), target ? { 'data-t': target } : null, text),
  button: (text: string, target?: string, tone: '' | 'accent' | 'ghost' = ''): HTMLElement => el('div', 'ce-gm-btnx ' + tone, target ? { 'data-t': target } : null, text),
  field: (label: string, value = ''): HTMLElement => el('div', 'ce-gm-field', null, el('small', '', null, label), value || ' '),
  box: (text: string, target?: string, done = false): HTMLElement => el('div', 'ce-gm-box' + (done ? ' is-ok' : ''), target ? { 'data-t': target } : null, text),
  notice: (text: string, warn = false): HTMLElement => el('div', 'ce-gm-notice' + (warn ? ' is-warn' : ''), null, text),
  toggle: (on: boolean, target: string): HTMLElement => el('div', 'ce-gm-switch' + (on ? ' is-on' : ''), { 'data-t': target }),
  nav: (items: readonly { label: string; mark: string; id?: string; active?: boolean; fab?: boolean }[]): HTMLElement =>
    el('div', 'ce-gm-nav', null, ...items.map((item) => item.fab ? el('div', 'ce-gm-fab', item.id ? { 'data-t': item.id } : null, '+') : el('div', 'ce-gm-ni' + (item.active ? ' is-active' : ''), item.id ? { 'data-t': item.id } : null, el('span', 'ce-gm-nm', null, item.mark), item.label))),
  overlay: (...kids: Child[]): HTMLElement => el('div', 'ce-gm-overlay', null, el('div', 'ce-gm-sheet', null, ...kids)),
  toast: (text: string): HTMLElement => el('div', 'ce-gm-toast', null, text),
};
