/**
 * Tahap 1 pembaca chat pesanan (Cak Ed, 22 Des 2026): merapikan teks yang ditempel dari WhatsApp sebelum dibaca. Dipakai bersama oleh server (Order
 * Manual) dan browser (Order Baru driver), jadi tidak memakai API Node dan tidak memakai regex lookbehind (Safari lama tidak mengenalnya).
 *
 * Yang dirapikan: karakter tak terlihat dan huruf gaya, tanda tebal/miring, emoji petunjuk (📍 alamat, 👤 nama, 📞 WhatsApp), tanda daftar, dan cap
 * "[10.15, 22/12/2026] Nama:" dari pesan yang disalin. Pesan admin dibuang, tetapi pertanyaannya ("atas nama siapa?") memberi arti jawaban berikutnya.
 */
export type ChatLine = {
  text: string;
  /** Baris ini bagian dari daftar bertitik atau bernomor. */
  list: boolean;
  /** Ada baris kosong atau garis pemisah tepat sebelum baris ini. */
  gap: boolean;
};
export type CleanChat = { lines: ChatLine[]; sender: string | null; senderPhone: string | null };

export const MAX_CHAT_LENGTH = 4000;

const INVISIBLE = /[\u00ad\u034f\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufe00-\ufe0f\ufeff]/g;
const DASHES = /[\u2010-\u2015\u2212\u2043\ufe58\ufe63\uff0d]/g;
/** Penanda internal pembaca memakai area pribadi Unicode; teks dari luar tidak boleh memuatnya. */
const PRIVATE = /[\ue000-\uf8ff]/g;

const EMOJI_LABELS: readonly (readonly [RegExp, string])[] = [
  [/[\u{1f4cd}\u{1f4cc}\u{1f3e0}\u{1f3e1}\u{1f3d8}\u{1f5fa}\u{1f4ee}]/gu, 'alamat'],
  [/[\u{1f464}\u{1f465}\u{1f64b}\u{1f9d1}\u{1f468}\u{1f469}]/gu, 'nama'],
  [/[\u{1f4de}\u{1f4f1}\u{1f4f2}\u260e]/gu, 'wa'],
  [/[\u{1f4dd}\u{1f5d2}]/gu, 'catatan'],
];
const OTHER_EMOJI = /[\p{Extended_Pictographic}\u{1f1e6}-\u{1f1ff}\u{1f3fb}-\u{1f3ff}\u20e3\u{e0000}-\u{e007f}]/gu;

/** Awalan tanggal dan jam pada pesan WhatsApp yang disalin atau diekspor, sampai tepat sebelum nama pengirim. */
const DATE = String.raw`\d{1,2}[/.-]\d{1,2}(?:[/.-]\d{2,4})?`;
const CLOCK = String.raw`\d{1,2}[.:]\d{2}(?:[.:]\d{2})?(?:\s?[ap]\.?m\.?)?`;
const STAMP = new RegExp(String.raw`^\s*(?:\[\s*(?:${CLOCK}\s*,?\s*${DATE}|${DATE}\s*,?\s*${CLOCK})\s*\]|${DATE}\s*,?\s*${CLOCK}\s+-)\s*`, 'i');
const SENDER = /^([^:\n]{1,60}):(?:\s+|$)/;
const ADMIN_SENDER = /\b(?:cak\s*ed|caked|admin|cs|customer service|operator|anda|you)\b/i;
/** Kalimat khas admin saat melayani; dipakai hanya bila nama pengirim tidak memberi tahu siapa adminnya. */
const ADMIN_TALK = /\b(?:siap|baik|oke+|mohon|silah?kan)\b.*\b(?:kak|bu|pak|mas|mbak|ditunggu)\b|\batas nama siapa\b|\balamat(?:nya)?\b.*\?|\bditunggu ya\b|\bformat order\b|\bdriver(?:nya)? (?:segera|sudah|otw|meluncur)\b|\bada yang bisa (?:di)?bantu\b/i;

/** Pertanyaan admin dan label untuk jawabannya. Hanya dipakai bila pertanyaannya tentang satu hal. */
const QUESTIONS: readonly (readonly [RegExp, string])[] = [
  [/\b(?:atas\s*nama|a\.?n\.?|namanya|nama)\b/i, 'nama'],
  [/\b(?:alamat\w*|dikirim\s+ke\s*mana|diantar\s+ke\s*mana|kirim\s+ke\s*mana|antar\s+ke\s*mana|lokasi\w*)\b/i, 'alamat'],
  [/\b(?:no(?:mor|mer)?\.?\s*(?:wa|hp|telp\w*|whatsapp)|wa\s*nya|whatsapp\s*nya)\b/i, 'wa'],
  [/\b(?:pesan(?:an)?\s*(?:apa|nya)|order\s*apa|mau\s+(?:pesan|pesen|order|beli)\s+apa)\b/i, 'pesanan'],
  [/\b(?:beli\w*|tempat\w*|toko\w*|warung\w*|resto\w*)\s+(?:di\s*mana|mana|nya)\b/i, 'beli di'],
  [/\b(?:jam\s+berapa|kapan)\b/i, 'jam'],
];
const ALREADY_LABELLED = /^\s*(?:atas\s*nama|a\.?\s?n\.?\s|a\/n|an\s|nama|alamat|wa|hp|no\b|jam|pesanan|beli\b|di\b|ke\b)/i;

const BULLET = /^\s*(?:[-*\u2022\u00b7\u25cf\u25cb\u25aa\u25ab\u25e6\u27a4\u2023>~]+\s*|\+\s+)(?=\S)/;
/** "1. ", "2) ", "3.Nasi", "b. "; bukan "12.30" (jam) dan bukan "a. n Rina" (atas nama). */
const NUMBERED = /^\s*(?:\d{1,2}\s?[.)](?:\s+|(?=[^\d\s]))|(?:[b-h][.)]|a[.)](?!\s*n\b))\s+)/i;
const CHECKMARKS = /^\s*(?:[\u2705\u2714\u2611\u25b6\u27a1\u{1f539}\u{1f538}\u{1f449}]\s*)+/u;
/** Baris yang ditulis WhatsApp sendiri, bukan pelanggan. */
const SYSTEM_LINE = /^(?:<[^<>]{3,60}>|diteruskan(?: berkali-kali)?|forwarded(?: many times)?|(?:pesan ini telah|anda telah) (?:di)?hapus.*|this message was deleted.*|\S+\.(?:jpe?g|png|webp|opus|mp4|pdf|vcf) \((?:file terlampir|file attached)\)|(?:video|gambar|foto|audio|stiker|image|sticker|gif) (?:tidak disertakan|omitted))$/i;
const RULE = /^[\s_=\-~.*#\u2014]{3,}$/;

function plain(value: string): string {
  return value.normalize('NFKC').replace(PRIVATE, '').replace(INVISIBLE, '').replace(DASHES, '-')
    .replace(/[\t\f\v\p{Zs}]/gu, ' ').replace(/[\u2018\u2019\u201a\u2032`\u00b4]/g, "'").replace(/[\u201c\u201d\u201e\u2033]/g, '"').replace(/\u2044/g, '/')
    // "pesennn", "kakkk": huruf yang dipanjangkan; www dan angka romawi dibiarkan.
    .replace(/([a-hj-vyz])\1{2,}/gi, '$1');
}

/** "*Nama*: Sari", "_Alamat_", "```0812```": hanya pasangan tanda yang membungkus kata yang dibuang, jadi "2*3" tetap utuh. */
function unformat(line: string): string {
  let value = line.replace(/'{3}/g, ' ');
  for (let guard = 0; guard < 3; guard++) {
    value = value.replace(/(^|[^\p{L}\p{N}])([*_~])(?=\S)([^*_~\n]*[^*_~\s])\2(?![\p{L}\p{N}])/gu, '$1$3').replace(/(^|[\s:=])\*+(?=[\p{L}\p{N}])/gu, '$1').replace(/([\p{L}\p{N}:)])\*+(?=\s|$|:)/gu, '$1');
  }
  return value;
}

function relabelEmoji(line: string): string {
  let value = line.replace(/([0-9])\ufe0f?\u20e3/g, '$1. ');
  for (const [emoji, label] of EMOJI_LABELS) {
    value = value.replace(emoji, () => '\ue100' + label + '\ue101');
  }
  value = value.replace(OTHER_EMOJI, ' ');
  // Emoji di depan label yang sudah ditulis ("📍 Alamat: ...") atau di tengah kalimat hanya hiasan.
  return value.replace(/\ue100([a-z]+)\ue101(?:\s*\ue100[a-z]+\ue101)*\s*([^\ue100\n]*)/g, (_all, label: string, rest: string) => {
    if (!rest.trim()) return ' ';
    return /^[\p{L}\s./]{2,30}[:=]/u.test(rest) ? '\n' + rest : '\n' + label + ': ' + rest;
  });
}

type Message = { sender: string | null; lines: string[] };

function messages(text: string): { list: Message[]; stamped: boolean } {
  const list: Message[] = [];
  let stamped = false;
  for (const raw of text.split('\n')) {
    const stamp = STAMP.exec(raw);
    if (stamp) {
      const rest = raw.slice(stamp[0].length);
      const sender = SENDER.exec(rest);
      if (sender) {
        stamped = true;
        list.push({ sender: sender[1]!.trim(), lines: [rest.slice(sender[0].length)] });
        continue;
      }
      // Baris sistem WhatsApp ("Pesan terenkripsi ...") tidak punya pengirim.
      if (/^\d|^\[/.test(raw.trim()) && /enkripsi|encrypted|bergabung|joined|dihapus|deleted/i.test(rest)) { stamped = true; continue; }
    }
    if (!list.length) list.push({ sender: null, lines: [] });
    list[list.length - 1]!.lines.push(raw);
  }
  return { list, stamped };
}

const DIGITS_PHONE = /^\+?[\d\s().-]{9,20}$/;
function localPhone(value: string): string | null {
  if (!DIGITS_PHONE.test(value)) return null;
  const digits = value.replace(/\D/g, '').replace(/^62/, '0');
  return /^08\d{7,12}$/.test(digits) ? digits : null;
}

const onlyPhone = (message: Message): boolean => message.lines.every((line) => !line.trim() || localPhone(line.replace(INVISIBLE, '').trim()) !== null);

/** Pengirim pesan yang berperan sebagai admin: dari namanya, atau dari gaya bicaranya bila tepat satu dari beberapa pengirim yang begitu. */
function adminSenders(list: readonly Message[]): ReadonlySet<string> {
  const senders = new Map<string, { talk: number; total: number }>();
  for (const message of list) {
    if (!message.sender) continue;
    const count = senders.get(message.sender) ?? { talk: 0, total: 0 };
    count.total++;
    if (ADMIN_TALK.test(message.lines.join(' '))) count.talk++;
    senders.set(message.sender, count);
  }
  const named = [...senders.keys()].filter((sender) => ADMIN_SENDER.test(sender));
  // Semua isi order datang dari akun usaha sendiri (pengirim lain paling banyak hanya menempel nomor): itu order yang diteruskan admin,
  // jadi isinya yang dibaca (Cak Ed, 23 Des 2026).
  if (named.length && list.every((message) => !message.sender || named.includes(message.sender) || onlyPhone(message))) return new Set();
  if (named.length || senders.size < 2) return new Set(named);
  const talking = [...senders].filter(([, count]) => count.talk / count.total >= 0.5).map(([sender]) => sender);
  return new Set(talking.length === 1 ? talking : []);
}

export function cleanChat(input: string): CleanChat {
  const text = plain(input.slice(0, MAX_CHAT_LENGTH).replace(/\r\n?/g, '\n'));
  const { list, stamped } = messages(text);
  const admins = stamped ? adminSenders(list) : new Set<string>();
  // Nama akun usaha tidak pernah menjadi nama pelanggan.
  const first = stamped ? list.find((message) => message.sender && !admins.has(message.sender) && !ADMIN_SENDER.test(message.sender))?.sender ?? null : null;
  const senderPhone = first ? localPhone(first) : null;

  const lines: ChatLine[] = [];
  let hint: string | null = null;
  let gap = false;
  for (const message of list) {
    // Pesan admin yang isinya hanya nomor adalah nomor pelanggan yang ditempelkan, bukan balasan.
    if (message.sender !== null && admins.has(message.sender) && !onlyPhone(message)) {
      const asked = QUESTIONS.filter(([pattern]) => pattern.test(message.lines.join(' ')));
      hint = asked.length === 1 ? asked[0]![1] : null;
      continue;
    }
    for (const [index, raw] of message.lines.entries()) {
      if (!raw.trim() || RULE.test(raw)) { gap = true; continue; }
      if (SYSTEM_LINE.test(raw.trim())) continue;
      let isList = CHECKMARKS.test(raw);
      for (const piece of relabelEmoji(unformat(raw)).split('\n')) {
        let value = piece.replace(/\s+/g, ' ').trim();
        if (!value) continue;
        const bullet = BULLET.exec(value);
        if (bullet) { value = value.slice(bullet[0].length).trim(); isList = true; }
        const numbered = NUMBERED.exec(value);
        if (numbered) { value = value.slice(numbered[0].length).trim(); isList = true; }
        if (!value) continue;
        if (index === 0 && hint && !ALREADY_LABELLED.test(value)) value = hint + ': ' + value;
        lines.push({ text: value, list: isList, gap: gap && lines.length > 0 });
        gap = false;
      }
    }
    hint = null;
  }
  return { lines, sender: first && !senderPhone ? first : null, senderPhone };
}
