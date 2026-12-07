import type { AppContext } from '../session.js';
import { get, post } from '../ui/api.js';
import { cameraField, type CameraField } from '../ui/camera-field.js';
import { badge, button, card, emptyState, errorState, field, keyValues, openDialog, skeleton, toast, withBusy } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { clock, rupiah } from '../ui/format.js';
import { icon } from '../ui/icons.js';
import { readPosition } from './attendance-dialog.js';

type Stop = { seq: number; label: string; result: 'ADA' | 'KOSONG' | null; reported_at: string | null };
type PartnerService = { id: string; name: string; driver_fee: number; stop_labels: string[]; stop_mode: 'ARRIVAL' | 'ADA_KOSONG'; once_per_day: boolean; used_today: boolean };
type Partner = { id: string; code: string; name: string; kind: string; allow_parking: boolean; allow_waiting: boolean; services: PartnerService[] };
type OpenOrder = { id: string; invoice_code: string; partner_name: string; service_name: string; stop_mode: 'ARRIVAL' | 'ADA_KOSONG'; allow_parking: boolean; allow_waiting: boolean; waiting_capped: boolean; waiting_started_at: string | null; waiting_ended_at: string | null; waiting_charge: number; out_of_hours_charge: number; driver_fee: number; parking_amount: number; started_at: string; stops: Stop[] };
type Form = { partners: Partner[]; open_orders: OpenOrder[] };
type Mine = { id: string; invoice_code: string; partner_name: string; service_name: string; status: string; started_at: string; driver_total: number; commission_amount: number; driver_net: number };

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

  function draw(form: Form, mine: Mine[]): void {
    const back = button('Kembali', { variant: 'ghost', icon: 'back', onClick: () => navigate('/beranda') });
    if (!form.partners.length) { mount(host, h('div', { class: 'ce-stack' }, back, emptyState('shop', 'Belum Ada Mitra', 'Admin Belum Memilih Anda Untuk Order Mitra Rumah Sakit.'))); return; }
    // A driver can have several Mitra orders running; the list opens one, and a new order can be started next to them (Cak Ed, 7 Des 2026).
    const open = form.open_orders.find((order) => order.id === openId);
    if (!open) openId = null;
    const toList = button('Kembali', { variant: 'ghost', icon: 'back', onClick: () => { openId = null; draw(form, mine); } });
    mount(host, open ? progressView(open, toList) : h('div', { class: 'ce-stack' }, back, runningCard(form, mine), newOrderCard(form), historyCard(mine)));
  }

  /** Orders in progress, each with its own button, like the Order Aktif card of a regular order. */
  function runningCard(form: Form, mine: Mine[]): HTMLElement | null {
    if (!form.open_orders.length) return null;
    return card('Order Berjalan (' + form.open_orders.length + ')', h('ul', { class: 'ce-stack' }, form.open_orders.map((order) => {
      const next = order.stops.find((stop) => stop.reported_at === null);
      return h('li', { class: 'ce-stack' },
        h('div', { class: 'ce-row ce-row-between' }, h('span', null, h('strong', null, order.invoice_code), h('small', { class: 'ce-hint ce-block' }, order.partner_name + ' · ' + order.service_name)), badge('Berjalan', 'warning', 'progress')),
        h('small', { class: 'ce-hint' }, next ? 'Berikutnya: ' + next.label : 'Semua Progress Terlapor'),
        button('Lanjutkan Order', { variant: 'primary', full: true, icon: 'progress', onClick: () => { openId = order.id; draw(form, mine); } }));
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
      if (!service) { mount(info, h('p', { class: 'ce-muted' }, 'Pilih Tujuan Untuk Melihat Ongkir.')); start.disabled = true; return; }
      start.disabled = service.used_today;
      mount(info,
        h('div', { class: 'ce-row ce-row-between' }, h('span', null, 'Ongkir Driver'), h('strong', null, service.driver_fee > 0 ? rupiah(service.driver_fee) : 'Flat Bulanan')),
        h('p', { class: 'ce-hint' }, 'Progress: ' + service.stop_labels.join(' → ') + '.'),
        service.used_today ? h('p', { class: 'ce-field-error' }, 'Kunjungan Ini Sudah Dilaporkan Hari Ini.') : null,
        !partner.allow_parking && !partner.allow_waiting ? h('p', { class: 'ce-hint' }, 'Mitra Ini Tidak Memakai Parkir Dan Charge Tunggu.') : null);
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

  // ---- The order in progress: the same layout as a regular order (Cak Ed, 16 Nov 2026): title, step list, one big action button ----
  const OTW_LABEL = 'OTW Mitra';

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
        if (value === 'ADA') { camera = photoField(); mount(photoHost, camera.root); } else mount(photoHost, h('p', { class: 'ce-hint' }, 'Kosong Tidak Perlu Foto.'));
      },
    }, value === 'ADA' ? 'Ada Sampel' : 'Kosong'))) : null;
    if (!adaKosong) { camera = photoField(); mount(photoHost, camera.root); }
    const confirm = button(next.label, { variant: 'primary', icon: 'check', full: true });
    const dialog = openDialog({
      title: next.label, variant: 'sheet', onClose: () => camera?.stop(),
      body: [h('p', { class: 'ce-muted' }, last ? 'Pastikan Sampel Sudah Diserahkan Ke Mitra.' : 'Progress Diubah Manual Oleh Anda. GPS Hanya Menjadi Data Pendukung.'), choiceNode, photoHost],
      footer: [camera?.shutter ?? null, confirm],
    });
    confirm.addEventListener('click', () => {
      if (adaKosong && !choice) { toast('Pilih Ada Atau Kosong Dulu.', 'error'); return; }
      const photo = camera?.value() ?? '';
      if ((!adaKosong || choice === 'ADA') && !photo) { toast('Ambil Foto Bukti Dulu.', 'error'); return; }
      void withBusy(confirm, async () => {
        await submitStop(order, next, last, { ...(photo ? { photo } : {}), ...(adaKosong && choice ? { result: choice } : {}) });
        dialog.close();
      });
    });
  }

  /** Parkir column like the regular order: filled any time while the order runs, kept for the final total. */
  function parkingCard(order: OpenOrder): HTMLElement {
    const parking = field({ name: 'parking', label: 'Parkir (Rp)', type: 'number', inputmode: 'numeric', min: '0', max: '50000', value: String(order.parking_amount || 0), hint: 'Isi Jika Ada Parkir. Tidak Dihitung Setoran.' });
    const save = button('Simpan Parkir', { variant: 'secondary', full: true });
    save.addEventListener('click', () => {
      const amount = Number(parking.value()) || 0;
      if (amount < 0 || amount > 50000) { toast('Parkir Maksimal Rp50.000.', 'error'); return; }
      void withBusy(save, async () => {
        try { await post('driver/partner-orders/' + order.id + '/parking', { parking_amount: amount }); toast('Parkir Tersimpan.', 'success'); await load(); } catch (error) { toast(error instanceof Error ? error.message : 'Gagal Menyimpan Parkir.', 'error'); }
      });
    });
    return card('Parkir', h('div', { class: 'ce-stack' }, parking.root, save));
  }

  function progressView(order: OpenOrder, back: HTMLElement): HTMLElement {
    const next = order.stops.find((stop) => stop.reported_at === null);
    const last = next !== undefined && next.seq === order.stops.length;
    const adaKosong = order.stop_mode === 'ADA_KOSONG';
    const steps = h('ol', { class: 'ce-steps' }, order.stops.map((stop) => {
      const state = stop.reported_at ? 'done' : stop === next ? 'current' : 'idle';
      return h('li', { class: 'ce-step is-' + state, 'aria-current': state === 'current' ? 'step' : undefined },
        h('span', { class: 'ce-step-dot', 'aria-hidden': 'true' }, state === 'done' ? icon('check', { size: 12 }) : null),
        h('div', null, h('strong', null, stop.label + (stop.result ? ' · ' + (stop.result === 'ADA' ? 'Ada' : 'Kosong') : '')), stop.reported_at ? h('small', null, clock(stop.reported_at)) : null));
    }));
    const running = order.waiting_started_at !== null && order.waiting_ended_at === null;
    const waitingText = running ? 'Waktu Tunggu Berjalan Sejak ' + clock(order.waiting_started_at!) + '. Berhenti Saat Anda Klik ' + OTW_LABEL + '.'
      : order.waiting_ended_at ? 'Tunggu Selesai · Charge ' + rupiah(order.waiting_charge) + '.'
      : 'Waktu Tunggu Mulai Saat Anda Klik Tiba Di Tujuan Dan Berhenti Saat Klik ' + OTW_LABEL + '.';
    const blocks: (HTMLElement | null)[] = [
      adaKosong ? h('button', { type: 'button', class: 'ce-btn ce-btn-ghost ce-btn-full', onClick: () => { void copyText(whatsappText(order.stops)); } }, 'Salin Teks WhatsApp') : null,
      order.allow_waiting ? h('small', { class: 'ce-hint' }, waitingText + ' Rp5.000 Tiap 30 Menit' + (order.waiting_capped ? ', Maksimal Rp20.000 (Lamkot).' : ', Tanpa Batas Maksimal (No Lamkot).')) : null,
    ];
    const action = next ? h('div', { class: 'ce-sticky-action' }, button(next.label, { variant: 'primary', large: true, full: true, icon: 'progress', onClick: (_event, target) => {
      if (!adaKosong && next.label === OTW_LABEL) void withBusy(target, () => submitStop(order, next, last, {}));
      else openStep(order, next, last);
    } })) : null;
    return h('div', { class: 'ce-stack ce-has-sticky' },
      back,
      h('div', { class: 'ce-row-between' }, h('h1', { class: 'ce-page-title' }, order.invoice_code), badge('Berjalan', 'warning', 'progress')),
      h('span', { class: 'ce-hint' }, order.partner_name + ' · ' + order.service_name),
      card('Progress', h('div', { class: 'ce-stack' }, steps, ...blocks)),
      order.allow_parking ? parkingCard(order) : null,
      card('Rincian', keyValues([['Ongkir Driver', rupiah(order.driver_fee)], ...(order.out_of_hours_charge > 0 ? [['Charge Luar Operasional', rupiah(order.out_of_hours_charge)] as const] : []), ...(order.allow_waiting ? [['Charge Tunggu', rupiah(order.waiting_charge)] as const] : []), ...(order.allow_parking ? [['Parkir', rupiah(order.parking_amount)] as const] : [])])),
      action);
  }

  function historyCard(mine: Mine[]): HTMLElement {
    if (!mine.length) return card('Riwayat Order Mitra', h('p', { class: 'ce-muted' }, 'Belum Ada Order Mitra.'));
    return card('Riwayat Order Mitra', h('ul', { class: 'ce-stack' }, mine.slice(0, 15).map((row) => {
      const status = STATUS[row.status] ?? { label: row.status, tone: 'info' as never };
      return h('li', { class: 'ce-row ce-row-between' },
        h('span', null, h('strong', null, row.service_name), h('small', { class: 'ce-hint ce-block' }, row.partner_name + ' · ' + clock(row.started_at))),
        h('span', { class: 'ce-stack' }, badge(status.label, status.tone), row.status === 'COMPLETED' ? h('small', null, 'Estimasi bersih ' + rupiah(row.driver_net)) : null));
    })));
  }

  void load();
}
