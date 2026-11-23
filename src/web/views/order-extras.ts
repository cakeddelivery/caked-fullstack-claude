import { card, keyValues } from '../ui/components.js';
import { h } from '../ui/dom.js';
import { authImage, previewTrigger } from '../ui/files.js';
import { rupiah } from '../ui/format.js';

export type ExtraPlace = { outlet_name: string | null; address: string; region_name: string | null; purchase_amount: number };
export type ExtraDestination = { address: string; region_name: string | null; recipient_name?: string | null; quantity?: number };
export type ItemCheckView = { recipient_index?: number; photo_file_id?: string; photo_url?: string | null; size_class: string; length_cm: number; width_cm: number; height_cm: number; weight_kg: number; volumetric_kg: number; charge_amount: number };

/** What the first pickup place is called on an order: Food says Outlet, Shop says Toko (Owner, 5 Okt 2026). */
export function pickupWord(serviceCode: string | null | undefined, family?: string | null): string {
  if (serviceCode === 'ED_FOOD') return 'Outlet';
  if (serviceCode === 'ED_SHOP') return 'Toko';
  return family === 'DELIVERY' ? 'Ambil' : 'Jemput';
}

/** Rows for the additional places of a multi-outlet order (the first place is already the order's main pickup). */
/** Label of one pickup place: outlet name and address together, e.g. "Geprek Sai - Jalan Lamongrejo" (Owner, 6 Okt 2026). Same rule as the server. */
export function stopLabel(outletName: string | null | undefined, address: string): string { return outletName ? outletName + ' - ' + address : address; }

/** `nameOnly` lists a named place by its name alone (driver order detail); a place without a name still shows its address. */
export function extraPlaceRows(pickup: { additional?: ExtraPlace[] | undefined } | null | undefined, word = 'Jemput', nameOnly = false): (readonly [string, string])[] {
  return (pickup?.additional ?? []).map((place, index) => [word + ' ' + (index + 2), nameOnly && place.outlet_name ? place.outlet_name : stopLabel(place.outlet_name, place.address) + (place.region_name ? ' (' + place.region_name + ')' : '')] as const);
}

/** Ed Send "Validasi Barang" record: the driver's camera photo plus what was measured and charged. Staff load the photo with their session; a customer's invoice passes a token-scoped photo_url instead. */
export function itemCheckCard(check: ItemCheckView | null | undefined, title = 'Validasi Barang'): HTMLElement | null {
  if (!check) return null;
  const photo = check.photo_url ? publicPhoto(check.photo_url) : authImage(check.photo_file_id ?? '', 'Foto Barang Di Atas Motor');
  return card(title, h('div', { class: 'ce-stack' }, photo, keyValues([
    ['Ukuran Dibanding Motor', check.size_class.charAt(0) + check.size_class.slice(1).toLowerCase()],
    ['Dimensi', check.length_cm + ' × ' + check.width_cm + ' × ' + check.height_cm + ' cm (' + check.volumetric_kg + ' kg Volumetrik)'],
    ['Berat', check.weight_kg + ' kg'], ['Charge Ukuran/Berat', rupiah(check.charge_amount) + (Math.max(check.length_cm, check.width_cm, check.height_cm) >= 150 ? ' (Sisi ≥ 150 Cm: Tabel Panjang Sisi)' : '')],
  ])));
}

/** Photo from a public invoice link, opened in the shared preview popup on click. */
function publicPhoto(url: string): HTMLElement {
  return h('figure', { class: 'ce-doc' }, h('div', { class: 'ce-doc-frame' }, previewTrigger('Foto Barang Di Atas Motor', url, 'Foto Barang Di Atas Motor', h('img', { src: url, alt: 'Foto Barang Di Atas Motor', loading: 'lazy' }))), h('figcaption', null, 'Foto Barang Di Atas Motor'));
}

/** Every recipient's Validasi Barang of an Ed Send order, one card each; a single check keeps the plain title (Owner, 22 Okt 2026). */
export function itemCheckCards(checks: readonly ItemCheckView[] | null | undefined, single?: ItemCheckView | null): (HTMLElement | null)[] {
  const list = checks?.length ? checks : single ? [single] : [];
  return list.map((check, index) => itemCheckCard(check, list.length > 1 ? 'Validasi Barang — Penerima ' + ((check.recipient_index ?? index) + 1) : 'Validasi Barang'));
}

/** Rows for the recipients after the first on an Ed Send order (Penerima 2...), e.g. "Tujuan 2: Budi - Jalan Mawar (Babat)". */
export function extraDestinationRows(destination: { additional?: ExtraDestination[] | undefined } | null | undefined, word = 'Tujuan'): (readonly [string, string])[] {
  return (destination?.additional ?? []).map((place, index) => [word + ' ' + (index + 2), (place.recipient_name ? place.recipient_name + ' - ' : '') + place.address + (place.region_name ? ' (' + place.region_name + ')' : '')] as const);
}
