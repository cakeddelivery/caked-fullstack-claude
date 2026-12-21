import { describe, expect, it } from 'vitest';
import { expenseAccountFor } from '../src/modules/accounting/coa.js';

describe('Pengeluaran category to account mapping', () => {
  it('books the monthly driver reward paid by transfer as Beban Reward, not Beban Lain-lain (audit alokasi dana, 21 Des 2026)', () => {
    expect(expenseAccountFor('Hadiah Bulanan Driver')).toBe('6-1400');
    expect(expenseAccountFor(' hadiah  bulanan driver ')).toBe('6-1400');
  });
  it('keeps the other categories where they were', () => {
    expect(expenseAccountFor('Gaji')).toBe('6-1100');
    expect(expenseAccountFor('Setoran BPJS Driver')).toBe('2-1400');
    expect(expenseAccountFor('BPJSTK Staf')).toBe('6-1200');
    expect(expenseAccountFor('Lainnya')).toBe('6-9900');
  });
});
