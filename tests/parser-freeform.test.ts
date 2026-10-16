import { describe, expect, it } from 'vitest';
import { localOrderDraft, missingDraftFields } from '../src/web/ui/order-draft-parser.js';
const example = 'Belikan wedang ronde 2 porsi di Ronder Uji 234 . Antar ke alamat jalan uji no 23 ,, rumah warna biru. Atas nama pelanggan uji 0800000000';
describe('explicit unlabeled Indonesian order clauses', () => {
  it('extracts explicit purchase, quantity/unit, destination landmark and named phone without guesses', () => {
    expect(localOrderDraft(example)).toEqual({ pickup_outlet_name: 'Ronder Uji 234', item_description: 'wedang ronde', order_count: '2', order_unit: 'Porsi', destination_address: 'jalan uji no 23', notes: 'rumah warna biru', customer_name: 'pelanggan uji', customer_whatsapp: '0800000000' });
  });
  it('handles case, whitespace, line breaks, polite prefix and punctuation variations', () => {
    expect(localOrderDraft('Tolong BELIKAN nasi goreng 3 PORSI di Warung Uji.\nAntarkan ke alamat Jalan Uji no. 15, pagar hijau.\nAtas nama Pemesan Uji +628000000000')).toEqual({ pickup_outlet_name: 'Warung Uji', item_description: 'nasi goreng', order_count: '3', order_unit: 'Porsi', destination_address: 'Jalan Uji no. 15', notes: 'pagar hijau', customer_name: 'Pemesan Uji', customer_whatsapp: '08000000000' });
  });
  it('recognizes another explicit item/unit and keeps address comma segments', () => {
    expect(localOrderDraft('Beli kue 4 box di Toko Uji; antar ke Jalan Uji 8, RT 02, rumah biru; atas nama Pemesan Uji')).toEqual({ pickup_outlet_name: 'Toko Uji', item_description: 'kue', order_count: '4', order_unit: 'Box', destination_address: 'Jalan Uji 8, RT 02', notes: 'rumah biru', customer_name: 'Pemesan Uji' });
  });
  it('does not infer unknown quantity/unit, prices, payment, street, service or phone', () => {
    expect(localOrderDraft('Belikan kopi di Kedai Uji. Antar ke Jalan Uji 5. Atas nama Pemesan Uji')).toEqual({ pickup_outlet_name: 'Kedai Uji', item_description: 'kopi', destination_address: 'Jalan Uji 5', customer_name: 'Pemesan Uji' });
    expect(localOrderDraft('Belikan kopi beberapa gelas di Kedai Uji')).toEqual({ pickup_outlet_name: 'Kedai Uji', item_description: 'kopi beberapa gelas' });
  });
  it('leaves multiple-item or ambiguous clauses to manual review', () => {
    expect(localOrderDraft('Belikan nasi 2 porsi dan teh 3 pcs di Warung Uji')).toEqual({});
    expect(localOrderDraft('Belikan nasi 2 porsi di Warung Uji atau Warung Lain')).toEqual({});
    expect(localOrderDraft('Belikan nasi 0 porsi di Warung Uji').order_count).toBeUndefined();
    expect(localOrderDraft('Atas nama Pemesan Uji 0800000000 atau 0811111111').customer_whatsapp).toBeUndefined();
    expect(localOrderDraft('Antar ke Jalan Uji 1 atau Jalan Lain 2').destination_address).toBeUndefined();
  });
  it('supplemental suggestions only fill fields the explicit local draft left missing', () => {
    const local = localOrderDraft(example);
    expect(missingDraftFields(local, { item_description: 'AI rewrite', notes: 'AI rewrite', customer_name: 'AI rewrite', pickup_address: 'Jalan Outlet Uji', destination_region: 'Wilayah Uji' })).toEqual({ pickup_address: 'Jalan Outlet Uji', destination_region: 'Wilayah Uji' });
    expect(missingDraftFields({}, { notes: 'AI-only complex landmark' })).toEqual({ notes: 'AI-only complex landmark' });
  });
  it('rejects conflicting explicit clauses instead of overwriting', () => {
    const draft = localOrderDraft('Antar ke Jalan Uji 1. Antar ke Jalan Uji 2. Atas nama Pemesan Uji. Atas nama Pemesan Lain');
    expect(draft.destination_address).toBeUndefined(); expect(draft.customer_name).toBeUndefined();
  });
});
