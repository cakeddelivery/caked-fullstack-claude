import { readAmount, readParking } from './amount.js';
import { cleanChat, type ChatLine } from './clean.js';
import { peel, type Fact } from './facts.js';
import { placeParts, splitPlaces, type ChatPlace } from './places.js';
import { hasQuantity, isGoods, quantityEnd, splitItems, type ItemPiece } from './items.js';
import { splitLabels, type Label, type Side } from './labels.js';
import { mentionsRegion, readRegion, type RegionIndex, type RegionReading } from './regions.js';
import { asPickUp, guessService, HELP, type ChatService, type ServiceGuess } from './service.js';
import { sliceOf, tokenize, type Token } from './tokens.js';
import { findWhen, type ChatWhen } from './when.js';
import { findDraftWhatsapp } from '../draft-whatsapp.js';
import { ADDRESS_START, BRANDS, CITIES, COMMON_WORDS, FILLERS, FOOD_BRANDS, FOOD_WORDS, GOODS_WORDS, HONORIFICS, LANDMARKS, MODIFIERS, negates, NUMBER_WORDS, SHOP_START } from './words.js';

/**
 * Pembaca chat pesanan WhatsApp (Cak Ed, 22 Des 2026): dari chat yang tidak beraturan menjadi isian form. Dipakai server (Order Manual) dan browser
 * (Order Baru driver), tanpa AI dan tanpa jaringan.
 *
 * Cara kerjanya: chat dirapikan (clean), hal yang bentuknya pasti dicabut (facts: nomor, jadwal, cara bayar), baris dipecah menurut label (labels), lalu
 * sisanya dibaca kata demi kata. Kata petunjuk ("pesan", "di", "antar ke", "a.n") menentukan kolom untuk kata sesudahnya; bagian tanpa petunjuk
 * dikenali dari bentuknya (alamat, barang, tempat beli, nama orang, permintaan). Arti "di" dan "ke" mengikuti jenis layanan dan kata kerja terakhir.
 *
 * Aturan tetap: isi kolom selalu tulisan asli pelanggan; yang ragu dicatat di `checks`; yang tidak terbaca dikembalikan di `unread`, tidak dibuang.
 */
export type { ChatService } from './service.js';
export type ChatField = 'service' | 'customer_name' | 'customer_phone' | 'recipient_name' | 'recipient_phone' | 'outlet' | 'pickup' | 'pickup_region' | 'destination' | 'destination_region' | 'items' | 'payment' | 'payer' | 'passengers' | 'schedule' | 'purchase';
export type ChatCheck = { field: ChatField; reason: string };
export type ChatReading = {
  service: ServiceGuess;
  customer: { name: string | null; phone: string | null };
  recipient: { name: string | null; phone: string | null };
  /** Tempat beli, ambil, atau jemput. `outlet` hanya untuk Ed Food dan Ed Shop. */
  pickup: { outlet: string | null; address: string | null; region: RegionReading };
  destination: { address: string | null; region: RegionReading };
  items: string[];
  payment: 'CASH_COD' | 'BANK_TRANSFER' | null;
  payer: 'SENDER' | 'RECIPIENT' | null;
  passengers: number | null;
  schedule: ChatWhen | null;
  purchase: number | null;
  notes: string[];
  link: string | null;
  /** Isian yang hanya ada di format admin atau driver ("Jumlah barang: 2", "Tipe tarif: No Lamkot"). */
  stated: { count: number | null; unit: string | null; parking: number | null; tariff: 'LAMKOT' | 'NO_LAMKOT' | null; route: 'BEDA_ARAH' | 'SEARAH' | 'SEJALAN' | null };
  checks: ChatCheck[];
  unread: string[];
  /** Order banyak tempat: tiap tempat beserta barangnya, dalam urutan chat. */
  places?: ChatPlace[];
};
export type ReadOptions = { now?: Date; service?: ChatService | null; available?: readonly string[]; regions?: RegionIndex | null };

type Mode = 'MARKET' | 'SEND' | 'RIDE' | 'RANDOM';
type Slot = 'items' | 'place' | 'placeAddress' | 'pickup' | 'destination' | 'loose' | 'name' | 'recipient' | 'note' | 'unread';
type Verb = 'buy' | 'deliver' | 'pick';
type CueKind = Verb | 'vehicle' | 'outlet' | 'self' | 'to' | 'at' | 'from' | 'name' | 'sender' | 'recipient' | 'address' | 'items';
type Cue = { kind: CueKind; next: number; text: string };
/** Potongan chat yang sudah punya kolom. Potongan dalam `group` yang sama berasal dari satu petunjuk dan disatukan lagi menjadi satu isian. */
type Piece = { slot: Slot; text: string; from: number; to: number; tokens: Token[]; all: Token[]; line: number; sentence: number; group: number; labelled: boolean; list: boolean };
type Phone = { value: string; who: Side | 'self' | null; piece: number; sentence: number; line: number };

const NO_REGION: RegionReading = { name: null, sure: false, reason: null, candidates: [] };
const words = (value: string): ReadonlySet<string> => new Set(value.split(' '));

const END = "(?![\\p{L}\\p{N}'])";
const VERB_TAIL = '(?:kan|kn|ken|in|no|ne|kno|kne|aken|en|e|o|nya)?';
const cue = (kind: CueKind, pattern: string): [CueKind, RegExp] => [kind, new RegExp('(?:' + pattern + ')' + END, 'uy')];
/** Kata petunjuk; urutannya penting karena yang pertama cocok yang dipakai. */
const CUES: readonly [CueKind, RegExp][] = [
  cue('recipient', '(?:yang|yg|sing)\\s+(?:akan\\s+)?(?:terima|nerima|menerima|nampani|nerimo|trimo)(?:nya)?|penerima(?:nya|ne)?|diterima(?:\\s+(?:oleh|sama))?|(?:nanti\\s+)?ketemu(?:\\s+(?:dengan|sama|dgn|ambek))?|temui'),
  cue('sender', '(?:yang|yg|sing)\\s+(?:kirim|ngirim|mengirim)(?:\\s+(?:saya|aku))?|pengirim(?:nya|e)?'),
  cue('recipient', 'nama(?:nya)?\\s+(?:teman|temen|ibu|bapak|adik|kakak|istri|suami|tante|om|saudara|pacar|orang|penerima)(?:nya|ku)?(?:\\s+saya)?'),
  cue('vehicle', '(?:naik|pakai|pake|numpak|nganggo)\\s+(?:mobil|motor|ojek)'),
  cue('name', '(?:yang|yg|sing)\\s+(?:pesan|pesen|order|beli)|(?:saya|aku)\\s+(?:ibu|bapak|mama|ayah|papa|bunda)(?:nya|ne|e)'),
  cue('name', 'a\\s?[./]\\s?n\\.?|an\\.?|(?:atas|ats)\\s*nama(?:nya)?|jeneng(?:e|ku|é)?|nama(?:nya|ku)?(?:\\s+(?:saya|sy|gw|gue|aku|pemesan(?:nya)?|pelanggan|penumpang))?|hub(?:ungi)?\\.?|cp\\.?'),
  cue('self', '(?:ini|saya|sy|aku|dengan|dgn|kulo|kula)(?:\\s+(?:dengan|atas nama))?'),
  cue('outlet', '(?:resto|restoran|toko|warung|outlet|tempat|depot|kedai|apotek|lapak|stan|stand|gerai|gerobak)(?:nya|ne)(?:\\s+(?:beli(?:nya)?|makan(?:nya)?|pesan(?:nya)?))?(?:\\s+(?:di|ndek|nang|yang|yg))?|(?:beli|pesan|pesen|belanja|order)(?:nya|ne)\\s+(?:di|ndek|nang|dari)'),
  cue('pick', '(?:di\\s?|nge?|meng?|n)?(?:ambil|ambl|jemput|jmput|jupuk|papak|papag|pethuk)' + VERB_TAIL + '|mapak|methuk|pick\\s?up|(?:titik\\s+)?kumpul(?:nya)?|penjemputan|pengambilan'),
  cue('deliver', '(?:n|ng)?g[oa]wo(?:nen)?(?=\\s+(?:nang|neng|ning|ke|teng|ten|menyang)\\s)|ngirim(?:kan|in|no)?|ngater(?:no)?|ngeterno|(?:di\\s?|nge?|meng?|n)?(?:antar|anter|ater|kirim|krim|krm)' + VERB_TAIL + '(?:\\s+(?:pulang|balik))?|(?:di)?tern(?:o|okno|one|ok|okne|ake)|diteraken|drop(?:\\s?off)?|turun(?:nya|e)?(?=\\s+(?:di|nang|ndek)\\s)|(?:di)?(?:kasih|serah|titip|berik?)(?:kan|in|no|kno)(?=\\s+(?:ke|nang|ten)\\s)|pengantaran|pengiriman|kiriman|(?:muleh|pulang|balik|mulih)(?=\\s+(?:ke|nang|ten|teng|menyang)\\s)|bawa(?:kan|in|no)?(?=\\s+(?:ke|nang)\\s)'),
  cue('buy', '(?:(?:nitip|titip)\\s+)?(?:di\\s?|mem|me|nge|n)?(?:beli|bli|pesan|pesen|psn|psen|order|ordr|belanja|blanja)' + VERB_TAIL + '|(?:nitip|titip)|(?:t|n|nu)uk[uo]?(?:kno|kne|no|ne|kan|ke|ake|en|o)?|tukok(?:no|ne|ke|ake|kan)?|tumbas(?:aken|no|ne|e)?|mundhut|(?:cari|golek)(?:kan|in|no)'),
  cue('address', '(?:rumah|rmh|kantor|kos|kost|omah|griyo)(?:nya|e|ku)\\s+(?:di|ten|nang|ndek)|(?:alamat|almt|alamt|almat)(?:nya|e|ku)?(?:\\s+(?:saya|rumah|lengkap(?:nya)?|pengantaran|pengiriman|antar|kirim|tujuan|di|ten|nang|ndek))*|(?:lokasi|posisi)(?:nya|ne|ku)?(?:\\s+(?:saya|di|nang|ten|ndek|sekarang))*'),
  cue('items', '(?:pesanan|pesenan|orderan|belanjaan|barang|brg|isi|minum|minuman|makan|makanan|menu|lauk)(?:nya|e|ku|ne)(?:\\s+(?:itu|iku|berupa|yaitu))?|(?:pesanan|pesenan|orderan|belanjaan)'),
  cue('from', 'teko|dari|dri|soko|saka|saking|seko|dr'),
  cue('to', 'ke|menuju|menyang|tujuan(?:nya)?(?:\\s+(?:ke|di))?|nang|ning|teng|ten|k'),
  cue('at', 'nggon(?:e|ane)|nggene|di|ndek|ndik|ndk|dek|d'),
];
const JAVANESE_PLACE = words('nang ning teng ten');
/** "di kiri", "ke utara", "di bungkus": kata depan di dalam alamat atau keterangan, bukan petunjuk kolom baru. */
const DIRECTIONS = words('kiri kanan utara selatan timur barat dalam dalem pojok atas bawah arah lor kidul wetan kulon kiwo tengen ngarep mburi samping sana mana dua tiga satu ujung sebelah jalan');
const DONE_TO_GOODS = words('pisah bungkus goreng bakar potong tambah kasih kasi campur masak bayar tunggu cek hubungi kabari rebus iris bikin buat pake pakai ganti jadi isi');
const ROUTE = words('masuk lurus belok mentok arah jarak sampai meter mtr m km sebelum setelah sesudah naik turun geser');
const STREET = words('jl jln jalan jlan gang gg gank perum perumahan perumnas prum dsn dusun ds desa dsa deso kelurahan kel komplek kompleks rt rw blok blk kec kecamatan');
const HOME = /^(?:rumahku|rmhku|omahku|omahe|nggonku|nggon|griyo|griya|rumah|rmh|omah|kosku|kos|kost|kosan|kontrakan|kantorku)$/;
const HOUSE_OF = words('rumah rmh rumahe rumahnya omah omahe omahku griyo griya kos kost kosan kosnya kontrakan depan belakang samping sebelah dekat deket dkt utara selatan timur barat timure warung toko bengkel gang gg jl jln jalan masjid mushola musholla langgar pondok kantor dr praktek klinik lor kidul wetan kulon seberang pagar an warunge tokone sd smp sma tk rm salon laundry sebrang ndalem ndaleme putri putra');
const PEOPLE = words('bojo bojoku bojone saya sy aku kami kita kulo pacar pacarku gebetan tunangan bos bosku dosen dosenku guru klien customer pelanggan saudara saudaraku tante om sepupu keponakan tetangga cucu kerabat keluarga anakku anak anaknya ibu ibuku bapak bapakku ayah istri istriku suami suamiku adik adikku kakak kakakku ponakan nenek mbah orang tamu teman temanku temen temenku mertua penumpang orangnya bapaknya ibunya');
const VEHICLES = words('carter charter sewa nyewa rental rentcar drop mobil motor ojek gojek car bike taksi taxi kurir driver sopir supir travel boncengan motoran');
const GENERIC_PLACE = words('mbahku ibuku bapakku anakku istriku suamiku adikku kakakku temanku rumah rumahku rmh rmhku omah omahku kantor kantorku kos kosku sini sana situ tempat lokasi alamat saya aku tujuan atas bawah tadi biasa biasanya nggonku nggon itu ini tersebut yang yg di nya kulo');
const PORTION = /(?:^| |\d)(?:porsi|prsi|bungkus|bgks|bks|cup|gelas|botol|box|kotak|pcs|biji|buah)(?: |$)/;
const TAIL = new Set([...FILLERS].filter((word) => !words('pagi siang sore malam hari ibu bapak ini itu').has(word)).concat('ditunggu', 'dan', 'terus', 'trus', 'lalu', 'nanti', 'yang', 'yg', 'dengan', 'untuk', 'buat', 'ke', 'di', 'dari', 'sama', 'makanya', 'tersebut', 'sekarang', 'brp', 'berapa', 'piro'));
const HEAD = new Set([...FILLERS].filter((word) => !HONORIFICS.has(word) && !words('pagi siang sore malam').has(word)).concat('sini', 'sana', 'situ', 'dan', 'terus', 'trus', 'lalu', 'yang', 'yg', 'alamat', 'arah', 'daerah', 'ke', 'di', 'sekitar', 'pokoknya', 'nya', '='));

const NOTE_START = /^(?:(?:tolong|tlg|mohon|minta|pokok(?:nya|e)?|yang penting|sing penting|sekalian|nanti|ntar|oh? ?ya|oya|dan|tapi|terus|trus|kak|mas|mbak|pak|bu|ya|eh|untuk|buat)\s+)*(?:jangan|jgn|jngan|ojo|ojok|tanpa|ga\s?usah|gak\s?usah|gk\s?usah|nggak\s?usah|gausah|gosah|tidak\s+(?:pakai|pake|usah|pedas|pedes)|gak\s+(?:pakai|pake|pedas|pedes)|kalau|kalo|klo|nek|misal(?:nya|kan)?|wa\s+(?:aja|saja|dulu|ya|saya|aku)|telp(?:on)?\s+(?:aja|dulu|saya)|chat\s+(?:aja|dulu)|kabari|kabarin|bel\s+|uang(?:nya|e|ku)?\s+(?:saya\s+)?(?:\d|pas)|kembalian|taruh|taro|taruk|letak(?:kan)?|(?:nota|struk|bon)(?:nya|e)?|titip(?:kan|in)?\s+(?:ke|di|nang|sama|satpam|tetangga)|hati\s?-?hati|pastikan|ditunggu\s+(?:di|depan)|tunggu\s+(?:di|depan)|saya\s+(?:tunggu|ganti|bayar)|sudah\s+(?:saya|di)\s?\w+|bawa(?:kan|in)?\s+(?:helm|kembalian|uang|jas|tas|kresek|wadah)|siapkan\s+(?:uang\s+)?kembalian|(?:sambal|sambel|kuah|bumbu|saos|saus|es|nasi|gula)(?:nya|e)?\s+(?:di\s?)?(?:pisah|sendiri|sedikit|dikit|banyak)|(?:yang|yg|sing)\s+(?:cepat|cepet|gercep|segera)|request|catatan|nb|note|(?:no(?:mor|mer)?\s+)?resi|kode)(?![a-z])/;
/** Pertanyaan kepada admin ("totalnya brp?"), bukan isi pesanan. */
const QUESTION = /(?:^|\s)(?:promo|brp|brpa|berapa|berapaan|piro|pinten|kapan|gimana|bagaimana)(?:\s|$)/;
const ASKS = /^(?:(?:tolong|tlg|mohon|dan|terus|sekalian|kak|mas|mbak)\s+)*(?:minta|mnta|mohon)\s+(?!tolong|dibeli|dianter|diantar|di\s?antar|dikirim|dijemput|diambil|bantu)/;
/** Obrolan tentang pesanan yang sudah berjalan, bukan pesanan baru. */
const STATUS_TALK = /\bced-?\s?\d{3,}|\b(?:kok|kenapa|knp)\b.*\b(?:belum|blm|lama|durung|lama)\b|\b(?:belum|blm|durung)\s+(?:datang|dtg|sampai|sampe|nyampe|tiba|teko)|\bpesan(?:an)?(?:nya)?\s+(?:yang\s+)?(?:kemarin|wingi|tadi)|\bsudah\s+(?:sampai|sampe|saya\s+terima|diterima)\b|\b(?:batal|cancel|dibatalkan)\b/;

const ASKING_ADVICE = /\b(?:bingung|rekomendasi|rekomen|recommended|enaknya apa)\b/i;

const lower = (value: string): string => { const low = value.toLowerCase(); return low.length === value.length ? low : [...value].map((char) => (char.toLowerCase().length === char.length ? char.toLowerCase() : char)).join(''); };
const plain = (tokens: readonly Token[]): string => tokens.map((token) => token.word).join(' ');
const alphabetic = (word: string): boolean => /^[\p{L}][\p{L}'.-]*$/u.test(word);

function trim(tokens: readonly Token[]): Token[] {
  let from = 0; let to = tokens.length;
  // "kak jl basuki rahmat": sapaan di depan alamat, bukan bagian alamatnya.
  if (HONORIFICS.has(tokens[0]?.word ?? '') && STREET.has(tokens[1]?.word ?? '')) from++;
  while (from < to && HEAD.has(tokens[from]!.word) && !negates(tokens[from]!.word, tokens[from + 1]?.word) && !(tokens[from]!.word === 'wr' && HONORIFICS.has(tokens[from + 1]?.word ?? '')) && !(tokens[from]!.word === 'di' && LANDMARKS.has(tokens[from + 1]?.word ?? ''))) from++;
  // Isi kurung ditulis utuh: "(1 pedes 1 gak)".
  while (to > from && TAIL.has(tokens[to - 1]!.word) && !(tokens[to - 1]!.paren && tokens[to - 2]?.paren === tokens[to - 1]!.paren && to - from > 1) && !(tokens[to - 2]?.word === 'mana' && /^(?:aja|saja|wae|ae)$/.test(tokens[to - 1]!.word)) && !(to - from <= 3 && HONORIFICS.has(tokens[to - 2]?.word ?? ''))) to--;
  return tokens.slice(from, to);
}

/** Nama orang: "bu Siti", "Pak Haji Slamet", "Rina". Tanpa sebutan, tiap katanya tidak boleh kata umum, makanan, atau bagian alamat. */
function personLength(tokens: readonly Token[], loose = false): number {
  let at = 0;
  while (at < tokens.length && HONORIFICS.has(tokens[at]!.word)) at++;
  const titled = at > 0;
  const start = at;
  while (at < tokens.length && at - start < (titled ? 3 : 4)) {
    const { word, sep } = tokens[at]!;
    if (at > 0 && sep > 0) break;
    if (!alphabetic(word) || word.length < 2 || (ADDRESS_START.has(word) && !(titled && at === start && /^(?:min|man|ma|mi|gor|rs)$/.test(word) && !/^\d/.test(tokens[at + 1]?.word ?? ''))) || LANDMARKS.has(word) || SHOP_START.has(word) || VEHICLES.has(word)) break;
    if (!(titled && at === start) && !loose && (isGoods(word) || COMMON_WORDS.has(word) || FILLERS.has(word) || MODIFIERS.has(word) || PEOPLE.has(word) || word in NUMBER_WORDS)) break;
    at++;
  }
  return at > start ? at : 0;
}
const isPerson = (tokens: readonly Token[]): boolean => { const body = tokens.filter((token, i) => !(i === tokens.length - 1 && TAIL.has(token.word) && tokens.length > 1)); return body.length > 0 && personLength(body) === body.length; };
/** Kata berakhiran "-nya" ("totalnya", "restonya") menerangkan sesuatu, bukan nama orang. */
const namely = (tokens: readonly Token[]): boolean => tokens.every((token) => !/.{3}nya$/.test(token.word));
const titled = (tokens: readonly Token[]): boolean => HONORIFICS.has(tokens[0]?.word ?? '') && personLength(tokens) > 1;

const brandLength = (tokens: readonly Token[]): number => {
  const text = plain(tokens);
  const brand = BRANDS.find((name) => text.startsWith(name) && !/[a-z0-9]/.test(text[name.length] ?? ''));
  return brand ? brand.split(' ').length : 0;
};
/** Tempat beli: "warung barokah", "Indomaret veteran", "bakso pak man", "RM Siang Malam". */
function isShop(tokens: readonly Token[]): boolean {
  const first = tokens[0]?.word ?? '';
  if (SHOP_START.has(first) || brandLength(tokens) > 0) return true;
  if (!ADDRESS_START.has(first) && !hasQuantity(tokens) && tokens.some((_, i) => i > 0 && i < 3 && brandLength(tokens.slice(i)) > 0)) return true;
  if (!FOOD_WORDS.has(first) && !GOODS_WORDS.has(first)) return false;
  // "Kopi Soe jl jaksa agung": nama tempat yang langsung disusul jalannya.
  const street = tokens.findIndex((token) => STREET.has(token.word));
  if (street > 1 && street < 5 && !hasQuantity(tokens.slice(0, street))) return true;
  const title = tokens.findIndex((token, i) => i > 0 && i < 4 && HONORIFICS.has(token.word) && token.word !== 'es' && alphabetic(tokens[i + 1]?.word ?? ''));
  return title > 0 && !hasQuantity(tokens);
}

function addressScore(tokens: readonly Token[], regions: RegionIndex | null): number {
  const first = tokens[0]?.word ?? '';
  let score = 0;
  if (STREET.has(first) || HOME.test(first)) score += 3; else if (ADDRESS_START.has(first)) score += 2;
  if (LANDMARKS.has(first) && tokens.length > 1) score += 2;
  if (tokens.some((token, i) => i > 0 && STREET.has(token.word) && i < tokens.length - 1)) score += 2;
  if (tokens.some((token, i) => i > 0 && LANDMARKS.has(token.word))) score += 1;
  if (score < 3 && regions && !titled(tokens) && mentionsRegion(plain(tokens), regions)) score += 2;
  return score;
}

/** Alamat tujuan yang isinya hanya nama desa, kecamatan, atau kabupatennya. */
export const ONLY_REGION = 'Baru nama desanya. Minta alamat lengkap.';
const REGION_WORDS = words('ds desa dsa deso dsn dusun kel kelurahan kec kecamatan kab kabupaten kota lamongan daerah wilayah region');
const wordsOf = (value: string): string[] => value.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

export function readChat(text: string, options: ReadOptions = {}): ChatReading {
  const split = splitPlaces(text);
  if (!split) return readOne(text, options);
  const reading = readOne(split.rest, options);
  const first = placeParts(split.places[0]!.name);
  const many = split.places.length > 1;
  return {
    ...reading,
    pickup: { ...reading.pickup, outlet: first.outlet, address: first.address },
    items: many ? split.places.flatMap((place) => [place.name + ':', ...place.items.map((item) => '- ' + item)]) : split.places[0]!.items,
    checks: many ? [...reading.checks, { field: 'items', reason: 'Chat menyebut ' + split.places.length + ' tempat. Periksa pesanan dan alamat tiap tempat.' }] : reading.checks,
    places: split.places,
  };
}

function readOne(text: string, options: ReadOptions): ChatReading {
  const now = options.now ?? new Date();
  const regions = options.regions ?? null;
  const chat = cleanChat(text);
  const service: ServiceGuess = options.service ? { code: options.service, conflict: false } : guessService(chat.lines.map((line) => line.text).join('\n'), options.available);
  const mode: Mode = service.code === 'ED_SEND' || service.family === 'SEND' ? 'SEND' : service.code === 'ED_BIKE' || service.code === 'ED_CAR' || service.family === 'RIDE' ? 'RIDE' : service.code === 'ED_RANDOM' ? 'RANDOM' : 'MARKET';
  if (mode === 'SEND') { const picked = asPickUp(chat.lines.map((line) => line.text)); chat.lines.forEach((line, at) => { line.text = picked[at]!; }); }

  /** Chat yang memakai huruf besar; bila tidak, huruf kecil di depan nama tidak berarti apa-apa. */
  const cased = chat.lines.some((line) => /\p{Lu}\p{Ll}/u.test(line.text));
  const facts: Fact[] = []; const pieces: Piece[] = []; const phones: Phone[] = []; const checks: ChatCheck[] = [];
  const whenTexts: string[] = []; const notes: { text: string; order: number }[] = []; const area: string[] = [];
  const idle: string[] = [];
  const stated: ChatReading['stated'] = { count: null, unit: null, parking: null, tariff: null, route: null };
  let destinationHint = ''; let originHint = '';
  let slot: Slot | null = null; let verb: Verb | null = null; let side: Side | null = null; let forced: Slot | null = null; let phoneSide: Side | null = null;
  /** "kirim jajan buat anakku di pondok ...": tempat sesudahnya adalah tujuan. */
  let towards = false;
  let group = 0; let sentence = 0; let lineNumber = 0; let labelledSlot = false;
  const filled = (name: Slot): boolean => pieces.some((piece) => piece.slot === name);
  const check = (field: ChatField, reason: string): void => { if (!checks.some((item) => item.field === field && item.reason === reason)) checks.push({ field, reason }); };

  /** Kolom untuk alamat tanpa petunjuk arah. */
  const homeSlot = (): Slot => (mode === 'SEND' ? (side === 'sender' ? 'pickup' : side === 'recipient' ? 'destination' : 'loose') : mode === 'RIDE' ? 'loose' : 'destination');

  function onFact(fact: Fact, who: Side | null): void {
    if (fact.kind === 'phone') { phones.push({ value: fact.value, who: fact.who ?? who ?? phoneSide ?? side, piece: pieces.length - 1, sentence, line: lineNumber }); phoneSide = null; }
    if (fact.kind === 'badPhone') check(who === 'recipient' || side === 'recipient' ? 'recipient_phone' : 'customer_phone', 'Nomor "' + fact.text + '" tidak lengkap atau salah ketik.');
    if (fact.kind === 'when') whenTexts.push(fact.text);
    if (fact.kind === 'parking') stated.parking = fact.value;
  }

  function read(source: string, line: ChatLine, start: { slot: Slot | null; labelled?: boolean; phoneLabel?: boolean; whenLabel?: boolean; who?: Side | null }): void {
    const value = peel(source, facts, { now, ride: mode === 'RIDE', label: start.whenLabel ?? false, phoneLabel: start.phoneLabel ?? false });
    const tokens = tokenize(value); const low = lower(value);
    /** "Lamongan - Surabaya": kota asal dan tujuan yang dipisah garis. */
    const routes = new Set(mode === 'RIDE' ? tokens.flatMap((token, i) => (CITIES.has(token.word) && tokens[i + 1]?.sep === 1 && CITIES.has(tokens[i + 1]!.word) ? [i] : [])) : []);
    const raw: (Cue | null)[] = tokens.map((token, i) => rawCue(i, token));
    let current: { slot: Slot; from: number; group: number } | null = null;
    /** Kolom yang diminta kata petunjuk terakhir dan belum terisi. */
    let pending: { slot: Slot | Verb; labelled: boolean; whole?: boolean } | null = start.slot ? { slot: start.slot, labelled: start.labelled ?? false } : null;
    if (start.slot) { group++; labelledSlot = start.labelled ?? false; }
    /** Isi label nama: "Nama pengirim: Toko Pengirim Jaya" tetap satu nama. */
    const namesOnly = Boolean(start.labelled) && (start.slot === 'name' || start.slot === 'recipient');

    function rawCue(i: number, token: Token): Cue | null {
      if (token.fact >= 0) return null;
      for (const [kind, pattern] of CUES) {
        if ((kind === 'recipient' || kind === 'sender') && mode !== 'SEND') continue;
        pattern.lastIndex = token.start;
        const match = pattern.exec(low);
        if (!match) continue;
        let next = i + 1;
        while (next < tokens.length && tokens[next]!.start < token.start + match[0].length) { if (tokens[next]!.sep > 0 || tokens[next]!.fact >= 0) break; next++; }
        return { kind, next, text: match[0] };
      }
      return null;
    }
    function isBreak(i: number): boolean { return i >= tokens.length || routes.has(i) || tokens[i]!.sep > 0 || tokens[i]!.fact >= 0 || tokens[i]!.paren !== tokens[i - 1]?.paren; }
    function strong(kind: CueKind): boolean { return kind !== 'to' && kind !== 'at' && kind !== 'from'; }
    /** Kata-kata mulai dari i sampai jeda, fakta, atau petunjuk berikutnya. */
    function run(i: number, prepositions = true): Token[] {
      let to = i + 1;
      while (!isBreak(to) && !(raw[to] && (strong(raw[to]!.kind) ? validCue(raw[to]!, to, true) : prepositions && !DIRECTIONS.has(tokens[raw[to]!.next]?.word ?? '')))) to++;
      return tokens.slice(i, to);
    }
    function flush(to: number): void {
      if (!current) return;
      const raw_ = tokens.slice(current.from, to); let kept = trim(raw_);
      // "yg 2 lauk telur" menerangkan barang sebelumnya; "kado untuk teman saya" cukup kadonya.
      if (current.slot === 'items' && /^(?:yang|yg|sing)$/.test(raw_[0]?.word ?? '') && kept.length) kept = raw_.slice(0, raw_.indexOf(kept[kept.length - 1]!) + 1);
      if (current.slot === 'items' && mode === 'SEND') { const at = kept.findIndex((token, i) => i > 0 && /^(?:untuk|buat)$/.test(token.word) && kept.slice(i + 1).every((item) => PEOPLE.has(item.word) || FILLERS.has(item.word))); if (at > 0) { const people = kept.slice(at + 1); kept = kept.slice(0, at); towards = true; if (people.length && !filled('recipient')) pieces.push({ slot: 'recipient', text: value, from: tokens.indexOf(people[0]!), to: tokens.indexOf(people[0]!) + people.length, tokens: people, all: tokens, line: lineNumber, sentence, group: ++group, labelled: false, list: false }); } }
      // "di warung berlian satu porsi …": jumlah sesudah nama tempat milik pesanan yang sudah disebut.
      if (current.slot === 'place' && filled('items')) {
        const at = kept.findIndex((_, i) => i > 0 && quantityEnd(kept, i) > 0 && PORTION.test((kept[i]!.word + ' ' + (kept[i + 1]?.word ?? '')).trim()));
        if (at > 0) {
          const rest = kept.slice(at); kept = kept.slice(0, at);
          pieces.push({ slot: 'items', text: value, from: tokens.indexOf(rest[0]!), to: tokens.indexOf(rest[0]!) + rest.length, tokens: rest, all: tokens, line: lineNumber, sentence, group: ++group, labelled: false, list: false });
        }
      }
      if (kept.length) {
        const from = tokens.indexOf(kept[0]!);
        // "anak saya", "ibu saya": sebutan keluarga ditulis utuh.
        const own = tokens[from + kept.length];
        if (current.slot === 'recipient' && own && from + kept.length < to && /^(?:saya|sy|aku)$/.test(own.word) && PEOPLE.has(kept[kept.length - 1]!.word)) kept.push(own);
        pieces.push({ slot: current.slot, text: value, from, to: from + kept.length, tokens: kept, all: tokens, line: lineNumber, sentence, group: current.group, labelled: labelledSlot && current.slot === slot, list: line.list });
        slot = current.slot;
      }
      current = null;
    }
    function open(name: Slot, i: number, fresh: boolean): void { if (fresh) group++; current = { slot: name, from: i, group }; slot = name; pending = null; }

    function validCue(found: Cue, i: number, probing = false): boolean {
      const next = tokens[found.next]; const following = next?.word ?? '';
      const at = isBreak(i) || i === 0;
      const here = probing ? null : current?.slot ?? null;
      const inAddress = here === 'destination' || here === 'pickup' || here === 'loose' || here === 'place' || here === 'placeAddress';
      const before = tokens[i - 1]?.word ?? '';
      // "Detail pesanan: pecel di berlian 1 porsi …" saat tempatnya sudah disebut: seluruh isinya rincian pesanan, tidak dipotong (Cak Ed, 1 Jan 2027).
      if (start.labelled && start.slot === 'items' && filled('place') && (['at', 'from', 'to', 'outlet'].includes(found.kind) || (found.kind === 'buy' && i > 0))) return false;
      switch (found.kind) {
        case 'name': {
          if (!next || next.fact >= 0 || (next.sep > 0 && !next.colon)) return false;
          const upcoming = run(found.next);
          if (found.text === 'an' || found.text === 'an.') return (at || !/\d$/.test(before)) && personLength(upcoming, true) > 0;
          if (/^(?:hub|cp)/.test(found.text)) return personLength(upcoming) > 0;
          return !/^(?:anak|anaknya|toko|warung|barang|tempat)/.test(following);
        }
        case 'self': {
          // "saya Rina mau pesan", "ini Bayu": hanya bila sesudahnya benar-benar nama, bukan "saya tunggu" atau "ini alamatnya".
          if (!next || next.fact >= 0 || next.sep > 0 || raw[found.next]) return false;
          const upcoming = trim(run(found.next)); const count = personLength(upcoming);
          return count > 0 && count === upcoming.length && namely(upcoming) && !(regions && !titled(upcoming) && mentionsRegion(plain(upcoming), regions)) && (upcoming[0]!.capital || (!cased && isBreak(found.next + count)));
        }
        case 'outlet': return at && Boolean(next) && next!.fact < 0 && alphabetic(following);
        // "penerima penerima uji": kata yang diulang adalah isinya, bukan petunjuk lagi.
        case 'recipient': return mode === 'SEND' && !namesOnly && !(raw[i - 1]?.kind === 'recipient' && tokens[i]!.sep === 0) && Boolean(next) && next!.fact < 0;
        case 'sender': return mode === 'SEND' && !namesOnly && !(raw[i - 1]?.kind === 'sender' && tokens[i]!.sep === 0) && Boolean(next);
        case 'items': return at;
        case 'vehicle': return mode === 'RIDE' || mode === 'SEND';
        case 'address': return at || !inAddress;
        case 'buy': if (mode === 'MARKET' && here === 'destination' && !at && !filled('place') && raw[found.next]?.kind === 'at' && isShop(tokens.slice(raw[found.next]!.next))) return true;
          return !(found.text === 'tuku' && before === 'kopi') && !(inAddress && !at) && !/^(?:titip|nitip)$/.test(found.text) || (/^(?:titip|nitip)$/.test(found.text) && at && (isGoods(following) || raw[found.next]?.kind === 'buy'));
        case 'deliver': return !(/^krim/.test(found.text) && /^(?:es|ice|sop|sup|saus|kue|roti|susu)$/.test(before)) && !/^(?:foto|nota|bukti|share\w*|lokasi|maps|pesan|kabar|info|gambar)$/.test(following) && !(inAddress && !at && /^(?:gang|desa|kota)$/.test(following));
        case 'pick': return !/^(?:kembalian|nota)$/.test(following);
        case 'to': case 'at': case 'from': break;
      }
      if (!next || next.fact >= 0) return false;
      if (found.text.length === 1 && (/^(?:blok|blk|no|nomor|gg|gang|tipe|type|kelas|vit|vitamin|kamar|lt|lantai|kav|ruang|rt|rw)$/.test(before) || (/\d$/.test(before) && here !== 'items') || !alphabetic(following) || following.length < 2)) return false;
      if (found.text === 'dek' && !at) return false;
      if (found.text === 'dr') {
        // "dr Soetomo" gelar; "dr rumah ke kantor" kata depan.
        if (/^(?:rs|rsud|rsi|rsia|jl|jln|jalan|klinik|praktek|praktik|apotek|dokter)$/.test(before)) return false;
        if (!(ADDRESS_START.has(following) || SHOP_START.has(following) || isShop(run(found.next)) || (regions && mentionsRegion(plain(run(found.next)), regions)))) return false;
      }
      if ((found.text === 'teko' || (mode === 'RANDOM' && found.kind === 'from')) && addressScore(trim(run(found.next)), regions) < 2) return false;
      // "..., aku ndek ngarep kecamatan": letak pengirimnya, bukan lanjutan alamat tujuan.
      if (selfAt(i, found) && !filled('pickup')) return true;
      if (found.kind === 'at' && DONE_TO_GOODS.has(following)) return false;
      if (inAddress && (DIRECTIONS.has(following) || /^\d/.test(following) || ROUTE.has(before))) return false;
      if (here === 'items' && (DIRECTIONS.has(following) && following !== 'pojok' && following !== 'samping' && following !== 'sebelah')) return false;
      if (inAddress && start.labelled) return false;
      if (inAddress && found.kind === 'at') {
        // "rumah di belakang masjid", "kos di jl mawar" masih alamat yang sama; "ibu saya di desa ..." memisahkan orang dan alamatnya.
        if (mode === 'MARKET' && here === 'destination' && !filled('place') && isShop(run(found.next)) && !HOME.test(tokens[i - 1]?.word ?? '')) return true;
        return onlyPeople(current!.from, i);
      }
      if (inAddress && found.kind === 'from') return (mode === 'SEND' || mode === 'RIDE') && here !== 'pickup' && !filled('pickup') ? true : mode === 'MARKET' && here === 'destination' && !filled('place') && isShop(run(found.next));
      if (inAddress && found.kind === 'to') return here !== 'destination' && !(here === 'place' && verb === 'deliver');
      return true;
    }
    function onlyPeople(from: number, to: number): boolean { const kept = tokens.slice(from, to).filter((token) => !FILLERS.has(token.word) || PEOPLE.has(token.word)); return kept.length > 0 && kept.every((token) => PEOPLE.has(token.word) || HONORIFICS.has(token.word)); }

    /** "aku ndek prapatan Pucuk", "saya di stasiun": tempat pengirim atau penumpang berada. */
    function selfAt(i: number, found: { kind: CueKind; text: string }): boolean {
      return (mode === 'SEND' || mode === 'RIDE') && (found.kind === 'at' || JAVANESE_PLACE.has(found.text)) && /^(?:saya|sy|aku|kulo)$/.test(tokens[i - 1]?.word ?? '') && (i === 1 || tokens[i - 1]!.sep > 0);
    }

    /** Kolom untuk kata depan, menurut layanan dan kata kerja terakhir. */
    function prepositionSlot(kind: 'to' | 'at' | 'from', upcoming: Token[], javanese: boolean, at: number): Slot {
      const place = isShop(upcoming);
      const meaning = javanese && kind === 'to' && (verb === 'buy' || verb === 'pick') ? 'at' : kind;
      if (mode === 'RANDOM') return 'destination';
      if (mode === 'MARKET') {
        // "saya Tiwi dari Sukorejo" menyebut asal orangnya.
        if (meaning === 'from' && slot === 'name' && !place && !filled('destination')) return 'destination';
        if (meaning === 'at' && towards && !place && !filled('destination')) return 'destination';
        if (meaning === 'to' && place && verb === null && !filled('place')) return 'place';
        if (meaning === 'to') return verb === 'buy' && !filled('place') && (place || !filled('items')) && !(filled('items') && addressScore(upcoming, regions) > 0 && !place) ? 'place' : 'destination';
        if (verb === 'deliver' && !place && !filled('destination')) return 'destination';
        if (filled('place') && !filled('destination') && !place) return 'destination';
        return filled('place') && filled('destination') ? 'loose' : 'place';
      }
      if (meaning === 'from') return 'pickup';
      if (raw[at] && selfAt(at, raw[at]!) && !filled('pickup')) return 'pickup';
      if (meaning === 'at' && towards && verb !== 'pick' && !filled('destination')) return 'destination';
      if (meaning === 'at') return verb === 'deliver' && filled('pickup') ? 'destination' : filled('pickup') && !filled('destination') ? 'destination' : 'pickup';
      return verb === 'pick' && !filled('pickup') && slot !== 'items' ? 'pickup' : 'destination';
    }

    /** Banyaknya kata nama di depan sebuah alamat: "bu ningsih ds. plosowahyu rt 2", atau "toko sinar jaya jl lamongrejo" di bagian pengirim dan penerima. */
    function ownerLength(part: readonly Token[]): number {
      let count = personLength(part);
      while (count > 2 && regions && mentionsRegion(part[count - 1]!.word, regions)) count--;
      const shop = side !== null && isShop(part) ? part.findIndex((token) => STREET.has(token.word)) : 0;
      const owner = count > 0 ? count : Math.max(shop, 0);
      // "Kak boleh dibantu beresin gudang" menyapa, bukan menyebut orang bernama Boleh.
      if (count > 1 && titled(part) && !part[1]!.capital && (FILLERS.has(part[1]!.word) || COMMON_WORDS.has(part[1]!.word))) return 0;
      if (!owner || owner >= part.length || addressScore(part.slice(owner), regions) < 2) return 0;
      const name = part.slice(0, owner);
      return titled(name) || shop > 0 || !(regions && mentionsRegion(plain(name), regions)) ? owner : 0;
    }

    /** Kolom untuk potongan tanpa kata petunjuk, dari bentuknya. */
    function classify(upcoming: Token[], i: number): Slot | 'skip' {
      const kept = trim(upcoming);
      if (!kept.length) return 'skip';
      const first = kept[0]!.word; const comma = tokens[i]!.sep <= 1 && i > 0;
      const inAddress = slot === 'destination' || slot === 'pickup' || slot === 'loose' || slot === 'place' || slot === 'placeAddress';
      // "Alamat penerima: Ds Kedungkumpul, Pak Harjo 0812...": orang yang nomornya langsung menyusul.
      if (start.labelled && inAddress && i > 0 && titled(kept) && isPerson(kept) && facts[tokens[i + upcoming.length]?.fact ?? -1]?.kind === 'phone') return start.slot === 'destination' && mode === 'SEND' ? 'recipient' : 'name';
      // Nilai berlabel "Alamat:" tetap satu alamat sampai habis, termasuk patokan sesudah komanya.
      if (start.labelled && inAddress && start.slot === slot && i > 0) return slot!;
      const score = addressScore(kept, regions);
      const shop = isShop(kept); const quantity = hasQuantity(kept);
      const goods = kept.some((token) => isGoods(token.word) || (token.word.length > 4 && isGoods(token.word.replace(/nya$/, ''))));
      const moves = mode === 'MARKET' && slot === 'place' && !comma && !LANDMARKS.has(first) && !filled('destination');
      if (inAddress && !moves && (comma || lineNumber - (pieces[pieces.length - 1]?.line ?? -9) <= 1) && (LANDMARKS.has(first) || /^(?:rt|rw|kec|kecamatan|kab|kabupaten|kel|kelurahan|ds|desa|dsn|blok|no|lt|lantai|patokan|cat|pagar)$/.test(first))) return slot!;
      if (inAddress && comma && score >= 2 && !(mode === 'MARKET' && slot === 'place' && score >= 3)) return slot!;
      // "Mas Bagus", "Pak Min": kata biasa tetap nama bila bergelar, berhuruf besar, dan berdiri sendiri; "Mas Budi, mau pesan" di awal chat menyapa admin.
      if (kept.length === 2 && HONORIFICS.has(first) && /^(?:ed|admin|caked)$/.test(kept[1]!.word)) return 'skip';
      if (titled(kept) && pieces.length === 0 && lineNumber === 1 && i <= 3 && tokens[i + upcoming.length]?.sep === 1 && tokens[i + upcoming.length]!.fact < 0) return 'skip';
      if (titled(kept) && kept.length === upcoming.length && kept[kept.length - 1]!.capital && isBreak(i + upcoming.length) && pieces.length > 0 && (!FILLERS.has(kept[1]!.word) || /^(?:pak|bu|bpk|ibu|bapak|mbah)$/.test(first))) return personSlot();
      // "nomer pak agus 0812...": nomornya milik orang itu.
      if (/^(?:no|nomor|nomer|nmr|wa|hp|telp)$/.test(first) && kept.length > 1 && isPerson(kept.slice(1))) { const owner = plain(kept.slice(1)); if (pieces.some((piece) => piece.slot === 'recipient' && plain(piece.tokens) === owner)) phoneSide = 'recipient'; return 'skip'; }
      if (/^(?:lt|lantai|kamar|ruang|ruangan|rt|rw|blok|bagian|bag)$/.test(first) && slot === 'name' && filled('destination')) return 'destination';
      if (slot === 'items' && kept.length > 1 && /^(?:ukuran|size|uk|rasa|varian|warna|level|lvl|merk|merek|tipe|type|seri|isi|extra|ekstra)$/.test(first)) return 'items';
      if (kept.every((token) => FILLERS.has(token.word) || COMMON_WORDS.has(token.word)) && score < 2 && !shop && !quantity) return 'skip';
      // "berkasnya ada di rumah": barang yang sudah disebut, hanya diterangkan letaknya.
      if (/(?:nya|ne)$/.test(first) && isGoods(first.replace(/(?:nya|ne)$/, '')) && filled('items') && kept.slice(1).every((token) => FILLERS.has(token.word) || COMMON_WORDS.has(token.word))) return 'skip';
      const named = isPerson(kept) && (titled(kept) || (namely(kept) && !(raw[i + upcoming.length] && tokens[i + upcoming.length]!.sep === 0)));
      if (mode === 'RIDE') {
        if (kept.every((token) => VEHICLES.has(token.word) || FILLERS.has(token.word) || PEOPLE.has(token.word) || COMMON_WORDS.has(token.word))) return 'skip';
        if (score >= 2 || shop) return 'loose';
        return named ? 'name' : 'note';
      }
      if (mode === 'MARKET') {
        if (shop && !quantity && !filled('place')) return 'place';
        if (LANDMARKS.has(first) && verb === 'buy' && filled('items') && !filled('place') && !quantity && kept.length > 1) return 'place';
        if (score >= 3 && !(goods && quantity)) return homeAddress();
        if (goods || quantity) return 'items';
        if (score >= 2) return homeAddress();
        if (named) return 'name';
        if ((slot === 'items' && comma) || (verb === 'buy' && !filled('items'))) return 'items';
        return line.list ? 'items' : 'unread';
      }
      if (mode === 'RANDOM' && !filled('items') && HELP.test(plain(kept))) return 'items';
      if (score >= 3 || (score >= 2 && !goods)) return mode === 'RANDOM' ? 'destination' : homeSlot();
      if (mode === 'RANDOM') return named && filled('items') ? 'name' : filled('items') && !comma ? 'note' : 'items';
      if (named) return personSlot();
      if (goods || quantity) return 'items';
      if (shop) return homeSlot();
      return slot === 'items' && comma ? 'items' : 'unread';
    }
    function homeAddress(): Slot { return mode !== 'MARKET' ? homeSlot() : filled('destination') && !filled('place') && verb === 'buy' ? 'place' : 'destination'; }
    function personSlot(): Slot { return mode === 'SEND' && side === 'recipient' ? 'recipient' : 'name'; }

    let i = 0;
    while (i < tokens.length) {
      const token = tokens[i]!;
      if (token.sep === 2) { flush(i); sentence++; }
      if (routes.has(i)) { flush(i); push('pickup', [token]); open('destination', i + 1, true); i += 2; continue; }
      if (token.fact >= 0) { flush(i); onFact(facts[token.fact]!, start.who ?? null); i++; continue; }
      const boundary = i === 0 || token.sep > 0 || tokens[i - 1]!.fact >= 0 || token.paren !== tokens[i - 1]!.paren;

      if (token.paren && token.paren !== tokens[i - 1]?.paren) {
        let to = i; while (to < tokens.length && tokens[to]!.paren === token.paren) to++;
        const inside = tokens.slice(i, to);
        const people = inside.filter((item) => item.fact < 0);
        if (people.length < inside.length && people.length && isPerson(trim(people))) {
          // "(Ibu Sofia, 0812...)": orang dan nomornya.
          flush(i); push(mode === 'SEND' && slot === 'destination' ? 'recipient' : 'name', people);
          const who: Side | null = pieces[pieces.length - 1]!.slot === 'recipient' ? 'recipient' : null;
          for (const item of inside) if (item.fact >= 0) onFact(facts[item.fact]!, who);
          i = to; continue;
        }
        if (people.length === inside.length) {
          // "(bpr)" keterangan; "(dewi)" nama bila langsung sesudah nomornya.
          const person = isPerson(trim(inside)) && (titled(trim(inside)) || inside[0]!.capital || (tokens[i - 1]?.fact ?? -1) >= 0);
          if (person && slot !== 'items' && slot !== 'place' && (slot !== 'pickup' || (mode === 'SEND' && titled(trim(inside)) && inside[inside.length - 1]!.capital)) && pending === null) { flush(i); push(mode === 'SEND' && slot === 'destination' ? 'recipient' : 'name', inside); i = to; continue; }
          if (current && !person) { i = to; continue; }
          if (current) { i = to; continue; }
        }
      }

      if (boundary && !(pending?.labelled)) {
        const upcoming = wholeRun(i);
        const saying = plain(upcoming);
        if (QUESTION.test(saying) && !upcoming.some((item, at) => at > 0 && raw[i + at]) && !hasQuantity(upcoming)) { flush(i); push('unread', upcoming); i += upcoming.length; continue; }
        if (NOTE_START.test(saying) || (mode !== 'SEND' && /^(?:nanti )?(?:ketemu|temui) /.test(saying)) || (ASKS.test(saying) && !hasQuantity(upcoming))) {
          flush(i);
          let to = i + 1;
          while (to < tokens.length && tokens[to]!.sep < 2 && tokens[to]!.fact < 0 && !(tokens[to]!.sep > 0 && raw[to] && strong(raw[to]!.kind) && validCue(raw[to]!, to, true)) && !(tokens[to]!.sep > 0 && raw[to]?.kind === 'to')) to++;
          push('note', tokens.slice(i, to));
          i = to; continue;
        }
      }

      const given = forWhom(i);
      if (given !== null) { i = given; continue; }

      const found = raw[i];
      if (found && !(pending?.labelled && i === 0 && !strong(found.kind)) && validCue(found, i)) {
        flush(i);
        applyCue(found, i);
        i = found.next;
        continue;
      }

      if (!current || boundary) {
        const keep = pending;
        flush(i);
        if (keep) i = openPending(keep, i); else {
          const upcoming = run(i);
          const owner = start.labelled ? 0 : ownerLength(upcoming);
          if (owner) {
            // "terno nang mbahku, mbah Sarmi ds Pule": orang sesudah tujuan adalah penerimanya.
            const receives = mode === 'SEND' && side === null && verb === 'deliver' && (slot === 'destination' || slot === 'recipient') && !filled('recipient');
            push(receives ? 'recipient' : personSlot(), tokens.slice(i, i + owner)); i += owner; open(receives ? 'destination' : homeAddress(), i, true); i++; continue;
          }
          const name = token.colon && slot === 'place' && verb === 'buy' ? 'items' : classify(upcoming, i);
          if (name === 'skip') { i += upcoming.length; continue; }
          const same = name === slot && !(name === 'name' || name === 'recipient');
          if (!same && !start.labelled) labelledSlot = false;
          open(name, i, !same);
          i++;
        }
        continue;
      }
      const moved = softSplit(i);
      if (moved) { flush(i); open(moved, i, true); }
      i++;
    }
    flush(tokens.length);
    if (pending) forced = typeof pending.slot === 'string' && !(pending.slot === 'buy' || pending.slot === 'deliver' || pending.slot === 'pick') && start.labelled ? pending.slot : null;

    function wholeRun(from: number): Token[] { let to = from + 1; while (to < tokens.length && tokens[to]!.sep === 0 && tokens[to]!.fact < 0) to++; return tokens.slice(from, to); }
    function push(name: Slot, part: Token[]): void {
      const kept = name === 'note' ? part : trim(part);
      if (!kept.length) return;
      const from = tokens.indexOf(kept[0]!);
      group++;
      pieces.push({ slot: name, text: value, from, to: from + kept.length, tokens: kept, all: tokens, line: lineNumber, sentence, group, labelled: false, list: line.list });
    }

    function applyCue(found: Cue, i: number): void {
      const upcoming = tokens[found.next] ? run(found.next) : [];
      labelledSlot = false;
      switch (found.kind) {
        case 'buy': case 'deliver': case 'pick': verb = found.kind; if (mode === 'MARKET') towards = false; pending = { slot: found.kind, labelled: false }; break;
        case 'name': pending = { slot: mode === 'SEND' && side === 'recipient' ? 'recipient' : 'name', labelled: true }; group++; break;
        case 'vehicle': pending = null; break;
        case 'self': pending = { slot: 'name', labelled: true }; group++; break;
        case 'outlet': pending = { slot: mode === 'MARKET' ? 'place' : mode === 'RANDOM' ? 'destination' : 'pickup', labelled: false }; group++; break;
        case 'sender': side = 'sender'; pending = { slot: 'name', labelled: false }; group++; break;
        case 'recipient': side = null; pending = { slot: 'recipient', labelled: false }; group++; break;
        case 'items': pending = { slot: 'items', labelled: false }; group++; break;
        case 'address': pending = { slot: mode === 'RIDE' ? (/^(?:posisi|lokasi)/.test(found.text) ? 'pickup' : 'loose') : homeSlot() === 'loose' ? 'destination' : homeSlot(), labelled: false }; group++; break;
        case 'to': case 'at': case 'from':
          // "ke ibu saya di desa Sumberjo": "di" menerangkan tujuan yang sudah ditunggu, bukan tempat ambil.
          if (found.kind === 'at' && pending?.slot === 'destination') break;
          pending = { slot: prepositionSlot(found.kind, upcoming, JAVANESE_PLACE.has(found.text), i), labelled: false, whole: found.kind === 'at' || JAVANESE_PLACE.has(found.text) }; group++; break;
      }
    }

    /** Mengisi kolom yang diminta kata petunjuk. Mengembalikan posisi berikutnya. */
    function openPending(wanted: { slot: Slot | Verb; labelled: boolean; whole?: boolean }, i: number): number {
      const upcoming = run(i); const kept = trim(upcoming);
      const skip = (): number => { pending = null; return i + upcoming.length; };
      if (wanted.slot === 'buy' || wanted.slot === 'deliver' || wanted.slot === 'pick') {
        if (!kept.length) { pending = null; return i + upcoming.length; }
        const score = addressScore(kept, regions); const shop = isShop(kept);
        const goods = kept.some((token) => isGoods(token.word));
        if (kept.every((token) => VEHICLES.has(token.word) || FILLERS.has(token.word))) return skip();
        if (mode === 'RIDE') {
          let from = i;
          while (from < i + upcoming.length && (PEOPLE.has(tokens[from]!.word) || FILLERS.has(tokens[from]!.word) || VEHICLES.has(tokens[from]!.word) || tokens[from]!.word === 'sekolah')) from++;
          const rest = tokens.slice(from, i + upcoming.length);
          if (!rest.length || (addressScore(rest, regions) < 2 && !isShop(rest))) return skip();
          open(wanted.slot === 'deliver' ? 'destination' : 'pickup', from, true);
          return from + 1;
        }
        if (mode === 'RANDOM') { open('items', i, true); return i + 1; }
        if (wanted.slot === 'buy') { if (shop && !hasQuantity(kept) && !filled('place')) { open('place', i, true); return i + 1; } open('items', i, true); return i + 1; }
        if (mode === 'SEND') {
          if (wanted.slot === 'deliver' && titled(kept)) { open('recipient', i, true); return i + 1; }
          if (score >= 2 && !goods) { open(wanted.slot === 'deliver' ? 'destination' : 'pickup', i, true); return i + 1; }
          if (kept.every((token) => PEOPLE.has(token.word) || FILLERS.has(token.word) || COMMON_WORDS.has(token.word)) && !goods) return skip();
          open('items', i, true); return i + 1;
        }
        // Ed Food dan Ed Shop: "Kirim Bank Jatim lt 2" alamat, "kirim nasi kotak 5" pesanan.
        if (wanted.slot === 'deliver') { if (score < 2 && (goods || hasQuantity(kept))) open('items', i, true); else open('destination', i, true); return i + 1; }
        if (shop || score >= 2) { open('place', i, true); return i + 1; }
        if (goods) { open('items', i, true); return i + 1; }
        return skip();
      }
      const name = wanted.slot;
      if (!wanted.labelled && !kept.length) { return i + upcoming.length; }
      // "ambil di mbak Lilik Sidokumpul": orang yang didatangi bagian dari alamat ambil, bukan nama pelanggan.
      if ((name === 'destination' || (name === 'pickup' && !wanted.whole)) && mode === 'SEND') {
        // "ke bu siti perum graha indah": orang dulu, lalu alamatnya. "dari saya" tidak menyebut tempat.
        let people = titled(kept) ? personLength(kept) : ownerLength(kept);
        while (people > 2 && regions && mentionsRegion(kept[people - 1]!.word, regions)) people--;
        if (kept.every((token) => PEOPLE.has(token.word) || FILLERS.has(token.word))) { if (name === 'destination') { open('recipient', i, true); flush(i + upcoming.length); } else pending = null; if (name === 'destination') pending = { slot: 'destination', labelled: false }; return i + upcoming.length; }
        if (people > 0 && !wanted.labelled) {
          const from = tokens.indexOf(kept[0]!);
          open(name === 'destination' ? 'recipient' : 'name', from, true);
          flush(from + people);
          if (from + people < i + upcoming.length) open(name, from + people, true); else pending = { slot: name, labelled: false };
          return from + people + (from + people < i + upcoming.length ? 1 : 0);
        }
      }
      if (name === 'name' || name === 'recipient') {
        let count = personLength(kept, wanted.labelled) || (wanted.labelled ? Math.min(kept.length, 5) : 0);
        // "atas nama kelas xi tkj 2": angka penutup milik namanya, bukan jumlah pesanan.
        if (wanted.labelled && count === kept.length - 1 && /^\d{1,2}$/.test(kept[count]!.word)) count++;
        if (!count) { pending = null; const guess = classify(upcoming, i); if (guess === 'skip') return i + upcoming.length; open(guess, i, true); return i + 1; }
        const from = tokens.indexOf(kept[0]!);
        labelledSlot = wanted.labelled;
        open(name, from, true); flush(from + count);
        return from + count;
      }
      labelledSlot = wanted.labelled;
      open(name, i, false);
      return i + 1;
    }

    /**
     * "... di warung barokah buat Rina di jl mawar 2", "... untuk acara kantor": sesudah pesanan atau tempat beli, "buat" dan "untuk" menyebut penerima,
     * alamat antar, atau keperluannya. Mengembalikan posisi berikutnya, atau null bila kata itu bagian dari barangnya ("obat untuk batuk").
     */
    function forWhom(i: number): number | null {
      if (mode !== 'MARKET' || !current || i === current.from || tokens[i]!.sep > 0 || !/^(?:untuk|buat|utk|kanggo|gawe)$/.test(tokens[i]!.word)) return null;
      if (current.slot !== 'place' && current.slot !== 'items') return null;
      const after = run(i).slice(1); const next = i + 1;
      if (!after.length) return null;
      const count = personLength(after);
      if (count > 0 && !after.slice(0, count).every((token) => PEOPLE.has(token.word)) && (titled(after) || after[0]!.capital || raw[next + count]?.kind === 'at')) {
        flush(i); push('name', after.slice(0, count)); towards = true;
        if (addressScore(after.slice(count), regions) >= 2 && !filled('destination')) { open('destination', next + count, true); return next + count + 1; }
        return next + count;
      }
      if (addressScore(after, regions) >= 2 && !filled('destination')) { flush(i); open('destination', next, true); return next + 1; }
      if (current.slot === 'items' && !hasQuantity(tokens.slice(current.from, i))) return null;
      flush(i); push('note', [tokens[i]!, ...after]); towards = true;
      return next + after.length;
    }
    /** Kolom baru yang dimulai di tengah kalimat tanpa kata petunjuk: "ayam geprek 2 perum graha indah A2", "jl ki sarmidi 4 bu Retno". */
    function softSplit(i: number): Slot | null {
      const word = tokens[i]!.word; const before = tokens[i - 1]!.word; const here = current!.slot;
      if (tokens[i]!.paren) return null;
      const rest = run(i);
      if (here === 'items' && mode !== 'RANDOM') {
        if ((STREET.has(word) && rest.length > 1) || /^(?:rumahku|rmhku|omahku|nggonku|kosku)$/.test(word)) return mode === 'MARKET' ? (verb === 'buy' && !filled('place') && laterDestination(i) ? 'place' : homeAddress()) : homeSlot();
        if (mode === 'MARKET' && (SHOP_START.has(word) && rest.length > 1 && !filled('place') && !isGoods(before))) return 'place';
        if (mode === 'MARKET' && LANDMARKS.has(word) && /^(?:depan|dpn|belakang|samping|sebelah|dekat|dkt|seberang|pojok|ngarep|mburi|cedak)$/.test(word) && rest.length > 1 && !filled('place')) return 'place';
        return null;
      }
      if (here === 'place' && slotBefore() === 'items' && (/^\d/.test(word) && hasQuantity(tokens.slice(i, i + 2))) && !/^(?:no|gg|gang|rt|rw|blok|jl|lt|km|sd|sdn|smp|smpn|sma|sman|unit)$/.test(before) && tokens[i + 1] && !tokens[i + 1]!.sep && /^(?:bungkus|porsi|bks|cup|gelas|kotak|box|pcs|biji|buah)$/.test(tokens[i + 1]!.word)) return 'items';
      if ((here === 'destination' || here === 'loose') && HONORIFICS.has(word) && i - current!.from >= 2 && !HOUSE_OF.has(before) && !tokens.slice(current!.from, i).some((token) => PEOPLE.has(token.word) && !/^(?:saya|sy|aku|kami|kita|kulo)$/.test(token.word)) && !HONORIFICS.has(before) && personLength(rest) === trimTail(rest).length && titled(rest)) return mode === 'SEND' ? 'recipient' : 'name';
      return null;
    }
    function trimTail(part: Token[]): Token[] { let to = part.length; while (to > 1 && TAIL.has(part[to - 1]!.word) && !HONORIFICS.has(part[to - 2]!.word)) to--; return part.slice(0, to); }
    function slotBefore(): Slot | null { return pieces[pieces.length - 1]?.slot ?? null; }
    function laterDestination(i: number): boolean { return raw.some((item, at) => at > i && item !== null && (item.kind === 'deliver' || item.kind === 'to')); }
  }

  function label(found: Label, value: string, name: string, line: ChatLine): void {
    const who = found.side ?? side;
    const into = (target: Slot): void => { if (value) read(value, line, { slot: target, labelled: true }); else { forced = target; slot = target; labelledSlot = true; group++; } };
    forced = null;
    switch (found.key) {
      case 'service': if (value && !service.code) idle.push(name + ': ' + value); return;
      case 'count': case 'unit': case 'parking': case 'tariff': case 'route': if (value && !state(found.key, value)) idle.push(name + ': ' + value); return;
      // "Penumpang: 1" jumlah orang, "Penumpang: Oki" namanya.
      case 'name': if (mode === 'SEND' && /penumpang/i.test(name)) { idle.push(name + ': ' + value); return; }
        if (/^\s*\d{1,2}\s*(?:orang|org)?\s*$/i.test(value)) { facts.push({ kind: 'people', value: Number.parseInt(value, 10), text: value }); return; } if (found.side) side = found.side; into(who === 'recipient' && mode === 'SEND' ? 'recipient' : 'name'); return;
      case 'phone': if (/^\+?[\d\s().-]+$/.test(value) && !findDraftWhatsapp(value)) { onFact({ kind: 'badPhone', text: value }, who); return; }
        if (value) read(value, line, { slot: null, phoneLabel: true, who }); else phoneSide = who; return;
      case 'side': side = found.side; slot = null; verb = null; if (value) read(value, line, { slot: null }); return;
      case 'kin': if (mode === 'SEND') { if (value) read(value, line, { slot: 'recipient', labelled: true, who: 'recipient' }); } else read(name + ' ' + value, line, { slot: null }); return;
      case 'address': into(mode === 'SEND' && who === 'sender' ? 'pickup' : mode === 'RIDE' ? 'loose' : 'destination'); return;
      case 'pickup': case 'destination': {
        // "Dari: Yanto", "Ke: Mbak Ririn" menyebut orangnya; alamatnya menyusul di baris berikutnya.
        const tokens = trim(tokenize(value));
        if (mode === 'SEND' && /^(?:dari|dr|ke|kepada|untuk|buat)$/i.test(name.trim()) && (!value || (isPerson(tokens) && (titled(tokens) || !(regions && mentionsRegion(value, regions)))))) { side = found.key === 'pickup' ? 'sender' : 'recipient'; slot = null; verb = null; if (value) read(value, line, { slot: side === 'recipient' ? 'recipient' : 'name', labelled: true }); return; }
        into(found.key === 'destination' ? 'destination' : mode === 'MARKET' ? 'place' : mode === 'RANDOM' ? 'destination' : 'pickup'); return;
      }
      case 'outlet': if (/^(?:beli|pesan|order)$/i.test(name.trim()) && !isShop(tokenize(value))) { into('items'); return; } {
        // "restu bundo - rendang daging(4)": pesanan yang ikut ditulis di kolom tempat beli.
        const cut = mode === 'MARKET' ? /\s+-\s+|,\s*/.exec(value) : null; const rest = cut ? tokenize(value.slice(cut.index + cut[0].length)) : [];
        if (!cut || !rest.some((token) => isGoods(token.word)) || !hasQuantity(rest) || addressScore(rest, regions) >= 2) { into('place'); return; }
        read(value.slice(0, cut.index), line, { slot: 'place', labelled: true }); read(value.slice(cut.index + cut[0].length), line, { slot: 'items', labelled: true }); return;
      }
      case 'outletAddress': into(mode === 'MARKET' ? 'placeAddress' : 'pickup'); return;
      case 'items': into('items'); return;
      case 'notes': slot = 'note'; if (value) notes.push({ text: value, order: pieces.length }); forced = 'note'; return;
      case 'hint': if (value) notes.push({ text: name + ': ' + value, order: pieces.length }); else forced = 'note'; return;
      case 'payment': case 'payer': case 'link': {
        const before = facts.length;
        const text = /^(?:pengirim|penerima)/i.test(value) ? 'ongkir dibayar ' + value : value;
        peel(text, facts, { now, ride: false });
        for (const fact of facts.slice(before)) onFact(fact, null);
        return;
      }
      case 'when': { const when = findWhen(value, now, { label: true }); if (when) { facts.push({ kind: 'when', text: when.text }); whenTexts.push(when.text); } else if (value) notes.push({ text: name + ': ' + value, order: pieces.length }); return; }
      case 'people': { const count = /\d{1,2}/.exec(value); if (count) facts.push({ kind: 'people', value: Number(count[0]), text: value }); return; }
      case 'region': destinationHint = value; return;
      case 'origin': originHint = value; return;
      case 'area': area.push(name + ' ' + value); return;
      case 'total': { const amount = readAmount(value); if (amount !== null) facts.push({ kind: 'total', value: amount, text: value }); return; }
    }
  }

  /** Isian khusus format admin; nilai yang tidak pasti ("kira-kira Rp 5.000") tidak dipakai. */
  function state(key: 'count' | 'unit' | 'parking' | 'tariff' | 'route', value: string): boolean {
    const code = value.trim().toUpperCase().replace(/[\s-]+/g, '_');
    if (key === 'count') { const count = /^\d{1,4}$/.test(code) ? Number(code) : 0; if (count < 1) return false; stated.count = count; return true; }
    if (key === 'unit') { if (value.length > 60) return false; stated.unit = value; return true; }
    if (key === 'parking') { const amount = readParking(value); if (amount === null) return false; stated.parking = amount; return true; }
    if (key === 'tariff') { if (code !== 'LAMKOT' && code !== 'NO_LAMKOT') return false; stated.tariff = code; return true; }
    if (code !== 'BEDA_ARAH' && code !== 'SEARAH' && code !== 'SEJALAN') return false;
    stated.route = code; return true;
  }

  for (const line of chat.lines) {
    lineNumber++; sentence++;
    if (STATUS_TALK.test(line.text.toLowerCase())) { notes.push({ text: line.text, order: pieces.length }); continue; }
    if (ASKING_ADVICE.test(line.text) && !/\d/.test(line.text)) { idle.push(line.text); continue; }
    const parts = splitLabels(line.text);
    if (forced === 'note' && parts.length === 1 && !parts[0]!.label) {
      // Catatan berlabel berlanjut sampai label berikutnya.
      if (!trim(tokenize(line.text)).length) continue;
      notes.push({ text: line.text, order: pieces.length });
      continue;
    }
    for (const part of parts) {
      if (part.label) { label(part.label, part.text, part.raw, line); continue; }
      const wanted: Slot | null = forced; forced = null;
      if (wanted) read(part.text, line, { slot: wanted, labelled: true });
      else if (slot === 'items' && labelledSlot && line.list) read(part.text, line, { slot: 'items', labelled: true });
      else read(part.text, line, { slot: null });
    }
  }
  return finish();

  function finish(): ChatReading {
    type Group = { slot: Slot; pieces: Piece[]; labelled: boolean };
    const groups: Group[] = [];
    for (const piece of pieces) {
      const last = groups[groups.length - 1];
      if (last && last.pieces[0]!.group === piece.group && last.slot === piece.slot) last.pieces.push(piece); else groups.push({ slot: piece.slot, pieces: [piece], labelled: piece.labelled });
    }
    const textOf = (parts: readonly Piece[]): string => {
      const runs: { text: string; tokens: Token[]; all: Token[]; to: number }[] = [];
      for (const piece of parts) {
        const last = runs[runs.length - 1];
        // Bersebelahan di baris yang sama: dipotong sekaligus supaya koma dan kurungnya tetap seperti aslinya.
        if (last && last.all === piece.all && last.to === piece.from) { last.tokens = [...last.tokens, ...piece.tokens]; last.to = piece.to; } else runs.push({ text: piece.text, tokens: piece.tokens, all: piece.all, to: piece.to });
      }
      return runs.map((item, i) => (i ? (item.tokens[0]!.paren ? ' ' : ', ') : '') + sliceOf(item.text, item.tokens)).join('');
    };
    const contentWords = (value: string): string[] => value.toLowerCase().split(/[^a-z0-9]+/).filter((word) => word && !GENERIC_PLACE.has(word));
    const unread: string[] = [];
    const pick = (name: Slot, field: ChatField): string | null => {
      const options_ = groups.filter((item) => item.slot === name).map((item) => ({ text: textOf(item.pieces), labelled: item.labelled, beside: phones.some((phone) => { const at = pieces.indexOf(item.pieces[0]!); return pieces[at]!.line === phone.line && pieces[at]!.sentence === phone.sentence && (at === phone.piece || at === phone.piece + 1); }) })).filter((item) => item.text);
      const named = options_.filter((item) => contentWords(item.text).some((word) => !PEOPLE.has(word)));
      const beside = name === 'name' ? options_.find((item) => item.beside) : undefined;
      const best = options_.find((item) => item.labelled) ?? beside ?? named.find((item) => !CITIES.has(item.text.toLowerCase())) ?? named[0] ?? options_[0];
      if (!best) return null;
      const have = new Set(contentWords(best.text));
      for (const other of options_) {
        // Patokan yang disebut belakangan ("lt 1", "sebelah indomaret") melengkapi alamatnya.
        if (other !== best && (name === 'destination' || name === 'pickup') && LANDMARKS.has(tokenize(other.text)[0]?.word ?? '')) { best.text += ', ' + other.text; continue; }
        if (other === best || contentWords(other.text).every((word) => have.has(word) || PEOPLE.has(word) || CITIES.has(word))) continue;
        unread.push(other.text);
        check(field, 'Di chat juga tertulis "' + other.text + '".');
      }
      return best.text;
    };

    // "Sate Madura Cak Holis / Jl Basuki Rahmat / antar: Jl Kusuma Bangsa": alamat tepat di bawah nama tempat adalah alamat tempat itu.
    if (mode === 'MARKET' && groups.filter((item) => item.slot === 'destination').length > 1) for (const [i, item] of groups.entries()) {
      const above = groups[i - 1];
      if (item.slot === 'destination' && !item.labelled && above?.slot === 'place' && item.pieces[0]!.line === above.pieces[above.pieces.length - 1]!.line + 1 && !splitPlace(textOf(above.pieces)).address) { item.slot = 'placeAddress'; break; }
    }

    // Alamat tanpa petunjuk arah mengisi kolom yang masih kosong.
    const vacant = (name: Slot): boolean => !groups.some((item) => item.slot === name && contentWords(textOf(item.pieces)).length > 0);
    for (const item of groups.filter((entry) => entry.slot === 'loose')) {
      item.slot = mode === 'RIDE' || mode === 'SEND' ? (vacant('pickup') && (!vacant('destination') || groups.filter((entry) => entry.slot === 'loose').length > 1) ? 'pickup' : vacant('destination') ? 'destination' : vacant('pickup') ? 'pickup' : 'unread') : vacant('destination') ? 'destination' : vacant('place') ? 'place' : 'unread';
    }

    // "Pengirim: Toko Sari / Ambil: Jl Uji 1": toko itu nama pengirimnya, bukan alamat ambil kedua.
    if (mode === 'SEND' && !groups.some((item) => item.slot === 'name')) {
      const senders = groups.filter((item) => item.slot === 'pickup'); const shop = senders.find((item) => isShop(item.pieces[0]!.tokens) && !splitPlace(textOf(item.pieces)).address);
      if (shop && senders.some((item) => item !== shop && addressScore(item.pieces[0]!.tokens, regions) >= 2)) shop.slot = 'name';
    }

    let destination = pick('destination', 'destination');
    const pickupText = pick('pickup', 'pickup');
    const placeText = pick('place', 'outlet'); const placeAddress = pick('placeAddress', 'pickup');
    let place = splitPlace(placeText);
    // "mogok di jl raya deket, belikan bensin": alamat tanpa nama toko, sedangkan tujuan antarnya tidak ada.
    if (mode === 'MARKET' && !destination && !place.outlet && place.address && !groups.some((item) => item.slot === 'place' && item.labelled) && STREET.has(tokenize(place.address)[0]?.word ?? '')) { destination = place.address; place = { outlet: null, address: null }; check('destination', 'Tidak jelas ini alamat antar atau tempat beli.'); }
    const pickup = mode === 'MARKET' ? { outlet: place.outlet, address: [place.address, placeAddress].filter(Boolean).join(', ') || pickupText } : { outlet: null, address: mode === 'RIDE' && pickupText ? pickupText : [placeText, pickupText].filter(Boolean).join(', ') || null };
    if (mode === 'RIDE' && pickupText && placeText) unread.push(placeText);
    for (const [field, value] of [['outlet', pickup.outlet], ['pickup', pickup.address], ['destination', destination]] as const) if (value && /\b(?:atau|atw|utowo)\b/i.test(value)) check(field, 'Ada dua pilihan di chat. Tanyakan yang dipakai.');
    // "antar ke rumah" belum menyebut di mana rumahnya.
    if (destination && !contentWords(destination).length) { check('destination', 'Di chat hanya tertulis "' + destination + '".'); destination = null; }
    if (pickup.address && !pickup.outlet && !contentWords(pickup.address).length) { check('pickup', 'Di chat hanya tertulis "' + pickup.address + '".'); pickup.address = null; }

    const itemPieces: ItemPiece[] = pieces.filter((piece) => piece.slot === 'items').map((piece, i, list) => {
      const before = list[i - 1];
      const near = before && before.all === piece.all;
      return { line: piece.text, tokens: piece.tokens, gap: !before || before.line !== piece.line ? 'line' : near && piece.tokens[0]!.sep === 0 ? 'none' : piece.tokens[0]!.sep === 2 ? 'line' : 'comma' };
    });
    let items = withoutRepeats(splitItems(itemPieces));
    if (mode === 'MARKET' && pickup.outlet) {
      const outlet = pickup.outlet.toLowerCase();
      // "mau order geprek ... Geprek Bensu, paket 1": kata yang hanya mengulang nama tempatnya bukan pesanan tersendiri.
      if (items.length > 1) items = items.filter((item) => /\d/.test(item) || !outlet.split(/\s+/).includes(item.toLowerCase()));
      // "nasi boranan bu Sih, 4 bungkus lauk ayam": nama makanannya ada di nama tempatnya.
      const menu = /^((?:[\p{L}-]+ ){1,3}?)(?:pak|bu|cak|mbak|mak|mbok|mas|ning|wak)\b/iu.exec(pickup.outlet)?.[1]?.trim();
      if (menu && items[0] && FOOD_WORDS.has(menu.split(' ')[0]!.toLowerCase()) && /^\d+\s*(?:bungkus|porsi|bks|kotak|box|cup|gelas|mangkok)\b/i.test(items[0])) items[0] = menu + ' ' + items[0];
    }

    if (mode === 'MARKET' && !pickup.outlet && !pickup.address) {
      const menu = items.join(' ; '); const brand = FOOD_BRANDS.find((item) => item.length > 4 && new RegExp('(?:^|[^a-z0-9])' + item.replace(/[.]/g, '\\.') + '(?![a-z0-9])', 'i').test(menu));
      const owned = /(?:^|; )((?:[\p{L}-]+ ){1,3}(?:pak|bu|cak|mbak|mak|mbok|mas|ning|wak|pakde|bude|haji|hj)\.? [\p{L}]+)(?= \d| x\d|$|;)/iu.exec(menu)?.[1];
      if (!brand && owned && FOOD_WORDS.has(owned.split(' ')[0]!.toLowerCase())) { pickup.outlet = owned; check('outlet', 'Nama tempat dibaca dari nama menunya.'); }
      if (brand) { const at = menu.toLowerCase().indexOf(brand); pickup.outlet = menu.slice(at, at + brand.length); check('outlet', 'Nama tempat dibaca dari nama menunya.'); }
    }

    let name = pick('name', 'customer_name'); let recipientName = mode === 'SEND' ? pick('recipient', 'recipient_name') : null;
    if (mode !== 'SEND' && !name) name = pick('recipient', 'customer_name');
    // "kirim ke bu Rahma jl kombes duryat 7": tanpa nama lain, orang yang dituju adalah pelanggannya.
    if (mode === 'MARKET' && !name && destination) { const tokens = tokenize(destination); const count = titled(tokens) ? personLength(tokens) : 0; if (count > 1 && count < tokens.length) name = sliceOf(destination, tokens.slice(0, count)); }
    if (!name && chat.sender) { name = chat.sender; check('customer_name', 'Nama diambil dari nama kontak WhatsApp.'); }
    recipientName = recipientName ? cleanName(recipientName) : null; name = name ? cleanName(name) : null;

    let customerPhone: string | null = null; let recipientPhone: string | null = null; const extraPhones: string[] = [];
    const unique = phones.filter((phone, i) => phones.findIndex((other) => other.value === phone.value) === i);
    for (const phone of unique) {
      const near = pieces[phone.piece];
      const nextPiece = pieces.find((piece, i) => i > phone.piece && piece.sentence === phone.sentence);
      const owner: 'customer' | 'recipient' = mode !== 'SEND' ? 'customer'
        : phone.who === 'recipient' ? 'recipient' : phone.who === 'sender' || phone.who === 'self' ? 'customer'
          : near && near.sentence === phone.sentence && near.slot === 'name' ? 'customer'
            : near && near.sentence === phone.sentence && pieces.some((piece) => piece.slot === 'recipient' && piece.sentence === phone.sentence) && !recipientPhone ? 'recipient'
              : nextPiece?.slot === 'recipient' ? 'recipient' : 'customer';
      if (owner === 'recipient' && !recipientPhone) recipientPhone = phone.value; else if (owner === 'customer' && !customerPhone) customerPhone = phone.value; else extraPhones.push(phone.value);
    }
    if (!customerPhone && chat.senderPhone && chat.senderPhone !== recipientPhone) customerPhone = chat.senderPhone;

    const paid = new Set(facts.flatMap((fact) => (fact.kind === 'payment' ? [fact.value] : [])));
    if (paid.size > 1) check('payment', 'Di chat disebut tunai dan transfer.');
    const payers = new Set(facts.flatMap((fact) => (fact.kind === 'payer' ? [fact.value] : [])));
    const people = facts.find((fact) => fact.kind === 'people'); const total = facts.find((fact) => fact.kind === 'total'); const link = facts.find((fact) => fact.kind === 'link');
    const schedule = whenTexts.length ? findWhen(whenTexts.join(' '), now, { label: true }) : null;
    if (schedule && !schedule.now && !schedule.at) check('schedule', 'Jamnya belum disebut.'); else if (schedule && !schedule.sure) check('schedule', 'Tidak tertulis pagi atau sore, atau jamnya kurang jelas.');

    const region = destinationHint || destination || area.length ? readHint(destinationHint, [destination, ...area].filter(Boolean).join(', ')) : { ...NO_REGION };
    const pickupSource = [pickup.outlet, pickup.address].filter(Boolean).join(', ');
    const pickupRegion = originHint || pickupSource ? readHint(originHint, pickupSource) : { ...NO_REGION };
    if (region.reason) check('destination_region', region.reason);
    // "antar ke Plosowahyu": regionnya jelas, tetapi driver belum tahu rumahnya.
    if (destination && mode !== 'RIDE' && region.name) { const known = new Set(wordsOf(region.name)); if (wordsOf(destination).every((word) => known.has(word) || REGION_WORDS.has(word))) check('destination', ONLY_REGION); }
    if (pickupRegion.reason && (mode === 'SEND' || mode === 'RIDE')) check('pickup_region', pickupRegion.reason);

    const noteTexts = [...notes.map((note) => ({ text: note.text, order: note.order - 0.5 })), ...pieces.flatMap((piece, order) => (piece.slot === 'note' ? [{ text: sliceOf(piece.text, piece.tokens), order }] : []))].sort((a, b) => a.order - b.order).map((note) => restore(note.text)).filter(Boolean);
    if (extraPhones.length) noteTexts.push('Nomor lain: ' + extraPhones.join(', '));
    unread.push(...groups.filter((item) => item.slot === 'unread').map((item) => textOf(item.pieces)));

    return {
      service, customer: { name, phone: customerPhone }, recipient: { name: recipientName, phone: recipientPhone },
      pickup: { ...pickup, region: pickupRegion }, destination: { address: destination, region },
      items, payment: paid.size === 1 ? [...paid][0]! : null, payer: payers.size === 1 ? [...payers][0]! : null,
      passengers: people && people.kind === 'people' && people.value > 0 ? people.value : null, schedule, purchase: total && total.kind === 'total' ? total.value : null,
      notes: [...new Set(noteTexts)], link: link ? link.text : null, stated, checks, unread: [...idle, ...unread].map(restore).filter(Boolean),
    };
  }

  function readHint(hint: string, address: string): RegionReading {
    // Tanpa daftar region (belum termuat), yang ditulis di label "Region tujuan" tetap diteruskan untuk dicocokkan oleh form.
    if (!regions) return { ...NO_REGION, name: hint || null };
    const named = hint ? readRegion(hint, regions) : null;
    return named?.name ? named : readRegion(address, regions);
  }

  /** Fakta yang sudah dicabut dikembalikan ke tulisan aslinya di dalam catatan. */
  function restore(value: string): string {
    return [...value].map((char) => { const code = char.charCodeAt(0) - 0xe100; return code >= 0 && code < 400 && facts[code] ? facts[code]!.text : char; }).join('').replace(/\s+/g, ' ').trim();
  }
}

/** "kirim dokumen penting, jemput dokumen di ...": barang yang sama disebut dua kali cukup ditulis sekali, dengan sebutan yang paling lengkap. */
function withoutRepeats(items: string[]): string[] {
  const words_ = items.map((item) => new Set(item.toLowerCase().split(/[^\p{L}\p{N}]+/u).map((word) => (word.length > 6 ? word.replace(/nya$/, '') : word)).filter(Boolean)));
  return items.filter((_, i) => !words_.some((other, j) => j !== i && other.size >= words_[i]!.size && (other.size > words_[i]!.size || j < i) && [...words_[i]!].every((word) => other.has(word)) && ![...other].some((word) => /\d/.test(word) && !words_[i]!.has(word))));
}

const PLACE_ADDRESS = new Set([...STREET, ...words('depan depane belakang samping sebelah dekat deket dkt seberang sebrang pojok ngarep mburi cedak utara selatan timur barat timure lor kidul wetan kulon depannya belakangnya sampingnya sebelahnya seberangnya dekatnya timurnya baratnya utaranya selatannya pojoknya')]);
/** "bakso pak man jl kusuma bangsa" menjadi nama tempat dan alamatnya. */
function splitPlace(value: string | null): { outlet: string | null; address: string | null } {
  if (!value) return { outlet: null, address: null };
  const tokens = tokenize(value);
  const at = tokens.findIndex((token) => PLACE_ADDRESS.has(token.word));
  const shop = isShop(tokens);
  if (at === 0) return { outlet: null, address: value };
  if (at < 0) return shop || !ADDRESS_START.has(tokens[0]?.word ?? '') ? { outlet: value, address: null } : { outlet: null, address: value };
  return { outlet: sliceOf(value, tokens.slice(0, at)) || null, address: sliceOf(value, tokens.slice(at)).replace(/^\(([^()]*)\)$/, '$1') || null };
}

function cleanName(value: string): string | null {
  const all = tokenize(value);
  const tokens = (all.length === 2 && PEOPLE.has(all[0]!.word) ? all : trim(all)).filter((token) => token.word !== '=');
  // "kelas xi tkj 2", "Budi 2": angka pendek di ujung bagian dari namanya; angka lain sisa nomor telepon.
  const kept = tokens.filter((token, i) => !/^\d/.test(token.word) || (i > 0 && i === tokens.length - 1 && /^\d$/.test(token.word))).slice(0, 6);
  const text = sliceOf(value, kept).replace(/^\(([^()]*)\)$/, '$1').replace(/^["'().\s-]+|["'(.,\s-]+$/g, '').trim();
  return text.length >= 2 ? text.slice(0, 120) : null;
}
