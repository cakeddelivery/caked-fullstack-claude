import { describe, expect, it } from 'vitest';
import { orderSchema } from '../src/modules/orders/contracts.js';

const sender = { name: 'Sari', whatsapp: '+6281234567890' };
const recipient = { name: 'Budi', whatsapp: '+6289876543210' };
const other = { name: 'Dina', whatsapp: '+628111222333' };

const baseOrder = {
  service_code: 'ED_SEND', tariff_type: 'LAMKOT', route: 'SEARAH',
  customer_name: sender.name, customer_whatsapp: sender.whatsapp,
  pickup: { address: 'Jalan Melati 10' }, destination: { address: 'Jalan Mawar 20', region_name: 'Pusat' },
  payment_method: 'CASH_COD',
  parties: { customer_role: 'SENDER', sender, service_recipient: recipient, delivery_fee_payer: 'RECIPIENT' },
};

describe('Driver order parties contract', () => {
  it('accepts a one-character selected customer name', () => {
    const shortNameSender = { ...sender, name: 'A' };
    const parsed = orderSchema.parse({ ...baseOrder, customer_name: 'A', parties: { ...baseOrder.parties, sender: shortNameSender } });
    expect(parsed.parties.sender?.name).toBe('A');
  });

  it('accepts an Ed Send recipient customer while keeping sender and payer distinct', () => {
    const parsed = orderSchema.parse({ ...baseOrder, customer_name: recipient.name, customer_whatsapp: recipient.whatsapp,
      parties: { ...baseOrder.parties, customer_role: 'RECIPIENT', delivery_fee_payer: 'SENDER' } });
    expect(parsed.parties.customer_role).toBe('RECIPIENT');
  });

  it('accepts a separate Ed Send customer', () => {
    const parsed = orderSchema.parse({ ...baseOrder, customer_name: other.name, customer_whatsapp: other.whatsapp,
      parties: { ...baseOrder.parties, customer_role: 'OTHER', other_customer: other } });
    expect(parsed.parties.other_customer).toEqual(other);
  });

  it('accepts a separate customer for another service', () => {
    const parsed = orderSchema.parse({ ...baseOrder, service_code: 'ED_FOOD', customer_name: other.name, customer_whatsapp: other.whatsapp,
      parties: { customer_role: 'OTHER', service_recipient: recipient, other_customer: other } });
    expect(parsed.parties.customer_role).toBe('OTHER');
  });

  it('requires parties even for a legacy-shaped Driver request', () => {
    const legacyRequest = { ...baseOrder };
    Reflect.deleteProperty(legacyRequest, 'parties');
    expect(orderSchema.safeParse(legacyRequest).success).toBe(false);
  });

  it('rejects missing Ed Send payer', () => {
    expect(orderSchema.safeParse({ ...baseOrder, parties: { customer_role: 'SENDER', sender } }).success).toBe(false);
  });

  it('rejects a missing selected contact', () => {
    expect(orderSchema.safeParse({ ...baseOrder, parties: { customer_role: 'RECIPIENT', sender, delivery_fee_payer: 'SENDER' } }).success).toBe(false);
  });

  it('rejects customer snapshots inconsistent with the selected contact', () => {
    expect(orderSchema.safeParse({ ...baseOrder, customer_name: recipient.name }).success).toBe(false);
    expect(orderSchema.safeParse({ ...baseOrder, customer_whatsapp: recipient.whatsapp }).success).toBe(false);
  });

  it('rejects extra fields in the parties object', () => {
    expect(orderSchema.safeParse({ ...baseOrder, parties: { ...baseOrder.parties, invoice_owner: sender } }).success).toBe(false);
  });
});
