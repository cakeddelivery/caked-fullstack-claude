/**
 * Label isian yang ditulis pelanggan ("Nama:", "No. WA =", "- alamat -", "Alamat dan Nama tempat pembelian :"). Satu kamus untuk semua bentuk label;
 * arti label ditentukan dari kata-katanya, jadi urutan kata dan kata tambahan ("alamat lengkap rumah saya") tidak perlu didaftar satu per satu.
 */
export type LabelKey = 'service' | 'name' | 'phone' | 'side' | 'kin' | 'address' | 'pickup' | 'destination' | 'outlet' | 'outletAddress' | 'items' | 'notes' | 'hint' | 'payment' | 'payer' | 'when' | 'people'
  | 'region' | 'origin' | 'area' | 'total' | 'count' | 'unit' | 'parking' | 'tariff' | 'route' | 'link';
export type Side = 'sender' | 'recipient';
export type Label = { key: LabelKey; side: Side | null };
export type LabelledPart = { label: Label | null; text: string; raw: string };

const FIXES: Readonly<Record<string, string>> = { nma: 'nama', nam: 'nama', nm: 'nama', name: 'nama', almt: 'alamat', almat: 'alamat', alamt: 'alamat', alamatnya: 'alamat', alamate: 'alamat', namanya: 'nama', jeneng: 'nama', psn: 'pesan', psnan: 'pesanan', pesenan: 'pesanan', pesnan: 'pesanan', ket: 'keterangan', cttn: 'catatan', ctt: 'catatan', nb: 'catatan', note: 'catatan', notes: 'catatan',
  nomer: 'nomor', nmr: 'nomor', no: 'nomor', nope: 'nomor hp', telpon: 'telepon', telp: 'telepon', tlp: 'telepon', telfon: 'telepon', whatsap: 'wa', whatsapp: 'wa', watsap: 'wa', handphone: 'hp', anter: 'antar', diantar: 'antar', dianter: 'antar', antarkan: 'antar', dikirim: 'kirim', dijemput: 'jemput', penjemputan: 'jemput', diambil: 'ambil', pengambilan: 'ambil', pickup: 'jemput',
  resto: 'toko', restoran: 'toko', restaurant: 'toko', warung: 'toko', outlet: 'toko', kedai: 'toko', apotek: 'toko', gerai: 'toko', merchant: 'toko', rm: 'toko', belinya: 'beli', pembelian: 'beli', belanjanya: 'belanja', orderan: 'pesanan', order: 'pesan', brg: 'barang', barangnya: 'barang', isinya: 'isi', jml: 'jumlah', qty: 'jumlah', tgl: 'tanggal', wilayah: 'region', desanya: 'desa' };
const CANONICAL = ['nama', 'alamat', 'pesanan', 'catatan', 'penerima', 'pengirim', 'pelanggan', 'pembayaran', 'tujuan', 'keterangan', 'penumpang', 'pengantaran', 'pemesan', 'layanan'];
/** Kata pengisi di dalam label yang tidak mengubah artinya. */
const NOISE = new Set(['saya', 'aku', 'ku', 'anda', 'kakak', 'kak', 'lengkap', 'lengkapnya', 'yang', 'yg', 'dan', 'jelas', 'detail', 'optional', 'opsional', 'aktif', 'bisa', 'dihubungi', 'nya', 'untuk', 'u', 'utk', 'buat', 'driver', 'kurir', 'mohon', 'isi', 'di', 'titik', 'cust', 'customer', 'konsumen', 'pembeli', 'tersebut', 'mau', 'reguler', 'kami']);
const KIN = new Set(['ibu', 'bu', 'ibuku', 'bapak', 'bapakku', 'ayah', 'adik', 'adikku', 'kakakku', 'teman', 'temanku', 'temen', 'istri', 'suami', 'nenek', 'kakek', 'mertua', 'saudara', 'tante', 'om', 'pakde', 'bude']);

const one = (words: readonly string[], ...options: string[]): boolean => words.some((word) => options.includes(word));

/** Selisih satu huruf (salah ketik) untuk kata label yang cukup panjang. */
function nearly(word: string, target: string): boolean {
  if (word.length < 5 || Math.abs(word.length - target.length) > 1 || word[0] !== target[0]) return false;
  let i = 0; let j = 0; let edits = 0;
  while (i < word.length && j < target.length) {
    if (word[i] === target[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (word.length === target.length && word[i] === target[j + 1] && word[i + 1] === target[j]) { i += 2; j += 2; } else if (word.length > target.length) i++; else if (word.length < target.length) j++; else { i++; j++; }
  }
  return edits + (word.length - i) + (target.length - j) <= 1;
}

function labelWords(raw: string): string[] {
  return raw.toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/\ba\s*[./]\s*n\b\.?/g, 'an').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter(Boolean)
    .flatMap((word) => (FIXES[word] ?? CANONICAL.find((target) => nearly(word, target)) ?? word).split(' '));
}

/** Arti sebuah label, atau null bila bukan label yang dikenal. */
export function readLabel(raw: string): Label | null {
  const all = labelWords(raw);
  if (!all.length || all.length > 9) return null;
  if (all.length === 1 && /^(?:untuk|buat|kepada)$/.test(all[0]!)) return { key: 'destination', side: null };
  const words = all.filter((word) => !NOISE.has(word));
  const has = (...options: string[]): boolean => one(all, ...options);
  const only = (...options: string[]): boolean => words.length > 0 && words.every((word) => options.includes(word));
  const side: Side | null = has('penerima', 'recipient') ? 'recipient' : has('pengirim', 'sender') ? 'sender' : null;
  const label = (key: LabelKey, who: Side | null = side): Label => ({ key, side: who });

  if (only('jenis', 'layanan', 'service')) return label('service', null);
  if (has('ongkir', 'ongkos') && only('pembayaran', 'bayar', 'ongkir', 'ongkos', 'kirim', 'dibayar', 'ditanggung', 'oleh', 'penanggung', 'biaya')) return label('payer', null);
  if (only('metode', 'cara', 'jenis', 'pembayaran', 'bayar', 'bayarnya', 'payment') && has('pembayaran', 'bayar', 'bayarnya', 'payment')) return label('payment', null);
  if (only('tipe', 'jenis', 'tarif')) return has('tarif') ? label('tariff', null) : null;
  if (only('rute')) return label('route', null);
  if (only('biaya', 'parkir')) return has('parkir') ? label('parking', null) : null;
  if (only('satuan')) return label('unit', null);
  if (only('maps', 'map', 'google', 'gmaps', 'shareloc', 'share', 'lok', 'lokasi', 'sharelok', 'link', 'koordinat', 'serlok') && !only('lokasi')) return label('link', null);
  if (has('nomor', 'wa', 'hp', 'telepon', 'kontak', 'contact', 'cp') && only('nomor', 'wa', 'hp', 'telepon', 'kontak', 'contact', 'cp', 'pelanggan', 'pemesan', 'pengirim', 'penerima', 'sender', 'recipient', 'penumpang')) return label('phone');
  if (only('total', 'grand', 'harga', 'beli', 'belanja', 'pesanan', 'pembayaran') && has('total', 'harga')) return label('total', null);
  if (only('jumlah', 'penumpang', 'orang') && !only('jumlah')) return has('jumlah', 'orang') ? label('people', null) : label('name');
  if (only('jumlah', 'barang', 'pesanan', 'item', 'porsi') && has('jumlah') && !has('nama')) return label('count', null);

  const place = has('toko') || (has('beli', 'belanja') && has('tempat', 'nama', 'alamat', 'lokasi', 'dimana', 'mana', 'dari')) || (has('beli', 'belanja', 'pesan') && all[all.length - 1] === 'di') || (only('tempat', 'beli', 'makan', 'pesan') && has('tempat', 'beli') && !has('makan', 'pesan'));
  if (place && only('nama', 'alamat', 'toko', 'tempat', 'beli', 'belanja', 'lokasi', 'pesan', 'makan', 'dimana', 'mana', 'dari')) return label(has('alamat', 'lokasi') && !has('nama') ? 'outletAddress' : 'outlet', null);
  if (has('region') || only('region', 'tujuan', 'asal', 'jemput')) { if (only('region', 'tujuan', 'asal', 'jemput', 'antar', 'pengirim', 'penerima') && has('region')) return label(has('asal', 'jemput', 'pengirim') ? 'origin' : 'region', null); }
  if (only('nama', 'atas', 'an', 'pelanggan', 'pemesan', 'penumpang', 'pengirim', 'penerima', 'sender', 'recipient', 'panggilan', 'orang') && has('nama', 'an', 'pelanggan', 'pemesan', 'penumpang')) return label('name');
  if (has('barang', 'paket') && !has('alamat', 'lokasi', 'ambil', 'jemput', 'antar', 'tujuan', 'jumlah') && only('barang', 'paket', 'kirim', 'nama', 'jenis', 'deskripsi', 'daftar', 'list', 'isi', 'dibawa', 'titipan')) return label('items', null);
  if (only('pengirim', 'penerima', 'sender', 'recipient', 'from', 'to', 'kepada', 'data')) return has('from') ? label('side', 'sender') : has('to', 'kepada') ? label('side', 'recipient') : side ? label('side') : null;
  if (only('alamat', 'lokasi', 'posisi', 'rumah', 'jemput', 'ambil', 'antar', 'kirim', 'pengantaran', 'pengiriman', 'tujuan', 'pengirim', 'penerima', 'pelanggan', 'pemesan', 'asal', 'barang', 'drop', 'off', 'dropoff', 'pick', 'up', 'point', 'tempat', 'ke', 'dari', 'turun', 'penumpang', 'paket')) {
    if (has('jemput', 'ambil', 'asal', 'pick', 'dari')) return label('pickup');
    if (has('antar', 'kirim', 'pengantaran', 'pengiriman', 'tujuan', 'drop', 'dropoff', 'turun', 'ke')) return label('destination');
    if (has('alamat', 'lokasi', 'posisi')) return label(side === 'sender' ? 'pickup' : side === 'recipient' ? 'destination' : 'address');
  }
  if (only('desa', 'kelurahan', 'kecamatan', 'kec', 'kel', 'kota', 'kabupaten', 'dusun', 'dsn', 'ds')) return label('area', null);
  if (only('jam', 'waktu', 'jadwal', 'tanggal', 'hari', 'kapan', 'jemput', 'ambil', 'antar', 'kirim', 'pengantaran', 'pengiriman', 'berangkat', 'tiba') && has('jam', 'waktu', 'jadwal', 'tanggal', 'hari', 'kapan')) return label('when', null);
  if (has('patokan') && only('patokan', 'rumah', 'lokasi', 'alamat', 'warna', 'ciri')) return label('hint', null);
  if (only('catatan', 'keterangan', 'khusus', 'request', 'req', 'permintaan', 'tambahan', 'info', 'informasi', 'pesanan', 'pesan') && has('catatan', 'keterangan', 'request', 'req', 'permintaan', 'tambahan', 'info', 'informasi')) return label('notes', null);
  if (all.includes('pesan') && one(all, 'driver', 'kurir') && only('pesan')) return label('notes', null);
  if ((only('pesan', 'pesanan', 'belanja', 'belanjaan', 'barang', 'paket', 'menu', 'item', 'makanan', 'minuman', 'daftar', 'list', 'rincian', 'deskripsi', 'nama', 'jenis', 'kirim', 'dipesan', 'dibeli', 'jumlah', 'kebutuhan', 'keperluan', 'bantuan', 'butuh', 'apa', 'beli', 'dibawa', 'titipan') && !only('nama', 'jenis', 'jumlah')) || (words.length === 0 && has('isi', 'detail'))) return label('items', null);
  if (words.length === 1 && KIN.has(words[0]!)) return label('kin', 'recipient');
  return null;
}

const WORD = /\([^()]*\)|[^\s()]+/g;
/** Label yang cukup khas untuk dikenali tanpa titik dua di awal baris. */
const BARE: ReadonlySet<LabelKey> = new Set(['name', 'phone', 'side', 'address', 'notes', 'when', 'outlet', 'outletAddress', 'payer', 'hint', 'region', 'origin', 'items', 'people']);
/** Kata pertama yang boleh memulai label tanpa titik dua; kata kerja ("pesan", "antar", "jemput") dibaca sebagai kalimat, bukan label. */
const BARE_START = new Set(['nama', 'nomor', 'wa', 'hp', 'telepon', 'cp', 'kontak', 'alamat', 'lokasi', 'pengirim', 'penerima', 'pelanggan', 'pemesan', 'penumpang', 'catatan', 'keterangan', 'request', 'jam', 'jadwal', 'waktu', 'tanggal', 'pesanan', 'barang', 'isi', 'menu', 'makanan', 'minuman', 'tempat', 'patokan', 'region', 'pembayaran', 'detail', 'belanjaan', 'jumlah', 'an', 'atas']);

/**
 * Memecah satu baris menurut label di dalamnya. Teks sebelum label pertama keluar dengan `label: null`; label tanpa isi keluar dengan teks kosong.
 * Titik dua yang bukan milik label dikenal ("Es teh : 2", "Tolong pesankan di Richeese:") dibiarkan di dalam teks.
 */
export function splitLabels(line: string): LabelledPart[] {
  const parts: LabelledPart[] = [];
  let label: Label | null = null; let raw = ''; let from = 0;
  const close = (to: number): void => { const text = line.slice(from, to).trim(); if (label || text) parts.push({ label, text, raw }); };
  for (let at = 0; at < line.length; at++) {
    const char = line[at]!;
    const dash = char === '-' && /\s/.test(line[at - 1] ?? '') && /\s|$/.test(line[at + 1] ?? '');
    if (char !== ':' && char !== '=' && !dash) continue;
    if (char === ':' && ((/\d/.test(line[at - 1] ?? '') && /\d/.test(line[at + 1] ?? '')) || line.startsWith('://', at))) continue;
    const words = [...line.slice(from, at).matchAll(WORD)];
    // Tanda "-" hanya memisahkan label di awal baris ("- nama - Fitri"), karena di tengah kalimat ia tanda baca biasa.
    if (dash && (parts.length > 0 || label !== null)) continue;
    for (let count = Math.min(words.length, 9); count > 0; count--) {
      const first = words[words.length - count]!;
      if ((dash && count !== words.length) || first[0].startsWith('(')) continue;
      const phrase = line.slice(from + first.index, at);
      const found = readLabel(phrase);
      if (!found) continue;
      const start = from + first.index;
      if (label || line.slice(from, start).trim()) { const text = line.slice(from, start).trim(); parts.push({ label, text, raw }); }
      label = found; raw = phrase.trim(); from = at + 1;
      break;
    }
  }
  close(line.length);
  const lead = parts[0];
  if (lead && !lead.label && lead.text) {
    const bare = bareLabel(lead.text);
    if (bare) parts.splice(0, 1, bare);
  }
  return parts;
}

/** "Nama Budi", "No hp 0812...", "HP. 0812...", "Penerima", "Alamat rumah jl mawar 4": label di awal baris tanpa titik dua. */
function bareLabel(text: string): LabelledPart | null {
  const words = [...text.matchAll(WORD)];
  const first = labelWords(words[0]?.[0] ?? '')[0];
  if (!first || !BARE_START.has(first)) return null;
  for (let count = Math.min(words.length, 5); count > 0; count--) {
    const last = words[count - 1]!;
    const phrase = text.slice(0, last.index + last[0].length);
    if (/[,;!?]/.test(phrase.slice(0, -1))) continue;
    const label = readLabel(phrase);
    if (!label || !BARE.has(label.key)) continue;
    const value = text.slice(phrase.length).replace(/^[\s.,-]+/, '');
    // "nama anaknya Rafa" bukan nama pelanggan, "wa aja" bukan nomor, dan "jam dinding" bukan jadwal.
    if (label.key === 'name' && /^(?:anak|adik|toko|warung|barang|produk|(?:kakak|teman|temen|istri|suami|ibu|bapak|tante|om|saudara|pacar|orang)(?:nya|ku)?\s+saya\b|(?:teman|temen|istri|suami|kakak)(?:nya|ku)\b)/i.test(value)) return null;
    if (label.key === 'phone' && value && !/\d{3}/.test(value.slice(0, 12))) continue;
    if (label.key === 'when' && count === 1 && !/^\d/.test(value)) continue;
    return { label, text: value, raw: phrase };
  }
  return null;
}
