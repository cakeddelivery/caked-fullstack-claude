import { describe, expect, it } from 'vitest';
import { lineMoney } from '../src/web/ui/format.js';

describe('Rincian tagihan', () => {
  it('menulis potongan dengan tanda kurang, dan biaya apa adanya', () => {
    const plain = (line: { kind?: string; amount: number }) => lineMoney(line).replace(/\s/g, ' ');
    expect(plain({ kind: 'DISCOUNT', amount: 10_000 })).toMatch(/^- Rp ?10\.000$/);
    expect(plain({ kind: 'DELIVERY_FEE', amount: 10_000 })).toMatch(/^Rp ?10\.000$/);
  });
});
