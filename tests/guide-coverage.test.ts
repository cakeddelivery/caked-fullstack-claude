import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { driverDemos } from '../src/web/guide/driver-demos.js';
import { driverGuide } from '../src/web/guide/driver.js';
import { merchantDemos } from '../src/web/guide/merchant-demos.js';
import { merchantGuide } from '../src/web/guide/merchant.js';
import { adminDemos } from '../src/web/guide/admin-demos.js';
import { adminGuide } from '../src/web/guide/admin.js';
import type { Guide } from '../src/web/guide/types.js';

/** Panduan dan FAQ (Cak Ed, 15 Nov 2026): a screen of a portal without a chapter, or a chapter that is empty, fails the build.
 * Each guide is paired with the shell file that declares the routes of its portal. */
const ADMIN_LATER_STAGES = [
  '/master', '/master/ongkir', '/master/katalog', '/master/banner', '/master/impor', '/pengaturan', '/absensi-gaji', '/keuangan', '/keuangan/biaya', '/keuangan/rekening', '/laporan',
  '/akses-owner', '/monitoring', '/log-audit', '/akses-api', '/aksi-ai',
];
const guides: { guide: Guide; shell: string; ignore: readonly string[]; demos: Record<string, unknown> }[] = [
  { guide: driverGuide, shell: 'src/web/shell/driver.ts', ignore: ['/panduan', '/panduan/:bab'], demos: driverDemos },
  { guide: merchantGuide, shell: 'src/web/shell/merchant.ts', ignore: ['/panduan', '/panduan/:bab'], demos: merchantDemos },
  // Tahap 1 (Admin OPS dan HRD). Rute Finance, Owner, dan Master Data belum punya bab: hapus dari daftar ini saat babnya ditulis.
  { guide: adminGuide, shell: 'src/web/shell/admin.ts', ignore: ['/panduan', '/panduan/:bab', ...ADMIN_LATER_STAGES], demos: adminDemos },
];

function shellRoutes(file: string): string[] {
  const source = readFileSync(file, 'utf8');
  const block = source.slice(source.indexOf('createRouter('));
  return [...block.matchAll(/^\s*'(\/[^']*)':\s*(?:\(|guarded\(|openMasterTab\()/gm)].map((match) => match[1]!);
}

describe.each(guides)('panduan $guide.role', ({ guide, shell, ignore, demos }) => {
  it('has a chapter for every route of the portal', () => {
    const covered = new Set(guide.chapters.flatMap((chapter) => chapter.routes));
    const missing = shellRoutes(shell).filter((route) => !ignore.includes(route) && !covered.has(route));
    expect(missing, 'Route tanpa bab panduan: ' + missing.join(', ')).toEqual([]);
  });
  it('lists only routes that exist', () => {
    const routes = new Set(shellRoutes(shell));
    const unknown = guide.chapters.flatMap((chapter) => chapter.routes).filter((route) => !routes.has(route));
    expect(unknown).toEqual([]);
  });
  it('every chapter is complete', () => {
    const ids = new Set<string>();
    for (const chapter of guide.chapters) {
      expect(ids.has(chapter.id), 'id ganda ' + chapter.id).toBe(false);
      ids.add(chapter.id);
      expect(chapter.id).toMatch(/^[a-z0-9-]+$/);
      expect(chapter.title.length).toBeGreaterThan(2);
      expect(chapter.summary.length).toBeGreaterThan(10);
      expect(chapter.checked).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(chapter.features.length, chapter.id + ' tanpa daftar fitur').toBeGreaterThan(0);
      expect(chapter.blocks.length, chapter.id + ' tanpa isi').toBeGreaterThan(0);
      expect(chapter.faq.length, chapter.id + ' tanpa FAQ').toBeGreaterThan(1);
      for (const item of chapter.faq) { expect(item.q.endsWith('?'), item.q).toBe(true); expect(item.a.length).toBeGreaterThan(20); }
    }
  });
  it('every mockup used by a chapter exists and every mockup is used', () => {
    const used = guide.chapters.flatMap((chapter) => chapter.blocks.flatMap((block) => (block.kind === 'demo' ? [block.id] : [])));
    for (const id of used) expect(demos[id], 'mockup tidak ada: ' + id).toBeDefined();
    for (const id of Object.keys(demos)) expect(used, 'mockup tidak dipakai: ' + id).toContain(id);
  });
  it('follows the wording rules of the project', () => {
    const text = JSON.stringify(guide);
    expect(text).not.toMatch(/Bapak|Ibu|Jenis Kelamin/);
  });
});
