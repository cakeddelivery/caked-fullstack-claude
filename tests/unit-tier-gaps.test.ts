import { describe, expect, it } from 'vitest';
import { unitsWithoutOrderTier } from '../src/web/views/unit-tier-gaps.js';

const unit = (service_family: string, name: string, status = 'ACTIVE') => ({ service_family, name, status });
const tier = (service_code: string, unit: string | null, ratio_percent: number, extra: { kind?: 'ORDER' | 'ITEM'; status?: string } = {}) => ({ service_code, unit, ratio_percent, kind: extra.kind ?? 'ORDER', status: extra.status ?? 'ACTIVE' });

describe('satuan tanpa tarif jumlah order (Cak Ed, 20 Des 2026)', () => {
  const units = [unit('SHOP', 'Kresek Merah'), unit('SHOP', 'Kg'), unit('FOOD', 'Porsi')];

  it('flags a satuan that no active tier with a ratio prices', () => {
    const gaps = unitsWithoutOrderTier(units, [tier('ED_SHOP', 'Kg', 20), tier('ED_FOOD', 'Porsi', 30)]);
    expect(gaps.map((row) => row.name)).toEqual(['Kresek Merah']);
  });

  it('a tier for Semua Satuan covers every satuan of that service only', () => {
    const gaps = unitsWithoutOrderTier(units, [tier('ED_SHOP', null, 15)]);
    expect(gaps.map((row) => row.name)).toEqual(['Porsi']);
  });

  it('ignores inactive tiers, ratio 0 tiers and item tiers', () => {
    const gaps = unitsWithoutOrderTier([unit('SHOP', 'Kresek Merah')], [tier('ED_SHOP', 'Kresek Merah', 20, { status: 'INACTIVE' }), tier('ED_SHOP', 'Kresek Merah', 0), tier('ED_SHOP', null, 20, { kind: 'ITEM' })]);
    expect(gaps).toHaveLength(1);
  });

  it('skips inactive satuan and families without order tiers (Hewan, Random)', () => {
    expect(unitsWithoutOrderTier([unit('SHOP', 'Lama', 'INACTIVE'), unit('HEWAN', 'Kucing'), unit('RANDOM_SARAN', 'Beli Obat')], [])).toEqual([]);
  });
});
