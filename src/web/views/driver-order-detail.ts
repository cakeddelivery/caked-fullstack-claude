import { routeQuery } from '../ui/router.js';
import type { AppContext } from '../session.js';
import { liveRefresh } from '../ui/realtime.js';
import { ApiError, get, getObjectUrl, post } from '../ui/api.js';
import { cachedUnder, getCached } from '../ui/offline-cache.js';
import { effectiveNext } from '../ui/offline-logic.js';
import { cameraField } from '../ui/camera-field.js';
import { backHead, badge, button, capitalizeWords, card, confirmDialog, errorState, field, keyValues, openDialog, quickChips, skeleton, toast, withBusy } from '../ui/components.js';
import { h, mount, type Child } from '../ui/dom.js';
import { celebrate } from '../ui/motion.js';
import { authImage } from '../ui/files.js';
import { dateTime, lineLabel, rupiah } from '../ui/format.js';
import { icon } from '../ui/icons.js';
import { downloadInvoiceImage } from '../ui/invoice-image.js';
import { enqueue, forOrder, StorageUnavailableError, subscribe as subscribeOfflineQueue, type QueuedKind } from '../ui/offline-queue.js';
import { readPosition, type Position } from './attendance-dialog.js';
import { DRIVER_MERCHANT_QUICK_REPLIES, DRIVER_QUICK_REPLIES } from './chat-rules.js';
import { chatDayGroups, type ChatMessage } from './chat-ui.js';
import { extraDestinationRows, extraPlaceRows, itemCheckCards, pickupWord, stopLabel, type ExtraDestination, type ExtraPlace, type ItemCheckView } from './order-extras.js';
import { routePlanCard, type RoutePlanView } from './route-plan-card.js';
import { openPickupDialog, switchRow, type PickupDetails, type StoredPurchase } from './pickup-dialog.js';
import { suggestField } from './driver-order-form.js';
import { openSetOutletDialog, searchMinutesLeft } from './driver-outlet-set.js';
import { attachRegionCombobox } from '../ui/region-combobox.js';
import { pickRegionOnMap } from '../ui/region-quick.js';
import { attachRegionSuggestion } from '../ui/region-suggest-ui.js';
import { type SizeTier } from './item-check-dialog.js';
import { addressSuggestions } from '../ui/address-suggest.js';
import { attachSearchSelect } from '../ui/search-select.js';
import { type Family, canAddPlace, PAYMENT_LABEL, PAYMENT_STATUS_LABEL, STATUS_ICON, nextActionLabel, stepsOfFamily, statusLabel, statusTone, stopWord } from './order-meta.js';
import { copyLink, whatsappUrl } from './order-share.js';

type Detail = {
  correction?: { at: string; reason?: string; total_difference?: number; commission_difference?: number; before?: { total_amount: number }; after?: { total_amount: number }; confirmed_at: string | null } | null;
  outlet_changes?: number; outlet_change_free?: number; outlet_change_fee?: number; outlet_change_charge?: number; cancel_fee_two_places?: number; cancel_requested_at?: string | null; cancel_stage?: 'FREE' | 'TRANSIT' | 'AT_PICKUP'; cancel_no_lamkot?: boolean; cancel_regions?: string[]; progress_wait_seconds?: number;
  customer_rating?: { score: number; review: string | null } | null;
  id: string; order_code: string; status: string; state_version: number; next_progress: string | null; customer_name: string; customer_whatsapp: string; service_family: Family | null;
  pickup: { outlet_pending?: boolean; search_region?: string | null; search_started_at?: string | null; outlet_approval?: { status: 'PENDING' | 'APPROVED' | 'REJECTED'; delta: number; at: string } | null; goods?: { count: number; unit: string }; goods_total?: { weight_kg: number; volumetric_kg: number; longest_side_cm: number; incomplete: boolean }; goods_size?: { name: string; quantity: number; length_cm: number | null; width_cm: number | null; height_cm: number | null; weight_gram: number | null }[]; address: string; outlet_name?: string | null; region_name: string | null; notes: string | null; parking_amount?: number; picked_stops?: number; service_code?: string | null; additional?: (ExtraPlace & { parking_amount?: number; service_code?: string | null })[] }; item_check?: ItemCheckView | null; item_checks?: ItemCheckView[]; destination: { address: string; region_name: string | null; notes: string | null; additional?: ExtraDestination[] };
  region_check_exempt?: boolean;
  region_checks?: Partial<Record<'ASAL' | 'TUJUAN', { result: 'SESUAI' | 'BERBEDA' | 'TIDAK_DI_PETA' | 'BELUM'; found: string[]; at: string }>>;
  service_code?: string | null; item_description: string | null; notes: string | null; scheduled_pickup_at?: string | null; payment_method: string; payment_status: string; delivery_fee_payer: 'SENDER' | 'RECIPIENT' | null; delivery_fee: number; additional_charge: number; reward_discount: number; promo_discount?: number; store_payable?: number | null; total_amount: number;
  commission_percent: number; commission_amount: number; cancellation_reason: string | null; cancellation_fee: number; invoice: { number: string; status: string } | null; invoice_issued_at: string | null;
  customer_location: { latitude: number; longitude: number; shared_at: string } | null;
  lines: { kind: string; label: string; amount: number }[]; events: { id: string; to_status: string | null; from_status?: string | null; event_type: string; occurred_at: string; metadata: { note?: string | null; reason_code?: string | null; fee_amount?: number } }[];
  payment: { proof_file_id: string | null; claim_status: string } | null; unread_messages: number; has_merchant?: boolean; unread_merchant_messages?: number;
  boncengan?: { driver_id: string; main_percent: number } | null; boncengan_driver?: { name: string; code: string } | null;
  boncengan_split?: { main_percent: number; main: { gross: number; commission: number; net: number; promo?: number }; partner: { gross: number; commission: number; net: number; promo?: number } } | null;
  route_plan?: RoutePlanView | null;
  my_role?: 'MAIN' | 'BONCENGAN'; partner_share?: { percent: number; delivery_fee: number; commission_amount: number };
  purchases?: StoredPurchase[]; fixed_items?: { name: string; quantity: number; amount: number }[]; charge_flags?: { rain: boolean; round_trip: boolean; parking_amount: number }; rain_request?: { status: 'PENDING' | 'REVIEWED'; requested_at: string } | null; rain_identified?: { available: boolean; raining: boolean; mm: number | null; mm_per_hour: number | null; at: string } | null; pickup_stops?: { picked: number; total: number; labels?: string[]; names?: (string | null)[] };
};
type Reason = { code: string; label: string; fee_percent: number };
const SERVICE_LABEL: Record<string, string> = { ED_FOOD: 'Layanan Ed Food', ED_SHOP: 'Layanan Ed Shop', ED_SEND: 'Layanan Ed Send', ED_BIKE: 'Layanan Ed Bike', ED_CAR: 'Layanan Ed Car', ED_RANDOM: 'Layanan Ed-Random' };
type Message = ChatMessage;

/** PICKED_UP and COMPLETED are the only steps that ever show a dialog (they collect an evidence photo); everything else auto-advances on tap. RIDE orders have nothing to photograph at pickup, so PICKED_UP auto-advances for them too. */
function needsPhotoDialog(next: string, family: Family | null): boolean {
  if (next === 'COMPLETED') return true;
  if (next === 'PICKED_UP') return family !== 'RIDE' && family !== 'TASK';
  return false;
}

function pickupPhotoLabel(family: Family | null): string {
  return family === 'MARKETPLACE' ? 'Foto Nota' : 'Foto Bukti Pengambilan';
}

/** GPS is supporting evidence only (AGENTS.md §5.4): never block a progress step waiting for it. */
async function tryPosition(): Promise<Position | null> {
  return Promise.race([readPosition().catch(() => null), new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 2500))]);
}

/** Himbauan progress (Cak Ed, 22 Nov 2026), shown under the step button and when a step comes too soon. */
const PROGRESS_APPEAL = 'Sesuaikan Progress Dengan Kondisi Lapangan.';
/** Services a place added to an open order can be (Owner, 1 Nov 2026: Food, Shop and Send mix on one order). */
const ADD_PLACE_SERVICES = [{ value: 'ED_FOOD', label: 'Ed Food' }, { value: 'ED_SHOP', label: 'Ed Shop' }, { value: 'ED_SEND', label: 'Ed Send' }];

export function renderDriverOrderDetail(host: HTMLElement, app: AppContext, orderId: string, navigate: (path: string) => void): void {
  // The bottom nav has no place here — this page's own back button and (when chatting) the message input are the
  // only navigation the driver needs; the shell (driver.ts) listens for this on its persistent router container.
  host.dispatchEvent(new CustomEvent('ce:nav-visibility', { bubbles: true, detail: { visible: false } }));
  mount(host, h('div', { class: 'ce-stack' }, skeleton(5)));
  let reasons: Reason[] = [];
  let currentOrder: Detail | null = null;
  let hadQueuedProgress = false;
  /** performance.now() from which the next progress step may be sent (jeda antar progress, Cak Ed 22 Nov 2026). The length is never shown. */
  let progressReadyAt = 0;
  /** True while the order on screen is the copy stored on this phone because there is no usable signal. */
  let shownFromCache = false;
  void load();

  // Offline progress/photo queue (AC-DRV-007): once this order's queued step disappears (a successful reconnect
  // flush), re-fetch the real server state; while it is still pending or has become a conflict, just repaint the
  // badge in place — no need to hit the network for that.
  const unsubscribeQueue = subscribeOfflineQueue(() => {
    if (!host.isConnected) { unsubscribeQueue(); return; }
    if (!currentOrder) return;
    const stillQueued = forOrder(currentOrder.id).length > 0;
    if (hadQueuedProgress && !stillQueued) void load();
    else draw(currentOrder);
  });

  async function load(): Promise<void> {
    try {
      const [{ data, fromCache }, form] = await Promise.all([getCached<Detail>('driver/orders/' + orderId), getCached<{ cancel_reasons: Reason[] }>('driver/order-form').catch(() => null)]);
      reasons = form?.data.cancel_reasons ?? [];
      shownFromCache = fromCache;
      progressReadyAt = fromCache ? 0 : performance.now() + (data.progress_wait_seconds ?? 0) * 1000;
      // A tapped "customer message" notification arrives on #/order/<id>?chat=1: go straight to the conversation (once).
      if (!chatDeepLinkDone && routeQuery('chat') === '1') { chatDeepLinkDone = true; renderChatPage(data); return; }
      if (!chatDeepLinkDone && routeQuery('chat') === 'merchant' && data.has_merchant) { chatDeepLinkDone = true; renderChatPage(data, 'MERCHANT'); return; }
      draw(data);
    } catch (error) { mount(host, errorState(error instanceof Error ? error.message : 'Order Tidak Dapat Dimuat.', () => renderDriverOrderDetail(host, app, orderId, navigate)), button('Kembali', { onClick: () => navigate('/riwayat') })); }
  }

  /** Progress path for this order, used both to submit and to look this order up in the offline queue. */
  const progressPath = (order: Detail) => 'driver/orders/' + order.id + '/progress';

  /**
   * Sends one change now, or keeps it on the phone when there is no usable signal (offline or too weak to answer). The same
   * idempotency key is used for the attempt and for the saved copy, so a request that reached the server after all is never
   * done twice. Returns 'sent', or 'queued' once the phone has really written it; a full phone is reported, never hidden.
   */
  async function sendOrKeep(order: Detail, kind: QueuedKind, path: string, body: unknown, label: string, options: { refreshVersion?: boolean } = {}): Promise<'sent' | 'queued' | 'failed'> {
    const idempotencyKey = crypto.randomUUID();
    const keep = async (): Promise<'queued' | 'failed'> => {
      try {
        // A progress step kept on the phone carries `queued`: the server then skips the jeda rule, since the steps are sent back to back.
        await enqueue(kind, 'POST', path, kind === 'driver-progress' ? { ...(body as Record<string, unknown>), queued: true } : body, label, { idempotencyKey, ...options });
        toast('Tidak Ada Sinyal. Tersimpan Di HP Dan Terkirim Otomatis Saat Online.', 'info');
        draw(order);
        return 'queued';
      } catch (error) {
        if (error instanceof StorageUnavailableError) { toast('Belum Tersimpan: ' + error.message + ' Kosongkan Ruang Di HP Lalu Coba Lagi.', 'error'); return 'failed'; }
        throw error;
      }
    };
    if (!navigator.onLine) return keep();
    try {
      await post(path, body, { idempotencyKey, timeoutMs: 30_000 });
      return 'sent';
    } catch (error) {
      if (error instanceof ApiError && (error.code === 'NETWORK' || error.code === 'TIMEOUT')) return keep();
      throw error;
    }
  }

  /** Steps of this order: Ride skips the pickup photo steps. */
  const stepsOf = (order: Detail): readonly string[] => stepsOfFamily(order.service_family);
  /** An order with several pickup places repeats the pickup steps, so its next step cannot be worked out from the plain list: one step waits at a time. */
  const multiPlace = (order: Detail): boolean => (order.pickup_stops?.total ?? 1) > 1;
  const waitingProgress = (order: Detail) => forOrder(order.id).filter((item) => item.kind === 'driver-progress');
  /** What the driver can do next: after steps saved offline, the step that follows the last of them. */
  function nextStep(order: Detail): string | null {
    if (forOrder(order.id).some((item) => item.kind === 'driver-order-cancel')) return null;
    const waiting = waitingProgress(order);
    if (!waiting.length) return order.next_progress;
    if (multiPlace(order)) return null;
    return effectiveNext(stepsOf(order), order.next_progress, (waiting[waiting.length - 1]!.body as { progress_type: string }).progress_type);
  }

  // ---- Validasi Region (Cak Ed, 30 Nov 2026): the server checks that the driver stands in the order's region --------------------------
  // The card button checks on demand; a progress step checks again with its own GPS read. A different region refuses the step, while no
  // GPS, a queued (offline) step or a point outside the map lets it through as Belum Divalidasi, so a driver is never stuck.
  type Target = 'ASAL' | 'TUJUAN';
  type ServerCheck = { target: Target; result: 'SESUAI' | 'BERBEDA' | 'TIDAK_DI_PETA' | 'BELUM'; order_regions: string[]; found: string[]; at: string };
  // Ed-Random has one place only (Lokasi Bantuan): no Asal and Tujuan (Cak Ed, 14 Des 2026).
  let randomPlace = false;
  const targetOf = (order: Detail): Target => (order.service_code === 'ED_RANDOM' ? 'ASAL' : ['PICKED_UP', 'GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER'].includes(order.status) ? 'TUJUAN' : 'ASAL');
  const wordOf = (target: Target): string => (randomPlace ? 'Lokasi Bantuan' : target === 'ASAL' ? 'Asal' : 'Tujuan');
  const regionOf = (order: Detail, target: Target): string => (target === 'ASAL' ? order.pickup.region_name : order.destination.region_name) ?? '';
  const checkText = (check: ServerCheck): string => check.result === 'SESUAI' ? 'Region ' + wordOf(check.target) + ' Sesuai: ' + check.found.join(' / ')
    : check.result === 'TIDAK_DI_PETA' ? 'Lokasi Ini Belum Ada Di Peta Region. Tetap Tercatat.' : 'Region ' + wordOf(check.target) + ' Belum Divalidasi.';
  /**
   * Region berbeda (Cak Ed, 30 Nov 2026): not a block. The driver picks which region this place really is: the order's region, or the
   * region the position reads as. The step then carries on and the choice is kept for Admin. Without `carryOn` it only informs.
   */
  function regionBlocked(order: Detail, target: Target, orderRegions: string[], found: string[], carryOn?: (choice: string, point?: { latitude: number; longitude: number }) => Promise<void>): void {
    const word = wordOf(target);
    const own = orderRegions.length ? orderRegions : [regionOf(order, target)].filter(Boolean);
    const options = [...own.map((name) => ({ name, note: 'Region Order' })), ...found.filter((name) => !own.includes(name)).map((name) => ({ name, note: 'Terbaca Dari Posisi Anda' }))];
    const choices = carryOn ? options.map((option) => button(h('span', { class: 'ce-stack' }, h('strong', null, option.name), h('small', null, option.note)), {
      variant: 'secondary', full: true, onClick: () => { dialog.close(); void carryOn(option.name); } })) : [];
    const dialog = openDialog({ title: 'Region ' + word + ' Berbeda', variant: 'sheet', guard: false, body: [
      h('div', { class: 'ce-inline-notice ce-tone-warning', role: 'status' }, 'Posisi Anda Terbaca Di Region Lain.'),
      carryOn ? h('p', null, 'Pilih Region Yang Benar Untuk Lokasi ' + word + ' Ini:') : keyValues([['Region Order', own.join(' / ') || '—'], ['Posisi Anda', found.join(' / ') || '—']]),
      ...choices,
      carryOn ? button('Pilih Di Peta', { variant: 'ghost', icon: 'route', full: true, onClick: () => {
        dialog.close();
        void pickRegionOnMap('Region ' + word + ' Di Peta').then((picked) => { if (picked) void carryOn(picked.region, picked.point); });
      } }) : null,
      h('small', { class: 'ce-hint' }, carryOn ? 'Progress Lanjut Setelah Anda Memilih. Bila Memilih Region Posisi, Region Order Diganti Dan Ongkir Dihitung Ulang Otomatis.' : 'Saat Menekan Progress, Anda Akan Diminta Memilih Region Yang Benar.'),
    ], footer: [button(carryOn ? 'Batal' : 'Tutup', { variant: 'ghost', full: true, onClick: () => dialog.close() })] });
  }
  async function validateNow(order: Detail, target: Target): Promise<void> {
    const position = await readPosition().catch(() => null);
    if (!position) { toast('Lokasi Belum Bisa Dibaca. Aktifkan GPS Lalu Coba Lagi.', 'error'); return; }
    const { data: check } = await post<ServerCheck>('driver/orders/' + order.id + '/region-check', { latitude: position.latitude, longitude: position.longitude, accuracy_m: position.accuracy_m });
    await load();
    if (check.result === 'BERBEDA') regionBlocked(order, target, check.order_regions, check.found); else toast(checkText(check), check.result === 'SESUAI' ? 'success' : 'info');
  }
  function validationCard(order: Detail): HTMLElement | null {
    // Akun Uji Coba (Owner, Admin OPS, HRD testing from the office): no region is validated, so the card stays away.
    if (order.region_check_exempt) return null;
    randomPlace = order.service_code === 'ED_RANDOM';
    if (!['ACCEPTED', 'GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'PICKED_UP', 'GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER'].includes(order.status)) return null;
    const target = targetOf(order);
    const saved = order.region_checks ?? {};
    const row = (which: Target) => {
      const check = saved[which];
      const result = check?.result ?? 'BELUM';
      const tone = result === 'SESUAI' ? 'success' : result === 'BERBEDA' ? 'danger' : 'neutral';
      const label = result === 'SESUAI' ? 'Sesuai' : result === 'BERBEDA' ? 'Berbeda' : result === 'TIDAK_DI_PETA' ? 'Tidak Di Peta' : 'Belum Divalidasi';
      return h('div', { class: 'ce-row-between' }, h('span', null, h('small', { class: 'ce-hint' }, wordOf(which)), h('br', null), h('strong', null, regionOf(order, which) || '—')), badge(label, tone as never));
    };
    const done = saved[target]?.result === 'SESUAI';
    const go = button('Validasi Region ' + wordOf(target), { icon: 'pin', variant: done ? 'secondary' : 'primary', full: true, onClick: () => { void withBusy(go, () => validateNow(order, target)); } });
    return card('Validasi Region', [row('ASAL'), ...(randomPlace ? [] : [row('TUJUAN')]), h('small', { class: 'ce-hint ce-desc-hide' }, 'Tekan Saat Sudah Di Lokasi ' + wordOf(target) + '. Bila Lupa, Region Ikut Divalidasi Saat Menekan Progress. Region Berbeda Perlu Konfirmasi Anda.'), go]);
  }

  async function submitProgress(order: Detail, next: string, photo = '', details?: PickupDetails, regionChoice = '', regionPoint?: { latitude: number; longitude: number }): Promise<void> {
    const position = await tryPosition();
    const body = {
      progress_type: next, expected_version: order.state_version,
      ...(position ? { latitude: position.latitude, longitude: position.longitude, accuracy_m: position.accuracy_m } : {}), ...(photo ? { evidence_photo: photo } : {}),
      ...(details ? { pickup_details: details } : {}), ...(regionChoice ? { region_choice: regionChoice } : {}), ...(regionChoice && regionPoint ? { region_point: { latitude: regionPoint.latitude, longitude: regionPoint.longitude } } : {}),
    };
    // A step behind another waiting step of this order asks the server for the then-current version just before it is sent.
    const label = order.order_code + ' — ' + nextActionLabel(next, order.service_family, order.service_code);
    let result: 'sent' | 'queued' | 'failed';
    try {
      try {
        result = await sendOrKeep(order, 'driver-progress', progressPath(order), body, label, { refreshVersion: waitingProgress(order).length > 0 });
      } catch (error) {
        // The screen was older than the order (an invoice, payment or admin change in between, Cak Ed 22 Nov 2026): read the order again
        // and send the same step once more with the fresh version, so the driver never has to reload by hand.
        if (!(error instanceof ApiError) || error.code !== 'ORDER_VERSION_CONFLICT') throw error;
        const { data: fresh } = await get<Detail>('driver/orders/' + order.id);
        if (fresh.next_progress !== next) { toast('Order Sudah Diperbarui. Periksa Tahap Berikutnya.', 'info'); await load(); return; }
        result = await sendOrKeep(fresh, 'driver-progress', progressPath(fresh), { ...body, expected_version: fresh.state_version }, label);
      }
    } catch (error) {
      // The GPS read with the step lies in another region than the place reached (anti Tiba before arriving, Cak Ed 30 Nov 2026).
      if (!(error instanceof ApiError) || error.code !== 'REGION_MISMATCH') throw error;
      const info = (error.details ?? {}) as { target?: Target; order_regions?: string[]; found?: string[] };
      const target = info.target ?? (next === 'ARRIVED_PICKUP' || next === 'PICKED_UP' ? 'ASAL' : 'TUJUAN');
      regionBlocked(order, target, info.order_regions ?? [], info.found ?? [], (choice, point) => submitProgress(order, next, photo, details, choice, point));
      return;
    }
    if (result !== 'sent') return;
    toast(next === 'COMPLETED' ? 'Pesanan Selesai. Invoice Difinalisasi.' : 'Progress Diperbarui.', 'success');
    if (next === 'COMPLETED') celebrate();
    await load();
  }

  /** Pembelian and the charge card can change from Pesanan Diambil until the order completes (Owner, 6 Okt 2026). */
  const CHARGE_EDITABLE_STATUSES = ['PICKED_UP', 'GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER'];
  function chargesEditable(order: Detail): boolean {
    const started = (order.pickup_stops?.picked ?? 0) > 0 && ['GOING_TO_PICKUP', 'ARRIVED_PICKUP'].includes(order.status);
    return (CHARGE_EDITABLE_STATUSES.includes(order.status) || started) && order.invoice?.status !== 'FINAL';
  }

  /** Saves a change to the pickup charges on an order that is already picked up. The server re-prices it. */
  async function saveCharges(order: Detail, details: PickupDetails): Promise<void> {
    const result = await sendOrKeep(order, 'driver-pickup-details', 'driver/orders/' + order.id + '/pickup-details', details, order.order_code + ' — Rincian Charge');
    if (result !== 'sent') return;
    toast('Rincian Charge Diperbarui.', 'success');
    await load();
  }

  /** Pesanan diambil opens the nota popup (mode 'pickup'); Ubah pembelian reuses it after pickup without a new nota (mode 'edit'). */
  async function openPickupFlow(order: Detail, mode: 'pickup' | 'edit' = 'pickup'): Promise<void> {
    const context = await getCached<{ item_size_tiers: SizeTier[]; units: { service_family: Family; name: string }[] }>('driver/order-form').then(({ data }) => data).catch(() => ({ item_size_tiers: [] as SizeTier[], units: [] as { service_family: Family; name: string }[] }));
    // Every satuan goes to the popup; each place lists only its own service's satuan (Owner, 2 Nov 2026). Filtering by the order's
    // family here left Food/Shop orders with no satuan at all, so new satuan never showed on an active order.
    openPickupDialog({ order: { ...order, units: context.units, purchases: order.purchases ?? [], fixed_items: order.fixed_items ?? [], picked: order.pickup_stops?.picked ?? 0 }, tiers: context.item_size_tiers, mode,
      onConfirm: (details, photo) => (mode === 'edit' ? saveCharges(order, details) : submitProgress(order, 'PICKED_UP', photo, details)) });
  }

  /** Pembelian card: one block per outlet or shop on the route (a new outlet shows up here as soon as it is added). */
  function purchaseCard(order: Detail): HTMLElement | null {
    const word = pickupWord(order.service_code, order.service_family);
    const parkingOf = (index: number): number => (index === 0 ? order.pickup.parking_amount ?? 0 : order.pickup.additional?.[index - 1]?.parking_amount ?? 0);
    const showPlaces = order.service_family === 'MARKETPLACE' || order.service_code === 'ED_SEND';
    const otherProducts = order.lines.filter((line) => line.kind === 'PRODUCT' && !line.label.startsWith('Pembelian: ') && !line.label.startsWith('Pembayaran Ke Pengirim: '));
    const stored = order.purchases ?? [];
    if (!showPlaces && !otherProducts.length && !stored.length) return null;
    const places = order.pickup_stops?.labels ?? [stopLabel(order.pickup.outlet_name, order.pickup.address), ...(order.pickup.additional ?? []).map((place) => stopLabel(place.outlet_name, place.address))];
    const rows = places.map((placeName, index) => {
      const row = stored.find((item) => item.name === word + ' ' + (index + 1) + ' — ' + placeName);
      return h('div', { class: 'ce-purchase-block' }, h('strong', null, word + ' ' + (index + 1) + ' — ' + placeName),
        row ? h('div', { class: 'ce-purchase-line-read' }, h('span', null, row.service_code === 'ED_SEND' ? 'Total Pembayaran' : row.quantity + ' ' + (row.unit ?? '—')), h('strong', null, rupiah(row.amount)))
          : (order.fixed_items?.length ? null : h('small', { class: 'ce-hint ce-keep' }, 'Belum Diisi.')), parkingOf(index) > 0 ? h('small', { class: 'ce-hint' }, 'Parkir ' + rupiah(parkingOf(index))) : null);
    });
    const total = stored.reduce((sum, row) => sum + row.amount, 0);
    return card('Pembelian', [
      // Nothing noted at the shop yet and the customer already chose the products: those rows below say it all, a "Total Rp0" would contradict them.
      showPlaces ? h('div', { class: 'ce-stack' }, rows, !stored.length && otherProducts.length ? null : h('div', { class: 'ce-row-between' }, h('span', null, 'Total Pembelian'), h('strong', null, rupiah(total)))) : null,
      order.pickup.goods_size?.length ? h('div', { class: 'ce-stack' }, h('small', { class: 'ce-hint' }, 'Ukuran & Berat Barang Dari Merchant (Tidak Perlu Validasi Barang)'),
        order.pickup.goods_total ? keyValues([['Total Berat', String(order.pickup.goods_total.weight_kg).replace('.', ',') + ' kg'], ['Total Volumetrik', String(order.pickup.goods_total.volumetric_kg).replace('.', ',') + ' kg'], ['Sisi Terpanjang', order.pickup.goods_total.longest_side_cm + ' cm']] as const) : null,
        order.pickup.goods_total?.incomplete ? h('small', { class: 'ce-hint' }, 'Sebagian Produk Belum Diisi Ukurannya, Total Hanya Dari Produk Yang Terisi.') : null,
        keyValues(order.pickup.goods_size.map((item) => [item.name + ' × ' + item.quantity, [item.length_cm && item.width_cm && item.height_cm ? item.length_cm + '×' + item.width_cm + '×' + item.height_cm + ' cm' : null, item.weight_gram ? (item.weight_gram >= 1000 ? String(item.weight_gram / 1000).replace('.', ',') + ' kg' : item.weight_gram + ' g') : null].filter(Boolean).join(' · ') || '—'] as const))) : null,
      order.pickup.goods ? keyValues([['Jumlah Barang', order.pickup.goods.count + ' ' + order.pickup.goods.unit] as const]) : null,
      otherProducts.length ? keyValues(otherProducts.map((line) => [line.label, rupiah(line.amount)] as const)) : null,
      // A promo made by the Merchant is paid by the Merchant: the driver hands over the shopping minus the promo (Cak Ed, 22 Des 2026).
      typeof order.store_payable === 'number' ? keyValues([
        ...((order.promo_discount ?? 0) > 0 ? [['Promo Ditanggung Toko', '- ' + rupiah(order.promo_discount!)] as const] : []),
        [order.status === 'COMPLETED' ? 'Dibayar Ke Toko' : 'Bayar Ke Toko', h('strong', { class: 'ce-money' }, rupiah(order.store_payable))] as const,
      ]) : null,
      showPlaces && chargesEditable(order) ? h('div', { class: 'ce-actions-row' }, button('Ubah Pembelian', { variant: 'secondary', icon: 'sliders', onClick: () => void openPickupFlow(order, 'edit') })) : null,
    ]);
  }

  type RainCheck = { available: boolean; reason: 'NO_GPS' | 'WEATHER_DOWN' | null; raining: boolean; mm: number | null; mm_per_hour: number | null; applied: boolean };
  /** One weather reading per order and page visit, so a redraw does not ask the weather service again. */
  const rainChecks = new Map<string, RainCheck | 'pending'>();
  const mmText = (value: number | null) => String(value ?? 0).replace('.', ',');

  /** What the weather reading means for the driver, in words (Cak Ed, 22 Nov 2026: "0 mm" alone was unclear). */
  function rainMessage(check: RainCheck): string {
    if (!check.available) {
      return check.reason === 'NO_GPS'
        ? 'Lokasi GPS Anda Belum Terkirim Ke Server Dalam 10 Menit Terakhir, Jadi Cuaca Belum Bisa Dicek. Pastikan GPS Menyala Lalu Cek Lagi. Jika Di Lapangan Hujan, Nyalakan Charge Hujan Dan Ambil Foto.'
        : 'Data Cuaca Sedang Tidak Bisa Dihubungi. Jika Di Lapangan Hujan, Nyalakan Charge Hujan Dan Ambil Foto.';
    }
    if (check.raining) return 'Hujan Terdeteksi Di Lokasi Anda: ' + mmText(check.mm) + ' mm Dalam 15 Menit Terakhir (Sekitar ' + mmText(check.mm_per_hour) + ' mm/Jam, Dari Data Setengah Jam Terakhir Dan Kode Cuaca). Disarankan Mengaktifkan Charge Hujan.';
    if (!check.mm) return 'Data Cuaca: Tidak Ada Hujan Di Lokasi Anda Dalam 15 Menit Terakhir (0 mm). Charge Hujan Berlaku Mulai 0,1 mm/Jam. Jika Di Lapangan Hujan, Nyalakan Charge Hujan Dan Ambil Foto.';
    return 'Data Cuaca: Gerimis Ringan ' + mmText(check.mm) + ' mm Dalam 15 Menit Terakhir (Sekitar ' + mmText(check.mm_per_hour) + ' mm/Jam), Belum Mencapai 0,1 mm/Jam. Jika Di Lapangan Hujan, Nyalakan Charge Hujan Dan Ambil Foto.';
  }

  async function readRainCheck(order: Detail, apply = false): Promise<RainCheck | null> {
    const position = await readPosition().catch(() => null);
    if (!position) return null;
    const { data } = await post<RainCheck>('driver/orders/' + order.id + '/rain-check', { latitude: position.latitude, longitude: position.longitude, ...(apply ? { apply: true } : {}) });
    return data;
  }

  /**
   * Charge hujan (Cak Ed, 22 Nov 2026): the weather at the driver's position is read once by itself and shown as a recommendation.
   * When it says rain the driver switches the charge on with one tap; otherwise the Charge Hujan switch asks for a camera photo.
   */
  function rainBlock(order: Detail): HTMLElement {
    const pending = order.rain_request?.status === 'PENDING';
    const note = h('small', { class: 'ce-hint' }, pending ? 'Pengajuan Charge Hujan Menunggu Keputusan Admin.' : 'Mengecek Cuaca Di Lokasi Anda…');
    const apply = button('Aktifkan Charge Hujan', { variant: 'primary', icon: 'check', onClick: () => {
      void withBusy(apply, async () => {
        const data = await readRainCheck(order, true);
        if (!data) { note.textContent = 'Lokasi Belum Tersedia. Aktifkan GPS Lalu Coba Lagi.'; return; }
        toast('Charge Hujan Diaktifkan.', 'success');
        rainChecks.delete(order.id);
        await load();
      }).catch((error: unknown) => toast(error instanceof Error ? error.message : 'Charge Hujan Belum Aktif.', 'error'));
    } });
    const again = button('Cek Ulang Cuaca', { variant: 'secondary', icon: 'radar', onClick: () => { rainChecks.delete(order.id); void run(true); } });
    apply.hidden = true;
    const show = (check: RainCheck | null) => {
      if (!check) { note.textContent = 'Lokasi Belum Tersedia. Aktifkan GPS Lalu Coba Lagi. Jika Di Lapangan Hujan, Nyalakan Charge Hujan Dan Ambil Foto.'; apply.hidden = true; return; }
      note.textContent = rainMessage(check);
      apply.hidden = !(check.available && check.raining);
    };
    async function run(busy = false): Promise<void> {
      const known = rainChecks.get(order.id);
      if (known && known !== 'pending') { show(known); return; }
      if (known === 'pending') return;
      rainChecks.set(order.id, 'pending');
      const work = async () => {
        const check = await readRainCheck(order).catch((error: unknown) => { note.textContent = error instanceof Error ? error.message : 'Cuaca Belum Bisa Dicek.'; return undefined; });
        if (check === undefined) { rainChecks.delete(order.id); return; }
        if (check) rainChecks.set(order.id, check); else rainChecks.delete(order.id);
        show(check);
      };
      if (busy) await withBusy(again, work); else await work();
    }
    if (!pending) void run();
    again.hidden = pending;
    return h('div', { class: 'ce-stack' }, note, h('div', { class: 'ce-actions-row' }, apply, again));
  }

  /**
   * Charge hujan changed by hand, on or off (Cak Ed, 22 and 23 Nov 2026): the driver confirms first, then takes a live camera photo.
   * HRD, Ops Admin and Owner get a WhatsApp about the change. Resolves false when the driver cancels.
   */
  async function openManualRain(order: Detail, turnOn: boolean): Promise<boolean> {
    const found = order.rain_identified;
    const hint = found?.available ? 'Hasil Identifikasi Saat Order Diproses: ' + (found.raining ? 'Hujan' : 'Tidak Hujan') + ' (' + mmText(found.mm_per_hour) + ' mm/Jam).' : 'Hasil Identifikasi Cuaca Saat Order Diproses Tidak Tersedia.';
    const word = turnOn ? 'Menyalakan' : 'Mematikan';
    const sure = await confirmDialog('Yakin ' + word + ' Charge Hujan?', hint + ' Perubahan Ini Dikirim Ke HRD, Admin OPS, Dan Owner Sebagai Order Anomali Untuk Dicek, Dan Wajib Disertai Foto Dari Kamera.', 'Ya, Lanjut Ambil Foto');
    if (!sure) return false;
    return new Promise((resolve) => {
      let done = false;
      const finish = (value: boolean) => { if (!done) { done = true; resolve(value); } };
      const photo = cameraField({ label: 'Foto Kondisi Cuaca', hint: 'Ambil Foto Kondisi Cuaca Langsung Dari Kamera. Foto Dari Galeri Tidak Diterima.', shutterOutside: true });
      const send = button(turnOn ? 'Nyalakan Charge Hujan' : 'Matikan Charge Hujan', { variant: 'primary', icon: 'check', full: true });
      const dialog = openDialog({ title: 'Charge Hujan', variant: 'sheet', onClose: () => { photo.stop(); finish(false); }, body: [h('p', { class: 'ce-muted ce-desc-hide' }, 'Foto Ini Disimpan Di Order Sebagai Bukti Dan Dicek HRD, Admin OPS, Dan Owner.'), photo.root], footer: [photo.shutter ?? null, send] });
      send.addEventListener('click', () => {
        void withBusy(send, async () => {
          const value = photo.value();
          if (!value) { toast('Ambil Foto Dulu.', 'error'); return; }
          await saveCharges(order, { rain: turnOn, rain_photo: value });
          finish(true);
          photo.stop(); dialog.close();
        }).catch((error: unknown) => toast(error instanceof Error ? error.message : 'Charge Hujan Belum Tersimpan.', 'error'));
      });
    });
  }

  /** Rincian Charge: the charge lines, and the two switches the driver can change here (charge hujan, PP). */
  function chargeCard(order: Detail): HTMLElement {
    const flags = order.charge_flags ?? { rain: false, round_trip: false, parking_amount: 0 };
    const editable = chargesEditable(order);
    const rain = switchRow('Charge Hujan', flags.rain);
    const roundTrip = switchRow('Pulang-pergi (PP)', flags.round_trip);
    const save = (details: PickupDetails) => { saveCharges(order, details).catch((error: unknown) => toast(error instanceof Error ? error.message : 'Rincian Belum Tersimpan.', 'error')); };
    const found = order.rain_identified;
    const identifiedHint = found?.available ? h('small', { class: 'ce-hint ce-keep' }, 'Cuaca Saat Order Diproses: ' + (found.raining ? 'Hujan' : 'Tidak Hujan') + ' (' + mmText(found.mm_per_hour) + ' mm/Jam)') : null;
    rain.button.disabled = !editable;
    roundTrip.button.disabled = !editable;
    // Any change of the rain charge, on or off, asks for confirmation and a camera photo (Cak Ed, 23 Nov 2026).
    rain.button.addEventListener('click', () => {
      const turnOn = rain.on();
      void openManualRain(order, turnOn).then((saved) => { if (!saved) rain.button.setAttribute('aria-checked', String(!turnOn)); });
    });
    roundTrip.button.addEventListener('click', () => save({ round_trip: roundTrip.on() }));
    const rainTools = editable && !flags.rain ? rainBlock(order) : null;
    return card('Rincian Charge Dan Biaya Tambahan', [
      // The discounts have their own rows: a reward below, a Merchant's promo with the shopping it lowers.
      keyValues([...order.lines.filter((line) => line.kind !== 'PRODUCT' && line.kind !== 'DISCOUNT').map((line) => [lineLabel(line), rupiah(line.amount)] as const), ...(order.reward_discount > 0 ? [['Diskon Reward', '- ' + rupiah(order.reward_discount)] as const, ...(order.boncengan_driver ? [] : [['Diganti Ke Saldo Anda', '+ ' + rupiah(order.reward_discount)] as const])] : [])]),
      h('div', { class: 'ce-two' }, rain.root, roundTrip.root),
      identifiedHint,
      rainTools,
      editable ? h('small', { class: 'ce-hint ce-desc-hide' }, 'Mengubah Charge Hujan Wajib Konfirmasi Dan Foto Kamera, Lalu Dilaporkan Ke HRD, Admin OPS, Dan Owner.') : ['COMPLETED', 'CANCELLED'].includes(order.status) ? null : h('small', { class: 'ce-hint ce-keep' }, 'Charge Hujan Dan PP Bisa Diubah Setelah Pesanan Diambil.'),
    ]);
  }

  /**
   * Tambah tempat on an order that has not reached the customer yet. Name and region come from master data; the charge is
   * priced on the server. Each place picks its own service, so one order can hold Food, Shop and Send (Owner, 2 Nov 2026).
   */
  async function openAddPlace(order: Detail): Promise<void> {
    const word = 'Tempat';
    const regions = await getCached<{ regions: { name: string; tariff_types: string[] }[] }>('driver/order-form').then(({ data }) => data.regions).catch(() => [] as { name: string; tariff_types: string[] }[]);
    type OutletHit = { id: string; name: string; address: string; region_name: string | null };
    const name = suggestField<OutletHit>({
      name: 'outlet_name', label: 'Nama Outlet Atau Toko', placeholder: 'Ketik Nama, Pilih Yang Ada Atau Buat Baru', capitalize: true, minChars: 2,
      search: async (typed) => {
        const wanted = service.value();
        const { data } = await get<OutletHit[]>('driver/outlets?q=' + encodeURIComponent(typed) + (wanted === 'ED_FOOD' || wanted === 'ED_SHOP' ? '&service=' + wanted : ''), { timeoutMs: 8000 }).catch(async (error: unknown) => {
          if (error instanceof ApiError && (error.code === 'NETWORK' || error.code === 'TIMEOUT')) return { data: (await cachedUnder<OutletHit>('driver/outlets')).filter((row) => row.name.toLowerCase().includes(typed.trim().toLowerCase())).slice(0, 10) };
          throw error;
        });
        return data.map((row) => ({ label: row.name, data: row }));
      },
      isExact: (typed, item) => item.label.trim().toLowerCase() === typed.trim().toLowerCase(),
      foundText: 'Toko Ditemukan.', newText: 'Toko Baru Nih.',
      onMatch: (item) => { if (item.data.address) address.input.value = item.data.address; if (item.data.region_name) region.input.value = item.data.region_name; },
      onCleared: () => { address.input.value = ''; region.input.value = ''; },
    });
    const address = addressSuggestions(field({ name: 'address', label: 'Alamat', required: true, multiline: true, maxlength: 500, capitalize: true }));
    const region = field({ name: 'region_name', label: 'Region', maxlength: 120, hint: 'Pilih Dari Master. LAMKOT Memakai Tambah Tempat; NO LAMKOT Memakai Ongkir Region.' });
    attachRegionCombobox(region, () => regions);
    attachRegionSuggestion(address, region, () => regions.map((option) => option.name), { quietWhenNone: true });
    const ownService = order.service_code && ADD_PLACE_SERVICES.some((option) => option.value === order.service_code) ? order.service_code : 'ED_FOOD';
    const service = field({ name: 'service_code', label: 'Layanan Tempat Ini', buttons: true, required: true, options: ADD_PLACE_SERVICES, value: ownService });
    // Owner, 8 Nov 2026: a place within 25 m of the origin/pickup has no charge. Cak Ed, 22 Nov 2026: the charge is on by default;
    // the driver switches it off only for a place within 25 m.
    const far = switchRow('Charge Tambah Tempat', true);
    const farHint = h('small', { class: 'ce-hint ce-desc-hide' }, 'Aktif: Charge Tempat Berlaku Seperti Biasa. Matikan Hanya Jika Tempat Ini Tidak Lebih Dari 25 Meter Dari Tempat Awal, Asal, Pembelian, Atau Penjemputan (Charge Rp0).');
    const save = button('Tambah ' + word.toLowerCase(), { variant: 'primary', icon: 'plus', full: true });
    const dialog = openDialog({ title: 'Tambah ' + word.toLowerCase(), variant: 'sheet', body: [service.root, name.root, address.root, region.root, far.root, farHint], footer: save });
    save.addEventListener('click', () => {
      if (!address.value().trim()) { address.setError('Isi Alamat ' + word.toLowerCase() + ' ini.'); return; }
      void withBusy(save, async () => {
        // Charge off = within 25 m: the phone's position goes along so the server can check it against the previous place.
        const near = far.on() ? null : await tryPosition();
        const result = await sendOrKeep(order, 'driver-add-place', 'driver/orders/' + order.id + '/pickups', { ...(service.value() ? { service_code: service.value() } : {}), ...(name.value().trim() ? { outlet_name: name.value().trim() } : {}), address: address.value().trim(), ...(region.value().trim() ? { region_name: region.value().trim() } : {}), over_25m: far.on(), ...(near ? { latitude: near.latitude, longitude: near.longitude, accuracy_m: near.accuracy_m } : {}) }, order.order_code + ' — Tambah ' + word);
        if (result === 'failed') return;
        dialog.close();
        if (result !== 'sent') return;
        toast(word + ' Ditambahkan. Tagihan Ikut Diperbarui.', 'success');
        await load();
      });
    });
  }

  /** Boncengan (Owner, 21 Okt 2026): the main driver marks the second driver, who rides along and shares the ongkir 60:40. */
  async function openBoncenganDialog(order: Detail): Promise<void> {
    type Candidate = { id: string; name: string; code: string };
    const candidates = await get<Candidate[]>('driver/boncengan/candidates').then((res) => res.data, () => [] as Candidate[]);
    const options = candidates.map((row) => ({ label: row.name + ' (' + row.code + ')', value: row.id }));
    const who = field({ name: 'boncengan_driver', label: 'Nama Driver', required: true, hint: 'Driver ON BID Di Area Yang Sama Yang Ikut Membonceng. Ongkir Menjadi 2,5x Dan Dibagi 60:40.' });
    const picker = attachSearchSelect(who, () => options, { empty: 'Tidak Ada Driver ON BID Yang Tersedia.' });
    const save = button('Tandai Boncengan', { variant: 'primary', icon: 'check', full: true });
    const dialog = openDialog({ title: 'Boncengan', variant: 'sheet', body: [who.root, ...(options.length > 0 && options.length <= 6 ? [quickChips(who.input, options.map((option) => option.label), 'set')] : [])], footer: save });
    save.addEventListener('click', () => {
      const chosen = picker.selected();
      if (!chosen) { who.setError('Pilih Nama Driver Dari Daftar.'); return; }
      void withBusy(save, async () => {
        await post('driver/orders/' + order.id + '/boncengan', { driver_id: chosen.value }, { idempotent: true });
        dialog.close();
        toast('Boncengan Ditandai. Ongkir Dan Tagihan Diperbarui.', 'success');
        await load();
      });
    });
  }

  async function removeBoncengan(order: Detail, target: HTMLButtonElement): Promise<void> {
    await withBusy(target, async () => {
      await post('driver/orders/' + order.id + '/boncengan', { driver_id: null }, { idempotent: true });
      toast('Boncengan Dibatalkan. Ongkir Kembali Normal.', 'success');
      await load();
    });
  }

  /** The button label for the next step; with several outlets it names the one the driver goes to next (Owner, 6 Okt 2026). */
  function stepLabel(order: Detail, next: string): string {
    const total = order.pickup_stops?.total ?? 1;
    const picked = order.pickup_stops?.picked ?? 0;
    if (next === 'GOING_TO_PICKUP' && order.pickup.outlet_pending) return 'Mulai Mencari Outlet';
    const name = next === 'GOING_TO_PICKUP' && total > 1 ? outletNameAt(order, picked + 1) : null;
    if (name) return 'Mulai Menuju Alamat ' + name;
    return nextActionLabel(next, order.service_family, order.service_code);
  }

  function openProgress(order: Detail, next: string): void {
    // The nota popup is for Ed Food, Ed Shop, and Ed Send only (Owner, 5 Okt 2026). Ed Bike and Ed Car keep the plain step.
    if (next === 'PICKED_UP' && (order.service_family === 'MARKETPLACE' || order.service_code === 'ED_SEND')) { void openPickupFlow(order); return; }
    const isTask = order.service_family === 'TASK';
    const photoLabel = isTask ? 'Foto Bukti Hasil' : next === 'COMPLETED' ? 'Foto Serah Terima (Opsional)' : pickupPhotoLabel(order.service_family);
    // Nota and serah terima photos are taken live with the camera only (Owner decision, 4 Okt 2026): no gallery file.
    const evidence = cameraField({ label: photoLabel, hint: 'Ambil Foto Langsung Dari Kamera. Foto Dari Galeri Tidak Diterima.', shutterOutside: true });
    const confirm = button(stepLabel(order, next), { variant: 'primary', icon: 'check', full: true });
    const dialog = openDialog({
      title: stepLabel(order, next), variant: 'sheet', onClose: evidence.stop,
      body: [
        h('p', { class: 'ce-muted ce-keep' }, isTask ? 'Foto Hasil Pekerjaan Wajib Sebagai Bukti Untuk Pelanggan Dan Admin. Lewat 30 Menit Sejak Mulai Mengerjakan, Berlaku Biaya Tambahan Durasi.' : next === 'COMPLETED' ? 'Pastikan Pesanan Sudah Diterima Pelanggan Dan Pembayaran Sudah Sesuai.' : 'Progress Diubah Manual Oleh Anda. GPS Hanya Menjadi Data Pendukung.'),
        evidence.root,
      ],
      // The shutter sits in the pinned footer right above the confirm button, so it never scrolls out of reach.
      footer: [evidence.shutter ?? null, confirm],
    });
    confirm.addEventListener('click', () => {
      void withBusy(confirm, async () => {
        if (isTask && !evidence.value()) { toast('Foto Bukti Hasil Wajib.', 'error'); return; }
        await submitProgress(order, next, evidence.value());
        dialog.close();
      });
    });
  }

  function canChangePayment(order: Detail): boolean {
    return !['COMPLETED', 'CANCELLED', 'FAILED'].includes(order.status) && order.payment_status !== 'VERIFIED';
  }

  function openFeePayerDialog(order: Detail): void {
    if (!order.delivery_fee_payer) return;
    const payer = field({ name: 'delivery_fee_payer', label: 'Pembayaran Ongkir', required: true, buttons: true,
      options: [{ value: 'SENDER', label: 'Pengirim' }, { value: 'RECIPIENT', label: 'Penerima' }], value: order.delivery_fee_payer });
    const save = button('Simpan Pembayar Ongkir', { variant: 'primary', full: true });
    const dialog = openDialog({ title: 'Ubah Pembayar Ongkir', variant: 'sheet', body: [payer.root, h('small', { class: 'ce-hint ce-desc-hide' }, 'Hanya Bisa Diubah Sebelum Pembayaran Dikonfirmasi. Setiap Perubahan Dicatat.')], footer: save });
    save.addEventListener('click', () => {
      if (payer.value() === order.delivery_fee_payer) { dialog.close(); return; }
      void withBusy(save, async () => {
        const result = await sendOrKeep(order, 'driver-fee-payer', 'driver/orders/' + order.id + '/fee-payer', { delivery_fee_payer: payer.value() }, order.order_code + ' — Pembayar Ongkir');
        if (result === 'failed') return;
        dialog.close();
        if (result !== 'sent') return;
        toast('Pembayar Ongkir Diperbarui.', 'success');
        await load();
      });
    });
  }

  /** Driver switches cash to transfer (or back) with its proof. Finance still verifies the transfer (Owner, 4 Okt 2026). */
  function openPaymentDialog(order: Detail): void {
    const method = field({ name: 'payment_method', label: 'Metode Pembayaran', buttons: true, options: [{ value: 'CASH_COD', label: 'Tunai Saat Diantar' }, { value: 'BANK_TRANSFER', label: 'Transfer' }] });
    method.input.value = order.payment_method === 'BANK_TRANSFER' ? 'BANK_TRANSFER' : 'CASH_COD';
    const proof = cameraField({ label: 'Bukti Transfer', hint: 'Foto Bukti Transfer Pelanggan. Ambil Dari Kamera Atau Pilih Dari Galeri.', allowGallery: true });
    const syncProof = (): void => { proof.root.hidden = method.value() !== 'BANK_TRANSFER'; if (proof.root.hidden) proof.stop(); };
    method.input.addEventListener('change', syncProof);
    syncProof();
    const save = button('Simpan Pembayaran', { variant: 'primary', icon: 'check', full: true });
    const dialog = openDialog({
      title: 'Ubah Pembayaran', variant: 'sheet', onClose: proof.stop,
      body: [h('p', { class: 'ce-muted ce-desc-hide' }, 'Perubahan Dicatat. Admin Keuangan Tetap Memverifikasi Transfer Sebelum Pembayaran Dianggap Lunas.'), method.root, proof.root],
      footer: save,
    });
    save.addEventListener('click', () => {
      const value = method.value();
      const photo = proof.value();
      if (value === 'BANK_TRANSFER' && !photo) { toast('Unggah Bukti Transfer Terlebih Dahulu.', 'error'); return; }
      void withBusy(save, async () => {
        const result = await sendOrKeep(order, 'driver-payment', 'driver/orders/' + order.id + '/payment', { payment_method: value, ...(value === 'BANK_TRANSFER' ? { payment_proof: photo } : {}) }, order.order_code + ' — Metode Pembayaran');
        proof.stop();
        if (result === 'failed') return;
        dialog.close();
        if (result !== 'sent') return;
        toast('Metode Pembayaran Diperbarui.', 'success');
        await load();
      });
    });
  }

  /** A red count badge on the chat entry point itself, wherever it appears — "chat masuk" should be visible right
   * where the driver would tap to read it, not buried in a separate notification list. */
  function chatButton(order: Detail): HTMLButtonElement {
    const node = button('Chat Pelanggan', { icon: 'chat', size: 'sm', onClick: () => renderChatPage(order) });
    if (order.unread_messages > 0) { node.classList.add('ce-chat-badge', 'has-unread'); node.setAttribute('data-count', String(order.unread_messages)); }
    return node;
  }

  /** Chat with the merchant of a Food/Shop order (poin 11); admin can read it, phone numbers are never shown. */
  function merchantChatButton(order: Detail): HTMLButtonElement {
    const node = button('Chat Merchant', { icon: 'chat', size: 'sm', onClick: () => renderChatPage(order, 'MERCHANT') });
    if ((order.unread_merchant_messages ?? 0) > 0) { node.classList.add('ce-chat-badge', 'has-unread'); node.setAttribute('data-count', String(order.unread_merchant_messages)); }
    return node;
  }

  let stopChatLive: () => void = () => undefined;
  let chatDeepLinkDone = false;
  /** Full page, not a dialog — reads like a normal messaging app (own back button, ticks for read receipts).
   * Polling, same as everywhere else in this app — there is no websocket/SSE transport anywhere in the codebase. */
  function renderChatPage(order: Detail, channel: 'CUSTOMER' | 'MERCHANT' = 'CUSTOMER'): void {
    const merchant = channel === 'MERCHANT';
    const endpoint = 'driver/orders/' + order.id + (merchant ? '/merchant-messages' : '/messages');
    const list = h('div', { class: 'ce-list ce-chat-list ce-chat-list-full' });
    const input = h('textarea', { class: 'ce-review', rows: 2, maxlength: 1000, placeholder: merchant ? 'Tulis Pesan Untuk Merchant…' : 'Tulis Pesan Untuk Pelanggan…' });
    input.addEventListener('blur', () => { const capped = capitalizeWords(input.value); if (capped !== input.value) input.value = capped; });
    const send = button('Kirim', { variant: 'primary', icon: 'check', full: true });
    async function loadMessages(): Promise<void> {
      try {
        const { data } = await get<Message[]>(endpoint);
        mount(list, data.length ? chatDayGroups(data, (item) => item.sender_type === 'DRIVER') : h('p', { class: 'ce-muted ce-keep' }, 'Belum Ada Pesan.'));
        list.scrollTop = list.scrollHeight;
      } catch { /* keep the last successful render on a transient poll failure */ }
    }
    async function sendMessage(body: string, target: HTMLButtonElement): Promise<void> {
      await withBusy(target, async () => { await post(endpoint, { body }); await loadMessages(); });
    }
    send.addEventListener('click', () => {
      const body = input.value.trim();
      if (!body) return;
      void sendMessage(body, send).then(() => { input.value = ''; });
    });
    const terminal = order.status === 'COMPLETED' || order.status === 'CANCELLED';
    // Moved here from a standalone page button: requesting the customer's location is now part of the conversation
    // itself, visible to both sides as a chat message. Hidden once the customer has already shared it once.
    const suggestions = merchant || terminal || order.customer_location ? null : h('div', { class: 'ce-chat-suggestions' },
      button('Minta Share Location', { variant: 'secondary', full: true, icon: 'pin', onClick: (_event, target) => { void sendMessage('Bisa bagikan lokasi Anda saat ini? Ini akan memudahkan saya menemukan Anda.', target); } }));
    // One-tap replies above the composer (Owner, 20 Okt 2026); each sends immediately like a typed message.
    const quickReplies = h('div', { class: 'ce-chat-suggestions ce-quick-replies', role: 'group', 'aria-label': 'Balasan Cepat' },
      (merchant ? DRIVER_MERCHANT_QUICK_REPLIES : DRIVER_QUICK_REPLIES).map((text) => button(text, { variant: 'secondary', size: 'sm', onClick: (_event, target) => { void sendMessage(text, target); } })));
    mount(host, h('div', { class: 'ce-stack ce-chat-page ce-has-sticky' },
      h('div', { class: 'ce-chat-head' }, button('', { variant: 'ghost', icon: 'back', label: 'Kembali', onClick: () => { stopChatLive(); draw(order); } }),
        h('div', { class: 'ce-chat-head-info' }, h('strong', null, merchant ? 'Merchant · ' + order.order_code : order.customer_name)),
        merchant ? null : h('a', { class: 'ce-icon-action', href: 'https://wa.me/' + order.customer_whatsapp.replace(/[^0-9]/g, ''), target: '_blank', rel: 'noopener noreferrer', 'aria-label': 'Chat WhatsApp Dengan Pelanggan' },
          h('span', { class: 'ce-icon-action-icon is-whatsapp' }, icon('whatsapp', { size: 20, filled: true })))),
      list, suggestions,
      h('div', { class: 'ce-sticky-action' }, quickReplies, input, send)));
    void loadMessages();
    // Unlike the in-page back button, the router (router.ts) mounts every route into a fresh child of the
    // container, so navigating away via bottom-nav while chat is open used to leave this polling forever against
    // a detached page — a 5s network request for the rest of the session (audit finding, 13 Okt 2026).
    // A customer message arrives at once (signal from the server); the 5 s timer only runs while the stream is down.
    stopChatLive();
    stopChatLive = liveRefresh(host, ['chat'], loadMessages, 5_000);
  }

  async function downloadInvoice(order: Detail): Promise<void> {
    if (!order.invoice) return;
    const branding = await get<{ business_name: string; tagline: string | null; company_address: string | null; company_phone: string | null; logo_url: string | null }>('public/branding', { anonymous: true }).then((result) => result.data, () => null);
    // The transfer proof is a private file: fetched with the session token as a blob so it can be drawn into the image.
    const proofUrl = order.payment?.proof_file_id ? await getObjectUrl('files/' + encodeURIComponent(order.payment.proof_file_id)).catch(() => null) : null;
    try {
      await downloadInvoiceImage({
        invoice_number: order.invoice.number, order_code: order.order_code, status_label: statusLabel(order.status, order.service_family, order.service_code), customer_name: order.customer_name,
        issued_at: order.invoice_issued_at ?? new Date().toISOString(), lines: order.lines, total_amount: order.status === 'CANCELLED' ? order.cancellation_fee : order.total_amount,
        payment_label: PAYMENT_LABEL[order.payment_method] ?? order.payment_method, payment_status_label: PAYMENT_STATUS_LABEL[order.payment_status] ?? order.payment_status,
        delivery_fee_payer: order.delivery_fee_payer, payment_verified: order.payment_status === 'VERIFIED',
        service_name: SERVICE_LABEL[order.service_code ?? '']?.replace('Layanan ', '') ?? null, pickup_address: order.pickup.address, destination_address: order.destination.address,
        boncengan_driver_name: order.boncengan_driver?.name ?? null, payment_proof_url: proofUrl,
      }, branding);
    } finally { if (proofUrl) URL.revokeObjectURL(proofUrl); }
  }

  /**
   * Ganti Outlet / Ganti Alamat (Cak Ed, 22 Nov 2026, poin 10): one button per place that is not picked up yet. Food and Shop pickups
   * are outlets (Tutup, Menu Habis, Tidak Ditemukan); Send, Bike, Car and every destination are addresses. A camera photo is required.
   */
  const OUTLET_REASONS = [{ value: 'TUTUP', label: 'Tutup' }, { value: 'MENU_HABIS', label: 'Menu Habis' }, { value: 'TIDAK_DITEMUKAN', label: 'Tidak Ditemukan' }];
  const ADDRESS_REASONS = [{ value: 'PINDAH_PELANGGAN', label: 'Pelanggan Minta Pindah' }, { value: 'ALAMAT_TIDAK_DITEMUKAN', label: 'Alamat Tidak Ditemukan' }, { value: 'TIDAK_ADA_ORANG', label: 'Tidak Ada Orang' }];
  type ChangeTarget = { target: 'PICKUP' | 'DESTINATION'; index: number; outlet: boolean; service: string; title: string; name: string | null; address: string; region: string | null };
  function changeTargets(order: Detail): ChangeTarget[] {
    if (['COMPLETED', 'CANCELLED', 'FAILED'].includes(order.status)) return [];
    const places = [order.pickup, ...(order.pickup.additional ?? [])];
    const pastPickup = ['PICKED_UP', 'GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER'].includes(order.status);
    const picked = order.pickup.picked_stops ?? (pastPickup ? places.length : 0);
    const many = places.length > 1;
    const list: ChangeTarget[] = [];
    places.forEach((place, index) => {
      if (index < picked) return;
      if (index === 0 && order.pickup.outlet_pending) return; // Outlet Menyusul: set with Tetapkan Outlet, not Ganti Outlet.
      const outlet = ['ED_FOOD', 'ED_SHOP'].includes(place.service_code ?? order.service_code ?? '');
      list.push({ target: 'PICKUP', index, outlet, service: place.service_code ?? order.service_code ?? '', title: 'Ganti ' + (outlet ? 'Outlet' : 'Alamat ' + pickupWord(order.service_code, order.service_family)) + (many ? ' ' + (index + 1) : ''), name: place.outlet_name ?? null, address: place.address, region: place.region_name });
    });
    const destinations = [order.destination, ...(order.destination.additional ?? [])];
    destinations.forEach((place, index) => list.push({ target: 'DESTINATION', index, outlet: false, service: '', title: 'Ganti Alamat Tujuan' + (destinations.length > 1 ? ' ' + (index + 1) : ''), name: null, address: place.address, region: place.region_name }));
    return list;
  }
  /** The places of the order in visiting order, numbered, each with its Ganti button while it can still change. */
  function placesBlock(order: Detail): HTMLElement {
    const targets = changeTargets(order);
    const word = pickupWord(order.service_code, order.service_family);
    let number = 0;
    const row = (title: string, sub: string, target: ChangeTarget | undefined) => h('div', { class: 'ce-place-row' },
      h('span', { class: 'ce-place-num' }, String(number += 1)),
      h('div', { class: 'ce-place-text' }, h('strong', null, title), h('small', { class: 'ce-hint' }, sub)),
      target ? button(target.outlet ? 'Ganti Outlet' : 'Ganti Alamat', { size: 'sm', variant: 'ghost', icon: 'edit', onClick: () => { void openChangePlace(order, target); } }) : null);
    const region = (name: string | null) => (name ? ' · Region ' + name : '');
    const pickups = [order.pickup, ...(order.pickup.additional ?? [])].map((place, index) => index === 0 && order.pickup.outlet_pending
      ? row('Outlet Terserah (Belum Ditetapkan)', 'Mencari Di Region ' + (order.pickup.search_region ?? order.pickup.region_name ?? '—'), undefined)
      : row(place.outlet_name || word + (index ? ' ' + (index + 1) : ''), place.address + region(place.region_name), targets.find((item) => item.target === 'PICKUP' && item.index === index)));
    const destinations = [order.destination as { address: string; region_name: string | null; recipient_name?: string | null }, ...(order.destination.additional ?? [])].map((place, index) => row((order.service_code === 'ED_RANDOM' ? 'Lokasi Bantuan' : 'Tujuan') + (place.recipient_name ? ': ' + place.recipient_name : index ? ' ' + (index + 1) : ''), place.address + region(place.region_name), targets.find((item) => item.target === 'DESTINATION' && item.index === index)));
    // Cak Ed, 1 Des 2026: after the second outlet change the driver can reach the customer at once, with words the Admin edits (Pesan Otomatis).
    const contact = (order.outlet_changes ?? 0) >= (order.outlet_change_free ?? 2) && !['COMPLETED', 'CANCELLED', 'FAILED'].includes(order.status)
      ? [h('div', { class: 'ce-inline-notice', role: 'status' }, h('span', null, 'Outlet Sudah Diganti ' + order.outlet_changes + ' Kali. Ganti Outlet Ketiga Dan Seterusnya Dikenakan ' + rupiah(order.outlet_change_fee ?? 2000) + ' Per Tempat. Bila Pelanggan Membatalkan Setelah Outlet Kedua, Berlaku Biaya Pembatalan ' + rupiah(order.cancel_fee_two_places ?? 3000) + '.')),
        button('Hubungi Pelanggan', { variant: 'primary', icon: 'whatsapp', full: true, onClick: () => { void openOutletContact(order); } })]
      : [];
    return h('div', { class: 'ce-place-list' }, ...(order.service_code === 'ED_RANDOM' ? [] : pickups), ...destinations, ...contact);
  }
  async function openOutletContact(order: Detail): Promise<void> {
    try {
      const { data } = await get<{ whatsapp: string; text: string }>('driver/orders/' + order.id + '/outlet-contact');
      const digits = data.whatsapp.replace(/\D/g, '');
      window.open('https://wa.me/' + digits + '?text=' + encodeURIComponent(data.text), '_blank', 'noopener');
    } catch (error) { toast(error instanceof Error ? error.message : 'Gagal Membuka WhatsApp.', 'error'); }
  }
  async function openChangePlace(order: Detail, place: ChangeTarget): Promise<void> {
    const regions = await getCached<{ regions: { name: string; tariff_types: string[] }[] }>('driver/order-form').then(({ data }) => data.regions).catch(() => [] as { name: string; tariff_types: string[] }[]);
    const info = keyValues([[place.outlet ? 'Outlet Sekarang' : 'Alamat Sekarang', place.name ? place.name + ' - ' + place.address : place.address], ['Region', place.region ?? '—']]);
    const reason = field({ name: 'reason', label: place.outlet ? 'Status Outlet' : 'Alasan Ganti Alamat', required: true, buttons: true, options: place.outlet ? OUTLET_REASONS : ADDRESS_REASONS });
    const removable = place.index > 0;
    // Cak Ed, 1 Des 2026: an outlet place is always replaced (no Tindakan row); only an address place can still be removed.
    const action = field({ name: 'action', label: 'Tindakan', buttons: true, options: [{ value: 'CHANGE', label: place.outlet ? 'Ganti Outlet' : 'Ganti Alamat' }, ...(removable ? [{ value: 'REMOVE', label: 'Hapus Tempat Ini' }] : [])], value: 'CHANGE' });
    action.root.hidden = !removable || place.outlet;
    // The new outlet's name comes from the master: a listed outlet fills the address and region itself, an unlisted one is a new outlet.
    type MasterHit = { id: string; name: string; address: string; region_name: string | null };
    let picked: MasterHit | null = null;
    const address = addressSuggestions(field({ name: 'address', label: place.outlet ? 'Alamat Outlet Baru' : 'Alamat Baru', multiline: true, maxlength: 500, capitalize: true }));
    const region = field({ name: 'region_name', label: 'Region', maxlength: 120, value: place.outlet ? '' : (place.region ?? ''), hint: 'Ongkir Dihitung Ulang Dari Region Ini.' });
    attachRegionCombobox(region, () => regions);
    attachRegionSuggestion(address, region, () => regions.map((option) => option.name), { quietWhenNone: true });
    const lock = (locked: boolean) => { for (const item of [address, region]) { (item.input as HTMLInputElement | HTMLTextAreaElement).readOnly = locked; item.input.classList.toggle('is-locked', locked); } };
    const name = suggestField<MasterHit>({
      name: 'outlet_name', label: 'Nama Outlet Baru', placeholder: 'Ketik Nama, Pilih Yang Ada Atau Buat Baru', capitalize: true, minChars: 2, maxlength: 160,
      search: async (typed) => {
        const wanted = place.service;
        const { data } = await get<MasterHit[]>('driver/outlets?q=' + encodeURIComponent(typed) + (wanted === 'ED_FOOD' || wanted === 'ED_SHOP' ? '&service=' + wanted : ''), { timeoutMs: 8000 }).catch(async (error: unknown) => {
          if (error instanceof ApiError && (error.code === 'NETWORK' || error.code === 'TIMEOUT')) return { data: (await cachedUnder<MasterHit>('driver/outlets')).filter((row) => row.name.toLowerCase().includes(typed.trim().toLowerCase())).slice(0, 10) };
          throw error;
        });
        return data.map((row) => ({ label: row.name, data: row, ...(row.address && row.address !== '-' ? { detail: row.address } : {}) }));
      },
      isExact: (typed, item) => item.label.trim().toLowerCase() === typed.trim().toLowerCase(),
      foundText: 'Outlet Ada Di Master Data. Alamat Dan Region Terisi Otomatis.', newText: 'Tidak Ada Di Master Data, Dianggap Outlet Baru. Isi Alamat Dan Region.',
      onMatch: (item) => {
        picked = item.data;
        const known = item.data.address && item.data.address !== '-';
        if (known) address.input.value = item.data.address;
        if (item.data.region_name) region.input.value = item.data.region_name;
        for (const part of [address, region]) part.input.dispatchEvent(new Event('input', { bubbles: true }));
        lock(Boolean(known && item.data.region_name));
      },
      onCleared: () => { picked = null; lock(false); address.input.value = ''; region.input.value = ''; },
    });
    name.input.addEventListener('input', () => { if (picked && name.value().trim().toLowerCase() !== picked.name.trim().toLowerCase()) { picked = null; lock(false); } });
    name.root.hidden = !place.outlet;
    const fields = h('div', { class: 'ce-stack' }, name.root, address.root, region.root);
    const photo = cameraField({ label: 'Foto Bukti', hint: place.outlet ? 'Foto Kondisi Outlet (Tutup, Menu Habis, Atau Lokasi) Langsung Dari Kamera.' : 'Foto Lokasi Langsung Dari Kamera. Foto Dari Galeri Tidak Diterima.', shutterOutside: true });
    action.input.addEventListener('change', () => { fields.hidden = action.value() === 'REMOVE'; });
    const save = button('Simpan', { variant: 'primary', icon: 'check', full: true });
    const dialog = openDialog({ title: place.title, variant: 'sheet', body: [info, reason.root, action.root, fields, photo.root], footer: [photo.shutter ?? null, save], onClose: () => photo.stop() });
    save.addEventListener('click', () => {
      for (const item of [reason, address]) item.setError(null);
      const remove = action.value() === 'REMOVE';
      if (!reason.value()) { reason.setError('Pilih Status Atau Alasan.'); return; }
      name.setError(null);
      if (!remove && place.outlet && name.value().trim().length < 2) { name.setError('Isi Nama Outlet Baru.'); return; }
      if (!remove && address.value().trim().length < 5) { address.setError('Isi Alamat Baru, Minimal 5 Karakter.'); return; }
      const image = photo.value();
      if (!image) { toast('Ambil Foto Bukti Dari Kamera Terlebih Dahulu.', 'error'); return; }
      void withBusy(save, async () => {
        await post('driver/orders/' + order.id + '/places/change', {
          target: place.target, place_index: place.index, reason: reason.value(), photo: image,
          ...(remove ? { remove: true } : { address: address.value().trim(), ...(place.outlet && picked ? { outlet_id: picked.id } : {}), ...(place.outlet && name.value().trim() ? { outlet_name: name.value().trim() } : {}), ...(region.value().trim() ? { region_name: region.value().trim() } : {}) }),
        }, { timeoutMs: 30_000 });
        toast(remove ? 'Tempat Dihapus. Ongkir Dihitung Ulang.' : 'Tempat Diganti. Ongkir Dihitung Ulang.', 'success');
        dialog.close();
        await load();
      }, (error) => { if (error.issues.some((issue) => issue.field === 'address')) address.setError(error.message); else toast(error.message, 'error'); });
    });
  }

  /** Food and Shop (poin 17): the driver may correct where the goods are bought until the order is picked up. */
  const canEditAddress = (order: Detail): boolean => (order.service_code === 'ED_FOOD' || order.service_code === 'ED_SHOP' || order.service_family === 'MARKETPLACE') && ['ASSIGNED', 'ACCEPTED', 'GOING_TO_PICKUP', 'ARRIVED_PICKUP'].includes(order.status);
  function openEditAddress(order: Detail): void {
    const address = field({ name: 'address', label: 'Alamat Pembelian', required: true, multiline: true, maxlength: 500, minlength: 5, value: order.pickup.address, capitalize: true });
    const save = button('Simpan Alamat', { variant: 'primary', icon: 'check', full: true });
    const dialog = openDialog({ title: 'Ubah Alamat Pembelian', variant: 'sheet', body: [address.root], footer: save });
    save.addEventListener('click', () => {
      address.setError(null);
      if (address.value().trim().length < 5) { address.setError('Alamat Minimal 5 Karakter.'); return; }
      void withBusy(save, async () => {
        await post('driver/orders/' + order.id + '/pickup-address', { address: address.value().trim() });
        toast('Alamat Pembelian Diperbarui.', 'success');
        dialog.close();
        await load();
      }, (error) => { if (error.issues.some((issue) => issue.field === 'address')) address.setError(error.message); else toast(error.message, 'error'); });
    });
  }

  function openCancel(order: Detail, preset?: string): void {
    const choice = field({ name: 'reason_code', label: 'Alasan Pembatalan', required: true, buttons: reasons.length <= 6, options: reasons.filter((reason) => reason.code !== 'OUTLET_NOT_FOUND' || order.pickup.outlet_pending).map((reason) => ({ value: reason.code, label: reason.label })) });
    if (preset) choice.input.value = preset;
    // Poin 8, 17, 19: on a NO LAMKOT order the bill follows the driver's last region; the phone's position is recorded with it.
    const regionOptions = [{ value: '', label: 'Pilih Posisi Terakhir' }, { value: 'LAMKOT', label: 'Masih Di Lamkot (Tanpa Biaya)' }, ...(order.cancel_regions ?? []).map((name) => ({ value: name, label: name }))];
    const position = field({ name: 'position_region', label: 'Posisi Terakhir Driver (Region)', options: regionOptions, hint: 'Pelanggan Ditagih Menurut Region Ini. Titik Koordinat HP Anda Ikut Tercatat.' });
    if (order.cancel_stage !== 'TRANSIT' && order.pickup.region_name) position.input.value = order.pickup.region_name;
    const coords: { lat?: number; lng?: number } = {};
    navigator.geolocation?.getCurrentPosition((place) => { coords.lat = place.coords.latitude; coords.lng = place.coords.longitude; }, () => undefined, { enableHighAccuracy: true, timeout: 5000, maximumAge: 30_000 });
    const positionBox = h('div', { hidden: true }, position.root);
    const note = field({ name: 'note', label: 'Penjelasan', multiline: true, maxlength: 500, hint: 'Wajib Diisi Bila Memilih "Alasan Lain".', capitalize: true, quick: ['Sudah Dihubungi Tidak Ada Jawaban', 'Alamat Tidak Ditemukan', 'Pelanggan Membatalkan'] });
    const warning = h('div', { class: 'ce-inline-notice', role: 'status', hidden: true });
    const confirm = button('Batalkan Order', { variant: 'danger', icon: 'cross', full: true });
    // Shop found closed (Cak Ed, 8 Nov 2026): the driver says how many places were visited and the ongkir fills itself. Same formula as the server.
    const places = field({ name: 'place_count', label: 'Jumlah Tempat', required: true, buttons: true, options: [1, 2, 3, 4, 5, 6].map((count) => ({ value: String(count), label: count === 1 ? '1 (Batal Tanpa Biaya)' : String(count) })), value: '1' });
    const ongkir = field({ name: 'closed_shop_fee', label: 'Ongkir', value: rupiah(0), hint: 'Terisi Otomatis Sesuai Jumlah Tempat. Jumlah 1 = Batal Tanpa Biaya.' });
    (ongkir.input as HTMLInputElement).readOnly = true;
    const closedShop = h('div', { hidden: true }, places.root, ongkir.root);
    const isClosedReason = () => choice.value() === 'MERCHANT_CLOSED' || choice.value() === 'PRODUCT_EMPTY';
    const refreshFee = () => {
      const count = Number(places.value());
      ongkir.input.value = count < 2 ? (order.cancel_no_lamkot ? 'Ditentukan Dari Posisi' : rupiah(0)) : rupiah(count < 3 ? 3000 : 7000 + (count - 3) * 2000);
      positionBox.hidden = !(order.cancel_no_lamkot && ((isClosedReason() && count < 2) || (choice.value() === 'CUSTOMER_CHANGED_MIND' && order.cancel_stage === 'TRANSIT')));
    };
    places.input.addEventListener('change', refreshFee);
    choice.input.addEventListener('change', () => {
      closedShop.hidden = !isClosedReason();
      refreshFee();
      const reason = reasons.find((item) => item.code === choice.value());
      warning.hidden = !reason || reason.fee_percent === 0;
      if (reason && reason.fee_percent > 0) warning.textContent = 'Alasan Ini Dikenakan Biaya ' + reason.fee_percent + '% Dari Ongkos Kirim (' + rupiah(Math.round(order.delivery_fee * reason.fee_percent / 100)) + ') Kepada Pelanggan.';
    });
    const dialog = openDialog({ title: 'Batalkan Order ' + order.order_code, variant: 'sheet', body: [...((order.outlet_changes ?? 0) >= 2 ? [h('div', { class: 'ce-inline-notice', role: 'status' }, h('span', null, 'Outlet Sudah Diganti ' + order.outlet_changes + ' Kali. Pembatalan Setelah Outlet Kedua Dikenakan Biaya Pembatalan Order (2 Tempat: ' + rupiah(order.cancel_fee_two_places ?? 3000) + '), Sesuai Jumlah Tempat Yang Dikunjungi.'))] : []), choice.root, closedShop, positionBox, warning, note.root], footer: confirm });
    refreshFee();
    closedShop.hidden = !isClosedReason();
    confirm.addEventListener('click', () => {
      choice.setError(null); note.setError(null);
      if (!choice.value()) { choice.setError('Pilih Alasan Pembatalan.'); return; }
      position.setError(null);
      if (!positionBox.hidden && !position.value() && choice.value() === 'CUSTOMER_CHANGED_MIND') { position.setError('Pilih Posisi Terakhir Driver.'); return; }
      void withBusy(confirm, async () => {
        const result = await sendOrKeep(order, 'driver-order-cancel', 'driver/orders/' + order.id + '/cancel', { reason_code: choice.value(), ...(note.value() ? { note: note.value() } : {}), ...(isClosedReason() ? { place_count: Number(places.value()) } : {}), ...(!positionBox.hidden && position.value() ? { position_region: position.value(), ...(coords.lat !== undefined && coords.lng !== undefined ? { position_lat: coords.lat, position_lng: coords.lng } : {}) } : {}) }, order.order_code + ' — Batalkan Order');
        if (result === 'failed') return;
        dialog.close();
        if (result !== 'sent') return;
        toast('Order Dibatalkan.', 'success');
        await load();
      }, (error) => { if (error.issues.some((issue) => issue.field === 'note')) note.setError(error.message); else toast(error.message, 'error'); });
    });
  }

  /** Only events that moved the order to a new step count as progress. Rain, route, charge and correction events carry the current
   * status as to_status and would otherwise be read as an extra step (e.g. a 2nd "Pesanan Diambil" before the 2nd outlet was reached). */
  function progressEvents(order: Detail): Detail['events'] {
    return order.events.filter((event) => event.event_type === 'order.progress' || (event.from_status !== event.to_status && event.event_type !== 'order.pickup_added'));
  }

  /** Progress steps. An order with several pickup places repeats the pickup steps for each outlet, so every stop is recorded
   * (Owner, 6 Okt 2026). An order with one place keeps the plain list. */
  function stepper(order: Detail): HTMLElement {
    const total = order.pickup_stops?.total ?? 1;
    if (total <= 1) return plainStepper(order);
    const picked = order.pickup_stops?.picked ?? 0;
    const items: { status: string; outlet?: number }[] = [{ status: 'ASSIGNED' }];
    for (let outlet = 1; outlet <= total; outlet += 1) {
      items.push({ status: 'GOING_TO_PICKUP', outlet }, { status: 'ARRIVED_PICKUP', outlet }, { status: 'PICKED_UP', outlet });
    }
    items.push({ status: 'GOING_TO_CUSTOMER' }, { status: 'ARRIVED_CUSTOMER' }, { status: 'COMPLETED' });
    // Current position: the step the order is on now; picked outlets are done before it.
    const customerStart = 1 + total * 3;
    const current = (() => {
      switch (order.status) {
        case 'ASSIGNED': case 'ACCEPTED': return 0;
        case 'GOING_TO_PICKUP': return 1 + picked * 3;
        case 'ARRIVED_PICKUP': return 2 + picked * 3;
        case 'PICKED_UP': return picked * 3;
        case 'GOING_TO_CUSTOMER': return customerStart;
        case 'ARRIVED_CUSTOMER': return customerStart + 1;
        case 'COMPLETED': return customerStart + 3;
        default: return 0;
      }
    })();
    // Each status in the events list is matched by its occurrence: the 2nd GOING_TO_PICKUP is the 2nd outlet's step.
    const seen = new Map<string, number>();
    const eventsByStatus = new Map<string, Detail['events']>();
    for (const event of progressEvents(order)) {
      if (!event.to_status) continue;
      const list = eventsByStatus.get(event.to_status) ?? [];
      list.push(event);
      eventsByStatus.set(event.to_status, list);
    }
    return h('ol', { class: 'ce-steps' }, items.map((item, index) => {
      const occurrence = seen.get(item.status) ?? 0;
      seen.set(item.status, occurrence + 1);
      const event = eventsByStatus.get(item.status)?.[occurrence];
      const state = order.status === 'CANCELLED' ? (event ? 'done' : 'idle') : order.status === 'COMPLETED' || index < current ? 'done' : index === current ? 'current' : 'idle';
      // Progress names the step only: "Menuju Alamat Outlet", "Pesanan diambil", no outlet number (Owner, 6 Okt 2026).
      // The outlet is named by its own name (KFC, Geprek Sai); "Outlet 1" only when it has none (Owner, 6 Okt 2026).
      const outletName = item.outlet ? outletNameAt(order, item.outlet) : null;
      const title = item.outlet && outletName
        ? (item.status === 'GOING_TO_PICKUP' ? 'Menuju Alamat ' : item.status === 'ARRIVED_PICKUP' ? 'Tiba Di Alamat ' : item.status === 'PICKED_UP' ? 'Pesanan Diambil · ' : '') + outletName
        : statusLabel(item.status, order.service_family, order.service_code);
      return h('li', { class: 'ce-step is-' + state, 'aria-current': state === 'current' ? 'step' : undefined },
        h('span', { class: 'ce-step-dot', 'aria-hidden': 'true' }, state === 'done' ? icon('check', { size: 12 }) : null),
        h('div', null, h('strong', null, title), event ? h('small', null, dateTime(event.occurred_at) + (event.metadata.note ? ' · ' + event.metadata.note : '')) : null));
    }));
  }

  function plainStepper(order: Detail): HTMLElement {
    const reached = new Map(progressEvents(order).filter((event) => event.to_status).map((event) => [event.to_status!, event]));
    const steps: readonly string[] = stepsOfFamily(order.service_family);
    const currentIndex = steps.indexOf(order.status);
    return h('ol', { class: 'ce-steps' }, steps.map((step, index) => {
      const event = reached.get(step);
      const state = order.status === 'CANCELLED' ? (event ? 'done' : 'idle') : index < currentIndex || order.status === 'COMPLETED' ? 'done' : index === currentIndex ? 'current' : 'idle';
      return h('li', { class: 'ce-step is-' + state, 'aria-current': state === 'current' ? 'step' : undefined },
        h('span', { class: 'ce-step-dot', 'aria-hidden': 'true' }, state === 'done' ? icon('check', { size: 12 }) : null),
        h('div', null, h('strong', null, statusLabel(step, order.service_family, order.service_code)), event ? h('small', null, dateTime(event.occurred_at) + (event.metadata.note ? ' · ' + event.metadata.note : '')) : null));
    }));
  }

  /** Name of the outlet at this position (1-based): its own name, else "Outlet/Toko/Tempat n". */
  function outletNameAt(order: Detail, position: number): string {
    return order.pickup_stops?.names?.[position - 1] ?? stopWord(order.service_code) + ' ' + position;
  }

  /** Progress can be folded away to save room (Owner, 6 Okt 2026). Open by default. */
  /** Outlet Menyusul (Cak Ed, 29 Nov 2026): the search window, or why the order waits for Admin OPS. */
  function outletSearchCard(order: Detail): HTMLElement | null {
    const approval = order.pickup.outlet_approval;
    if (approval?.status === 'PENDING') {
      return card('Menunggu Persetujuan Admin OPS', h('p', null, 'Outlet Sudah Ditetapkan, Tetapi Ongkir Naik ' + rupiah(approval.delta) + ', Lebih Dari Batas Rp20.000. Admin OPS Memeriksa Dulu; Progress Dilanjutkan Setelah Disetujui. Pelanggan Sudah Diberi Tahu.'));
    }
    if (!order.pickup.outlet_pending || ['COMPLETED', 'CANCELLED', 'FAILED'].includes(order.status)) return null;
    const rejected = approval?.status === 'REJECTED';
    const region = order.pickup.search_region ?? order.pickup.region_name ?? '—';
    const left = h('strong', null, '');
    const paint = (): void => {
      const minutes = searchMinutesLeft(order.pickup.search_started_at);
      left.textContent = minutes === null ? 'Belum Dimulai' : minutes > 0 ? minutes + ' Menit Lagi' : 'Batas 60 Menit Lewat';
    };
    paint();
    const timer = window.setInterval(() => { if (!left.isConnected) { window.clearInterval(timer); return; } paint(); }, 30_000);
    return card('Mencari Outlet', [
      rejected ? h('div', { class: 'ce-inline-notice ce-inline-notice-danger', role: 'status' }, 'Admin OPS Menolak Outlet Sebelumnya' + (approval?.status === 'REJECTED' ? '. Ongkir Kembali Seperti Semula. Cari Outlet Lain Lalu Tetapkan Lagi.' : '.')) : null,
      keyValues([['Wilayah Pencarian', region], ['Sisa Waktu', left]]),
      h('small', { class: 'ce-hint' }, order.status === 'GOING_TO_PICKUP'
        ? 'Tetapkan Outlet Saat Sudah Berada Di Depan Outlet. Lewat 60 Menit, Admin OPS Diberi Tahu. Outlet Tidak Ketemu? Batalkan Order Dengan Alasan "Outlet Tidak Ditemukan" (Tanpa Biaya Untuk Pelanggan).'
        : 'Tekan Mulai Mencari Outlet Untuk Memulai. Waktu Pencarian Dihitung Dari Saat Itu.'),
    ]);
  }

  function progressCard(order: Detail): HTMLElement {
    const count = order.pickup_stops && order.pickup_stops.total > 1 ? h('small', { class: 'ce-hint' }, stopWord(order.service_code) + ' diambil: ' + order.pickup_stops.picked + ' dari ' + order.pickup_stops.total + '.') : null;
    return h('details', { class: 'ce-card ce-fold', open: true },
      h('summary', { class: 'ce-fold-summary' }, h('strong', null, 'Progress'), count),
      stepper(order));
  }

  /** The goods row is named after the service (Cak Ed, 22 Nov 2026): Pesanan for Food/Shop, Barang for Send, Penumpang for Bike/Car. */
  function goodsWord(order: Detail): string {
    if (order.service_family === 'RIDE' || order.service_code === 'ED_BIKE' || order.service_code === 'ED_CAR') return 'Penumpang';
    if (order.service_code === 'ED_SEND') return 'Barang';
    if (order.service_code === 'ED_RANDOM') return 'Bantuan';
    return 'Pesanan';
  }

  /** Barang: the goods of every outlet, e.g. "Geprek Sai - 10 Porsi - Rp30.000"; falls back to the note of the order. */
  function goodsText(order: Detail): Child {
    const rows = (order.purchases ?? []).map((row) => {
      const name = row.name.replace(/^[^—]*— /, '');
      return h('div', null, name + ' - ' + row.quantity + ' ' + (row.unit ?? '') + ' - ' + rupiah(row.amount));
    });
    // Barang is the Detail Pesanan from the WhatsApp chat, shown in full with its line breaks (Owner, 2 Nov 2026); the purchase rows
    // only stand in when the order has no description.
    if (order.item_description?.trim()) return h('div', { class: 'ce-long-text' }, order.item_description);
    if (rows.length) return h('div', { class: 'ce-stack' }, rows);
    return '—';
  }

  /** Boncengan (Owner, 1 Nov 2026): once the order is finished, the money of each driver — their share of ongkir and charges, the commission of that share, and what is left. */
  function boncenganSplitCard(order: Detail): HTMLElement | null {
    const split = order.boncengan_split;
    if (!split || order.status !== 'COMPLETED') return null;
    const mine = order.my_role === 'BONCENGAN' ? 'partner' : 'main';
    const otherName = order.boncengan_driver ? order.boncengan_driver.name : 'Driver Lain';
    const line = (title: string, part: { gross: number; commission: number; net: number; promo?: number }, percent: number) => [
      [title + ' (' + percent + '%)', rupiah(part.gross)] as const,
      ['Setoran ' + title.toLowerCase(), '− ' + rupiah(part.commission)] as const,
      ['Bersih ' + title.toLowerCase(), rupiah(part.net)] as const,
      // A discounted order brings less cash: this part of the share is already in the saldo, so it is not split again between the drivers.
      ...(part.promo ? [['Lewat Saldo ' + title.toLowerCase(), rupiah(part.promo)] as const] : []),
    ];
    const mainTitle = mine === 'main' ? 'Anda' : otherName;
    const partnerTitle = mine === 'partner' ? 'Anda' : otherName;
    return card('Pembagian Boncengan', [
      keyValues([...line(mainTitle, split.main, split.main_percent), ...line(partnerTitle, split.partner, 100 - split.main_percent)]),
      h('small', { class: 'ce-hint ce-desc-hide' }, 'Ongkir Dan Charge Dibagi ' + split.main_percent + ':' + (100 - split.main_percent) + ' Sebelum Setoran. Omset Masing-masing Driver Mengikuti Bagiannya. Pembagian Uang Tunai Dilakukan Antar Driver.')]);
  }

  /** Code, status and service of the order beside the back arrow. */
  function orderHead(order: Detail, service: string): HTMLElement {
    return backHead(order.order_code, () => navigate('/riwayat'), { sub: [badge(statusLabel(order.status, order.service_family, order.service_code), statusTone(order.status), STATUS_ICON[order.status] ?? 'package'), h('span', null, service)] });
  }

  /** Read-only view for the second driver of a Boncengan order (Owner, 21 Okt 2026): progress, route and their own share, nothing to press. */
  function drawPartner(order: Detail): void {
    const share = order.partner_share;
    mount(host, h('div', { class: 'ce-stack' },
      orderHead(order, 'Boncengan'),
      card('Boncengan', [
        keyValues([['Driver Utama', order.boncengan_driver ? order.boncengan_driver.name + ' (' + order.boncengan_driver.code + ')' : '—'], ['Bagian Anda', share ? share.percent + '% Dari Ongkir Dan Charge = ' + rupiah(share.delivery_fee) : '—'], ['Setoran Anda', rupiah(share?.commission_amount ?? 0)]]),
        h('small', { class: 'ce-hint ce-keep' }, 'Anda Ikut Membonceng. Driver Utama Yang Memperbarui Progress Dan Menyelesaikan Order; Pembagian Tunai Dilakukan Antar Driver.')]),
      boncenganSplitCard(order),
      progressCard(order),
      card('Alamat', [keyValues([[pickupWord(order.service_code, order.service_family), order.pickup.outlet_name ? order.pickup.outlet_name : order.pickup.address + (order.pickup.region_name ? ' (' + order.pickup.region_name + ')' : '')], ...extraPlaceRows(order.pickup, pickupWord(order.service_code, order.service_family), true), ...(order.service_code === 'ED_RANDOM' ? [] : [['Tujuan', order.destination.address + (order.destination.region_name ? ' (' + order.destination.region_name + ')' : '')] as const, ...extraDestinationRows(order.destination)]), [goodsWord(order), goodsText(order)]])]),
      card('Pelanggan', keyValues([['Nama', order.customer_name]]))));
  }

  function draw(order: Detail): void {
    currentOrder = order;
    if (order.my_role === 'BONCENGAN') { drawPartner(order); return; }
    const waitingAll = forOrder(order.id);
    const next = nextStep(order);
    const terminal = order.status === 'COMPLETED' || order.status === 'CANCELLED';
    const needsReview = waitingAll.some((item) => item.status === 'conflict');
    hadQueuedProgress = waitingAll.length > 0;
    // Rotating the link is an implementation detail the driver shouldn't have to think about — these two buttons
    // each fetch a fresh link and act on it immediately (copy, or open WhatsApp), instead of a separate "buat
    // ulang" step whose result then had to be copied/sent as a second action.
    async function freshLink(): Promise<{ link: string; message: string }> {
      const { data } = await post<{ portal_url: string; portal_link: string; portal_message: string; portal_expires_at: string }>('driver/orders/' + order.id + '/portal-link', {});
      const link = data.portal_link;
      return { link, message: data.portal_message };
    }
    const copyBtn = button('Salin Link', { icon: 'file', onClick: (_event, target) => {
      void withBusy(target, async () => { const { link } = await freshLink(); await copyLink(link); });
    } });
    const waBtn = button('Kirim Via WhatsApp', { variant: 'primary', icon: 'phone', onClick: (_event, target) => {
      void withBusy(target, async () => { const { message } = await freshLink(); window.open(whatsappUrl(order.customer_whatsapp, message), '_blank', 'noopener,noreferrer'); });
    } });

    const cancelBtn = button('Cancel', { icon: 'cross', onClick: () => openCancel(order) });
    cancelBtn.classList.add('ce-btn-danger-solid');
    // Outlet Menyusul (Cak Ed, 29 Nov 2026): after Mulai Mencari Outlet the only step is Tetapkan Outlet; an ongkir rise above the limit waits for Admin OPS.
    const searching = Boolean(order.pickup.outlet_pending) && order.status === 'GOING_TO_PICKUP';
    const awaitingApproval = order.pickup.outlet_approval?.status === 'PENDING';
    const nextControl = needsReview
      ? badge('Gagal Disinkron — Buka Antrian Offline', 'danger', 'alert')
      : awaitingApproval ? badge('Menunggu Persetujuan Admin OPS', 'warning', 'progress')
      : searching && !waitingAll.length ? button('Tetapkan Outlet', { variant: 'primary', large: true, full: true, icon: 'pin', onClick: () => { void openSetOutletDialog({ id: order.id, searchRegion: order.pickup.search_region ?? order.pickup.region_name }, load); } })
      : !next ? (waitingAll.length ? badge('Menunggu Koneksi Untuk Mengirim', 'info', 'progress') : h('span'))
      : button(stepLabel(order, next), { variant: 'primary', large: true, full: true, icon: 'progress', onClick: (_event, target) => {
          if (navigator.onLine && performance.now() < progressReadyAt) { toast(PROGRESS_APPEAL, 'info'); return; }
          if (needsPhotoDialog(next, order.service_family)) openProgress(order, next);
          else void withBusy(target, () => submitProgress(order, next));
        } });
    const actionBar = terminal ? null : h('div', { class: 'ce-sticky-action' },
      next && !needsReview && !searching && !awaitingApproval ? h('small', { class: 'ce-hint ce-progress-appeal' }, PROGRESS_APPEAL) : null,
      h('div', { class: 'ce-sticky-action-row' }, cancelBtn, nextControl));

    mount(host, h('div', { class: 'ce-stack ce-has-sticky' },
      orderHead(order, (SERVICE_LABEL[order.service_code ?? ''] ?? order.service_code ?? '').replace(/^Layanan /, '')),
      order.status === 'CANCELLED' ? card('Dibatalkan', keyValues([['Alasan', reasons.find((item) => item.code === order.cancellation_reason)?.label ?? order.cancellation_reason ?? '—'], ['Biaya Pembatalan', rupiah(order.cancellation_fee)]])) : null,
      shownFromCache ? h('small', { class: 'ce-hint ce-keep' }, 'Tidak Ada Sinyal. Ini Data Order Terakhir Yang Tersimpan Di HP; Perubahan Anda Disimpan Dan Terkirim Otomatis.') : null,
      waitingAll.length ? card('Menunggu Sinkron', h('div', { class: 'ce-list' }, waitingAll.map((item) => h('article', { class: 'ce-list-item' }, h('div', null, h('strong', null, item.label), h('br', null), h('small', { class: item.status === 'conflict' ? 'ce-hint-danger' : 'ce-hint' }, item.status === 'conflict' ? item.error ?? 'Gagal Disinkronkan.' : 'Disimpan ' + dateTime(new Date(item.queuedAt).toISOString()) + ' · Menunggu Koneksi')))))) : null,
      order.correction && !order.correction.confirmed_at ? card('Order Dikoreksi Admin', h('div', { class: 'ce-stack' },
        h('p', null, 'Total Pelanggan Berubah Dari ' + rupiah(order.correction.before?.total_amount ?? 0) + ' Menjadi ' + rupiah(order.correction.after?.total_amount ?? 0) + (order.correction.reason ? ' (' + order.correction.reason + ')' : '') + '. Selisihnya Diselesaikan Langsung Dengan Pelanggan; Setoran Di Saldo Anda Sudah Disesuaikan.'),
        button('Konfirmasi Koreksi', { variant: 'primary', icon: 'check', full: true, onClick: (_event, target) => { void withBusy(target, async () => { await post('driver/orders/' + order.id + '/correction-confirm', {}); toast('Koreksi Dikonfirmasi.', 'success'); await load(); }); } }))) : null,
      order.cancel_requested_at && !terminal ? card('Pelanggan Minta Batal', h('div', { class: 'ce-stack' }, h('p', null, 'Pelanggan Meminta Pembatalan. Konfirmasi Dengan Memilih Posisi Terakhir Anda; Pelanggan Ditagih Menurut Region Itu.'), button('Konfirmasi Pembatalan', { variant: 'danger', icon: 'cross', full: true, onClick: () => openCancel(order, 'CUSTOMER_CHANGED_MIND') }))) : null,
      outletSearchCard(order),
      progressCard(order),
      card('Pelanggan', [
        keyValues([['Nama', order.customer_name], ['WhatsApp', order.customer_whatsapp], [order.service_code === 'ED_RANDOM' ? 'Lokasi Bantuan' : 'Tujuan', order.destination.address + (order.destination.region_name ? ' (' + order.destination.region_name + ')' : '')], ...extraDestinationRows(order.destination)]),
        h('div', { class: 'ce-actions ce-actions-row' },
          chatButton(order),
          order.has_merchant ? merchantChatButton(order) : null,
          h('a', { class: 'ce-btn ce-btn-secondary ce-btn-sm', href: 'https://wa.me/' + order.customer_whatsapp.replace(/[^0-9]/g, ''), target: '_blank', rel: 'noopener noreferrer' }, icon('phone', { size: 16 }), 'WhatsApp'),
          order.customer_location ? h('a', { class: 'ce-btn ce-btn-secondary ce-btn-sm', href: 'https://www.google.com/maps/dir/?api=1&destination=' + order.customer_location.latitude + ',' + order.customer_location.longitude, target: '_blank', rel: 'noopener noreferrer' }, icon('route', { size: 16 }), 'Rute Ke Pelanggan') : null),
        order.customer_location ? h('small', { class: 'ce-hint ce-keep' }, 'Lokasi Dibagikan Pelanggan ' + dateTime(order.customer_location.shared_at) + '.') : null]),
      // Poin 4 (Cak Ed, 22 Nov 2026): one numbered row per place with its own Ganti Outlet / Ganti Alamat button.
      card('Alamat', [placesBlock(order), keyValues([[goodsWord(order), goodsText(order)], ...(order.scheduled_pickup_at ? [['Jadwal Jemput', dateTime(order.scheduled_pickup_at)] as const] : []), ['Catatan', order.notes ?? '—']]), canEditAddress(order) && !order.pickup.outlet_pending ? button('Ubah Alamat Pembelian', { icon: 'edit', size: 'sm', variant: 'ghost', onClick: () => openEditAddress(order) }) : null]),
      validationCard(order),
      // Tambah tempat stays until Tiba di Customer (Owner, 2 Nov 2026), for Food, Shop and Send orders.
      canAddPlace(order) && !order.pickup.outlet_pending
        ? h('div', { class: 'ce-actions-row' }, button('Tambah Tempat', { icon: 'plus', onClick: () => void openAddPlace(order) }))
        : null,
      // Pembelian under Alamat, then the charge breakdown under it (Owner, 4 Okt 2026; per outlet 6 Okt 2026).
      purchaseCard(order),
      // Rute & Ongkir Tempat sits right above Rincian Charge (Owner, 2 Nov 2026), once the order has an added place.
      order.route_plan && order.route_plan.stops.length > 2
        ? routePlanCard({ view: order.route_plan, endpoint: 'driver/orders/' + order.id + '/route-plan', editable: !['COMPLETED', 'CANCELLED', 'FAILED'].includes(order.status), onSaved: () => void load() })
        : null,
      chargeCard(order),
      ...itemCheckCards(order.item_checks, order.item_check),
      boncenganSplitCard(order),
      card('Tagihan Pelanggan', [
        keyValues([['Total', rupiah(order.status === 'CANCELLED' ? order.cancellation_fee : order.total_amount)]]),
        h('small', { class: 'ce-hint' }, order.boncengan
          ? 'Boncengan Dengan ' + (order.boncengan_driver?.name ?? 'Driver Lain') + ': Ongkir 2,5x Dibagi ' + order.boncengan.main_percent + ':' + (100 - order.boncengan.main_percent) + '. Setoran Anda ' + order.commission_percent + '% Dari Bagian Anda = ' + rupiah(order.commission_amount - Math.round(order.commission_amount * (100 - order.boncengan.main_percent) / 100)) + '.'
          : 'Setoran Anda ' + order.commission_percent + '% Dari Ongkos Kirim = ' + rupiah(order.commission_amount) + '.'),
        !['COMPLETED', 'CANCELLED', 'FAILED'].includes(order.status)
          ? (order.boncengan ? button('Batalkan Boncengan', { variant: 'secondary', full: true, onClick: (_event, target) => { void removeBoncengan(order, target); } }) : button('Tandai Boncengan', { variant: 'secondary', icon: 'user', full: true, onClick: () => void openBoncenganDialog(order) }))
          : null,
      ]),
      order.status === 'COMPLETED' && order.customer_rating !== undefined ? card('Rating Dari Pelanggan', order.customer_rating
        ? [h('div', { class: 'ce-row-between' }, h('strong', null, '★'.repeat(order.customer_rating.score) + '☆'.repeat(5 - order.customer_rating.score)), h('small', { class: 'ce-muted' }, order.customer_rating.score + ' Dari 5')), order.customer_rating.review ? h('p', null, '“' + order.customer_rating.review + '”') : h('p', { class: 'ce-muted ce-keep' }, 'Tanpa Ulasan Tertulis.')]
        : [h('p', { class: 'ce-muted ce-keep' }, 'Pelanggan Belum Memberi Rating.')]) : null,
      card('Pembayaran', [
        keyValues([['Metode', PAYMENT_LABEL[order.payment_method] ?? order.payment_method], ['Status', PAYMENT_STATUS_LABEL[order.payment_status] ?? order.payment_status], ...(order.delivery_fee_payer ? [['Pembayar Ongkir', order.delivery_fee_payer === 'SENDER' ? 'Pengirim' : 'Penerima'] as const] : []), ['Invoice', order.invoice ? order.invoice.number + ' (' + order.invoice.status + ')' : '—']]),
        order.payment?.proof_file_id ? authImage(order.payment.proof_file_id, 'Bukti Transfer') : null,
        canChangePayment(order) ? button('Ubah Pembayaran', { variant: 'secondary', full: true, onClick: () => openPaymentDialog(order) }) : null,
        order.delivery_fee_payer && canChangePayment(order) ? button('Ubah Pembayar Ongkir', { variant: 'secondary', full: true, onClick: () => openFeePayerDialog(order) }) : null,
      ]),
      card('Link Invoice Pelanggan', [h('p', { class: 'ce-muted ce-desc-hide' }, 'Pelanggan Membuka Invoice Dan Progress Lewat Link Ini Tanpa Login.'),
        h('div', { class: 'ce-two' }, copyBtn, waBtn),
        order.status === 'COMPLETED' && order.invoice ? button('Unduh Invoice', { icon: 'download', full: true, onClick: (_event, target) => { void withBusy(target, () => downloadInvoice(order)); } }) : null]),
      order.status === 'COMPLETED' ? button('Kembali Ke Beranda', { variant: 'primary', full: true, onClick: () => navigate('/beranda') }) : null,
      actionBar));
  }
}
