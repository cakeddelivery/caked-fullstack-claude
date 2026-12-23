import { CHAT_FIELD_LABELS } from '../../shared/order-chat/field-labels.js';
import type { ChatField } from '../../shared/order-chat/read.js';

/** Jawaban `admin/orders/parse`: isi chat yang sudah dicocokkan dengan master data. */
export type RegionCandidate = { name: string; source: 'CHAT' | 'ORDER_LAMA' | 'AI'; orders: number };
export type ReadBy = 'LOCAL' | 'LOCAL_AI' | 'LOCAL_AI_FAILED' | 'AI';
export type ChatCheckItem = { field: ChatField | null; label: string; reason: string };
export type ParsedChat = {
  service_code: string | null; customer_name: string | null; customer_whatsapp: string | null; customer_known: boolean; recipient_name: string | null; recipient_whatsapp: string | null;
  pickup: { outlet_id: string | null; outlet_name: string | null; address: string | null; region_name: string | null };
  destination: { address: string | null; region_name: string | null; region_candidates: RegionCandidate[] };
  item_description: string | null; payment_method: 'CASH_COD' | 'BANK_TRANSFER' | null; notes: string | null; delivery_fee_payer: 'SENDER' | 'RECIPIENT' | null; passenger_count: number | null;
  scheduled_at: string | null; schedule_text: string | null; purchase_amount: number | null; map_link: string | null;
  confidence: number | null; warnings: string[]; missing_fields: string[]; assumptions: string[]; read_by: ReadBy; checks: ChatCheckItem[]; unread: string[];
};
/** Isi setiap kolom Order Manual sebagai teks; kosong berarti tidak ada di chat. */
export type ManualValues = Record<'service' | 'customer_whatsapp' | 'customer_name' | 'recipient_name' | 'recipient_whatsapp' | 'pickup' | 'pickup_region' | 'destination' | 'region' | 'item' | 'passengers' | 'schedule' | 'purchase' | 'payment' | 'notes', string>;

const NOTES_MAX = 1000; const ADDRESS_MAX = 500; const MAX_PASSENGERS = 6;
const plain = (value: string): string => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/**
 * Menyusun hasil baca chat menjadi isian Order Manual. Yang tidak punya kolom di form (pesanan Ed Food, jadwal antar, pembayar ongkir, penerima yang
 * belum lengkap) masuk ke Catatan, supaya tidak ada isi chat yang hilang tanpa diketahui admin.
 */
export function manualOrderDraft(data: ParsedChat, now: Date = new Date()): { values: ManualValues; checks: ChatCheckItem[]; missing: string[] } {
  const code = data.service_code;
  const shop = code === 'ED_FOOD' || code === 'ED_SHOP' || code === null; const send = code === 'ED_SEND'; const car = code === 'ED_CAR'; const bike = code === 'ED_BIKE'; const random = code === 'ED_RANDOM';
  const checks: ChatCheckItem[] = [...data.checks, ...data.warnings.map((reason) => ({ field: null, label: 'Isian', reason }))];
  const check = (field: ChatField, reason: string): void => { checks.push({ field, label: CHAT_FIELD_LABELS[field], reason }); };
  const notes: string[] = [];

  const { outlet_name: outlet, address } = data.pickup;
  const pickup = random ? '' : outlet && address && !plain(address).includes(plain(outlet)) ? outlet + ', ' + address : address ?? outlet ?? '';

  const lines = (data.item_description ?? '').split('\n').map((line) => line.trim()).filter(Boolean);
  if (shop && lines.length) notes.push(lines.length > 1 ? 'Pesanan:\n' + lines.map((line) => '- ' + line).join('\n') : 'Pesanan: ' + lines[0]!);
  if (data.notes) notes.push(data.notes);

  // Jam di chat selalu WIB.
  const at = data.scheduled_at ? new Date(data.scheduled_at + ':00+07:00') : null; const due = at !== null && at.getTime() > now.getTime();
  const schedule = (car || random) && due ? data.scheduled_at! : '';
  if (data.schedule_text && !schedule) notes.push((car || bike ? 'Jam Jemput: ' : 'Jam Antar: ') + data.schedule_text);
  if ((car || random) && at !== null && !due) check('schedule', 'Waktunya sudah lewat. Tanyakan jam yang baru.');

  const people = data.passenger_count;
  const passengers = car && people && people <= MAX_PASSENGERS ? String(people) : '';
  if (people && ((bike && people > 1) || (car && !passengers))) notes.push('Penumpang: ' + people + ' Orang');
  if (car && people && !passengers) check('passengers', 'Di chat ' + people + ' orang, form hanya sampai ' + MAX_PASSENGERS + '.');

  // Server hanya menyimpan penerima bila nama dan nomornya lengkap.
  const recipient = [data.recipient_name, data.recipient_whatsapp].filter((value): value is string => Boolean(value));
  if (send && recipient.length === 1) notes.push('Penerima: ' + recipient[0]!);
  if (send && data.delivery_fee_payer) notes.push('Ongkir Dibayar ' + (data.delivery_fee_payer === 'SENDER' ? 'Pengirim' : 'Penerima'));
  if (data.purchase_amount && !shop) notes.push('Nominal Di Chat: Rp' + String(data.purchase_amount).replace(/\B(?=(\d{3})+$)/g, '.'));
  if (data.map_link) notes.push('Lokasi: ' + data.map_link);

  const values: ManualValues = {
    service: code ?? '', customer_whatsapp: data.customer_whatsapp ?? '', customer_name: data.customer_name ?? '', recipient_name: send ? data.recipient_name ?? '' : '', recipient_whatsapp: send ? data.recipient_whatsapp ?? '' : '',
    pickup: pickup.slice(0, ADDRESS_MAX), pickup_region: random ? '' : data.pickup.region_name ?? '', destination: (data.destination.address ?? '').slice(0, ADDRESS_MAX), region: data.destination.region_name ?? '',
    item: send || random ? lines.join('\n') : '', passengers, schedule, purchase: shop && data.purchase_amount ? String(data.purchase_amount) : '', payment: data.payment_method ?? '',
    notes: notes.join('\n').slice(0, NOTES_MAX).trim(),
  };
  const required: [string, string][] = [
    ['Layanan', values.service], ['WhatsApp Pelanggan', values.customer_whatsapp], ['Nama Pelanggan', values.customer_name],
    ...(send && recipient.length ? [['Nama Penerima', values.recipient_name], ['WhatsApp Penerima', values.recipient_whatsapp]] as [string, string][] : []),
    ...(random ? [] : [[shop ? 'Alamat Pembelian' : send ? 'Alamat Pengambilan Barang' : 'Alamat Jemput', values.pickup]] as [string, string][]),
    ['Alamat Tujuan', values.destination], ['Region Tujuan', values.region],
    ...(shop ? [['Pesanan', lines.join('')]] as [string, string][] : send || random ? [['Detail Barang', values.item]] as [string, string][] : []),
    ...(car ? [['Jumlah Penumpang', people ? String(people) : '']] as [string, string][] : []),
  ];
  return { values, checks, missing: required.filter(([, value]) => !value).map(([label]) => label) };
}

/** Tombol pilihan region: nama singkat dan dari mana sarannya. */
export function regionChoices(candidates: readonly RegionCandidate[]): { value: string; label: string; source: string }[] {
  return candidates.map((item) => ({ value: item.name, label: item.name.split(',').slice(0, 2).map((part) => part.trim()).join(', '), source: item.source === 'ORDER_LAMA' ? item.orders + ' Order Sebelumnya' : item.source === 'AI' ? 'Saran AI' : 'Mirip Di Chat' }));
}
