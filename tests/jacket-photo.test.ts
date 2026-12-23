import { describe, expect, it } from 'vitest';
import { createJacketCheck } from '../src/web/ui/jacket.js';

/** Cak Ed, 22 Des 2026: foto absen masuk wajib memperlihatkan wajah dan jaket; jaket tidak terbaca harus foto ulang, foto kedua boleh dikirim dan ditandai. */
describe('Foto absen masuk', () => {
  it('jaket terbaca langsung boleh dikirim', () => {
    const check = createJacketCheck();
    expect(check.judge(40)).toBe('JACKET');
    expect(check.judge(75)).toBe('JACKET');
  });

  it('jaket tidak terbaca harus foto ulang, foto kedua boleh dikirim dengan tanda', () => {
    const check = createJacketCheck();
    expect(check.judge(39)).toBe('RETAKE');
    expect(check.judge(12)).toBe('MARKED');
    expect(check.judge(80)).toBe('JACKET');
  });

  it('foto yang tidak bisa diukur tidak menahan driver', () => {
    expect(createJacketCheck().judge(null)).toBe('MARKED');
  });
});
