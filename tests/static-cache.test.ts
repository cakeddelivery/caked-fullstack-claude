import { describe, expect, it } from 'vitest';
import { staticCachePolicy } from '../src/shared/static-cache.js';

describe('cache of public files that keep their address across deploys', () => {
  it('lets the phone keep pictures and the font', () => {
    expect(staticCachePolicy('/app/public/fonts/plus-jakarta-sans-latin.woff2')).toBe('public, max-age=2592000');
    for (const file of ['brand/logo.png', 'brand/login-hero.jpg', 'brand/driver-mascot.webp', 'brand/google-g.svg', 'icons/icon-192.png']) {
      expect(staticCachePolicy('/app/public/' + file)).toBe('public, max-age=86400, stale-while-revalidate=604800');
    }
  });

  it('leaves pages, scripts and styles to their own rules, so a deploy is seen at once', () => {
    for (const file of ['index.html', 'sw.js', 'boot-guard.js', 'push-handlers.js', 'assets/app.js', 'assets/ui.css', 'gabung/driver.html']) {
      expect(staticCachePolicy('/app/public/' + file)).toBeNull();
    }
  });
});
