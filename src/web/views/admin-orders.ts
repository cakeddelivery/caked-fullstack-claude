import { orderDetailLabel, orderDetailText } from '../../shared/order-detail.js';
import { CASH_KIND_LABEL, type CashDetail } from '../../shared/cash-service.js';
import { cashBlock } from './cash-service.js';
import type { AppContext } from '../session.js';
import { liveRefresh } from '../ui/realtime.js';
import { get, patch, post, type PageInfo } from '../ui/api.js';
import { badge, button, card, countLabel, dataTable, emptyState, errorState, field, formDialog, keyValues, openDialog, pageHead, skeleton, tabCount, toast, wideNote, withBusy } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { authImage } from '../ui/files.js';
import { cameraField } from '../ui/camera-field.js';
import { photoField } from './register.js';
import { dateTime, lineLabel, lineMoney, rupiah } from '../ui/format.js';
import { type Family, PAYMENT_LABEL, PAYMENT_STATUS_LABEL, STATUS_ICON, STATUS_LABEL, statusLabel, statusTone } from './order-meta.js';
import { orderProgressCard, progressSteps } from './order-progress.js';
import { isProgressEvent } from '../../shared/order-progress.js';
import { deliveryFeeChangeText, distanceText, regionCheckView, regionEventText, regionPlaceWord, type RegionChosenEvent, type RegionFlag, type RegionPlaceView } from '../../shared/region-check.js';
import { chatDayGroups, type ChatMessage } from './chat-ui.js';
import { extraDestinationRows, extraPlaceRows, itemCheckCards, type ExtraDestination, type ExtraPlace, type ItemCheckView } from './order-extras.js';
import { pageSize } from '../ui/paging.js';
import { pager } from '../ui/pager.js';
import { orderFilterBar } from '../ui/order-filter.js';
import { RAIN_EVENT_LABEL, rainCard, type RainChangeView, type RainOrderView } from './admin-rain-card.js';
import { routePlanCard, type RoutePlanView } from './route-plan-card.js';
import { mapLink } from '../ui/map-link.js';
import { routeQuery } from '../ui/router.js';
import { withRegionList } from '../ui/outlet-point-tools.js';

export type Row = {
  id: string; order_code: string; status: string; customer_name: string; destination: { address: string; region_name: string | null; additional?: ExtraDestination[] }; service_name?: string | null; total_amount: number; delivery_fee?: number; additional_charge?: number; product_subtotal?: number; promo_discount?: number; reward_discount?: number; payment_method: string; payment_status: string;
  created_at: string; auto_completed?: boolean; requested?: { driver_id: string | null; gender: string | null } | null; driver_name: string | null; driver_username?: string | null; driver_code: string | null; converted_by_name?: string | null; assignment_mode?: string | null; invoice: { number: string; status: string } | null;
  region_flags?: RegionFlag[];
};
type Detail = Row & {
  cash?: CashDetail | null;
  service_code?: string | null; service_family?: Family | null; pickup_stops?: { total: number; picked: number; names?: (string | null)[] };
  region_places?: RegionPlaceView[]; region_check_exempt?: boolean;
  customer_whatsapp: string; pickup: { goods?: { count: number; unit: string }; address: string; region_name: string | null; additional?: ExtraPlace[]; outlet_pending?: boolean; search_region?: string | null; search_started_at?: string | null; outlet_approval?: { status: 'PENDING' | 'APPROVED' | 'REJECTED'; delta: number; at: string } | null }; item_check?: ItemCheckView | null; item_checks?: ItemCheckView[]; item_description: string | null; notes: string | null; scheduled_pickup_at?: string | null; delivery_fee: number; additional_charge: number; reward_discount: number;
  commission_percent?: number; commission_amount?: number; cancellation_reason: string | null; cancellation_fee: number;
  lines: { kind: string; label: string; amount: number }[]; events: { id: string; from_status?: string | null; to_status: string | null; event_type: string; occurred_at: string; actor_type: string; metadata: { note?: string | null; reason_code?: string | null; region_distance_m?: number; delivery_fee_before?: number | null; delivery_fee_after?: number | null } }[];
  payment: { proof_file_id: string | null; claim_status: string } | null;
  route_plan?: RoutePlanView | null;
  progress_locations?: { id: string; progress_type: string; recorded_at: string; latitude: number | null; longitude: number | null; accuracy_m: number | null; source: string; reference: { label: string; latitude: number; longitude: number } | null; distance_m: number | null }[];
  completed_at?: string | null; charge_flags?: { rain: boolean; round_trip: boolean; parking_amount: number }; pending_fee_correction?: { delivery_fee: number; current_fee: number; reason: string; at: string } | null; rain_request?: { status: 'PENDING' | 'REVIEWED'; photo_file_id: string | null; requested_at: string } | null;
  rain_identified?: RainOrderView['rain_identified']; rain_changes?: RainChangeView[];
};

type Reason = { code: string; label: string; fee_percent: number };

/** Total Tagihan; a discount (promo or free-ongkir reward) is shown under it so the three money columns still add up on screen. */
function totalCell(row: Row): HTMLElement {
  const discount = (row.promo_discount ?? 0) + (row.reward_discount ?? 0);
  return h('div', { class: 'ce-total-cell' }, h('strong', null, rupiah(row.total_amount)), discount > 0 ? h('small', { class: 'ce-muted' }, 'Diskon - ' + rupiah(discount)) : null,
    wideNote('Ongkir ' + rupiah((row.delivery_fee ?? 0) + (row.additional_charge ?? 0)), ...(row.product_subtotal ? ['Pembelian ' + rupiah(row.product_subtotal)] : [])));
}

/** Ops cancels with the same structured reasons as drivers; a reason with a fee shows it before confirming. */
function openCancel(orderId: string, code: string, onDone: () => void): void {
  const reasonField = field({ name: 'reason_code', label: 'Alasan Pembatalan', required: true, options: [] });
  const note = field({ name: 'note', label: 'Catatan', multiline: true, maxlength: 500, hint: 'Wajib Untuk Alasan Lain.', capitalize: true });
  const hint = h('p', { class: 'ce-muted' });
  let reasons: Reason[] = [];
  void get<Reason[]>('admin/order-cancel-reasons').then(({ data }) => {
    reasons = data;
    for (const item of data) reasonField.input.append(h('option', { value: item.code }, item.label + (item.fee_percent ? ' (biaya ' + item.fee_percent + '% Ongkir)' : '')));
  });
  reasonField.input.addEventListener('change', () => {
    const chosen = reasons.find((item) => item.code === reasonField.value());
    hint.textContent = chosen && chosen.fee_percent ? 'Pelanggan Ditagih ' + chosen.fee_percent + '% Dari Ongkos Kirim Sebagai Biaya Pembatalan.' : '';
  });
  formDialog({
    title: 'Batalkan ' + code, fields: [reasonField, note], submitLabel: 'Batalkan Order', successMessage: 'Order Dibatalkan.',
    intro: 'Pembatalan Tidak Dapat Dibatalkan Kembali. Driver Akan Dibebaskan Dari Order Ini.',
    onSubmit: async () => { await post('admin/orders/' + orderId + '/cancel', { reason_code: reasonField.value(), ...(note.value() ? { note: note.value() } : {}) }); onDone(); },
  }).root.querySelector('.ce-form')?.insertBefore(hint, note.root);
}

type DriverOption = { id: string; driver_code: string; full_name: string; bid_status: string; operational_state?: string };

/** Manual dispatch (Owner decision, 27 Sep 2026): Admin picks one driver for an order still waiting at
 * WAITING_ADMIN. The automatic offer/broadcast dispatch from SITEMAP_FINAL.md stays deferred; this only
 * covers picking a single driver by hand, e.g. for orders that came in through the Customer marketplace. */
function openAssignDriver(orderId: string, orderCode: string, onDone: () => void): void {
  const driverField = field({ name: 'driver_id', label: 'Pilih Driver', required: true, options: [] });
  void get<DriverOption[]>('admin/drivers?status=ACTIVE&limit=100').then(({ data }) => {
    // Only ON BID drivers, including those still on an order (Cak Ed, 16 Nov 2026).
    for (const item of data.filter((driver) => driver.bid_status === 'ON_BID')) driverField.input.append(h('option', { value: item.id }, item.driver_code + ' — ' + item.full_name + (item.operational_state && item.operational_state !== 'STAY' ? ' (Sedang Jalan)' : ' (Siap)')));
  });
  formDialog({
    title: 'Tugaskan Driver Untuk ' + orderCode, fields: [driverField], submitLabel: 'Tugaskan', successMessage: 'Driver Berhasil Ditugaskan.',
    intro: 'Order Akan Berpindah Ke Status "Order Diterima" Atas Nama Driver Yang Dipilih.',
    onSubmit: async () => { await post('admin/orders/' + orderId + '/assign-driver', { driver_id: driverField.value() }); onDone(); },
  });
}

/** Admin watches the driver-merchant chat of Food/Shop orders (read only; Cak Ed, 16 Nov 2026, poin 11). Hidden when there are no messages. */
function merchantChatCard(orderId: string): HTMLElement {
  const host = h('div', { hidden: true });
  void get<ChatMessage[]>('admin/orders/' + orderId + '/merchant-messages').then(({ data }) => {
    if (!data.length) return;
    mount(host, card('Chat Driver Dan Merchant', h('div', { class: 'ce-list ce-chat-list' }, chatDayGroups(data, () => false))));
    host.hidden = false;
  }, () => undefined);
  return host;
}

/**
 * Outlet Menyusul (Cak Ed, 29 Nov 2026): the customer left the outlet to the driver. Shows the search, and when the outlet the driver set raised the
 * ongkir above Rp20.000, the driver waits here for Admin OPS, HRD or Owner to approve it or send the driver back to searching.
 */
function outletCard(detail: Detail, canDecide: boolean, onDone: () => void): HTMLElement | null {
  const approval = detail.pickup.outlet_approval;
  const pending = approval?.status === 'PENDING';
  if (!pending && !detail.pickup.outlet_pending) return null;
  const decide = (approve: boolean): void => {
    const note = field({ name: 'note', label: 'Catatan Untuk Driver (Opsional)', multiline: true, maxlength: 300, capitalize: true, ...(approve ? {} : { hint: 'Driver Kembali Mencari Outlet Dan Ongkir Dikembalikan Seperti Sebelum Outlet Ditetapkan.' }) });
    formDialog({
      title: approve ? 'Setujui Outlet' : 'Tolak Outlet', fields: [note], submitLabel: approve ? 'Setujui' : 'Tolak', successMessage: approve ? 'Outlet Disetujui. Driver Bisa Melanjutkan.' : 'Outlet Ditolak. Driver Kembali Mencari.',
      onSubmit: async () => { await post('admin/orders/' + detail.id + '/outlet-approval', { approve, ...(note.value() ? { note: note.value() } : {}) }); onDone(); },
    });
  };
  return card(pending ? 'Outlet Menunggu Persetujuan' : 'Mencari Outlet', h('div', { class: 'ce-stack' },
    pending
      ? h('p', null, 'Driver Menetapkan ' + (detail.pickup as { outlet_name?: string | null }).outlet_name + ' (' + (detail.pickup.region_name ?? '—') + '). Ongkir Naik ' + rupiah(approval!.delta) + ', Lebih Dari Batas Rp20.000. Driver Belum Bisa Melanjutkan Progress. Pelanggan Sudah Diberi Tahu Lewat WhatsApp.')
      : h('p', null, 'Pelanggan Menyerahkan Pilihan Outlet Ke Driver. Mencari Di Region ' + (detail.pickup.search_region ?? detail.pickup.region_name ?? '—') + (detail.pickup.search_started_at ? ', Dimulai ' + dateTime(detail.pickup.search_started_at) : ', Belum Dimulai') + '. Lewat 60 Menit Semua Admin Diberi Tahu.'),
    pending && canDecide ? h('div', { class: 'ce-actions-row' }, button('Setujui', { icon: 'check', onClick: () => decide(true) }), button('Tolak', { variant: 'secondary', icon: 'x', onClick: () => decide(false) })) : null));
}

/** Poin 16: a driver's manual rain charge (photo and position) waits here for Ops Admin or HRD. */
function rainRequestCard(detail: Detail, canDecide: boolean, onDone: () => void): HTMLElement | null {
  const request = detail.rain_request;
  if (!request || request.status !== 'PENDING') return null;
  const decide = (approve: boolean): void => {
    const note = field({ name: 'note', label: 'Catatan Untuk Driver (Opsional)', multiline: true, maxlength: 300, capitalize: true });
    formDialog({
      title: approve ? 'Setujui Charge Hujan' : 'Tolak Charge Hujan', fields: [note], submitLabel: approve ? 'Setujui' : 'Tolak', successMessage: approve ? 'Charge Hujan Disetujui.' : 'Pengajuan Ditolak.',
      onSubmit: async () => { await post('admin/orders/' + detail.id + '/rain-review', { approve, ...(note.value() ? { note: note.value() } : {}) }); onDone(); },
    });
  };
  return card('Pengajuan Charge Hujan', h('div', { class: 'ce-stack' },
    h('small', { class: 'ce-hint' }, 'Diajukan Driver ' + dateTime(request.requested_at) + ' Karena Data Cuaca Tidak Mendeteksi Hujan. Cek Foto Berikut.'),
    request.photo_file_id ? authImage(request.photo_file_id, 'Foto Hujan Dari Driver') : null,
    canDecide ? h('div', { class: 'ce-actions-row' }, button('Setujui', { icon: 'check', onClick: () => decide(true) }), button('Tolak', { variant: 'secondary', icon: 'x', onClick: () => decide(false) })) : null));
}

/** N12: an ongkir change above Rp10.000 or 20% waits here for Admin Finance or Owner. */
function pendingFeeBlock(detail: Detail, canApprove: boolean, onDone: () => void): HTMLElement | null {
  const pending = detail.pending_fee_correction;
  if (!pending) return null;
  const decide = (decision: 'APPROVE' | 'REJECT') => async () => { try { await post('admin/orders/' + detail.id + '/correction-review', { decision }); toast(decision === 'APPROVE' ? 'Koreksi Disetujui.' : 'Koreksi Ditolak.', 'success'); onDone(); } catch (error) { toast(error instanceof Error ? error.message : 'Gagal.', 'error'); } };
  return h('div', { class: 'ce-stack' },
    h('small', { class: 'ce-hint' }, 'Menunggu Persetujuan: Ongkir Rp' + pending.current_fee.toLocaleString('id-ID') + ' Menjadi Rp' + pending.delivery_fee.toLocaleString('id-ID') + '. Alasan: ' + pending.reason),
    canApprove ? h('div', { class: 'ce-actions-row' }, button('Setujui', { icon: 'check', onClick: () => { void decide('APPROVE')(); } }), button('Tolak', { variant: 'danger', icon: 'cross', onClick: () => { void decide('REJECT')(); } })) : h('small', { class: 'ce-hint ce-desc-hide' }, 'Admin Keuangan Atau Owner Yang Menyetujui.'));
}

/** Completed orders: Ops Admin and HRD correct ongkir, charge hujan, pulang pergi and parkir within 7 days; the driver's saldo follows (Cak Ed, 16 Nov 2026, poin 9). */
function openCompletedCorrection(detail: Detail, onDone: () => void): void {
  const flags = detail.charge_flags ?? { rain: false, round_trip: false, parking_amount: 0 };
  const yesNo = [{ value: 'false', label: 'Tidak' }, { value: 'true', label: 'Ya' }];
  const fee = field({ name: 'delivery_fee', label: 'Ongkir (Rp)', type: 'number', inputmode: 'numeric', min: 0, value: String(detail.delivery_fee), hint: 'Kelipatan Rp1.000.' });
  const rain = field({ name: 'rain', label: 'Charge Hujan', options: yesNo, value: String(flags.rain) });
  const trip = field({ name: 'round_trip', label: 'Pulang Pergi', options: yesNo, value: String(flags.round_trip) });
  const parking = field({ name: 'parking_amount', label: 'Parkir Total (Rp)', type: 'number', inputmode: 'numeric', min: 0, value: String(flags.parking_amount) });
  const reason = field({ name: 'reason', label: 'Alasan Koreksi', required: true, multiline: true, maxlength: 300, minlength: 3, capitalize: true, hint: 'Tercatat Di Riwayat Order Dan Log Audit.' });
  formDialog({
    title: 'Koreksi Order Selesai ' + detail.order_code, fields: [fee, rain, trip, parking, reason], submitLabel: 'Simpan Koreksi', successMessage: 'Koreksi Tersimpan. Saldo Driver Disesuaikan.',
    intro: 'Hanya Bisa Sampai 7 Hari Setelah Order Selesai. Komisi Driver Dihitung Ulang Dan Selisihnya Masuk Saldo Driver. Selisih Dengan Pelanggan Diselesaikan Driver Sendiri, Perusahaan Tidak Menanggung.',
    onSubmit: async () => {
      const body: Record<string, string | number | boolean> = { reason: reason.value() };
      if (Number(fee.value()) !== detail.delivery_fee) body.delivery_fee = Number(fee.value());
      if ((rain.value() === 'true') !== flags.rain) body.rain = rain.value() === 'true';
      if ((trip.value() === 'true') !== flags.round_trip) body.round_trip = trip.value() === 'true';
      if (Number(parking.value()) !== flags.parking_amount) body.parking_amount = Number(parking.value());
      const result = await post('admin/orders/' + detail.id + '/correct-completed', body) as { pending_approval?: boolean } | undefined;
      if (result?.pending_approval) toast('Perubahan Ongkir Di Atas Rp10.000 Atau 20% Menunggu Persetujuan Admin Keuangan Atau Owner.', 'success');
      onDone();
    },
  });
}

/** Ganti Outlet / Ganti Alamat by Ops Admin or HRD, also after the order is completed (Cak Ed, 22 Nov 2026, poin 10). */
function openPlaceChange(detail: Detail, onDone: () => void): void {
  const places = [
    ...[detail.pickup as { address: string; outlet_name?: string | null }, ...(detail.pickup.additional ?? [])].map((place, index) => ({ value: 'PICKUP:' + index, label: 'Jemput/Outlet ' + (index + 1) + ': ' + (place.outlet_name ? place.outlet_name + ' - ' : '') + place.address })),
    ...[detail.destination, ...(detail.destination.additional ?? [])].map((place, index) => ({ value: 'DESTINATION:' + index, label: 'Tujuan ' + (index + 1) + ': ' + place.address })),
  ];
  const place = field({ name: 'place', label: 'Tempat', required: true, options: places, value: places[0]?.value ?? '' });
  const reason = field({ name: 'reason', label: 'Alasan', required: true, options: [
    { value: 'TUTUP', label: 'Outlet Tutup' }, { value: 'MENU_HABIS', label: 'Menu Habis' }, { value: 'TIDAK_DITEMUKAN', label: 'Outlet Tidak Ditemukan' },
    { value: 'PINDAH_PELANGGAN', label: 'Pelanggan Minta Pindah' }, { value: 'ALAMAT_TIDAK_DITEMUKAN', label: 'Alamat Tidak Ditemukan' }, { value: 'TIDAK_ADA_ORANG', label: 'Tidak Ada Orang' },
  ], hint: 'Outlet Food/Shop Memakai Alasan Outlet; Lainnya Memakai Alasan Alamat.' });
  const action = field({ name: 'action', label: 'Tindakan', buttons: true, options: [{ value: 'CHANGE', label: 'Ganti' }, { value: 'REMOVE', label: 'Hapus Tempat Tambahan' }], value: 'CHANGE' });
  const name = field({ name: 'outlet_name', label: 'Nama Outlet Baru (Food/Shop)', maxlength: 160, capitalize: true });
  const address = field({ name: 'address', label: 'Alamat Baru', multiline: true, maxlength: 500, capitalize: true });
  const region = field({ name: 'region_name', label: 'Region Baru (Kosongkan Bila Tetap)', maxlength: 120 });
  withRegionList(region);
  const photo = cameraField({ label: 'Foto Bukti', hint: 'Ambil Foto Dari Kamera.', shutterOutside: true });
  const save = button('Simpan Perubahan', { variant: 'primary', icon: 'check', full: true });
  const dialog = openDialog({ title: 'Ganti Outlet / Alamat ' + detail.order_code, variant: 'sheet', body: [h('small', { class: 'ce-hint ce-desc-hide' }, 'Ongkir Dihitung Ulang Dari Region Tempat Baru. Order Selesai: Selisih Komisi Masuk Saldo Driver (Maks. 7 Hari).'), place.root, reason.root, action.root, name.root, address.root, region.root, photo.root], footer: [photo.shutter ?? null, save], onClose: () => photo.stop() });
  save.addEventListener('click', () => {
    const [target, index] = place.value().split(':');
    const remove = action.value() === 'REMOVE';
    const image = photo.value();
    if (!reason.value()) { reason.setError('Pilih Alasan.'); return; }
    if (!remove && address.value().trim().length < 5) { address.setError('Isi Alamat Baru, Minimal 5 Karakter.'); return; }
    if (!image) { toast('Ambil Foto Bukti Terlebih Dahulu.', 'error'); return; }
    void withBusy(save, async () => {
      await post('admin/orders/' + detail.id + '/places/change', { target, place_index: Number(index), reason: reason.value(), photo: image, ...(remove ? { remove: true } : { address: address.value().trim(), ...(name.value().trim() ? { outlet_name: name.value().trim() } : {}), ...(region.value().trim() ? { region_name: region.value().trim() } : {}) }) }, { timeoutMs: 30_000 });
      toast('Tempat Diperbarui. Ongkir Dihitung Ulang.', 'success');
      dialog.close();
      onDone();
    }, (error) => toast(error.message, 'error'));
  });
}

/** Corrects text fields only; prices, driver and status stay untouched. */
function openCorrection(detail: { id: string; order_code: string; customer_name: string; pickup: { address: string }; destination: { address: string }; item_description: string | null; notes: string | null; service_code?: string | null }, onDone: () => void): void {
  const name = field({ name: 'customer_name', label: 'Nama Pelanggan', maxlength: 120, value: detail.customer_name, capitalize: true });
  const pickup = field({ name: 'pickup_address', label: 'Alamat Jemput', multiline: true, maxlength: 500, value: detail.pickup.address, capitalize: true });
  const destination = field({ name: 'destination_address', label: 'Alamat Tujuan', multiline: true, maxlength: 500, value: detail.destination.address, capitalize: true });
  const item = field({ name: 'item_description', label: orderDetailLabel(detail.service_code), multiline: true, maxlength: 1000, value: detail.item_description ?? '', capitalize: true });
  const notes = field({ name: 'notes', label: 'Catatan', multiline: true, maxlength: 1000, value: detail.notes ?? '', capitalize: true });
  const reason = field({ name: 'reason', label: 'Alasan Koreksi', required: true, maxlength: 300, minlength: 3, capitalize: true });
  formDialog({
    title: 'Koreksi ' + detail.order_code, fields: [name, pickup, destination, item, notes, reason], submitLabel: 'Simpan Koreksi', successMessage: 'Koreksi Tersimpan Dan Tercatat Di Riwayat Order.',
    about: 'Hanya Data Teks Yang Dapat Dikoreksi. Ongkir, Produk, Driver, Dan Status Tidak Berubah.',
    onSubmit: async () => {
      const body: Record<string, string | null> = { reason: reason.value() };
      if (name.value() && name.value() !== detail.customer_name) body.customer_name = name.value();
      if (pickup.value() && pickup.value() !== detail.pickup.address) body.pickup_address = pickup.value();
      if (destination.value() && destination.value() !== detail.destination.address) body.destination_address = destination.value();
      if (item.value() !== (detail.item_description ?? '')) body.item_description = item.value() || null;
      if (notes.value() !== (detail.notes ?? '')) body.notes = notes.value() || null;
      await patch('admin/orders/' + detail.id, body);
      onDone();
    },
  });
}

/** Handled by Admin: the transfer from the rekening Cak Ed, kept on the order. */
function cashProofDialog(orderId: string, onDone: () => void): void {
  const photo = photoField('cash_admin_proof', 'Bukti Transfer Dari Rekening Cak Ed', { required: true });
  const save = button('Simpan Bukti Transfer', { variant: 'primary', icon: 'check', full: true });
  const dialog = openDialog({ title: 'Bukti Transfer', variant: 'sheet', body: [photo.root], footer: save });
  save.addEventListener('click', () => {
    const image = photo.value();
    if (!image) { toast('Pilih Foto Bukti Transfer.', 'error'); return; }
    void withBusy(save, async () => { await post('admin/orders/' + orderId + '/cash-proof', { photo: image }, { timeoutMs: 30_000 }); toast('Bukti Transfer Tersimpan.', 'success'); dialog.close(); onDone(); });
  });
}

export function openOrder(row: Row, app: AppContext, onChanged: () => void): void {
  const body = h('div', { class: 'ce-stack' }, skeleton(4));
  const dialog = openDialog({ title: row.order_code, body, variant: 'drawer' });
  void (async () => {
    try {
      const { data } = await get<Detail>('admin/orders/' + row.id);
      const isRandom = (data.service_name ?? row.service_name) === 'Ed-Random';
      const onePlace = isRandom || Boolean(data.cash);
      const placeLabel = isRandom ? 'Lokasi Bantuan' : data.cash ? (data.cash.kind === 'SETOR' ? 'Alamat Pengambilan Dana' : 'Alamat Pengantaran Dana') : 'Tujuan';
      mount(body,
        h('div', { class: 'ce-badges' }, badge(statusLabel(data.status, data.service_family, data.service_code), statusTone(data.status), STATUS_ICON[data.status] ?? 'package'), data.auto_completed ? badge('Selesai Otomatis', 'warning') : null, data.requested?.driver_id ? badge('Driver Dipilih Pelanggan', 'info') : null, data.invoice ? badge(data.invoice.number + ' · ' + data.invoice.status, 'brand', 'file') : null),
        orderProgressCard(progressSteps({
          status: data.status, service_code: data.service_code, service_family: data.service_family, stops: data.pickup_stops,
          events: data.events.filter(isProgressEvent).map((event) => ({ status: event.to_status, at: event.occurred_at, note: event.metadata.note })),
        }), { key: 'order:' + data.id }),
        card('Ringkasan', keyValues([
          ['Driver', (data.driver_name ?? '—') + (data.driver_code ? ' (' + data.driver_code + ')' : '')], ...(data.converted_by_name ? [['Diconvert Admin Bertugas', data.converted_by_name] as const] : []), ...(data.assignment_mode ? [['Penunjukan', data.assignment_mode === 'AUCTION_GACOR' ? 'Lelang Gacor Dulu' : 'Admin Tunjuk Driver'] as const] : []), ['Pelanggan', data.customer_name + ' · ' + data.customer_whatsapp],
          ...(onePlace ? [] : [['Jemput', data.pickup.address] as const, ...extraPlaceRows(data.pickup)]), [placeLabel, data.destination.address + (data.destination.region_name ? ' (' + data.destination.region_name + ')' : '')], ...extraDestinationRows(data.destination),
          [orderDetailLabel(data.service_code), orderDetailText(data.service_code, data.item_description)], ...(data.pickup.goods ? [['Jumlah Barang', data.pickup.goods.count + ' ' + data.pickup.goods.unit] as const] : []), ['Catatan', data.notes ?? '—'], ...(data.scheduled_pickup_at ? [[isRandom ? 'Jadwal Bantuan' : 'Jadwal Jemput', dateTime(data.scheduled_pickup_at)] as const] : []), ['Dibuat', dateTime(data.created_at)],
        ])),
        data.cash ? card(CASH_KIND_LABEL[data.cash.kind], h('div', { class: 'ce-stack' }, cashBlock(data.cash, data.total_amount, 'ADMIN'),
          data.cash.proof_file_id ? authImage(data.cash.proof_file_id, 'Bukti Transfer Pelanggan') : null,
          data.cash.admin_proof_file_id ? authImage(data.cash.admin_proof_file_id, 'Bukti Transfer Admin') : null,
          data.cash.handler === 'ADMIN' && !data.cash.admin_proof_file_id && app.identity.permissions.includes('settlements.verify') && !['CANCELLED', 'FAILED'].includes(data.status) && (data.cash.kind === 'TARIK' || data.status === 'COMPLETED')
            ? button('Unggah Bukti Transfer', { variant: 'primary', icon: 'upload', full: true, onClick: () => cashProofDialog(data.id, () => { dialog.close(); onChanged(); }) }) : null)) : null,
        regionCheckCard(data),
        ...itemCheckCards(data.item_checks, data.item_check),
        merchantChatCard(data.id),
        outletCard(data, app.identity.permissions.includes('orders.correct'), () => { dialog.close(); onChanged(); }),
        rainRequestCard(data, app.identity.permissions.includes('orders.correct'), () => { dialog.close(); onChanged(); }),
        rainCard(data, { canChange: app.identity.permissions.includes('orders.correct'), stepName: (step) => statusLabel(step, data.service_family, data.service_code), onDone: () => { dialog.close(); onChanged(); } }),
        // Rute & Ongkir Tempat (Owner, 2 Nov 2026): Ops Admin checks the driver's order of places and Rute, and can change it, finished or not.
        data.route_plan && data.route_plan.stops.length > 2
          ? routePlanCard({ view: data.route_plan, endpoint: 'admin/orders/' + data.id + '/route-plan', editable: app.identity.permissions.includes('orders.correct') && !['CANCELLED', 'FAILED'].includes(data.status), chargeToggle: true, onSaved: () => { dialog.close(); onChanged(); },
            hint: data.status === 'COMPLETED' ? 'Order Sudah Selesai: Selisih Komisi Dari Perubahan Rute Dicatat Di Saldo Driver.' : 'Cek Urutan Tempat Dan Rute Yang Ditetapkan Driver.' })
          : null,
        card('Tagihan', keyValues([
          ...data.lines.map((line) => [lineLabel(line), lineMoney(line)] as const), ['Total Tagihan', rupiah(data.total_amount)],
          ...(data.commission_amount === undefined ? [] : [['Komisi Driver (' + data.commission_percent + '%)', rupiah(data.commission_amount)] as const]),
          ...(data.reward_discount > 0 && data.commission_amount !== undefined ? [['Ganti Potongan Ke Saldo Driver', rupiah(data.reward_discount)] as const] : []),
        ])),
        card('Pembayaran', [keyValues([['Metode', PAYMENT_LABEL[data.payment_method] ?? data.payment_method], ['Status', PAYMENT_STATUS_LABEL[data.payment_status] ?? data.payment_status]]), data.payment?.proof_file_id ? authImage(data.payment.proof_file_id, 'Bukti Transfer') : null]),
        !['COMPLETED', 'CANCELLED', 'FAILED'].includes(data.status) && (app.identity.permissions.includes('orders.cancel.all') || app.identity.permissions.includes('orders.correct'))
          ? card('Tindakan Admin', h('div', { class: 'ce-stack' },
            data.status === 'WAITING_ADMIN' && app.identity.permissions.includes('orders.correct') ? button('Tugaskan Driver', { icon: 'user', onClick: () => openAssignDriver(data.id, data.order_code, () => { dialog.close(); onChanged(); }) }) : null,
            app.identity.permissions.includes('orders.correct') ? button('Koreksi Data Order', { icon: 'sliders', onClick: () => openCorrection(data, () => { dialog.close(); onChanged(); }) }) : null,
            app.identity.permissions.includes('orders.correct') ? button('Ganti Outlet / Alamat', { icon: 'edit', onClick: () => openPlaceChange(data, () => { dialog.close(); onChanged(); }) }) : null,
            app.identity.permissions.includes('orders.cancel.all') ? button('Batalkan Order', { variant: 'danger', icon: 'cross', onClick: () => openCancel(data.id, data.order_code, () => { dialog.close(); onChanged(); }) }) : null))
          : null,
        data.status === 'COMPLETED' && app.identity.permissions.includes('orders.correct') && data.completed_at && Date.now() - new Date(data.completed_at).getTime() <= 7 * 86_400_000
          ? card('Koreksi Order Selesai', h('div', { class: 'ce-stack' }, h('small', { class: 'ce-hint ce-desc-hide' }, 'Bisa Sampai 7 Hari Setelah Selesai. Saldo Driver Menyesuaikan.'), pendingFeeBlock(data, app.identity.permissions.includes('settlements.adjust'), () => { dialog.close(); onChanged(); }), button('Koreksi Ongkir, Charge, Dan Parkir', { icon: 'sliders', onClick: () => openCompletedCorrection(data, () => { dialog.close(); onChanged(); }) }), button('Ganti Outlet / Alamat', { icon: 'edit', onClick: () => openPlaceChange(data, () => { dialog.close(); onChanged(); }) })))
          : null,
        data.progress_locations?.length ? card('Lokasi Driver Saat Progress', h('div', { class: 'ce-list' }, data.progress_locations.map((row) => {
          const near = row.distance_m === null ? null : row.distance_m <= 150 ? 'success' : row.distance_m <= 500 ? 'warning' : 'danger';
          return h('article', { class: 'ce-list-item' }, h('div', null,
            h('strong', null, STATUS_LABEL[row.progress_type] ?? row.progress_type),
            h('small', null, dateTime(row.recorded_at) + (row.source === 'LAST_PING' ? ' · Dari Ping Terakhir' : '')),
            row.latitude === null || row.longitude === null
              ? h('small', { class: 'ce-muted' }, 'Lokasi Tidak Tersedia')
              : h('small', null, mapLink(row.latitude, row.longitude), row.accuracy_m !== null ? ' · ±' + row.accuracy_m + ' m' : ''),
            row.distance_m !== null && row.reference ? h('div', { class: 'ce-badges' }, badge(row.distance_m + ' m Dari ' + row.reference.label, near ?? 'info')) : null));
        }))) : null,
        card('Riwayat', h('div', { class: 'ce-list' }, data.events.map((event) => h('article', { class: 'ce-list-item' }, h('div', null, h('strong', null, eventTitle(event, data.region_places)), h('small', null, dateTime(event.occurred_at) + ' · ' + event.actor_type), ...eventNotes(event).map((note) => h('small', null, note))))))));
    } catch (error) { mount(body, errorState(error instanceof Error ? error.message : 'Order Tidak Dapat Dimuat.')); }
  })();
}

export function renderAdminOrders(host: HTMLElement, app: AppContext, viewOptions: { panelToday?: boolean } = {}): void {
  const initialQuery = routeQuery('q') ?? '';
  let status: '' | 'ACTIVE' | 'COMPLETED' | 'CANCELLED' = initialQuery ? '' : 'ACTIVE';
  let rows: Row[] = [];
  const search = field({ name: 'q', label: 'Cari Kode Order Atau Pelanggan', type: 'search', placeholder: 'Ketik Kata Kunci…', value: initialQuery });
  const list = h('div', { class: 'ce-stack' });
  // Halaman bernomor dan filter tanggal/layanan/driver (Cak Ed, 22 Nov 2026, poin 11).
  const filter = orderFilterBar({ name: 'admin-orders', driver: true, region: true, onChange: () => { pages.reset(); void load(); } });
  const pages = pager(() => 'admin-orders:' + status + ':' + search.value() + filter.query(), () => { void load(); });
  const tabs = h('div', { class: 'ce-tabs ce-seg', role: 'group', 'aria-label': 'Filter Status Order' });
  const options = [['ACTIVE', 'Aktif'], ['COMPLETED', 'Selesai'], ['CANCELLED', 'Dibatalkan'], ['', 'Semua']] as const;
  let counts: Record<string, number> = {};
  const drawTabs = () => mount(tabs, options.map(([value, label]) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(status === value), onClick: () => { status = value; drawTabs(); pages.reset(); void load(); } }, countLabel(label, tabCount(counts, value || 'ALL')))));
  let timer = 0;
  search.input.addEventListener('input', () => { window.clearTimeout(timer); timer = window.setTimeout(() => { pages.reset(); void load(); }, 300); });

  async function load(quiet = false): Promise<void> {
    if (!quiet) mount(list, skeleton(3));
    try {
      const limit = pageSize(20);
      const params = new URLSearchParams({ limit: String(limit) });
      // Panel Status (Cak Ed, 30 Des 2026): hari ini + booking + belum selesai dari shift/hari sebelumnya.
      if (viewOptions.panelToday) params.set('scope', 'PANEL_TODAY');
      if (status) params.set('status', status);
      if (search.value()) params.set('q', search.value());
      if (pages.page() > 1) params.set('page', String(pages.page()));
      const { data, page } = await get<Row[]>('admin/orders?' + params.toString() + filter.query());
      rows = data;
      if (page?.counts) { counts = page.counts; drawTabs(); }
      if (!rows.length) {
        mount(list, emptyState('package', 'Tidak Ada Order', 'Belum Ada Order Pada Filter Ini.'));
      } else {
        mount(list, dataTable(
          [{ label: 'Kode Order', title: true }, { label: 'Pelanggan' }, { label: 'Layanan' }, { label: 'Tujuan' }, { label: 'Driver' }, { label: 'Status' }, { label: 'Subtotal Ongkir', num: true, wide: true }, { label: 'Pembelian', num: true, wide: true }, { label: 'Total Tagihan', num: true, phone: 'value' }, { label: 'Aksi', action: true }],
          rows.map((row) => [
            // A phone row has room for the status only, so the region mark stands beside the code there.
            row.region_flags?.length ? h('div', null, h('strong', { class: 'ce-nowrap' }, row.order_code), row.region_flags.map((flag) => [' ', h('span', { class: 'ce-phone-only' }, regionBadge(flag))])) : h('strong', null, row.order_code),
            row.customer_name,
            row.service_name ?? '—',
            h('span', { class: 'ce-cell-clip' }, row.destination.address),
            // Nama Stay (the driver's login username) in the table, the full name stays in the order detail (Cak Ed, 23 Nov 2026).
            row.driver_username ?? row.driver_name ?? h('span', { class: 'ce-muted' }, 'Tanpa Driver'),
            h('div', { class: 'ce-badges' }, badge(STATUS_LABEL[row.status] ?? row.status, statusTone(row.status), STATUS_ICON[row.status] ?? 'package'), row.auto_completed ? badge('Selesai Otomatis', 'warning') : null, row.requested?.driver_id ? badge('Driver Dipilih Pelanggan', 'info') : null, badge(PAYMENT_STATUS_LABEL[row.payment_status] ?? row.payment_status, row.payment_status === 'VERIFIED' ? 'success' : 'neutral', 'wallet'), (row.region_flags ?? []).map(regionBadge)),
            rupiah((row.delivery_fee ?? 0) + (row.additional_charge ?? 0)),
            rupiah(row.product_subtotal ?? 0),
            totalCell(row),
            button('Detail', { size: 'sm', icon: 'eye', onClick: () => openOrder(row, app, () => { void load(); }) }),
          ]),
        ));
      }
      const info: PageInfo | null = page;
      pages.set({ has_more: Boolean(info?.has_more), total: counts[status || 'ALL'], limit });
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Data Tidak Dapat Dimuat.', () => { void load(); })); }
  }

  // "Order manual" lives on the Admin top bar on every page; a second button here only duplicated it.
  const head = viewOptions.panelToday
    ? pageHead('Status Hari Ini', 'Order Hari Ini, Booking, Dan Yang Belum Selesai Dari Shift Atau Hari Sebelumnya.')
    : pageHead('Order Dan Invoice', 'Pantau, Tugaskan Driver, Dan Koreksi Order.');
  mount(host, h('div', { class: 'ce-stack' }, head, h('div', { class: 'ce-toolbar' }, tabs, h('div', { class: 'ce-toolbar-search' }, search.root)), filter.root, list, pages.root));
  drawTabs();
  void load();
  // Orders created, assigned or progressed by anyone appear without a refresh (the 20 s timer is the fallback while the stream is down).
  liveRefresh(host, ['orders'], () => load(true), 20_000);
}

/**
 * Validasi Region (Cak Ed, 30 Nov 2026; audit 22 Des 2026): what was found at every place, with the position it rests on, so Admin can judge it without
 * asking the driver.
 */
function regionCheckCard(data: Detail): HTMLElement | null {
  const places = data.region_places ?? [];
  if (data.region_check_exempt) return card('Validasi Region', h('small', { class: 'ce-hint' }, 'Dikerjakan Akun Uji Coba, Region Tidak Divalidasi.'));
  // Nothing to say before the driver sets off, nor on an order from before the validation existed.
  if (!places.some((place) => place.check || place.phase === 'SEKARANG')) return null;
  const severalOutlets = places.filter((place) => place.target === 'ASAL').length > 1;
  return card('Validasi Region', h('div', { class: 'ce-list' }, places.map((place) => {
    const { check } = place;
    const { label, tone, detail } = regionCheckView(check, place.phase, 'STAFF');
    const name = regionPlaceWord(place, places) + (severalOutlets && place.name ? ' — ' + place.name : '');
    // The region found is written once: next to the position, unless the line above names it already.
    const found = check?.found.join(' / ') ?? '';
    return h('article', { class: 'ce-list-item' },
      h('div', { class: 'ce-region-row' }, h('strong', null, name + ': ' + (place.regions.join(' / ') || 'Region Belum Diisi')), badge(label, tone)),
      check ? h('div', null,
        detail ? h('small', null, detail) : null,
        check.repriced ? h('small', null, deliveryFeeChangeText(check.repriced.delivery_fee_before, check.repriced.delivery_fee_after, rupiah)) : null,
        check.latitude !== undefined && check.longitude !== undefined
          ? h('small', null, mapLink(check.latitude, check.longitude), check.accuracy_m === undefined ? null : [' · ', h('span', { class: 'ce-nowrap' }, '±' + distanceText(check.accuracy_m))], found && !detail?.includes(found) ? ' · ' + found : null) : null,
        h('small', { class: 'ce-muted' }, dateTime(check.at) + ' · ' + (check.via === 'TOMBOL' ? 'Tombol Validasi Region' : STATUS_LABEL[check.progress ?? ''] ?? 'Progress') + (check.source === 'LAST_PING' ? ' · Dari Ping Terakhir' : ''))) : null);
  })));
}

const regionBadge = (flag: RegionFlag): HTMLElement => (flag === 'BERBEDA' ? badge('Region Berbeda', 'danger', 'pin') : badge('Region Diganti', 'warning', 'pin'));

/** A region, Rute or charge hujan change carries the status of that moment: its own words say what happened, instead of repeating the step. */
function eventTitle(event: Detail['events'][number], places: RegionPlaceView[] = []): string {
  if (event.event_type === 'order.region_chosen') return regionEventText(event.metadata as unknown as RegionChosenEvent, places);
  if (event.event_type === 'order.route_plan') return 'Rute Dan Ongkir Tempat Diperbarui';
  return RAIN_EVENT_LABEL[event.event_type] ?? (event.to_status ? (STATUS_LABEL[event.to_status] ?? event.to_status) : event.event_type);
}
function eventNotes(event: Detail['events'][number]): string[] {
  const { note, region_distance_m: away, delivery_fee_before: before, delivery_fee_after: after } = event.metadata;
  return [
    ...(note ? [note] : []),
    ...(typeof before === 'number' && typeof after === 'number' ? [deliveryFeeChangeText(before, after, rupiah)] : []),
    ...(away ? ['Ditekan ' + distanceText(away) + ' Dari Region Order'] : []),
  ];
}
