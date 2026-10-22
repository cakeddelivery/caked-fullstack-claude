import type { Field } from './components.js';
import { h, mount } from './dom.js';
import { addClearButton } from './clear-button.js';

export type SearchOption = { label: string; value: string };
let counter = 0;

/**
 * Turns a text field into a searchable dropdown: typing filters `getOptions()` by label, picking a row fills the field.
 * The picked option is exposed through `selected()`, which is null again as soon as the text no longer matches one
 * option exactly, so a form never submits a name the user only half typed.
 */
export function attachSearchSelect(fld: Field, getOptions: () => readonly SearchOption[], messages: { empty: string; loading?: () => string | null }): { selected: () => SearchOption | null } {
  const input = fld.input as HTMLInputElement;
  const id = 'search-select-' + (++counter);
  const norm = (value: string): string => value.trim().toLowerCase();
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

  let items: SearchOption[] = [];
  let active = -1;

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
  }
  function pick(option: SearchOption): void {
    input.value = option.label;
    close();
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }
  function open(): void {
    const loading = messages.loading?.() ?? null;
    const query = norm(input.value);
    items = loading ? [] : getOptions().filter((option) => !query || norm(option.label).includes(query)).slice(0, 60);
    if (!items.length) mount(dropdown, h('div', { class: 'ce-combo-empty', role: 'status' }, loading ?? messages.empty));
    else {
      mount(dropdown, items.map((option, index) => h('button', {
        type: 'button', class: 'ce-combo-option', role: 'option', id: id + '-' + index, 'aria-selected': 'false', tabindex: '-1',
        onMousedown: (event: Event) => event.preventDefault(), onClick: () => pick(option),
      }, h('span', null, option.label))));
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
  return { selected: () => getOptions().find((option) => norm(option.label) === norm(input.value)) ?? null };
}

/** A rupiah amount typed as plain digits: shows "Rp" in front and dots between thousands, never spinner arrows. `parse` gives the number. */
export function attachRupiahInput(fld: Field): { parse: () => number } {
  const input = fld.input as HTMLInputElement;
  const digits = (value: string): string => value.replace(/\D/g, '');
  const show = (): void => { const raw = digits(input.value); input.value = raw ? Number(raw).toLocaleString('id-ID') : ''; };
  input.type = 'text';
  input.inputMode = 'numeric';
  input.autocomplete = 'off';
  input.addEventListener('input', show);
  show();
  const wrap = h('div', { class: 'ce-money-input' }, h('span', null, 'Rp'));
  input.replaceWith(wrap);
  wrap.append(input);
  return { parse: () => Number(digits(input.value) || 0) };
}
