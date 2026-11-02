import { button, type Field } from './components.js';
import { h, mount } from './dom.js';
import { matchRegionSuggestion } from './region-suggestion.js';

/**
 * Under an address field, offers the Master Ongkir region(s) named inside the address as one-tap buttons for the region
 * field (Owner, 20 Okt 2026). It is only a suggestion: nothing is ever filled in until the person taps a button, and it
 * stays silent when the region field already holds that name. `quietWhenNone` hides the box instead of saying "no match",
 * for forms where the region is not always written in the address.
 */
export function attachRegionSuggestion(address: Field, region: Field, getNames: () => readonly string[], options: { quietWhenNone?: boolean; listeners?: Set<() => void> } = {}): void {
  const box = h('div', { class: 'ce-hint', 'data-region-status': 'no-match', 'aria-live': 'polite' });
  address.root.append(box);
  // The box is only rebuilt when what it says changes, so typing an address does not re-layout the form on every letter.
  let painted = '';
  const update = (): void => {
    window.clearTimeout(timer);
    const names = getNames();
    const result = matchRegionSuggestion(address.value(), names);
    box.setAttribute('data-region-status', result.status);
    const current = region.value().trim().toLocaleLowerCase('id-ID');
    const candidates = result.candidates.filter((name) => name.trim().toLocaleLowerCase('id-ID') !== current);
    const settled = result.candidates.length > 0 && candidates.length === 0;
    if (options.quietWhenNone && (result.status === 'error' || !address.value().trim() || settled || (!candidates.length && result.status === 'no-match'))) { if (painted !== 'quiet') { mount(box); box.hidden = true; painted = 'quiet'; } return; }
    const key = result.status + '|' + (settled ? 1 : 0) + '|' + candidates.join('|');
    if (key === painted) return;
    painted = key;
    box.hidden = false;
    const message = result.status === 'error' ? 'Data Wilayah Belum Tersedia. Pilih Wilayah Secara Manual.'
      : candidates.length > 1 ? 'Beberapa Wilayah Cocok. Pilih Salah Satu:'
      : candidates.length ? 'Saran Wilayah — Ketuk Untuk Memakai:'
      : settled ? 'Wilayah Sesuai Dengan Alamat.'
      : 'Wilayah Belum Cocok. Pilih Dari Master Wilayah.';
    mount(box, h('span', null, message), ...candidates.map((name) => button(name, { variant: 'secondary', size: 'sm', onClick: () => {
      region.input.value = name;
      region.input.dispatchEvent(new Event('input', { bubbles: true }));
      region.input.dispatchEvent(new Event('change', { bubbles: true }));
      update();
    } })));
  };
  let timer = 0;
  address.input.addEventListener('input', () => { window.clearTimeout(timer); timer = window.setTimeout(update, 200); });
  address.input.addEventListener('change', update);
  region.input.addEventListener('change', update);
  options.listeners?.add(update);
  update();
}
