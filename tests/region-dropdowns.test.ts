import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { regionListMessage, rankRegions } from '../src/web/ui/region-combobox.js';
import { DraftGuard } from '../src/web/ui/order-draft-parser.js';
import { serviceOrderSchema } from '../src/modules/orders/contracts.js';

const regions = [
  { name: 'Wilayah B', tariff_types: ['NO_LAMKOT'] },
  { name: 'Wilayah A', tariff_types: ['LAMKOT'] },
];

describe('region dropdown master ongkir states', () => {
  it('explains loading, failed loading, and an empty authoritative master', () => {
    expect(regionListMessage([], 'loading')).toContain('Memuat');
    expect(regionListMessage([], 'error')).toContain('Gagal');
    expect(regionListMessage([], 'ready')).toContain('Master Ongkir');
    expect(regionListMessage(regions, 'ready')).toBeNull();
  });

  it('lists all master regions on focus and filters typed names without static additions', () => {
    expect(rankRegions(regions, '').map(row => row.name)).toEqual(['Wilayah A', 'Wilayah B']);
    expect(rankRegions(regions, 'b')).toEqual([regions[0]]);
    expect(rankRegions([], '')).toEqual([]);
  });

  it('keeps manual origin/destination selections and intentional clears protected from parser results', () => {
    const guard = new DraftGuard();
    const generation = guard.begin();
    guard.edit('stop1.region');
    guard.edit('destination.region_name');
    expect(guard.accept(generation, 'origin_region')).toBe(false);
    expect(guard.accept(generation, 'destination_region')).toBe(false);
    expect(guard.accept(guard.begin(), 'destination_region')).toBe(false);
  });

  it('keeps origin optional and existing required destination validation', () => {
    const draft = { service_code: 'ED_SEND', pickup: { address: 'Alamat pengambilan' }, destination: { address: 'Alamat pengantaran', region_name: 'Wilayah A' }, payment_method: 'CASH_COD' };
    expect(serviceOrderSchema.safeParse(draft).success).toBe(true);
    expect(serviceOrderSchema.safeParse({ ...draft, destination: { address: 'Alamat pengantaran' } }).success).toBe(false);
  });

  it('wires both controls to the authenticated master source, including loading/error retry', () => {
    const source = readFileSync('src/web/views/driver-order-form.ts', 'utf8');
    expect(source).toContain("getCached<FormData['regions']>('driver/order-regions')");
    expect(source).toContain('attachRegionCombobox(f.destination_region, () => form.regions, regionLoad)');
    expect(source).toContain('attachRegionCombobox(region, () => form.regions, regionLoad)');
    expect(source).toContain('regionLoad.status = \'loading\'');
    expect(source).toContain('regionLoad.status = \'error\'');
  });
});
