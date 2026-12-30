import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { PANEL_EXTENSION_ORIGIN } from '../src/shared/panel-extension.js';
import { requireTestDatabase, testConfig } from './helpers.js';

type Manifest = { key: string; permissions: string[]; host_permissions?: string[]; content_scripts?: unknown; minimum_chrome_version?: string };
const manifest = JSON.parse(readFileSync('extension/manifest.json', 'utf8')) as Manifest;

describe('side panel extension stays away from WhatsApp (Cak Ed, 29 Des 2026)', () => {
  it('has no content script and no host permission at all (aturan WhatsApp, 30 Des 2026)', () => {
    expect(manifest.content_scripts).toBeUndefined();
    expect(manifest.permissions).toEqual(['sidePanel']);
    expect(manifest.host_permissions).toBeUndefined();
    expect(manifest.minimum_chrome_version).toBe('114');
    const panelHtml = readFileSync('extension/panel.html', 'utf8');
    expect(panelHtml).not.toContain('fullscreen');
    expect(panelHtml).toContain('STAGING — BUKAN DATA ASLI');
  });

  it('has the ID the server allows to frame /panel', () => {
    const hex = createHash('sha256').update(Buffer.from(manifest.key, 'base64')).digest('hex').slice(0, 32);
    const id = [...hex].map((digit) => String.fromCharCode(97 + Number.parseInt(digit, 16))).join('');
    expect(PANEL_EXTENSION_ORIGIN).toBe('chrome-extension://' + id);
  });
});

const databaseUrl = requireTestDatabase();
describe.skipIf(!databaseUrl)('/panel page', () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-panel-'));
  beforeAll(async () => { app = await buildApp(testConfig(databaseUrl!, storageDir, 3096)); });
  afterAll(async () => { await app?.close(); rmSync(storageDir, { recursive: true, force: true }); });
  const ancestors = (response: { headers: Record<string, unknown> }) => String(response.headers['content-security-policy']).match(/frame-ancestors [^;]*/)?.[0];
  const page = (url: string) => app.inject({ url, headers: { host: '127.0.0.1:3096' } });

  it('may be framed only by the extension; every other page stays unframeable', async () => {
    const panel = await page('/panel');
    expect(panel.statusCode).toBe(200);
    expect(ancestors(panel)).toBe('frame-ancestors ' + PANEL_EXTENSION_ORIGIN);
    expect(panel.headers['x-frame-options']).toBeUndefined();
  });

  it.each(['/', '/index.html', '/boot-guard.js', '/panel/', '/Panel', '/tidak-ada', '/health/live', '/api/v1/auth/me'])('%s still refuses framing', async (url) => {
    const other = await page(url);
    expect(ancestors(other)).toBe("frame-ancestors 'none'");
    expect(other.headers['x-frame-options']).toBe('SAMEORIGIN');
  });
});
