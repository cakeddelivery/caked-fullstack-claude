import { describe, expect, it } from 'vitest';
import { proofCheckOf, readTransferAmount } from '../src/shared/transfer-amount.js';

const read = (text: string, expected = 50_236) => readTransferAmount(text.split('\n'), expected).amount;

/** Cak Ed, 29 Des 2026: OCR mencocokkan nominal bukti top-up, biaya admin diabaikan. */
describe('Nominal di bukti transfer', () => {
  it('finds the amount in the ways payment apps write it', () => {
    for (const line of ['Rp50.236', 'Rp 50.236', 'Rp. 50.236,00', 'IDR 50,236.00', 'Total Bayar Rp50.236', '-Rp50.236', '- Rp50.236', 'Nominal : 50236', 'RpSO.236']) expect(read('Pembayaran Berhasil\n' + line + '\n29 Des 2026 20:21'), line).toBe(50_236);
  });
  it('ignores the admin fee, also when only the total debit is written', () => {
    expect(read('Nominal Rp50.236\nBiaya Admin Rp750\nTotal Rp50.986')).toBe(50_236);
    expect(read('Biaya Admin\nRp2.500\nTotal Debit\nRp52.736')).toBe(50_236);
    expect(read('Total\nRp50.236\nBiaya Admin\nGratis')).toBe(50_236);
  });
  it('reports the amount that was really paid when it differs', () => {
    expect(read('Pembayaran Berhasil\nRp50.000\nBiaya Admin Rp0')).toBe(50_000);
    expect(read('Jumlah Transfer Rp50.000\nBiaya Admin Rp2.500\nTotal Rp52.500')).toBe(50_000);
    expect(read('Biaya Admin Rp1.000\nTotal Rp51.000')).toBe(50_000);
  });
  it('never takes the balance, the fee, a reference number, a date or an hour as the amount', () => {
    expect(read('Sisa Saldo Rp50.236\nNominal Rp20.000')).toBe(20_000);
    expect(read('Biaya Admin Rp50.236\nNominal Rp20.000')).toBe(20_000);
    expect(read('No. Referensi 1234567890\n29/12/2026 20:21\nID1026586809315')).toBeNull();
    expect(read('Ref 50236123\nTahun 2026')).toBeNull();
    expect(read('')).toBeNull();
  });
  it('turns the reading into a status that never means "refused"', () => {
    expect(proofCheckOf(50_236, 50_236)).toBe('MATCH');
    expect(proofCheckOf(50_000, 50_236)).toBe('DIFFERENT');
    expect(proofCheckOf(null, 50_236)).toBe('UNREAD');
  });
});
