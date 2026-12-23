import { describe, expect, it } from 'vitest';
import { catalogLogo, planCatalog, TIERS, type CatalogItem } from '../src/web/ui/catalog-layout.js';
import { A4, jpegToPdf } from '../src/web/ui/pdf-image.js';
import qrcode from '../src/web/vendor/qrcode-generator.cjs';

const items = (count: number, categories = 1): CatalogItem[] => Array.from({ length: count }, (_value, index) => ({ name: 'Produk ' + index, category: 'Kategori ' + (index % categories) }));

describe('Katalog satu halaman A4', () => {
  it('memakai satu ukuran kartu tetap (5 kolom) berapa pun jumlah produknya', () => {
    expect(TIERS).toHaveLength(1);
    for (const count of [3, 12, 30]) {
      const plan = planCatalog(items(count, 3));
      expect(plan.tier.cols).toBe(5);
      expect(plan.tier.scale).toBe(1);
    }
  });

  it('memuat semua produk bila muat dan membuang yang terakhir bila tidak, tanpa pernah lebih dari satu halaman', () => {
    const few = planCatalog(items(12, 3));
    expect(few.cut).toBe(0);
    expect(few.shown).toBe(12);
    const many = planCatalog(items(200, 4));
    expect(many.cut).toBeGreaterThan(0);
    expect(many.shown + many.cut).toBe(200);
    expect(many.groups.flatMap((entry) => entry.items)).toHaveLength(many.shown);
  });

  it('mengelompokkan produk per kategori sesuai urutan kemunculan', () => {
    const plan = planCatalog([{ name: 'a', category: 'Makanan' }, { name: 'b', category: 'Minuman' }, { name: 'c', category: 'Makanan' }]);
    expect(plan.groups.map((entry) => entry.category)).toEqual(['Makanan', 'Minuman']);
    expect(plan.groups[0]!.items.map((item) => item.name)).toEqual(['a', 'c']);
  });
});

describe('PDF satu halaman dari JPEG', () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 0xff, 0xd9]);
  const pdf = jpegToPdf(jpeg, 1600, 2262, A4, 'Katalog Warung (Uji)');
  const text = new TextDecoder('latin1').decode(pdf);

  it('berisi satu halaman A4 dengan gambar DCT dan penutup yang sah', () => {
    expect(text.startsWith('%PDF-1.4')).toBe(true);
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(text).toContain('/MediaBox [0 0 595.28 841.89]');
    expect(text).toContain('/Filter /DCTDecode');
    expect(text).toContain('/Width 1600 /Height 2262');
    expect(text).toContain('/Title (Katalog Warung Uji)');
  });

  it('menulis tabel xref yang menunjuk tepat ke tiap objek', () => {
    const start = Number(/startxref\n(\d+)/.exec(text)![1]);
    expect(text.slice(start, start + 4)).toBe('xref');
    const entries = [...text.slice(start).matchAll(/(\d{10}) 00000 n /g)].map((match) => Number(match[1]));
    expect(entries).toHaveLength(6);
    entries.forEach((offset, index) => expect(text.slice(offset, offset + String(index + 1).length + 6)).toBe(String(index + 1) + ' 0 obj'));
  });
});

describe('QR toko', () => {
  it('menghasilkan matriks persegi untuk tautan toko', () => {
    const code = qrcode(0, 'M');
    code.addData('https://app.caked.id/toko/warung-bu-siti');
    code.make();
    const size = code.getModuleCount();
    expect(size).toBeGreaterThanOrEqual(25);
    expect(code.isDark(0, 0)).toBe(true);
  });
});

describe('Logo Cak Ed di katalog', () => {
  it('memakai teks putih di latar gelap, termasuk gaya bawaan, dan teks ungu di latar terang', () => {
    // Cak Ed, 22 Des 2026: katalog yang diunduh memakai gaya bawaan (tanpa memilih), dan di situlah logo putihnya dulu tidak pernah dimuat.
    expect(catalogLogo(undefined)).toBe('/brand/logo-cak-ed-putih.png');
    for (const theme of ['mitra', 'gelombang', 'gelombang-ungu', 'pita', 'blok', 'ungu'] as const) expect(catalogLogo(theme)).toBe('/brand/logo-cak-ed-putih.png');
    for (const theme of ['putih', 'abu', 'lavender', 'titik', 'klasik'] as const) expect(catalogLogo(theme)).toBe('/brand/logo-cak-ed-ungu.png');
  });
});
