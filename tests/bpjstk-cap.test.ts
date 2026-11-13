import { describe, expect, it } from 'vitest';
import { BPJSTK_MONTHLY_DEFAULT, bpjstkChargeFor } from '../src/modules/finance/bpjstk-cap.js';

describe('BPJSTK driver: potongan berhenti saat tagihan bulan ini lunas', () => {
  const rule = { amount: 1500, monthlyCap: 28_400 };
  it('memotong nominal harian selama tagihan belum lunas', () => {
    expect(bpjstkChargeFor(rule, 0)).toBe(1500);
    expect(bpjstkChargeFor(rule, 25_500)).toBe(1500);
  });
  it('potongan terakhir hanya sisa tagihan, lalu berhenti', () => {
    // 18 x Rp1.500 = Rp27.000, sisa Rp1.400.
    expect(bpjstkChargeFor(rule, 27_000)).toBe(1400);
    expect(bpjstkChargeFor(rule, 28_400)).toBe(0);
    expect(bpjstkChargeFor(rule, 30_000)).toBe(0);
  });
  it('tanpa target memakai tagihan bawaan Rp28.400', () => {
    expect(bpjstkChargeFor({ amount: 1500, monthlyCap: null }, 27_000)).toBe(BPJSTK_MONTHLY_DEFAULT - 27_000);
    expect(bpjstkChargeFor({ amount: 1500, monthlyCap: 0 }, 28_400)).toBe(0);
  });
  it('penjumlahan 19 hari tepat sama dengan tagihan', () => {
    let paid = 0;
    for (let day = 0; day < 31; day += 1) paid += bpjstkChargeFor(rule, paid);
    expect(paid).toBe(28_400);
  });
});
