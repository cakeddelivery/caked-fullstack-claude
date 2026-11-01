import { describe, expect, it } from 'vitest';
import { renderHtml } from '../src/shared/share-meta.js';

describe('link-preview meta per host', () => {
  it('gives the driver portal its own title, description, favicon and absolute image', () => {
    const html = renderHtml('index.html', 'driver', 'driver.caked.id');
    expect(html).toContain('<title>Portal Driver · Cak Ed</title>');
    expect(html).toContain('property="og:title" content="Portal Driver · Cak Ed"');
    expect(html).toContain('property="og:image" content="https://driver.caked.id/brand/driver-mascot.png"');
    expect(html).toContain('rel="icon"');
    expect(html).toContain('rel="apple-touch-icon"');
    expect(html).not.toContain('<!--share-meta-->');
  });
  it('keeps the marketplace title and ignores a malformed host', () => {
    const html = renderHtml('marketplace.html', 'app', 'evil"><x', { title: 'Marketplace · Cak Ed', description: 'd' });
    expect(html).toContain('<title>Marketplace · Cak Ed</title>');
    expect(html).not.toContain('evil');
    expect(html).not.toContain('og:image');
  });
});
