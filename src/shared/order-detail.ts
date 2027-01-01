/** Nama kolom detail order menurut layanan, sama di form dan detail order (Cak Ed, 1 Jan 2027). */
const LABELS: Readonly<Record<string, string>> = {
  ED_FOOD: 'Detail Pesanan', ED_SHOP: 'Detail Belanja', ED_SEND: 'Barang Yang Dikirim', ED_BIKE: 'Jumlah Penumpang', ED_CAR: 'Jumlah Penumpang', ED_RANDOM: 'Bantuan', ED_CASH: 'Transaksi',
};
export const orderDetailLabel = (code: string | null | undefined): string => LABELS[code ?? ''] ?? 'Detail Order';
/** Isi kolom itu; order Bike atau Car yang tidak mencatat jumlah berarti satu penumpang. */
export const orderDetailText = (code: string | null | undefined, description: string | null | undefined): string =>
  description?.trim() ? description : code === 'ED_BIKE' || code === 'ED_CAR' ? '1 penumpang' : '—';
/** Detail per tempat digabung menjadi satu teks order, berkelompok menurut nama tempatnya; satu tempat ditulis apa adanya. */
export function joinPlaceDetails(places: readonly { name: string; detail: string }[]): string {
  if (places.length < 2) return places[0]?.detail.trim() ?? '';
  return places.flatMap((place, index) => {
    const lines = place.detail.split('\n').map((line) => line.trim().replace(/^-\s*/, '')).filter(Boolean);
    return lines.length ? [(place.name.trim() || 'Tempat ' + (index + 1)) + ':', ...lines.map((line) => '- ' + line)] : [];
  }).join('\n');
}
