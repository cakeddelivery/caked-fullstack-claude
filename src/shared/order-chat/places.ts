/**
 * Form order banyak tempat (Cak Ed, 1 Jan 2027): daftar "Alamat dan Nama Tempat", lalu "Detail pesanan" dengan satu judul per tempat dan
 * barangnya di bawahnya. Butir "*" boleh hilang saat disalin dari WhatsApp; baris barunya yang menentukan. Bagian itu dibaca utuh per tempat,
 * sisa chat dibaca seperti biasa.
 */
export type ChatPlace = { name: string; items: string[] };

const BULLET = /^\s*(?:[*•·◦▪‣●\-–]|\d{1,2}[.)])\s+(.+)$/u;
const LIST_HEAD = /^\W*(?:(?:alamat\s+(?:dan|&)\s+)?nama\s+(?:dan\s+alamat\s+)?(?:tempat|toko|outlet)|tempat\s+(?:pembelian|belanja|beli))[^:]*:?\s*$/iu;
const DETAIL_HEAD = /^\W*(?:detail\s+)?(?:pesanan|belanjaan|daftar\s+belanja)\b\s*(?:\([^)]*\))?\s*:?\s*$/iu;
const NEXT_LABEL = /^\W*(?:ket(?:erangan)?\b|catatan\b|nama\s+(?:pelanggan|pemesan|penerima)\b|no(?:mor)?\.?\s*(?:wa|hp)\b|alamat\s+(?:pengantaran|antar|tujuan)\b|pembayaran\b|ongkir\b|total\b)/iu;
/** "knor rostip (1)", "gula 1 kg": baris yang menyebut jumlah adalah barang, bukan judul tempat. */
const COUNTED = /\(\s*\d[^)]*\)\s*$|\b\d+\s*(?:x|pcs|biji|buah|porsi|bungkus|bks|pack|pak|slop|kg|ons|gr|gram|ml|liter|botol|sachet|dus|lusin)\b\s*$/iu;

const key = (value: string): string => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const title = (line: string): string => line.replace(/^[\s*_]+|[\s*_:]+$/g, '');
const unbullet = (line: string): string => title(BULLET.exec(line)?.[1] ?? line);
const samePlace = (a: string, b: string): boolean => key(a) === key(b) || (Math.min(key(a).length, key(b).length) >= 4 && (key(a).startsWith(key(b)) || key(b).startsWith(key(a))));

/** Nama tempat di bawah judul daftarnya: berbutir semua, atau baris-baris berurutan tanpa butir. */
function listedPlaces(lines: readonly string[]): string[] {
  const names: string[] = [];
  let bulleted: boolean | null = null;
  for (const line of lines) {
    if (!title(line)) { if (bulleted === false && names.length) break; continue; }
    const bullet = BULLET.test(line);
    if (NEXT_LABEL.test(line) || (bulleted === true && !bullet)) break;
    bulleted ??= bullet;
    names.push(unbullet(line));
  }
  return names;
}

/** Bagian detail menjadi judul tempat beserta barangnya; null bila susunannya bukan itu. */
function headedGroups(lines: readonly string[], listed: readonly string[]): ChatPlace[] | null {
  const bulleted = lines.some((line) => BULLET.test(line));
  const groups: ChatPlace[] = [];
  let afterBlank = true;
  for (const [i, line] of lines.entries()) {
    if (!title(line)) { afterBlank = true; continue; }
    const next = lines.slice(i + 1).find((other) => title(other));
    // Tanpa butir, judul adalah nama yang ada di daftar, atau baris tanpa jumlah yang membuka blok barang berjumlah.
    const heading = bulleted ? !BULLET.test(line)
      : !COUNTED.test(title(line)) && (listed.some((name) => samePlace(name, unbullet(line))) || (afterBlank && next !== undefined && COUNTED.test(title(next)) && (!listed.length || !groups.length || groups[groups.length - 1]!.items.length > 0)));
    if (heading) groups.push({ name: title(line), items: [] });
    else { const group = groups[groups.length - 1]; if (!group) return null; group.items.push(unbullet(line)); }
    afterBlank = false;
  }
  return groups.length && groups.every((group) => group.items.length) ? groups : null;
}

export function splitPlaces(text: string): { rest: string; places: ChatPlace[] } | null {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const detailAt = lines.findIndex((line) => DETAIL_HEAD.test(line));
  if (detailAt < 0) return null;
  let end = detailAt + 1;
  while (end < lines.length && !NEXT_LABEL.test(lines[end]!)) end++;
  const listAt = lines.findIndex((line, i) => i < detailAt && LIST_HEAD.test(line));
  const listed = listAt >= 0 ? listedPlaces(lines.slice(listAt + 1, detailAt)) : [];
  const groups = headedGroups(lines.slice(detailAt + 1, end), listed);
  // Satu tempat tanpa daftar tempat dibaca seperti biasa.
  if (!groups || (groups.length < 2 && !listed.length)) return null;

  const places: ChatPlace[] = listed.map((name) => ({ name, items: [] }));
  for (const group of groups) {
    const match = places.find((place) => !place.items.length && (key(place.name).includes(key(group.name)) || key(group.name).includes(key(place.name))));
    if (match) match.items = group.items; else places.push(group);
  }
  const from = listAt >= 0 ? listAt : detailAt;
  return { rest: [...lines.slice(0, from), ...lines.slice(end)].join('\n'), places };
}

/** "Toko depan kali Jl. Papandayan": nama tempat dan jalannya. */
export function placeParts(name: string): { outlet: string; address: string | null } {
  const found = /^(.*?\S)[\s,]+((?:jl|jln|jalan)\b.*)$/iu.exec(name);
  return found ? { outlet: found[1]!, address: found[2]! } : { outlet: name, address: null };
}
