/**
 * Menganalisa teks hasil OCR sebuah nota (Cak Ed, 28 Des 2026): total belanja, jumlah porsi atau barang, dan banyaknya jenis item.
 * Aturannya sengaja hati-hati: yang diambil total yang harus dibayar pembeli, bukan harga satu item, tunai, kembalian, atau subtotal.
 * Jumlah hanya diisi bila rincian item cocok dengan total, karena jumlah ikut menentukan charge. Bila ragu hasilnya kosong supaya
 * driver mengetik sendiri.
 */
export type NotaLine = {
  text: string;
  /** Keyakinan OCR per kata (0-100); dipakai hanya untuk kata yang berisi angka. */
  words?: { text: string; confidence: number }[];
};

export const NOTA_TOTAL_MIN = 500;
export const NOTA_TOTAL_MAX = 100_000_000;
/** Angka yang dibaca OCR di bawah keyakinan ini tidak dipakai, kecuali dikuatkan penjumlahan item atau tunai dikurangi kembalian. */
const MIN_CONFIDENCE = 60;
const QUANTITY_MAX = 999;
/** Jumlah hanya satu-dua angka dan ikut menentukan charge, jadi batas keyakinannya lebih ketat daripada total. */
const MIN_COUNT_CONFIDENCE = 70;

export type NotaResult = {
  /** Total yang dibayar pembeli. */
  total: number | null;
  /** Jumlah porsi atau barang: penjumlahan jumlah semua item. */
  quantity: number | null;
  /** Banyaknya jenis item (baris item). */
  items: number | null;
};
export const NOTA_UNREAD: NotaResult = { total: null, quantity: null, items: null };

// "25.000", "25,000", "1.250.000", "25000", dengan akhiran ",00" atau ",-". Huruf atau angka yang menempel berarti salah baca.
const MONEY = /(?<![\p{L}\d.,:/-])(?:rp\.?\s*)?(\d{1,3}(?:[.,]\s?\d{3})+|\d{3,7})(?:[.,]00|[.,]?-)?(?![\p{L}\d:/]|[.,]\d|-\d)/giu;

type Kind = 'GRAND' | 'PAY' | 'TOTAL' | 'CASH' | 'CHANGE' | 'SUBTOTAL' | 'ADJUST' | 'COUNT' | 'HEADER' | 'OTHER';

/** Urutan penting: "total diskon" adalah potongan, "total item" adalah jumlah barang, dan "total bayar" bukan tunai. */
function kindOf(label: string): Kind {
  if (/kemb[ae]li|k[ea]mbalian|change|susuk/.test(label)) return 'CHANGE';
  if (/sub\s*-?\s*t[o0]ta[l1i]/.test(label)) return 'SUBTOTAL';
  // Nama menu, bukan potongan harga.
  if (/\bpaket\b/.test(label) && !/dis[ck]|potongan|voucher|ongk/.test(label)) return 'OTHER';
  if (/dis[ck]|potongan|hemat|voucher|promo|ppn|pajak|pb\s?1|\btax\b|service|layanan|pembulatan|ongkir|ongkos|delivery|admin/.test(label)) return 'ADJUST';
  if (/(t[o0]ta[l1i]|jumlah|jml)\s*(item|qty|barang|pcs|porsi|produk)|\bqty\b|\bitem\b|\bpoin|\bpoint|parkir|\bdp\b|uang muka|\bsisa\b|hutang|kurang/.test(label)) return 'COUNT';
  if (/gr[ae]nd\s*t[o0]ta[l1i]|t[o0]ta[l1i]\s*(belanja|tagihan|pembelian|harga|akhir|pesanan|order|transaksi)|harus\s*(di)?\s*bayar/.test(label)) return 'GRAND';
  if (/(t[o0]ta[l1i]|jumlah|jml)\s*(pem)?(di)?bayar(an)?/.test(label)) return 'PAY';
  if (/tunai|\bcash\b|bayar|uang|debit|kredit|transfer|qris/.test(label)) return 'CASH';
  if (/t[o0]ta[l1i]|\bttl\b|tagihan|\bjumlah\b|\bjml\b/.test(label)) return 'TOTAL';
  // Kepala nota: alamat, nomor, tanggal. Angkanya bukan harga barang.
  if (/\b(te?lp|hp|wa|no|nota|kasir|meja|antrian|alamat|jl|jln|jalan|tgl|tanggal|struk|invoice|npwp)\b/.test(label)) return 'HEADER';
  if (/\b\d{1,2}\s*(jan|feb|mar|apr|mei|jun|jul|agu|agt|ags|sep|okt|nov|des)[a-z]*\b/.test(label)) return 'HEADER';
  return 'OTHER';
}

type Amount = {
  value: number; confidence: number; label: string;
  words: NonNullable<NotaLine['words']>;
  /** Ada angka lain menempel di depan: bisa jadi kolom jumlah, bisa jadi jutaan yang terpisah ("1 250.000"). */
  split: boolean;
  /** Pemisah itu lebar, seperti antar kolom. */
  column: boolean;
};

function amountIn(line: NotaLine): Amount | null {
  const matches = [...line.text.matchAll(MONEY)];
  const last = matches.at(-1);
  if (!last) return null;
  const before = line.text.slice(0, last.index);
  const digits = last[1]!.replace(/\D/g, '');
  // Nomor telepon dan kode diawali nol; uang tidak.
  if (digits.startsWith('0')) return null;
  const value = Number(digits);
  if (value < NOTA_TOTAL_MIN || value > NOTA_TOTAL_MAX) return null;
  // Sesudah angka total hanya boleh tanda baca: angka yang diikuti tulisan lain bukan kolom nominal.
  if (/[\p{L}\d]/u.test(line.text.slice(last.index + last[0].length))) return null;
  const tail = digits.slice(-3);
  const numeric = (line.words ?? []).filter((word) => word.text.replace(/\D/g, '').includes(tail));
  const split = /\d\s*[.,]?\s*(?:rp\.?\s*)?$/i.test(before);
  // Kelompok depan 1-2 angka ("30.000") tidak mungkin sambungan dari jutaan yang terpisah.
  const column = /\s{2,}(?:rp\.?\s*)?$/i.test(before) || /^\d{1,2}[.,]/.test(last[1]!);
  return { value, confidence: numeric.length ? Math.min(...numeric.map((word) => word.confidence)) : 100, label: before, words: line.words ?? [], split, column };
}

const MEASURE = /^\s?(kg|gr|gram|g|ons|ltr|liter|l|ml|cl|cm|mm|m|inch|watt|w|v)(?![\p{L}])/iu;
const COUNT_WORD = '(?:pcs|pc|porsi|bks|bungkus|bh|buah|cup|gls|gelas|ktk|kotak|btl|botol)';

/** Jumlah pada satu baris item, atau null bila tidak jelas. `label` adalah tulisan di depan harga baris itu. */
function quantityOf(label: string, amount: number, words: NonNullable<NotaLine['words']>): number | null {
  // Tanpa bukti perkalian, angka jumlah yang diragukan OCR tidak dipakai ("1" pernah terbaca "4").
  const sure = (value: number | null): number | null =>
    value && !words.some((word) => word.text.replace(/[x×]/gi, '') === String(value) && word.confidence < MIN_COUNT_CONFIDENCE) ? value : null;
  const text = label.replace(/rp\.?/gi, ' ');
  const prices: number[] = [];
  const counts: number[] = [];
  for (const match of text.matchAll(/\d{1,3}(?:[.,]\d{3})+|\d+/g)) {
    const after = text.slice(match.index + match[0].length);
    if (MEASURE.test(after) || /^\s?%/.test(after)) continue;
    const value = Number(match[0].replace(/\D/g, ''));
    if (value >= 100) prices.push(value);
    else if (value >= 1) counts.push(value);
  }
  // Paling kuat: jumlah dikali harga satuan sama dengan harga baris.
  const proven = counts.find((count) => prices.some((price) => price * count === amount));
  if (proven) return proven;
  // Ada harga satuan tetapi hitungannya tidak cocok: salah satu angka salah baca.
  if (/[x×*@]\s*\d{1,3}[.,]\d{3}|\d{1,3}[.,]\d{3}\s*[x×*]/i.test(text)) return null;
  const marked = /(?:^|\s)(\d{1,3})\s*[x×](?=\s|\p{L})/iu.exec(text) ?? /(?:^|\s)[x×]\s*(\d{1,3})\s*$/i.exec(text);
  if (marked) return sure(Number(marked[1]));
  const leading = /^\W*(\d{1,2})\s+(?=\p{L})/u.exec(text);
  // Di belakang nama, angka baru dianggap jumlah bila berdiri sebagai kolom sendiri atau diikuti satuan hitung ("Rokok 16" bukan 16).
  const trailing = new RegExp('(?:\\s{2,}(\\d{1,2})(?:\\s*' + COUNT_WORD + ')?|\\s(\\d{1,2})\\s*' + COUNT_WORD + ')\\s*$', 'i').exec(text);
  const first = leading && !MEASURE.test(text.slice(leading[0].length - 1)) ? Number(leading[1]) : null;
  const final = trailing ? Number(trailing[1] ?? trailing[2]) : null;
  if (first && final && first !== final) return null;
  return sure(first || final);
}

export type NotaItem = { amount: number; quantity: number | null };

/** Total yang berlawanan dengan rincian item: biasanya salah baca, atau harga satu item yang terambil. */
export function totalContradictsItems(total: number, items: readonly NotaItem[], explained: boolean): boolean {
  if (items.length < 2) return false;
  const sum = items.reduce((value, item) => value + item.amount, 0);
  // Lebih kecil dari jumlah item hanya masuk akal bila ada potongan. Jauh di atasnya: pajak tidak pernah separuh harga.
  return (sum > total && !explained) || total > sum * 1.5;
}

/** Jumlah dan jenis item hanya dipakai bila harga item-itemnya pas dengan total atau subtotal: tidak ada baris yang terlewat. */
export function countItems(items: readonly NotaItem[], targets: readonly number[]): { quantity: number | null; items: number | null } {
  const sum = items.reduce((value, item) => value + item.amount, 0);
  if (!items.length || !targets.includes(sum)) return { quantity: null, items: null };
  const quantities = items.map((item) => item.quantity);
  const known = quantities.every((value): value is number => value !== null && value >= 1);
  const quantity = known ? quantities.reduce<number>((value, next) => value + next!, 0) : null;
  return { quantity: quantity !== null && quantity <= QUANTITY_MAX ? quantity : null, items: items.length };
}

type Entry = Amount & { kind: Kind; at: number };

export function readNotaLines(lines: readonly NotaLine[]): NotaResult {
  const found: Entry[] = [];
  const adjusted: number[] = [];
  let declared: { value: number; pieces: boolean } | null = null;
  let waiting: { kind: Kind; at: number } | null = null;
  lines.forEach((line, at) => {
    const text = line.text.trim();
    if (!text) return;
    const amount = amountIn({ ...line, text });
    const label = (amount ? amount.label : text).toLowerCase().replace(/[^\p{L}\d ]+/gu, ' ').replace(/\s+/g, ' ').trim();
    let kind = kindOf(label);
    // Potongan sering ditulis minus ("-6.000") sehingga tidak terbaca sebagai nominal, tetapi tetap harus diketahui.
    if (kind === 'ADJUST' && (amount || /\d{3}/.test(text))) adjusted.push(at);
    const counted = /(?:total|jumlah|jml)\s*(item|qty|barang|pcs|porsi|produk)\D{0,8}?(\d{1,3})(?![\d.,])/i.exec(text);
    if (counted) declared = { value: Number(counted[2]), pieces: counted[1]!.toLowerCase() !== 'item' };
    // Dua kolom kadang terbaca dua baris: "TOTAL" lalu "Rp 45.000" sendirian di bawahnya.
    if (amount && waiting && /^(rp)?$/.test(label)) kind = waiting.kind;
    if (amount) { found.push({ ...amount, kind, at }); waiting = null; return; }
    waiting = kind === 'OTHER' || kind === 'HEADER' ? null : { kind, at };
  });

  const of = (...kinds: Kind[]) => found.filter((entry) => kinds.includes(entry.kind));
  const cash = of('CASH').at(-1);
  const change = of('CHANGE').at(-1);
  const paid = cash && change && cash.value > change.value ? cash.value - change.value : null;
  const totals = of('GRAND', 'PAY', 'TOTAL');
  const subtotals = of('SUBTOTAL').map((entry) => entry.value);

  // Baris item: harga tanpa kata kunci, sebelum bagian total.
  const summaryAt = Math.min(...of('GRAND', 'PAY', 'TOTAL', 'SUBTOTAL', 'CASH').map((entry) => entry.at), lines.length);
  let rows = of('OTHER').filter((entry) => entry.at < summaryAt && (!entry.split || entry.column));
  // Nota tulis tangan sering menutup dengan angka polos di bawah garis.
  const last = found.at(-1);
  const bare = !totals.length && last && last.kind === 'OTHER' && /^[\W_]*(rp)?[\W_]*$/i.test(last.label) ? last : null;
  if (bare) rows = rows.filter((entry) => entry !== bare);
  const itemSum = rows.reduce((sum, entry) => sum + entry.value, 0);
  const items: NotaItem[] = rows.map((entry) => ({ amount: entry.value, quantity: quantityOf(entry.label, entry.value, entry.words) }));
  // Nomor urut 1, 2, 3 di depan nama bukan jumlah.
  if (items.length >= 3 && rows.every((entry, index) => new RegExp('^\\W*' + (index + 1) + '\\s+\\p{L}', 'u').test(entry.label) && !/\d{3}|[x×]/i.test(entry.label))) {
    for (const item of items) item.quantity = null;
  }

  const result = (total: number): NotaResult => {
    const counted = countItems(items, [total, ...subtotals]);
    // Nota yang menulis sendiri jumlah barangnya harus sama dengan hitungan kita.
    if (!declared || counted.items === null || declared.value === counted.quantity) return { total, ...counted };
    // Sama dengan banyaknya jenis: jenisnya terbukti; jumlah porsinya hanya bila yang ditulis nota memang "item".
    if (declared.value === counted.items) return { total, items: counted.items, quantity: declared.pieces ? null : counted.quantity };
    return { total, quantity: null, items: null };
  };
  const summed = (value: number): boolean => rows.length >= 2 && itemSum === value;

  if (bare) return summed(bare.value) && (paid === null || paid === bare.value) && !adjusted.length ? result(bare.value) : NOTA_UNREAD;
  if (!totals.length) return NOTA_UNREAD;
  // Tunai dikurangi kembalian adalah saksi terkuat: bila ada, total harus sama dengannya.
  if (paid !== null) return totals.some((entry) => entry.value === paid) ? result(paid) : NOTA_UNREAD;

  const best = of('GRAND').length ? of('GRAND') : of('PAY').length ? of('PAY') : of('TOTAL');
  if (new Set(best.map((entry) => entry.value)).size !== 1) return NOTA_UNREAD;
  const chosen = best.at(-1)!;
  // Keyakinan rendah atau angka depan yang terpisah hanya diterima bila penjumlahan item menguatkannya.
  if ((chosen.confidence < MIN_CONFIDENCE || chosen.split) && !summed(chosen.value)) return NOTA_UNREAD;
  // "Total Bayar" yang berbeda dari "Total" bisa berarti uang yang diserahkan.
  if (chosen.kind === 'PAY' && of('TOTAL').some((entry) => entry.value !== chosen.value) && !adjusted.length) return NOTA_UNREAD;
  // Potongan atau pajak yang tertulis sesudah total berarti angka itu belum angka akhir.
  if (adjusted.some((at) => at > chosen.at)) return NOTA_UNREAD;
  // Total tidak mungkin lebih kecil dari subtotalnya, kecuali ada potongan.
  if (subtotals.some((value) => value > chosen.value) && !adjusted.length) return NOTA_UNREAD;
  if (cash && cash.value < chosen.value) return NOTA_UNREAD;
  // Salah baca satu digit sering membuat total jauh di atas rinciannya ("74.800" terbaca "714.800").
  if (subtotals.some((value) => chosen.value > value * 1.5)) return NOTA_UNREAD;
  if (totalContradictsItems(chosen.value, items, adjusted.length > 0 || subtotals.includes(itemSum))) return NOTA_UNREAD;
  return result(chosen.value);
}

/** Angka yang sudah diketik driver tidak ditimpa diam-diam: hanya isian kosong, atau isian dari nota sebelumnya, yang diganti. */
export function notaFill(current: string, filledByNota: string, value: number): 'FILL' | 'SAME' | 'SUGGEST' {
  if (Number(current) === value) return 'SAME';
  return !Number(current) || current === filledByNota ? 'FILL' : 'SUGGEST';
}
