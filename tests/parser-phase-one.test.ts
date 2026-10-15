import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { localOrderDraft } from '../src/web/ui/order-draft-parser.js';
import { createRuleParser } from '../src/adapters/rule-order-parser.js';
import { matchRegionSuggestion } from '../src/web/ui/region-suggestion.js';
import { serviceOrderSchema } from '../src/modules/orders/contracts.js';
const context = { services: ['ED_SEND', 'ED_FOOD', 'ED_SHOP'].map(code => ({ code, name: code })), regions: ['Kota Barat', 'Kota Timur'], outlets: [], products: [] };
describe('parser Phase 1 only', () => {
  const full = 'Layanan: Ed Send\nNama pengirim: pengirim uji\nWA pengirim: 08900000001\nNama penerima: penerima uji\nWA penerima: +62 (89) 000-000-02\nAlamat pengambilan: Jl. Uji 1, Kota Barat\nAlamat tujuan: Jl. Uji 2, Kota Timur\nBarang: dokumen rapuh\nCatatan: jangan dilipat';
  it('extracts both Send contacts independently with existing normalization', () => {
    expect(localOrderDraft(full, 'ED_SEND')).toMatchObject({ customer_name: 'pengirim uji', customer_whatsapp: '08900000001', recipient_name: 'penerima uji', recipient_whatsapp: '08900000002', item_description: 'dokumen rapuh', notes: 'jangan dilipat' });
  });
  it('keeps free-form recipient phone separate from sender', () => {
    const draft = localOrderDraft('Ed Send, pengirim pengirim uji WA 08900000001, penerima penerima uji WA +62 89 000 000 02, ambil paket dokumen di Jl. Uji 1, antar ke Jl. Uji 2', 'ED_SEND');
    expect(draft).toMatchObject({ customer_name: 'pengirim uji', customer_whatsapp: '08900000001', recipient_name: 'penerima uji', recipient_whatsapp: '08900000002', item_description: 'paket dokumen' });
  });
  it('does not treat recipient-only contact as customer', () => {
    const draft = localOrderDraft('Layanan: Ed Send\nPenerima: penerima uji\nWA penerima: 08900000002', 'ED_SEND');
    expect(draft.customer_whatsapp).toBeUndefined();
    expect(draft.customer_name).toBeUndefined();
    expect(draft.recipient_whatsapp).toBe('08900000002');
  });
  it('keeps rule-parser Send recipient and goods without changing payer semantics', async () => {
    expect(await createRuleParser().parse(full, context)).toMatchObject({ customer_whatsapp: '+628900000001', recipient_name: 'penerima uji', recipient_whatsapp: '+628900000002', item_description: 'dokumen rapuh', notes: 'jangan dilipat' });
  });
  it.each([
    ['ED_FOOD', 'Pesanan: nasi uji 2\ntanpa sambal\nCatatan: pisahkan kuah', 'nasi uji 2\ntanpa sambal', 'pisahkan kuah'],
    ['ED_SHOP', 'Belanja: sabun uji 2\nukuran besar\nCatatan: jangan substitusi', 'sabun uji 2\nukuran besar', 'jangan substitusi'],
    ['ED_SEND', 'Barang: paket kaca\nlapisi busa\nCatatan: telepon sebelum tiba', 'paket kaca\nlapisi busa', 'telepon sebelum tiba'],
  ])('preserves %s source details and notes', (service, text, details, notes) => {
    expect(localOrderDraft(text, service)).toMatchObject({ item_description: details, notes });
  });
  it('preserves repeated explicit notes rather than treating as ambiguous', () => {
    expect(localOrderDraft('Catatan: satu\nCatatan: dua', 'ED_SEND').notes).toBe('satu\ndua');
  });
  it('requires whole region names and never auto selects uncertain addresses', () => {
    expect(matchRegionSuggestion('Kota Barat', context.regions)).toMatchObject({ status: 'match', value: 'Kota Barat' });
    expect(matchRegionSuggestion('Jl. Uji, Kota Barat', context.regions)).toEqual({ status: 'suggestion', candidates: ['Kota Barat'] });
    expect(matchRegionSuggestion('Barat', context.regions).status).toBe('no-match');
    expect(matchRegionSuggestion('Kota Baratdaya', context.regions).status).toBe('no-match');
    expect(matchRegionSuggestion('Kota Barat / Kota Timur', context.regions).status).toBe('suggestion');
    expect(matchRegionSuggestion('Jl. Uji', null).status).toBe('error');
  });
  it('still accepts minimal Send and existing complete recipient payload', () => {
    const base = { service_code: 'ED_SEND', payment_method: 'CASH_COD', item_description: 'Dokumen Uji', pickup: { address: 'Jalan Uji 1' }, destination: { address: 'Jalan Uji 2', region_name: 'Kota Barat' }, customer_name: 'Pengirim Uji', customer_whatsapp: '08900000001' };
    expect(serviceOrderSchema.safeParse(base).success).toBe(true);
    expect(serviceOrderSchema.safeParse({ ...base, recipient: { name: 'Penerima Uji', whatsapp: '08900000002' } }).success).toBe(true);
  });
  it('renders notes and connects conservative region confirmation without payer toggle', () => {
    const source = readFileSync('src/web/views/driver-order-form.ts', 'utf8');
    expect(source).toContain('matchRegionSuggestion');
    expect(source).toContain('data-region-status');
    expect(source).not.toMatch(/Pemesan\s*=|invoice_owner|payer_role|payer_type/);
    expect(source).not.toContain('f.notes.root.hidden = true');
  });
});
