import { AppError } from '../../shared/errors.js';
import { regionKey } from '../master/region.js';

export type TariffType = 'LAMKOT' | 'NO_LAMKOT';
export type RouteType = 'SEARAH' | 'SEJALAN' | 'BEDA_ARAH';
export type ChargeCode = 'ORDER' | 'EXTRA_STOP' | 'WAITING' | 'NIGHT' | 'RAIN' | 'OUT_OF_OPERATION' | 'ROUND_TRIP' | 'PARKING' | 'SPECIAL_FEE' | 'CASH_ADMIN';

export type QuoteInput = {
  tariff_type: TariffType;
  route: RouteType;
  destination_region: string;
  origin_region?: string | undefined;
  destination_tariff_type?: TariffType | undefined;
  origin_tariff_type?: TariffType | undefined;
  order_count: number;
  /** Jumlah item = jumlah jenis produk yang dibeli (Ed Shop). Charged per item above the ITEM tier's start (Owner, 21 Okt 2026). */
  item_count?: number | undefined;
  /** Mixed-service order: the quantity of every service on the order. Replaces the single order_count/order_unit/item_count when present. */
  parts?: QuotePart[] | undefined;
  /** Satuan of the order (Pcs, Porsi, Box, ...): picks the quantity tier of that satuan (Owner, 6 Okt 2026). */
  order_unit?: string | undefined;
  /** Boncengan (Owner, 21 Okt 2026): the ongkir is this many times the regular ongkir (2,5). Charges stay based on the regular ongkir. */
  ongkir_multiplier?: number | undefined;
  /**
   * Order campuran (Cak Ed, 22 Nov 2026): on a LAMKOT order with an added NO LAMKOT place, that place's region ongkir is the ongkir utama
   * and the main destination is charged as a LAMKOT place inside extra_stop_amount.
   */
  base_region?: string | undefined;
  /** Ongkir rute (Cak Ed, 8 Des 2026, marketplace): the base fare from the OSRM road distance (titik nol, asal, tujuan), already rounded up to Rp1.000 and never under the minimum. It replaces the region tariff; the service Pengali and every charge still apply. */
  route_base?: number | undefined;
  /** What the route fare was computed from (distances per leg), kept in the snapshot for the invoice and audit. */
  route_info?: Record<string, unknown> | undefined;
  extra_stops: number;
  /** Sum of the charge for every extra place (LAMKOT: master fixed amount; NO LAMKOT: that region's ongkir). Falls back to count × fixed. */
  extra_stop_amount?: number | undefined;
  waiting_minutes: number;
  /** Minutes at each pickup place, each with its own free block (Cak Ed, 28 Des 2026). Without it `waiting_minutes` is one wait. */
  waiting_segments?: number[] | undefined;
  night: boolean;
  rain: boolean;
  out_of_operation: boolean;
  round_trip: boolean;
  /** Parkir: the nominal the driver chose (Rp2.000/3.000/5.000 or other). Billed to the customer, never part of commission or reward. */
  parking_amount?: number | undefined;
  /** Ed Send validated item charge, computed by the server from item_size_tiers before pricing (never a client amount). */
  item_size_charge?: number | undefined;
  item_size_label?: string | undefined;
  /** Ganti Outlet (Cak Ed, 1 Des 2026): how many times a driver replaced an outlet on this order; the first two are free, every later one is billed. */
  /** Tarik/Setor Tunai handled by Admin: the Biaya Admin goes to Cak Ed. */
  company_admin_fee?: boolean | undefined;
  outlet_change_count?: number | undefined;
  /** One entry per Validasi Barang (starting amount + share of the ongkir): the charge is the sum of max(amount, share x ongkir). Without it item_size_charge is a plain Rp amount. */
  item_size_parts?: { amount: number; ratio_percent: number }[] | undefined;
};

export type Rate = { id: string; regionKey: string; regionName: string; tariffType: TariffType; amount: number };
export type ChargeRule = { code: ChargeCode; name: string; calculation: 'RATIO' | 'FIXED'; ratioPercent: number | null; minimumAmount: number; fixedAmount: number | null; thresholdAmount: number | null; thresholdMinutes?: number | null; active: boolean };
export type QuantityTier = { minQty: number; maxQty: number | null; ratioPercent: number; unit?: string | null; kind?: 'ORDER' | 'ITEM'; amountPerItem?: number };
export type QuotePart = { service_code: string; service_name: string; order_count: number; order_unit?: string | null | undefined; item_count?: number | undefined };
export type PricingRules = {
  service: { id: string; code: string; name: string; fareRatio: number; minimumFare: number; sameDirectionSurcharge: number; active: boolean };
  commission: { ruleId: string | null; percent: number };
  charges: Partial<Record<ChargeCode, ChargeRule>>;
  quantityTiers: QuantityTier[];
  /** Tiers of every service in a mixed order, by service code. */
  partTiers?: Record<string, QuantityTier[]> | undefined;
};

export type QuoteLine = { kind: 'DELIVERY_FEE' | 'ADDITIONAL_CHARGE'; code: string; label: string; amount: number };
export type Quote = {
  deliveryFee: number;
  additionalCharge: number;
  /** Parkir inside additionalCharge; callers exclude it from the reward base. */
  parkingAmount: number;
  lines: QuoteLine[];
  commissionPercent: number;
  commissionAmount: number;
  snapshot: Record<string, unknown>;
};

/** Legacy rounding: any positive amount goes up to the next thousand rupiah. */
export const ceilToThousand = (value: number): number => (value > 0 ? Math.ceil(value / 1000) * 1000 : 0);

/** The charge of one Validasi Barang once the ongkir is known: the larger of the starting amount and the share of the ongkir, rounded up to Rp1.000 (Cak Ed, 1 Des 2026). */
export const effectiveSizeCharge = (part: { amount: number; ratio_percent: number }, ongkir: number): number =>
  Math.max(part.amount, part.ratio_percent > 0 ? ceilToThousand((ongkir * part.ratio_percent) / 100) : 0);

/** Services whose Biaya jumlah order and Charge ukuran/berat are not added together (Cak Ed, 14 Des 2026). */
const SIZE_VS_QUANTITY_SERVICES = new Set(['ED_SEND', 'ED_SHOP']);

const NIGHT_THRESHOLD_FALLBACK = 20_000;
/** Owner, 1 Nov 2026: Biaya jumlah order and Biaya luar operasional start at Rp5.000, however small the ongkir is. */
export const MIN_START_CHARGE = 5_000;
/** Owner, 1 Nov 2026: on a Boncengan order the charge of every extra place (Tambah Tempat) is doubled. */
export const BONCENGAN_EXTRA_PLACE_FACTOR = 2;
const WAITING_BLOCK_MINUTES = 30;
/** Cak Ed, 1 Des 2026: two outlet changes per order are free; the third and every later one costs Rp2.000 per place. */
export const OUTLET_CHANGE_FREE = 2;
export const OUTLET_CHANGE_FEE = 2_000;
export const outletChangeCharge = (count: number): number => Math.max(0, Math.round(count) - OUTLET_CHANGE_FREE) * OUTLET_CHANGE_FEE;

function findRate(rates: readonly Rate[], key: string, type: TariffType): Rate | null {
  if (!key) return null;
  const exact = rates.find((rate) => rate.regionKey === key && rate.tariffType === type);
  if (exact) return exact;
  // A partial match is accepted only when it is unambiguous; guessing between two regions would misprice an order.
  const partial = rates.filter((rate) => rate.tariffType === type && (rate.regionKey.includes(key) || key.includes(rate.regionKey)));
  if (partial.length > 1) throw new AppError(422, 'REGION_AMBIGUOUS', 'Nama region cocok dengan lebih dari satu tarif. Tulis nama region yang lebih lengkap.', { candidates: partial.map((rate) => rate.regionName) });
  return partial[0] ?? null;
}

export function rateInfo(rates: readonly Rate[], region: string, hint: TariffType | undefined) {
  const key = regionKey(region);
  const noLamkot = findRate(rates, key, 'NO_LAMKOT');
  const lamkot = findRate(rates, key, 'LAMKOT');
  const selected = hint === 'NO_LAMKOT' ? noLamkot : hint === 'LAMKOT' ? lamkot : (lamkot ?? noLamkot);
  return { selected, noLamkot, lamkot, isNoLamkot: Boolean(selected && noLamkot && selected === noLamkot) };
}

/**
 * The charge of one extra place on the route (Tambah Tempat). When the route has more than one NO LAMKOT address, the NO LAMKOT rule applies
 * (Owner, 22 Okt 2026): this place is priced like an ongkir between it and the closest earlier NO LAMKOT address, with the order's route
 * (Beda arah, Searah, Sejalan), not a flat amount. Otherwise a NO LAMKOT place pays its own region's ongkir (Owner, 6 Okt 2026) and a
 * LAMKOT place the master's fixed Tambah Tempat amount. `previous_regions` are the addresses before this one, in route order.
 */
export function extraPlaceAmount(input: { tariff_type: TariffType; route: RouteType; previous_regions?: readonly (string | null | undefined)[] | undefined; region?: string | undefined }, rates: readonly Rate[], rules: PricingRules): number {
  const fixed = rules.charges.EXTRA_STOP?.fixedAmount ?? 0;
  if (!input.region) return fixed;
  const hint = input.tariff_type === 'NO_LAMKOT' ? 'NO_LAMKOT' : undefined;
  const here = rateInfo(rates, input.region, hint);
  if (here.noLamkot && (input.tariff_type === 'NO_LAMKOT' || here.isNoLamkot)) {
    const earlier = [...(input.previous_regions ?? [])].reverse().map((region) => (region ? rateInfo(rates, region, hint) : null)).find((info) => info?.noLamkot && (input.tariff_type === 'NO_LAMKOT' || info.isNoLamkot));
    if (earlier?.noLamkot) {
      // Sejalan: the place is on the way, so it adds nothing (Cak Ed, 22 Nov 2026).
      if (input.route === 'SEJALAN') return 0;
      return ceilToThousand(Math.max(rules.service.minimumFare, routePairAmount(input.route, earlier.noLamkot.amount, here.noLamkot.amount, rules.service)));
    }
  }
  return here.isNoLamkot && here.selected ? here.selected.amount : fixed;
}

/**
 * Order LAMKOT dengan tempat NO LAMKOT (Cak Ed, 22 Nov 2026). The titik nol stays LAMKOT; among the main destination and the added places,
 * the NO LAMKOT place with the highest tariff is the ongkir utama (`baseRegion`, null when it is the main destination itself, which the
 * quote already uses). Every other NO LAMKOT place costs what its Rute adds to that ongkir (Beda arah: its tariff x Pengali; Searah: 50%
 * of its tariff; Sejalan: Tambahan Sejalan), and every LAMKOT place, the main destination included, costs the master Tambah Tempat amount.
 * Returns null when the rule does not apply (a NO LAMKOT order, a NO LAMKOT titik nol, or no added NO LAMKOT place). `stops` are in
 * visiting order with keys P0 (titik nol), D0 (main destination) and any other key for an added place; `skip` marks a place without charge.
 */
export function mixedPlaces(input: { orderTariff: TariffType; stops: readonly { key: string; region?: string | null | undefined; skip?: boolean | undefined }[]; routeFor: (key: string) => RouteType; rates: readonly Rate[]; rules: PricingRules }): { baseKey: string; baseRegion: string | null; amounts: Record<string, number>; routes: Record<string, RouteType> } | null {
  if (input.orderTariff !== 'LAMKOT') return null;
  const tariff = (region: string | null | undefined): number | null => {
    if (!region) return null;
    try { const info = rateInfo(input.rates, region, undefined); return info.isNoLamkot && info.noLamkot ? info.noLamkot.amount : null; } catch { return null; }
  };
  const origin = input.stops.find((stop) => stop.key === 'P0');
  if (tariff(origin?.region) !== null) return null;
  const counted = input.stops.filter((stop) => stop.key !== 'P0' && !stop.skip);
  if (!counted.some((stop) => stop.key !== 'D0' && tariff(stop.region) !== null)) return null;
  let base: { key: string; region?: string | null | undefined } | null = null;
  let baseAmount = 0;
  for (const stop of counted) {
    const amount = tariff(stop.region);
    if (amount !== null && amount > baseAmount) { base = stop; baseAmount = amount; }
  }
  if (!base) return null;
  const fixed = input.rules.charges.EXTRA_STOP?.fixedAmount ?? 0;
  const amounts: Record<string, number> = {};
  const routes: Record<string, RouteType> = {};
  for (const stop of counted) {
    if (stop.key === base.key) continue;
    const amount = tariff(stop.region);
    // Cak Ed, 8 Des 2026: the order's own destination in a LAMKOT region is not a charge; every other LAMKOT place costs the master Tambah Tempat.
    if (amount === null) { if (stop.key !== 'D0') amounts[stop.key] = fixed; continue; }
    const route = input.routeFor(stop.key);
    routes[stop.key] = route;
    amounts[stop.key] = ceilToThousand(Math.max(0, routePairAmount(route, baseAmount, amount, input.rules.service) - ceilToThousand(baseAmount * input.rules.service.fareRatio)));
  }
  return { baseKey: base.key, baseRegion: base.key === 'D0' ? null : (base.region ?? null), amounts, routes };
}

/**
 * Ongkir of two NO LAMKOT tariffs on one route, with the service's Pengali applied to each region first and rounded to Rp1.000 (Cak Ed, 24 Nov 2026):
 * Beda arah = a' + b'; Searah = terbesar' + terkecil x 50% (Ed Car: terbesar' + terkecil' x 50%); Sejalan = terbesar' + tambahan sejalan. Minimum fare and rounding are the caller's.
 */
export function routePairAmount(route: RouteType, a: number, b: number, service: Pick<PricingRules['service'], 'code' | 'fareRatio' | 'sameDirectionSurcharge'>): number {
  // Cak Ed, 24 Nov 2026: the Pengali applies to each region's tariff first (rounded to Rp1.000, 9.000 x 1,5 = 14.000), then the Rute rule adds them.
  const scaled = (value: number): number => ceilToThousand(value * service.fareRatio);
  const larger = Math.max(a, b);
  const smaller = Math.min(a, b);
  if (route === 'SEARAH') return service.code === 'ED_CAR' ? scaled(larger) + scaled(smaller) * 0.5 : scaled(larger) + smaller * 0.5;
  if (route === 'SEJALAN') return scaled(larger) + service.sameDirectionSurcharge;
  return scaled(a) + scaled(b);
}

function ratioCharge(rule: ChargeRule, deliveryFee: number): number {
  return Math.max(rule.minimumAmount, ceilToThousand(deliveryFee * ((rule.ratioPercent ?? 0) / 100)));
}

/**
 * Pure pricing: ported from the legacy server calculation (Transaksi.js) with the rule values moved into master data.
 * Everything a later invoice or audit needs is returned in the snapshot, so master edits never rewrite history.
 */
export function computeQuote(input: QuoteInput, rates: readonly Rate[], rules: PricingRules): Quote {
  if (!rules.service.active) throw new AppError(422, 'SERVICE_INACTIVE', 'Layanan sedang tidak aktif.');
  const destination = rateInfo(rates, input.destination_region, input.tariff_type === 'NO_LAMKOT' ? 'NO_LAMKOT' : input.destination_tariff_type);
  const origin = rateInfo(rates, input.origin_region ?? '', input.tariff_type === 'NO_LAMKOT' ? 'NO_LAMKOT' : input.origin_tariff_type);
  const destinationRate = destination.selected?.amount ?? 0;
  const originRate = origin.selected?.amount ?? 0;
  if (destinationRate <= 0 && input.route_base === undefined) throw new AppError(422, 'REGION_NOT_PRICED', 'Region tujuan tidak memiliki tarif aktif.', { region: input.destination_region });
  if ((input.tariff_type === 'NO_LAMKOT' || origin.isNoLamkot) && originRate <= 0) throw new AppError(422, 'ORIGIN_REGION_REQUIRED', 'Region asal wajib dipilih untuk tarif NO LAMKOT.');
  if (input.tariff_type === 'NO_LAMKOT' && !origin.noLamkot) throw new AppError(422, 'ORIGIN_REGION_REQUIRED', 'Region asal harus memiliki tarif NO LAMKOT.', { region: input.origin_region ?? null });

  let base = destinationRate;
  // Owner, 1 Nov 2026: Ed Bike on a LAMKOT region is the region's tariff as it is (Rp10.000 flat); the Pengali tarif of the other services still applies.
  let ratio = rules.service.code === 'ED_BIKE' ? 1 : rules.service.fareRatio;
  if (input.tariff_type === 'NO_LAMKOT' || (destination.isNoLamkot && origin.isNoLamkot)) {
    // The route formula carries the Pengali itself (Searah applies it to the larger tariff only, Cak Ed 22 Nov 2026).
    base = routePairAmount(input.route, originRate, destinationRate, rules.service);
    ratio = 1;
  } else if (input.base_region && rateInfo(rates, input.base_region, undefined).isNoLamkot) {
    // Order LAMKOT dengan tempat NO LAMKOT: the highest NO LAMKOT added place is the tariff basis (Cak Ed, 22 Nov 2026).
    base = rateInfo(rates, input.base_region, undefined).selected!.amount;
    ratio = rules.service.fareRatio;
  } else if (destination.isNoLamkot || origin.isNoLamkot) {
    // One NO LAMKOT side is the tariff basis while the order type stays LAMKOT. Ed Bike pays its Pengali (1,5x) on a NO LAMKOT
    // tariff too (Cak Ed, 22 Nov 2026): before, this path kept Bike at 1x, so a Bike to a NO LAMKOT region cost the bare tariff.
    base = destination.isNoLamkot ? destinationRate : originRate;
    ratio = rules.service.fareRatio;
  }

  if (input.route_base !== undefined) { base = input.route_base; ratio = rules.service.fareRatio; }
  const regularFee = ceilToThousand(Math.max(rules.service.minimumFare, base * ratio));
  const multiplier = input.ongkir_multiplier && input.ongkir_multiplier > 1 ? input.ongkir_multiplier : 1;
  const deliveryFee = multiplier > 1 ? ceilToThousand(regularFee * multiplier) : regularFee;
  const lines: QuoteLine[] = [{ kind: 'DELIVERY_FEE', code: 'DELIVERY_FEE', label: multiplier > 1 ? 'Ongkos kirim Boncengan (' + String(multiplier).replace('.', ',') + 'x)' : 'Ongkos kirim', amount: deliveryFee }];
  const applied: { code: ChargeCode; amount: number; rule: Omit<ChargeRule, 'code' | 'name' | 'active'> }[] = [];
  const add = (code: ChargeCode, amount: number, extra = '', label?: string) => {
    const rule = rules.charges[code];
    if (!rule || amount <= 0) return;
    lines.push({ kind: 'ADDITIONAL_CHARGE', code, label: label ?? rule.name + extra, amount });
    applied.push({ code, amount, rule: { calculation: rule.calculation, ratioPercent: rule.ratioPercent, minimumAmount: rule.minimumAmount, fixedAmount: rule.fixedAmount, thresholdAmount: rule.thresholdAmount } });
  };
  const usable = (code: ChargeCode): ChargeRule | null => {
    const rule = rules.charges[code];
    return rule?.active ? rule : null;
  };

  const orderRule = usable('ORDER');
  // Boncengan (Owner, 21 Okt 2026): the 2,5x ongkir replaces the jumlah order and jumlah item charges.
  const boncengan = multiplier > 1;
  // Owner, 1 Nov 2026: every percentage charge follows the ongkir subtotal (base tariff x the service's Pengali, x2,5 on Boncengan), never the base tariff.
  const chargeBase = deliveryFee;
  if (!boncengan && input.order_count > 0 && orderRule) add('ORDER', ratioCharge(orderRule, chargeBase), ' (' + input.order_count + ' order)');
  const stopRule = usable('EXTRA_STOP');
  if (input.extra_stops > 0 && stopRule) {
    const stopAmount = input.extra_stop_amount ?? input.extra_stops * (stopRule.fixedAmount ?? 0);
    add('EXTRA_STOP', boncengan ? stopAmount * BONCENGAN_EXTRA_PLACE_FACTOR : stopAmount, ' (' + input.extra_stops + ' titik)');
  }
  const waitingRule = usable('WAITING');
  // Waiting is free for the first block (the master threshold, default 30 minutes); every started block after it costs one fixed
  // charge (Cak Ed, 22 Nov 2026: minute 31 already pays Rp5.000, minute 61 pays two). Ed Car has no waiting charge.
  const blockMinutes = waitingRule?.thresholdMinutes && waitingRule.thresholdMinutes > 0 ? waitingRule.thresholdMinutes : WAITING_BLOCK_MINUTES;
  const waitingBlocks = rules.service.code === 'ED_CAR' ? 0 : (input.waiting_segments ?? [input.waiting_minutes]).reduce((sum, minutes) => sum + Math.max(0, Math.ceil((minutes - blockMinutes) / blockMinutes)), 0);
  // Ed-Random (Cak Ed, 9 Des 2026): the first 30 minutes of the work are free; after that the same fixed blocks apply, named Biaya Tambahan Durasi.
  const isRandom = rules.service.code === 'ED_RANDOM';
  if (waitingBlocks > 0 && waitingRule) add('WAITING', waitingBlocks * (waitingRule.fixedAmount ?? 0), ' (' + waitingBlocks + ' blok)', isRandom ? 'Biaya tambahan durasi (' + waitingBlocks + ' blok)' : undefined);
  // Fee Khusus Ed-Random: a fixed amount from Master Data (default Rp10.000); it is part of the commission base like every biaya tambahan.
  const specialRule = usable('SPECIAL_FEE');
  if (isRandom && specialRule) add('SPECIAL_FEE', specialRule.fixedAmount ?? 0, '', 'Biaya Layanan');
  // Tarik/Setor Tunai: the flat Biaya Admin from Master Data (default Rp5.000), in the commission base like every biaya tambahan.
  const cashAdminRule = usable('CASH_ADMIN');
  if (rules.service.code === 'ED_CASH' && cashAdminRule) add('CASH_ADMIN', cashAdminRule.fixedAmount ?? 0, '', 'Biaya Admin');
  const nightRule = usable('NIGHT');
  if (input.night && nightRule && chargeBase >= (nightRule.thresholdAmount ?? NIGHT_THRESHOLD_FALLBACK)) add('NIGHT', ratioCharge(nightRule, chargeBase));
  for (const [flag, code] of [[input.rain, 'RAIN'], [input.out_of_operation, 'OUT_OF_OPERATION'], [input.round_trip, 'ROUND_TRIP']] as const) {
    const rule = usable(code);
    if (flag && rule) add(code, code === 'OUT_OF_OPERATION' ? Math.max(MIN_START_CHARGE, ratioCharge(rule, chargeBase)) : ratioCharge(rule, chargeBase));
  }

  // Biaya jumlah order and jumlah item, per service part (Owner, 21 Okt 2026): an order that mixes services (Food + Shop) prices each service
  // with its own tiers and satuan, then sums them; the lines stay separate so the breakdown is shown per charge.
  const parts: QuotePart[] = input.parts?.length
    ? input.parts
    : [{ service_code: rules.service.code, service_name: rules.service.name, order_count: input.order_count, order_unit: input.order_unit, item_count: input.item_count ?? 0 }];
  const mixed = parts.length > 1;
  let quantityChargeAmount = 0;
  let itemChargeAmount = 0;
  // Cak Ed, 14 Des 2026: on Ed Send and Ed Shop the Biaya jumlah order and the Charge ukuran/berat are never added together: only the larger one is billed.
  const sendShopQuantityLines: QuoteLine[] = [];
  for (const part of boncengan ? [] : parts) {
    const tiers = input.parts?.length ? (rules.partTiers?.[part.service_code] ?? []) : rules.quantityTiers;
    const suffix = mixed ? ' — ' + part.service_name : '';
    // Biaya jumlah order: tingkatan per layanan berdasar order_count, rasio dikali ongkir dibulatkan ke atas kelipatan Rp1.000.
    const orderTiers = tiers.filter((row) => (row.kind ?? 'ORDER') === 'ORDER');
    const inTierRange = (row: QuantityTier) => part.order_count >= row.minQty && (row.maxQty === null || part.order_count <= row.maxQty);
    const tier = orderTiers.find((row) => Boolean(row.unit) && row.unit === part.order_unit && inTierRange(row)) ?? orderTiers.find((row) => !row.unit && inTierRange(row));
    if (tier && tier.ratioPercent > 0 && part.order_count > 0) {
      // Rasio × ongkir, rounded up to the next Rp1.000 (Owner, 6 Okt 2026): 2.100 becomes 3.000.
      const amount = Math.max(MIN_START_CHARGE, ceilToThousand(chargeBase * (tier.ratioPercent / 100)));
      if (amount > 0) {
        quantityChargeAmount += amount;
        const line: QuoteLine = { kind: 'ADDITIONAL_CHARGE', code: 'QUANTITY_CHARGE', label: 'Biaya jumlah order' + suffix + (mixed ? ' (' + part.order_count + ')' : ''), amount };
        lines.push(line);
        if (SIZE_VS_QUANTITY_SERVICES.has(part.service_code)) sendShopQuantityLines.push(line);
      }
    }
    // Biaya jumlah item: Rp per item mulai item ke-minQty, mis. mulai item ke-6 Rp1.000, 8 item = 3 x Rp1.000.
    const itemCount = Math.max(0, Math.round(part.item_count ?? 0));
    const itemTier = tiers.filter((row) => row.kind === 'ITEM' && (row.amountPerItem ?? 0) > 0 && itemCount >= row.minQty).sort((left, right) => right.minQty - left.minQty)[0];
    const itemAmount = itemTier ? (itemCount - itemTier.minQty + 1) * (itemTier.amountPerItem ?? 0) : 0;
    if (itemAmount > 0) { itemChargeAmount += itemAmount; lines.push({ kind: 'ADDITIONAL_CHARGE', code: 'ITEM_COUNT_CHARGE', label: 'Biaya jumlah item' + suffix + ' (' + itemCount + ' item)', amount: itemAmount }); }
  }

  const parkingAmount = Math.max(0, Math.round(input.parking_amount ?? 0));
  if (parkingAmount > 0) lines.push({ kind: 'ADDITIONAL_CHARGE', code: 'PARKING', label: 'Parkir', amount: parkingAmount });

  let itemSizeAmount = input.item_size_parts?.length
    ? input.item_size_parts.reduce((sum, part) => sum + effectiveSizeCharge(part, chargeBase), 0)
    : Math.max(0, input.item_size_charge ?? 0);
  // Send/Shop: keep only the larger of Biaya jumlah order and Charge ukuran/berat (a tie keeps the jumlah order charge).
  const sendShopQuantityAmount = sendShopQuantityLines.reduce((sum, line) => sum + line.amount, 0);
  if (itemSizeAmount > 0 && sendShopQuantityAmount > 0) {
    if (itemSizeAmount > sendShopQuantityAmount) {
      for (const line of sendShopQuantityLines) lines.splice(lines.indexOf(line), 1);
      quantityChargeAmount -= sendShopQuantityAmount;
    } else {
      itemSizeAmount = 0;
    }
  }
  if (itemSizeAmount > 0) lines.push({ kind: 'ADDITIONAL_CHARGE', code: 'ITEM_SIZE', label: input.item_size_label ?? 'Charge ukuran/berat barang', amount: itemSizeAmount });

  const outletChangeAmount = outletChangeCharge(input.outlet_change_count ?? 0);
  if (outletChangeAmount > 0) lines.push({ kind: 'ADDITIONAL_CHARGE', code: 'OUTLET_CHANGE', label: 'Biaya ganti outlet (' + (input.outlet_change_count ?? 0) + 'x, 2 pertama gratis)', amount: outletChangeAmount });

  const additionalCharge = applied.reduce((sum, item) => sum + item.amount, 0) + quantityChargeAmount + itemChargeAmount + itemSizeAmount + parkingAmount + outletChangeAmount;
  // Commission is taken from the ongkir plus every biaya tambahan, but never from parking (Owner decision, 4 Okt 2026).
  // Tarik/Setor handled by Admin: the Biaya Admin is Cak Ed's alone, so it is outside the driver's setoran and omset.
  const companyFee = input.company_admin_fee ? applied.filter((item) => item.code === 'CASH_ADMIN').reduce((sum, item) => sum + item.amount, 0) : 0;
  const commissionBase = deliveryFee + additionalCharge - parkingAmount - companyFee;
  const commissionAmount = Math.round(commissionBase * (rules.commission.percent / 100));
  return {
    deliveryFee, additionalCharge, parkingAmount, lines, commissionPercent: rules.commission.percent, commissionAmount,
    snapshot: {
      service: { id: rules.service.id, code: rules.service.code, fare_ratio: rules.service.fareRatio, minimum_fare: rules.service.minimumFare, same_direction_surcharge: rules.service.sameDirectionSurcharge },
      inputs: input,
      rates: {
        destination: destination.selected ? { id: destination.selected.id, region: destination.selected.regionName, tariff_type: destination.selected.tariffType, amount: destination.selected.amount } : null,
        origin: origin.selected ? { id: origin.selected.id, region: origin.selected.regionName, tariff_type: origin.selected.tariffType, amount: origin.selected.amount } : null,
      },
      base_amount: base, delivery_fee: deliveryFee, charges: applied, ...(companyFee > 0 ? { company_fee: companyFee } : {}),
      commission: { rule_id: rules.commission.ruleId, percent: rules.commission.percent, amount: commissionAmount },
    },
  };
}
