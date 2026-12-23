import { FOOD_BRANDS, FOOD_WORDS, GOODS_WORDS, PARCEL_WORDS, SHOP_BRANDS } from './words.js';

/**
 * Menentukan jenis layanan dari chat (Cak Ed, 24 Nov dan 22 Des 2026). Urutannya: judul yang ditulis ("ED SEND"), kolom khas format baku, lalu bukti dari
 * kalimat bebas yang diberi bobot. Dua layanan yang sama kuatnya tidak dipilih sendiri: admin atau driver yang menentukan.
 */
export type ChatService = 'ED_FOOD' | 'ED_BIKE' | 'ED_SEND' | 'ED_SHOP' | 'ED_CAR' | 'ED_RANDOM';
export type FormFamily = 'SEND' | 'RIDE' | 'MARKETPLACE';
export type ServiceGuess = { code: string | null; conflict: boolean; family?: FormFamily | null };

/** Labels that belong to exactly one order form template (Cak Ed, 24 Nov 2026). Matched on the field name before the colon, never on free text. */
const FAMILY_LABELS: Record<FormFamily, readonly string[]> = {
  SEND: ['nama pengirim', 'nama penerima', 'pengirim', 'penerima', 'barang yg dikirim', 'barang yang dikirim', 'pembayaran ongkir', 'wa pengirim', 'wa penerima'],
  RIDE: ['nama penumpang', 'jam jemput', 'jumlah penumpang'],
  MARKETPLACE: ['alamat dan nama tempat pembelian', 'alamat tempat pembelian', 'nama tempat pembelian', 'tempat pembelian', 'detail pesanan', 'detail pesanan nama pesanan+jumlah'],
};
const fieldLabel = (raw: string): string => raw.toLowerCase().replace(/\([^)]*\)/g, '').replace(/[.*•]/g, '').replace(/\s+/g, ' ').trim();
/** Which form template(s) the labeled lines of a pasted chat belong to. One entry = unambiguous; several = conflict. */
export function detectFormFamilies(text: string): FormFamily[] {
  const found = new Set<FormFamily>();
  for (const line of text.slice(0, 4000).split(/\r?\n/)) {
    const match = /^[\s•*\-]*([^:=\n]{1,80}?)\s*[:=]/.exec(line);
    if (!match) continue;
    const label = fieldLabel(match[1]!);
    const full = fieldLabel(line.slice(0, line.search(/[:=]/)));
    for (const family of Object.keys(FAMILY_LABELS) as FormFamily[]) {
      if (FAMILY_LABELS[family].includes(label) || FAMILY_LABELS[family].includes(full)) found.add(family);
    }
  }
  return [...found];
}

const wordsOf = (text: string): string[] => text.toLowerCase().normalize('NFKC').replace(/([a-z])\1{2,}/g, '$1').split(/[^a-z0-9'-]+/).map((word) => word.replace(/^['-]+|['-]+$/g, '')).filter(Boolean);
const count = (words: readonly string[], lexicon: ReadonlySet<string>): number => new Set(words.filter((word) => lexicon.has(word))).size;
const named = (text: string, brands: readonly string[]): boolean => brands.some((brand) => { const at = text.indexOf(brand); return at >= 0 && !/[a-z0-9]/.test(text[at - 1] ?? '') && !/[a-z0-9]/.test(text[at + brand.length] ?? ''); });

const PEOPLE_WORDS = '(?:saya|sy|aku|kami|kita|kulo|anak\\w*|ibu\\w*|bapak\\w*|ayah\\w*|istri\\w*|suami\\w*|adik\\w*|adek\\w*|kakak\\w*|ponakan\\w*|nenek\\w*|mbah\\w*|orang|tamu\\w*|teman\\w*|temen\\w*|mertua\\w*|penumpang)';
const TITIP = /\b(?:nitip|titip)\b(?!\s+(?:ke|di|nang|sama|ambek|satpam|salam))/;
const BUY = /\b(?:di|mem|me|nge|n)?(?:beli|bli|pesan|pesen|psn|psen|order|ordr|belanja|blanja)(?:kan|kn|ken|in|no|ne|kno|kne|aken|o|nya)?\b|\b(?:t|n|nu)uko?(?:kno|kne|no|kan|o|k?no)?\b|\btukok\w*\b|\btumbas\w*\b|\b(?:cari|golek)(?:kan|in|no)\b/;
const DELIVER = /\bng(?:irim|ater|eterno)\w*\b|\b(?:di|nge?|meng?|n)?(?:antar|anter|ater|kirim|krim|krm)(?:kan|kn|ken|in|no|ne|en|aken|kno|o|nya)?\b|\bterno\w*\b|\bditern\w*\b|\bditeraken\b|\bdelivery\b|\bdrop\s?off\b/;
const PICK = /\b(?:di|nge?|meng?|n)?(?:ambil|ambl|jupuk)(?:kan|kn|ken|in|no|kno|en|ne|nya|aken|o)?\b|\bpick\s?up\b|\btake\b/;
const FETCH = /\b(?:di|nge?|men?)?(?:jemput|jmput|papak|papag|pethuk)(?:kan|kn|ken|in|no|kno|en|ne|nya|o)?\b|\bmapak\b|\bmethuk\b/;
/** "Sudah saya pesan, tinggal ambil": pelanggan sendiri yang memesan, driver hanya mengantar (aturan Cak Ed 23 Des). Antre atau membelikan tetap Ed Food. */
const ORDERED = /\b(?:sudah|sdh|udah|udh|dah|wis|uwis|wes|sampun)\s+(?:(?:saya|sy|aku|tak|kami)\s+)?(?:di\s?)?(?:pesan|pesen|psn|psen|order|bayar)(?:kan|in|no|ne|nya)?\b/;
const ONLY_PICK = /\btinggal\s+(?:di\s?|nge?|meng?)?(?:ambil|jupuk|pick\s?up)/;
const onlyPickUp = (value: string): boolean => (ONLY_PICK.test(value) || (ORDERED.test(value) && PICK.test(value))) && !HELP.test(value);
/**
 * Kalimat "sudah saya pesan" dan "tinggal ambil" hanya menentukan layanannya. Sesudah itu isinya dibaca sebagai "ambil ...", supaya nama
 * tempat dan barangnya tetap masuk kolomnya. "Sudah saya bayar" dibiarkan: driver perlu tahu.
 */
export function asPickUp(lines: readonly string[]): string[] {
  if (!onlyPickUp(lines.join(' ').toLowerCase())) return [...lines];
  const placed = /(?:\b(?:yang|yg|sing)\s+)?\b(?:sudah|sdh|udah|udh|dah|wis|uwis|wes|sampun)\s+(?:(?:saya|sy|aku|tak|kami)\s+)?(?:di\s?)?(?:pesan|pesen|psn|psen|order)(?:kan|in|no|ne|nya)?\b/gi;
  const waiting = /,?\s*\btinggal\s+(?:di\s?|nge?|meng?)?(?:ambil|jupuk|pick\s?up)(?:\s+(?:aja|saja|wae|ae))?\b/gi;
  const bare = lines.map((line) => line.replace(waiting, ''));
  let asked = PICK.test(bare.join(' ').toLowerCase().replace(placed, ''));
  return bare.map((line) => line.replace(placed, () => { if (asked) return ''; asked = true; return 'ambil'; }).trim());
}
const TO = /\b(?:ke|nang|menuju|tujuan\w*|ten|teng|menyang|k)\b/;
const FROM = /\b(?:dari|dri|soko|saka|saking|dr)\b/;
/** Kata yang membuat "motor" atau "mobil" menjadi benda atau patokan, bukan kendaraan yang dipesan: "bengkel mobil", "kunci motor". */
const VEHICLE_THING = /\b(?:bengkel|aki|oli|ban|sparepart|spare\s?part|onderdil|kunci|cuci|salon|servis|service|toko|parkir(?:an)?|garasi|helm|showroom|dealer|stnk|bpkb|jas|lampu|kaca|jok|variasi|cat|asuransi|kredit|sticker|stiker|mainan|depan|dekat|samping|sebelah)\s+(?:motor|mobil)\b/g;
const BIKE = /\b(?:ojek|gojek|motor|motoran|sepeda\s?motor|bike|boncengan)\b/;
const CAR = /\b(?:mobil|car|taksi|taxi|avanza|innova|xenia|ertiga|travel|rental)\b/;
const RIDE_FOR = new RegExp('\\b(?:antar|anter|nganter|ngantar|jemput|nganterin|anterin|antarin|antarkan|terno|papak|papakno|mapak|nggowo|bawa)(?:in|kan|no)?\\s+(?:' + PEOPLE_WORDS + ')\\b(?!\\s+(?:punya|pesan|beli))|\\b(?:antar|anter)\\s*(?:-|\\s)?\\s*jemput\\b|\\bantar\\s+pulang\\b');
const PASSENGERS = /\b(\d{1,2}|dua|tiga|empat|lima|enam)\s*(?:orang|org|orng|penumpang|pnp|pax|wong)\b|\bber(?:dua|tiga|empat|lima|enam)\b/;
export const HELP = /\b(?:ng)?antri\w*|\bantre\w*|\b(?:di|ng)?angkat(?:in|kan|no|i)?\b|\bangkut\w*|\bpindah(?:an|kan|in|no)?\b|\bpindahan\b|\bbersih(?:kan|in|no|-?\s?bersih)\b|\bberes(?:in|kan)\b|\b(?:di)?pasang(?:in|kan|no)?\b|\brakit\w*|\bjaga(?:in|kan|no)\b|\btemen(?:in|ani)\b|\btemani\b|\bcuci(?:in|kan|no)\b|\bsetrika\w*|\bnyapu\b|\bngepel\b|\bbantu\s?-?\s?bantu\b|\bgotong\b|\bservis(?:in|kan)\b|\bbenerin\b|\bbayar(?:in|kan|no)?\s+(?:tagihan|pdam|listrik|pln|bpjs|cicilan|pajak|spp)\b|\bdaftarin\b|\burus(?:in|kan)\b/;
const FOOD_PLACE = /\b(?:warung|wr|depot|rm|resto|restoran|cafe|kafe|kedai|lesehan|angkringan|catering|katering|kantin|rumah\s?makan|bakery|food\s?court|pujasera|food|makanan|minuman)\b/;
const SHOP_PLACE = /\b(?:apotek|apotik|indomaret|indomart|alfamart|alfamidi|minimarket|swalayan|supermarket|pasar|tb|toko|konter|counter|superindo|grosir|agen|shop|belanja\w*|blanja\w*|sembako)\b/;
const FOOD_UNIT = /\d\s*(?:porsi|prsi|prs|bungkus|bks|bgks|cup|gelas|mangkok|mangkuk|piring|tusuk|tsk|loyang)\b/;
const SHOP_UNIT = /\d\s*(?:sak|strip|kg|kilo|ons|liter|ltr|lt|pack|pak|lusin|rim|meter|roll|tablet|sachet|saset|renteng|tabung|galon|ikat|slop)\b/;

const NEAR_SHOP = /\b(?:depan|dpn|dekat|dkt|deket|sebelah|samping|belakang|seberang|sebrang|ngarep|mburi|timur|barat|utara|selatan|lor|kidul|wetan|kulon)\s+(?:toko\s+|pasar\s+)?[a-z0-9]+/g;
/** Barang pertama sesudah kata beli: "pesen rujak cingur ... pasar baru" tetap makanan. */
const FIRST_BOUGHT = new RegExp('(?:' + BUY.source + '|' + TITIP.source + ')\\s*:?\\s*(?:(?:\\d+|ya|kak|mas|obat)\\s+)?([a-z]+)');
/** Ed Food atau Ed Shop dari kata pesanan dan tempatnya; null bila sama kuat atau sama-sama tidak dikenal. */
function foodOrShop(source: string, words: readonly string[]): 'ED_FOOD' | 'ED_SHOP' | null {
  // Patokan ("depan indomaret", "sebelah apotek") bukan tempat belinya.
  const value = source.replace(NEAR_SHOP, ' ');
  const first = FIRST_BOUGHT.exec(value)?.[1] ?? '';
  const food = 2 * Math.min(3, count(words, FOOD_WORDS)) + (FOOD_PLACE.test(value) ? 3 : 0) + (FOOD_UNIT.test(value) ? 2 : 0) + (named(value, FOOD_BRANDS) ? 4 : 0) + (FOOD_WORDS.has(first) ? 3 : 0);
  const shop = 2 * Math.min(3, count(words, GOODS_WORDS)) + (SHOP_PLACE.test(value) ? 3 : 0) + (SHOP_UNIT.test(value) ? 2 : 0) + (named(value, SHOP_BRANDS) ? 4 : 0) + (GOODS_WORDS.has(first) ? 3 : 0);
  if (Math.abs(food - shop) < 2) return null;
  return food > shop ? 'ED_FOOD' : 'ED_SHOP';
}

/** Bukti layanan dari kalimat bebas, tanpa judul dan tanpa kolom format baku. */
function fromSentences(value: string, words: readonly string[]): ServiceGuess {
  const vehicle = value.replace(VEHICLE_THING, ' ');
  const car = CAR.test(vehicle); const bike = BIKE.test(vehicle);
  const parcels = words.filter((word) => PARCEL_WORDS.has(word));
  // "Pesanan", "makanan", atau "kue" saja belum berarti kiriman: "Pesanan: nasi kuning 25, diantar besok" tetap Ed Food.
  const parcel = parcels.some((word) => !/^(?:pesanan|orderan|makanan|kue|obat|uang|box|dus)$/.test(word)) || (parcels.length > 0 && (PICK.test(value) || (FROM.test(value) && !BUY.test(value))));
  const buy = BUY.test(value) || TITIP.test(value); const deliver = DELIVER.test(value); const pick = PICK.test(value); const fetch = FETCH.test(value);
  const goods = foodOrShop(value, words);
  const people = PASSENGERS.exec(value);
  const rideFor = RIDE_FOR.test(value);
  const market = buy && (goods !== null || count(words, FOOD_WORDS) + count(words, GOODS_WORDS) > 0);
  const send = /\b(?:kurir|kiriman|send|pengirim|penerima)\b/.test(value) || (parcel && (deliver || pick || fetch)) || (pick && deliver) || (parcel && FROM.test(value) && TO.test(value));

  const quantities = (value.match(/\b\d{1,3}\s*(?:[a-z]+\s*)?/g) ?? []).length;
  // Daftar makanan berjumlah dengan nama warungnya tetap Ed Food walau ditulis "ambil di" atau "penerima teller Dian".
  const strong = parcels.some((word) => !/^(?:pesanan|orderan|makanan|kue|obat|uang|box|dus)$/.test(word));
  if (goods && !buy && !strong && !HELP.test(value) && !car && !bike && !fetch && !people && !FROM.test(value) && !/\b(?:kurir|kiriman|send|pengirim|ongkir)\b/.test(value) && quantities >= 2 && (pick ? count(words, FOOD_WORDS) >= 3 : (FOOD_PLACE.test(value) || SHOP_PLACE.test(value)))) return { code: goods, conflict: false };

  if (onlyPickUp(value) && !car && !bike && !fetch && !people) return { code: 'ED_SEND', conflict: false };
  const hands = HELP.test(value) && !market;
  if (hands && !(deliver && FROM.test(value) && TO.test(value))) return { code: 'ED_RANDOM', conflict: false };
  // "Jemput dokumen" adalah kiriman; "jemput saya" dan "ojek" adalah penumpang.
  const ride = rideFor || (fetch && !parcel) || ((car || bike) && !market && !(parcel && (deliver || pick))) || (people !== null && !market && !parcel);
  if (ride) {
    if (car && bike) return { code: null, conflict: true, family: 'RIDE' };
    const seats = people?.[1] ? Number(people[1]) || ({ dua: 2, tiga: 3, empat: 4, lima: 5, enam: 6 } as Record<string, number>)[people[1]] || 0 : /ber(?:tiga|empat|lima|enam)/.test(people?.[0] ?? '') ? 3 : 0;
    if (car || (!bike && (seats >= 3 || (seats > 0 && !fetch && !rideFor)))) return { code: 'ED_CAR', conflict: false };
    if (bike || fetch || rideFor) return { code: 'ED_BIKE', conflict: false };
  }
  if (market) return goods ? { code: goods, conflict: false } : { code: null, conflict: false, family: 'MARKETPLACE' };
  if (send) return { code: 'ED_SEND', conflict: false };
  if (buy && goods) return { code: goods, conflict: false };
  // Tanpa kata kerja ("Ayam geprek 2, es teh 1"): hanya bila memang ada nama makanan atau barangnya.
  if (goods === 'ED_FOOD' && count(words, FOOD_WORDS) > 0 && !pick) return { code: 'ED_FOOD', conflict: false };
  if (goods === 'ED_SHOP' && count(words, GOODS_WORDS) > 0 && !pick && (SHOP_UNIT.test(value) || /\d/.test(value))) return { code: 'ED_SHOP', conflict: false };
  return { code: null, conflict: false };
}

export const CHAT_SERVICES: readonly ChatService[] = ['ED_FOOD', 'ED_BIKE', 'ED_SEND', 'ED_SHOP', 'ED_CAR', 'ED_RANDOM'];

export const SHORT_TITLE = /^\W*(?:(?:order|orderan|layanan|jasa|pesan)\s+)?(food|bike|send|shop|car|random)\W*$/i;

/** Nama jalan bukan petunjuk layanan: "Jl Kopi 2" bukan pesanan kopi. */
const STREET_NAME = /\b(jl|jln|jalan|gg|gang)\.?\s+(?:raya\s+)?[a-z]+/g;

export function guessService(text: string, available: readonly string[] = CHAT_SERVICES): ServiceGuess {
  // "ke Babat" adalah kecamatan, bukan soto babat.
  const value = text.slice(0, 4000).toLowerCase().replace(/[_*-]/g, ' ').replace(/\s+/g, ' ').replace(/\b(ke|dari|ds|desa|kec|kecamatan|pasar|stasiun|terminal|daerah|arah)\s+babat\b/g, '$1').replace(STREET_NAME, '$1');
  const declared = [...new Set([...value.matchAll(/\bed\s?(food|bike|send|shop|car|random)\b/g)].map((match) => 'ED_' + match[1]!.toUpperCase()))];
  // Judul singkat di baris sendiri: "Order send", "Food".
  if (!declared.length) for (const line of text.slice(0, 4000).split(/\r?\n/)) { const match = SHORT_TITLE.exec(line); if (match) declared.push('ED_' + match[1]!.toUpperCase()); }
  if (declared.length > 1) return { code: null, conflict: true };
  const supported = (guess: ServiceGuess): ServiceGuess => ({ ...guess, code: guess.code && available.includes(guess.code) ? guess.code : null });
  if (declared[0]) return supported({ code: declared[0], conflict: false });

  // No title: read the form's own field names. Free text (notes, item names) can no longer move a form into another service.
  const words = wordsOf(value);
  const families = detectFormFamilies(text);
  if (families.length > 1) return { code: null, conflict: true };
  const family = families[0];
  if (family === 'SEND') return supported({ code: 'ED_SEND', conflict: false, family });
  if (family === 'RIDE') { const vehicle = value.replace(VEHICLE_THING, ' '); return supported({ code: CAR.test(vehicle) ? 'ED_CAR' : BIKE.test(vehicle) ? 'ED_BIKE' : null, conflict: false, family }); }
  if (family === 'MARKETPLACE' && onlyPickUp(value)) return supported({ code: 'ED_SEND', conflict: false });
  if (family === 'MARKETPLACE') return supported({ code: foodOrShop(value, words), conflict: false, family });
  return supported(fromSentences(value, words));
}
