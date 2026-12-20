import { UNIT_GROUP } from './order-meta.js';

type GapUnit = { service_family: string; name: string; status: string };
type GapTier = { service_code: string; unit: string | null; ratio_percent: number; kind?: 'ORDER' | 'ITEM' | undefined; status: string };

/** Satuan of Food, Shop, Send, Bike and Car that no active Biaya Jumlah Order tier prices (Cak Ed, 20 Des 2026): an order in such a satuan is
 * billed no Biaya Jumlah Order. A tier counts when it is active, has a ratio above 0, and names the satuan or "Semua Satuan". */
export function unitsWithoutOrderTier<U extends GapUnit>(units: readonly U[], tiers: readonly GapTier[]): U[] {
  const serviceOfFamily = new Map(Object.entries(UNIT_GROUP).map(([service, family]) => [family, service]));
  return units.filter((unit) => {
    const service = serviceOfFamily.get(unit.service_family);
    if (!service || unit.status !== 'ACTIVE') return false;
    return !tiers.some((tier) => tier.service_code === service && tier.kind !== 'ITEM' && tier.status === 'ACTIVE' && tier.ratio_percent > 0 && (tier.unit === null || tier.unit === unit.name));
  });
}
