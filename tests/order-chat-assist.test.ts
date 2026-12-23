import { describe, expect, it } from 'vitest';
import { rawFromReading } from '../src/adapters/rule-order-parser.js';
import type { ParserContext, RawParse } from '../src/adapters/order-parser.js';
import { maskPhones, mergeReading, needsAssistant, trimContext } from '../src/modules/orders/chat-assist.js';
import { readChat, type ChatReading } from '../src/shared/order-chat/read.js';
import { CHAT_NOW } from './fixtures/order-chats.js';

const context: ParserContext = { services: [], regions: [], outlets: [], products: [] };
const read = (text: string): ChatReading => readChat(text, { now: CHAT_NOW });
const merge = (text: string, ai: RawParse) => { const reading = read(text); return mergeReading({ raw: rawFromReading(reading, context), reading }, ai, text); };

describe('cadangan AI: kapan dipakai', () => {
  it('tidak dipanggil bila pembaca lokal sudah lengkap', () => {
    expect(needsAssistant(read('pesen nasi goreng 2 di warung barokah, antar ke jl mawar 12, a.n Rina 081200000201'))).toBe(false);
  });
  it('dipanggil bila layanan, alamat, atau pesanan belum terbaca', () => {
    expect(needsAssistant(read('pesen nasi goreng 2 di warung barokah'))).toBe(true);
    expect(needsAssistant(read('tolong antar ke jl mawar 12'))).toBe(true);
  });
  it('dipanggil bila ada bagian chat yang tidak terbaca atau bertentangan', () => {
    expect(needsAssistant(read('Nama: Tono\nBeli di: Warung Uji\nAlamat: Jl Mawar 2\nPesanan: bakso 2\nqwerty zxcvb asdfg hjkl'))).toBe(true);
    expect(needsAssistant(read('pesen bakso 2 di warung uji. Antar ke Jalan Uji 1. Antar ke Jalan Uji 2'))).toBe(true);
  });
});

describe('cadangan AI: data yang dikirim', () => {
  it('nomor WhatsApp pelanggan tidak ikut dikirim dan dipasang lagi sesudahnya', () => {
    const masked = maskPhones('Rina 0812-0000-0202, penerima Budi +62 812 0000 0203');
    expect(masked.text).toBe('Rina NOMOR_1, penerima Budi NOMOR_2');
    expect(masked.restore({ customer_whatsapp: 'NOMOR_1', recipient_whatsapp: 'nomor_2', notes: 'hubungi NOMOR_1' })).toEqual({ customer_whatsapp: '081200000202', recipient_whatsapp: '081200000203', notes: 'hubungi 081200000202' });
  });
  it('hanya mengirim region, tempat, dan produk yang disebut di chat', () => {
    const regions = ['Made, Lamongan, Lamongan', 'Sukodadi, Sukodadi, Lamongan', 'Balun, Turi, Lamongan', ...Array.from({ length: 300 }, (_, i) => `Desa${i}, Kecamatan${i}, Lamongan`)];
    const trimmed = trimContext({ services: [{ code: 'ED_FOOD', name: 'Ed Food' }], regions, outlets: [{ id: 'a', name: 'Warung Barokah', address: 'x' }, { id: 'b', name: 'Depot Lain', address: 'y' }], products: [{ id: 'p', name: 'Bakso Urat', price: 1 }, { id: 'q', name: 'Sabun', price: 1 }] }, 'pesen bakso di warung barokah antar ke balun lamongan');
    expect(trimmed.regions).toEqual(['Balun, Turi, Lamongan']);
    expect(trimmed.outlets.map((row) => row.id)).toEqual(['a']);
    expect(trimmed.products.map((row) => row.id)).toEqual(['p']);
    expect(trimmed.services).toHaveLength(1);
  });
});

describe('cadangan AI: menggabungkan hasil', () => {
  it('mengisi yang kosong, tidak menimpa yang sudah terbaca, dan menandainya', () => {
    const { raw, checks } = merge('pesen nasi goreng 2 di warung barokah buat orang rumah hijau dekat lapangan bola', { customer_name: 'Barokah', pickup_outlet_name: 'Resto Lain', destination_address: 'rumah hijau dekat lapangan bola', confidence: 0.9 });
    expect(raw.pickup_outlet_name).toBe('warung barokah');
    expect(raw.destination_address).toBe('rumah hijau dekat lapangan bola');
    expect(checks).toContainEqual({ field: 'destination', reason: 'Dibaca oleh AI. Cocokkan dengan chat.' });
  });
  it('menolak nilai yang tidak ada di chat', () => {
    const { raw, checks } = merge('pesen nasi goreng 2 di warung barokah', { destination_address: 'Jl Sudirman 99 Jakarta', customer_name: 'Budi Santoso', recipient_whatsapp: '081299999999' });
    expect(raw.destination_address).toBeNull();
    expect(raw.customer_name).toBeNull();
    expect(checks.filter((check) => check.reason.includes('AI'))).toEqual([]);
  });
  it('region dari AI hanya menjadi saran karena menentukan ongkir', () => {
    const { raw, checks } = merge('pesen nasi goreng 2 di warung barokah antar ke perum graha indah D5', { destination_region: 'Made, Lamongan, Lamongan' });
    expect(raw.destination_region ?? null).toBeNull();
    expect(checks).toContainEqual({ field: 'destination_region', reason: 'Saran AI: Made, Lamongan, Lamongan. Pilih bila sesuai.' });
  });
  it('perbedaan bacaan tujuan disebutkan', () => {
    const { raw, checks } = merge('pesen bakso 2 di warung uji. Antar ke Jalan Mawar 1. Antar ke Jalan Melati 2', { destination_address: 'Jalan Melati 2' });
    expect(raw.destination_address).toBe('Jalan Mawar 1');
    expect(checks).toContainEqual({ field: 'destination', reason: 'AI membaca "Jalan Melati 2".' });
  });
  it('cara bayar tidak pernah ditebak AI', () => {
    expect(merge('pesen nasi goreng 2 di warung barokah', { payment_method: 'CASH_COD' }).raw.payment_method ?? null).toBeNull();
  });
});

describe('Order Manual: yang tidak punya kolom masuk ke Catatan', () => {
  it('uang parkir dan jumlah yang ditulis terpisah tidak hilang', () => {
    expect(rawFromReading(read('beli geprek 2 di depot sari antar jl mawar 2 made, parkir 2000'), context).notes).toBe('Parkir: Rp2.000');
    expect(rawFromReading(read('Tempat beli: Depot Sari\nPesanan: bakso urat\nJumlah: 3\nAlamat: jl mawar 2 made'), context).notes).toBe('Jumlah: 3');
  });
  it('jumlah yang sudah tertulis di pesanan tidak diulang', () => {
    expect(rawFromReading(read('Tempat beli: Depot Sari\nPesanan: bakso urat 3\nJumlah: 3\nAlamat: jl mawar 2 made'), context).notes ?? null).toBeNull();
  });
});
