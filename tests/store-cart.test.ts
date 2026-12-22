import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cartKey, linesOfProduct, setLineQuantity } from '../src/web/ui/store-cart.js';
import { idleReveal } from '../src/web/ui/idle-reveal.js';

// Halaman Merchant di app (Cak Ed, 22 Des 2026): satu produk boleh punya beberapa request, dan jumlahnya diubah langsung di halaman itu.
const line = (id: string, quantity: number) => ({ product: { id }, quantity });

describe('one product, several requests', () => {
  it('keeps each request and each note on its own line, whatever the order the choices were tapped in', () => {
    expect(cartKey('p', ['b', 'a'])).toBe(cartKey('p', ['a', 'b']));
    expect(new Set([cartKey('p', []), cartKey('p', ['a']), cartKey('p', ['b']), cartKey('p', ['a'], 'Pedas'), cartKey('p', ['a'], '', 'Kuah Dipisah')]).size).toBe(5);
    expect(cartKey('p', [], '', ' kuah  dipisah ')).toBe(cartKey('p', [], '', 'Kuah Dipisah'));
  });

  it('lists the lines of one product only', () => {
    const cart = new Map([['p1|a', line('p1', 1)], ['p2|', line('p2', 4)], ['p1|b', line('p1', 2)]]);
    expect(linesOfProduct(cart, 'p1').map(([key, row]) => [key, row.quantity])).toEqual([['p1|a', 1], ['p1|b', 2]]);
  });

  it('removes a line when its quantity reaches zero and never passes 99', () => {
    const cart = new Map([['p1|a', line('p1', 1)], ['p1|b', line('p1', 2)]]);
    setLineQuantity(cart, 'p1|b', 120);
    setLineQuantity(cart, 'p1|a', 0);
    expect([...cart.entries()].map(([key, row]) => [key, row.quantity])).toEqual([['p1|b', 99]]);
    setLineQuantity(cart, 'tidak-ada', 3);
    expect(cart.size).toBe(1);
  });
});

describe('the floating cart waits for two quiet seconds', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('shows after 2 seconds without movement and hides again on the next movement', () => {
    const seen: boolean[] = [];
    const dock = idleReveal(2000, (shown) => { seen.push(shown); });
    vi.advanceTimersByTime(1900);
    dock.moved();
    vi.advanceTimersByTime(1900);
    expect(seen).toEqual([]);
    vi.advanceTimersByTime(100);
    expect(seen).toEqual([true]);
    dock.moved();
    dock.moved();
    expect(seen).toEqual([true, false]);
    vi.advanceTimersByTime(2000);
    expect(seen).toEqual([true, false, true]);
  });

  it('stops for good once the page is left', () => {
    const seen: boolean[] = [];
    const dock = idleReveal(2000, (shown) => { seen.push(shown); });
    dock.stop();
    dock.moved();
    vi.advanceTimersByTime(5000);
    expect(seen).toEqual([]);
  });
});
