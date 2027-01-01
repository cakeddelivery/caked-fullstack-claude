import { sliceOf, type Token } from './tokens.js';
import { FILLERS, FOOD_WORDS, GOODS_WORDS, MODIFIERS, negates, NUMBER_WORDS, PARCEL_WORDS, UNITS } from './words.js';

/**
 * Memecah pesanan menjadi satu barang per baris: menurut koma, baris, kata sambung ("sama", "dan", "karo"), atau jumlah yang langsung diikuti nama
 * barang lain ("soto ayam 2 es teh 2"). Keterangan seperti "level 3" atau "yang 1 tidak pedas" tetap menempel pada barangnya.
 */
export type ItemPiece = { line: string; tokens: Token[]; /** Jeda sebelum potongan ini. */ gap: 'none' | 'comma' | 'line' };

const UNIT = new RegExp('^(?:' + UNITS + ')$');
const COUNTED = new RegExp('^(?:\\d{1,4}(?:[.,/]\\d{1,2})?(?:' + UNITS + ')|x\\d{1,3}|\\d{1,3}x)$');
const MEASURED = /^\d{1,4}(?:[.,/]\d{1,2})?(?:kg|kilo|gr|gram|ons|ltr|liter|lt|l|ml|cm|m)$/;
const DRINK = /^(?:es|teh|kopi|jus|air|susu|aqua|wedang)$/;
const NUMBER = /^\d{1,4}(?:[.,/]\d{1,2})?$/;
const PRICE = /^(?:rp)?\d{1,3}(?:[.,]\d{1,3})*(?:rb|ribu|rbu|k|jt)$/;
const JOIN = new Set(['sama', 'dan', 'plus', 'karo', 'ambek', 'ambe', 'mbek', 'kalih', 'lan', 'trus', 'terus', 'serta', 'lalu', 'kemudian', 'ditambah', 'tambah', 'tambahin', 'tambahan', 'sekalian', 'jg', 'juga', 'ro', '&']);
/** Kata umum yang tidak berguna bila rincian barangnya disebut sesudahnya: "beli obat di apotek: paracetamol 1". */
const GENERIC = new Set(['obat', 'makanan', 'minuman', 'barang', 'belanjaan', 'belanja', 'sembako', 'keperluan', 'kebutuhan', 'jajan', 'makan', 'pesanan', 'berikut', 'ini', 'orderan', 'pesenan', 'sayur', 'sayuran']);

const isNumber = (word: string): boolean => NUMBER.test(word) || word in NUMBER_WORDS;
export const isGoods = (word: string): boolean => FOOD_WORDS.has(word) || GOODS_WORDS.has(word) || PARCEL_WORDS.has(word);

/** Akhir jumlah yang dimulai di kata ke-i, atau 0 bila di situ bukan jumlah. "level 3" dan "no 5" bukan jumlah. */
export function quantityEnd(tokens: readonly Token[], i: number): number {
  const word = tokens[i]?.word; const before = tokens[i - 1]?.word ?? '';
  if (word === undefined || /^(?:sd|sdn|smp|smpn|sma|sman|smk|smkn|mts|mtsn|man|gg|gang|km|rt|rw|blok|blk|kav|lt|lantai|loket|kamar|yang|yg|sing|seng|level|lvl|lv|no|nomor|nomer|ukuran|size|uk|seri|tipe|type|rasa)$/.test(before)) return 0;
  if (word === 'x' && NUMBER.test(tokens[i + 1]?.word ?? '')) return i + 2;
  if (COUNTED.test(word) || MEASURED.test(word)) return MEASURED.test(word) && isNumber(tokens[i + 1]?.word ?? '') && !UNIT.test(tokens[i + 2]?.word ?? '') ? i + 2 : i + 1;
  if (!isNumber(word)) return 0;
  return UNIT.test(tokens[i + 1]?.word ?? '') ? i + 2 : i + 1;
}
export const hasQuantity = (tokens: readonly Token[]): boolean => tokens.some((token, i) => quantityEnd(tokens, i) > 0 || PRICE.test(token.word));

/** Potongan yang hanya menerangkan barang sebelumnya: "level 3", "2 bungkus yang 1 tanpa kacang", "pedas". */
function describes(tokens: readonly Token[]): boolean {
  const first = tokens[0]!.word;
  if (tokens[0]!.paren && tokens.every((token) => token.paren === tokens[0]!.paren)) return true;
  if (isNumber(first) || COUNTED.test(first)) {
    // "2 bungkus" menerangkan, "2 nasi goreng" barang baru.
    if (/^(?:jam|menit|hari)$/.test(tokens[1]?.word ?? '')) return true;
    const rest = tokens.slice(quantityEnd(tokens, 0) || 1);
    return !rest.length || MODIFIERS.has(rest[0]!.word) || (UNIT.test(tokens[1]?.word ?? '') && !isGoods(rest[0]!.word));
  }
  if (PRICE.test(first)) return true;
  return MODIFIERS.has(first) && !(isGoods(tokens[1]?.word ?? '') && hasQuantity(tokens)) && !(GOODS_WORDS.has(first) || FOOD_WORDS.has(first));
}

function cutPoints(tokens: readonly Token[]): { at: number; skip: number }[] {
  const cuts: { at: number; skip: number }[] = [];
  const countFirst = quantityEnd(tokens, 0) > 0 && tokens.length > quantityEnd(tokens, 0);
  let start = 0; let named = false;
  for (let i = 0; i < tokens.length;) {
    const token = tokens[i]!;
    if (token.paren) { i++; continue; }
    if (JOIN.has(token.word) && i > start) {
      const rest = tokens.slice(i + 1);
      const goods = rest.length > 0 && !JOIN.has(rest[0]!.word) && (isGoods(rest[0]!.word) || quantityEnd(tokens, i + 1) > 0 || hasQuantity(rest) || (named && !MODIFIERS.has(rest[0]!.word)));
      // "lauk ayam dan telur": lauk berikutnya milik pesanan yang sama, kecuali berjumlah sendiri atau minuman.
      const until = rest.findIndex((item) => JOIN.has(item.word)); const segment = until < 0 ? rest : rest.slice(0, until);
      const lauk = tokens.slice(start, i).some((item) => /^lauk(?:nya|ne|e)?$/.test(item.word)) && !hasQuantity(segment) && !DRINK.test(rest[0]?.word ?? '');
      if (goods && !lauk && !/^(?:campur|dicampur|beda)$/.test(tokens[i - 1]!.word)) { cuts.push({ at: i, skip: 1 }); start = i + 1; named = false; i++; continue; }
    }
    const end = quantityEnd(tokens, i);
    if (!end) { i++; continue; }
    const next = tokens[end];
    if (countFirst && i > start && next && !next.paren && !MODIFIERS.has(next.word) && !UNIT.test(next.word) && !JOIN.has(next.word)) { cuts.push({ at: i, skip: 0 }); start = i; }
    else if (!countFirst && i > start && next && !next.paren && isGoods(next.word) && !UNIT.test(next.word) && !(MODIFIERS.has(next.word) && !hasQuantity(tokens.slice(end)))) { cuts.push({ at: end, skip: 0 }); start = end; }
    named = true;
    i = end;
  }
  return cuts;
}

// "ambil makanan disini": penunjuk tempat di ekor bukan bagian nama barang.
const EDGE = new Set([...FILLERS].filter((word) => !['es', 'an', 'bisa', 'pagi', 'siang', 'sore', 'malam', 'teh'].includes(word)).concat('disini', 'disitu', 'disana'));
const LEAD = new Set([...EDGE, 'bisa', 'minta', 'mnta', 'boleh', 'beliin', 'belikan', 'pesankan', 'berupa', 'yaitu', 'bantuan', 'nitip', 'titip', 'buat', 'untuk']);
/** "Total 2 bungkus" hanya menjumlah, dan "makan siang buat anak kantor" hanya menamai isi daftar sesudahnya. */
const isGeneric = (tokens: readonly Token[]): boolean => tokens[0]!.word === 'total' || (GENERIC.has(tokens[0]!.word) && tokens.length <= 5 && !hasQuantity(tokens) && tokens.slice(1).every((token) => GENERIC.has(token.word) || !isGoods(token.word)) && (tokens.length <= 2 ? tokens.every((token) => GENERIC.has(token.word)) : tokens.some((token) => /^(?:buat|untuk|siang|malam|pagi|sore)$/.test(token.word))));
const trimEdges = (tokens: readonly Token[]): Token[] => {
  let from = 0; let to = tokens.length;
  while (from < to && !tokens[from]!.paren && !negates(tokens[from]!.word, tokens[from + 1]?.word) && (LEAD.has(tokens[from]!.word) || JOIN.has(tokens[from]!.word) || tokens[from]!.word === '=')) from++;
  while (to > from && !tokens[to - 1]!.paren && (EDGE.has(tokens[to - 1]!.word) || JOIN.has(tokens[to - 1]!.word) || tokens[to - 1]!.word === '=')) to--;
  return tokens.slice(from, to);
};

export function splitItems(pieces: readonly ItemPiece[]): string[] {
  type Part = { line: string; tokens: Token[] };
  const items: { parts: Part[]; generic: boolean }[] = [];
  for (const piece of pieces) {
    let from = 0; let gap = piece.gap;
    for (const cut of [...cutPoints(piece.tokens), { at: piece.tokens.length, skip: 0 }]) {
      const tokens = trimEdges(piece.tokens.slice(from, cut.at));
      const last = items[items.length - 1];
      if (tokens.length) {
        const joins = last && gap !== 'line' && from === 0 && describes(tokens);
        const before = joins ? last.parts[last.parts.length - 1]! : null;
        // Keterangan di baris yang sama dipotong sekaligus dengan barangnya, jadi tanda bacanya tetap seperti yang ditulis pelanggan.
        if (before && before.line === piece.line && /^[\s,:;=+&()-]*$/.test(piece.line.slice(before.tokens[before.tokens.length - 1]!.end, tokens[0]!.start))) before.tokens.push(...tokens);
        else if (joins) last.parts.push({ line: piece.line, tokens });
        else items.push({ parts: [{ line: piece.line, tokens }], generic: isGeneric(tokens) });
      }
      from = cut.at + cut.skip; gap = 'none';
    }
  }
  return items.filter((item) => !item.generic || items.length === 1).map((item) => item.parts.map((part) => sliceOf(part.line, part.tokens)).join(' '));
}
