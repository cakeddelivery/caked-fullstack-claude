import { describe, expect, it } from 'vitest';
import { readNotaLines } from '../src/shared/nota-total.js';

const read = (...lines: string[]) => readNotaLines(lines.map((text) => ({ text })));
const nota = (...lines: string[]) => read(...lines).total;

describe('total belanja dari teks nota', () => {
  it('mengambil total, bukan tunai, kembalian, atau jumlah barang', () => {
    expect(nota('Indomie Goreng 5 x3.500 17.500', 'Teh Botol 4 x5.000 20.000', 'Roti Tawar 1 x10.000 10.000', 'TOTAL ITEM 10', 'TOTAL 47.500', 'TUNAI 50.000', 'KEMBALI 2.500')).toBe(47500);
  });

  it('memilih grand total, bukan subtotal', () => {
    expect(nota('2 Geprek 36.000', '2 Keju 26.000', 'Subtotal 62.000', 'PB1 10% 6.200', 'Grand Total 68.200', 'Cash 100.000', 'Change 31.800')).toBe(68200);
  });

  it('membaca berbagai cara menulis rupiah', () => {
    expect(nota('TOTAL HARGA Rp 1.250.000')).toBe(1250000);
    expect(nota('Total: Rp32,000')).toBe(32000);
    expect(nota('Total Bayar Rp45.000,-')).toBe(45000);
    expect(nota('TOTAL 25000')).toBe(25000);
    expect(nota('Jumlah 36.000,00')).toBe(36000);
  });

  it('menerima total yang angkanya turun ke baris berikutnya', () => {
    expect(nota('TOTAL', 'Rp 45.000')).toBe(45000);
  });

  it('mengosongkan bila tidak ada tulisan total', () => {
    expect(nota('Ayam bakar 44.000', 'Lalapan 4.000', '52.000')).toBeNull();
    expect(nota('TUNAI 50.000', 'KEMBALI 2.500')).toBeNull();
    expect(nota('Subtotal 45.000')).toBeNull();
    expect(nota()).toBeNull();
  });

  it('mengosongkan bila dua total berbeda', () => {
    expect(nota('Total 45.000', 'Total 54.000')).toBeNull();
    expect(nota('Total 45.000', 'Total Bayar 50.000')).toBeNull();
  });

  it('mengosongkan bila tunai dikurangi kembalian tidak cocok', () => {
    expect(nota('Grand Total 714.800', 'Cash 100.000', 'Change 25.200')).toBeNull();
    expect(nota('Total 50.000', 'Tunai 50.000', 'Kembali 5.000')).toBeNull();
  });

  it('mengosongkan bila potongan atau pajak tertulis sesudah total', () => {
    expect(nota('Total 60.000', 'Diskon 6.000')).toBeNull();
    expect(nota('Total 60.000', 'PPN 6.000')).toBeNull();
  });

  it('mengosongkan bila angkanya jauh di atas rincian atau kehilangan angka depan', () => {
    expect(nota('Nasi 30.000', 'Es 15.000', 'Total 450.000')).toBeNull();
    expect(nota('Subtotal 68.000', 'Total 714.800')).toBeNull();
    expect(nota('TOTAL HARGA 1 250.000')).toBeNull();
    expect(nota('TOTAL 25.00O')).toBeNull();
  });

  it('mengosongkan angka yang dibaca OCR dengan keyakinan rendah', () => {
    expect(readNotaLines([{ text: 'TOTAL 45.000', words: [{ text: 'TOTAL', confidence: 96 }, { text: '45.000', confidence: 31 }] }]).total).toBeNull();
  });

  it('tidak menganggap nomor telepon, tanggal, atau jam sebagai uang', () => {
    expect(nota('Total 081234567890')).toBeNull();
    expect(nota('Total 28/12/2026')).toBeNull();
    expect(nota('Total 16:21')).toBeNull();
  });
});

describe('jumlah dan jenis item dari nota', () => {
  it('menjumlahkan jumlah semua item, dan mengambil hanya totalnya', () => {
    expect(read('Indomie Goreng  5 x3.500  17.500', 'Teh Botol       4 x5.000  20.000', 'Roti Tawar      1 x10.000 10.000', 'TOTAL ITEM      10', 'TOTAL   47.500', 'TUNAI 50.000', 'KEMBALI 2.500'))
      .toEqual({ total: 47500, quantity: 10, items: 3 });
    expect(read('2 Geprek Original      36.000', '2 Geprek Keju          26.000', '2 Es Teh                6.000', 'Subtotal 68.000', 'PB1 10% 6.800', 'Grand Total 74.800'))
      .toEqual({ total: 74800, quantity: 6, items: 3 });
    expect(read('Nasi Campur     2   30.000', 'Es Jeruk        3   15.000', 'Total Bayar     Rp 45.000')).toEqual({ total: 45000, quantity: 5, items: 2 });
    expect(read('Kopi Susu   2 x 12.000    24.000', 'Donat  2 x 4.000  8.000', 'Total Rp32,000')).toEqual({ total: 32000, quantity: 4, items: 2 });
    expect(read('Cat Tembok 5kg  4      500.000', 'Semen 40kg     10      650.000', 'Kuas            5      100.000', 'TOTAL HARGA  Rp 1.250.000'))
      .toEqual({ total: 1250000, quantity: 19, items: 3 });
    expect(read('5x Nasi Goreng 75.000', 'Total 75.000')).toEqual({ total: 75000, quantity: 5, items: 1 });
    expect(read('Paket Hemat     2   50.000', 'Total 50.000')).toEqual({ total: 50000, quantity: 2, items: 1 });
    expect(read('Vitamin C  1  25.000', 'Masker  1  35.000', 'Subtotal 60.000', 'Diskon 10% -6.000', 'Total Belanja 54.000', 'Tunai 60.000', 'Kembali 6.000'))
      .toEqual({ total: 54000, quantity: 2, items: 2 });
  });

  it('membaca angka polos penutup nota tulis tangan hanya bila sama dengan jumlah itemnya', () => {
    expect(read('NOTA', 'Ayam bakar 2    44.000', 'Lalapan          4.000', 'Sambal           4.000', '_______', '               52.000'))
      .toEqual({ total: 52000, quantity: null, items: 3 });
    expect(read('Ayam bakar 44.000', 'Lalapan 4.000', '52.000').total).toBeNull();
  });

  it('tidak mengisi jumlah bila satu item tidak jelas jumlahnya', () => {
    expect(read('Beras 2 kg        30.000', 'Telur 1 kg        28.000', 'Total  58.000')).toEqual({ total: 58000, quantity: null, items: 2 });
    expect(read('Rokok 16 25.000', 'Total 25.000')).toEqual({ total: 25000, quantity: null, items: 1 });
    expect(read('Aqua 600ml 3.500', 'Total 3.500')).toEqual({ total: 3500, quantity: null, items: 1 });
    expect(read('Indomie 5 x3.500 71.500', 'Total 71.500')).toEqual({ total: 71500, quantity: null, items: 1 });
    expect(read('1 Nasi 15.000', '2 Es 5.000', '3 Sate 20.000', 'Total 40.000')).toEqual({ total: 40000, quantity: null, items: 3 });
  });

  it('tidak mengisi jumlah yang angkanya diragukan OCR, kecuali terbukti oleh harga satuan', () => {
    const words = (confidence: number, text: string) => [{ text, confidence }];
    expect(readNotaLines([{ text: 'Vitamin C      4      25.000', words: words(24, '4') }, { text: 'Total 25.000' }])).toEqual({ total: 25000, quantity: null, items: 1 });
    expect(readNotaLines([{ text: 'Teh Botol 4 x5.000 20.000', words: words(24, '4') }, { text: 'Total 20.000' }])).toEqual({ total: 20000, quantity: 4, items: 1 });
  });

  it('tidak mengisi jumlah bila ada item yang terlewat atau tidak cocok dengan yang tertulis', () => {
    expect(read('2 Geprek 36.000', 'Total 62.000')).toEqual({ total: 62000, quantity: null, items: null });
    expect(read('2 Geprek 36.000', '1 Es 4.000', 'TOTAL QTY 5', 'Total 40.000')).toEqual({ total: 40000, quantity: null, items: null });
  });

  it('mengosongkan total yang lebih kecil dari jumlah itemnya', () => {
    expect(nota('Nasi 30.000', 'Ayam 25.000', 'Total 30.000')).toBeNull();
    expect(nota('Semen 650.000', 'Cat 500.000', 'Total 115.000')).toBeNull();
  });

  it('tidak menganggap kepala nota sebagai item', () => {
    expect(read('Jl. Raya Made 1200', 'Nota No 5512', '28 Des 2026', '2 Geprek 36.000', 'Total 36.000')).toEqual({ total: 36000, quantity: 2, items: 1 });
  });
});
