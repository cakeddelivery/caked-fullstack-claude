/** Conservative synchronous draft: explicit template labels, never guessed places or amounts. */
export function localOrderDraft(text: string): Record<string, string> {
  const result: Record<string, string> = {};
  const labels: Record<string, string> = {
    nama: 'customer_name', 'nama pelanggan': 'customer_name', wa: 'customer_whatsapp', 'no wa': 'customer_whatsapp', 'nomor wa': 'customer_whatsapp', 'nomor whatsapp': 'customer_whatsapp', 'no whatsapp': 'customer_whatsapp',
    'alamat tujuan': 'destination_address', 'alamat pengantaran': 'destination_address', 'alamat antar': 'destination_address',
    'alamat jemput': 'pickup_address', 'alamat ambil': 'pickup_address', 'alamat pembelian': 'pickup_address', 'alamat tempat pembelian': 'pickup_address', 'alamat toko': 'pickup_address', 'alamat outlet': 'pickup_address',
    'nama resto': 'pickup_outlet_name', 'nama toko': 'pickup_outlet_name', 'nama outlet': 'pickup_outlet_name', 'nama tempat pembelian': 'pickup_outlet_name',
    layanan: 'service_code', 'jenis layanan': 'service_code', catatan: 'notes', 'ket khusus': 'notes', 'keterangan khusus': 'notes',
    'deskripsi barang': 'item_description', 'detail pesanan': 'item_description', 'region tujuan': 'destination_region',
  };
  const ambiguous = new Set<string>();
  const put = (key: string, value: string): void => {
    if (!value) return;
    if (key === 'customer_whatsapp' && !/^(?:\+?62|0)8\d{7,12}$/.test(value)) return;
    if (key === 'service_code') {
      value = value.toUpperCase().replace(/[ -]/g, '_');
      if (!['ED_FOOD', 'ED_BIKE', 'ED_SEND', 'ED_SHOP', 'ED_CAR'].includes(value)) return;
    }
    if (key === 'customer_name' && value.length > 120) return;
    if (key.endsWith('address') && value.length > 500) return;
    if (result[key] && result[key] !== value) ambiguous.add(key);
    result[key] = value;
  };
  const lines = text.slice(0, 4000).split(/\r?\n/).map(line => line.replace(/\*/g, '').replace(/^\s*[•\-]\s*/, '').trim());
  const labeled = (line: string) => line.match(/^([^:]{1,100}):\s*(.*)$/);
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!;
    // Only this supported exact service heading, not an inference about tariff, charges or payment.
    const heading = /^ED (FOOD|BIKE|SEND|SHOP|CAR)(?: REGULER)?$/i.exec(line);
    if (heading) { put('service_code', `ED_${heading[1]!.toUpperCase()}`); continue; }
    const match = labeled(line);
    if (!match) continue;
    const label = match[1]!.toLowerCase().replace(/\([^)]*\)/g, '').replace(/\./g, '').replace(/\s+/g, ' ').trim();
    let value = match[2]!.trim();
    if (label === 'alamat dan nama tempat pembelian') {
      // A named outlet plus an explicit parenthesized location clue; do not invent a street.
      const combined = /^([^()]+?)(?:\s*\(([^()]+)\))?$/.exec(value);
      if (combined && (!combined[2] || /\b(?:depan(?:nya)?|belakang|samping|sebelah|dekat|seberang|jalan|jl\.?|gang|gg\.?)\b/i.test(combined[2])) && !/\b(?:jl\.?|jalan|alamat|no\.?\s*\d)\b/i.test(combined[1]!)) {
        put('pickup_outlet_name', combined[1]!.trim());
        if (combined[2]) put('pickup_address', combined[2].trim());
      }
      continue;
    }
    const key = labels[label];
    if (!key) continue;
    if (key === 'notes' || key === 'item_description') {
      const block = value ? [value] : [];
      while (index + 1 < lines.length && !labeled(lines[index + 1]!) && !/^[_—=-]{3,}$/.test(lines[index + 1]!)) {
        const next = lines[++index]!;
        if (next) block.push(next);
      }
      value = block.join('\n');
    }
    put(key, value);
  }
  for (const key of ambiguous) delete result[key];
  if (result.item_description) {
    const quantities = result.item_description.split('\n').map(line => /(?:=|\bx)\s*(\d+)\s*$/i.exec(line)?.[1]);
    if (quantities.every(value => value && Number(value) > 0)) {
      const count = quantities.reduce((sum, value) => sum + Number(value), 0);
      if (Number.isSafeInteger(count) && count <= 100) result.order_count = String(count);
    }
  }
  return result;
}

/** Form control names and draft keys must share one vocabulary, including intentional clears. */
export function canonicalDraftField(name: string): string {
  return ({ 'destination.address': 'destination_address', 'destination.region': 'destination_region', 'destination.region_name': 'destination_region', 'stop1.outlet': 'pickup_outlet_name', 'stop1.address': 'pickup_address', 'stop1.region': 'origin_region' } as Record<string, string>)[name] ?? name;
}

/** Edits are sticky for the lifetime of the form, including intentional clears. */
export class DraftGuard {
  private generation = 0;
  private stopped = false;
  private edited = new Set<string>();
  edit(field: string): void { this.edited.add(canonicalDraftField(field)); }
  begin(): number { return ++this.generation; }
  accept(generation: number, field: string): boolean { return !this.stopped && generation === this.generation && !this.edited.has(canonicalDraftField(field)); }
  protected(field: string): boolean { return this.edited.has(canonicalDraftField(field)); }
  stop(): void { this.stopped = true; this.generation++; }
}
