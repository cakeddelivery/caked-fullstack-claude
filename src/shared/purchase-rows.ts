/**
 * Mencari baris pembelian milik satu tempat (Cak Ed, 29 Des 2026: nominal outlet pertama muncul di outlet kedua). Dulu baris yang namanya
 * tidak cocok diambil menurut urutan di daftar, padahal urutan itu berubah setiap kali satu outlet disimpan. Kini hanya nama yang menentukan;
 * bila pemiliknya tidak pasti, kolomnya kosong dan driver mengisi sendiri.
 */
export type PurchasePlace = { outlet_name?: string | null | undefined; address: string };

/** Satu baris untuk seluruh pembelian, ditulis Order Manual yang hanya punya satu tempat: milik tempat pertama. */
export const WHOLE_ORDER_PURCHASE = 'Total pembelian';

const labelOf = (place: PurchasePlace): string => (place.outlet_name ? place.outlet_name + ' - ' + place.address : place.address);

export function purchaseForPlace<Row extends { name: string }>(rows: readonly Row[], places: readonly PurchasePlace[], word: string, index: number): Row | undefined {
  const place = places[index];
  if (!place) return undefined;
  const label = labelOf(place);
  const numbered = word + ' ' + (index + 1) + ' — ';
  const exact = rows.find((row) => row.name === numbered + label);
  if (exact) return exact;
  // Nomornya bisa bergeser setelah satu tempat dihapus: labelnya tetap menunjuk tempat ini selama tidak ada tempat lain yang sama.
  if (places.filter((other) => labelOf(other) === label).length === 1) {
    const moved = rows.filter((row) => /^\S+ \d+ — /.test(row.name) && row.name.replace(/^\S+ \d+ — /, '') === label);
    if (moved.length === 1) return moved[0];
  }
  // Yang diketik saat order dibuat memakai nama outlet saja. Dua cabang bernama sama tidak bisa dibedakan, kecuali semuanya punya baris.
  const bare = place.outlet_name || place.address;
  const sameName = places.flatMap((other, at) => ((other.outlet_name || other.address) === bare ? [at] : []));
  const typed = rows.filter((row) => row.name === bare);
  if (typed.length && typed.length === sameName.length) return typed[sameName.indexOf(index)];
  return index === 0 ? rows.find((row) => row.name === WHOLE_ORDER_PURCHASE) : undefined;
}
