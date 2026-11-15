import { describe, expect, it } from 'vitest';
import { safeTraceName } from '../src/shared/sentry.js';

describe('Sentry trace name', () => {
  it('hides invoice link tokens, uuids and numbers and drops the query string', () => {
    const token = 'Abcdefghij0123456789_-Abcdefghij0123456789xy'.slice(0, 43);
    expect(safeTraceName(`/api/v1/public/orders/${token}/stream?x=1`)).toBe('/api/v1/public/orders/:id/stream');
    expect(safeTraceName('/api/v1/orders/3f2b8c1e-1111-4222-8333-444455556666')).toBe('/api/v1/orders/:id');
    expect(safeTraceName('/api/v1/admin/audit-logs/12345')).toBe('/api/v1/admin/audit-logs/:id');
    expect(safeTraceName('/api/v1/realtime/stream')).toBe('/api/v1/realtime/stream');
  });
});
