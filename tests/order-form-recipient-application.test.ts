import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

describe('Phase 1 Send recipient draft application', () => {
  // 24 Des 2026 (Cak Ed): AI cadangan ditambahkan; isian tetap ditulis dari pembacaan di HP lebih dulu, AI hanya bila belum lengkap.
  it('applies recipient keys locally first and asks the AI only when the local reading is incomplete', () => {
    const source = readFileSync('src/web/views/driver-order-form.ts', 'utf8');
    expect(source).toContain('readOrderChat(text, activeService, ');
    expect(source).toContain('(f as Record<string, Field>)[key]');
    expect(source).not.toContain("post<Parsed>('driver/orders/refine'");
    expect(source).toContain('if (needsAssistant(local.reading) && navigator.onLine)');
  });
});
