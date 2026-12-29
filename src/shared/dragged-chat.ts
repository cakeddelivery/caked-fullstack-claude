/**
 * Text taken from WhatsApp Web carries things that are not part of the order (Cak Ed, 29 Des 2026):
 * - dragged: the clock of each bubble, the "Anda" header of a quoted reply, and labels such as "Diteruskan";
 * - copied: a "[11.19, 28/12/2026] Sender: " prefix on each message.
 * Only a line that is nothing but furniture, or a bracketed prefix holding a clock, is dropped, so "jam 16.00" inside a
 * sentence stays.
 */
const COPY_PREFIX = /^\[[^\]]*\d{1,2}[.:]\d{2}[^\]]*\]\s*[^:]{1,80}:\s*/;
const FURNITURE = /^(?:\d{1,2}[.:]\d{2}|anda|diteruskan(?: berkali-kali)?|diedit)$/i;

export function cleanDraggedChat(text: string): string {
  return text.split(/\r?\n/).map((line) => line.trim().replace(COPY_PREFIX, '')).filter((line) => line && !FURNITURE.test(line)).join('\n');
}
