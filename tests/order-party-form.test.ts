import { describe, expect, it } from 'vitest';
import { driverOrderPartyPayload } from '../src/web/ui/order-party-form.js';

const sender = { name: 'Pengirim', whatsapp: '081234567890' };
const recipient = { name: 'Penerima', whatsapp: '081298765432' };
const other = { name: 'Pemesan', whatsapp: '081377788899' };

describe('Driver form party payload', () => {
  it.each([
    ['SENDER', sender], ['RECIPIENT', recipient], ['OTHER', other],
  ] as const)('selects Ed Send %s as the customer without changing contacts', (customer_role, customer) => {
    expect(driverOrderPartyPayload({ service_code: 'ED_SEND', customer_role, sender, service_recipient: recipient, other_customer: customer_role === 'OTHER' ? other : undefined, delivery_fee_payer: 'RECIPIENT' })).toEqual({
      customer_name: customer.name, customer_whatsapp: customer.whatsapp,
      parties: { customer_role, sender, service_recipient: recipient, ...(customer_role === 'OTHER' ? { other_customer: other } : {}), delivery_fee_payer: 'RECIPIENT' },
    });
  });

  it('keeps a non-Send operational recipient separate from Lainnya', () => {
    expect(driverOrderPartyPayload({ service_code: 'ED_BIKE', customer_role: 'OTHER', service_recipient: recipient, other_customer: other })).toEqual({
      customer_name: other.name, customer_whatsapp: other.whatsapp,
      parties: { customer_role: 'OTHER', service_recipient: recipient, other_customer: other },
    });
  });

  it('rejects missing Send payer and incomplete selected contacts', () => {
    expect(() => driverOrderPartyPayload({ service_code: 'ED_SEND', customer_role: 'SENDER', sender })).toThrow(/ongkir/i);
    expect(() => driverOrderPartyPayload({ service_code: 'ED_SEND', customer_role: 'OTHER', sender, delivery_fee_payer: 'SENDER' })).toThrow(/lainnya/i);
    expect(() => driverOrderPartyPayload({ service_code: 'ED_FOOD', customer_role: 'CUSTOMER', service_recipient: { name: '', whatsapp: recipient.whatsapp } })).toThrow(/nama/i);
    expect(() => driverOrderPartyPayload({ service_code: 'ED_FOOD', customer_role: 'OTHER', service_recipient: recipient, other_customer: { name: 'Pemesan', whatsapp: '123' } })).toThrow(/whatsapp/i);
  });
});
