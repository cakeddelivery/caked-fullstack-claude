import type { AppContext } from '../session.js';
import { turnOnGps } from '../ui/gps-guard.js';
import { locationReporter } from '../ui/location-reporter.js';
import { get, post } from '../ui/api.js';
import { cameraField, type CameraField } from '../ui/camera-field.js';
import { backHead, badge, button, card, emptyState, errorState, field, keyValues, openDialog, skeleton, toast, withBusy } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { attachRegionCombobox, type RegionOption } from '../ui/region-combobox.js';
import { clock, dateTime, rupiah } from '../ui/format.js';
import { readPosition } from './attendance-dialog.js';
import { orderProgress, partnerSteps } from './order-progress.js';

type Stop = { seq: number; label: string; result: 'ADA' | 'KOSONG' | null; reported_at: string | null };
type PartnerService = { id: string; name: string; driver_fee: number; stop_labels: string[]; stop_mode: 'ARRIVAL' | 'ADA_KOSONG'; once_per_day: boolean; used_today: boolean };
type Partner = { id: string; code: string; name: string; kind: string; allow_parking: boolean; allow_waiting: boolean; services: PartnerService[] };
type OpenOrder = { id: string; invoice_code: string; partner_name: string; service_name: string; stop_mode: 'ARRIVAL' | 'ADA_KOSONG'; allow_parking: boolean; allow_waiting: boolean; waiting_capped: boolean; waiting_started_at: string | null; waiting_ended_at: string | null; waiting_charge: number; out_of_hours_charge: number; driver_fee: number; parking_amount: number; started_at: string; stops: Stop[]; send: SendDetails | null };
type SendDetails = { address: string; region: string; item_description: string };
type SendPrice = { driver_fee: number; charge: number; total: number };
type Form = { partners: Partner[]; open_orders: OpenOrder[] };
type Mine = { id: string; invoice_code: string; partner_name: string; service_name: string; status: string; started_at: string; completed_at: string | null; driver_fee: number; out_of_hours_charge: number; waiting_charge: number; parking_amount: number; driver_total: number; commission_amount: number; driver_net: number; send: SendDetails | null; stops: Stop[] };
/** Rows shown before "Lihat Semua": the page stays short on a phone (Cak Ed, 27 Des 2026). */
const HISTORY_SHORT = 7;

const STATUS: Record<string, { label: string; tone: 'success' | 'warning' | 'danger' }> = { COMPLETED: { label: 'Selesai', tone: 'success' }, ON_PROGRESS: { label: 'Berjalan', tone: 'warning' }, CANCELLED: { label: 'Dibatalkan', tone: 'danger' } };

/** "Progress / ARSY. = Ada / SUYUDI = Kosong ..." for the WhatsApp group (Cak Ed, 15 Nov 2026). */
export function whatsappText(stops: Pick<Stop, 'label' | 'result'>[]): string {
  const width = Math.max(...stops.map((stop) => stop.label.length)) + 1;
  const word = { ADA: 'Ada', KOSONG: 'Kosong' } as const;
  return ['Progress', '', ...stops.map((stop) => stop.label.padEnd(width) + '= ' + (stop.result ? word[stop.result] : ''))].join('\n');
}

async function copyText(text: string): Promise<void> {
  try { await navigator.clipboard.writeText(text); toast('Teks WhatsApp Tersalin.', 'success'); } catch { toast('Tidak Bisa Menyalin Otomatis. Salin Teks Yang Tampil.', 'error'); }
}

/** Order Mitra (Rumah Sakit dan laboratorium): one form for every partner the driver was chosen for; the tujuan and the places follow the partner. */
export function renderDriverPartner(host: HTMLElement, _app: AppContext, navigate: (path: string) => void): void {
  mount(host, h('div', { class: 'ce-stack' }, skeleton(4)));

  async function load(): Promise<void> {
    try {
      const [{ data }, { data: mine }] = await Promise.all([get<Form>('driver/partner-form'), get<Mine[]>('driver/partner-orders')]);
      draw(data, mine);
    } catch (error) {
      mount(host, errorState(error instanceof Error ? error.message : 'Gagal Memuat Order Mitra.', () => { void load(); }));
    }
  }

  let openId: string | null = null;
  let detailId: string | null = null;
  let allHistory = false;
  let regions: RegionOption[] = [];

  function draw(form: Form, mine: Mine[]): void {
    const back = backHead('Order Mitra', () => navigate('/beranda'));
    if (!form.partners.length) { mount(host, h('div', { class: 'ce-stack' }, back, emptyState('shop', 'Belum Ada Mitra', 'Admin Belum Memilih Anda Untuk Order Mitra Rumah Sakit.'))); return; }
    // A driver can have several Mitra orders running; the list opens one, and a new order can be started next to them (Cak Ed, 7 Des 2026).
    const open = form.open_orders.find((order) => order.id === openId);
    if (!open) openId = null;
    const past = mine.find((row) => row.id === detailId);
    mount(host, open ? progressView(open, () => { openId = null; draw(form, mine); })
      : past ? historyDetail(past, () => { detailId = null; draw(form, mine); })
      : h('div', { class: 'ce-stack' }, back, runningCard(form, mine), newOrderCard(form), sendCard(form), historyCard(form, mine)));
  }

  /** One compact row per order; the whole row opens its detail (Cak Ed, 27 Des 2026). */
  function orderRow(title: string, lines: string[], side: (HTMLElement | null)[], open: () => void): HTMLElement {
    return h('button', { type: 'button', class: 'ce-order-row', onClick: () => { open(); window.scrollTo(0, 0); } },
      h('span', { class: 'ce-order-main' }, h('strong', null, title), lines.map((line) => h('small', { class: 'ce-hint' }, line))),
      h('span', { class: 'ce-order-side' }, side));
  }

  function runningCard(form: Form, mine: Mine[]): HTMLElement | null {
    if (!form.open_orders.length) return null;
    return card('Order Berjalan (' + form.open_orders.length + ')', h('div', { class: 'ce-order-rows' }, form.open_orders.map((order) => {
      const next = order.stops.find((stop) => stop.reported_at === null);
      return orderRow(order.service_name, [order.partner_name + ' · ' + clock(order.started_at), next ? 'Berikutnya: ' + next.label : 'Semua Progress Terlapor'],
        [badge('Berjalan', 'warning', 'progress')], () => { openId = order.id; draw(form, mine); });
    })));
  }

  // ---- A new order: one form, tujuan follows the chosen mitra ----------------------------------------------
  function newOrderCard(form: Form): HTMLElement {
    let partner = form.partners[0]!;
    const partnerField = form.partners.length <= 3
      ? field({ name: 'partner', label: 'Mitra', options: form.partners.map((entry) => ({ value: entry.id, label: entry.code })), buttons: true, value: partner.id })
      : field({ name: 'partner', label: 'Mitra', options: form.partners.map((entry) => ({ value: entry.id, label: entry.name })), value: partner.id });
    const tujuan = field({ name: 'service', label: 'Tujuan', options: [] });
    const info = h('div', { class: 'ce-stack' });
    const start = button('Mulai Order', { variant: 'primary', full: true, large: true });
    const selected = (): PartnerService | undefined => partner.services.find((entry) => entry.id === tujuan.input.value);
    const drawInfo = (): void => {
      const service = selected();
      if (!service) { mount(info, h('p', { class: 'ce-muted ce-keep' }, 'Pilih Tujuan Untuk Melihat Ongkir.')); start.disabled = true; return; }
      start.disabled = service.used_today;
      mount(info,
        h('div', { class: 'ce-row ce-row-between' }, h('span', null, 'Ongkir Driver'), h('strong', null, service.driver_fee > 0 ? rupiah(service.driver_fee) : 'Flat Bulanan')),
        h('p', { class: 'ce-hint ce-desc-hide' }, 'Progress: ' + service.stop_labels.join(' → ') + '.'),
        service.used_today ? h('p', { class: 'ce-field-error' }, 'Kunjungan Ini Sudah Dilaporkan Hari Ini.') : null,
        !partner.allow_parking && !partner.allow_waiting ? h('p', { class: 'ce-hint ce-desc-hide' }, 'Mitra Ini Tidak Memakai Parkir Dan Charge Tunggu.') : null);
    };
    const drawServices = (): void => {
      const select = tujuan.input as HTMLSelectElement;
      select.replaceChildren(h('option', { value: '' }, 'Pilih Tujuan…'), ...partner.services.map((entry) => h('option', { value: entry.id }, entry.name)));
      if (partner.services.length === 1) select.value = partner.services[0]!.id;
      drawInfo();
    };
    partnerField.input.addEventListener('change', () => { partner = form.partners.find((entry) => entry.id === partnerField.input.value) ?? partner; drawServices(); });
    tujuan.input.addEventListener('change', drawInfo);
    start.addEventListener('click', () => {
      const service = selected();
      if (!service) { toast('Pilih Tujuan Dulu.', 'error'); return; }
      void withBusy(start, async () => {
        try { const { data: created } = await post<{ id: string }>('driver/partner-orders', { partner_id: partner.id, service_id: service.id }); openId = created.id; toast('Order Dimulai. Laporkan Tiap Tempat.', 'success'); await load(); } catch (error) { toast(error instanceof Error ? error.message : 'Gagal Memulai Order.', 'error'); }
      });
    });
    drawServices();
    return card('Order Mitra', h('div', { class: 'ce-stack' }, partnerField.root, tujuan.root, info, start));
  }

  // ---- Send tambahan: an order outside the agreement, with the Send fields; only its ongkir is claimed (Cak Ed, 23 Des 2026) ----
  function sendCard(form: Form): HTMLElement {
    const host = h('div', { class: 'ce-stack' });
    const open = button('Order Di Luar Perjanjian (Send)', { full: true, icon: 'plus', onClick: () => { open.hidden = true; mount(host, sendForm(form)); if (!regions.length) void loadRegions(); } });
    return card('Send Tambahan', h('div', { class: 'ce-stack' }, open, host));
  }

  async function loadRegions(): Promise<void> {
    try { regions = (await get<RegionOption[]>('driver/order-regions')).data; } catch { toast('Gagal Memuat Region. Tutup Lalu Buka Lagi.', 'error'); }
  }

  function sendForm(form: Form): HTMLElement {
    const partnerField = field({ name: 'send_partner', label: 'Mitra', options: form.partners.map((entry) => ({ value: entry.id, label: entry.name })), value: form.partners[0]!.id });
    partnerField.root.hidden = form.partners.length === 1;
    const address = field({ name: 'send_address', label: 'Alamat', required: true, multiline: true, maxlength: 500, capitalize: true, hint: 'Alamat Di Luar Mitra (Tempat Ambil Atau Antar).' });
    const region = field({ name: 'send_region', label: 'Region', required: true, maxlength: 120, capitalize: true });
    const item = field({ name: 'send_item', label: 'Barang', required: true, maxlength: 500, capitalize: true });
    attachRegionCombobox(region, () => regions);
    const info = h('div', { class: 'ce-stack' });
    const start = button('Mulai Order', { variant: 'primary', full: true, large: true });
    let shown = 0;
    const price = async (): Promise<void> => {
      const ticket = ++shown;
      if (!region.value().trim()) { mount(info, h('p', { class: 'ce-muted ce-keep' }, 'Isi Region Untuk Melihat Ongkir.')); return; }
      try {
        const { data } = await post<SendPrice>('driver/partner-send/quote', { partner_id: partnerField.value(), send: { region: region.value().trim() } });
        if (ticket === shown) mount(info, h('div', { class: 'ce-row ce-row-between' }, h('span', null, 'Ongkir'), h('strong', null, rupiah(data.total))));
      } catch (error) {
        if (ticket === shown) mount(info, h('p', { class: 'ce-field-error' }, error instanceof Error ? error.message : 'Ongkir Tidak Dapat Dihitung.'));
      }
    };
    region.input.addEventListener('change', () => { void price(); });
    start.addEventListener('click', () => {
      const missing = [address, region, item].find((input) => !input.value().trim());
      if (missing) { toast('Lengkapi Alamat, Region, Dan Barang.', 'error'); missing.input.focus(); return; }
      void withBusy(start, async () => {
        try { const { data: created } = await post<{ id: string }>('driver/partner-send', { partner_id: partnerField.value(), send: { address: address.value().trim(), region: region.value().trim(), item_description: item.value().trim() } }); openId = created.id; toast('Order Dimulai. Laporkan Tiap Tempat.', 'success'); await load(); } catch (error) { toast(error instanceof Error ? error.message : 'Gagal Memulai Order.', 'error'); }
      });
    });
    void price();
    return h('div', { class: 'ce-stack' }, partnerField.root, address.root, region.root, item.root, info, start);
  }

  // ---- The order in progress: the same layout as a regular order (Cak Ed, 16 Nov 2026): title, step list, one big action button ----
  const OTW_LABEL = 'OTW Mitra';

  /** Cak Ed, 24 Des 2026: no progress while the GPS is off. */
  const gpsReady = async (): Promise<boolean> => !locationReporter.gpsLost() || await turnOnGps() !== null;

  async function submitStop(order: OpenOrder, next: Stop, last: boolean, extra: { photo?: string; result?: 'ADA' | 'KOSONG'; parking?: number }): Promise<void> {
    try {
      const position = await readPosition();
      await post('driver/partner-orders/' + order.id + '/stops', { latitude: position.latitude, longitude: position.longitude, accuracy_m: position.accuracy_m, ...(extra.photo ? { photo: extra.photo } : {}), ...(extra.result ? { result: extra.result } : {}), ...(extra.parking && extra.parking > 0 ? { parking_amount: extra.parking } : {}) });
      toast(last ? 'Pesanan Selesai.' : 'Progress Diperbarui.', 'success');
      await load();
    } catch (error) { toast(error instanceof Error ? error.message : 'Gagal Melaporkan.', 'error'); }
  }

  /** A step that needs evidence: live photo (and Ada/Kosong for Prodia) in a sheet, like the regular order. */
  function openStep(order: OpenOrder, next: Stop, last: boolean): void {
    const adaKosong = order.stop_mode === 'ADA_KOSONG';
    let choice: 'ADA' | 'KOSONG' | '' = '';
    let camera: CameraField | null = null;
    const photoHost = h('div', { class: 'ce-stack' });
    const photoField = (): CameraField => cameraField({ label: 'Foto Bukti ' + next.label, hint: 'Ambil Foto Langsung Dari Kamera. Foto Dari Galeri Tidak Diterima.', shutterOutside: !adaKosong });
    const choiceNode = adaKosong ? h('div', { class: 'ce-tabs', role: 'group' }, (['ADA', 'KOSONG'] as const).map((value) => h('button', {
      type: 'button', class: 'ce-tab', 'aria-pressed': 'false',
      onClick: (event: Event) => {
        choice = value;
        for (const node of Array.from((event.currentTarget as HTMLElement).parentElement!.children)) node.setAttribute('aria-pressed', String(node === event.currentTarget));
        camera?.stop(); camera = null;
        if (value === 'ADA') { camera = photoField(); mount(photoHost, camera.root); } else mount(photoHost, h('p', { class: 'ce-hint ce-keep' }, 'Kosong Tidak Perlu Foto.'));
      },
    }, value === 'ADA' ? 'Ada Sampel' : 'Kosong'))) : null;
    if (!adaKosong) { camera = photoField(); mount(photoHost, camera.root); }
    const confirm = button(next.label, { variant: 'primary', icon: 'check', full: true });
    const dialog = openDialog({
      title: next.label, variant: 'sheet', onClose: () => camera?.stop(),
      body: [h('p', { class: 'ce-muted ce-keep' }, last ? 'Pastikan Sampel Sudah Diserahkan Ke Mitra.' : 'Progress Diubah Manual Oleh Anda. GPS Hanya Menjadi Data Pendukung.'), choiceNode, photoHost],
      footer: [camera?.shutter ?? null, confirm],
    });
    confirm.addEventListener('click', () => {
      if (adaKosong && !choice) { toast('Pilih Ada Atau Kosong Dulu.', 'error'); return; }
      const photo = camera?.value() ?? '';
      if ((!adaKosong || choice === 'ADA') && !photo) { toast('Ambil Foto Bukti Dulu.', 'error'); return; }
      void withBusy(confirm, async () => {
        // Closed without switching the GPS on: the sheet stays, with its photo.
        if (!await gpsReady()) return;
        await submitStop(order, next, last, { ...(photo ? { photo } : {}), ...(adaKosong && choice ? { result: choice } : {}) });
        dialog.close();
      });
    });
  }

  /** Parkir column like the regular order: always shown, default Tidak Ada, then Rp2.000 or Rp3.000 (Cak Ed, 7 Des 2026). Saved as soon as it is chosen. */
  function parkingCard(order: OpenOrder): HTMLElement {
    const amounts = [0, 2000, 3000];
    if (!amounts.includes(order.parking_amount)) amounts.push(order.parking_amount);
    const parking = field({ name: 'parking', label: 'Parkir', buttons: true, options: amounts.map((amount) => ({ value: String(amount), label: amount === 0 ? 'Tidak Ada' : rupiah(amount) })), value: String(order.parking_amount || 0), hint: 'Tidak Dihitung Setoran.' });
    parking.input.addEventListener('change', () => {
      void post('driver/partner-orders/' + order.id + '/parking', { parking_amount: Number(parking.value()) || 0 }).then(() => { toast('Parkir Tersimpan.', 'success'); return load(); }).catch((error: unknown) => { toast(error instanceof Error ? error.message : 'Gagal Menyimpan Parkir.', 'error'); });
    });
    return card('Parkir', parking.root);
  }

  function progressView(order: OpenOrder, onBack: () => void): HTMLElement {
    const next = order.stops.find((stop) => stop.reported_at === null);
    const last = next !== undefined && next.seq === order.stops.length;
    const adaKosong = order.stop_mode === 'ADA_KOSONG';
    const running = order.waiting_started_at !== null && order.waiting_ended_at === null;
    const waitingText = running ? 'Waktu Tunggu Berjalan Sejak ' + clock(order.waiting_started_at!) + '. Berhenti Saat Anda Klik ' + OTW_LABEL + '.'
      : order.waiting_ended_at ? 'Tunggu Selesai · Charge ' + rupiah(order.waiting_charge) + '.'
      : 'Waktu Tunggu Mulai Saat Anda Klik Tiba Di Tujuan Dan Berhenti Saat Klik ' + OTW_LABEL + '.';
    const blocks: (HTMLElement | null)[] = [
      adaKosong ? h('button', { type: 'button', class: 'ce-btn ce-btn-ghost ce-btn-full', onClick: () => { void copyText(whatsappText(order.stops)); } }, 'Salin Teks WhatsApp') : null,
      order.allow_waiting ? h('small', { class: 'ce-hint' }, waitingText + ' Rp5.000 Tiap 30 Menit' + (order.waiting_capped ? ', Maksimal Rp20.000 (Lamkot).' : ', Tanpa Batas Maksimal (No Lamkot).')) : null,
    ];
    const action = next ? h('div', { class: 'ce-sticky-action' }, button(next.label, { variant: 'primary', large: true, full: true, icon: 'progress', onClick: (_event, target) => {
      if (!adaKosong && next.label === OTW_LABEL) void withBusy(target, async () => { if (await gpsReady()) await submitStop(order, next, last, {}); });
      else openStep(order, next, last);
    } })) : null;
    return h('div', { class: 'ce-stack ce-has-sticky' },
      backHead(order.invoice_code, onBack, { sub: [badge('Berjalan', 'warning', 'progress'), h('span', null, order.partner_name + ' · ' + order.service_name)] }),
      h('section', { class: 'ce-card ce-op-card' }, orderProgress(partnerSteps(order.stops), { key: 'mitra:' + order.id }), ...blocks),
      order.send ? sendDetailCard(order.send) : parkingCard(order),
      card('Rincian', keyValues([['Ongkir Driver', rupiah(order.driver_fee)], ...(order.out_of_hours_charge > 0 ? [['Charge Luar Operasional', rupiah(order.out_of_hours_charge)] as const] : []), ...(order.allow_waiting ? [['Charge Tunggu', rupiah(order.waiting_charge)] as const] : []), ...(order.send ? [] : [['Parkir', order.parking_amount > 0 ? rupiah(order.parking_amount) : 'Tidak Ada'] as const])])),
      action);
  }

  const sendDetailCard = (send: SendDetails): HTMLElement => card('Detail Send', keyValues([['Alamat', send.address], ['Region', send.region], ['Barang', send.item_description]]));

  /** A finished or cancelled order, read only. */
  function historyDetail(row: Mine, onBack: () => void): HTMLElement {
    const status = STATUS[row.status] ?? { label: row.status, tone: 'info' as never };
    return h('div', { class: 'ce-stack' },
      backHead(row.invoice_code, onBack, { sub: [badge(status.label, status.tone), h('span', null, row.partner_name + ' · ' + row.service_name)] }),
      h('section', { class: 'ce-card ce-op-card' }, orderProgress(partnerSteps(row.stops, row.status === 'CANCELLED'), { key: 'mitra:' + row.id })),
      row.send ? sendDetailCard(row.send) : null,
      card('Rincian', keyValues([['Mulai', dateTime(row.started_at)], ...(row.completed_at ? [['Selesai', dateTime(row.completed_at)] as const] : []), ['Ongkir Driver', rupiah(row.driver_fee)],
        ...(row.out_of_hours_charge > 0 ? [['Charge Luar Operasional', rupiah(row.out_of_hours_charge)] as const] : []), ...(row.waiting_charge > 0 ? [['Charge Tunggu', rupiah(row.waiting_charge)] as const] : []),
        ...(row.parking_amount > 0 ? [['Parkir', rupiah(row.parking_amount)] as const] : []), ...(row.status === 'COMPLETED' ? [['Setoran', rupiah(row.commission_amount)] as const, ['Estimasi Bersih', rupiah(row.driver_net)] as const] : [])])));
  }

  function historyCard(form: Form, mine: Mine[]): HTMLElement {
    // Running orders have their own card above.
    const past = mine.filter((row) => row.status !== 'ON_PROGRESS');
    if (!past.length) return card('Riwayat Order Mitra', h('p', { class: 'ce-muted ce-keep' }, 'Belum Ada Order Mitra.'));
    const rows = h('div', { class: 'ce-order-rows' }, (allHistory ? past : past.slice(0, HISTORY_SHORT)).map((row) => {
      const status = STATUS[row.status] ?? { label: row.status, tone: 'info' as never };
      return orderRow(row.service_name, [row.partner_name + ' · ' + dateTime(row.started_at)],
        [row.status === 'COMPLETED' ? h('strong', null, rupiah(row.driver_net)) : null, badge(status.label, status.tone)],
        () => { detailId = row.id; draw(form, mine); });
    }));
    const more = !allHistory && past.length > HISTORY_SHORT ? button('Lihat Semua (' + past.length + ')', { variant: 'ghost', full: true, onClick: () => { allHistory = true; draw(form, mine); } }) : null;
    return card('Riwayat Order Mitra', h('div', { class: 'ce-stack' }, rows, more));
  }

  void load();
}
