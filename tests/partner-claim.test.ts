import { describe, expect, it } from 'vitest';
import { claimPages, ROWS_PER_PAGE } from '../src/web/ui/partner-claim.js';
import { jpegPagesToPdf } from '../src/web/ui/pdf-image.js';

describe('Laporan klaim mitra', () => {
  it('membagi baris ke halaman A4 tanpa kehilangan baris, dan total plus tanda tangan selalu muat', () => {
    for (const rows of [0, 1, ROWS_PER_PAGE, ROWS_PER_PAGE + 1, 100]) {
      const pages = claimPages(rows);
      expect(pages.reduce((sum, page) => sum + page.count, 0)).toBe(rows);
      expect(pages.filter((page) => page.closing)).toHaveLength(1);
      expect(pages.at(-1)!.closing).toBe(true);
    }
  });
  it('PDF banyak halaman: jumlah halaman dan tabel xref benar', () => {
    const image = { jpeg: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), width: 10, height: 10 };
    const text = Buffer.from(jpegPagesToPdf([image, image, image])).toString('latin1');
    expect(text).toContain('/Count 3');
    const xref = Number(/startxref\n(\d+)/.exec(text)![1]);
    expect(text.slice(xref, xref + 4)).toBe('xref');
    const offsets = [...text.slice(xref).matchAll(/^(\d{10}) 00000 n /gm)].map((match) => Number(match[1]));
    offsets.forEach((offset, index) => expect(text.slice(offset).startsWith((index + 1) + ' 0 obj')).toBe(true));
  });
});
