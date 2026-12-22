import { h } from '../ui/dom.js';
import { icon, type IconName } from '../ui/icons.js';

export type KpiTone = 'purple' | 'orange' | 'mint' | 'skin';

/**
 * A summary card; with `onOpen` it is a button that opens the related page. The card is a size container: its
 * layout (wide row, icon+label row, or stacked) and the value's font size follow the card's own width, not the
 * viewport, so the same card reads right on a phone, in a 4-across page row, and inside a narrow hub panel.
 * `--kpi-chars` lets CSS size the value so it fits on one line instead of breaking "Rp 34.800" mid-number.
 */
export function kpiCard(tone: KpiTone, iconName: IconName, label: string, value: string, note?: string, onOpen?: () => void): HTMLElement {
  const body = h('span', { class: 'ce-kpi-in' }, h('span', { class: 'ce-kpi-icon' }, icon(iconName, { size: 24 })), h('span', { class: 'ce-kpi-text' }, h('span', { class: 'ce-kpi-label' }, label), h('strong', { class: 'ce-kpi-value' }, value), note ? h('small', null, note) : null));
  const card = onOpen ? h('button', { type: 'button', class: 'ce-kpi ce-kpi-' + tone, onClick: onOpen }, body) : h('div', { class: 'ce-kpi ce-kpi-' + tone }, body);
  card.style.setProperty('--kpi-chars', String(Math.max(value.length, 4)));
  return card;
}

/** The wrapper is the container the grid's column count reads, so it follows the space it is given, not the viewport. */
export function kpiGrid(cards: HTMLElement[]): HTMLElement {
  // One figure size per block: the longest figure decides, so "Rp 0" is not twice as large as "Rp 4.066.000" beside it.
  const longest = Math.max(4, ...cards.map((card) => Number(card.style.getPropertyValue('--kpi-chars')) || 0));
  for (const card of cards) card.style.setProperty('--kpi-chars', String(longest));
  return h('div', { class: 'ce-kpi-wrap' }, h('div', { class: 'ce-kpi-grid', 'data-count': String(cards.length) }, cards));
}
