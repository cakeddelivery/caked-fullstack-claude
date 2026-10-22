import type { Field } from './components.js';
import { h, mount } from './dom.js';
import { addClearButton } from './clear-button.js';

export type RegionOption = { name: string; tariff_types: string[] };
export type RegionLoad = { status: 'loading' | 'error' | 'ready'; retry: () => void; listeners: Set<() => void> };

export function regionListMessage(options: readonly RegionOption[], status: RegionLoad['status']): string | null {
  if (status === 'loading') return 'Memuat wilayah dari Master Ongkir…';
  if (status === 'error') return 'Gagal memuat Master Ongkir. Coba lagi; pilihan manual tetap disimpan.';
  return options.length ? null : 'Master Ongkir untuk area driver belum tersedia. Hubungi admin untuk mengisi tarif wilayah.';
}

const MAX_ROWS = 60;
const norm = (value: string): string => value.trim().toLowerCase();
const isLamkot = (option: RegionOption): boolean => option.tariff_types.includes('LAMKOT');

/** Desa/Kelurahan matching what was typed: LAMKOT regions first, then names starting with the typed letters, then alphabetical. */
export function rankRegions(options: readonly RegionOption[], typed: string): RegionOption[] {
  const query = norm(typed);
  return options
    .filter((option) => !query || norm(option.name).includes(query))
    .sort((a, b) => Number(isLamkot(b)) - Number(isLamkot(a))
      || Number(norm(b.name).startsWith(query)) - Number(norm(a.name).startsWith(query))
      || a.name.localeCompare(b.name, 'id'));
}

export const findRegion = (options: readonly RegionOption[], value: string): RegionOption | undefined => options.find((option) => norm(option.name) === norm(value));
export const isKnownRegion = (options: readonly RegionOption[], value: string): boolean => findRegion(options, value) !== undefined;

let counter = 0;

/**
 * Turns a text field into a Desa/Kelurahan combobox fed by Master Ongkir: suggestions appear from the first letter,
 * LAMKOT regions come first, and the list opens flush under the input so both read as one control. Picking a row fills
 * the field and fires `input` and `change`, so forms that recalculate a quote keep working. Typing something else stays
 * possible; each form decides whether an unknown name is allowed.
 */
export function attachRegionCombobox(fld: Field, getOptions: () => readonly RegionOption[], load?: RegionLoad): void {
  const input = fld.input as HTMLInputElement;
  const id = 'region-combo-' + (++counter);
  input.removeAttribute('list');
  input.setAttribute('autocomplete', 'off');
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-expanded', 'false');
  input.setAttribute('aria-controls', id);
  const dropdown = h('div', { class: 'ce-combo-dropdown ce-combo-attached', id, role: 'listbox', hidden: true });
  const wrap = h('div', { class: 'ce-combo-wrap' });
  input.replaceWith(wrap);
  wrap.append(input, dropdown);
  addClearButton(wrap, input);
  const status = h('small', { class: 'ce-hint', role: 'status', 'aria-live': 'polite' });
  fld.root.append(status);
  const refresh = () => {
    const message = regionListMessage(getOptions(), load?.status ?? 'ready');
    input.setAttribute('aria-busy', String(load?.status === 'loading'));
    mount(status, message, load?.status === 'error' ? h('button', { type: 'button', class: 'ce-btn ce-btn-ghost', onClick: () => load.retry() }, 'Coba lagi') : null);
    status.hidden = !message;
    if (document.activeElement === input) open();
  };
  load?.listeners.add(refresh);

  let items: RegionOption[] = [];
  let active = -1;
  let picking = false;

  function close(): void {
    dropdown.hidden = true;
    wrap.classList.remove('is-open');
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    active = -1;
  }
  function highlight(next: number): void {
    active = next;
    const rows = dropdown.querySelectorAll<HTMLElement>('[role=option]');
    rows.forEach((row, index) => row.setAttribute('aria-selected', String(index === active)));
    const row = rows[active];
    if (row) { input.setAttribute('aria-activedescendant', row.id); row.scrollIntoView({ block: 'nearest' }); }
    else input.removeAttribute('aria-activedescendant');
  }
  function pick(option: RegionOption): void {
    input.value = option.name;
    close();
    // The synthetic events tell the form something changed; they must not reopen the list that was just closed.
    picking = true;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    picking = false;
  }
  function open(): void {
    if (picking) return;
    const all = getOptions();
    const message = regionListMessage(all, load?.status ?? 'ready');
    if (message) {
      items = [];
      mount(dropdown, h('div', { class: 'ce-combo-empty', role: 'status' }, message));
      dropdown.hidden = false; input.setAttribute('aria-expanded', 'true');
      return;
    }
    items = rankRegions(all, input.value).slice(0, MAX_ROWS);
    if (!items.length) {
      mount(dropdown, h('div', { class: 'ce-combo-empty', role: 'status' }, 'Tidak ada di master data. Periksa ejaan atau pilih dari daftar.'));
    } else {
      mount(dropdown, items.map((option, index) => h('button', {
        type: 'button', class: 'ce-combo-option', role: 'option', id: id + '-' + index, 'aria-selected': 'false', tabindex: '-1',
        // mousedown keeps focus on the input, so the list is still open when the click lands.
        onMousedown: (event: Event) => event.preventDefault(), onClick: () => pick(option),
      }, h('span', null, option.name), isLamkot(option) ? h('span', { class: 'ce-combo-tag' }, 'LAMKOT') : h('span', { class: 'ce-combo-tag ce-combo-tag-muted' }, 'NO LAMKOT'))));
    }
    dropdown.hidden = false;
    wrap.classList.add('is-open');
    input.setAttribute('aria-expanded', 'true');
    active = -1;
  }

  // Only a field the person is typing in shows suggestions: values filled by master data (events fired from code) must not pop the list open.
  input.addEventListener('input', () => { if (document.activeElement === input) open(); });
  input.addEventListener('focus', open);
  input.addEventListener('click', () => { if (dropdown.hidden) open(); });
  input.addEventListener('blur', () => close());
  input.addEventListener('keydown', (event) => {
    if (dropdown.hidden) { if (event.key === 'ArrowDown') { event.preventDefault(); open(); } return; }
    if (event.key === 'Escape') { event.preventDefault(); close(); return; }
    if (!items.length) return;
    if (event.key === 'ArrowDown') { event.preventDefault(); highlight((active + 1) % items.length); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); highlight((active - 1 + items.length) % items.length); }
    else if (event.key === 'Enter' && active >= 0) { event.preventDefault(); pick(items[active]!); }
  });
  refresh();
}
