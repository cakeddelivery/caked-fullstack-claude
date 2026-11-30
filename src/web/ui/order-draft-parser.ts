import { cleanOutletName } from './outlet-name.js';
import { draftWhatsapp, findDraftWhatsapp } from './whatsapp.js';
import { filterServiceDraft } from './order-service-schema.js';
/** Conservative synchronous draft: explicit template labels, never guessed places or amounts. */
export function localOrderDraft(text: string, activeService?: string): Record<string, string> {
  const result: Record<string, string> = {};
  const labels: Record<string, string> = {
    nama: 'customer_name', 'nama pelanggan': 'customer_name', wa: 'customer_whatsapp',
    'nama pengirim': 'customer_name', pengirim: 'customer_name', 'wa pengirim': 'customer_whatsapp', 'whatsapp pengirim': 'customer_whatsapp', 'nomor whatsapp pengirim': 'customer_whatsapp', 'nomor wa pengirim': 'customer_whatsapp', 'no whatsapp pengirim': 'customer_whatsapp', 'no wa pengirim': 'customer_whatsapp', 'wa pelanggan': 'customer_whatsapp',
    'nama penerima': 'recipient_name', 'penerima': 'recipient_name', 'wa penerima': 'recipient_whatsapp', 'whatsapp penerima': 'recipient_whatsapp', 'nomor whatsapp penerima': 'recipient_whatsapp', 'nomor wa penerima': 'recipient_whatsapp', 'no whatsapp penerima': 'recipient_whatsapp', 'no wa penerima': 'recipient_whatsapp', 'detail barang': 'item_description', 'barang': 'item_description', 'barang yg dikirim': 'item_description', 'barang yang dikirim': 'item_description', 'pesanan': 'item_description', 'belanja': 'item_description', 'detail paket': 'item_description', 'no wa': 'customer_whatsapp', 'nomor wa': 'customer_whatsapp', 'nomor whatsapp': 'customer_whatsapp', 'no whatsapp': 'customer_whatsapp',
    'alamat tujuan': 'destination_address', 'alamat pengantaran': 'destination_address', 'alamat antar': 'destination_address',
    'alamat jemput': 'pickup_address', 'alamat ambil': 'pickup_address', 'alamat pembelian': 'pickup_address', 'alamat tempat pembelian': 'pickup_address', 'alamat toko': 'pickup_address', 'alamat outlet': 'pickup_address',
    'nama resto': 'pickup_outlet_name', 'nama toko': 'pickup_outlet_name', 'nama outlet': 'pickup_outlet_name', 'nama tempat pembelian': 'pickup_outlet_name',
    layanan: 'service_code', 'jenis layanan': 'service_code', catatan: 'notes', 'catatan u/ driver': 'notes', 'catatan untuk driver': 'notes', 'ket khusus': 'notes', 'keterangan khusus': 'notes',
    'deskripsi barang': 'item_description', 'detail pesanan': 'item_description', 'region tujuan': 'destination_region', 'wilayah tujuan': 'destination_region',
    'region asal': 'origin_region', 'wilayah asal': 'origin_region', 'region jemput': 'origin_region',
    'metode pembayaran': 'payment_method', pembayaran: 'payment_method', 'cara bayar': 'payment_method',
    'tipe tarif': 'tariff_type', 'jenis tarif': 'tariff_type', rute: 'route',
    'jumlah barang': 'order_count', 'jumlah pesanan': 'order_count', 'jumlah item': 'order_count', 'jumlah penumpang': 'order_count', satuan: 'order_unit',
    parkir: 'parking_amount', 'biaya parkir': 'parking_amount', 'total pembelian': 'purchase_amount', 'harga pembelian': 'purchase_amount',
    // Cak Ed, 22 Nov 2026 (poin 17): the labels customers really type.
    'nama pemesan': 'customer_name', pemesan: 'customer_name', 'atas nama': 'customer_name', 'nama lengkap': 'customer_name',
    alamat: 'destination_address', 'alamat penerima': 'destination_address', 'alamat rumah': 'destination_address', 'alamat lengkap': 'destination_address', 'alamat pengirim': 'pickup_address',
    'catatan pesanan': 'notes', keterangan: 'notes', ket: 'notes', 'isi pesanan': 'item_description', 'menu': 'item_description', 'order': 'item_description',
  };
  // Any phone label (No. WA, No HP, Telp, WA/HP, Nomor WhatsApp Pemesan ...) is a WhatsApp number; the role word picks whose.
  const phoneLabel = (label: string): string | null => {
    const match = /^(?:no|nomor|nmr)?\s*(?:wa|whatsapp|hp|handphone|telp|telpon|telepon|tlp|kontak)(?:\s*\/\s*(?:wa|whatsapp|hp|telp|telepon))?(?:\s+(pelanggan|pemesan|pengirim|penerima))?$/.exec(label);
    if (!match) return null;
    return match[1] === 'penerima' ? 'recipient_whatsapp' : 'customer_whatsapp';
  };
  const ambiguous = new Set<string>();
  const put = (key: string, value: string): void => {
    if (!value) return;
    if (key === 'pickup_outlet_name') {
      // Cak Ed, 30 Nov 2026: a pasted chat line is not an outlet name; the phone number and the customer's instruction go to the notes.
      const cleaned = cleanOutletName(value);
      if (cleaned.removed.length) result['notes'] = [result['notes'], cleaned.removed.join(' ')].filter(Boolean).join('\n');
      value = cleaned.name;
      if (!value) return;
    }
    if (key === 'customer_whatsapp' || key === 'recipient_whatsapp') { const phone = draftWhatsapp(value); if (!phone) return; value = phone; }
    if ((key === 'notes' || key === 'item_description') && result[key]) { result[key] += '\n' + value; return; }
    if (key === 'service_code') {
      value = value.toUpperCase().replace(/[ -]/g, '_');
      if (!['ED_FOOD', 'ED_BIKE', 'ED_SEND', 'ED_SHOP', 'ED_CAR'].includes(value)) return;
    }
    if (key === 'payment_method') {
      const payment = value.toLowerCase().replace(/\s+/g, ' ').trim();
      value = /^(?:transfer|transfer bank|bank transfer|tf|bank_transfer)$/.test(payment) ? 'BANK_TRANSFER' : /^(?:tunai|cash|cod|tunai \(cod\)|cash_cod)$/.test(payment) ? 'CASH_COD' : '';
      if (!value) return;
    }
    if (key === 'delivery_fee_payer') {
      value = value.trim().toUpperCase();
      if (value !== 'SENDER' && value !== 'RECIPIENT') {
        value = value === 'PENGIRIM' ? 'SENDER' : value === 'PENERIMA' ? 'RECIPIENT' : '';
      }
      if (!value) return;
    }
    if (key === 'tariff_type') {
      value = value.toUpperCase().replace(/[\s-]+/g, '_');
      if (value !== 'LAMKOT' && value !== 'NO_LAMKOT') return;
    }
    if (key === 'route') {
      value = value.toUpperCase().replace(/[\s-]+/g, '_');
      if (!['BEDA_ARAH', 'SEARAH', 'SEJALAN'].includes(value)) return;
    }
    if (key === 'order_count' && (!/^\d{1,4}$/.test(value) || Number(value) < 1)) return;
    if (key === 'order_unit' && value.length > 60) return;
    if (key === 'parking_amount' || key === 'purchase_amount') {
      const amount = value.replace(/^rp\s*/i, '').trim();
      if (!/^(?:\d+|\d{1,3}(?:\.\d{3})+)$/.test(amount)) return;
      value = amount.replace(/\./g, '');
      if (Number(value) > (key === 'parking_amount' ? 50_000 : 100_000_000)) return;
    }
    if (key === 'customer_name' && value.length > 120) return;
    if (key.endsWith('address') && value.length > 500) return;
    if (result[key] && result[key] !== value) ambiguous.add(key);
    result[key] = value;
  };
  const lines = text.slice(0, 4000).split(/\r?\n/).map(line => line.replace(/\*/g, '').replace(/^\s*[•\-]\s*/, '').trim());
  const labeled = (line: string) => line.match(/^([^:]{1,100}):\s*(.*)$/);
  const labelOf = (raw: string): string => raw.toLowerCase().replace(/\([^)]*\)/g, '').replace(/\./g, '').replace(/\s+/g, ' ').trim();
  const SPECIAL_LABELS = new Set(['alamat dan nama tempat pembelian', 'nama penumpang', 'jam jemput', 'pembayaran ongkir']);
  const startsTemplateField = (line: string): boolean => {
    if (/^ED (FOOD|BIKE|SEND|SHOP|CAR)(?: REGULER)?$/i.test(line)) return true;
    const match = labeled(line);
    if (!match) return false;
    const label = labelOf(match[1]!);
    return Boolean(labels[label]) || SPECIAL_LABELS.has(label) || phoneLabel(label) !== null;
  };
  let sendContact: 'sender' | 'recipient' = 'sender';
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!;
    // Only this supported exact service heading, not an inference about tariff, charges or payment.
    const heading = /^ED (FOOD|BIKE|SEND|SHOP|CAR)(?: REGULER)?$/i.exec(line);
    if (heading) { put('service_code', `ED_${heading[1]!.toUpperCase()}`); continue; }
    const match = labeled(line);
    if (!match) continue;
    const label = labelOf(match[1]!);
    let value = match[2]!.trim();
    // "Nama :" with the answer on the next line (the customer pressed enter): the next line that is not a label is the value.
    if (!value && (labels[label] || SPECIAL_LABELS.has(label) || phoneLabel(label))) {
      let next = index + 1;
      while (next < lines.length && !lines[next]) next++;
      const candidate = lines[next];
      if (candidate && !startsTemplateField(candidate) && !labeled(candidate) && !/^[_—=-]{3,}$/.test(candidate)) { value = candidate; index = next; }
    }
    if (activeService === 'ED_SEND') {
      if (label === 'nama pengirim') sendContact = 'sender';
      if (label === 'nama penerima') sendContact = 'recipient';
      const phoneKey = phoneLabel(label);
      if (phoneKey && !/(pelanggan|pemesan|pengirim|penerima)$/.test(label)) {
        put(sendContact === 'recipient' ? 'recipient_whatsapp' : 'customer_whatsapp', value);
        continue;
      }
      if (label === 'pembayaran ongkir') {
        put('delivery_fee_payer', value);
        continue;
      }
    }
    if (label === 'jam jemput' && (activeService === 'ED_BIKE' || activeService === 'ED_CAR')) {
      if (value) put('notes', `Jam jemput: ${value}`);
      continue;
    }
    if (label === 'alamat dan nama tempat pembelian') {
      // A named outlet plus an explicit parenthesized location clue; do not invent a street.
      const combined = /^([^()]+?)(?:\s*\(([^()]+)\))?$/.exec(value);
      if (combined && (!combined[2] || /\b(?:depan(?:nya)?|belakang|samping|sebelah|dekat|seberang|jalan|jl\.?|gang|gg\.?)\b/i.test(combined[2])) && !/\b(?:jl\.?|jalan|alamat|no\.?\s*\d)\b/i.test(combined[1]!)) {
        put('pickup_outlet_name', combined[1]!.trim());
        if (combined[2]) put('pickup_address', combined[2].trim());
      }
      continue;
    }
    const key = label === 'nama penumpang' && (activeService === 'ED_BIKE' || activeService === 'ED_CAR') ? 'customer_name' : labels[label] ?? phoneLabel(label);
    if (!key) continue;
    if (key === 'notes' || key === 'item_description') {
      const block = value ? [value] : [];
      // The block runs until the next template label, so an item line with a colon ("Es teh : 2") stays in Detail Pesanan (Owner, 2 Nov 2026).
      while (index + 1 < lines.length && !startsTemplateField(lines[index + 1]!) && !/^[_—=-]{3,}$/.test(lines[index + 1]!)) {
        const next = lines[++index]!;
        if (next) block.push(next);
      }
      value = block.join('\n');
    }
    put(key, value);
  }
  // Clause boundaries are explicit verbs, not arbitrary periods (street numbers may contain no.).
  const prose = text.slice(0, 4000).replace(/\*/g, '').replace(/\s+/g, ' ').trim();
  if (activeService === 'ED_SEND') {
    for (const match of prose.matchAll(/\bongkir\s+(?:dibayar|ditanggung)\s+(?:oleh\s+)?(pengirim|penerima)\b/gi)) put('delivery_fee_payer', match[1]!);
  }
  const clauses = prose.split(/(?=\b(?:belikan|beli|antar(?:kan)?\s+ke|atas\s+nama)\b)/i);
  const clean = (value: string) => value.replace(/^[\s.,;]+|[\s.,;]+$/g, '').trim();
  const uncertain = (value: string) => /\b(?:atau|mungkin|kira-kira)\b|[?]/i.test(value);
  for (const raw of clauses) {
    const clause = clean(raw);
    const purchase = clause.match(/^(?:belikan|beli)\s+(.+?)\s+di\s+(.+)$/i);
    if (purchase && !uncertain(clause) && !/\b(?:dan|serta)\b|[,;]/i.test(purchase[1]!)) {
      const item = clean(purchase[1]!);
      const outlet = clean(purchase[2]!);
      if (outlet.length <= 160 && !/[;]|\b(?:lalu|kemudian)\b/i.test(outlet)) {
        put('pickup_outlet_name', outlet);
        const quantity = item.match(/^(.+?)\s+(\d{1,4})\s+(porsi|pcs|box|paket|karton|dokumen)\s*$/i);
        if (quantity && Number(quantity[2]) >= 1 && Number(quantity[2]) <= 999) {
          put('item_description', clean(quantity[1]!));
          put('order_count', quantity[2]!);
          put('order_unit', ({ porsi: 'Porsi', pcs: 'Pcs', box: 'Box', paket: 'Paket', karton: 'Karton', dokumen: 'Dokumen' } as Record<string, string>)[quantity[3]!.toLowerCase()]!);
        } else put('item_description', item);
      }
    }
    const destination = clause.match(/^antar(?:kan)?\s+ke\s+(?:alamat\s+)?(.+)$/i);
    if (destination && !uncertain(destination[1]!) && /^(?:jalan|jl\.?|jln\.?|gang|gg\.?|perumahan|perum|dusun|desa|kampung)\s+\S+/i.test(destination[1]!)) {
      const parts = clean(destination[1]!).split(/\s*,+\s*/).filter(Boolean);
      // Preserve street/RT segments; only explicit physical landmarks become existing notes.
      const landmark = parts.findIndex((part, index) => index > 0 && /^(?:rumah\b|pagar\b|patokan\b|sebelah\b|depan\b|belakang\b)/i.test(part));
      put('destination_address', parts.slice(0, landmark < 0 ? parts.length : landmark).join(', ').replace(/,\s*\d+\s*(?:orang|penumpang)\b.*$/i, '').trim());
      if (landmark >= 0) put('notes', parts.slice(landmark).join(', '));
    }
    const customer = clause.match(/^atas\s+nama\s+(.+)$/i);
    if (customer && !uncertain(customer[1]!)) {
      const named = clean(customer[1]!);
      const match = findDraftWhatsapp(named);
      const phone = match && match.end === named.length ? match : null;
      const name = phone ? named.slice(0, phone.index).trim() : named;
      if (name && !/\d/.test(name)) {
        put('customer_name', name);
        if (phone) put('customer_whatsapp', phone.phone);
      }
    }
  }
  // Explicit free-form contact roles must not fall back to the first phone in the draft.
  for (const role of ['pengirim', 'penerima'] as const) {
    const contact = new RegExp('\\b' + role + '\\s+([^,;\\n]+)', 'i').exec(text);
    if (!contact || contact[1]!.includes(':')) continue;
    const phone = findDraftWhatsapp(contact[1]!);
    if (!phone) continue;
    const prefix = role === 'penerima' ? 'recipient' : 'customer';
    const name = contact[1]!.slice(0, phone.index).replace(/\s+(?:wa|whatsapp)\s*$/i, '').trim();
    if (name && !/\d/.test(name)) put(prefix + '_name', name);
    put(prefix + '_whatsapp', draftWhatsapp(phone.phone) ?? phone.phone);
  }
  // A WhatsApp number written without any label still fills the customer's number when it is the only phone in the chat (poin 17).
  if (!result.customer_whatsapp && activeService !== 'ED_SEND') {
    const first = findDraftWhatsapp(text);
    if (first && !findDraftWhatsapp(text.slice(first.end))) put('customer_whatsapp', first.phone);
  }
  for (const key of ambiguous) delete result[key];
  if (result.item_description) {
    const quantities = result.item_description.split('\n').map(line => /(?:=|\bx)\s*(\d+)\s*$/i.exec(line)?.[1]);
    if (quantities.every(value => value && Number(value) > 0)) {
      const count = quantities.reduce((sum, value) => sum + Number(value), 0);
      if (Number.isSafeInteger(count) && count <= 100) result.order_count = String(count);
    }
  }
  // Classification is performed by the caller. Without an active form, preserve the
  // legacy draft vocabulary; never silently choose Food as a parsing schema.
  if (!activeService) return result;
  const destination = /\b(?:antar(?:kan)?|kirim|drop\s*off|dropoff)\s+ke\s+(.+?)(?=\s*,\s*\d+\s*(?:orang|penumpang)\b|\s*$)/i.exec(prose);
  const destinationFallback = /\b(?:ke|menuju)\s+(.+?)(?=\s*,\s*\d+\s*(?:orang|penumpang)\b|\s*$)/i.exec(prose);
  const explicitDestination = /alamat\s+tujuan\s*:\s*([^\n]+)/i.exec(prose);
  const explicitPickup = /alamat\s+(?:jemput|ambil)\s*:\s*([^\n]+)/i.exec(prose);
  if (!result.destination_address && (explicitDestination || destination || destinationFallback)) put('destination_address', clean((explicitDestination ?? destination ?? destinationFallback)![1]!).replace(/,\s*\d+\s*(?:orang|penumpang)\b.*$/i, '').trim());
  const pickup = /\b(?:ambil|jemput|pickup|pick\s*up)\b(?:\s+[^,!?\n]+?)?\s+(?:di|dari)\s+([^,!?\n]+?)(?=\s*,\s*(?:antar|kirim|drop)|\s*$)/i.exec(prose);
  const pickupFallback = /\b(?:dari|di)\s+([^,!?\n]+?)(?=\s*,\s*(?:antar|kirim|drop)|\s*$)/i.exec(prose);
  if (!result.pickup_address && (explicitPickup || pickup || pickupFallback) && activeService !== 'ED_FOOD' && activeService !== 'ED_SHOP') put('pickup_address', clean((explicitPickup ?? pickup ?? pickupFallback)![1]!));
  const passengers = /\b(\d{1,2})\s*(?:orang|penumpang)\b/i.exec(prose) ?? /(?:jumlah\s+)?penumpang\s*:\s*(\d{1,2})\b/i.exec(prose);
  if (passengers && (activeService === 'ED_BIKE' || activeService === 'ED_CAR')) {
    put('order_count', passengers[1]!); put('order_unit', 'Penumpang');
  }
  if (activeService === 'ED_SEND') {
    const packageText = /\b(?:ambil|kirim|antar)\s+(.+?)\s+(?:di|dari)\s+/i.exec(prose);
    if (packageText && !result.item_description) {
      const packageValue = clean(packageText[1]!);
      const quantity = /^(.*?)(?:\s+(\d{1,4}))$/i.exec(packageValue);
      put('item_description', clean(quantity?.[1] ?? packageValue));
      if (quantity) put('order_count', quantity[2]!);
      if (quantity && !result.order_unit) put('order_unit', 'Pcs');
    }
  }
  if (activeService === 'ED_FOOD' || activeService === 'ED_SHOP') {
    const purchase = /\b(?:order|pesan|beli|belanja|belikan)\s+(.+?)\s+(?:di|dari)\s+([^,!?\n]+?)(?=\s*,\s*(?:antar|kirim)|\s*$)/i.exec(prose);
    if (purchase) {
      const quantity = /^(.*?)(?:\s+(\d{1,4})\s+(porsi|pcs|box|paket|karton))$/i.exec(clean(purchase[1]!));
      put('pickup_outlet_name', clean(purchase[2]!));
      put('item_description', clean(quantity?.[1] ?? purchase[1]!));
      if (quantity) { put('order_count', quantity[2]!); put('order_unit', ({ porsi: 'Porsi', pcs: 'Pcs', box: 'Box', paket: 'Paket', karton: 'Karton' } as Record<string, string>)[quantity[3]!.toLowerCase()]!); }
    }
  }
  result.service_code = activeService;
  return filterServiceDraft(result, activeService);
}

/** AI may supplement explicit local fields, never rewrite them. DraftGuard still protects user edits/clears. */
export function missingDraftFields(explicit: Record<string, string>, suggestions: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(suggestions).filter(([key]) => !explicit[key]));
}

/** Form control names and draft keys must share one vocabulary, including intentional clears. */
export function canonicalDraftField(name: string): string {
  return ({ 'destination.address': 'destination_address', 'destination.region': 'destination_region', 'destination.region_name': 'destination_region', 'stop1.outlet': 'pickup_outlet_name', 'stop1.address': 'pickup_address', 'stop1.region': 'origin_region', 'stop1.purchase': 'purchase_amount', parking: 'parking_amount' } as Record<string, string>)[name] ?? name;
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
