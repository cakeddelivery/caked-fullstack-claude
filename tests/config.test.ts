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

describe('loadConfig: model Gemini', () => {
  it('memakai model yang masih dilayani Google, juga bila .env masih menulis seri 1.x yang sudah dimatikan', () => {
    const model = (value?: string) => loadConfig({ ...base, ...(value ? { GEMINI_MODEL: value } : {}) } as unknown as NodeJS.ProcessEnv).geminiModel;
    expect(model()).toBe('gemini-3.5-flash-lite');
    expect(model('gemini-1.5-flash')).toBe('gemini-3.5-flash-lite');
    expect(model('gemini-3.8-flash')).toBe('gemini-3.8-flash');
  });
});

describe('loadConfig: TRUST_PROXY', () => {
  it('defaults to false (trust nobody) when unset', () => {
    expect(loadConfig(base as unknown as NodeJS.ProcessEnv).trustProxy).toBe(false);
  });

  it('maps the literal strings "true"/"false" to real booleans', () => {
    expect(loadConfig({ ...base, TRUST_PROXY: 'true' } as unknown as NodeJS.ProcessEnv).trustProxy).toBe(true);
    expect(loadConfig({ ...base, TRUST_PROXY: 'false' } as unknown as NodeJS.ProcessEnv).trustProxy).toBe(false);
  });

  it('passes any other value through as a CIDR/preset string for Fastify to trust only that hop (e.g. the production "uniquelocal" setting)', () => {
    expect(loadConfig({ ...base, TRUST_PROXY: 'uniquelocal' } as unknown as NodeJS.ProcessEnv).trustProxy).toBe('uniquelocal');
    expect(loadConfig({ ...base, TRUST_PROXY: '172.20.0.0/16' } as unknown as NodeJS.ProcessEnv).trustProxy).toBe('172.20.0.0/16');
  });
});
