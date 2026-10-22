export type RegionTariffs = { name: string; tariff_types: string[] };

/** A region counts as NO LAMKOT only when the master has no LAMKOT rate for it (the same choice the pricing engine makes without a hint). */
const isNoLamkotRegion = (option: RegionTariffs | undefined): boolean => Boolean(option && option.tariff_types.includes('NO_LAMKOT') && !option.tariff_types.includes('LAMKOT'));

const find = (regions: readonly RegionTariffs[], name: string): RegionTariffs | undefined => {
  const key = name.trim().toLowerCase();
  return key ? regions.find((region) => region.name.trim().toLowerCase() === key) : undefined;
};

/**
 * Owner, 21 Okt 2026: Tipe follows the regions in the master. Origin and destination both NO LAMKOT -> NO_LAMKOT (Rute decides the ongkir);
 * otherwise LAMKOT (ongkir from the destination region). Returns null while a region is unknown so the form keeps whatever the user chose.
 */
export function suggestTariffType(regions: readonly RegionTariffs[], origin: string, destination: string): 'LAMKOT' | 'NO_LAMKOT' | null {
  const to = find(regions, destination);
  if (!to) return null;
  const from = find(regions, origin);
  return from && isNoLamkotRegion(from) && isNoLamkotRegion(to) ? 'NO_LAMKOT' : 'LAMKOT';
}

/**
 * Owner, 22 Okt 2026: whatever the number of addresses (pickups and destinations together), when more than one of them is a NO LAMKOT region the
 * NO LAMKOT rule applies to the order. Returns null while the first destination is unknown so the form keeps what the user chose.
 */
export function suggestTariffTypeForAddresses(regions: readonly RegionTariffs[], origins: readonly string[], destinations: readonly string[]): 'LAMKOT' | 'NO_LAMKOT' | null {
  if (!destinations[0] || !find(regions, destinations[0])) return null;
  const noLamkot = [...origins, ...destinations].filter((name) => isNoLamkotRegion(find(regions, name))).length;
  return noLamkot > 1 ? 'NO_LAMKOT' : 'LAMKOT';
}
