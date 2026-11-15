import { afterEach, describe, expect, it, vi } from 'vitest';
import { companyUrl, portalKind, portalName, registrationKinds, registrationRoute } from '../src/web/ui/portal.js';

function location(hostname: string, pathname = '/', hash = '') {
  vi.stubGlobal('window', { location: { hostname, pathname, hash, protocol: 'https:', port: '' } });
}
afterEach(() => vi.unstubAllGlobals());

describe('frontend portal hostname recognition', () => {
  const portals = [
    ['admin', [], null, 'Portal Admin Cak Ed'],
    ['driver', ['driver'], 'driver', 'Portal Driver Cak Ed'],
    ['merchant', ['merchant'], 'merchant', 'Portal Merchant Cak Ed'],
  ] as const;
  for (const prefix of ['', 'staging-']) {
    for (const [kind, registrations, route, name] of portals) {
      it(`${prefix}${kind} has only its intended registration buttons and bare routes`, () => {
        location(`${prefix}${kind}.caked.id`);
        expect(portalKind()).toBe(kind);
        expect(portalName()).toBe(name);
        expect(registrationKinds()).toEqual(registrations);
        expect(registrationRoute()).toBeNull();
        for (const path of ['/daftar', '/daftar/']) {
          location(`${prefix}${kind}.caked.id`, path);
          expect(registrationRoute()).toBe(route);
        }
      });
    }
  }
  it('normalizes case without accepting arbitrary staging prefixes', () => {
    location('STAGING-DRIVER.caked.id');
    expect(portalKind()).toBe('driver');
    for (const host of ['localhost', '127.0.0.1', 'staging-app-extra.caked.id', 'staging-driver-extra.caked.id', 'preview-driver.caked.id', 'staging.caked.id']) {
      location(host, '/daftar');
      expect(portalKind()).toBe('generic');
      expect(registrationKinds()).toEqual(['driver', 'merchant']);
      expect(registrationRoute()).toBeNull();
    }
  });
  it('preserves customer portal and company links', () => {
    location('app.caked.id');
    expect(portalKind()).toBe('app');
    expect(registrationKinds()).toEqual(['driver', 'merchant']);
    expect(companyUrl()).toBe('https://caked.id');
    location('staging-driver.caked.id');
    expect(companyUrl()).toBeNull();
    location('staging-app.caked.id');
    expect(portalKind()).toBe('app');
    expect(companyUrl()).toBe('https://staging.caked.id');
  });
  it('preserves explicit customer routes and legacy fragment routes', () => {
    for (const host of ['app.caked.id', 'localhost']) {
      for (const kind of ['driver', 'merchant']) {
        location(host, `/daftar/${kind}/`);
        expect(registrationRoute()).toBe(kind);
        location(host, '/', `#/daftar${kind === 'merchant' ? '-merchant' : ''}`);
        expect(registrationRoute()).toBe(kind);
      }
    }
  });
});
