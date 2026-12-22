import { describe, expect, it } from 'vitest';
import { groupOrderItems, requestLine } from '../src/shared/order-items.js';

// Satu produk, beberapa request berbeda (Cak Ed, 22 Des 2026): the Merchant must see at a glance how many portions of which request to make.
const row = (product_name: string, requests: string[], quantity: number, price = 9000, note: string | null = null) =>
  ({ name: product_name + (requests.length ? ' (' + requests.join(', ') + ')' : ''), product_name, requests, note, quantity, unit_price: price, subtotal: price * quantity });

describe('order items grouped per product', () => {
  it('puts every request of one product under that product, with the total portions', () => {
    const groups = groupOrderItems([row('Seblak Ori Lv 1', ['Tanpa Mie'], 1), row('Es Teh', [], 1, 3000), row('Seblak Ori Lv 1', ['Kuah Nyemek'], 2)]);
    expect(groups.map((group) => [group.name, group.quantity, group.subtotal])).toEqual([['Seblak Ori Lv 1', 3, 27000], ['Es Teh', 1, 3000]]);
    expect(groups[0]!.rows.map((item) => [item.quantity, item.request, item.subtotal])).toEqual([[1, 'Tanpa Mie', 9000], [2, 'Kuah Nyemek', 18000]]);
    expect(groups[1]!.rows[0]!.request).toBe('');
  });

  it('shows the note a customer typed next to the chosen requests', () => {
    expect(groupOrderItems([row('Seblak', ['Tanpa Mie'], 1, 9000, 'Kuah Dipisah')])[0]!.rows[0]).toMatchObject({ request: 'Tanpa Mie', note: 'Kuah Dipisah' });
  });

  it('still reads an order from before the requests were kept apart', () => {
    expect(groupOrderItems([{ name: 'Seblak (Tanpa Mie)', quantity: 2, unit_price: 9000, subtotal: 18000 }])[0]).toMatchObject({ name: 'Seblak (Tanpa Mie)', quantity: 2, rows: [{ request: '', note: '' }] });
  });

  it('writes the requests of one product on one line, each with its own number', () => {
    const line = (...rows: Parameters<typeof row>[]) => requestLine(groupOrderItems(rows.map((args) => row(...args)))[0]!);
    expect(line(['Seblak', ['Tanpa Mie'], 1], ['Seblak', ['Kuah Nyemek', 'Ekstra Telur'], 2])).toBe('1 Tanpa Mie · 2 Kuah Nyemek + Ekstra Telur');
    expect(line(['Seblak', [], 1], ['Seblak', ['Tanpa Mie'], 1, 9000, 'Kuah Dipisah'])).toBe('1 Tanpa Request · 1 Tanpa Mie, Kuah Dipisah');
    expect(line(['Seblak', ['Tanpa Mie'], 2])).toBe('Tanpa Mie');
    expect(line(['Es Teh', [], 2])).toBe('');
  });
});
