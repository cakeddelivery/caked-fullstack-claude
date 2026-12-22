import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Cak Ed, 22 Des 2026: satu bentuk kepala halaman di semua portal. Tombol kembali hanya ikon dengan judul di sampingnya
 * (`backHead`), hanya di halaman dalam, dan tidak pernah di tampilan awal sebuah menu.
 */
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => entry.isDirectory() ? files(join(dir, entry.name)) : entry.name.endsWith('.ts') ? [join(dir, entry.name)] : []);
const sources = files('src/web').map((path) => ({ path, text: readFileSync(path, 'utf8') }));
const read = (path: string): string => readFileSync(path, 'utf8');

describe('Kepala halaman', () => {
  it('tidak ada tombol kembali bertulisan di halaman portal', () => {
    const labelled = sources.filter(({ text }) => /button\('Kembali'[^)]*icon: 'back'/.test(text)).map(({ path }) => path);
    expect(labelled).toEqual([]);
  });

  it('halaman awal submenu Admin tidak menggambar tautan kembali ke Menu', () => {
    expect(sources.filter(({ text }) => text.includes('ce-hub-back')).map(({ path }) => path)).toEqual([]);
    expect(read('src/web/ui.css')).not.toContain('.ce-hub-back');
  });

  it('semua tombol kembali memakai ikon yang sama', () => {
    const market = read('src/web/marketplace.ts');
    expect(market).not.toMatch(/icon\('chevron'[^)]*\), \{ variant: 'ghost', label: 'Kembali'/);
  });

  it('daftar Panduan di Admin adalah halaman awal, di Driver dan Merchant halaman dalam', () => {
    expect(read('src/web/guide/admin-view.ts')).toMatch(/renderGuideList\(host, visibleGuide\(app\), navigate, null, tab\)/);
    expect(read('src/web/guide/driver-view.ts')).toMatch(/navigate, '\/profil', tab\)/);
    expect(read('src/web/guide/merchant-view.ts')).toMatch(/navigate, '\/saya', tab\)/);
  });
});
