import { describe, expect, it } from 'vitest';
import { localOrderDraft } from '../src/web/ui/order-draft-parser.js';
import { createRuleParser } from '../src/adapters/rule-order-parser.js';

const context = { services: [], regions: [], outlets: [], products: [] };
describe('explicit purchase-place name mapping', () => {
  it.each(['Nama tempat pembelian', '*•Nama Tempat Pembelian :*'.slice(0, -3), 'Nama   tempat   pembelian', 'Nama outlet', 'Nama toko', 'Nama resto'])('maps %s to outlet name, never outlet address', async label => {
    const text = `${label}: Warung Bu Siti`;
    expect(localOrderDraft(text)).toEqual({ pickup_outlet_name: 'Warung Bu Siti' });
    expect(await createRuleParser().parse(text, context)).toMatchObject({ pickup_outlet_name: 'Warung Bu Siti', pickup_address: null });
  });
  it('keeps explicit real address separate from outlet name', async () => {
    const text = '*•Nama tempat pembelian :* Warung Bu Siti\n•Alamat outlet: Jl Melati 12';
    expect(localOrderDraft(text)).toEqual({ pickup_outlet_name: 'Warung Bu Siti', pickup_address: 'Jl Melati 12' });
    expect(await createRuleParser().parse(text, context)).toMatchObject({ pickup_outlet_name: 'Warung Bu Siti', pickup_address: 'Jl Melati 12' });
  });
  it('does not treat partial, combined or conflicting name labels as certain names', async () => {
    for (const text of ['Catatan nama tempat pembelian: Bu Siti', 'Alamat dan Nama tempat pembelian: Bu Siti Jl Melati', 'Nama tempat pembelian: Siti\nNama outlet: Budi']) {
      expect(localOrderDraft(text).pickup_outlet_name).toBeUndefined();
      expect((await createRuleParser().parse(text, context)).pickup_outlet_name ?? null).toBeNull();
    }
  });
});
