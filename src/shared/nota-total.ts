/**
 * Membaca total belanja dari teks hasil OCR sebuah nota (Cak Ed, 28 Des 2026). Aturannya sengaja hati-hati: yang dicari total yang
 * harus dibayar pembeli, bukan tunai, kembalian, atau subtotal, dan bila ragu hasilnya kosong supaya driver mengetik sendiri.
 */
export type NotaLine = {
  text: string;
  /** Keyakinan OCR per kata (0-100); dipakai hanya untuk kata yang berisi angka. */
  words?: { text: string; confidence: number }[];
};

export const NOTA_TOTAL_MIN = 500;
export const NOTA_TOTAL_MAX = 100_000_000;
/** Angka yang dibaca OCR di bawah keyakinan ini tidak dipakai, kecuali dikuatkan hitungan tunai dikurangi kembalian. */
const MIN_CONFIDENCE = 60;

// "25.000", "25,000", "1.250.000", "25000", dengan akhiran ",00" atau ",-". Huruf atau angka yang menempel berarti salah baca.
const MONEY = /(?<![\p{L}\d.,:/-])(?:rp\.?\s*)?(\d{1,3}(?:[.,]\s?\d{3})+|\d{3,7})(?:[.,]00|[.,]?-)?(?![\p{L}\d:/]|[.,]\d|-\d)/giu;

type Kind = 'GRAND' | 'PAY' | 'TOTAL' | 'CASH' | 'CHANGE' | 'SUBTOTAL' | 'ADJUST' | 'COUNT' | 'OTHER';

/** Urutan penting: "total diskon" adalah potongan, "total item" adalah jumlah barang, dan "total bayar" bukan tunai. */
function kindOf(label: string): Kind {
  if (/kemb[ae]li|k[ea]mbalian|change|susuk/.test(label)) return 'CHANGE';
  if (/sub\s*-?\s*t[o0]ta[l1i]/.test(label)) return 'SUBTOTAL';
  if (/dis[ck]|potongan|hemat|voucher|promo|ppn|pajak|pb\s?1|\btax\b|service|layanan|pembulatan|ongkir|ongkos|delivery|admin/.test(label)) return 'ADJUST';
  if (/(t[o0]ta[l1i]|jumlah|jml)\s*(item|qty|barang|pcs|porsi|produk)|\bqty\b|\bitem\b|\bpoin|\bpoint|parkir|\bdp\b|uang muka|\bsisa\b|hutang|kurang/.test(label)) return 'COUNT';
  if (/gr[ae]nd\s*t[o0]ta[l1i]|t[o0]ta[l1i]\s*(belanja|tagihan|pembelian|harga|akhir|pesanan|order|transaksi)|harus\s*(di)?\s*bayar/.test(label)) return 'GRAND';
  if (/(t[o0]ta[l1i]|jumlah|jml)\s*(pem)?(di)?bayar(an)?/.test(label)) return 'PAY';
  if (/tunai|\bcash\b|bayar|uang|debit|kredit|transfer|qris/.test(label)) return 'CASH';
  if (/t[o0]ta[l1i]|\bttl\b|tagihan|\bjumlah\b|\bjml\b/.test(label)) return 'TOTAL';
  return 'OTHER';
}

type Amount = { value: number; confidence: number };

function amountIn(line: NotaLine): (Amount & { label: string }) | null {
  const matches = [...line.text.matchAll(MONEY)];
  const last = matches.at(-1);
  if (!last) return null;
  // "1 250.000": angka depan yang terpisah berarti jutaannya hilang, jadi ragu.
  if (/\d\s*[.,]?\s*(?:rp\.?\s*)?$/i.test(line.text.slice(0, last.index))) return null;
  const digits = last[1]!.replace(/\D/g, '');
  // Nomor telepon dan kode diawali nol; uang tidak.
  if (digits.startsWith('0')) return null;
  const value = Number(digits);
  if (value < NOTA_TOTAL_MIN || value > NOTA_TOTAL_MAX) return null;
  // Sesudah angka total hanya boleh tanda baca: angka yang diikuti tulisan lain bukan kolom nominal.
  if (/[\p{L}\d]/u.test(line.text.slice(last.index + last[0].length))) return null;
  const tail = digits.slice(-3);
  const numeric = (line.words ?? []).filter((word) => word.text.replace(/\D/g, '').includes(tail));
  return { value, confidence: numeric.length ? Math.min(...numeric.map((word) => word.confidence)) : 100, label: line.text.slice(0, last.index) };
}

export function extractNotaTotal(lines: readonly NotaLine[]): number | null {
  const found: (Amount & { kind: Kind; at: number })[] = [];
  let waiting: { kind: Kind; at: number } | null = null;
  lines.forEach((line, at) => {
    const text = line.text.trim();
    if (!text) return;
    const amount = amountIn(line);
    const label = (amount ? amount.label : text).toLowerCase().replace(/[^\p{L}\d ]+/gu, ' ').replace(/\s+/g, ' ').trim();
    let kind = kindOf(label);
    // Dua kolom kadang terbaca dua baris: "TOTAL" lalu "Rp 45.000" sendirian di bawahnya.
    if (amount && waiting && /^(rp)?$/.test(label)) kind = waiting.kind;
    if (amount) { found.push({ kind, at, value: amount.value, confidence: amount.confidence }); waiting = null; return; }
    waiting = kind === 'OTHER' ? null : { kind, at };
  });

  const of = (...kinds: Kind[]) => found.filter((entry) => kinds.includes(entry.kind));
  const cash = of('CASH').at(-1);
  const change = of('CHANGE').at(-1);
  const paid = cash && change && cash.value > change.value ? cash.value - change.value : null;
  const totals = of('GRAND', 'PAY', 'TOTAL');
  if (!totals.length) return null;
  // Tunai dikurangi kembalian adalah saksi terkuat: bila ada, total harus sama dengannya.
  if (paid !== null) return totals.some((entry) => entry.value === paid) ? paid : null;

  const best = of('GRAND').length ? of('GRAND') : of('PAY').length ? of('PAY') : of('TOTAL');
  if (new Set(best.map((entry) => entry.value)).size !== 1) return null;
  const chosen = best.at(-1)!;
  if (chosen.confidence < MIN_CONFIDENCE) return null;
  // "Total Bayar" yang berbeda dari "Total" bisa berarti uang yang diserahkan.
  if (chosen.kind === 'PAY' && of('TOTAL').some((entry) => entry.value !== chosen.value) && !of('ADJUST').length) return null;
  // Potongan atau pajak yang tertulis sesudah total berarti angka itu belum angka akhir.
  if (of('ADJUST').some((entry) => entry.at > chosen.at)) return null;
  // Total tidak mungkin lebih kecil dari subtotalnya, kecuali ada potongan.
  if (of('SUBTOTAL').some((entry) => entry.value > chosen.value) && !of('ADJUST').length) return null;
  if (cash && cash.value < chosen.value) return null;
  // Salah baca satu digit sering membuat total jauh di atas rinciannya ("74.800" terbaca "714.800"): pajak tidak pernah separuh harga.
  const items = of('OTHER');
  if (of('SUBTOTAL').some((entry) => chosen.value > entry.value * 1.5)) return null;
  if (items.length >= 2 && chosen.value > items.reduce((sum, entry) => sum + entry.value, 0) * 1.5) return null;
  return chosen.value;
}

/** Angka yang sudah diketik driver tidak ditimpa diam-diam: hanya isian kosong, atau isian dari nota sebelumnya, yang diganti. */
export function notaFill(current: string, filledByNota: string, total: number): 'FILL' | 'SAME' | 'SUGGEST' {
  if (Number(current) === total) return 'SAME';
  return !Number(current) || current === filledByNota ? 'FILL' : 'SUGGEST';
}
