/**
 * Form order banyak tempat (Cak Ed, 1 Jan 2027): daftar "Alamat dan Nama Tempat", lalu "Detail pesanan" dengan satu judul per tempat dan
 * barangnya berbutir di bawahnya. Bagian itu dibaca utuh per tempat; sisa chat dibaca seperti biasa.
 */
export type ChatPlace = { name: string; items: string[] };

const BULLET = /^\s*(?:[*•·\-–]|\d{1,2}[.)])\s+(.+)$/u;
const LIST_HEAD = /^\W*(?:(?:alamat\s+(?:dan|&)\s+)?nama\s+(?:dan\s+alamat\s+)?(?:tempat|toko|outlet)|tempat\s+(?:pembelian|belanja|beli))[^:]*:?\s*$/iu;
const DETAIL_HEAD = /^\W*(?:detail\s+)?(?:pesanan|belanjaan|daftar\s+belanja)\b\s*(?:\([^)]*\))?\s*:?\s*$/iu;
const NEXT_LABEL = /^\W*(?:ket(?:erangan)?\b|catatan\b|nama\s+(?:pelanggan|pemesan|penerima)\b|no(?:mor)?\.?\s*(?:wa|hp)\b|alamat\s+(?:pengantaran|antar|tujuan)\b|pembayaran\b|ongkir\b|total\b)/iu;

const key = (value: string): string => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const title = (line: string): string => line.replace(/^[\s*_]+|[\s*_:]+$/g, '');

export function splitPlaces(text: string): { rest: string; places: ChatPlace[] } | null {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const detailAt = lines.findIndex((line) => DETAIL_HEAD.test(line));
  if (detailAt < 0) return null;
  let end = detailAt + 1;
  while (end < lines.length && !NEXT_LABEL.test(lines[end]!)) end++;
  const groups: ChatPlace[] = [];
  for (const line of lines.slice(detailAt + 1, end)) {
    const bullet = BULLET.exec(line)?.[1]?.trim();
    if (bullet) { const group = groups[groups.length - 1]; if (!group) return null; group.items.push(bullet); }
    else if (title(line)) groups.push({ name: title(line), items: [] });
  }
  // Satu tempat saja dibaca seperti biasa; judul tanpa barang berarti bukan susunan ini.
  if (groups.length < 2 || groups.some((group) => !group.items.length)) return null;

  const listed: string[] = [];
  const listAt = lines.findIndex((line, i) => i < detailAt && LIST_HEAD.test(line));
  if (listAt >= 0) {
    for (const line of lines.slice(listAt + 1, detailAt)) {
      const bullet = BULLET.exec(line)?.[1]?.trim();
      if (bullet) listed.push(title(bullet)); else if (line.trim()) break;
    }
  }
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
