import { factAt } from './facts.js';
import { FILLERS } from './words.js';

/** Satu kata chat beserta letaknya, supaya isi kolom selalu dipotong dari tulisan asli pelanggan dan tidak pernah disusun ulang. */
export type Token = {
  start: number;
  end: number;
  /** Huruf kecil, tanpa tanda baca di tepinya: "Jl." menjadi "jl". */
  word: string;
  /** Jeda sebelum kata ini: 0 tidak ada, 1 koma, garis, titik dua, atau tambah, 2 akhir kalimat. */
  sep: 0 | 1 | 2;
  colon: boolean;
  /** Nomor kelompok kurung; 0 berarti di luar kurung. */
  paren: number;
  open: number;
  close: number;
  /** Indeks fakta yang diwakili kata ini, atau -1. */
  fact: number;
  /** Awalan huruf besar di tulisan asli; petunjuk lemah bahwa ini nama. */
  capital: boolean;
};

const SHORT = new Set('jl jln no nmr nomor bag wr ds dsn dr drs dra kec kab kel gg rt rw blk blok lt bpk sdr sdri hj h a.n a/n an ir prof rm km hp telp tlp wa kav perum prm pt cv ud tb mr mrs ny tn jend letjen mayjen kh komp ket cp st gd'.split(' '));
const LETTER = /\p{L}/u; const DIGIT = /\d/;

export function tokenize(line: string): Token[] {
  const tokens: Token[] = [];
  let sep: 0 | 1 | 2 = 0; let colon = false; let paren = 0; let groups = 0; let open = -1;
  const pause = (strength: 1 | 2): void => { if (strength > sep) sep = strength; };
  const push = (start: number, end: number, fact = -1): void => {
    const raw = line.slice(start, end);
    let word = raw.toLowerCase().replace(/^['"./-]+|['"./-]+$/g, '').replace(/([a-z])\1{2,}/g, '$1');
    // "pagii", "kakk": sapaan yang dipanjangkan.
    if (/([a-z])\1$/.test(word) && !FILLERS.has(word) && FILLERS.has(word.slice(0, -1))) word = word.slice(0, -1);
    if (fact < 0 && !word && raw !== '=') return;
    tokens.push({ start, end, word: word || raw, sep: tokens.length ? sep : 0, colon, paren, open, close: -1, fact, capital: /^\p{Lu}/u.test(raw) });
    sep = 0; colon = false; open = -1;
  };
  let at = 0;
  while (at < line.length) {
    const char = line[at]!; const next = line[at + 1] ?? ' ';
    const fact = factAt(char);
    if (fact >= 0) { push(at, at + 1, fact); at++; continue; }
    if (/\s/.test(char)) { at++; continue; }
    if (char === '(' || char === '[') { paren = ++groups; open = at; at++; continue; }
    if (char === ')' || char === ']') { const last = tokens[tokens.length - 1]; if (last && last.paren === paren && paren) last.close = at + 1; paren = 0; open = -1; at++; continue; }
    if (char === ',' || char === '+' || char === '&' || char === '|' || char === '"') { if (char !== '"') pause(1); at++; continue; }
    if (char === ';' || char === '!' || char === '?') { pause(2); at++; continue; }
    if (char === ':') { pause(1); colon = true; at++; continue; }
    if (/[-/~\u2022.]/.test(char) && !LETTER.test(next) && !DIGIT.test(next)) { pause(char === '.' ? 2 : 1); at++; continue; }

    const attorney = /^a\s?[./]\s?n\b\.?/i.exec(line.slice(at, at + 6));
    if (attorney) { push(at, at + attorney[0].length); at += attorney[0].length; continue; }
    let to = at;
    while (to < line.length) {
      const here = line[to]!; const after = line[to + 1] ?? ' ';
      if (/[\s;!?()[\]+&|"]/.test(here) || factAt(here) >= 0) break;
      if ((here === ',' || here === ':') && !(DIGIT.test(line[to - 1] ?? '') && DIGIT.test(after))) break;
      if (here === '.' && to > at) {
        const left = line.slice(at, to).toLowerCase();
        // "Jl.Veteran", "No.12": singkatan berdiri sendiri. "sidoharjo.antar": titik tanpa spasi tetap akhir kalimat. "12.30" utuh.
        if (SHORT.has(left)) { to++; break; }
        if (!DIGIT.test(after) || LETTER.test(line[to - 1]!)) break;
      }
      to++;
    }
    push(at, to);
    at = to;
  }
  return tokens;
}

/** Tulisan asli dari serangkaian kata, termasuk kurung yang utuh. */
export function sliceOf(line: string, tokens: readonly Token[]): string {
  const first = tokens[0]; const last = tokens[tokens.length - 1];
  if (!first || !last) return '';
  const whole = tokens.some((token) => token.paren > 0 && token.close > 0);
  return balance(line.slice(whole && first.open >= 0 ? first.open : first.start, last.close > 0 && tokens.some((token) => token.paren === last.paren && token.open >= 0) ? last.close : last.end));
}

function balance(value: string): string {
  let depth = 0; let kept = '';
  for (const char of value) {
    if (char === '(') depth++;
    if (char === ')') { if (!depth) continue; depth--; }
    kept += char;
  }
  while (depth-- > 0) { const at = kept.lastIndexOf('('); kept = kept.slice(0, at) + kept.slice(at + 1); }
  return kept.replace(/\s*,(?:\s*,)+/g, ',').replace(/\s+/g, ' ').trim();
}
