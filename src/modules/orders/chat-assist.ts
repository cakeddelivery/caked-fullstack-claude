import type { ParserContext, RawParse } from '../../adapters/order-parser.js';
import { draftWhatsapp, findDraftWhatsapp } from '../../shared/draft-whatsapp.js';
import type { ChatCheck, ChatField, ChatReading } from '../../shared/order-chat/read.js';
import { normalizeWhatsapp } from '../../shared/security.js';

/**
 * Cadangan AI untuk pembaca chat (Cak Ed, 22 Des 2026). Pembaca lokal selalu membaca lebih dulu; AI hanya diminta membantu bila masih ada yang kosong,
 * bertentangan, atau tidak terbaca. Hasil AI mengisi yang kosong saja, harus benar-benar tertulis di chat, dan selalu ditandai untuk dicek admin.
 */
export type LocalResult = { raw: RawParse; reading: ChatReading };

const wordsOf = (value: string): string[] => value.toLowerCase().normalize('NFKC').split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** Region yang kosong saja tidak memanggil AI: region menentukan ongkir, jadi tidak boleh hasil menebak. */
export function needsAssistant(chat: ChatReading): boolean {
  const code = chat.service.code;
  const ride = code === 'ED_BIKE' || code === 'ED_CAR';
  if (!code || !chat.destination.address || chat.unread.length > 0) return true;
  if (code !== 'ED_RANDOM' && !chat.pickup.outlet && !chat.pickup.address) return true;
  if (!ride && !chat.items.length) return true;
  return chat.checks.some((check) => /juga tertulis|dua pilihan|hanya tertulis|Tidak jelas/.test(check.reason) && check.field !== 'destination_region' && check.field !== 'pickup_region');
}

/** Nomor WhatsApp diganti penanda sebelum chat dikirim ke penyedia AI, lalu dipasang lagi di jawabannya. */
export function maskPhones(text: string): { text: string; restore(raw: RawParse): RawParse } {
  const phones: string[] = [];
  let rest = text; let masked = '';
  for (let found = findDraftWhatsapp(rest); found; found = findDraftWhatsapp(rest)) {
    phones.push(found.phone);
    masked += rest.slice(0, found.index) + 'NOMOR_' + phones.length;
    rest = rest.slice(found.end);
  }
  const back = (value: string): string => value.replace(/\bNOMOR_(\d{1,2})\b/gi, (mark, index: string) => phones[Number(index) - 1] ?? mark);
  return { text: masked + rest, restore: (raw) => Object.fromEntries(Object.entries(raw).map(([key, value]) => [key, typeof value === 'string' ? back(value) : value])) as RawParse };
}

/** Penyedia AI hanya menerima region, tempat, dan produk yang namanya disebut di chat, bukan seluruh master data. */
export function trimContext(context: ParserContext, text: string): ParserContext {
  const said = new Set(wordsOf(text));
  const named = (name: string): number => { const words = wordsOf(name).filter((word) => word.length >= 3); return words.length ? words.filter((word) => said.has(word)).length / words.length : 0; };
  const best = <T extends { name: string }>(rows: readonly T[], limit: number): T[] => rows.map((row) => ({ row, score: named(row.name) })).filter((item) => item.score >= 0.5).sort((a, b) => b.score - a.score).slice(0, limit).map((item) => item.row);
  return {
    services: context.services,
    regions: context.regions.filter((name) => { const desa = wordsOf(name.split(',')[0]!); return desa.length > 0 && desa.every((word) => said.has(word)); }).slice(0, 40),
    outlets: best(context.outlets, 20), products: best(context.products, 20),
  };
}

const TEXT_FIELDS: readonly (readonly [keyof RawParse & ('customer_name' | 'recipient_name' | 'pickup_outlet_name' | 'pickup_address' | 'destination_address' | 'item_description'), ChatField])[] = [
  ['customer_name', 'customer_name'], ['recipient_name', 'recipient_name'], ['pickup_outlet_name', 'outlet'], ['pickup_address', 'pickup'], ['destination_address', 'destination'], ['item_description', 'items'],
];
const FROM_AI = 'Dibaca oleh AI. Cocokkan dengan chat.';

export function mergeReading(local: LocalResult, ai: RawParse, text: string): { raw: RawParse; checks: ChatCheck[]; unread: string[] } {
  const raw: RawParse = { ...local.raw };
  const checks = [...local.reading.checks]; let unread = [...local.reading.unread];
  const said = new Set(wordsOf(text));
  /** Setiap kata dan angka jawaban AI harus tertulis di chat; yang dikarang dibuang. */
  const quoted = (value: string): boolean => { const words = wordsOf(value); return words.length > 0 && words.every((word) => said.has(word)); };
  const doubtful = new Set(checks.map((check) => check.field));
  const send = raw.service_code === 'ED_SEND'; const ride = raw.service_code === 'ED_BIKE' || raw.service_code === 'ED_CAR';

  for (const [key, field] of TEXT_FIELDS) {
    const value = ai[key]?.trim(); const have = raw[key];
    if (!value || !quoted(value)) continue;
    if ((key === 'recipient_name' && !send) || (key === 'item_description' && ride) || (key === 'pickup_outlet_name' && (send || ride))) continue;
    if (!have) {
      // Nama tempat yang sudah ada di kolom lain tidak diulang sebagai alamat atau nama orang.
      const twin = TEXT_FIELDS.some(([other]) => other !== key && raw[other]?.toLowerCase().includes(value.toLowerCase()));
      if (twin) continue;
      raw[key] = value;
      checks.push({ field, reason: FROM_AI });
      const taken = new Set(wordsOf(value));
      unread = unread.filter((piece) => !wordsOf(piece).every((word) => taken.has(word)));
    } else if (doubtful.has(field)) {
      const mine = wordsOf(have); const theirs = wordsOf(value);
      if (!mine.every((word) => theirs.includes(word)) && !theirs.every((word) => mine.includes(word))) checks.push({ field, reason: 'AI membaca "' + value + '".' });
    }
  }

  const chatPhones = maskedPhones(text);
  for (const [key, field] of [['customer_whatsapp', 'customer_phone'], ['recipient_whatsapp', 'recipient_phone']] as const) {
    const phone = ai[key] ? draftWhatsapp(ai[key]) : null;
    if (raw[key] || !phone || !chatPhones.has(phone) || (key === 'recipient_whatsapp' && !send)) continue;
    const normalized = normalizeWhatsapp(phone);
    if (raw.customer_whatsapp === normalized || raw.recipient_whatsapp === normalized) continue;
    raw[key] = normalized; checks.push({ field, reason: FROM_AI });
  }
  if (!raw.delivery_fee_payer && ai.delivery_fee_payer && send) { raw.delivery_fee_payer = ai.delivery_fee_payer; checks.push({ field: 'payer', reason: FROM_AI }); }
  if (!raw.passenger_count && ai.passenger_count && ride) { raw.passenger_count = ai.passenger_count; checks.push({ field: 'passengers', reason: FROM_AI }); }
  if (!raw.destination_region && ai.destination_region) checks.push({ field: 'destination_region', reason: 'Saran AI: ' + ai.destination_region + '. Pilih bila sesuai.' });
  return { raw, checks, unread };
}

function maskedPhones(text: string): ReadonlySet<string> {
  const phones = new Set<string>();
  for (let rest = text, found = findDraftWhatsapp(rest); found; rest = rest.slice(found.end), found = findDraftWhatsapp(rest)) phones.add(found.phone);
  return phones;
}
