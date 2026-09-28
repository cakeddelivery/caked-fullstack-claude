import { and, eq, isNull } from 'drizzle-orm';
import type { Database, Transaction } from '../../db/client.js';
import { setupCharges } from '../../db/schema.js';

export type RegionOption = { name: string; tariff_types: string[] };

/** Active Desa/Kelurahan of an area from Master Ongkir, LAMKOT regions first, then alphabetical, so pickers can list the most-used ones on top. */
export async function listRegionOptions(store: Database | Transaction, areaId: string): Promise<RegionOption[]> {
  const rows = await store.select({ name: setupCharges.regionName, key: setupCharges.regionKey, type: setupCharges.tariffType }).from(setupCharges)
    .where(and(eq(setupCharges.areaId, areaId), eq(setupCharges.status, 'ACTIVE'), isNull(setupCharges.deletedAt)));
  const byKey = new Map<string, RegionOption>();
  for (const row of rows) {
    const entry = byKey.get(row.key) ?? { name: row.name, tariff_types: [] };
    if (!entry.tariff_types.includes(row.type)) entry.tariff_types.push(row.type);
    byKey.set(row.key, entry);
  }
  const lamkotFirst = (option: RegionOption) => (option.tariff_types.includes('LAMKOT') ? 0 : 1);
  return [...byKey.values()].sort((a, b) => lamkotFirst(a) - lamkotFirst(b) || a.name.localeCompare(b.name, 'id'));
}
