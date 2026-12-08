import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export type LandingKind = 'driver' | 'merchant';
export type LandingArea = { code: string; name: string };

const escapeHtml = (value: string): string => value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const templates = new Map<LandingKind, string>();
const template = (kind: LandingKind): string => {
  let html = templates.get(kind);
  if (!html) { html = readFileSync(join(process.cwd(), 'public', 'gabung', kind + '.html'), 'utf8'); templates.set(kind, html); }
  return html;
};
/** Photos that belong to one area only (e.g. Alun-alun Lamongan) sit between these markers and are shown only on that area's own page. */
const AREA_PHOTOS = /<!--AREA_PHOTOS:([A-Z0-9_-]+)-->([\s\S]*?)<!--\/AREA_PHOTOS-->/g;

/**
 * The landing page for one Area (Cak Ed, 7 Des 2026): the area name replaces "Lamongan Kota" and the "Daftar Sekarang" buttons carry
 * ?area=<KODE> to the registration form, so every new Area has its own link /gabung/<jenis>/<KODE> without any extra work.
 */
export function renderLanding(kind: LandingKind, area: LandingArea): string {
  const name = escapeHtml(area.name);
  let kept = false;
  const html = template(kind).replace(AREA_PHOTOS, (_all, code: string, inner: string) => { if (code !== area.code) return ''; kept = true; return inner; });
  return html
    .replace('class="section photo-sec area"', kept ? 'class="section photo-sec area has-photo"' : 'class="section photo-sec area"')
    .replaceAll('Lamongan Kota', name)
    .replaceAll('{{AREA}}', name)
    .replaceAll('href="/daftar/' + kind + '"', 'href="/daftar/' + kind + '?area=' + encodeURIComponent(area.code) + '"');
}
