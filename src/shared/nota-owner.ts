/**
 * Mengecek apakah nama outlet tertulis di nota (Cak Ed, 29 Des 2026). Pada order beberapa outlet, foto nota outlet lain pernah mengisi
 * nominal outlet yang sedang diambil; tanpa nama yang cocok, angkanya hanya ditawarkan dan tidak diisi otomatis.
 */
const GENERIC = new Set(['warung', 'depot', 'toko', 'kedai', 'rumah', 'makan', 'resto', 'restoran', 'cafe', 'kafe', 'outlet', 'cabang', 'jalan', 'lamongan', 'nasi', 'ayam', 'bakso', 'soto', 'kopi', 'sate', 'mart', 'swalayan', 'minimarket', 'lama', 'baru', 'pusat', 'store', 'food', 'dan', 'mie', 'bebek', 'goreng', 'bakar', 'pasar', 'jaya', 'bapak', 'mbak', 'pecel', 'lele', 'seafood', 'roti', 'martabak', 'apotek', 'penyetan', 'geprek', 'kota']);

const wordsOf = (text: string): string[] => text.toLowerCase().normalize('NFKD').split(/[^a-z0-9]+/).filter(Boolean);

/** Beda satu huruf masih dianggap sama: OCR sering salah satu huruf pada nama toko. */
function nearly(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end += 1;
  return Math.max(a.length, b.length) - start - end <= 1;
}

export function notaNamesOutlet(text: string, outlet: string): boolean {
  const words = wordsOf(text);
  const joined = words.join('');
  return wordsOf(outlet).filter((word) => word.length >= 4 && !GENERIC.has(word) && !/^\d+$/.test(word))
    .some((word) => joined.includes(word) || (word.length >= 5 && words.some((seen) => nearly(seen, word))));
}
