import { and, desc, eq, ne, or, sql } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { orders } from '../../db/schema.js';
import { ADDRESS_START, FILLERS, LANDMARKS } from '../../shared/order-chat/words.js';

/**
 * Region tujuan dari order yang sudah pernah dibuat. Pelanggan jarang menulis desanya, tetapi jalan atau perumahan yang sama sering sudah pernah diantar.
 * Hanya alamat yang sama dari pelanggan yang sama yang boleh mengisi form; selebihnya pilihan untuk admin, karena region menentukan ongkir.
 */
export type PastAddress = { address: string; region: string; whatsapp: string };
export type PastRegions = { same: string | null; regions: { name: string; orders: number }[] };

const split = (value: string): string[] => value.toLowerCase().normalize('NFKC').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const GENERIC = new Set(['jln', 'jalan', 'gang', 'perum', 'perumahan', 'dusun', 'desa', 'kecamatan', 'kabupaten', 'lamongan', 'rumah', 'nomor', 'blok', 'masuk', 'raya', 'kiri', 'kanan', 'utara', 'selatan', 'timur', 'barat', 'pak', 'ibu', 'mas', 'mbak', 'warna', 'cat', 'pagar']);

/** Kata pembuka alamat yang juga menjadi nama tempatnya sendiri. */
const NAMES = new Set(['graha', 'griya', 'griyo', 'unisla', 'unisda']);

/** Kata khas sebuah alamat: nama jalan, perumahan, atau tempatnya, tanpa nomor dan kata umum. */
export function addressWords(address: string): string[] {
  return [...new Set(split(address).filter((word) => word.length >= 3 && !/\d/.test(word) && !GENERIC.has(word) && (NAMES.has(word) || !ADDRESS_START.has(word)) && !LANDMARKS.has(word) && !FILLERS.has(word)))].slice(0, 8);
}

export function rankPastRegions(address: string, whatsapp: string | null, rows: readonly PastAddress[]): PastRegions {
  const words = addressWords(address);
  if (!words.length) return { same: null, regions: [] };
  const full = [...new Set(split(address))].sort().join(' ');
  const needed = Math.min(2, words.length);
  const counts = new Map<string, number>(); const same = new Set<string>();
  for (const row of rows) {
    const known = new Set(split(row.address));
    if (words.filter((word) => known.has(word)).length < needed) continue;
    counts.set(row.region, (counts.get(row.region) ?? 0) + 1);
    if (whatsapp && row.whatsapp === whatsapp && [...known].sort().join(' ') === full) same.add(row.region);
  }
  return { same: same.size === 1 ? [...same][0]! : null, regions: [...counts].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name, total]) => ({ name, orders: total })) };
}

export async function pastRegions(db: Database, areaId: string, address: string, whatsapp: string | null): Promise<PastRegions> {
  const words = addressWords(address);
  if (!words.length) return { same: null, regions: [] };
  const saved = sql<string>`${orders.destinationSnapshot}->>'address'`; const region = sql<string>`${orders.destinationSnapshot}->>'region_name'`;
  const rows = await db.select({ address: saved, region, whatsapp: orders.customerWhatsappSnapshot }).from(orders)
    .where(and(eq(orders.areaId, areaId), ne(orders.status, 'CANCELLED'), sql`${region} is not null`, or(...words.map((word) => sql`lower(${saved}) like ${'%' + word + '%'}`))))
    .orderBy(desc(orders.createdAt)).limit(400);
  return rankPastRegions(address, whatsapp, rows.filter((row) => row.address && row.region));
}
