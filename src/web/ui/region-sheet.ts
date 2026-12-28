import { button, field, openDialog } from './components.js';
import { h, mount } from './dom.js';
import { icon } from './icons.js';
import { rankRegions, regionParts, type RegionOption } from './region-combobox.js';

const PAGE = 80;

/**
 * Gives a region `<select>` a search box (Cak Ed, 28 Des 2026). The select stays as the form value, hidden; its `change`
 * event still fires. Choices that are not regions (such as "Masih Di Lamkot") stay on top of the list.
 */
export function regionSheetSelect(select: HTMLSelectElement, title: string, regions: readonly RegionOption[]): HTMLElement {
  const byName = new Set(regions.map((option) => option.name));
  const text = h('span');
  const trigger = h('button', { type: 'button', class: select.className + ' ce-region-trigger', 'aria-haspopup': 'dialog' }, text, icon('chevron', { size: 16 })) as HTMLButtonElement;
  const show = (): void => {
    const option = select.options[select.selectedIndex];
    const current = byName.has(select.value) ? select.value : (option?.textContent ?? 'Pilih Region');
    text.textContent = current;
    trigger.setAttribute('aria-label', title + ': ' + current);
    trigger.disabled = select.disabled;
  };
  trigger.addEventListener('click', () => {
    const search = field({ name: 'region_search', label: 'Cari', type: 'search', placeholder: 'Desa, Kecamatan, Atau Kabupaten', maxlength: 80 });
    const list = h('div', { class: 'ce-region-list' });
    const fixed = Array.from(select.options).filter((option) => option.value && !byName.has(option.value));
    let limit = PAGE;
    const choose = (value: string): void => {
      dialog.close();
      if (value === select.value) return;
      select.value = value;
      show();
      select.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const row = (value: string, content: HTMLElement, tag: HTMLElement | null): HTMLElement =>
      h('button', { type: 'button', class: 'ce-combo-option', 'aria-pressed': String(value === select.value), onClick: () => choose(value) }, content, tag);
    const paint = (): void => {
      const matches = rankRegions(regions, search.value());
      const rows = matches.slice(0, limit).map((option) => {
        const parts = regionParts(option.name);
        const tariff = option.tariff_types.includes('LAMKOT') ? h('span', { class: 'ce-combo-tag' }, 'LAMKOT')
          : option.tariff_types.length ? h('span', { class: 'ce-combo-tag ce-combo-tag-muted' }, 'NO LAMKOT') : null;
        return row(option.name, h('span', { class: 'ce-region-name' }, h('strong', null, parts ? parts.desa : option.name), parts ? h('small', null, parts.kecamatan + ', ' + parts.kabupaten) : null), tariff);
      });
      mount(list,
        search.value().trim() ? null : fixed.map((option) => row(option.value, h('span', { class: 'ce-region-name' }, h('strong', null, option.textContent ?? option.value)), null)),
        rows,
        matches.length ? null : h('div', { class: 'ce-combo-empty', role: 'status' }, 'Tidak Ditemukan. Periksa Ejaan.'),
        matches.length > limit ? button('Tampilkan Lebih Banyak', { variant: 'ghost', full: true, onClick: () => { limit += PAGE; paint(); } }) : null);
    };
    search.input.addEventListener('input', () => { limit = PAGE; paint(); });
    const dialog = openDialog({ title, variant: 'sheet', guard: false, body: [h('div', { class: 'ce-region-search' }, search.root), list] });
    paint();
  });
  select.hidden = true;
  const wrap = h('div', { class: 'ce-region-trigger-wrap' });
  if (select.parentNode) select.replaceWith(wrap);
  wrap.append(select, trigger);
  show();
  return wrap;
}
