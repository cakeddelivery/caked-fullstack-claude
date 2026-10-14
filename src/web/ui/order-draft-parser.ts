/** Conservative synchronous draft: only explicit labels, never guessed places, amounts or contacts. */
export function localOrderDraft(text: string): Record<string, string> {
  const result: Record<string, string> = {};
  const labels: Record<string, string> = { nama: 'customer_name', 'nama pelanggan': 'customer_name', wa: 'customer_whatsapp', 'no wa': 'customer_whatsapp', 'nomor whatsapp': 'customer_whatsapp', 'no whatsapp': 'customer_whatsapp', 'alamat tujuan': 'destination_address', 'alamat pengantaran': 'destination_address', 'alamat jemput': 'pickup_address', 'alamat toko': 'pickup_address', 'alamat outlet': 'pickup_address', 'nama resto': 'pickup_outlet_name', 'nama toko': 'pickup_outlet_name', 'nama outlet': 'pickup_outlet_name', layanan: 'service_code', 'jenis layanan': 'service_code', catatan: 'notes', 'deskripsi barang': 'item_description', 'region tujuan': 'destination_region' };
  const ambiguous = new Set<string>();
  for (const line of text.slice(0, 4000).split(/\r?\n/)) {
    const match = line.replace(/\*/g, '').match(/^\s*([^:]{1,40}):\s*(.{1,1000})\s*$/);
    if (!match) continue;
    const key = labels[match[1]!.trim().toLowerCase()]; if (!key) continue;
    let value = match[2]!.trim();
    if (key === 'customer_whatsapp' && !/^(?:\+?62|0)8\d{7,12}$/.test(value)) continue;
    if (key === 'service_code') { value = value.toUpperCase().replace(/[ -]/g, '_'); if (!['ED_FOOD', 'ED_BIKE', 'ED_SEND', 'ED_SHOP', 'ED_CAR'].includes(value)) continue; }
    if (key === 'customer_name' && value.length > 120) continue;
    if (key.endsWith('address') && value.length > 500) continue;
    if (result[key] && result[key] !== value) ambiguous.add(key);
    result[key] = value;
  }
  for (const key of ambiguous) delete result[key];
  return result;
}

/** Edits are sticky for the lifetime of the form, including intentional clears. */
export class DraftGuard {
  private generation = 0;
  private stopped = false;
  private edited = new Set<string>();
  edit(field: string): void { this.edited.add(field); }
  begin(): number { return ++this.generation; }
  accept(generation: number, field: string): boolean { return !this.stopped && generation === this.generation && !this.edited.has(field); }
  stop(): void { this.stopped = true; this.generation++; }
}
