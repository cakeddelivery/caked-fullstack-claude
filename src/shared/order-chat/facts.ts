import { findDraftWhatsapp } from '../draft-whatsapp.js';
import { findPurchaseTotal, readParking } from './amount.js';
import { SHORT_TITLE } from './service.js';
import { findWhen } from './when.js';
import { NUMBER_WORDS } from './words.js';

/**
 * Hal yang bentuknya jelas di mana pun letaknya di chat: nomor WhatsApp, link peta, cara bayar, penanggung ongkir, jadwal, jumlah orang, dan total
 * belanja. Semuanya dicabut lebih dulu dan diganti satu tanda, supaya tidak ikut terbaca sebagai nama, alamat, atau pesanan.
 */
export type Fact =
  | { kind: 'phone'; value: string; who: 'sender' | 'recipient' | 'self' | null; text: string }
  | { kind: 'badPhone' | 'link' | 'when' | 'title'; text: string }
  | { kind: 'payment'; value: 'CASH_COD' | 'BANK_TRANSFER'; text: string }
  | { kind: 'payer'; value: 'SENDER' | 'RECIPIENT'; text: string }
  | { kind: 'people' | 'total' | 'parking'; value: number; text: string };

const PARKING = /\b(?:(?:biaya|uang|ongkos)\s+)?parkir(?:nya|e)?\s*[:=]?\s*((?:rp\.?\s*)?\d[\d.,]*\s*(?:rb|rbu|ribu|rebu|k)?)(?![\p{L}\p{N}])/giu;

/** Satu karakter dari area pribadi Unicode mewakili satu fakta; cleanChat() sudah membuang karakter itu dari teks pelanggan. */
const MARK = 0xe100; const MAX_FACTS = 400;
export const factAt = (char: string): number => { const code = char.charCodeAt(0) - MARK; return code >= 0 && code < MAX_FACTS ? code : -1; };

/** Judul layanan ("ED FOOD REGULER", "ed send"), bukan nama orang atau pesanan. */
const TITLE = /\bed[\s_-]?(?:food|bike|send|shop|car|random)\b(?:\s*(?:reguler|regular|reg|express|ekspres|instan|instant)\b)?/gi;
const LINK = /(?:\b(?:share?e*\s*-?\s*lo[ck]\w*|serlo[ck]|lokasi(?:nya)?|maps?|gmaps|google\s+maps?|titik(?:nya)?)\s*[:=-]?\s*)?\b(?:https?:\/\/|www\.)\S+|\b(?:maps\.app\.goo\.gl|goo\.gl\/maps|wa\.me|maps\.google\.\w+)\/\S+/gi;
const ONGKIR = '(?:ongkir|ongkos\\s*kirim|ongkos|biaya\\s*kirim)(?:nya|e|ne)?';
const PAYS = '(?:di\\s*)?(?:bayar|byr|mbayar|tanggung|nanggung)(?:nya|i|e)?';
const SIDE = '(?:pihak\\s+)?(pengirim|penerima|sing\\s+(?:ngirim|nampani|nerimo)|(?:yang|yg)\\s+(?:kirim|ngirim|terima|nerima)|saya(?:\\s+sendiri)?|aku)';
const PAYER = new RegExp('\\b(?:'
  + '(?:' + PAYS + '\\s+|biaya\\s+|pembayaran\\s+)?' + ONGKIR + '\\s*[:=]?\\s*(?:(?:nanti|iku|itu|biar|yang|yg|sing)\\s+)*(?:' + PAYS + '\\s*)?(?:(?:oleh|di|dari|dr|sama|sm|ke|nang|ten|ambek)\\s+)?' + SIDE
  + '|(?:yang|yg|sing)\\s+' + PAYS + '\\s*(?:' + ONGKIR + ')?\\s*(?:(?:iku|itu|nanti)\\s+)?' + SIDE
  + '|(?:cod|' + PAYS + ')\\s+(?:oleh|di|dari|sama|sm|ambek|nang)?\\s*(pengirim|penerima)'
  + '|(pengirim|penerima)\\s+(?:(?:yang|yg|sing)\\s+)?' + PAYS + '(?:\\s+' + ONGKIR + ')?'
  + '|(saya|aku)\\s+(?:yang|yg|sing)\\s+' + PAYS + '\\s+' + ONGKIR + ')\\b', 'gi');

const BANK = '(?:bca|bri|bni|btn|bsi|mandiri|jatim|bank\\s+\\w+|dana|ovo|gopay|shopee\\s?pay|spay|seabank|jago)';
const PAY_LEAD = '(?:(?:metode\\s+)?(?:pem)?(?:bayar|byr)(?:an)?(?:nya|e)?\\s*(?:pakai|pake|pke|via|lewat|dengan|secara|nganggo)?\\s*[:=]?\\s*|(?:pakai|pake|pke|via|lewat|by|nganggo)\\s+)';
const PAY_TAIL = '(?:\\s+(?:aja|saja|ae|wae|ya|bank|ke\\s+rekening|di\\s*tempat)\\b)*';
const CASH = new RegExp('\\b(?:' + PAY_LEAD + ')?(?:c\\.?o\\.?d(?:an)?|cash|tunai|kontan|(?:bayar|byr)\\s+(?:di\\s*)?(?:tempat|lokasi|driver(?:nya)?)|uang\\s+pas(?:\\s+(?:rp\\.?\\s*)?\\d[\\d.,]*\\s*(?:rb|ribu|k)?)?|(?:bayar|byr)(?:nya|e)?\\s+(?:pas|waktu|saat|kalau|kalo|nek|nang|di)\\s+(?:nyampe|sampai|sampe|tiba|teko|rumah|omah|lokasi|tempat|sini|sana|situ|kantor))\\b' + PAY_TAIL + '|\\b' + PAY_LEAD + 'kes\\b' + PAY_TAIL, 'gi');
const TRANSFER = new RegExp('\\b(?:' + PAY_LEAD + ')?(?:(?:di\\s*)?(?:transfer(?:an)?|tranfer|trasfer|trf|tfr|tf)|qris|qr|m-?\\s?banking|e-?wallet)\\b(?:\\s+(?:ke\\s+)?' + BANK + ')?' + PAY_TAIL + '|\\b' + PAY_LEAD + BANK + '\\b' + PAY_TAIL, 'gi');

const COUNT = '(\\d{1,2}|' + Object.keys(NUMBER_WORDS).join('|') + ')';
const PEOPLE = new RegExp('\\b(?:(?:untuk|buat|total|isi|jumlah)\\s+)?' + COUNT + '\\s*(?:orang|orng|org|penumpang|pnp|pax|wong)\\b(?:\\s+dewasa)?(?:\\s*(?:\\+|dan|sama|,)?\\s*' + COUNT + '\\s*anak(?:\\s*(?:kecil|-anak))?\\b)?', 'gi');
const PASSENGERS = new RegExp('\\b(?:jumlah\\s+)?(?:penumpang|orang)(?:nya|e)?\\s*[:=]?\\s*' + COUNT + '\\b(?!\\s*(?:orang|org|jam|pagi|siang|sore|malam))', 'gi');
const TOGETHER_COUNT = /\bber\s?-?\s?(\d{1,2})\b(?!\s*[:.]\d)/gi;
const TOGETHER: Readonly<Record<string, number>> = { sendiri: 1, sendirian: 1, dewean: 1, berdua: 2, wongloro: 2, bertiga: 3, berempat: 4, berlima: 5, berenam: 6 };
const TOGETHER_RE = new RegExp('\\b(?:' + Object.keys(TOGETHER).join('|') + ')\\b', 'gi');

/** "no wa", "HP.", "nomer saya", "WA penerima" tepat di depan nomornya. */
const PHONE_LEAD = /(?:^|[\s(,.;:-])((?:(?:no|nomor|nomer|nmr|nope)\b\.?(?:nya|e|ku)?\s*)?(?:(?:wa(?!e\b)|whatsapp|whatsap|watsap|hp|handphone|telp|telpon|telepon|telfon|tlp|kontak|contact|cp)(?:\s?(?:nya|ne)|e|ku)?\b\.?\s*(?:\/\s*(?:wa|hp|telp|telepon)\b\s*)?)?(?:(?:pengirim|penerima|pemesan|pelanggan|saya|aku|aktif)(?:nya)?\s*)?[:=-]?\s*)$/i;
const BAD_PHONE = /(^|[^\d\w+])((?:\+?62[\s-]?8|\(?0\s?8)[\d\s().-]*\d)/g;

export type PeelOptions = { now: Date; ride: boolean; label?: boolean; phoneLabel?: boolean };

/** "(hp 0812...)" dan "0812...." tetap nomor yang utuh: kurung berpasangan dan titik akhir kalimat dipisahkan dulu dari angkanya. */
function loosen(text: string): string {
  return text.replace(/\((?!\s*\d{2,4}\s*\))([^()]*)\)/g, '( $1 )').replace(/(\d)\.(?=\s|$)/g, '$1 .').replace(/(\d{9,14})\s*\/\s*(?=(?:\+?62|0)8\d)/g, '$1 , ');
}

/** Mencabut fakta dari teks. `facts` bertambah; teks yang dikembalikan memuat satu tanda di tempat tiap fakta. */
export function peel(source: string, facts: Fact[], options: PeelOptions): string {
  let text = source;
  const mark = (fact: Fact): string => { if (facts.length >= MAX_FACTS) return ' '; facts.push(fact); return ' ' + String.fromCharCode(MARK + facts.length - 1) + ' '; };

  text = text.replace(LINK, (link) => {
    const phone = /wa\.me\/(\+?62\d{9,13})/i.exec(link)?.[1];
    const found = phone ? findDraftWhatsapp(phone) : null;
    return mark(found ? { kind: 'phone', value: found.phone, who: null, text: link } : { kind: 'link', text: link });
  });

  text = text.replace(SHORT_TITLE, (all) => mark({ kind: 'title', text: all }));
  text = text.replace(TITLE, (all) => mark({ kind: 'title', text: all }));

  if (/\d{3}/.test(text)) {
    let rest = loosen(text); let done = '';
    for (let found = findDraftWhatsapp(rest); found; found = findDraftWhatsapp(rest)) {
      const before = rest.slice(0, found.index);
      const lead = PHONE_LEAD.exec(before)?.[1] ?? '';
      const who = /penerima/i.test(lead) ? 'recipient' : /pengirim/i.test(lead) ? 'sender' : /pemesan|pelanggan|saya|aku|ku\b/i.test(lead) ? 'self' : null;
      done += before.slice(0, before.length - lead.length) + mark({ kind: 'phone', value: found.phone, who, text: rest.slice(found.index, found.end).trim() });
      rest = rest.slice(found.end);
    }
    text = (done + rest).replace(/\( /g, '(').replace(/ \)/g, ')').replace(/(\d) \.(?=\s|$)/g, '$1.');
    text = text.replace(BAD_PHONE, (all: string, before: string, number: string) => {
      const digits = number.replace(/\D/g, '').length;
      // "08.30" adalah jam dan "08 orang" jumlah; yang dilaporkan hanya deret angka yang jelas dimaksudkan sebagai nomor telepon.
      return digits < 6 || (digits >= 10 && digits <= 14 && !options.phoneLabel) ? all : before + mark({ kind: 'badPhone', text: number.trim() });
    });
  }

  text = text.replace(PAYER, (all: string, ...sides: (string | undefined)[]) => {
    const side = (sides.slice(0, 5).find(Boolean) ?? '').toLowerCase();
    if (!side) return all;
    const payer = mark({ kind: 'payer', value: /penerima|terima|nerim|nampani/.test(side) ? 'RECIPIENT' : 'SENDER', text: all.trim() });
    return /\bcod\b/i.test(all) ? payer + mark({ kind: 'payment', value: 'CASH_COD', text: 'COD' }) : payer;
  });
  text = text.replace(TRANSFER, (all) => mark({ kind: 'payment', value: 'BANK_TRANSFER', text: all.trim() }));
  text = text.replace(CASH, (all) => mark({ kind: 'payment', value: 'CASH_COD', text: all.trim() }));

  text = text.replace(PARKING, (all: string, value: string) => { const amount = readParking(value); return amount === null ? all : mark({ kind: 'parking', value: amount, text: all.trim() }); });
  const total = findPurchaseTotal(text);
  if (total) text = text.slice(0, total.start) + mark({ kind: 'total', value: total.amount, text: text.slice(total.start, total.end) }) + text.slice(total.end);

  if (options.ride) {
    const number = (value: string | undefined): number => (value ? NUMBER_WORDS[value.toLowerCase()] ?? Number(value) : 0);
    text = text.replace(PEOPLE, (all: string, adults: string, children?: string) => mark({ kind: 'people', value: number(adults) + number(children), text: all.trim() }));
    text = text.replace(PASSENGERS, (all: string, count: string) => mark({ kind: 'people', value: number(count), text: all.trim() }));
    text = text.replace(TOGETHER_COUNT, (all: string, count: string) => mark({ kind: 'people', value: Number(count), text: all }));
    text = text.replace(TOGETHER_RE, (all) => mark({ kind: 'people', value: TOGETHER[all.toLowerCase()]!, text: all }));
  }

  const when = findWhen(text, options.now, { label: options.label ?? false });
  // "nanti saya kabari" bukan jadwal; hari atau jam yang disebutlah yang membuatnya jadwal.
  if (when && (when.at || when.now || !/^(?:nanti|nnti|nti|ntar|entar|mengko|engko)$/i.test(when.text.trim()))) {
    for (const span of [...when.spans].reverse()) text = text.slice(0, span.start) + mark({ kind: 'when', text: text.slice(span.start, span.end) }) + text.slice(span.end);
  }
  return text;
}
