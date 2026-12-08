import { get } from './api.js';
import type { Field } from './components.js';
import { h, mount } from './dom.js';
import { addClearButton } from './clear-button.js';

/** A Photon place has its point; a Google suggestion has a place_id and its point is fetched once the customer picks it. */
type Place = { label: string; latitude?: number; longitude?: number; place_id?: string };

const MIN_CHARS = 3;
const DEBOUNCE_MS = 350;
let counter = 0;
const newSession = (): string => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2));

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
  addClearButton(wrap, input);
  input.setAttribute('autocomplete', 'off');
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', id);

  let timer = 0;
  let token = 0;
  let picking = false;
  let places: Place[] = [];
  let active = -1;
  let session = newSession(); // one Google session per typing, ended by the pick

  function close(): void {
    dropdown.hidden = true;
    wrap.classList.remove('is-open');
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    active = -1;
  }

  // Keyboard parity with region-combobox.ts: Arrow Up/Down move `active`, Enter picks it, Escape closes.
  function highlight(next: number): void {
    active = next;
    const rows = dropdown.querySelectorAll<HTMLElement>('[role=option]');
    rows.forEach((row, index) => row.setAttribute('aria-selected', String(index === active)));
    const row = rows[active];
    if (row) { input.setAttribute('aria-activedescendant', row.id); row.scrollIntoView({ block: 'nearest' }); }
    else input.removeAttribute('aria-activedescendant');
  }

  function show(found: Place[]): void {
    places = found;
    if (!found.length || document.activeElement !== input) { close(); return; }
    mount(dropdown, found.map((place, index) => h('button', { type: 'button', class: 'ce-combo-option', role: 'option', id: id + '-' + index, 'aria-selected': 'false', tabindex: '-1',
      onMouseDown: (event: MouseEvent) => event.preventDefault(),
      onClick: () => pick(place) }, h('span', null, place.label))));
    dropdown.hidden = false;
    wrap.classList.add('is-open');
    input.setAttribute('aria-expanded', 'true');
    active = -1;
  }

  function pick(place: Place): void {
    // The events let forms recalculate; they must not restart the search or wipe the coordinates just stored.
    picking = true;
    input.value = place.label;
    delete input.dataset.lat;
    delete input.dataset.lng;
    if (place.latitude !== undefined && place.longitude !== undefined) {
      // Coordinates first: listeners of the events below (the map pin of region-locator) read them.
      input.dataset.lat = String(place.latitude);
      input.dataset.lng = String(place.longitude);
      announce();
      picking = false;
    } else if (place.place_id) {
      // Google: the point comes from Place Details, then the same events fire so the map pin moves.
      const ended = session;
      session = newSession();
      announce();
      picking = false;
      void get<{ latitude: number; longitude: number } | null>('places/detail?' + new URLSearchParams({ place_id: place.place_id, session: ended }).toString()).then(({ data }) => {
        if (!data || input.value !== place.label) return;
        picking = true;
        input.dataset.lat = String(data.latitude);
        input.dataset.lng = String(data.longitude);
        announce();
        picking = false;
      }, () => { /* no point: the customer sets the pin on the map */ });
    } else picking = false;
    close();
  }
  function announce(): void {
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  async function search(): Promise<void> {
    const query = input.value.trim();
    const mine = ++token;
    if (query.length < MIN_CHARS) { close(); return; }
    try {
      const { data } = await get<Place[]>('places/search?' + new URLSearchParams({ q: query, limit: '6', session }).toString());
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
  input.addEventListener('keydown', (raw: Event) => {
    if (dropdown.hidden || !places.length) return;
    const event = raw as KeyboardEvent;
    if (event.key === 'Escape') { event.preventDefault(); close(); return; }
    if (event.key === 'ArrowDown') { event.preventDefault(); highlight((active + 1) % places.length); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); highlight((active - 1 + places.length) % places.length); }
    else if (event.key === 'Enter' && active >= 0) { event.preventDefault(); pick(places[active]!); }
  });
  return item;
}
