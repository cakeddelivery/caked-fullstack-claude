import { describe, expect, it } from 'vitest';
import { rawParseSchema } from '../src/adapters/order-parser.js';
import { serviceOrderSchema } from '../src/modules/orders/contracts.js';
import { localOrderDraft } from '../src/web/ui/order-draft-parser.js';
import { matchRegionSuggestion } from '../src/web/ui/region-suggestion.js';

describe('dynamic Ed Send order form', () => {
  it('accepts a minimal Send draft without recipient details', () => {
    const result = serviceOrderSchema.safeParse({
      service_code: 'ED_SEND',
      pickup: { address: 'Jl. Asri 1' },
      destination: { address: 'Jl. Melati 2', region_name: 'Kota' },
      payment_method: 'CASH_COD',
    });
    expect(result.success).toBe(true);
  });

  it('preserves explicit recipient fields from parser output', () => {
    const parsed = rawParseSchema.parse({
      service_code: 'ED_SEND', customer_name: 'Sari', customer_whatsapp: '081234567890',
      recipient_name: 'Budi', recipient_whatsapp: '082233445566',
      pickup_address: 'Jl. Asri 1', destination_address: 'Jl. Melati 2',
      item_description: 'Dokumen kontrak', notes: 'Titip di satpam',
    });
    expect(parsed.recipient_name).toBe('Budi');
    expect(parsed.recipient_whatsapp).toBe('082233445566');
  });

  it('routes Send package text to the dedicated field and notes without dropping it', () => {
    const draft = localOrderDraft('ED SEND\nNama: Sari\nWA: 081234567890\nAlamat jemput: Jl. Asri 1\nAlamat tujuan: Jl. Melati 2\nDetail barang: dokumen kontrak\nCatatan: jangan dilipat', 'ED_SEND');
    expect(draft.item_description).toBe('dokumen kontrak');
    expect(draft.notes).toBe('jangan dilipat');
  });
});

describe('conservative region suggestions', () => {
  it('reports exact match, suggestion, no-match, and error without selecting a region', () => {
    expect(matchRegionSuggestion('Kota Barat', ['Kota Barat', 'Kota Timur']).status).toBe('match');
    expect(matchRegionSuggestion('Jl. Melati, Kota Barat', ['Kota Barat', 'Kota Timur']).status).toBe('suggestion');
    expect(matchRegionSuggestion('Planet Mars', ['Kota Barat', 'Kota Timur']).status).toBe('no-match');
    expect(matchRegionSuggestion('Jl. Melati', null).status).toBe('error');
    expect(matchRegionSuggestion('Jl. Melati, Kota Barat', ['Kota Barat']).value).toBeUndefined();
  });
});
