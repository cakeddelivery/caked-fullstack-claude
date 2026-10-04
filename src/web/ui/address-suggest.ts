import { get } from './api.js';
import type { Field } from './components.js';
import { h, mount } from './dom.js';

type Place = { label: string; latitude: number; longitude: number };

const MIN_CHARS = 3;
const DEBOUNCE_MS = 350;
let counter = 0;

/**
 * Google-Maps-style suggestions under an address field: after 3 letters, places from the server's Photon proxy appear
 * in a list; picking one fills the field and keeps its coordinates on the input (data-lat / data-lng). If the service
 * is off or fails, nothing shows and the field works as a plain text box, exactly as before.
 */
export function addressSuggestions(item: Field): Field {
  const input = item.input as HTMLTextAreaElement | HTMLInputElement;
  const id = 'addr-' + ++counter;
  const dropdown = h('div', { class: 'ce-combo-dropdown ce-combo-attached', id, role: 'listbox', hidden: true });
  const wrap = h('div', { class: 'ce-combo-wrap' });
  input.replaceWith(wrap);
  wrap.append(input, dropdown);
  input.setAttribute('autocomplete', 'off');
  input.setAttribute('aria-autocomplete', 'list');

  let timer = 0;
  let token = 0;
  let picking = false;

  function close(): void {
    dropdown.hidden = true;
    wrap.classList.remove('is-open');
    input.setAttribute('aria-expanded', 'false');
  }

  function show(places: Place[]): void {
    if (!places.length || document.activeElement !== input) { close(); return; }
    mount(dropdown, places.map((place) => h('button', { type: 'button', class: 'ce-combo-option', role: 'option', 'aria-selected': 'false', tabindex: '-1',
      onMouseDown: (event: MouseEvent) => event.preventDefault(),
      onClick: () => pick(place) }, h('span', null, place.label))));
    dropdown.hidden = false;
    wrap.classList.add('is-open');
    input.setAttribute('aria-expanded', 'true');
  }

  function pick(place: Place): void {
    // The events let forms recalculate; they must not restart the search or wipe the coordinates just stored.
    picking = true;
    input.value = place.label;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    picking = false;
    input.dataset.lat = String(place.latitude);
    input.dataset.lng = String(place.longitude);
    close();
  }

  async function search(): Promise<void> {
    const query = input.value.trim();
    const mine = ++token;
    if (query.length < MIN_CHARS) { close(); return; }
    try {
      const { data } = await get<Place[]>('places/search?' + new URLSearchParams({ q: query, limit: '6' }).toString());
      if (mine === token) show(data);
    } catch {
      // Suggestions are optional: any failure simply shows none.
      if (mine === token) close();
    }
  }

  input.addEventListener('input', () => {
    if (picking) return;
    delete input.dataset.lat;
    delete input.dataset.lng;
    window.clearTimeout(timer);
    timer = window.setTimeout(() => { void search(); }, DEBOUNCE_MS);
  });
  input.addEventListener('blur', () => { window.setTimeout(close, 150); });
  return item;
}
