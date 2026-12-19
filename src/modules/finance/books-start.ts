import { eq } from 'drizzle-orm';
import type { Database, Transaction } from '../../db/client.js';
import { appSettings } from '../../db/schema.js';

export const BOOKS_START_KEY = 'books_start_date';
/**
 * Tanggal pertama pembukuan resmi (YYYY-MM-DD, WIB). Gaji dan kuota gaji, beban pajak, hadiah bulanan, dan hadiah game
 * tidak dihitung untuk bulan sebelum tanggal ini. Tanpa pengaturan (null): tidak ada batas tambahan, berlaku batas bawaan tiap fitur.
 * Skrip reset memasangnya pada rilis resmi (2027-01-01).
 */
export async function booksStartDate(db: Database | Transaction): Promise<string | null> {
  const [row] = await db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, BOOKS_START_KEY));
  return typeof row?.value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(row.value) ? row.value : null;
}

/** Bulan pertama (YYYY-MM) yang ikut: yang lebih akhir antara `base` dan bulan tanggal mulai pembukuan. */
export async function firstMonthFor(db: Database | Transaction, base: string): Promise<string> {
  const start = (await booksStartDate(db))?.slice(0, 7);
  return start && start > base ? start : base;
}
