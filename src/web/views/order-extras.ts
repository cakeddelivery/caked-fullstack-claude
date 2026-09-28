import { card, keyValues } from '../ui/components.js';
import { h } from '../ui/dom.js';
import { authImage } from '../ui/files.js';
import { rupiah } from '../ui/format.js';

export type ExtraPlace = { outlet_name: string | null; address: string; region_name: string | null; purchase_amount: number };
export type ItemCheckView = { photo_file_id: string; size_class: string; length_cm: number; width_cm: number; height_cm: number; weight_kg: number; volumetric_kg: number; charge_amount: number };

/** Rows for the additional places of a multi-outlet order (the first place is already the order's main pickup). */
export function extraPlaceRows(pickup: { additional?: ExtraPlace[] | undefined } | null | undefined): (readonly [string, string])[] {
  return (pickup?.additional ?? []).map((place, index) => ['Jemput ' + (index + 2), (place.outlet_name ? place.outlet_name + ' — ' : '') + place.address + (place.region_name ? ' (' + place.region_name + ')' : '')] as const);
}

/** Ed Send "Validasi Barang" record: the driver's camera photo plus what was measured and charged. */
export function itemCheckCard(check: ItemCheckView | null | undefined): HTMLElement | null {
  if (!check) return null;
  return card('Validasi barang', h('div', { class: 'ce-stack' }, authImage(check.photo_file_id, 'Foto barang di atas motor'), keyValues([
    ['Ukuran dibanding motor', check.size_class.charAt(0) + check.size_class.slice(1).toLowerCase()],
    ['Dimensi', check.length_cm + ' × ' + check.width_cm + ' × ' + check.height_cm + ' cm (' + check.volumetric_kg + ' kg volumetrik)'],
    ['Berat', check.weight_kg + ' kg'], ['Charge ukuran/berat', rupiah(check.charge_amount)],
  ])));
}
