import { describe, expect, it } from 'vitest';
import { readChat } from '../src/shared/order-chat/read.js';

/** Contoh Cak Ed 23 Des 2026: satu order disalin sebagai beberapa pesan WhatsApp, dengan cap waktu dan nama pengirim (nomor disamarkan). */
const now = new Date('2026-12-23T20:54:00+07:00');
const body = 'kak ambil makanan disini ya. lapaknya di lapas baratnya rega jus. \n\nkirim ke graha blok T/11';
const phone = '+62 857-0000-0439';
const read = (text: string) => readChat(text, { now });

describe('order yang disalin sebagai beberapa pesan', () => {
  const forms: [string, string, string][] = [
    ['diteruskan dari akun admin sendiri', `[23/12 16.14] CAK ED DELIVERY: ${body}\n[23/12 16.14] CAK ED DELIVERY: ${phone}`, 'tanpa nama'],
    ['pelanggan lalu admin, jam berbeda', `[16.14, 23/12/2026] Rina: ${body}\n[16.15, 23/12/2026] Cak Ed Delivery: ${phone}`, 'Rina'],
    ['admin lalu pelanggan', `[23/12 16.14] Cak Ed Delivery: ${body}\n[23/12 16.20] Rina: ${phone}`, 'Rina'],
  ];
  it.each(forms)('%s: alamat, tempat ambil, dan nomor tetap terbaca', (_label, text, name) => {
    const chat = read(text);
    expect(chat.service.code).toBe('ED_SEND');
    expect(chat.pickup.address).toBe('lapas baratnya rega jus');
    expect(chat.destination.address).toBe('graha blok T/11');
    expect(chat.customer.phone).toBe('085700000439');
    expect(chat.items.map((item) => item)).toEqual(['makanan']);
    expect(chat.unread).toEqual([]);
    // Nama akun usaha bukan nama pelanggan.
    expect(chat.customer.name ?? 'tanpa nama').toBe(name);
  });

  it('balasan admin biasa tetap tidak ikut dibaca', () => {
    const chat = read('[16.14, 23/12/2026] Rina: pesen bakso 2 di depot sari kirim ke jl raya balun 8\n[16.15, 23/12/2026] Cak Ed Delivery: siap kak, ditunggu ya\n[16.16, 23/12/2026] Cak Ed Delivery: ongkir 8000 kak');
    expect(chat.notes).toEqual([]);
    expect(chat.unread).toEqual([]);
    expect(chat.destination.address).toBe('jl raya balun 8');
  });

  it('"terus gowo nang" memisahkan alamat jemput dan alamat antar', () => {
    const chat = read('tulung jupukno berkas nang omahe bu Yuni jl kusuma bangsa 12 terus gowo nang kantor kecamatan, aku Rudi 081200000321');
    expect(chat.pickup.address).toBe('omahe bu Yuni jl kusuma bangsa 12');
    expect(chat.destination.address).toBe('kantor kecamatan');
  });
});

/** Aturan Cak Ed (23 Des): driver membelikan atau antre = Ed Food; pelanggan sudah pesan, driver tinggal ambil = Ed Send. */
describe('Ed Food atau Ed Send', () => {
  it.each([
    'sudah saya pesan 2 nasi goreng di warung barokah, tinggal ambil aja, antar ke jl veteran 12',
    'tolong ambil martabak di martabak bangka alun alun, udah dipesan atas nama Sari, antar ke jl mawar 3',
    'mas jupukno sego boran sing wis tak pesen nang bu Sih, terno nang jl kusuma bangsa 5',
    'Nama: Sari\nPesanan: ayam geprek 2\nBeli di: geprek juara\nAlamat: jl mawar 3\nsudah dibayar, tinggal ambil',
  ])('sudah dipesan: %s', (text) => {
    const chat = read(text);
    expect(chat.service.code).toBe('ED_SEND');
    expect(chat.pickup.address ?? chat.pickup.outlet).toBeTruthy();
    expect(chat.destination.address).toContain('jl ');
  });

  it.each([
    'belikan bakso 2 di bakso pak man, antri ya, kirim ke jl mawar 3',
    'belum pesan kak, tolong pesankan ayam geprek 2 di geprek juara trus antar ke jl mawar 3',
    'pesen nasi goreng 2 di warung barokah, antar ke jl veteran 12',
  ])('harus dibelikan: %s', (text) => {
    expect(read(text).service.code).toBe('ED_FOOD');
  });
});
