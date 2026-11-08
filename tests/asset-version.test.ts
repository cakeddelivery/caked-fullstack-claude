import { describe, expect, it } from 'vitest';
import { assetVersion, versionAssets } from '../src/shared/asset-version.js';

describe('versioned web assets', () => {
  const html = '<link rel="stylesheet" href="/assets/ui.css" /><script type="module" src="/assets/app.js"></script><img src="/brand/logo.png" />';
  it('moves /assets/ URLs under the content-hash prefix and leaves other URLs alone', () => {
    const version = assetVersion();
    const out = versionAssets(html);
    if (!version) { expect(out).toBe(html); return; } // assets not built (plain test run)
    expect(version).toMatch(/^v[0-9a-f]{10}$/);
    expect(out).toContain(`href="/assets/${version}/ui.css"`);
    expect(out).toContain(`src="/assets/${version}/app.js"`);
    expect(out).toContain('src="/brand/logo.png"');
  });
});
