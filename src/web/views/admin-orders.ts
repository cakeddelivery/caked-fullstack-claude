import type { AppContext } from '../session.js';
import { get, patch, post, type PageInfo } from '../ui/api.js';
import { badge, button, card, dataTable, emptyState, errorState, field, formDialog, keyValues, openDialog, pageHead, skeleton, withBusy } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { authImage } from '../ui/files.js';
import { dateTime, rupiah } from '../ui/format.js';
import { PAYMENT_LABEL, PAYMENT_STATUS_LABEL, STATUS_ICON, STATUS_LABEL, statusTone } from './order-meta.js';
import { extraDestinationRows, extraPlaceRows, itemCheckCards, type ExtraDestination, type ExtraPlace, type ItemCheckView } from './order-extras.js';
import { pageSize } from '../ui/paging.js';
import { routeQuery } from '../ui/router.js';
import { kpiCard, kpiGrid } from './admin-kpi.js';

export type Row = {
  id: string; order_code: string; status: string; customer_name: string; destination: { address: string; region_name: string | null; additional?: ExtraDestination[] }; total_amount: number; payment_method: string; payment_status: string;
  created_at: string; auto_completed?: boolean; driver_name: string | null; driver_code: string | null; invoice: { number: string; status: string } | null;
};
type Detail = Row & {
  customer_whatsapp: string; pickup: { address: string; region_name: string | null; additional?: ExtraPlace[] }; item_check?: ItemCheckView | null; item_checks?: ItemCheckView[]; item_description: string | null; notes: string | null; scheduled_pickup_at?: string | null; delivery_fee: number; additional_charge: number; reward_discount: number;
  commission_percent?: number; commission_amount?: number; cancellation_reason: string | null; cancellation_fee: number;
  lines: { kind: string; label: string; amount: number }[]; events: { id: string; to_status: string | null; event_type: string; occurred_at: string; actor_type: string; metadata: { note?: string | null; reason_code?: string | null } }[];
  payment: { proof_file_id: string | null; claim_status: string } | null;
};

type Reason = { code: string; label: string; fee_percent: number };

/** Ops cancels with the same structured reasons as drivers; a reason with a fee shows it before confirming. */
function openCancel(orderId: string, code: string, onDone: () => void): void {
  const reasonField = field({ name: 'reason_code', label: 'Alasan pembatalan', required: true, options: [] });
  const note = field({ name: 'note', label: 'Catatan', multiline: true, maxlength: 500, hint: 'Wajib untuk alasan lain.', capitalize: true });
  const hint = h('p', { class: 'ce-muted' });
  let reasons: Reason[] = [];
  void get<Reason[]>('admin/order-cancel-reasons').then(({ data }) => {
    reasons = data;
    for (const item of data) reasonField.input.append(h('option', { value: item.code }, item.label + (item.fee_percent ? ' (biaya ' + item.fee_percent + '% ongkir)' : '')));
  });
  reasonField.input.addEventListener('change', () => {
    const chosen = reasons.find((item) => item.code === reasonField.value());
    hint.textContent = chosen && chosen.fee_percent ? 'Pelanggan ditagih ' + chosen.fee_percent + '% dari ongkos kirim sebagai biaya pembatalan.' : '';
  });
  formDialog({
    title: 'Batalkan ' + code, fields: [reasonField, note], submitLabel: 'Batalkan order', successMessage: 'Order dibatalkan.',
    intro: 'Pembatalan tidak dapat dibatalkan kembali. Driver akan dibebaskan dari order ini.',
    onSubmit: async () => { await post('admin/orders/' + orderId + '/cancel', { reason_code: reasonField.value(), ...(note.value() ? { note: note.value() } : {}) }); onDone(); },
  }).root.querySelector('.ce-form')?.insertBefore(hint, note.root);
}

type DriverOption = { id: string; driver_code: string; full_name: string; bid_status: string };

/** Manual dispatch (Owner decision, 27 Sep 2026): Admin picks one driver for an order still waiting at
 * WAITING_ADMIN. The automatic offer/broadcast dispatch from SITEMAP_FINAL.md stays deferred; this only
 * covers picking a single driver by hand, e.g. for orders that came in through the Customer marketplace. */
function openAssignDriver(orderId: string, orderCode: string, onDone: () => void): void {
  const driverField = field({ name: 'driver_id', label: 'Pilih driver', required: true, options: [] });
  void get<DriverOption[]>('admin/drivers?status=ACTIVE&limit=100').then(({ data }) => {
    for (const item of data) driverField.input.append(h('option', { value: item.id }, item.driver_code + ' — ' + item.full_name + (item.bid_status !== 'ON_BID' ? ' (tidak ON BID)' : '')));
  });
  formDialog({
    title: 'Tugaskan driver untuk ' + orderCode, fields: [driverField], submitLabel: 'Tugaskan', successMessage: 'Driver berhasil ditugaskan.',
    intro: 'Order akan berpindah ke status "Order diterima" atas nama driver yang dipilih.',
    onSubmit: async () => { await post('admin/orders/' + orderId + '/assign-driver', { driver_id: driverField.value() }); onDone(); },
  });
}

/** Corrects text fields only; prices, driver and status stay untouched. */
function openCorrection(detail: { id: string; order_code: string; customer_name: string; pickup: { address: string }; destination: { address: string }; item_description: string | null; notes: string | null }, onDone: () => void): void {
  const name = field({ name: 'customer_name', label: 'Nama pelanggan', maxlength: 120, value: detail.customer_name, capitalize: true });
  const pickup = field({ name: 'pickup_address', label: 'Alamat jemput', multiline: true, maxlength: 500, value: detail.pickup.address, capitalize: true });
  const destination = field({ name: 'destination_address', label: 'Alamat tujuan', multiline: true, maxlength: 500, value: detail.destination.address, capitalize: true });
  const item = field({ name: 'item_description', label: 'Deskripsi barang', maxlength: 1000, value: detail.item_description ?? '', capitalize: true });
  const notes = field({ name: 'notes', label: 'Catatan', multiline: true, maxlength: 1000, value: detail.notes ?? '', capitalize: true });
  const reason = field({ name: 'reason', label: 'Alasan koreksi', required: true, maxlength: 300, minlength: 3, capitalize: true });
  formDialog({
    title: 'Koreksi ' + detail.order_code, fields: [name, pickup, destination, item, notes, reason], submitLabel: 'Simpan koreksi', successMessage: 'Koreksi tersimpan dan tercatat di riwayat order.',
    intro: 'Hanya data teks yang dapat dikoreksi. Ongkir, produk, driver, dan status tidak berubah.',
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

export function openOrder(row: Row, app: AppContext, onChanged: () => void): void {
  const body = h('div', { class: 'ce-stack' }, skeleton(4));
  const dialog = openDialog({ title: row.order_code, body, variant: 'drawer' });
  void (async () => {
    try {
      const { data } = await get<Detail>('admin/orders/' + row.id);
      mount(body,
        h('div', { class: 'ce-badges' }, badge(STATUS_LABEL[data.status] ?? data.status, statusTone(data.status), STATUS_ICON[data.status] ?? 'package'), data.auto_completed ? badge('Selesai otomatis', 'warning') : null, data.invoice ? badge(data.invoice.number + ' · ' + data.invoice.status, 'brand', 'file') : null),
        card('Ringkasan', keyValues([
          ['Driver', (data.driver_name ?? '—') + (data.driver_code ? ' (' + data.driver_code + ')' : '')], ['Pelanggan', data.customer_name + ' · ' + data.customer_whatsapp],
          ['Jemput', data.pickup.address], ...extraPlaceRows(data.pickup), ['Tujuan', data.destination.address + (data.destination.region_name ? ' (' + data.destination.region_name + ')' : '')], ...extraDestinationRows(data.destination),
          ['Barang', data.item_description ?? '—'], ['Catatan', data.notes ?? '—'], ...(data.scheduled_pickup_at ? [['Jadwal jemput', dateTime(data.scheduled_pickup_at)] as const] : []), ['Dibuat', dateTime(data.created_at)],
        ])),
        ...itemCheckCards(data.item_checks, data.item_check),
        card('Tagihan', keyValues([
          ...data.lines.map((line) => [line.label, rupiah(line.amount)] as const), ...(data.reward_discount > 0 ? [['Diskon reward', '- ' + rupiah(data.reward_discount)] as const] : []), ['Total', rupiah(data.total_amount)],
          ...(data.commission_amount === undefined ? [] : [['Komisi driver (' + data.commission_percent + '%)', rupiah(data.commission_amount)] as const]),
        ])),
        card('Pembayaran', [keyValues([['Metode', PAYMENT_LABEL[data.payment_method] ?? data.payment_method], ['Status', PAYMENT_STATUS_LABEL[data.payment_status] ?? data.payment_status]]), data.payment?.proof_file_id ? authImage(data.payment.proof_file_id, 'Bukti transfer') : null]),
        !['COMPLETED', 'CANCELLED', 'FAILED'].includes(data.status) && (app.identity.permissions.includes('orders.cancel.all') || app.identity.permissions.includes('orders.correct'))
          ? card('Tindakan admin', h('div', { class: 'ce-stack' },
            data.status === 'WAITING_ADMIN' && app.identity.permissions.includes('orders.correct') ? button('Tugaskan driver', { icon: 'user', onClick: () => openAssignDriver(data.id, data.order_code, () => { dialog.close(); onChanged(); }) }) : null,
            app.identity.permissions.includes('orders.correct') ? button('Koreksi data order', { icon: 'sliders', onClick: () => openCorrection(data, () => { dialog.close(); onChanged(); }) }) : null,
            app.identity.permissions.includes('orders.cancel.all') ? button('Batalkan order', { variant: 'danger', icon: 'cross', onClick: () => openCancel(data.id, data.order_code, () => { dialog.close(); onChanged(); }) }) : null))
          : null,
        card('Riwayat', h('div', { class: 'ce-list' }, data.events.map((event) => h('article', { class: 'ce-list-item' }, h('div', null, h('strong', null, event.to_status ? (STATUS_LABEL[event.to_status] ?? event.to_status) : event.event_type), h('small', null, dateTime(event.occurred_at) + ' · ' + event.actor_type), event.metadata.note ? h('small', null, event.metadata.note) : null))))));
    } catch (error) { mount(body, errorState(error instanceof Error ? error.message : 'Order tidak dapat dimuat.')); }
  })();
}

export function renderAdminOrders(host: HTMLElement, app: AppContext): void {
  const initialQuery = routeQuery('q') ?? '';
  let status: '' | 'ACTIVE' | 'COMPLETED' | 'CANCELLED' = initialQuery ? '' : 'ACTIVE';
  let cursor: string | null = null;
  let rows: Row[] = [];
  const search = field({ name: 'q', label: 'Cari kode order atau pelanggan', type: 'search', placeholder: 'Ketik kata kunci…', value: initialQuery });
  const list = h('div', { class: 'ce-stack' });
  const more = button('Muat berikutnya', { onClick: (_event, target) => { void withBusy(target, () => load(true)); } });
  more.hidden = true;
  const tabs = h('div', { class: 'ce-tabs ce-seg', role: 'group', 'aria-label': 'Filter status order' });
  const options = [['ACTIVE', 'Aktif'], ['COMPLETED', 'Selesai'], ['CANCELLED', 'Dibatalkan'], ['', 'Semua']] as const;
  const drawTabs = () => mount(tabs, options.map(([value, label]) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(status === value), onClick: () => { status = value; drawTabs(); void load(false); } }, label)));
  let timer = 0;
  search.input.addEventListener('input', () => { window.clearTimeout(timer); timer = window.setTimeout(() => { void load(false); }, 300); });

  async function load(append: boolean): Promise<void> {
    if (!append) mount(list, skeleton(3));
    try {
      const params = new URLSearchParams({ limit: String(pageSize(20)) });
      if (status) params.set('status', status);
      if (search.value()) params.set('q', search.value());
      if (append && cursor) params.set('cursor', cursor);
      const { data, page } = await get<Row[]>('admin/orders?' + params.toString());
      rows = append ? rows.concat(data) : data;
      if (!rows.length) {
        mount(list, emptyState('package', 'Tidak ada order', 'Belum ada order pada filter ini.'));
      } else {
        mount(list, dataTable(
          [{ label: 'Kode order', title: true }, { label: 'Pelanggan' }, { label: 'Tujuan' }, { label: 'Driver' }, { label: 'Status' }, { label: 'Total', num: true }, { label: 'Aksi', action: true }],
          rows.map((row) => [
            h('strong', null, row.order_code),
            row.customer_name,
            h('span', { class: 'ce-cell-clip' }, row.destination.address),
            row.driver_name ?? h('span', { class: 'ce-muted' }, 'Tanpa driver'),
            h('div', { class: 'ce-badges' }, badge(STATUS_LABEL[row.status] ?? row.status, statusTone(row.status), STATUS_ICON[row.status] ?? 'package'), row.auto_completed ? badge('Selesai otomatis', 'warning') : null, badge(PAYMENT_STATUS_LABEL[row.payment_status] ?? row.payment_status, row.payment_status === 'VERIFIED' ? 'success' : 'neutral', 'wallet')),
            rupiah(row.total_amount),
            button('Detail', { size: 'sm', icon: 'eye', onClick: () => openOrder(row, app, () => { void load(false); }) }),
          ]),
        ));
      }
      const info: PageInfo | null = page;
      cursor = info?.next_cursor ?? null;
      more.hidden = !info?.has_more || !cursor;
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Data tidak dapat dimuat.', () => { void load(false); })); }
  }

  // Today's numbers above the list, from the same overview the Dashboard uses.
  const kpiHost = h('div', null);
  void get<{ today?: { orders_created: number; completed: number; cancelled: number; active: number; waiting_admin: number; oldest_waiting_minutes: number | null } }>('admin/dashboard?days=1').then(({ data }) => {
    const t = data.today;
    if (!t) return;
    mount(kpiHost, kpiGrid([
      kpiCard('purple', 'package', 'Order hari ini', String(t.orders_created), t.completed + ' selesai · ' + t.cancelled + ' dibatalkan', () => { status = ''; drawTabs(); void load(false); }),
      kpiCard('orange', 'stay', 'Menunggu admin', String(t.waiting_admin), t.waiting_admin > 0 && t.oldest_waiting_minutes !== null ? 'Terlama ' + t.oldest_waiting_minutes + ' menit' : 'Tidak ada antrean', () => { status = 'ACTIVE'; drawTabs(); void load(false); }),
      kpiCard('mint', 'route', 'Sedang berjalan', String(t.active), 'Belum selesai atau dibatalkan', () => { status = 'ACTIVE'; drawTabs(); void load(false); }),
      kpiCard('skin', 'check', 'Selesai hari ini', String(t.completed), (t.orders_created ? Math.round((t.completed / t.orders_created) * 100) : 0) + '% dari order masuk', () => { status = 'COMPLETED'; drawTabs(); void load(false); }),
    ]));
  }, () => undefined);
  // "Order manual" lives on the Admin top bar on every page; a second button here only duplicated it.
  const head = pageHead('Order dan Invoice', 'Pantau, tugaskan driver, dan koreksi order.');
  mount(host, h('div', { class: 'ce-stack' }, head, kpiHost, h('div', { class: 'ce-toolbar' }, tabs, h('div', { class: 'ce-toolbar-search' }, search.root)), list, more));
  drawTabs();
  void load(false);
}
