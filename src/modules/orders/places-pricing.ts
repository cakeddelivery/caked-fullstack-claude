import { loadServiceTiers } from '../pricing/context.js';
import type { Database, Transaction } from '../../db/client.js';
import { extraPlaceAmount, type PricingRules, type QuotePart, type Rate, type RouteType, type TariffType } from '../pricing/quote.js';

/** One stop of the route in driving order: the pickups first, then the destination(s). `extra` marks a Tambah Tempat. */
export type RouteStop = { region?: string | null | undefined; extra: boolean };
/** How many of what each place has: porsi (Food), dus (Send) or order (Shop), by the service of that place. */
export type PlaceQuantity = { service_code?: string | null | undefined; quantity?: number | null | undefined };

export type PlacesPricing = {
  order_count: number;
  parts?: QuotePart[];
  partTiers?: PricingRules['partTiers'];
  extra_stops: number;
  extra_stop_amount: number;
  /** The charge of each extra place, in route order, so the order can keep what it was priced with. */
  stop_amounts: number[];
};

/**
 * What a route of several places changes in the price (Owner, 22 Okt 2026): the jumlah order is the total over every place
 * (5 + 7 porsi = 12), places of different services are priced per service, and each extra place is charged by its regions.
 */
export async function placesPricing(store: Database | Transaction, args: {
  service_code: string; tariff_type: TariffType; route: RouteType; order_unit?: string | undefined; order_count: number; item_count?: number | undefined;
  stops: readonly RouteStop[]; quantities: readonly PlaceQuantity[]; rates: readonly Rate[]; rules: PricingRules;
}): Promise<PlacesPricing> {
  const stop_amounts: number[] = [];
  args.stops.forEach((stop, index) => {
    if (!stop.extra || index === 0) return;
    stop_amounts.push(extraPlaceAmount({ tariff_type: args.tariff_type, route: args.route, previous_regions: args.stops.slice(0, index).map((previous) => previous.region), region: stop.region ?? undefined }, args.rates, args.rules));
  });
  const extra_stops = stop_amounts.length;
  const extra_stop_amount = stop_amounts.reduce((sum, amount) => sum + amount, 0);

  const withQuantity = args.quantities.filter((place) => (place.quantity ?? 0) > 0);
  const order_count = withQuantity.reduce((sum, place) => sum + (place.quantity ?? 0), 0);
  // A place of another service still makes the order mixed when its quantity is empty, so its own charges (e.g. Jumlah Item of an Ed Shop place) apply (Owner, 1 Nov 2026).
  const byService = new Map<string, number>();
  for (const place of args.quantities) {
    if (!place.service_code && !((place.quantity ?? 0) > 0)) continue;
    const code = place.service_code ?? args.service_code;
    byService.set(code, (byService.get(code) ?? 0) + (place.quantity ?? 0));
  }
  if (byService.size < 2) return { order_count: withQuantity.length ? order_count : args.order_count, extra_stops, extra_stop_amount, stop_amounts };

  const { names, tiers } = await loadServiceTiers(store, [...byService.keys()]);
  const parts: QuotePart[] = [...byService].map(([code, quantity]) => {
    const orderTiers = (tiers[code] ?? []).filter((row) => (row.kind ?? 'ORDER') === 'ORDER');
    // The satuan the driver picked belongs to one service; a part whose tiers do not know it uses the satuan of its own first tier.
    const unit = orderTiers.some((row) => row.unit && row.unit === args.order_unit) ? args.order_unit ?? null : orderTiers.find((row) => row.unit)?.unit ?? null;
    return { service_code: code, service_name: names[code] ?? code, order_count: quantity, order_unit: unit, item_count: code === 'ED_SHOP' ? args.item_count ?? 0 : 0 };
  });
  return { order_count, parts, partTiers: tiers, extra_stops, extra_stop_amount, stop_amounts };
}
