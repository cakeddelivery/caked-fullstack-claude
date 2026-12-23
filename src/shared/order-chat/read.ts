import { readAmount } from './amount.js';
import { cleanChat, type ChatLine } from './clean.js';
import { peel, type Fact } from './facts.js';
import { hasQuantity, isGoods, splitItems, type ItemPiece } from './items.js';
import { splitLabels, type Label, type Side } from './labels.js';
import { mentionsRegion, readRegion, type RegionIndex, type RegionReading } from './regions.js';
import { guessService, type ChatService, type ServiceGuess } from './service.js';
import { sliceOf, tokenize, type Token } from './tokens.js';
import { findWhen, type ChatWhen } from './when.js';
import { ADDRESS_START, BRANDS, COMMON_WORDS, FILLERS, FOOD_WORDS, GOODS_WORDS, HONORIFICS, LANDMARKS, MODIFIERS, NUMBER_WORDS, SHOP_START } from './words.js';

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
  checks: ChatCheck[];
  unread: string[];
};
export type ReadOptions = { now?: Date; service?: ChatService | null; available?: readonly string[]; regions?: RegionIndex | null };

type Mode = 'MARKET' | 'SEND' | 'RIDE' | 'RANDOM';
type Slot = 'items' | 'place' | 'placeAddress' | 'pickup' | 'destination' | 'loose' | 'name' | 'recipient' | 'note' | 'unread';
type Verb = 'buy' | 'deliver' | 'pick';
type CueKind = Verb | 'to' | 'at' | 'from' | 'name' | 'sender' | 'recipient' | 'address' | 'items';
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
  cue('name', 'a\\s?[./]\\s?n\\.?|an\\.?|(?:atas|ats)\\s*nama(?:nya)?|nama(?:nya|ku)?(?:\\s+(?:saya|aku|pemesan(?:nya)?|pelanggan|penumpang))?|hub(?:ungi)?\\.?|cp\\.?'),
  cue('pick', '(?:di\\s?|nge?|meng?|n)?(?:ambil|ambl|jemput|jmput|jupuk|papak|papag|pethuk)' + VERB_TAIL + '|mapak|methuk|pick\\s?up|penjemputan|pengambilan'),
  cue('deliver', '(?:di\\s?|nge?|meng?|n)?(?:antar|anter|ater|kirim|krim|krm)' + VERB_TAIL + '(?:\\s+(?:pulang|balik))?|(?:di)?tern(?:o|okno|one|ok|okne|ake)|diteraken|drop(?:\\s?off)?|pengantaran|pengiriman|kiriman|(?:muleh|pulang|balik|mulih)(?=\\s+(?:ke|nang|ten|teng|menyang)\\s)|bawa(?:kan|in|no)?(?=\\s+(?:ke|nang)\\s)'),
  cue('buy', '(?:(?:nitip|titip)\\s+)?(?:di\\s?|mem|me|nge|n)?(?:beli|bli|pesan|pesen|psn|psen|order|ordr|belanja|blanja)' + VERB_TAIL + '|(?:nitip|titip)|(?:t|n|nu)uk[uo]?(?:kno|kne|no|ne|kan|ke|ake|en|o)?|tukok(?:no|ne|ke|ake|kan)?|tumbas(?:aken|no|ne|e)?|mundhut|(?:cari|golek)(?:kan|in|no)'),
  cue('address', '(?:alamat|almt|alamt|almat)(?:nya|e|ku)?(?:\\s+(?:saya|rumah|lengkap(?:nya)?|pengantaran|pengiriman|antar|kirim|tujuan|di|ten|nang|ndek))*|(?:lokasi|posisi)(?:nya|ne|ku)?(?:\\s+(?:saya|di|nang|ten|ndek|sekarang))*'),
  cue('items', '(?:pesanan|pesenan|orderan|belanjaan|barang|brg|isi)(?:nya|e|ku|ne)(?:\\s+(?:itu|iku|berupa|yaitu))?|(?:pesanan|pesenan|orderan|belanjaan)'),
  cue('from', 'dari|dri|soko|saka|saking|seko|dr'),
  cue('to', 'ke|menuju|menyang|tujuan(?:nya)?(?:\\s+(?:ke|di))?|nang|ning|teng|ten|k'),
  cue('at', 'di|ndek|ndik|ndk|dek|d'),
];
const JAVANESE_PLACE = words('nang ning teng ten');
/** "di kiri", "ke utara", "di bungkus": kata depan di dalam alamat atau keterangan, bukan petunjuk kolom baru. */
const DIRECTIONS = words('kiri kanan utara selatan timur barat dalam dalem pojok atas bawah arah lor kidul wetan kulon kiwo tengen ngarep mburi samping sana mana dua tiga satu ujung sebelah jalan');
const DONE_TO_GOODS = words('pisah bungkus goreng bakar potong tambah kasih kasi campur masak bayar tunggu cek hubungi kabari rebus iris bikin buat pake pakai ganti jadi isi');
const ROUTE = words('masuk lurus belok mentok arah jarak sampai meter mtr m km sebelum setelah sesudah naik turun geser');
const STREET = words('jl jln jalan jlan gang gg gank perum perumahan perumnas prum dsn dusun ds desa dsa deso kelurahan kel komplek kompleks rt rw blok blk kec kecamatan');
const HOME = /^(?:rumahku|rmhku|omahku|omahe|nggonku|nggon|griyo|griya|rumah|rmh|omah|kosku|kos|kost|kosan|kontrakan|kantorku)$/;
const HOUSE_OF = words('rumah rmh rumahe rumahnya omah omahe omahku griyo griya kos kost kosan kosnya kontrakan depan belakang samping sebelah dekat deket dkt utara selatan timur barat timure warung toko bengkel gang gg jl jln jalan masjid mushola musholla langgar pondok kantor dr praktek klinik lor kidul wetan kulon seberang pagar an warunge tokone sd smp sma tk rm salon laundry sebrang ndalem ndaleme putri putra');
const PEOPLE = words('saya sy aku kami kita kulo anakku anak anaknya ibu ibuku bapak bapakku ayah istri istriku suami suamiku adik adikku kakak kakakku ponakan nenek mbah orang tamu teman temanku temen temenku mertua penumpang orangnya bapaknya ibunya');
const VEHICLES = words('mobil motor ojek gojek car bike taksi taxi kurir driver sopir supir travel boncengan motoran');
const GENERIC_PLACE = words('rumah rumahku rmh rmhku omah omahku kantor kantorku kos kosku sini sana situ tempat lokasi alamat saya aku tujuan atas bawah tadi biasa biasanya nggonku nggon itu ini tersebut yang yg di nya kulo');
const TAIL = new Set([...FILLERS].filter((word) => !words('pagi siang sore malam hari ibu bapak ini itu').has(word)).concat('ditunggu', 'dan', 'terus', 'trus', 'lalu', 'nanti', 'yang', 'yg', 'dengan', 'untuk', 'buat', 'ke', 'di', 'dari', 'sama', 'makanya', 'tersebut', 'sekarang'));
const HEAD = new Set([...FILLERS].filter((word) => !HONORIFICS.has(word) && !words('pagi siang sore malam').has(word)).concat('sini', 'sana', 'situ', 'dan', 'terus', 'trus', 'lalu', 'yang', 'yg', 'alamat', 'arah', 'daerah', 'ke', 'di', 'sekitar', 'pokoknya', 'nya', '='));

const NOTE_START = /^(?:(?:tolong|tlg|mohon|minta|pokok(?:nya|e)?|yang penting|sing penting|sekalian|nanti|ntar|oh? ?ya|oya|dan|tapi|terus|trus|kak|mas|mbak|pak|bu|ya|eh|untuk|buat)\s+)*(?:jangan|jgn|jngan|ojo|ojok|tanpa|ga\s?usah|gak\s?usah|gk\s?usah|nggak\s?usah|gausah|gosah|tidak\s+(?:pakai|pake|usah|pedas|pedes)|gak\s+(?:pakai|pake|pedas|pedes)|kalau|kalo|klo|nek|misal(?:nya|kan)?|wa\s+(?:aja|saja|dulu|ya|saya|aku)|telp(?:on)?\s+(?:aja|dulu|saya)|chat\s+(?:aja|dulu)|kabari|kabarin|bel\s+|taruh|taro|taruk|letak(?:kan)?|titip(?:kan|in)?\s+(?:ke|di|nang|sama|satpam|tetangga)|hati\s?-?hati|pastikan|ditunggu\s+(?:di|depan)|tunggu\s+(?:di|depan)|saya\s+(?:tunggu|ganti|bayar)|sudah\s+(?:saya|di)\s?\w+|bawa(?:kan|in)?\s+(?:helm|kembalian|uang|jas|tas|kresek|wadah)|siapkan\s+(?:uang\s+)?kembalian|(?:sambal|sambel|kuah|bumbu|saos|saus|es|nasi|gula)(?:nya|e)?\s+(?:di\s?)?(?:pisah|sendiri|sedikit|dikit|banyak)|(?:yang|yg|sing)\s+(?:cepat|cepet|gercep|segera)|request|catatan|nb|note)(?![a-z])/;
const ASKS = /^(?:(?:tolong|tlg|mohon|dan|terus|sekalian|kak|mas|mbak)\s+)*(?:minta|mnta|mohon)\s+(?!tolong|dibeli|dianter|diantar|di\s?antar|dikirim|dijemput|diambil|bantu)/;
/** Obrolan tentang pesanan yang sudah berjalan, bukan pesanan baru. */
const STATUS_TALK = /\bced-?\s?\d{3,}|\b(?:kok|kenapa|knp)\b.*\b(?:belum|blm|lama|durung|lama)\b|\b(?:belum|blm|durung)\s+(?:datang|dtg|sampai|sampe|nyampe|tiba|teko)|\bpesan(?:an)?(?:nya)?\s+(?:yang\s+)?(?:kemarin|wingi|tadi)|\bsudah\s+(?:sampai|sampe|saya\s+terima|diterima)\b|\b(?:batal|cancel|dibatalkan)\b/;

const lower = (value: string): string => { const low = value.toLowerCase(); return low.length === value.length ? low : [...value].map((char) => (char.toLowerCase().length === char.length ? char.toLowerCase() : char)).join(''); };
const plain = (tokens: readonly Token[]): string => tokens.map((token) => token.word).join(' ');
const alphabetic = (word: string): boolean => /^[\p{L}][\p{L}'.-]*$/u.test(word);

function trim(tokens: readonly Token[]): Token[] {
  let from = 0; let to = tokens.length;
  while (from < to && HEAD.has(tokens[from]!.word) && !(tokens[from]!.word === 'di' && LANDMARKS.has(tokens[from + 1]?.word ?? ''))) from++;
  while (to > from && TAIL.has(tokens[to - 1]!.word) && !(to - from <= 3 && HONORIFICS.has(tokens[to - 2]?.word ?? ''))) to--;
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
    if (!alphabetic(word) || word.length < 2 || ADDRESS_START.has(word) || LANDMARKS.has(word) || SHOP_START.has(word) || VEHICLES.has(word)) break;
    if (!(titled && at === start) && !loose && (isGoods(word) || COMMON_WORDS.has(word) || FILLERS.has(word) || MODIFIERS.has(word) || PEOPLE.has(word) || word in NUMBER_WORDS)) break;
    at++;
  }
  return at > start ? at : 0;
}
const isPerson = (tokens: readonly Token[]): boolean => { const body = tokens.filter((token, i) => !(i === tokens.length - 1 && TAIL.has(token.word) && tokens.length > 1)); return body.length > 0 && personLength(body) === body.length; };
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
  if (!FOOD_WORDS.has(first) && !GOODS_WORDS.has(first)) return false;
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

export function readChat(text: string, options: ReadOptions = {}): ChatReading {
  const now = options.now ?? new Date();
  const regions = options.regions ?? null;
  const chat = cleanChat(text);
  const service: ServiceGuess = options.service ? { code: options.service, conflict: false } : guessService(chat.lines.map((line) => line.text).join('\n'), options.available);
  const mode: Mode = service.code === 'ED_SEND' || service.family === 'SEND' ? 'SEND' : service.code === 'ED_BIKE' || service.code === 'ED_CAR' || service.family === 'RIDE' ? 'RIDE' : service.code === 'ED_RANDOM' ? 'RANDOM' : 'MARKET';

  const facts: Fact[] = []; const pieces: Piece[] = []; const phones: Phone[] = []; const checks: ChatCheck[] = [];
  const whenTexts: string[] = []; const notes: { text: string; order: number }[] = []; const area: string[] = [];
  let destinationHint = ''; let originHint = '';
  let slot: Slot | null = null; let verb: Verb | null = null; let side: Side | null = null; let forced: Slot | null = null; let phoneSide: Side | null = null;
  let group = 0; let sentence = 0; let lineNumber = 0; let labelledSlot = false;
  const filled = (name: Slot): boolean => pieces.some((piece) => piece.slot === name);
  const check = (field: ChatField, reason: string): void => { if (!checks.some((item) => item.field === field && item.reason === reason)) checks.push({ field, reason }); };

  /** Kolom untuk alamat tanpa petunjuk arah. */
  const homeSlot = (): Slot => (mode === 'SEND' ? (side === 'sender' ? 'pickup' : side === 'recipient' ? 'destination' : 'loose') : mode === 'RIDE' ? 'loose' : 'destination');

  function onFact(fact: Fact, who: Side | null): void {
    if (fact.kind === 'phone') { phones.push({ value: fact.value, who: fact.who ?? who ?? phoneSide ?? side, piece: pieces.length - 1, sentence, line: lineNumber }); phoneSide = null; }
    if (fact.kind === 'badPhone') check(who === 'recipient' || side === 'recipient' ? 'recipient_phone' : 'customer_phone', 'Nomor "' + fact.text + '" tidak lengkap atau salah ketik.');
    if (fact.kind === 'when') whenTexts.push(fact.text);
  }

  function read(source: string, line: ChatLine, start: { slot: Slot | null; labelled?: boolean; phoneLabel?: boolean; whenLabel?: boolean; who?: Side | null }): void {
    const value = peel(source, facts, { now, ride: mode === 'RIDE', label: start.whenLabel ?? false, phoneLabel: start.phoneLabel ?? false });
    const tokens = tokenize(value); const low = lower(value);
    const raw: (Cue | null)[] = tokens.map((token, i) => rawCue(i, token));
    let current: { slot: Slot; from: number; group: number } | null = null;
    /** Kolom yang diminta kata petunjuk terakhir dan belum terisi. */
    let pending: { slot: Slot | Verb; labelled: boolean } | null = start.slot ? { slot: start.slot, labelled: start.labelled ?? false } : null;
    if (start.slot) { group++; labelledSlot = start.labelled ?? false; }

    function rawCue(i: number, token: Token): Cue | null {
      if (token.fact >= 0) return null;
      for (const [kind, pattern] of CUES) {
        pattern.lastIndex = token.start;
        const match = pattern.exec(low);
        if (!match) continue;
        let next = i + 1;
        while (next < tokens.length && tokens[next]!.start < token.start + match[0].length) { if (tokens[next]!.sep > 0 || tokens[next]!.fact >= 0) break; next++; }
        return { kind, next, text: match[0] };
      }
      return null;
    }
    function isBreak(i: number): boolean { return i >= tokens.length || tokens[i]!.sep > 0 || tokens[i]!.fact >= 0 || tokens[i]!.paren !== tokens[i - 1]?.paren; }
    function strong(kind: CueKind): boolean { return kind !== 'to' && kind !== 'at' && kind !== 'from'; }
    /** Kata-kata mulai dari i sampai jeda, fakta, atau petunjuk berikutnya. */
    function run(i: number, prepositions = true): Token[] {
      let to = i + 1;
      while (!isBreak(to) && !(raw[to] && (strong(raw[to]!.kind) ? validCue(raw[to]!, to, true) : prepositions && !DIRECTIONS.has(tokens[raw[to]!.next]?.word ?? '')))) to++;
      return tokens.slice(i, to);
    }
    function flush(to: number): void {
      if (!current) return;
      const kept = trim(tokens.slice(current.from, to));
      if (kept.length) {
        const from = tokens.indexOf(kept[0]!);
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
      switch (found.kind) {
        case 'name': {
          if (!next || next.fact >= 0 || (next.sep > 0 && !next.colon)) return false;
          const upcoming = run(found.next);
          if (found.text === 'an' || found.text === 'an.') return !/\d$/.test(before) && personLength(upcoming, true) > 0;
          if (/^(?:hub|cp)/.test(found.text)) return personLength(upcoming) > 0;
          return !/^(?:anak|anaknya|toko|warung|barang|tempat)/.test(following);
        }
        case 'recipient': return mode === 'SEND' && Boolean(next) && next!.fact < 0;
        case 'sender': return mode === 'SEND' && Boolean(next);
        case 'items': return at;
        case 'address': return at || !inAddress;
        case 'buy': return !(inAddress && !at) && !/^(?:titip|nitip)$/.test(found.text) || (/^(?:titip|nitip)$/.test(found.text) && at && (isGoods(following) || raw[found.next]?.kind === 'buy'));
        case 'deliver': return !/^(?:foto|nota|bukti|share\w*|lokasi|maps|pesan|kabar|info|gambar)$/.test(following) && !(inAddress && !at && /^(?:gang|desa|kota)$/.test(following));
        case 'pick': return !/^(?:kembalian|nota)$/.test(following);
        case 'to': case 'at': case 'from': break;
      }
      if (!next || next.fact >= 0) return false;
      if (found.text.length === 1 && (/^(?:blok|blk|no|nomor|gg|gang|tipe|type|kelas|vit|vitamin|kamar|lt|lantai|kav|ruang|rt|rw)$/.test(before) || (/\d$/.test(before) && here !== 'items') || !alphabetic(following) || following.length < 2)) return false;
      if (found.text === 'dek' && !at) return false;
      if (found.text === 'dr') {
        // "dr Soetomo" gelar; "dr rumah ke kantor" kata depan.
        if (/^(?:rs|rsud|rsi|rsia|jl|jln|jalan|klinik|praktek|praktik|apotek|dokter)$/.test(before)) return false;
        if (!(ADDRESS_START.has(following) || SHOP_START.has(following) || (regions && mentionsRegion(plain(run(found.next)), regions)))) return false;
      }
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

    /** Kolom untuk kata depan, menurut layanan dan kata kerja terakhir. */
    function prepositionSlot(kind: 'to' | 'at' | 'from', upcoming: Token[], javanese: boolean): Slot {
      const place = isShop(upcoming);
      const meaning = javanese && kind === 'to' && (verb === 'buy' || verb === 'pick') ? 'at' : kind;
      if (mode === 'RANDOM') return 'destination';
      if (mode === 'MARKET') {
        if (meaning === 'to') return verb === 'buy' && !filled('place') && (place || !filled('items')) && !(filled('items') && addressScore(upcoming, regions) > 0 && !place) ? 'place' : 'destination';
        if (verb === 'deliver' && !place && !filled('destination')) return 'destination';
        if (filled('place') && !filled('destination') && !place) return 'destination';
        return filled('place') && filled('destination') ? 'loose' : 'place';
      }
      if (meaning === 'from') return 'pickup';
      if (meaning === 'at') return verb === 'deliver' && filled('pickup') ? 'destination' : filled('pickup') && !filled('destination') ? 'destination' : 'pickup';
      return verb === 'pick' && !filled('pickup') && slot !== 'items' ? 'pickup' : 'destination';
    }

    /** Banyaknya kata nama di depan sebuah alamat: "bu ningsih ds. plosowahyu rt 2", atau "toko sinar jaya jl lamongrejo" di bagian pengirim dan penerima. */
    function ownerLength(part: readonly Token[]): number {
      const count = personLength(part);
      const shop = side !== null && isShop(part) ? part.findIndex((token) => STREET.has(token.word)) : 0;
      const owner = count > 0 ? count : Math.max(shop, 0);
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
      // Nilai berlabel "Alamat:" tetap satu alamat sampai habis, termasuk patokan sesudah komanya.
      if (start.labelled && inAddress && start.slot === slot && i > 0) return slot!;
      const score = addressScore(kept, regions);
      const shop = isShop(kept); const quantity = hasQuantity(kept);
      const goods = kept.some((token) => isGoods(token.word) || (token.word.length > 4 && isGoods(token.word.replace(/nya$/, ''))));
      const moves = mode === 'MARKET' && slot === 'place' && !comma && !LANDMARKS.has(first) && !filled('destination');
      if (inAddress && !moves && (comma || lineNumber - (pieces[pieces.length - 1]?.line ?? -9) <= 1) && (LANDMARKS.has(first) || /^(?:rt|rw|kec|kecamatan|kab|kabupaten|kel|kelurahan|ds|desa|dsn|blok|no|lt|lantai|patokan|cat|pagar)$/.test(first))) return slot!;
      if (inAddress && comma && score >= 2 && !(mode === 'MARKET' && slot === 'place' && score >= 3)) return slot!;
      // "Mas Bagus" dan "Bu Indah": kata biasa tetap nama bila bergelar, berhuruf besar, dan berdiri sendiri.
      if (titled(kept) && kept.length === upcoming.length && kept[kept.length - 1]!.capital && !tokens[i + upcoming.length] && i === 0 && lineNumber > 1) return personSlot();
      if (kept.every((token) => FILLERS.has(token.word) || COMMON_WORDS.has(token.word)) && score < 2 && !shop && !quantity) return 'skip';
      if (mode === 'RIDE') {
        if (kept.every((token) => VEHICLES.has(token.word) || FILLERS.has(token.word) || PEOPLE.has(token.word) || COMMON_WORDS.has(token.word))) return 'skip';
        if (score >= 2 || shop) return 'loose';
        return isPerson(kept) ? 'name' : 'note';
      }
      if (mode === 'MARKET') {
        if (shop && !quantity && !filled('place')) return 'place';
        if (score >= 3 && !(goods && quantity)) return homeAddress();
        if (goods || quantity) return 'items';
        if (score >= 2) return homeAddress();
        if (isPerson(kept)) return 'name';
        if ((slot === 'items' && comma) || (verb === 'buy' && !filled('items'))) return 'items';
        return line.list ? 'items' : 'unread';
      }
      if (score >= 3 || (score >= 2 && !goods)) return mode === 'RANDOM' ? 'destination' : homeSlot();
      if (mode === 'RANDOM') return isPerson(kept) && filled('items') ? 'name' : filled('items') && !comma ? 'note' : 'items';
      if (isPerson(kept)) return personSlot();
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
      if (token.fact >= 0) { flush(i); onFact(facts[token.fact]!, start.who ?? null); i++; continue; }
      const boundary = i === 0 || token.sep > 0 || tokens[i - 1]!.fact >= 0 || token.paren !== tokens[i - 1]!.paren;

      if (token.paren && token.paren !== tokens[i - 1]?.paren) {
        let to = i; while (to < tokens.length && tokens[to]!.paren === token.paren) to++;
        const inside = tokens.slice(i, to);
        if (inside.every((item) => item.fact < 0)) {
          const person = isPerson(trim(inside));
          if (person && slot !== 'items' && slot !== 'place' && slot !== 'pickup' && pending === null) { flush(i); push(mode === 'SEND' && slot === 'destination' ? 'recipient' : 'name', inside); i = to; continue; }
          if (current && !person) { i = to; continue; }
          if (current) { i = to; continue; }
        }
      }

      if (boundary && !(pending?.labelled)) {
        const upcoming = wholeRun(i);
        const saying = plain(upcoming);
        if (NOTE_START.test(saying) || (ASKS.test(saying) && !hasQuantity(upcoming))) {
          flush(i);
          let to = i + 1;
          while (to < tokens.length && tokens[to]!.sep < 2 && tokens[to]!.fact < 0 && !(tokens[to]!.sep > 0 && raw[to] && strong(raw[to]!.kind) && validCue(raw[to]!, to, true)) && !(tokens[to]!.sep > 0 && raw[to]?.kind === 'to')) to++;
          push('note', tokens.slice(i, to));
          i = to; continue;
        }
      }

      const found = raw[i];
      if (found && !(pending?.labelled && i === 0 && !strong(found.kind)) && validCue(found, i)) {
        flush(i);
        applyCue(found);
        i = found.next;
        continue;
      }

      if (!current || boundary) {
        const keep = pending;
        flush(i);
        if (keep) i = openPending(keep, i); else {
          const upcoming = run(i);
          const owner = start.labelled ? 0 : ownerLength(upcoming);
          if (owner) { push(personSlot(), tokens.slice(i, i + owner)); i += owner; open(homeAddress(), i, true); i++; continue; }
          const name = token.colon && slot === 'place' && verb === 'buy' ? 'items' : classify(upcoming, i);
          if (name === 'skip') { i += upcoming.length; continue; }
          const same = name === slot && !(name === 'name' || name === 'recipient');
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

    function applyCue(found: Cue): void {
      const upcoming = tokens[found.next] ? run(found.next) : [];
      labelledSlot = false;
      switch (found.kind) {
        case 'buy': case 'deliver': case 'pick': verb = found.kind; pending = { slot: found.kind, labelled: false }; break;
        case 'name': pending = { slot: mode === 'SEND' && side === 'recipient' ? 'recipient' : 'name', labelled: true }; group++; break;
        case 'sender': side = 'sender'; pending = { slot: 'name', labelled: false }; group++; break;
        case 'recipient': side = null; pending = { slot: 'recipient', labelled: false }; group++; break;
        case 'items': pending = { slot: 'items', labelled: false }; group++; break;
        case 'address': pending = { slot: mode === 'RIDE' ? (/^(?:posisi|lokasi)/.test(found.text) ? 'pickup' : 'loose') : homeSlot() === 'loose' ? 'destination' : homeSlot(), labelled: false }; group++; break;
        case 'to': case 'at': case 'from':
          // "ke ibu saya di desa Sumberjo": "di" menerangkan tujuan yang sudah ditunggu, bukan tempat ambil.
          if (found.kind === 'at' && pending?.slot === 'destination') break;
          pending = { slot: prepositionSlot(found.kind, upcoming, JAVANESE_PLACE.has(found.text)), labelled: false }; group++; break;
      }
    }

    /** Mengisi kolom yang diminta kata petunjuk. Mengembalikan posisi berikutnya. */
    function openPending(wanted: { slot: Slot | Verb; labelled: boolean }, i: number): number {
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
      if ((name === 'destination' || name === 'pickup') && mode === 'SEND') {
        // "ke bu siti perum graha indah": orang dulu, lalu alamatnya. "dari saya" tidak menyebut tempat.
        const people = personLength(kept);
        if (kept.every((token) => PEOPLE.has(token.word) || FILLERS.has(token.word))) { if (name === 'destination') { open('recipient', i, true); flush(i + upcoming.length); } else pending = null; if (name === 'destination') pending = { slot: 'destination', labelled: false }; return i + upcoming.length; }
        if (people > 0 && (titled(kept) || (people < kept.length && !(regions && mentionsRegion(plain(kept.slice(0, people)), regions)))) && !wanted.labelled) {
          const from = tokens.indexOf(kept[0]!);
          open(name === 'destination' ? 'recipient' : 'name', from, true);
          flush(from + people);
          if (from + people < i + upcoming.length) open(name, from + people, true); else pending = { slot: name, labelled: false };
          return from + people + (from + people < i + upcoming.length ? 1 : 0);
        }
      }
      if (name === 'name' || name === 'recipient') {
        const count = personLength(kept, wanted.labelled) || (wanted.labelled ? Math.min(kept.length, 5) : 0);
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
      if ((here === 'destination' || here === 'loose') && HONORIFICS.has(word) && i - current!.from >= 2 && !HOUSE_OF.has(before) && !HONORIFICS.has(before) && personLength(rest) === trimTail(rest).length && titled(rest)) return mode === 'SEND' ? 'recipient' : 'name';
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
      case 'service': case 'count': case 'unit': case 'parking': case 'tariff': case 'route': return;
      case 'name': if (found.side) side = found.side; into(who === 'recipient' && mode === 'SEND' ? 'recipient' : 'name'); return;
      case 'phone': if (value) read(value, line, { slot: null, phoneLabel: true, who }); else phoneSide = who; return;
      case 'side': side = found.side; slot = null; verb = null; if (value) read(value, line, { slot: null }); return;
      case 'kin': if (mode === 'SEND') { if (value) read(value, line, { slot: 'recipient', labelled: true, who: 'recipient' }); } else read(name + ' ' + value, line, { slot: null }); return;
      case 'address': into(mode === 'SEND' && who === 'sender' ? 'pickup' : mode === 'RIDE' ? 'loose' : 'destination'); return;
      case 'pickup': into(mode === 'MARKET' ? 'place' : mode === 'RANDOM' ? 'destination' : 'pickup'); return;
      case 'destination': into('destination'); return;
      case 'outlet': into(mode === 'MARKET' ? 'place' : 'pickup'); return;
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

  for (const line of chat.lines) {
    lineNumber++; sentence++;
    if (STATUS_TALK.test(line.text.toLowerCase())) { notes.push({ text: line.text, order: pieces.length }); continue; }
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
      const options_ = groups.filter((item) => item.slot === name).map((item) => ({ text: textOf(item.pieces), labelled: item.labelled })).filter((item) => item.text);
      const best = options_.find((item) => item.labelled) ?? options_.find((item) => contentWords(item.text).length > 0) ?? options_[0];
      if (!best) return null;
      const have = new Set(contentWords(best.text));
      for (const other of options_) {
        if (other === best || contentWords(other.text).every((word) => have.has(word) || PEOPLE.has(word))) continue;
        unread.push(other.text);
        check(field, 'Di chat juga tertulis "' + other.text + '".');
      }
      return best.text;
    };

    // Alamat tanpa petunjuk arah mengisi kolom yang masih kosong.
    const vacant = (name: Slot): boolean => !groups.some((item) => item.slot === name);
    for (const item of groups.filter((entry) => entry.slot === 'loose')) {
      item.slot = mode === 'RIDE' || mode === 'SEND' ? (vacant('pickup') && (!vacant('destination') || groups.filter((entry) => entry.slot === 'loose').length > 1) ? 'pickup' : vacant('destination') ? 'destination' : vacant('pickup') ? 'pickup' : 'unread') : vacant('destination') ? 'destination' : vacant('place') ? 'place' : 'unread';
    }

    const destination = pick('destination', 'destination');
    const pickupText = pick('pickup', 'pickup');
    const placeText = pick('place', 'outlet'); const placeAddress = pick('placeAddress', 'pickup');
    const place = splitPlace(placeText);
    const pickup = mode === 'MARKET' ? { outlet: place.outlet, address: [place.address, placeAddress].filter(Boolean).join(', ') || pickupText } : { outlet: null, address: pickupText ?? placeText };

    const itemPieces: ItemPiece[] = pieces.filter((piece) => piece.slot === 'items').map((piece, i, list) => {
      const before = list[i - 1];
      const near = before && before.all === piece.all;
      return { line: piece.text, tokens: piece.tokens, gap: !before || before.line !== piece.line || piece.list ? 'line' : near && piece.tokens[0]!.sep === 0 ? 'none' : piece.tokens[0]!.sep === 2 ? 'line' : 'comma' };
    });
    const items = withoutRepeats(splitItems(itemPieces));

    let name = pick('name', 'customer_name'); let recipientName = mode === 'SEND' ? pick('recipient', 'recipient_name') : null;
    if (mode !== 'SEND' && !name) name = pick('recipient', 'customer_name');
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
    if (pickupRegion.reason && (mode === 'SEND' || mode === 'RIDE')) check('pickup_region', pickupRegion.reason);

    const noteTexts = [...notes.map((note) => ({ text: note.text, order: note.order - 0.5 })), ...pieces.flatMap((piece, order) => (piece.slot === 'note' ? [{ text: sliceOf(piece.text, piece.tokens), order }] : []))].sort((a, b) => a.order - b.order).map((note) => restore(note.text)).filter(Boolean);
    if (extraPhones.length) noteTexts.push('Nomor lain: ' + extraPhones.join(', '));
    unread.push(...groups.filter((item) => item.slot === 'unread').map((item) => textOf(item.pieces)));

    return {
      service, customer: { name, phone: customerPhone }, recipient: { name: recipientName, phone: recipientPhone },
      pickup: { ...pickup, region: pickupRegion }, destination: { address: destination, region },
      items, payment: paid.size === 1 ? [...paid][0]! : null, payer: payers.size === 1 ? [...payers][0]! : null,
      passengers: people && people.kind === 'people' && people.value > 0 ? people.value : null, schedule, purchase: total && total.kind === 'total' ? total.value : null,
      notes: [...new Set(noteTexts)], link: link ? link.text : null, checks, unread: unread.map(restore).filter(Boolean),
    };
  }

  function readHint(hint: string, address: string): RegionReading {
    if (!regions) return { ...NO_REGION };
    const stated = hint ? readRegion(hint, regions) : null;
    return stated?.name ? stated : readRegion(address, regions);
  }

  /** Fakta yang sudah dicabut dikembalikan ke tulisan aslinya di dalam catatan. */
  function restore(value: string): string {
    return [...value].map((char) => { const code = char.charCodeAt(0) - 0xe100; return code >= 0 && code < 400 && facts[code] ? facts[code]!.text : char; }).join('').replace(/\s+/g, ' ').trim();
  }
}

/** "kirim dokumen penting, jemput dokumen di ...": barang yang sama disebut dua kali cukup ditulis sekali, dengan sebutan yang paling lengkap. */
function withoutRepeats(items: string[]): string[] {
  const words_ = items.map((item) => new Set(item.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean)));
  return items.filter((_, i) => !words_.some((other, j) => j !== i && other.size >= words_[i]!.size && (other.size > words_[i]!.size || j < i) && [...words_[i]!].every((word) => other.has(word)) && ![...other].some((word) => /\d/.test(word) && !words_[i]!.has(word))));
}

const PLACE_ADDRESS = new Set([...STREET, ...words('depan depane belakang samping sebelah dekat deket dkt seberang sebrang pojok ngarep mburi cedak utara selatan timur barat timure lor kidul wetan kulon')]);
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
  const tokens = trim(tokenize(value)).filter((token) => token.word !== '=');
  const kept = tokens.filter((token) => !/^\d/.test(token.word)).slice(0, 6);
  const text = sliceOf(value, kept).replace(/^\(([^()]*)\)$/, '$1').replace(/^["'().\s-]+|["'(.,\s-]+$/g, '').trim();
  return text.length >= 2 ? text.slice(0, 120) : null;
}
