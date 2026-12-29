import { describe, expect, it } from 'vitest';
import { cleanDraggedChat } from '../src/shared/dragged-chat.js';

describe('cleanDraggedChat', () => {
  it('drops the clock and the quoted-reply header, keeps the words', () => {
    const dragged = 'Lewat Wonokromo\n16.34\nAnda\nkyoke sek nang kaliotik perumahan iku loh\nLangsung kene ta mas';
    expect(cleanDraggedChat(dragged)).toBe('Lewat Wonokromo\nkyoke sek nang kaliotik perumahan iku loh\nLangsung kene ta mas');
  });

  it('drops forwarded labels and 16:40, keeps a time written in a sentence', () => {
    expect(cleanDraggedChat('Diteruskan\r\nantar jam 16.00 ya\r\n16:40\r\n')).toBe('antar jam 16.00 ya');
  });

  it('drops the clock, date and sender that copy and paste adds', () => {
    const pasted = '[11.19, 28/12/2026] Cak Arif CE: Jupuke nang kencana makmur\n[11.22, 28/12/2026] +62 812-3456-7890: Sampe';
    expect(cleanDraggedChat(pasted)).toBe('Jupuke nang kencana makmur\nSampe');
    expect(cleanDraggedChat('[10:05 AM, 12/28/2026] Bu Sri: nomor: 0812')).toBe('nomor: 0812');
  });
});
