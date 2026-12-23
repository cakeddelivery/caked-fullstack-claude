import { describe, expect, it } from 'vitest';
import { localOrderDraft, readOrderChat } from '../src/web/ui/order-draft-parser.js';
import { createRuleParser } from '../src/adapters/rule-order-parser.js';

const context = { services: [], regions: [], outlets: [], products: [] };
describe('explicit purchase-place name mapping', () => {
  it.each(['Nama tempat pembelian', '*•Nama Tempat Pembelian :*'.slice(0, -3), 'Nama   tempat   pembelian', 'Nama outlet', 'Nama toko', 'Nama resto'])('maps %s to outlet name, never outlet address', async label => {
    const text = `${label}: Warung Bu Siti`;
    const draft = localOrderDraft(text);
    expect(draft.pickup_outlet_name).toBe('Warung Bu Siti');
    expect(Object.keys(draft).filter(key => key !== 'service_code')).toEqual(['pickup_outlet_name']);
    expect(await createRuleParser().parse(text, context)).toMatchObject({ pickup_outlet_name: 'Warung Bu Siti', pickup_address: null });
  });
  it('keeps explicit real address separate from outlet name', async () => {
    const text = '*•Nama tempat pembelian :* Warung Bu Siti\n•Alamat outlet: Jl Melati 12';
    expect(localOrderDraft(text)).toEqual({ service_code: 'ED_FOOD', pickup_outlet_name: 'Warung Bu Siti', pickup_address: 'Jl Melati 12' });
    expect(await createRuleParser().parse(text, context)).toMatchObject({ pickup_outlet_name: 'Warung Bu Siti', pickup_address: 'Jl Melati 12' });
  });
  it('memisahkan nama dan alamat dari label gabungan', () => {
    expect(localOrderDraft('Alamat dan Nama tempat pembelian: Bu Siti Jl Melati')).toMatchObject({ pickup_outlet_name: 'Bu Siti', pickup_address: 'Jl Melati' });
  });
  it('dua nama tempat yang berbeda tidak dianggap pasti: keduanya disebut di daftar yang perlu dicek', () => {
    const { fields, reading } = readOrderChat('Nama tempat pembelian: Siti\nNama outlet: Budi');
    expect(fields.pickup_outlet_name).toBe('Siti');
    expect(reading.checks).toContainEqual({ field: 'outlet', reason: 'Di chat juga tertulis "Budi".' });
  });
});
