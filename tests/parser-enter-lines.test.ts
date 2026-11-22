import { describe, expect, it } from 'vitest';
import { localOrderDraft } from '../src/web/ui/order-draft-parser.js';

/** Cak Ed, 22 Nov 2026 (poin 17): chat lines where the answer sits under the label, and WhatsApp numbers under any phone label. */
describe('paste chat: values under their label', () => {
  it('reads "Nama :" with the name on the next line', () => {
    const draft = localOrderDraft('Nama :\nEdy\nNo. WhatsApp :\n0812 3456 7890\nAlamat :\nPerum Deltasari Blok A1\nPesanan :\nNasi goreng 2\nEs teh 2', 'ED_FOOD');
    expect(draft).toMatchObject({ customer_name: 'Edy', customer_whatsapp: '081234567890', destination_address: 'Perum Deltasari Blok A1' });
    expect(draft.item_description).toContain('Nasi goreng 2');
  });
  it('fills the WhatsApp number from No HP, Telp and WA/HP labels', () => {
    for (const label of ['No HP', 'No. Telp', 'WA/HP', 'Nomor WhatsApp Pemesan', 'Telepon']) {
      expect(localOrderDraft('Nama: Rina\n' + label + ': 0812-3456-7890', 'ED_FOOD').customer_whatsapp).toBe('081234567890');
    }
  });
  it('takes a lone unlabeled number as the customer WhatsApp', () => {
    expect(localOrderDraft('Edy 081234567890\nantar ke Jl. Veteran 5', 'ED_FOOD').customer_whatsapp).toBe('081234567890');
  });
  it('does not swallow the next label as a value', () => {
    const draft = localOrderDraft('Nama :\nNo WA : 081234567890', 'ED_FOOD');
    expect(draft.customer_name).toBeUndefined();
    expect(draft.customer_whatsapp).toBe('081234567890');
  });
});
