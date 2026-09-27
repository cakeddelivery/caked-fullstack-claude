import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config/env.js';

const base = {
  NODE_ENV: 'test', DATABASE_URL: 'postgresql://user:pass@localhost:5432/db', ALLOWED_ORIGIN: 'https://app.caked.id', TOKEN_SECRET: 'x'.repeat(32),
};

describe('loadConfig: Tahap 5 subdomain origins', () => {
  it('reproduces today\'s single-origin behavior when ADMIN_ORIGIN/DRIVER_ORIGIN/MERCHANT_ORIGIN are unset', () => {
    const config = loadConfig(base as unknown as NodeJS.ProcessEnv);
    expect(config.corsOrigins).toEqual(['https://app.caked.id']);
    expect(config.driverBaseUrl).toBe('https://app.caked.id');
  });

  it('adds each configured subdomain to corsOrigins, and points driverBaseUrl at DRIVER_ORIGIN once set', () => {
    const config = loadConfig({ ...base, ADMIN_ORIGIN: 'https://admin.caked.id', DRIVER_ORIGIN: 'https://driver.caked.id', MERCHANT_ORIGIN: 'https://merchant.caked.id' } as unknown as NodeJS.ProcessEnv);
    expect(config.corsOrigins).toEqual(['https://app.caked.id', 'https://admin.caked.id', 'https://driver.caked.id', 'https://merchant.caked.id']);
    expect(config.driverBaseUrl).toBe('https://driver.caked.id');
  });

  it('adds only the subdomains that are actually configured', () => {
    const config = loadConfig({ ...base, ADMIN_ORIGIN: 'https://admin.caked.id' } as unknown as NodeJS.ProcessEnv);
    expect(config.corsOrigins).toEqual(['https://app.caked.id', 'https://admin.caked.id']);
    expect(config.driverBaseUrl).toBe('https://app.caked.id');
  });
});
