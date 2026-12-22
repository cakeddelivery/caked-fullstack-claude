import { h } from './dom.js';
import { icon, type IconName } from './icons.js';

/** One line with an icon, a label, and a switch at the right (role switch), for the account menu and the profile page.
 * `event` is a window event raised when the same setting is changed elsewhere on the page. */
export function switchRow(options: { label: string; icon: (on: boolean) => IconName; read: () => boolean; write: (on: boolean) => void; class?: string | undefined; event?: string }): HTMLElement {
  const track = h('span', { class: 'ce-switch', 'aria-hidden': 'true' }, h('span', { class: 'ce-switch-knob' }));
  const glyph = h('span', { class: 'ce-theme-icon', 'aria-hidden': 'true' });
  const row = h('button', { type: 'button', role: 'switch', class: ['ce-theme-switch', options.class ?? ''].filter(Boolean).join(' '), 'aria-checked': 'false' }, glyph, h('span', { class: 'ce-theme-label' }, options.label), track);
  const sync = (): void => {
    const on = options.read();
    row.setAttribute('aria-checked', String(on));
    glyph.replaceChildren(icon(options.icon(on), { size: 18 }));
  };
  // The menu around the row stays open, so the new state is visible.
  row.addEventListener('click', (event) => { event.stopPropagation(); options.write(!options.read()); sync(); });
  if (options.event) window.addEventListener(options.event, sync);
  sync();
  return row;
}
