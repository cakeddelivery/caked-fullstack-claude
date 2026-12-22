import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';

/** Cak Ed, 22 Des 2026: the logo with purple letters on light pages, the one with white letters on dark ones, also in the header of caked.id. */
const read = (path: string): string => readFileSync(path, 'utf8');

describe('Logo Cak Ed', () => {
  it('mode terang memakai teks ungu, mode gelap memakai teks putih', () => {
    const css = read('src/web/ui.css');
    expect(css).toMatch(/\n\.ce-logo \{[^}]*logo-cak-ed-ungu\.png/);
    expect(css).toMatch(/html\[data-theme='dark'\] \.ce-logo \{[^}]*logo-cak-ed-putih\.png/);
    for (const name of ['ungu', 'putih']) expect(existsSync('public/brand/logo-cak-ed-' + name + '.png')).toBe(true);
  });
  it('header caked.id dan halaman gabung memakai logo teks ungu, kaki halaman yang ungu memakai teks putih', () => {
    const site = read('company-site/index.html');
    const header = site.slice(site.indexOf('<header'), site.indexOf('</header>'));
    expect(header).toContain('brand/logo-cak-ed-ungu.png');
    expect(site.slice(site.indexOf('footer-brand'))).toContain('brand/logo-cak-ed-putih.png');
    for (const name of ['ungu', 'putih']) expect(existsSync('company-site/brand/logo-cak-ed-' + name + '.png')).toBe(true);
    for (const page of ['driver', 'merchant']) expect(read('public/gabung/' + page + '.html').split('</header>')[0]).toContain('/brand/logo-cak-ed-ungu.png');
  });
});
