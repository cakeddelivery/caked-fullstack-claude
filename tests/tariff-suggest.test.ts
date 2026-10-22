import { describe, expect, it } from 'vitest';
import { suggestTariffType, suggestTariffTypeForAddresses } from '../src/web/ui/tariff-suggest.js';

const regions = [
  { name: 'Lamongan Kota', tariff_types: ['LAMKOT'] },
  { name: 'Sukodadi', tariff_types: ['NO_LAMKOT'] },
  { name: 'Babat', tariff_types: ['NO_LAMKOT'] },
  { name: 'Brondong', tariff_types: ['LAMKOT', 'NO_LAMKOT'] },
];

describe('suggestTariffType', () => {
  it('suggests NO_LAMKOT only when origin and destination are both NO LAMKOT in the master', () => {
    expect(suggestTariffType(regions, 'Sukodadi', 'Babat')).toBe('NO_LAMKOT');
  });
  it('suggests LAMKOT when both are LAMKOT, mixed, or the origin is empty', () => {
    expect(suggestTariffType(regions, 'Lamongan Kota', 'Lamongan Kota')).toBe('LAMKOT');
    expect(suggestTariffType(regions, 'Sukodadi', 'Lamongan Kota')).toBe('LAMKOT');
    expect(suggestTariffType(regions, '', 'Babat')).toBe('LAMKOT');
    expect(suggestTariffType(regions, 'Babat', 'Brondong')).toBe('LAMKOT');
  });
  it('keeps the current choice while the destination is unknown', () => {
    expect(suggestTariffType(regions, 'Sukodadi', 'Tidak Ada')).toBeNull();
    expect(suggestTariffType(regions, 'Sukodadi', '')).toBeNull();
  });
});

describe('suggestTariffTypeForAddresses', () => {
  it('is NO_LAMKOT when more than one address of any kind is a NO LAMKOT region', () => {
    expect(suggestTariffTypeForAddresses(regions, ['Lamongan Kota'], ['Sukodadi', 'Babat'])).toBe('NO_LAMKOT');
    expect(suggestTariffTypeForAddresses(regions, ['Sukodadi', 'Babat'], ['Lamongan Kota'])).toBe('NO_LAMKOT');
  });
  it('stays LAMKOT with a single NO LAMKOT address and waits for a known first destination', () => {
    expect(suggestTariffTypeForAddresses(regions, ['Lamongan Kota'], ['Babat', 'Lamongan Kota'])).toBe('LAMKOT');
    expect(suggestTariffTypeForAddresses(regions, ['Sukodadi'], ['Tidak Ada'])).toBeNull();
  });
});
