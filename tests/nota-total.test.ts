import { describe, expect, it } from 'vitest';
import { extractNotaTotal } from '../src/shared/nota-total.js';

const nota = (...lines: string[]) => extractNotaTotal(lines.map((text) => ({ text })));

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
    expect(extractNotaTotal([{ text: 'TOTAL 45.000', words: [{ text: 'TOTAL', confidence: 96 }, { text: '45.000', confidence: 31 }] }])).toBeNull();
  });

  it('tidak menganggap nomor telepon, tanggal, atau jam sebagai uang', () => {
    expect(nota('Total 081234567890')).toBeNull();
    expect(nota('Total 28/12/2026')).toBeNull();
    expect(nota('Total 16:21')).toBeNull();
  });
});
