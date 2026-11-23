import { describe, expect, it } from 'vitest';
import { orderSchema } from '../src/modules/orders/contracts.js';

const order = (recipientWhatsapp: string | undefined, destinationAddress: string) => ({
  service_code: 'ED_SEND', tariff_type: 'LAMKOT', route: 'SEARAH', customer_name: 'Edy', customer_whatsapp: '08974500707',
  parties: { customer_role: 'SENDER', sender: { name: 'Edy', whatsapp: '08974500707' }, service_recipient: { name: 'Fenti', ...(recipientWhatsapp === undefined ? {} : { whatsapp: recipientWhatsapp }) }, delivery_fee_payer: 'SENDER' },
  pickup: { address: 'Jl Pengambilan 12' }, destination: { address: destinationAddress, region_name: 'Lamongan' }, payment_method: 'CASH_COD', order_unit: 'Pcs', items: [],
});

describe('Ed Send order with an empty recipient WhatsApp', () => {
  it.each([[''], [undefined]])('is accepted when the recipient WhatsApp is %j', (value) => {
    expect(orderSchema.safeParse(order(value, 'Jl Made Mulyo 35')).success).toBe(true);
  });
  it('is rejected only for the address when it is shorter than 5 characters, and names that field', () => {
    const result = orderSchema.safeParse(order('', 'Abc'));
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues.map((issue) => issue.path.join('.'))).toEqual(['destination.address']);
  });
});
