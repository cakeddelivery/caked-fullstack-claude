import { h } from '../ui/dom.js';
import { icon, type IconName } from '../ui/icons.js';

export type KpiTone = 'purple' | 'orange' | 'mint' | 'skin';

/** A pastel summary card; with `path` it is a button that opens the related page. */
export function kpiCard(tone: KpiTone, iconName: IconName, label: string, value: string, note?: string, onOpen?: () => void): HTMLElement {
  const body = [h('span', { class: 'ce-kpi-icon' }, icon(iconName, { size: 24 })), h('span', { class: 'ce-kpi-text' }, h('span', { class: 'ce-kpi-label' }, label), h('strong', { class: 'ce-kpi-value' }, value), note ? h('small', null, note) : null)];
  return onOpen ? h('button', { type: 'button', class: 'ce-kpi ce-kpi-' + tone, onClick: onOpen }, body) : h('div', { class: 'ce-kpi ce-kpi-' + tone }, body);
}

export const kpiGrid = (cards: HTMLElement[]): HTMLElement => h('div', { class: 'ce-kpi-grid' }, cards);
