import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

describe('Phase 1 Send recipient draft application', () => {
  it('applies recipient keys locally without calling an AI parser', () => {
    const source = readFileSync('src/web/views/driver-order-form.ts', 'utf8');
    expect(source).toContain('localOrderDraft(text, activeService)');
    expect(source).toContain('(f as Record<string, Field>)[key]?.input');
    expect(source).not.toContain("post<Parsed>('driver/orders/refine'");
    expect(source).not.toContain("post<Parsed>('driver/orders/parse'");
  });
});
