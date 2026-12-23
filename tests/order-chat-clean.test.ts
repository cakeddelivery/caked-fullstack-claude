import { describe, expect, it } from 'vitest';
import { cleanChat } from '../src/shared/order-chat/clean.js';

const lines = (text: string) => cleanChat(text).lines.map((line) => line.text);

describe('Membersihkan chat WhatsApp sebelum dibaca', () => {
  it('membuang karakter tak terlihat, huruf gaya, dan tanda tebal/miring WhatsApp', () => {
    expect(lines('*Nama*: Sari\u200e\n_Alamat_ : Jl. Mawar\u00a05\n~WA~: ```0812```')).toEqual(['Nama: Sari', 'Alamat : Jl. Mawar 5', 'WA: 0812']);
    expect(lines('𝗡𝗮𝗺𝗮: 𝐁𝐮𝐝𝐢')).toEqual(['Nama: Budi']);
  });
  it('mengenali daftar bertitik dan bernomor tanpa menyimpan tandanya', () => {
    const chat = cleanChat('- telur 1kg\n• gula 2\n1. Combo level 2 = 2\n2) Pink lava 1\n3️⃣ Fire fries');
    expect(chat.lines.map((line) => line.text)).toEqual(['telur 1kg', 'gula 2', 'Combo level 2 = 2', 'Pink lava 1', 'Fire fries']);
    expect(chat.lines.every((line) => line.list)).toBe(true);
    expect(cleanChat('2 nasi padang').lines[0]).toMatchObject({ text: '2 nasi padang', list: false });
    expect(lines('10.30 jemput ya')).toEqual(['10.30 jemput ya']);
  });
  it('mengubah emoji petunjuk menjadi label dan membuang emoji lain', () => {
    expect(lines('👤 Budi\n📍Jl. Mawar 5\n📞 081200000001\n🙏🏻 makasih 😊')).toEqual(['nama: Budi', 'alamat: Jl. Mawar 5', 'wa: 081200000001', 'makasih']);
    expect(lines('📍 Alamat: Jl. Mawar 5')).toEqual(['Alamat: Jl. Mawar 5']);
  });
  it('baris kosong dan garis pemisah menjadi jeda, bukan isi', () => {
    const chat = cleanChat('Nama: A\n\n_____________\nWA: 1');
    expect(chat.lines.map((line) => [line.text, line.gap])).toEqual([['Nama: A', false], ['WA: 1', true]]);
  });

  it.each([
    ['WhatsApp Web', '[10.15, 22/12/2026] Bu Ani: pesen sate\n[10.16, 22/12/2026] Bu Ani: kirim ke jl andansari 15', 'Bu Ani', null],
    ['Android salin beberapa pesan', '[22/12 18.05] +62 812-0000-0006: pesen sate\n[22/12 18.06] +62 812-0000-0006: kirim ke jl andansari 15', null, '081200000006'],
    ['Android ekspor chat', '22/12/26 10.15 - Bu Ani: pesen sate\n22/12/26 10.16 - Bu Ani: kirim ke jl andansari 15', 'Bu Ani', null],
    ['iPhone', '[22/12/26 10.15.30] Bu Ani: pesen sate\n[22/12/26, 10.16.02] Bu Ani: kirim ke jl andansari 15', 'Bu Ani', null],
    ['jam 12-an', '12/22/26, 10:15 AM - Bu Ani: pesen sate\n12/22/26, 10:16 AM - Bu Ani: kirim ke jl andansari 15', 'Bu Ani', null],
  ])('membuang cap waktu dan nama pengirim pesan: %s', (_name, text, sender, phone) => {
    const chat = cleanChat(text);
    expect(chat.lines.map((line) => line.text)).toEqual(['pesen sate', 'kirim ke jl andansari 15']);
    expect(chat.sender).toBe(sender);
    expect(chat.senderPhone).toBe(phone);
  });
  it('membuang pesan admin, tetapi pertanyaannya memberi arti pada jawaban pelanggan', () => {
    const chat = cleanChat('[10.15, 22/12/2026] Ani: pesen sate 2\n[10.17, 22/12/2026] Cak Ed Delivery: Baik bu, atas nama siapa?\n[10.17, 22/12/2026] Ani: ani wijaya\n[10.18, 22/12/2026] Cak Ed Delivery: alamat pengantarannya di mana kak?\n[10.18, 22/12/2026] Ani: jl andansari 15');
    expect(chat.lines.map((line) => line.text)).toEqual(['pesen sate 2', 'nama: ani wijaya', 'alamat: jl andansari 15']);
  });
  it('pertanyaan admin yang meminta beberapa hal sekaligus tidak memberi label', () => {
    const chat = cleanChat('[10.17, 22/12/2026] Cak Ed Delivery: atas nama siapa dan alamatnya di mana?\n[10.17, 22/12/2026] Ani: ani jl andansari 15');
    expect(chat.lines.map((line) => line.text)).toEqual(['ani jl andansari 15']);
  });
  it('jawaban yang sudah berlabel tidak diberi label dua kali', () => {
    const chat = cleanChat('[10.17, 22/12/2026] Admin: atas nama siapa?\n[10.17, 22/12/2026] Ani: atas nama ani');
    expect(chat.lines.map((line) => line.text)).toEqual(['atas nama ani']);
  });
  it('baris kedua dari satu pesan tetap milik pengirim yang sama', () => {
    const chat = cleanChat('[10.15, 22/12/2026] Cak Ed Delivery: Halo kak\nformat order ya\n[10.17, 22/12/2026] Ani: pesen sate 2\nes teh 1');
    expect(chat.lines.map((line) => line.text)).toEqual(['pesen sate 2', 'es teh 1']);
  });
  it('awalan "a.n", nomor +62, dan jam di depan baris bukan tanda daftar', () => {
    expect(lines('a.n Rina\na. n Rina\n+62 812-0000-0006\n12.30 jemput\n1.Nasi 2\nb. Teh 1')).toEqual(['a.n Rina', 'a. n Rina', '+62 812-0000-0006', '12.30 jemput', 'Nasi 2', 'Teh 1']);
    expect(cleanChat('✅ nasi goreng 2\n👉 es teh 1').lines).toMatchObject([{ text: 'nasi goreng 2', list: true }, { text: 'es teh 1', list: true }]);
  });
  it('baris yang hanya berisi emoji tidak dianggap jeda, baris berisi spasi saja dianggap jeda', () => {
    expect(cleanChat('Nama: A\n😊\nWA: 1').lines.map((line) => line.gap)).toEqual([false, false]);
    expect(cleanChat('Nama: A\n   \nWA: 1').lines.map((line) => line.gap)).toEqual([false, true]);
  });
  it('admin yang namanya tidak dikenal dikenali dari gaya bicaranya', () => {
    const chat = cleanChat('[10.15, 22/12/2026] Rizky: Siap kak, atas nama siapa?\n[10.16, 22/12/2026] Ani: ani\n[10.17, 22/12/2026] Rizky: Baik kak ditunggu ya, total 45rb\n[10.18, 22/12/2026] Ani: kirim ke jl andansari 15');
    expect(chat.lines.map((line) => line.text)).toEqual(['nama: ani', 'kirim ke jl andansari 15']);
    expect(chat.sender).toBe('Ani');
  });
  it('membuang baris bawaan WhatsApp yang bukan tulisan pelanggan', () => {
    expect(lines('Diteruskan\n<Media tidak disertakan>\nnasi 2\nIMG-20261222-WA0001.jpg (file terlampir)\nPesan ini telah dihapus\n<Pesan ini diedit>')).toEqual(['nasi 2']);
  });
  it('kurung siku biasa bukan cap waktu', () => {
    expect(lines('[penting] kirim ke jl mawar 5')).toEqual(['[penting] kirim ke jl mawar 5']);
  });
  it('tidak pernah gagal untuk teks kosong, sangat panjang, atau aneh', () => {
    for (const text of ['', '   \n\n', '\ue000P1\ue001', '['.repeat(4000), 'a'.repeat(9000), '🙏'.repeat(2000)]) expect(() => cleanChat(text)).not.toThrow();
    expect(cleanChat('\ue000P1\ue001 halo').lines[0]!.text).toBe('P1 halo');
  });
});
