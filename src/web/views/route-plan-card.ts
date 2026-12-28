import { post } from '../ui/api.js';
import { button, card, toast, withBusy } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { rupiah } from '../ui/format.js';
import { regionSheetSelect } from '../ui/region-sheet.js';

export type RouteType = 'BEDA_ARAH' | 'SEARAH' | 'SEJALAN';
export type RoutePlanView = {
  stops: { key: string; kind: 'TITIK_NOL' | 'PICKUP' | 'DESTINATION' | 'EXTRA_DESTINATION'; label: string; region_name: string | null; no_lamkot: boolean; amount: number; note: string; charge_on?: boolean }[];
  links: { from: string; to: string; route: RouteType; affects_order_route: boolean }[];
  lamkot_count: number; lamkot_amount: number; no_lamkot_count: number; no_lamkot_amount: number; total: number; fixed_amount: number;
  base_region?: string | null;
  region_options: { name: string; tariff_type: 'LAMKOT' | 'NO_LAMKOT' }[];
};

const ROUTES: { value: RouteType; label: string; rule: string }[] = [
  { value: 'SEARAH', label: 'Searah', rule: '½ × Yang Lebih Kecil + Yang Lebih Besar' },
  { value: 'SEJALAN', label: 'Sejalan', rule: 'Yang Lebih Besar + Tambahan Rute' },
  { value: 'BEDA_ARAH', label: 'Beda Arah', rule: 'Ongkir Region 1 + Region 2' },
];
const KIND_LABEL: Record<RoutePlanView['stops'][number]['kind'], string> = { TITIK_NOL: 'Titik Nol', PICKUP: 'Tempat Tambahan', DESTINATION: 'Tujuan', EXTRA_DESTINATION: 'Tujuan Tambahan' };

/**
 * Rute & Ongkir Tempat (Owner, 2 Nov 2026): the places from the titik nol to the last stop, in the order the driver visits them. Each place
 * has its region, and every two NO LAMKOT regions in a row are joined by a Rute button (Searah, Sejalan, Beda arah). Each change is priced
 * on the server first (nothing saved), so the total under the list is always the one the order will get; Simpan Rute saves it.
 * Used by the driver's order detail and by Ops Admin's order detail (`endpoint` decides which).
 */
/** `chargeToggle`: Ops Admin/HRD may switch the Charge Tempat of each added place (Cak Ed, 22 Nov 2026). */
export function routePlanCard(options: { view: RoutePlanView; endpoint: string; editable: boolean; onSaved: () => void; hint?: string; chargeToggle?: boolean }): HTMLElement {
  let view = options.view;
  let order = view.stops.map((stop) => stop.key);
  const regions: Record<string, string> = {};
  const charges: Record<string, boolean> = {};
  const links: Record<string, RouteType> = Object.fromEntries(view.links.map((link) => [link.from + '>' + link.to, link.route]));
  let openLink: string | null = null;
  let dirty = false;
  let token = 0;
  let timer = 0;

  const list = h('ol', { class: 'ce-route-list' });
  const summary = h('div', { class: 'ce-route-summary' });
  const status = h('small', { class: 'ce-hint', role: 'status' });
  const save = button('Simpan Rute', { variant: 'primary', icon: 'check', full: true });
  save.hidden = true;

  const body = (): Record<string, unknown> => ({ order, ...(Object.keys(regions).length ? { regions } : {}), ...(Object.keys(charges).length ? { charges } : {}), links });
  function preview(): void {
    dirty = true;
    save.hidden = !options.editable;
    status.textContent = 'Menghitung Ulang Ongkir…';
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      const mine = ++token;
      void post<RoutePlanView>(options.endpoint, { ...body(), dry_run: true }).then(({ data }) => {
        if (mine !== token) return;
        view = data;
        status.textContent = 'Belum Disimpan. Tekan Simpan Rute Untuk Memakai Urutan Ini.';
        paint();
      }, (error: Error) => { if (mine === token) status.textContent = error.message; });
    }, 250);
  }
  function move(index: number, step: number): void {
    const target = index + step;
    if (index < 1 || target < 1 || target >= order.length) return;
    const next = [...order];
    [next[index], next[target]] = [next[target]!, next[index]!];
    order = next;
    // Shown at once in the new order; the amounts follow when the preview returns.
    view = { ...view, stops: order.map((key) => view.stops.find((stop) => stop.key === key)!) };
    openLink = null;
    paint();
    preview();
  }

  function linkRow(link: RoutePlanView['links'][number]): HTMLElement {
    const key = link.from + '>' + link.to;
    const current = ROUTES.find((item) => item.value === link.route)!;
    const toggle = h('button', { type: 'button', class: 'ce-route-link', 'aria-expanded': String(openLink === key), disabled: !options.editable,
      onClick: () => { openLink = openLink === key ? null : key; paint(); } },
    icon('route', { size: 16 }), 'Rute: ' + current.label + (link.affects_order_route ? ' (Ongkir Utama)' : ''), options.editable ? icon('chevron', { size: 14 }) : null);
    const choices = openLink === key ? h('div', { class: 'ce-route-options', role: 'group', 'aria-label': 'Pilih Rute' }, ROUTES.map((item) => h('button', {
      type: 'button', class: 'ce-route-option', 'aria-pressed': String(item.value === link.route),
      onClick: () => { links[key] = item.value; openLink = null; view = { ...view, links: view.links.map((row) => (row === link ? { ...row, route: item.value } : row)) }; paint(); preview(); },
    }, h('strong', null, item.label), h('small', null, item.rule)))) : null;
    return h('li', { class: 'ce-route-linkrow' }, h('span', { class: 'ce-route-rail', 'aria-hidden': 'true' }), h('div', { class: 'ce-stack ce-route-linkbody' }, toggle, choices));
  }

  function regionSelect(stop: RoutePlanView['stops'][number]): HTMLElement {
    const select = h('select', { class: 'ce-route-region', 'aria-label': 'Region ' + stop.label, disabled: !options.editable }) as HTMLSelectElement;
    const names = view.region_options.map((option) => option.name);
    if (stop.region_name && !names.includes(stop.region_name)) select.append(h('option', { value: stop.region_name }, stop.region_name));
    if (!stop.region_name) select.append(h('option', { value: '' }, 'Pilih Region'));
    for (const option of view.region_options) select.append(h('option', { value: option.name }, option.name + (option.tariff_type === 'LAMKOT' ? ' · LAMKOT' : ' · NO LAMKOT')));
    select.value = stop.region_name ?? '';
    select.addEventListener('change', () => { if (select.value) { regions[stop.key] = select.value; preview(); } });
    return regionSheetSelect(select, 'Region ' + stop.label, view.region_options.map((option) => ({ name: option.name, tariff_types: [option.tariff_type] })));
  }

  function chargeSwitch(stop: RoutePlanView['stops'][number]): HTMLElement | null {
    if (!options.chargeToggle || !options.editable || stop.kind === 'TITIK_NOL' || stop.key === 'D0') return null;
    const on = stop.charge_on !== false;
    const toggle = h('button', { type: 'button', class: 'ce-switch ce-switch-light', role: 'switch', 'aria-checked': String(on), 'aria-label': 'Charge Tempat ' + stop.label,
      onClick: () => { charges[stop.key] = !on; view = { ...view, stops: view.stops.map((row) => (row.key === stop.key ? { ...row, charge_on: !on } : row)) }; paint(); preview(); } },
    h('span', { class: 'ce-switch-knob', 'aria-hidden': 'true' }));
    return h('label', { class: 'ce-route-charge' }, toggle, h('span', null, on ? 'Charge Tempat: Aktif' : 'Charge Tempat: Tidak (Dalam 25 Meter)'));
  }

  function paint(): void {
    const rows: HTMLElement[] = [];
    view.stops.forEach((stop, index) => {
      const link = view.links.find((row) => row.to === stop.key);
      if (link) rows.push(linkRow(link));
      const last = index === view.stops.length - 1;
      rows.push(h('li', { class: 'ce-route-stop' + (last ? ' is-last' : '') },
        h('span', { class: 'ce-route-dot' + (index === 0 ? ' is-start' : '') }, String(index + 1)),
        h('div', { class: 'ce-route-main' },
          h('div', { class: 'ce-route-head' },
            h('div', { class: 'ce-route-name' }, h('small', null, KIND_LABEL[stop.kind]), h('strong', null, stop.label)),
            options.editable && index > 0 ? h('div', { class: 'ce-route-move' },
              h('button', { type: 'button', class: 'ce-route-step is-up', 'aria-label': 'Naikkan Urutan ' + stop.label, disabled: index <= 1, onClick: () => move(index, -1) }, icon('chevron', { size: 16 })),
              h('button', { type: 'button', class: 'ce-route-step', 'aria-label': 'Turunkan Urutan ' + stop.label, disabled: last, onClick: () => move(index, 1) }, icon('chevron', { size: 16 }))) : null),
          h('div', { class: 'ce-route-regionrow' }, regionSelect(stop), h('span', { class: 'ce-route-tag' + (stop.no_lamkot ? ' is-no' : '') }, stop.no_lamkot ? 'NO LAMKOT' : 'LAMKOT')),
          h('small', { class: 'ce-hint' }, stop.note + (stop.amount > 0 ? ': +' + rupiah(stop.amount) : '')),
          chargeSwitch(stop))));
    });
    mount(list, rows);
    mount(summary,
      h('div', { class: 'ce-row-between' }, h('span', null, 'Tempat LAMKOT (' + view.lamkot_count + ' × ' + rupiah(view.fixed_amount) + ')'), h('span', null, rupiah(view.lamkot_amount))),
      h('div', { class: 'ce-row-between' }, h('span', null, 'Region NO LAMKOT + Rute (' + view.no_lamkot_count + ')'), h('span', null, rupiah(view.no_lamkot_amount))),
      h('div', { class: 'ce-row-between ce-route-total' }, h('strong', null, 'Ongkir Tempat'), h('strong', null, rupiah(view.total))));
  }

  save.addEventListener('click', () => {
    void withBusy(save, async () => {
      window.clearTimeout(timer);
      token += 1;
      await post<RoutePlanView>(options.endpoint, body(), { idempotent: true });
      dirty = false;
      toast('Rute Disimpan. Tagihan Ikut Diperbarui.', 'success');
      options.onSaved();
    });
  });
  paint();
  void dirty;
  return card('Rute & Ongkir Tempat', h('div', { class: 'ce-stack' },
    h('p', { class: 'ce-muted ce-route-intro ce-desc-hide' }, options.hint ?? 'Urutan Dari Titik Nol Sampai Tujuan Terakhir. Region Terisi Dari Data Order Dan Bisa Diganti.'),
    list, summary, status, save), { className: 'ce-route-card' });
}
