import { describe, expect, it } from 'vitest';
import { findPurchaseTotal, readAmount } from '../src/shared/order-chat/amount.js';

describe('Nominal rupiah di chat', () => {
  it.each([
    ['63rb', 63_000], ['63 ribu', 63_000], ['63k', 63_000], ['63.000', 63_000], ['Rp 63.000', 63_000], ['Rp63.000,-', 63_000], ['63,000', 63_000], ['145.500', 145_500], ['1.250.000', 1_250_000],
    ['1,2jt', 1_200_000], ['1.5 juta', 1_500_000], ['12,5rb', 12_500], ['Rp. 38ribu', 38_000], ['50000', 50_000], ['limapuluh', null], ['2', null], ['0812000', null], ['', null], ['-5rb', null], ['999jt', null],
  ])('%s', (text, expected) => {
    expect(readAmount(text)).toBe(expected);
  });
  it.each([
    ['total 63rb ya', 63_000], ['totalnya 145.000', 145_000], ['habis 38 ribu', 38_000], ['total belanja Rp 120.000', 120_000], ['notanya 57rb', 57_000], ['jumlah semua 80rb', 80_000], ['total: 45.000', 45_000], ['harga total 45k', 45_000],
  ])('total pembelian: %s', (text, expected) => {
    expect(findPurchaseTotal(text)?.amount).toBe(expected);
  });
  it.each(['tempe 5rb', 'martabak 1 (35rb)', 'total 3 bungkus', 'ongkir total 7rb', 'total ongkir 12.000', 'level 5', 'total semua 2'])('bukan total pembelian: %s', (text) => {
    expect(findPurchaseTotal(text)).toBeNull();
  });
  it('memberi letak teksnya', () => {
    const text = 'nasi 2 total 63rb ya di warung';
    const found = findPurchaseTotal(text)!;
    expect(text.slice(found.start, found.end)).toBe('total 63rb');
  });
  it('dua total yang berbeda berarti tidak pasti', () => {
    expect(findPurchaseTotal('total 63rb eh total 75rb')).toBeNull();
    expect(findPurchaseTotal('total 63rb, iya total 63.000')?.amount).toBe(63_000);
  });
});
