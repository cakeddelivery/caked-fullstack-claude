/**
 * Mencari region Master Ongkir ("Desa, Kecamatan, Kabupaten") dari alamat yang ditulis pelanggan (Cak Ed, 22 Des 2026). Pelanggan hampir selalu
 * hanya menulis nama desanya, sering salah eja, dan 274 nama desa dipakai lebih dari satu desa. Karena region menentukan ongkir, aturannya:
 *   terisi, pasti        nama desanya jelas dan hanya satu yang masuk akal;
 *   terisi, Perlu Dicek  ada pilihan lain yang masuk akal, nama diambil dari nama perumahan/sekolah/toko, atau ejaannya beda sedikit;
 *   tidak terisi         tidak jelas; kandidatnya dikembalikan supaya admin tinggal mengetuk.
 * Nama jalan (Jl. Sunan Drajat, Jl. Lamongrejo) dan nama orang (Pak Bambang) tidak pernah dianggap desa.
 */
export type RegionReading = { name: string | null; sure: boolean; reason: string | null; candidates: string[] };

type Entry = { name: string; desa: string; kecamatan: string; kabupaten: string; desaKey: string; kecamatanKey: string; kabupatenKey: string; words: number; rank: number };
export type RegionIndex = { entries: readonly Entry[]; byDesa: ReadonlyMap<string, Entry[]>; kecamatan: ReadonlyMap<string, ReadonlySet<string>>; kabupaten: ReadonlyMap<string, string>; maxWords: number; near: readonly Entry[] };

const list = (value: string): ReadonlySet<string> => new Set(value.trim().split(/\s+/));

const DESA_MARK = list('ds desa dsa deso kel kelurahan klurahan kelurahn region wilayah');
const DUSUN_MARK = list('dsn dusun dukuh dkh lingkungan kampung kp kampong');
const KECAMATAN_MARK = list('kec kecamatan kcmtn');
const STREET_MARK = list('jl jln jalan jlan jalur');
const ALLEY_MARK = list('gang gg gank ggang lorong lr');
const HOUSING_MARK = list('perum perumahan perumhan perumnas prum griya graha kos kost kosan kontrakan kontraan cluster komplek kompleks komp apartemen ruko villa asrama rusun residence wisma');
const PLACE_MARK = list(`toko warung wr depot rm resto restoran rumahmakan cafe kafe kedai lesehan alfamart alfamidi alfa indomaret indomart apotek apotik bank bri bca bni hotel pondok ponpes pp sd sdn mi min smp smpn mts mtsn
  sma sman ma man smk smkn tk paud univ universitas kampus klinik puskesmas pkm rs rsud rsi polsek polres koramil kodim kantor kua pasar terminal stasiun pabrik pt cv ud tb bengkel gudang salon laundry mall plaza spbu pom
  bakso soto sate geprek catering katering swalayan minimarket konter counter agen depo`);
/** Kata yang memutus nama jalan, perumahan, atau toko. */
const ADDRESS_WORD = list(`jl jln jalan gang gg no nomor nomer rt rw blok blog kel kelurahan ds desa dsn dusun kec kecamatan kab kabupaten depan depane belakang samping sebelah dekat dkt seberang sebrang timur timure barat utara selatan
  lor kidul wetan kulon pojok perum perumahan perumnas lt lantai kamar rumah rmh omah omahe masuk utaranya selatannya ngarep mburi`);
const PERSON_MARK = list(`pak bu bpk bapak ibu ibuk mas mbak mb mba mbk kak kakak cak neng ning gus ustad ustadz ust haji kaji hj h mbah pakde bude paklek bulek om tante abah umi dik adik dr mr ms mrs an nama namanya sunan kyai kiai ki nyai
  kh raden pangeran syekh sheikh panglima jenderal jend letjen mayjen kolonel kapten sultan`);
const FOOD_MARK = list('nasi sego soto sate ayam mie mi bakso iso usus gulai gule goreng es jus rujak tahu lontong kue jajan martabak roti teh kopi bubur bebek ikan pecel oseng tumis sambal sambel jambu petis kerupuk');
/** Nama desa di sekitar Lamongan yang juga kata atau nama sehari-hari: baru dianggap desa bila ditandai "desa", disebut kecamatannya, atau berdiri sendiri. */
const EVERYDAY = list(`bambang bangkok gelap geger german karang kembangan lawak moro pasi titik guci kacangan tugu wajik panggang puter siman windu keting kucur kendal kentong gembong manyar dateng medang blimbing soko beru paji taji
  weru miru kuro truni sogo pule latek konang pelang rumpuk cungkup cangkring dagan began palangan pajangan labuhan patihan tanggungan parengan bedahan gowok godog tunggul tritunggal purwokerto surabayan wangen sekaran pucuk karangan
  girik jugo cerme besur dibe kebonsari plumpang kalen garung wanar wudi`);

/** Nama jalan yang umum di Lamongan dan kota sekitar; kata-katanya bukan nama desa. */
const STREETS: readonly (readonly string[])[] = `veteran|lamongrejo|sunan drajat|sunan giri|sunan kalijaga|sunan ampel|sunan bonang|sunan kudus|sunan muria|sunan gunung jati|basuki rahmat|basuki rachmat|kusuma bangsa|kusumabangsa|ki sarmidi mangunsarkoro
  |ki sarmidi|sarmidi mangunsarkoro|sarmidi|panglima sudirman|jenderal sudirman|jend sudirman|pb sudirman|sudirman|jaksa agung suprapto|jaksa agung|ahmad yani|achmad yani|a yani|yani|kh ahmad dahlan|ahmad dahlan|kh hasyim asyari|hasyim asyari|kh wahid hasyim
  |wahid hasyim|wachid hasyim|dr wahidin sudiro husodo|dr wahidin sudirohusodo|dr wahidin|wahidin sudiro husodo|wahidin|dr soetomo|dr sutomo|soetomo|sutomo|sumargo|andansari|andan sari|andanwangi|andan wangi|kyai amin|kiai amin|kh amin|pahlawan|mastrip
  |soewoko|suwoko|kombespol duryat|kombes pol duryat|kombes duryat|duryat|gajah mada|gajahmada|pangeran diponegoro|diponegoro|imam bonjol|hayam wuruk|merdeka|pemuda|ra kartini|kartini|jend gatot subroto|gatot subroto|s parman|mt haryono|di panjaitan
  |hos cokroaminoto|cokroaminoto|teuku umar|raden wijaya|airlangga|brawijaya|trunojoyo|untung suropati|gubernur suryo|kapten tendean|mayjend sungkono|mayjen sungkono|patimura|pattimura|sam ratulangi|ir soekarno|soekarno hatta|kh mas mansyur|mawar|melati
  |kenanga|anggrek|dahlia|flamboyan|cempaka|teratai|tulip|kamboja|cendana|mangga|rambutan|nangka|garuda|rajawali|merpati|cendrawasih|kenari|nasional|pantura|deandles|daendels`
  .split('|').map((name) => name.trim().split(/\s+/)).sort((a, b) => b.length - a.length);

const KABUPATEN_ALIASES: Readonly<Record<string, string>> = { lmg: 'lamongan', lmgn: 'lamongan', lamongn: 'lamongan', gsk: 'gresik', tbn: 'tuban', bjn: 'bojonegoro', jbg: 'jombang', mjk: 'mojokerto', sda: 'sidoarjo', sby: 'surabaya', suroboyo: 'surabaya' };

const bare = (value: string): string => value.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
/** Nama tanpa spasi, ejaan lama disamakan, huruf ganda dirapatkan: "Banjar Mendalan", "Bandjarmendalan", dan "Banjarmendalan" bernilai sama. */
const squash = (value: string): string => bare(value).replace(/[^a-z0-9]+/g, '').replace(/dj/g, 'j').replace(/tj/g, 'c').replace(/oe/g, 'u').replace(/([a-z])\1+/g, '$1');
const wordCount = (value: string): number => bare(value).split(/[^a-z0-9]+/).filter(Boolean).length;

function buildIndex(names: readonly string[], lamkot: readonly string[]): RegionIndex {
  const favoured = new Set(lamkot);
  const parsed = [...new Set(names)].map((name) => {
    const parts = name.replace(/\s*(?:-\s*|\()(?:no\s+)?lamkot\)?\s*$/i, '').split(',').map((part) => part.trim()).filter(Boolean);
    return { name, desa: parts[0] ?? name, kecamatan: parts[1] ?? '', kabupaten: parts[2] ?? '' };
  }).filter((entry) => squash(entry.desa).length >= 3);
  // "Rumah" daftar ini: kabupaten dan kecamatan LAMKOT, atau kabupaten dengan desa terbanyak bila LAMKOT tidak diketahui.
  const home = parsed.filter((entry) => favoured.has(entry.name) && entry.kabupaten);
  const counts = new Map<string, number>();
  for (const entry of home.length ? home : parsed) if (entry.kabupaten) counts.set(squash(entry.kabupaten), (counts.get(squash(entry.kabupaten)) ?? 0) + 1);
  const homeKabupaten = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
  const homeKecamatan = home.length ? squash(home[0]!.kecamatan) : homeKabupaten;

  const entries: Entry[] = parsed.map((entry) => {
    const kecamatanKey = squash(entry.kecamatan); const kabupatenKey = squash(entry.kabupaten);
    const rank = favoured.has(entry.name) ? 3 : !entry.kabupaten ? 1 : kabupatenKey !== homeKabupaten ? 0 : kecamatanKey === homeKecamatan ? 2 : 1;
    return { ...entry, desaKey: squash(entry.desa), kecamatanKey, kabupatenKey, words: wordCount(entry.desa), rank };
  });
  const byDesa = new Map<string, Entry[]>(); const kecamatan = new Map<string, Set<string>>(); const kabupaten = new Map<string, string>();
  let maxWords = 1;
  for (const entry of entries) {
    const same = byDesa.get(entry.desaKey);
    if (same) same.push(entry); else byDesa.set(entry.desaKey, [entry]);
    if (entry.kecamatanKey) kecamatan.set(entry.kecamatanKey, (kecamatan.get(entry.kecamatanKey) ?? new Set<string>()).add(entry.kabupatenKey));
    if (entry.kabupatenKey) kabupaten.set(entry.kabupatenKey, entry.kabupaten);
    maxWords = Math.max(maxWords, entry.words);
  }
  for (const same of byDesa.values()) same.sort((a, b) => b.rank - a.rank || a.kabupaten.localeCompare(b.kabupaten) || a.kecamatan.localeCompare(b.kecamatan));
  return { entries, byDesa, kecamatan, kabupaten, maxWords: Math.min(4, maxWords + 1), near: entries.filter((entry) => entry.rank > 0) };
}

// Indeks dibuat sekali per daftar: daftar yang sama dipakai untuk semua chat selama halaman atau permintaan memegangnya.
const cache = new WeakMap<readonly string[], { lamkot: string; index: RegionIndex }>();
export function regionIndex(names: readonly string[], lamkot: readonly string[] = []): RegionIndex {
  const signature = lamkot.join('|');
  const known = cache.get(names);
  if (known && known.lamkot === signature) return known.index;
  const index = buildIndex(names, lamkot);
  cache.set(names, { lamkot: signature, index });
  return index;
}

type Token = { word: string; breakBefore: boolean; name: 'street' | 'streetTail' | 'alley' | 'housing' | 'place' | null };

function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  const pattern = /[a-z0-9]+/g;
  const value = bare(text).replace(/'/g, '');
  let end = 0;
  for (let match = pattern.exec(value); match; match = pattern.exec(value)) {
    const between = value.slice(end, match.index);
    tokens.push({ word: match[0], breakBefore: tokens.length === 0 || /[,;:.()\n/|]/.test(between), name: null });
    end = match.index + match[0].length;
  }
  markNames(tokens);
  return tokens;
}

/** Menandai kata yang menjadi bagian nama jalan, gang, perumahan, atau tempat, supaya "Jl. Lamongrejo" tidak dibaca sebagai desa Lamongrejo. */
function markNames(tokens: Token[]): void {
  const stops = (at: number): boolean => at >= tokens.length || tokens[at]!.breakBefore || /^\d/.test(tokens[at]!.word) || ADDRESS_WORD.has(tokens[at]!.word);
  for (let i = 0; i < tokens.length; i++) {
    const { word } = tokens[i]!;
    // Titik sesudah singkatan ("Jl. Veteran") bukan jeda.
    const first = i + 1;
    if (first >= tokens.length) break;
    if (STREET_MARK.has(word)) {
      const known = STREETS.find((street) => street.every((part, offset) => tokens[first + offset]?.word === part));
      if (known) { for (let k = 0; k < known.length; k++) tokens[first + k]!.name = 'street'; continue; }
      let last = first;
      while (last - first < 4 && (last === first ? !/^\d/.test(tokens[last]!.word) && !ADDRESS_WORD.has(tokens[last]!.word) : !stops(last))) last++;
      for (let k = first; k < last; k++) tokens[k]!.name = k > first && k === last - 1 && tokens[first]!.word !== 'raya' && !PERSON_MARK.has(tokens[k - 1]!.word) ? 'streetTail' : 'street';
    } else if (ALLEY_MARK.has(word) && !tokens[i]!.name) {
      if (!/^\d/.test(tokens[first]!.word) && !ADDRESS_WORD.has(tokens[first]!.word)) tokens[first]!.name ??= 'alley';
    } else if (HOUSING_MARK.has(word) || PLACE_MARK.has(word)) {
      const kind = HOUSING_MARK.has(word) ? 'housing' : 'place';
      for (let k = first; k - first < 3 && !(k === first ? ADDRESS_WORD.has(tokens[k]!.word) : stops(k)); k++) if (!/^\d/.test(tokens[k]!.word)) tokens[k]!.name ??= kind;
    }
  }
}

type Hit = { entry: Entry; at: number; size: number; score: number; kecamatan: boolean; marked: boolean; whole: boolean; flag: string | null; typo: boolean };

function readMentions(tokens: readonly Token[], index: RegionIndex): { kecamatan: { key: string; at: number; size: number; explicit: boolean }[]; kabupaten: { key: string; at: number }[] } {
  const kecamatan: { key: string; at: number; size: number; explicit: boolean }[] = []; const kabupaten: { key: string; at: number }[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const alias = KABUPATEN_ALIASES[tokens[i]!.word] ?? squash(tokens[i]!.word);
    if (index.kabupaten.has(alias)) kabupaten.push({ key: alias, at: i });
    for (let size = 2; size >= 1; size--) {
      if (i + size > tokens.length || (size === 2 && tokens[i + 1]!.breakBefore)) continue;
      const key = squash(tokens.slice(i, i + size).map((token) => token.word).join(''));
      if (!index.kecamatan.has(key)) continue;
      kecamatan.push({ key, at: i, size, explicit: i > 0 && KECAMATAN_MARK.has(tokens[i - 1]!.word) });
      break;
    }
  }
  return { kecamatan, kabupaten };
}

function collect(tokens: readonly Token[], index: RegionIndex): Hit[] {
  const { kecamatan, kabupaten } = readMentions(tokens, index);
  const hits: Hit[] = [];
  const consider = (entries: readonly Entry[], at: number, size: number, typo: boolean): void => {
    const before = at > 0 && !(tokens[at]!.breakBefore && !DESA_MARK.has(tokens[at - 1]!.word) && !DUSUN_MARK.has(tokens[at - 1]!.word) && !PERSON_MARK.has(tokens[at - 1]!.word)) ? tokens[at - 1]!.word : '';
    if (KECAMATAN_MARK.has(before)) return;
    const marked = DESA_MARK.has(before);
    if (!marked && (PERSON_MARK.has(before) || FOOD_MARK.has(before))) return;
    const whole = at === 0 && size === tokens.length;
    const named = tokens[at]!.name;
    const everyday = size === 1 && EVERYDAY.has(tokens[at]!.word);
    for (const entry of entries) {
      const inside = (position: number): boolean => position >= at && position < at + size;
      const named_ = kecamatan.filter((mention) => mention.key === entry.kecamatanKey && !inside(mention.at));
      const adjacent = named_.some((mention) => mention.at >= at + size && mention.at - (at + size) <= (mention.explicit ? 2 : 1) && !tokens.slice(at + size, mention.at).some((token) => !KECAMATAN_MARK.has(token.word)));
      const kecamatanSaid = adjacent || named_.some((mention) => mention.explicit || size > 1 || marked);
      const cities = kabupaten.filter((mention) => !inside(mention.at)).map((mention) => mention.key);
      const city = cities.includes(entry.kabupatenKey);
      // Kabupaten lain disebut ("Pasar Turi Surabaya"): desa bernama sama di sini bukan yang dimaksud.
      if (cities.length && !city && entry.kabupatenKey) continue;
      if (entry.rank === 0 && !kecamatanSaid && !city) {
        // Hanya ada di kabupaten lain dan tidak disebut: saran saja, itu pun bila bukan kata umum.
        if (!everyday && !named && !typo && (marked || whole)) hits.push({ entry, at, size, score: -3, kecamatan: false, marked, whole, flag: 'Desa ini di luar Kabupaten Lamongan.', typo });
        continue;
      }
      let score = [0, 0.5, 1.5, 2][entry.rank]!;
      let flag: string | null = null;
      if (marked) score += 5;
      if (adjacent) score += 5; else if (kecamatanSaid) score += 3;
      if (city) score += entry.rank === 0 ? 4 : 1;
      if (whole) score += 2;
      if (entry.words > 1) score += 1;
      if (entry.desaKey === entry.kecamatanKey) score += 1;
      if (!marked && !kecamatanSaid) {
        if (everyday && !whole) score -= 6;
        if (named === 'street') { score -= tokens[at - 1]?.word === 'raya' || size > 1 ? 4 : 6; flag = 'Nama ini tertulis sebagai nama jalan.'; }
        if (named === 'alley' && entry.words === 1) score -= 6;
        if (named === 'streetTail') { score -= entry.rank >= 2 ? 1 : 4; flag = 'Nama desa menempel pada nama jalan.'; }
        if (named === 'housing' && entry.words === 1) { score -= 1; flag = 'Diambil dari nama perumahan atau kos.'; }
        if (named === 'place') { score -= 1; flag = 'Diambil dari nama tempat, sekolah, atau toko.'; }
        // "RSUD dr Soetomo Surabaya" bukan alamat di Kelurahan Dr Sutomo.
        if (named && entry.rank === 0) score -= 5;
        if (DUSUN_MARK.has(before)) { score -= 1; flag = 'Di chat tertulis sebagai dusun.'; }
      }
      if (typo) { score -= 1.5; flag = 'Ejaan di chat sedikit berbeda.'; }
      hits.push({ entry, at, size, score, kecamatan: kecamatanSaid, marked, whole, flag, typo });
    }
  };

  for (let i = 0; i < tokens.length; i++) {
    for (let size = Math.min(index.maxWords, tokens.length - i); size >= 1; size--) {
      const slice = tokens.slice(i, i + size);
      if (slice.some((token, offset) => offset > 0 && token.breakBefore)) continue;
      const entries = index.byDesa.get(squash(slice.map((token) => token.word).join('')));
      if (!entries) continue;
      // Kata-kata pendek yang kebetulan menyatu menjadi nama desa tidak dihitung.
      if (size > 1 && entries[0]!.words === 1 && slice.some((token) => token.word.length < 3)) continue;
      consider(entries, i, size, false);
      break;
    }
  }
  if (!hits.some((hit) => hit.score >= 0)) {
    for (const [i, token] of tokens.entries()) {
      if (!(i > 0 && DESA_MARK.has(tokens[i - 1]!.word)) && !(token.name === null && token.word.length >= 7)) continue;
      const near = closest(squash(token.word), index);
      if (near.length) consider(near, i, 1, true);
    }
  }
  return hits;
}

/** Desa di sekitar Lamongan yang ejaannya beda satu huruf (dua huruf untuk nama panjang). Dua nama yang sama dekatnya berarti tidak ada yang menang. */
function closest(key: string, index: RegionIndex): Entry[] {
  if (key.length < 6) return [];
  let best = 3; let found: Entry[] = [];
  for (const entry of index.near) {
    const allowed = entry.desaKey.length >= 10 && key.length >= 8 ? 2 : 1;
    if (entry.desaKey[0] !== key[0] || Math.abs(entry.desaKey.length - key.length) > allowed) continue;
    const distance = editDistance(key, entry.desaKey, allowed);
    if (distance > allowed) continue;
    if (distance < best) { best = distance; found = [entry]; } else if (distance === best) found.push(entry);
  }
  return new Set(found.map((entry) => entry.desaKey)).size === 1 ? found : [];
}

/** Jarak ejaan dengan pertukaran dua huruf bersebelahan dihitung satu; berhenti lebih awal bila sudah melewati batas. */
function editDistance(left: string, right: string, limit: number): number {
  let older: number[] = []; let previous = Array.from({ length: right.length + 1 }, (_value, at) => at);
  for (let i = 1; i <= left.length; i++) {
    const current = [i]; let lowest = i;
    for (let j = 1; j <= right.length; j++) {
      let cost = Math.min(previous[j]! + 1, current[j - 1]! + 1, previous[j - 1]! + (left[i - 1] === right[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && left[i - 1] === right[j - 2] && left[i - 2] === right[j - 1]) cost = Math.min(cost, older[j - 2]! + 1);
      current[j] = cost; lowest = Math.min(lowest, cost);
    }
    if (lowest > limit) return limit + 1;
    older = previous; previous = current;
  }
  return previous[right.length]!;
}

const FILL = 0; const OFFER = -4.5; const MAX_CANDIDATES = 5;
const NOTHING: RegionReading = { name: null, sure: false, reason: null, candidates: [] };

export function readRegion(text: string, index: RegionIndex): RegionReading {
  if (!index.entries.length || !text.trim()) return { ...NOTHING, candidates: [] };
  const tokens = tokenize(text.slice(0, 1000));
  const hits = collect(tokens, index).sort((a, b) => b.score - a.score || b.size - a.size || b.at - a.at);
  const best = hits[0];
  if (!best || best.score < OFFER) return { ...NOTHING, candidates: [] };

  // Desa bernama sama yang juga masuk akal: berada di kabupaten yang sama dan tidak dibantah oleh kecamatan yang disebut.
  const twins = hits.filter((hit) => hit.at === best.at && hit.size === best.size && hit !== best && hit.entry.rank > 0 && best.entry.rank > 0);
  const offered = [best, ...twins, ...hits.filter((hit) => hit.score >= Math.max(OFFER, best.score - 2) && hit.at !== best.at)].map((hit) => hit.entry.name);
  const candidates = [...new Set(offered)].slice(0, MAX_CANDIDATES);
  if (best.score < FILL) return { name: null, sure: false, reason: best.flag, candidates };

  const rival = twins[0];
  if (rival && best.score - rival.score < 0.5) {
    const places = [best, ...twins].map((hit) => hit.entry.kecamatan);
    return { name: null, sure: false, reason: 'Ada ' + places.length + ' desa bernama ' + best.entry.desa + ': Kecamatan ' + joinNames(places) + '.', candidates };
  }
  const other = hits.find((hit) => hit.entry.desaKey !== best.entry.desaKey && hit.score >= FILL && best.score - hit.score < 0.5 && !hit.kecamatan);
  if (best.kecamatan && !best.typo) return { name: best.entry.name, sure: true, reason: null, candidates: [best.entry.name] };
  const elsewhere = best.entry.rank < 3 ? [...(index.kecamatan.get(best.entry.desaKey) ?? [])].filter((city) => city !== best.entry.kabupatenKey).map((city) => index.kabupaten.get(city)!) : [];
  const reason = best.flag
    ?? (twins.length ? 'Desa ' + best.entry.desa + ' juga ada di Kecamatan ' + joinNames(twins.map((hit) => hit.entry.kecamatan)) + '.' : null)
    ?? (other ? 'Di alamat juga tertulis ' + other.entry.desa + '.' : null)
    ?? (elsewhere.length ? best.entry.desa + ' juga nama kecamatan di ' + joinNames(elsewhere) + '.' : null);
  return { name: best.entry.name, sure: reason === null, reason, candidates };
}

/** Benar bila teks ini menyebut desa dengan cukup jelas; dipakai untuk mengenali potongan chat yang merupakan alamat. */
export function mentionsRegion(text: string, index: RegionIndex): boolean {
  if (!index.entries.length) return false;
  return collect(tokenize(text.slice(0, 300)), index).some((hit) => hit.score >= FILL && !hit.typo);
}

function joinNames(names: readonly string[]): string {
  const unique = [...new Set(names)];
  return unique.length < 2 ? unique.join('') : unique.slice(0, -1).join(', ') + ' dan ' + unique[unique.length - 1]!;
}
