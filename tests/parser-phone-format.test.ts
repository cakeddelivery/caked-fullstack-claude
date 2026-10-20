import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { localOrderDraft } from '../src/web/ui/order-draft-parser.js';
import { createRuleParser } from '../src/adapters/rule-order-parser.js';
const context = { services: [], regions: [], outlets: [], products: [] };
const formats = ['+6289-000-000-07', '6289 000 000 07', '089.000.000.07', '(089) 000-000-07', '+62 (89) 000 000 07', '08900000007', '628900000007'];
describe('formatted Indonesian mobile drafts', () => {
  it('preserves the exact owner regression layout without a provider call', () => {
    expect(localOrderDraft('WA: +6289-745-006-07').customer_whatsapp).toBe('08974500607');
  });
  it.each(formats)('fills labeled and named WhatsApp from %s', async phone => {
    expect(localOrderDraft(`Nama: Pemesan Uji\nWA: ${phone}`).customer_whatsapp).toBe('08900000007');
    expect(localOrderDraft(`Atas nama Pemesan Uji ${phone}`).customer_whatsapp).toBe('08900000007');
    expect(await createRuleParser().parse(`Tolong antar pesanan. WA ${phone}`, context)).toMatchObject({ customer_whatsapp: '+628900000007' });
  });
  it.each(['+6289-000', '+628900000000000000', '+6289abc00000007', '12345678901', '+62+8900000007', '(08900000007', '08900000007)', '+6289/000/000/07'])('does not rescue malformed phone %s', async phone => {
    expect(localOrderDraft(`WA: ${phone}`).customer_whatsapp).toBeUndefined();
    expect((await createRuleParser().parse(`Tolong antar pesanan. WA ${phone}`, context)).customer_whatsapp).toBeNull();
  });
  it('never turns address digits or product counts into a phone', async () => {
    const text = 'Belikan 62 porsi di Warung Uji 89. Antar ke alamat Jalan Uji no 745 blok 006 RT 07';
    expect(localOrderDraft(text).customer_whatsapp).toBeUndefined();
    expect((await createRuleParser().parse(text, context)).customer_whatsapp).toBeNull();
  });
  it('keeps public statuses provider-neutral and clipboard icon replacement non-destructive', () => {
    const source = readFileSync('src/web/views/driver-order-form.ts', 'utf8');
    expect(source).not.toContain('KelontongAI');
    expect(source).toContain('Saran Agent Cak Ed diterima');
    expect(source).not.toContain('area.value + text');
    expect(source).toContain('navigator.clipboard?.readText');
    expect(readFileSync('src/modules/orders/parser.ts', 'utf8')).not.toContain('KelontongAI');
    expect(readFileSync('src/web/views/admin-order-parser-settings.ts', 'utf8')).toContain('KelontongAI');
    expect(readFileSync('src/adapters/kelontong-order-parser.ts', 'utf8')).toContain('combo:');
  });
});
