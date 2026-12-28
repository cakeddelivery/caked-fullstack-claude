import type { RainPhotoInfo } from './rain.js';

// Pickup places and the one-step-at-a-time progress chain: pure helpers split out of service.ts (12 Nov 2026), unchanged.
export const TERMINAL = ['COMPLETED', 'CANCELLED', 'FAILED'] as const;
/** Contract §13.1: the driver moves an order one step at a time, and only forward. */
export const NEXT_PROGRESS: Record<string, string | undefined> = {
  ACCEPTED: 'GOING_TO_PICKUP', ASSIGNED: 'GOING_TO_PICKUP', GOING_TO_PICKUP: 'ARRIVED_PICKUP', ARRIVED_PICKUP: 'PICKED_UP', PICKED_UP: 'GOING_TO_CUSTOMER', GOING_TO_CUSTOMER: 'ARRIVED_CUSTOMER', ARRIVED_CUSTOMER: 'COMPLETED',
};

/** One progress press. `metadata.pressed_at` is when a step saved without signal was really pressed; `at` is when the server got it. */
export type Press = { step: string | null; at: Date | string; metadata?: unknown };
export const pressTime = (press: Press): number => new Date((press.metadata as { pressed_at?: string } | null | undefined)?.pressed_at ?? press.at).getTime();

/**
 * Minutes waited at every pickup place (Cak Ed, 28 Des 2026): each Tiba with the Pesanan Diambil that follows it, so the wait at an
 * earlier outlet is not replaced by the next one. A Tiba not picked up yet is measured until `now`. `presses` are oldest first.
 */
export function waitingSegments(presses: readonly Press[], now: Date): number[] {
  const minutes = (from: number, to: number) => Math.max(0, Math.floor((to - from) / 60_000));
  const segments: number[] = [];
  let arrived: number | null = null;
  for (const press of presses) {
    if (press.step === 'ARRIVED_PICKUP') arrived = pressTime(press);
    else if (press.step === 'PICKED_UP' && arrived !== null) { segments.push(minutes(arrived, pressTime(press))); arrived = null; }
  }
  if (arrived !== null) segments.push(minutes(arrived, now.getTime()));
  return segments;
}

/** Label of one pickup place: its outlet name and address together (Owner, 6 Okt 2026). */
export function stopLabel(outletName: string | null | undefined, address: string): string { return outletName ? outletName + ' - ' + address : address; }

/** Outlet names only (e.g. "KFC"), null where the place has no name (Owner, 6 Okt 2026). */
export function pickupNames(pickup: PickupSnapshot): (string | null)[] {
  const first = pickup as { outlet_name?: string | null } | null | undefined;
  return [first?.outlet_name ?? null, ...(pickup?.additional ?? []).map((place) => place.outlet_name ?? null)];
}

/** Labels of every pickup place in order: the order's own pickup first, then the extra outlets. */
export function pickupLabels(pickup: PickupSnapshot): string[] {
  const first = pickup as { outlet_name?: string | null; address?: string } | null | undefined;
  return [stopLabel(first?.outlet_name ?? null, first?.address ?? ''), ...(pickup?.additional ?? []).map((place) => stopLabel(place.outlet_name ?? null, place.address ?? ''))];
}

/** The pickup snapshot fields the progress and charge rules read (Owner, 6 Okt 2026). */
export type PickupSnapshot = { service_code?: string | null; outlet_name?: string | null; address?: string; quantity?: number; additional?: { service_code?: string | null; outlet_name?: string | null; address?: string; stop_amount?: number; parking_amount?: number; quantity?: number }[]; parking_amount?: number; picked_stops?: number; goods?: { count: number; unit: string }; goods_total?: { weight_kg: number; volumetric_kg: number; longest_side_cm: number; incomplete: boolean }; goods_size?: { name: string; quantity: number; length_cm: number | null; width_cm: number | null; height_cm: number | null; weight_gram: number | null }[] } | null | undefined;

/** Pickups on the order: its own place plus every extra outlet. */
export function pickupStops(pickup: PickupSnapshot): number { return 1 + (pickup?.additional?.length ?? 0); }

/** How many outlets are picked up so far. Orders picked up before per-outlet progress existed have no count and count as done. */
export function pickedStops(order: { pickupSnapshot: unknown }): number {
  const pickup = order.pickupSnapshot as PickupSnapshot;
  return pickup?.picked_stops ?? pickupStops(pickup);
}

/** After each pickup the driver goes to the next outlet until all are picked up, then to the customer (Owner, 6 Okt 2026). */
export function nextProgressFor(order: { status: string; pickupSnapshot: unknown; pricingSnapshot?: unknown }): string | undefined {
  // Bike and Car: order diterima, menuju alamat jemput, tiba di alamat jemput, menuju alamat tujuan, selesai.
  const code = (order.pricingSnapshot as { service?: { code?: string } } | null | undefined)?.service?.code;
  if (code === 'ED_BIKE' || code === 'ED_CAR') {
    if (order.status === 'ARRIVED_PICKUP') return 'GOING_TO_CUSTOMER';
    if (order.status === 'GOING_TO_CUSTOMER') return 'COMPLETED';
  }
  // Ed-Random: order diterima, menuju lokasi bantuan, tiba di lokasi, mulai mengerjakan (PICKED_UP), selesai.
  if ((code === 'ED_RANDOM' || code === 'ED_CASH') && order.status === 'PICKED_UP') return 'COMPLETED';
  if (order.status === 'PICKED_UP') return pickedStops(order) < pickupStops(order.pickupSnapshot as PickupSnapshot) ? 'GOING_TO_PICKUP' : NEXT_PROGRESS.PICKED_UP;
  return NEXT_PROGRESS[order.status];
}

/** Pembelian and the charge card stay open from the first pickup until the order completes. */
export function chargesOpen(order: { status: string; pickupSnapshot: unknown }): boolean {
  if (['PICKED_UP', 'GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER'].includes(order.status)) return true;
  const started = (order.pickupSnapshot as PickupSnapshot)?.picked_stops ?? 0;
  return started > 0 && ['GOING_TO_PICKUP', 'ARRIVED_PICKUP'].includes(order.status);
}

/** Which service a place may have besides the order's own (Owner, 1 Nov 2026): Ed Food, Ed Shop and Ed Send orders can add a place of any of the three. */
export const placeServiceAllowed = (orderService: string, placeService: string | null | undefined): boolean =>
  !placeService || placeService === orderService || (['ED_FOOD', 'ED_SHOP', 'ED_SEND'].includes(orderService) && ['ED_FOOD', 'ED_SHOP', 'ED_SEND'].includes(placeService));
export type PickupPlace = { service_code?: 'ED_FOOD' | 'ED_SHOP' | 'ED_SEND' | undefined; outlet_name?: string | undefined; address: string; region_name?: string | undefined; over_25m?: boolean | undefined; latitude?: number | undefined; longitude?: number | undefined; accuracy_m?: number | undefined };
export type PickupDetails = { order_count?: number | undefined; item_count?: number | undefined; rain?: boolean | undefined; round_trip?: boolean | undefined; parking_amount?: number | undefined; parking_by_place?: number[] | undefined; order_unit?: string | undefined; goods?: { count: number; unit: string } | undefined; purchases_replace?: boolean | undefined; item_description?: string | undefined; rain_photo?: string | undefined; rain_photo_info?: RainPhotoInfo | undefined; item_check?: { photo: string; size_class: string; length_cm: number; width_cm: number; height_cm: number; weight_kg: number } | undefined; purchases?: { name: string; amount: number; quantity?: number | undefined; unit?: string | undefined; service_code?: 'ED_FOOD' | 'ED_SHOP' | 'ED_SEND' | undefined; place_index?: number | undefined }[] | undefined };

/** Outlet Menyusul (Cak Ed, 29 Nov 2026): the customer left the outlet to the driver. The place carries `outlet_pending` until Tetapkan Outlet. */
export const OUTLET_PENDING_ADDRESS = 'Outlet belum ditentukan';
/** An ongkir that rises by more than this when the outlet is set waits for Admin OPS (Cak Ed: Rp20.000). A lower ongkir applies at once. */
export const OUTLET_PRICE_LIMIT = 20_000;
/** Searching longer than this alerts Admin OPS, HRD and Owner as an anomaly (Cak Ed: 60 menit). */
export const OUTLET_SEARCH_LIMIT_MINUTES = 60;
/** The driver must stand within this distance of an outlet that has a point in the master (plus the phone's accuracy, at most as much again). */
export const OUTLET_SET_RADIUS_METERS = 100;
export type OutletSearchState = { outlet_pending?: boolean; search_region?: string | null; search_started_at?: string | null; outlet_approval?: { status: 'PENDING' | 'APPROVED' | 'REJECTED'; delta: number; at: string } | null };
export const outletPending = (pickup: unknown): boolean => Boolean((pickup as OutletSearchState | null | undefined)?.outlet_pending);
export const outletAwaitingApproval = (pickup: unknown): boolean => (pickup as OutletSearchState | null | undefined)?.outlet_approval?.status === 'PENDING';
