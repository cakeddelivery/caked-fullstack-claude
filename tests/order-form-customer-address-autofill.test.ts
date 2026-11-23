import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

describe('Order Baru: saved customer address follows the Pengirim / Penerima role', () => {
  const source = readFileSync('src/web/views/driver-order-form.ts', 'utf8');
  it('puts the saved address and region at the pickup place for Pengirim and the destination for Penerima', () => {
    expect(source).toContain("role === 'SENDER' ? pickupPlace() : role === 'RECIPIENT' ? destinationPlace() : null");
    expect(source).toContain('putCustomerPlace(hit, next)');
  });
  it('re-applies the customer when the role button changes, on the first and the rebuilt role field', () => {
    expect(source.match(/customerRole\.input\.addEventListener\('change', syncCustomerRole\)/g)?.length).toBe(2);
  });
});
