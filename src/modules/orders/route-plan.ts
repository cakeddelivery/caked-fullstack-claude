import { ceilToThousand, mixedPlaces, rateInfo, routePairAmount, type PricingRules, type Rate, type RouteType, type TariffType } from '../pricing/quote.js';

/**
 * Rute & Ongkir Tempat (Owner, 2 Nov 2026): the driver puts the places of an order in the order they are visited, from the titik nol
 * (the order's own pickup) to the last stop, and every two NO LAMKOT regions in a row are joined by a Rute (Searah, Sejalan, Beda arah).
 * An added place in a LAMKOT region costs the master Tambah Tempat amount (Rp4.000); an added place in a NO LAMKOT region costs that
 * region's ongkir, or, after an earlier NO LAMKOT place, the ongkir between the two with the Rute chosen for that link. The ongkir of the
 * order itself (titik nol to the main destination) is unchanged; the Rute that ends at the main destination is the order's own Rute.
 *
 * Stop keys: P0 = titik nol, P1.. = added pickups, D0 = main destination, D1.. = added destinations (Ed Send recipients).
 */
export type RoutePlan = { order: string[]; links: Record<string, RouteType> };
type Place = { address?: string | null | undefined; outlet_name?: string | null | undefined; region_name?: string | null | undefined; recipient_name?: string | null | undefined; stop_amount?: number | undefined; over_25m?: boolean | undefined };
export type PlanPickup = Place & { additional?: Place[] | undefined; route_plan?: RoutePlan | undefined };
export type PlanDestination = Place & { additional?: Place[] | undefined };

export type RouteStopView = { key: string; kind: 'TITIK_NOL' | 'PICKUP' | 'DESTINATION' | 'EXTRA_DESTINATION'; label: string; region_name: string | null; no_lamkot: boolean; amount: number; note: string; charge_on: boolean };
export type RouteLinkView = { from: string; to: string; route: RouteType; affects_order_route: boolean };
export type RoutePlanView = {
  stops: RouteStopView[]; links: RouteLinkView[];
  lamkot_count: number; lamkot_amount: number; no_lamkot_count: number; no_lamkot_amount: number; total: number; fixed_amount: number;
  /** Order campuran (Cak Ed, 22 Nov 2026): the NO LAMKOT place whose region ongkir becomes the order's ongkir utama, or null. */
  base_region: string | null;
  region_options: { name: string; tariff_type: TariffType }[];
};

export const ROUTE_LABEL: Record<RouteType, string> = { BEDA_ARAH: 'Beda Arah', SEARAH: 'Searah', SEJALAN: 'Sejalan' };
export const linkKey = (from: string, to: string): string => from + '>' + to;

/** Every stop key of the order, in the default visiting order: titik nol, added pickups, main destination, added destinations. */
export function stopKeys(pickup: PlanPickup, destination: PlanDestination): string[] {
  return ['P0', ...(pickup.additional ?? []).map((_place, index) => 'P' + (index + 1)), 'D0', ...(destination.additional ?? []).map((_place, index) => 'D' + (index + 1))];
}

/** The saved order, kept where it still fits: unknown keys dropped, new places put where they would be by default, titik nol always first. */
export function normalizePlan(plan: RoutePlan | undefined, keys: readonly string[]): RoutePlan {
  const known = new Set(keys);
  const saved = (plan?.order ?? []).filter((key, index, list) => known.has(key) && key !== 'P0' && list.indexOf(key) === index);
  const order = ['P0', ...saved];
  for (const key of keys) {
    if (order.includes(key)) continue;
    // A new pickup goes before the main destination; a new destination goes last.
    const before = key.startsWith('P') ? order.indexOf('D0') : -1;
    if (before > 0) order.splice(before, 0, key); else order.push(key);
  }
  const links: Record<string, RouteType> = {};
  for (const [key, value] of Object.entries(plan?.links ?? {})) if (['BEDA_ARAH', 'SEARAH', 'SEJALAN'].includes(value)) links[key] = value;
  return { order, links };
}

function placeOf(pickup: PlanPickup, destination: PlanDestination, key: string): Place | undefined {
  const index = Number(key.slice(1));
  if (key[0] === 'P') return index === 0 ? pickup : pickup.additional?.[index - 1];
  return index === 0 ? destination : destination.additional?.[index - 1];
}

/**
 * Prices every added place by the plan. `orderTariff` NO LAMKOT counts any region with a NO LAMKOT tariff as NO LAMKOT, the same as the
 * order form; otherwise a region is NO LAMKOT only when it has no LAMKOT tariff.
 */
export function priceRoutePlan(input: { pickup: PlanPickup; destination: PlanDestination; plan: RoutePlan; orderTariff: TariffType; orderRoute: RouteType; rates: readonly Rate[]; rules: PricingRules }): RoutePlanView & { amounts: Record<string, number> } {
  const fixed = input.rules.charges.EXTRA_STOP?.fixedAmount ?? 0;
  const safeInfo = (region: string | null | undefined) => {
    if (!region) return null;
    try { return rateInfo(input.rates, region, input.orderTariff === 'NO_LAMKOT' ? 'NO_LAMKOT' : undefined); } catch { return null; }
  };
  const stops: RouteStopView[] = [];
  const links: RouteLinkView[] = [];
  const amounts: Record<string, number> = {};
  let previous: { key: string; amount: number; region: string } | null = null;
  let lamkotCount = 0, lamkotAmount = 0, noCount = 0, noAmount = 0;
  for (const key of input.plan.order) {
    const place = placeOf(input.pickup, input.destination, key);
    if (!place) continue;
    const info = safeInfo(place.region_name);
    const noLamkot = Boolean(info?.noLamkot && (input.orderTariff === 'NO_LAMKOT' || info.isNoLamkot));
    const main = key === 'P0' || key === 'D0';
    const kind: RouteStopView['kind'] = key === 'P0' ? 'TITIK_NOL' : key === 'D0' ? 'DESTINATION' : key[0] === 'P' ? 'PICKUP' : 'EXTRA_DESTINATION';
    const label = place.outlet_name || place.recipient_name || place.address || key;
    let amount = 0;
    let note = '';
    // Owner, 8 Nov 2026: a place the driver declared within 25 m of the origin has no charge and does not take part in the Rute chain.
    if (!main && place.over_25m === false) {
      amounts[key] = 0;
      stops.push({ key, kind, label, region_name: place.region_name ?? null, no_lamkot: false, amount: 0, note: 'Dalam 25 Meter, Tanpa Charge', charge_on: false });
      continue;
    }
    if (noLamkot && previous) {
      const toOrderRoute = key === 'D0';
      const route = toOrderRoute ? input.orderRoute : (input.plan.links[linkKey(previous.key, key)] ?? input.orderRoute);
      links.push({ from: previous.key, to: key, route, affects_order_route: toOrderRoute });
      if (!main) {
        // Sejalan adds nothing; Searah and Beda arah follow the pair rule with the service's Pengali (Cak Ed, 22 Nov 2026).
        amount = route === 'SEJALAN' ? 0 : ceilToThousand(Math.max(input.rules.service.minimumFare, routePairAmount(route, previous.amount, info!.noLamkot!.amount, input.rules.service)));
        note = 'Rute ' + ROUTE_LABEL[route] + ' Dari ' + previous.region;
      } else note = 'Ongkir Utama Order';
    } else if (main) note = key === 'P0' ? 'Titik Awal' : 'Ongkir Utama Order';
    else if (noLamkot) { amount = info!.noLamkot!.amount; note = 'Ongkir Region NO LAMKOT'; }
    else { amount = fixed; note = 'Tambah Tempat LAMKOT'; }
    if (!main) {
      amounts[key] = amount;
      if (noLamkot) { noCount += 1; noAmount += amount; } else { lamkotCount += 1; lamkotAmount += amount; }
    }
    stops.push({ key, kind, label, region_name: place.region_name ?? null, no_lamkot: noLamkot, amount, note, charge_on: true });
    if (noLamkot) previous = { key, amount: info!.noLamkot!.amount, region: place.region_name ?? '' };
  }
  // Order LAMKOT dengan tempat NO LAMKOT (Cak Ed, 22 Nov 2026): the highest NO LAMKOT place is the ongkir utama, every other NO LAMKOT
  // place is charged by its Rute against it, and every LAMKOT place (the main destination too) costs the master Tambah Tempat amount.
  const routeOf = (key: string): RouteType => links.find((link) => link.to === key)?.route ?? links.find((link) => link.from === key)?.route ?? input.orderRoute;
  const mixed = mixedPlaces({ orderTariff: input.orderTariff, stops: stops.map((stop) => ({ key: stop.key, region: stop.region_name, skip: !stop.charge_on })), routeFor: routeOf, rates: input.rates, rules: input.rules });
  let baseRegion: string | null = null;
  if (mixed) {
    baseRegion = mixed.baseRegion;
    const base = stops.find((stop) => stop.key === mixed.baseKey);
    lamkotCount = 0; lamkotAmount = 0; noCount = 0; noAmount = 0;
    delete amounts['D0'];
    for (const stop of stops) {
      if (stop.key === 'P0' || !stop.charge_on) continue;
      if (stop.key === mixed.baseKey) {
        stop.amount = 0;
        stop.note = 'Ongkir Utama Order (NO LAMKOT Tertinggi)';
        if (stop.key !== 'D0') amounts[stop.key] = 0;
        continue;
      }
      const amount = mixed.amounts[stop.key];
      if (amount === undefined) { if (stop.key === 'D0') stop.note = 'Tujuan LAMKOT (Bukan Charge)'; continue; }
      stop.amount = amount;
      amounts[stop.key] = amount;
      if (stop.no_lamkot) {
        stop.note = 'Rute ' + ROUTE_LABEL[mixed.routes[stop.key] ?? input.orderRoute] + ' Terhadap ' + (base?.region_name ?? '');
        noCount += 1; noAmount += amount;
      } else {
        stop.note = stop.key === 'D0' ? 'Tempat LAMKOT (Tujuan Utama)' : 'Tambah Tempat LAMKOT';
        lamkotCount += 1; lamkotAmount += amount;
      }
    }
  }
  const regionOptions = new Map<string, TariffType>();
  for (const rate of input.rates) if (!regionOptions.has(rate.regionName) || rate.tariffType === 'LAMKOT') regionOptions.set(rate.regionName, rate.tariffType);
  return {
    stops, links, amounts,
    lamkot_count: lamkotCount, lamkot_amount: lamkotAmount, no_lamkot_count: noCount, no_lamkot_amount: noAmount, total: lamkotAmount + noAmount, fixed_amount: fixed, base_region: baseRegion,
    region_options: [...regionOptions.entries()].map(([name, tariff_type]) => ({ name, tariff_type })).sort((a, b) => a.name.localeCompare(b.name, 'id')),
  };
}

/** How many stops of the order (titik nol and destinations included) sit in a NO LAMKOT region: two or more go to Ops Admin to check. */
export function noLamkotStops(view: Pick<RoutePlanView, 'stops'>): number {
  return view.stops.filter((stop) => stop.no_lamkot).length;
}

/**
 * The snapshots with each added place's charge set from the plan, and the plan saved on the pickup snapshot. On an order campuran the main
 * destination keeps its LAMKOT place charge (`stop_amount`) and the region that became the ongkir utama (`base_region`); otherwise both are removed.
 */
export function applyAmounts(pickup: PlanPickup, destination: PlanDestination, plan: RoutePlan, amounts: Record<string, number>, baseRegion: string | null = null): { pickup: PlanPickup; destination: PlanDestination } {
  const main: PlanDestination & { base_region?: string } = { ...destination };
  delete main.stop_amount;
  delete main.base_region;
  if (baseRegion) main.base_region = baseRegion;
  if (amounts['D0'] !== undefined) main.stop_amount = amounts['D0'];
  return {
    pickup: { ...pickup, route_plan: plan, ...(pickup.additional ? { additional: pickup.additional.map((place, index) => ({ ...place, stop_amount: amounts['P' + (index + 1)] ?? place.stop_amount ?? 0 })) } : {}) },
    destination: { ...main, ...(destination.additional ? { additional: destination.additional.map((place, index) => ({ ...place, stop_amount: amounts['D' + (index + 1)] ?? place.stop_amount ?? 0 })) } : {}) },
  };
}
