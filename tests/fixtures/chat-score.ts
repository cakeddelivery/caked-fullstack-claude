import type { ChatExpect } from './order-chats.js';

/** Isi form Order Manual setelah tombol Isi Form Otomatis, dalam bentuk yang dinilai. */
export type FormView = {
  service: string | null; name: string | null; phone: string | null; recipient: string | null; recipientPhone: string | null; place: string | null; destination: string | null; region: string | null; origin: string | null;
  items: string | null; payment: string | null; payer: string | null; passengers: number | null; schedule: string | null; purchase: number | null; notes: string | null;
};
export type Verdict = 'ok' | 'near' | 'missing' | 'wrong';
export type FieldScore = { field: keyof FormView; verdict: Verdict; expected: unknown; actual: unknown };

/** Kata sopan dan kata depan yang tidak mengubah isi kolom. */
const FILLER = new Set(['ya', 'yo', 'kak', 'mas', 'mbak', 'pak', 'bu', 'min', 'cak', 'di', 'ke', 'nang', 'ndek', 'ten', 'yang', 'yg', 'sing', 'aja', 'saja', 'dan', 'sama', 'ro', 'karo', 'an', 'a', 'n', 'nama', 'atas', 'isi', 'x', 'barangnya', 'nya', 'wae', 'tolong']);
const words = (value: string): string[] => value.toLowerCase().replace(/[^a-z0-9/]+/g, ' ').trim().split(' ').filter(Boolean);
const split = (expected: string): { core: string[]; optional: string[] } => { const [core, ...rest] = expected.split('|'); return { core: words(core!), optional: words(rest.join(' ')) }; };

export function scoreText(expected: string, actual: string | null): Verdict {
  if (!actual?.trim()) return 'missing';
  const { core, optional } = split(expected);
  const have = words(actual);
  const pool = [...have];
  let hit = 0;
  for (const word of core) { const at = pool.indexOf(word); if (at >= 0) { pool.splice(at, 1); hit++; } }
  for (const word of optional) { const at = pool.indexOf(word); if (at >= 0) pool.splice(at, 1); }
  const missed = core.filter((word) => !have.includes(word) && !FILLER.has(word)).length;
  const extra = pool.filter((word) => !FILLER.has(word)).length;
  if (missed === 0 && extra === 0) return 'ok';
  return hit / core.length >= 0.75 && extra <= Math.max(1, core.length * 0.25) ? 'near' : 'wrong';
}

export function scoreItems(expected: string[], actual: string | null): Verdict {
  if (!actual?.trim()) return 'missing';
  const lines = actual.split('\n').map((line) => line.replace(/^\s*(?:\d+[.)]|[-•*])\s+/, '').trim()).filter(Boolean);
  let good = 0; const used = new Set<number>();
  for (const item of expected) {
    const at = lines.findIndex((line, index) => !used.has(index) && scoreText(item, line) === 'ok');
    if (at >= 0) { used.add(at); good++; }
  }
  if (good === expected.length && used.size === lines.length) return 'ok';
  if (good >= expected.length / 2) return 'near';
  // Satu baris yang memuat semua barang masih berguna untuk driver.
  return scoreText(expected.map((item) => item.split('|')[0]).join(' ') + ' | ' + expected.map((item) => item.split('|')[1] ?? '').join(' '), actual.replace(/\n/g, ' ')) === 'ok' ? 'near' : 'wrong';
}

const phone = (value: string | null): string | null => (value ? value.replace(/\D/g, '').replace(/^62/, '0') : null);

export function scoreChat(expect: ChatExpect, view: FormView): FieldScore[] {
  const result: FieldScore[] = [];
  const add = (field: keyof FormView, verdict: Verdict, expected: unknown, actual: unknown) => { result.push({ field, verdict, expected, actual }); };
  const exact = (field: keyof FormView, expected: unknown, actual: unknown) => add(field, expected === null ? (actual === null ? 'ok' : 'wrong') : actual === null ? 'missing' : actual === expected ? 'ok' : 'wrong', expected, actual);
  for (const field of ['service', 'region', 'origin', 'payment', 'payer', 'passengers', 'schedule', 'purchase'] as const) if (expect[field] !== undefined) exact(field, expect[field], view[field]);
  for (const field of ['phone', 'recipientPhone'] as const) if (expect[field] !== undefined) exact(field, expect[field], phone(view[field]));
  for (const field of ['name', 'recipient', 'place', 'destination'] as const) {
    const expected = expect[field];
    if (expected === undefined) continue;
    add(field, expected === null ? (view[field] ? 'wrong' : 'ok') : scoreText(expected, view[field]), expected, view[field]);
  }
  if (expect.items !== undefined) add('items', expect.items === null ? (view.items ? 'wrong' : 'ok') : scoreItems(expect.items, view.items), expect.items, view.items);
  if (expect.notes) {
    // Catatan boleh memuat hal lain (patokan, jam); yang dinilai hanya apakah pesan pelanggan ini tersimpan.
    const have = words(view.notes ?? '');
    const missed = split(expect.notes).core.filter((word) => !have.includes(word)).length;
    add('notes', missed === 0 ? 'ok' : have.length ? 'near' : 'missing', expect.notes, view.notes);
  }
  return result;
}

export type Summary = { chats: number; perfect: number; fields: number; ok: number; near: number; missing: number; wrong: number; byField: Record<string, Record<Verdict, number>> };
export function summarize(scores: FieldScore[][]): Summary {
  const summary: Summary = { chats: scores.length, perfect: 0, fields: 0, ok: 0, near: 0, missing: 0, wrong: 0, byField: {} };
  for (const chat of scores) {
    if (chat.every((item) => item.verdict === 'ok')) summary.perfect++;
    for (const item of chat) {
      summary.fields++; summary[item.verdict]++;
      (summary.byField[item.field] ??= { ok: 0, near: 0, missing: 0, wrong: 0 })[item.verdict]++;
    }
  }
  return summary;
}
