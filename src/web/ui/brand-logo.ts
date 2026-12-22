import { h } from './dom.js';

/** The full Cak Ed logo. The stylesheet picks the purple or the white letters by the theme (Cak Ed, 22 Des 2026), so only one picture is loaded. */
export const brandLogo = (className = '', label = 'Cak Ed Indonesia'): HTMLElement => h('span', { class: ('ce-logo ' + className).trim(), role: 'img', 'aria-label': label });
