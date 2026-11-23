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

import { monthlyBpjstkDue } from '../src/modules/finance/bpjstk-cap.js';

describe('BPJSTK bulanan: tanggal potong', () => {
  it('memotong tiap bulan pada tanggal mulai, bukan sebelum mulai', () => {
    expect(monthlyBpjstkDue('2026-12-05', '2026-12-05')).toBe(true);
    expect(monthlyBpjstkDue('2026-12-05', '2027-01-05')).toBe(true);
    expect(monthlyBpjstkDue('2026-12-05', '2026-12-06')).toBe(false);
    expect(monthlyBpjstkDue('2026-12-05', '2026-11-05')).toBe(false);
  });
  it('tanggal 29-31 jatuh di hari terakhir bulan yang lebih pendek, tepat satu kali', () => {
    expect(monthlyBpjstkDue('2026-10-31', '2026-11-30')).toBe(true);
    expect(monthlyBpjstkDue('2026-10-31', '2026-11-29')).toBe(false);
    expect(monthlyBpjstkDue('2026-12-31', '2027-02-28')).toBe(true);
    expect(monthlyBpjstkDue('2027-12-30', '2028-02-29')).toBe(true);
    expect(monthlyBpjstkDue('2026-12-31', '2027-01-31')).toBe(true);
  });
  it('tanpa tanggal mulai tidak ada potongan bulanan', () => {
    expect(monthlyBpjstkDue(null, '2026-12-05')).toBe(false);
  });
});
