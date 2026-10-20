import { describe, expect, it } from 'vitest';
import { resolveDriverOrderParties, resolveOrderParties } from '../src/modules/orders/parties.js';

describe('order business parties', () => {
  it('keeps legacy orders backward-compatible: requester is sender, invoice owner, and driver contact', () => {
    expect(resolveOrderParties({ name: 'Sari', whatsapp: '+6281234567890' }, undefined, undefined)).toEqual({
      orderer_role: 'SENDER',
      sender: { name: 'Sari', whatsapp: '+6281234567890' },
      recipient: null,
      invoice_owner: { role: 'SENDER', name: 'Sari', whatsapp: '+6281234567890' },
      driver_contact: { role: 'SENDER', name: 'Sari', whatsapp: '+6281234567890' },
    });
  });

  it('makes the requester recipient when the toggle selects recipient and preserves the sender contact', () => {
    expect(resolveOrderParties(
      { name: 'Budi', whatsapp: '+6281234567890' },
      { name: 'Toko A', whatsapp: '+6289876543210' },
      'RECIPIENT',
    )).toEqual({
      orderer_role: 'RECIPIENT',
      sender: { name: 'Toko A', whatsapp: '+6289876543210' },
      recipient: { name: 'Budi', whatsapp: '+6281234567890' },
      invoice_owner: { role: 'RECIPIENT', name: 'Budi', whatsapp: '+6281234567890' },
      driver_contact: { role: 'RECIPIENT', name: 'Budi', whatsapp: '+6281234567890' },
    });
  });

  it('rejects recipient mode without an explicit sender', () => {
    expect(() => resolveOrderParties({ name: 'Budi', whatsapp: '+6281234567890' }, undefined, 'RECIPIENT')).toThrow(/pengirim/i);
  });
});

describe('Driver order parties', () => {
  const sender = { name: 'Sari', whatsapp: '+6281234567890' };
  const recipient = { name: 'Budi', whatsapp: '+6289876543210' };
  const other = { name: 'Dina', whatsapp: '+628111222333' };

  it('selects the sender by default for Ed Send while keeping the payer independent', () => {
    expect(resolveDriverOrderParties({ service_code: 'ED_SEND', customer_role: 'SENDER', sender, service_recipient: recipient, delivery_fee_payer: 'RECIPIENT' })).toEqual({
      customer: sender,
      snapshot: { customer_role: 'SENDER', sender, service_recipient: recipient, delivery_fee_payer: 'RECIPIENT' },
    });
  });

  it('selects the Ed Send recipient as customer without changing the payer', () => {
    expect(resolveDriverOrderParties({ service_code: 'ED_SEND', customer_role: 'RECIPIENT', sender, service_recipient: recipient, delivery_fee_payer: 'SENDER' })).toEqual({
      customer: recipient,
      snapshot: { customer_role: 'RECIPIENT', sender, service_recipient: recipient, delivery_fee_payer: 'SENDER' },
    });
  });

  it('selects a separate Ed Send customer without replacing operational contacts', () => {
    expect(resolveDriverOrderParties({ service_code: 'ED_SEND', customer_role: 'OTHER', sender, service_recipient: recipient, other_customer: other, delivery_fee_payer: 'SENDER' })).toEqual({
      customer: other,
      snapshot: { customer_role: 'OTHER', sender, service_recipient: recipient, delivery_fee_payer: 'SENDER' },
    });
  });

  it.each(['ED_FOOD', 'ED_SHOP', 'ED_BIKE', 'ED_CAR'])('keeps the %s service recipient as the default customer', (service_code) => {
    expect(resolveDriverOrderParties({ service_code, customer_role: 'CUSTOMER', service_recipient: recipient })).toEqual({
      customer: recipient,
      snapshot: { customer_role: 'CUSTOMER', sender: null, service_recipient: recipient, delivery_fee_payer: null },
    });
  });

  it('selects a separate non-Send customer without replacing the service recipient', () => {
    expect(resolveDriverOrderParties({ service_code: 'ED_BIKE', customer_role: 'OTHER', service_recipient: recipient, other_customer: other })).toEqual({
      customer: other,
      snapshot: { customer_role: 'OTHER', sender: null, service_recipient: recipient, delivery_fee_payer: null },
    });
  });

  it('rejects Ed Send without an explicit delivery-fee payer', () => {
    expect(() => resolveDriverOrderParties({ service_code: 'ED_SEND', customer_role: 'SENDER', sender })).toThrow(/ongkir|payer/i);
  });

  it('rejects an Ed Send recipient selected as customer without a recipient contact', () => {
    expect(() => resolveDriverOrderParties({ service_code: 'ED_SEND', customer_role: 'RECIPIENT', sender, delivery_fee_payer: 'SENDER' })).toThrow(/penerima|recipient/i);
  });

  it('rejects an Ed Send recipient payer without a recipient contact', () => {
    expect(() => resolveDriverOrderParties({ service_code: 'ED_SEND', customer_role: 'SENDER', sender, delivery_fee_payer: 'RECIPIENT' })).toThrow(/penerima|recipient/i);
  });

  it('rejects an OTHER customer without a separate contact', () => {
    expect(() => resolveDriverOrderParties({ service_code: 'ED_FOOD', customer_role: 'OTHER', service_recipient: recipient })).toThrow(/lainnya|other/i);
  });

  it('rejects service-incompatible roles and payer values', () => {
    expect(() => resolveDriverOrderParties({ service_code: 'ED_SEND', customer_role: 'CUSTOMER', sender, delivery_fee_payer: 'SENDER' })).toThrow();
    expect(() => resolveDriverOrderParties({ service_code: 'ED_CAR', customer_role: 'SENDER', service_recipient: recipient })).toThrow();
    expect(() => resolveDriverOrderParties({ service_code: 'ED_CAR', customer_role: 'CUSTOMER', service_recipient: recipient, delivery_fee_payer: 'SENDER' })).toThrow();
  });
});
