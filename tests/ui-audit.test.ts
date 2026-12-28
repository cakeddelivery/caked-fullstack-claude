import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { outboxKindLabel } from '../src/modules/notifications/whatsapp-switches.js';
import { monthName, periodDays } from '../src/web/ui/format.js';
import { ROLE_LABEL, roleLabel } from '../src/web/ui/role-label.js';
import { ROLE_CODES } from '../src/modules/rbac/registry.js';

/** Findings of the display audit before the 1 Jan 2027 opening (28 Des 2026). */
const sources = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
  entry.isDirectory() ? sources(join(dir, entry.name)) : entry.name.endsWith('.ts') ? [join(dir, entry.name)] : []);
const web = sources('src/web').map((file) => ({ file, text: readFileSync(file, 'utf8') }));
const withoutComments = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

describe('wording on screen', () => {
  it('names every role in Indonesian, never by its stored code', () => {
    for (const code of ROLE_CODES) expect(ROLE_LABEL[code], code).toBeTruthy();
    expect(roleLabel('OPS_ADMIN')).toBe('Admin OPS');
    expect(roleLabel('FINANCE_ADMIN')).toBe('Admin Keuangan');
  });

  it('keeps one name for the two admin roles', () => {
    const found = web.filter(({ text }) => /Admin Operasional|Ops Admin|Finance Admin|Admin Ops\b|Admin Finance/.test(withoutComments(text))).map(({ file }) => file);
    expect(found).toEqual([]);
  });

  it('labels every message in the WhatsApp log', () => {
    expect(outboxKindLabel('STEP_UP_PIN_LOCKED')).not.toContain('_');
    expect(outboxKindLabel('HEALTH_DISK')).toBe(outboxKindLabel('HEALTH_BACKUP'));
    expect(outboxKindLabel('SOMETHING_NEW')).toBe('Pesan lain');
    for (const kind of ['ANNOUNCEMENT', 'ORDER_PROGRESS', 'ORDER_CHAT']) expect(outboxKindLabel(kind), kind).not.toBe('Pesan lain');
  });

  it('keeps internal document references out of screen text', () => {
    const hits = web.filter(({ text }) => /'[^'\n]*(AGENTS\.md|§\d)[^'\n]*'/.test(withoutComments(text))).map(({ file }) => file);
    expect(hits).toEqual([]);
  });

  it('lists all seven services on caked.id', () => {
    const page = readFileSync('company-site/index.html', 'utf8');
    expect(page.match(/class="service-card"/g)).toHaveLength(7);
    expect(page).toContain('Tujuh layanan');
    expect(page).toContain('<h3>Tarik/Setor</h3>');
  });

  it('writes a payroll month by name', () => {
    expect(monthName('2026-12')).toBe('Desember 2026');
    expect(monthName('—')).toBe('—');
  });

  it('shows a weekly bill by its first and last day', () => {
    expect(periodDays('2026-12-27T17:00:00.000Z', '2027-01-03T17:00:00.000Z')).toBe('28 Des 2026 – 3 Jan 2027');
  });
});

describe('page behaviour', () => {
  it('sets no style attribute, which the Content-Security-Policy would drop', () => {
    const found = web.filter(({ text }) => /\bstyle: '[\w-]+\s*:/.test(withoutComments(text))).map(({ file }) => file);
    expect(found).toEqual([]);
  });

  it('keeps the menu and breadcrumb on a hospital partner page, by naming that exact menu item as active', () => {
    expect(readFileSync('src/web/shell/admin.ts', 'utf8')).toContain("guarded('/mitra/' + id,");
  });

  it('shows a loading state while the guide of a staff portal is downloaded', () => {
    for (const shell of ['admin', 'driver', 'merchant']) {
      const text = readFileSync('src/web/shell/' + shell + '.ts', 'utf8');
      expect(text, shell).toMatch(/lazyView\(host, \(\) => import\('\.\.\/guide\//);
    }
  });
});
