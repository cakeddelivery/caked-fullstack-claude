import { cleanPhoneText } from '../../shared/phone-clean.js';

/** Parser-only Indonesian mobile normalization. Form drafts use 08; API records use +62. */
export function draftWhatsapp(input: string): string | null {
  const text = cleanPhoneText(input);
  if (!/^(?:\+?62|0|\(0)[\d\s().-]+$/.test(text) || /[.-]{2}|[.-]\s*$/.test(text)) return null;
  let opened = false;
  for (const char of text) {
    if (char === '(') { if (opened) return null; opened = true; }
    if (char === ')') { if (!opened) return null; opened = false; }
  }
  if (opened) return null;
  const digits = text.replace(/[\s().-]/g, '');
  if (!/^(?:\+?62|0)8\d{7,12}$/.test(digits)) return null;
  return digits.startsWith('0') ? digits : '0' + digits.replace(/^\+?62/, '');
}

/** Match a whole phone token, never a substring rescued from malformed input. */
export function findDraftWhatsapp(text: string): { phone: string; index: number; end: number } | null {
  const candidates = /\(?\+?(?:62[\s(.-]*|0)8(?:[\s().-]*\d)+\)?/g;
  for (const match of text.matchAll(candidates)) {
    const index = match.index;
    const end = index + match[0].length;
    if (/[\w+/(.-]/.test(text[index - 1] ?? '') || /[\w+/().-]/.test(text[end] ?? '')) continue;
    const phone = draftWhatsapp(match[0]);
    if (phone) return { phone, index, end };
  }
  return null;
}
