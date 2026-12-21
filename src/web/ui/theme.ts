import { h } from './dom.js';
import { icon } from './icons.js';
import { portalKind } from './portal.js';

/**
 * Mode gelap untuk portal Admin dan Driver (Cak Ed, 22 Des 2026). Pilihan disimpan per perangkat; bawaannya terang.
 * Marketplace dan portal Merchant tidak memakainya. Warna gelap ada di blok `html[data-theme='dark']` pada tokens.css dan ui.css.
 */
export type Theme = 'light' | 'dark';
const KEY = 'ce:theme';
const LIGHT_BAR = '#6834a6';
const DARK_BAR = '#1a1625';

/** Hanya portal yang menyediakan saklar yang ikut berganti tema. */
export function themeSupported(): boolean {
  const kind = portalKind();
  return kind !== 'app' && kind !== 'merchant';
}

export function currentTheme(): Theme {
  if (!themeSupported()) return 'light';
  try { return localStorage.getItem(KEY) === 'dark' ? 'dark' : 'light'; } catch { return 'light'; }
}

function paint(theme: Theme): void {
  const root = document.documentElement;
  if (theme === 'dark') root.dataset.theme = 'dark'; else delete root.dataset.theme;
  const bar = document.querySelector('meta[name="theme-color"]');
  if (bar) bar.setAttribute('content', theme === 'dark' ? DARK_BAR : LIGHT_BAR);
}

/** Dipanggil sekali saat aplikasi mulai, sebelum halaman digambar. */
export function initTheme(): void { paint(currentTheme()); }

export function setTheme(theme: Theme): void {
  if (!themeSupported()) return;
  // Colour changes ease for a moment instead of flashing; the class is removed again once the fade is over.
  const root = document.documentElement;
  root.classList.add('is-theme-switching');
  paint(theme);
  try { localStorage.setItem(KEY, theme); } catch { /* private mode: lasts until the page closes */ }
  window.setTimeout(() => root.classList.remove('is-theme-switching'), 320);
  window.dispatchEvent(new CustomEvent('ce-theme', { detail: theme }));
}

/** Baris saklar "Mode Gelap" (role switch) untuk menu akun dan profil. */
export function themeSwitch(options: { class?: string; onChange?: () => void } = {}): HTMLElement {
  const track = h('span', { class: 'ce-switch', 'aria-hidden': 'true' }, h('span', { class: 'ce-switch-knob' }));
  const glyph = h('span', { class: 'ce-theme-icon', 'aria-hidden': 'true' });
  const label = h('span', { class: 'ce-theme-label' }, 'Mode Gelap');
  const row = h('button', { type: 'button', role: 'switch', class: ['ce-theme-switch', options.class ?? ''].filter(Boolean).join(' '), 'aria-checked': 'false' }, glyph, label, track);
  const sync = (): void => {
    const dark = currentTheme() === 'dark';
    row.setAttribute('aria-checked', String(dark));
    glyph.replaceChildren(icon(dark ? 'moon' : 'sun', { size: 18 }));
  };
  row.addEventListener('click', (event) => {
    event.stopPropagation();
    setTheme(currentTheme() === 'dark' ? 'light' : 'dark');
    sync();
    options.onChange?.();
  });
  sync();
  return row;
}
