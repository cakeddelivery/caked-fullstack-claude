import { describe, expect, it } from 'vitest';
import { addressWords, rankPastRegions } from '../src/modules/orders/region-history.js';

const past = (address: string, region: string, whatsapp = '+628100000001') => ({ address, region, whatsapp });

describe('region dari order sebelumnya', () => {
  it('hanya memakai kata alamat yang khas', () => {
    expect(addressWords('Jl. Basuki Rahmat gg 3 No 12, depan masjid')).toEqual(['basuki', 'rahmat']);
    expect(addressWords('perum graha indah blok A2')).toEqual(['graha', 'indah']);
    expect(addressWords('rumah no 5')).toEqual([]);
  });
  it('alamat yang sama dari pelanggan yang sama dianggap cocok', () => {
    const found = rankPastRegions('Perum Graha Indah A2', '+628100000001', [past('perum graha indah a2', 'Made'), past('Perum Graha Indah B7', 'Made', '+628100000002')]);
    expect(found).toEqual({ same: 'Made', regions: [{ name: 'Made', orders: 2 }] });
  });
  it('alamat orang lain di jalan yang sama hanya menjadi pilihan, urut dari yang terbanyak', () => {
    const rows = [past('jl basuki rahmat 4', 'Sukomulyo', '+628100000003'), past('Jl Basuki Rahmat No 9', 'Sukomulyo', '+628100000004'), past('basuki rahmat 200', 'Sidoharjo', '+628100000005'), past('jl andansari 3', 'Sukorejo', '+628100000006')];
    expect(rankPastRegions('jl. basuki rahmat gang 3', '+628100000001', rows)).toEqual({ same: null, regions: [{ name: 'Sukomulyo', orders: 2 }, { name: 'Sidoharjo', orders: 1 }] });
  });
  it('alamat yang sama tetapi pernah memakai dua region tidak dipilihkan', () => {
    expect(rankPastRegions('perum graha indah a2', '+628100000001', [past('perum graha indah a2', 'Made'), past('perum graha indah a2', 'Plosowahyu')]).same).toBeNull();
  });
  it('alamat tanpa kata khas tidak dicarikan', () => {
    expect(rankPastRegions('rumah no 5', '+628100000001', [past('rumah no 5', 'Made')])).toEqual({ same: null, regions: [] });
  });
});
