import { describe, expect, it } from 'vitest';
import { parserSettingsSchema } from '../src/modules/settings/order-parser.js';
describe('owner endpoint allowlist (configuration only, no provider calls)', () => {
  it('accepts the exact owner HTTPS base literally', () => {
    const endpoint = 'https://api.kelontongai.id/v1';
    expect(parserSettingsSchema.parse({ two_stage: false, endpoint, combo: '' }).endpoint).toBe(endpoint);
  });
  it.each(['http://api.kelontongai.id/v1', 'https://127.0.0.1/v1', 'https://api.kelontongai.id.evil.test/v1', 'https://api.kelontongai.id/v1/', 'https://api.kelontongai.id/v1/chat/completions', 'https://user@api.kelontongai.id/v1', 'https://api.kelontongai.id/v1?redirect=http://localhost'])('rejects %s', endpoint => {
    expect(parserSettingsSchema.safeParse({ two_stage: false, endpoint, combo: '' }).success).toBe(false);
  });
});
