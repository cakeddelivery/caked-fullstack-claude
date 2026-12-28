/**
 * The places of an invoice, worded per service (Cak Ed, 28 Des 2026): Food names every outlet and Shop every store, Send has Pengirim and
 * Penerima, rides have Titik Jemput and Tujuan, Ed-Random and Tarik/Setor only the address served. Phone numbers are never part of it.
 */
export type InvoicePlace = { label: string; name: string | null; address: string; destination: boolean };
type Pickup = { address: string; outlet_name?: string | null | undefined; merchant_name?: string | null | undefined; service_code?: string | null | undefined };
type Destination = { address: string; recipient_name?: string | null | undefined };
export type InvoicePlacesInput = {
  service_code?: string | null | undefined;
  pickup: Pickup & { additional?: readonly Pickup[] | undefined };
  destination: Destination & { additional?: readonly Destination[] | undefined };
};

const PICKUP_WORD: Record<string, string> = { ED_FOOD: 'Outlet', ED_SHOP: 'Toko', ED_SEND: 'Pengirim', ED_BIKE: 'Titik Jemput', ED_CAR: 'Titik Jemput' };

function place(label: string, name: string | null | undefined, address: string, destination: boolean): InvoicePlace {
  // A name typed as the whole address is shown once.
  return name && name.trim() !== address.trim() && address.trim() ? { label, name, address, destination } : { label, name: null, address: address.trim() ? address : (name ?? ''), destination };
}
const numbered = (word: string, index: number, total: number): string => (total > 1 ? word + ' ' + (index + 1) : word);

export function invoicePlaces({ service_code: code, pickup, destination }: InvoicePlacesInput): InvoicePlace[] {
  const destinations = [destination, ...(destination.additional ?? [])];
  let rows: InvoicePlace[];
  if (code === 'ED_RANDOM' || code === 'ED_CASH') {
    rows = [place(code === 'ED_RANDOM' ? 'Lokasi Bantuan' : 'Alamat Pelanggan', null, destination.address, true)];
  } else {
    const pickups = [pickup, ...(pickup.additional ?? [])];
    const destinationWord = code === 'ED_SEND' ? 'Penerima' : code === 'ED_FOOD' || code === 'ED_SHOP' ? 'Antar Ke' : 'Tujuan';
    rows = [
      ...pickups.map((from, index) => place(numbered(PICKUP_WORD[from.service_code ?? code ?? ''] ?? 'Jemput', index, pickups.length), from.outlet_name ?? from.merchant_name, from.address, false)),
      ...destinations.map((to, index) => place(numbered(destinationWord, index, destinations.length), to.recipient_name, to.address, true)),
    ];
  }
  return rows.filter((row) => row.address);
}
