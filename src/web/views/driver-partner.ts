import type { AppContext } from '../session.js';
import { get, post } from '../ui/api.js';
import { cameraField, type CameraField } from '../ui/camera-field.js';
import { badge, button, card, emptyState, errorState, field, skeleton, toast, withBusy } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { clock, rupiah } from '../ui/format.js';
import { readPosition } from './attendance-dialog.js';

type Stop = { seq: number; label: string; result: 'ADA' | 'KOSONG' | null; reported_at: string | null };
type PartnerService = { id: string; name: string; driver_fee: number; stop_labels: string[]; stop_mode: 'ARRIVAL' | 'ADA_KOSONG'; once_per_day: boolean; used_today: boolean };
type Partner = { id: string; code: string; name: string; kind: string; allow_parking: boolean; allow_waiting: boolean; services: PartnerService[] };
type OpenOrder = { id: string; invoice_code: string; partner_name: string; service_name: string; stop_mode: 'ARRIVAL' | 'ADA_KOSONG'; allow_parking: boolean; allow_waiting: boolean; waiting_started_at: string | null; waiting_ended_at: string | null; waiting_charge: number; out_of_hours_charge: number; driver_fee: number; stops: Stop[] };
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
  let camera: CameraField | null = null;

  async function load(): Promise<void> {
    camera?.stop(); camera = null;
    try {
      const [{ data }, { data: mine }] = await Promise.all([get<Form>('driver/partner-form'), get<Mine[]>('driver/partner-orders')]);
      draw(data, mine);
    } catch (error) {
      mount(host, errorState(error instanceof Error ? error.message : 'Gagal Memuat Order Mitra.', () => { void load(); }));
    }
  }

  function draw(form: Form, mine: Mine[]): void {
    const back = button('Kembali', { variant: 'ghost', icon: 'back', onClick: () => navigate('/beranda') });
    if (!form.partners.length) { mount(host, h('div', { class: 'ce-stack' }, back, emptyState('shop', 'Belum Ada Mitra', 'Admin Belum Memilih Anda Untuk Order Mitra Rumah Sakit.'))); return; }
    const open = form.open_orders[0];
    mount(host, h('div', { class: 'ce-stack' }, back, open ? progressCard(open) : newOrderCard(form), historyCard(mine)));
  }

  // ---- A new order: one form, tujuan follows the chosen mitra ----------------------------------------------
  function newOrderCard(form: Form): HTMLElement {
    let partner = form.partners[0]!;
    const partnerField = form.partners.length <= 3
      ? field({ name: 'partner', label: 'Mitra', options: form.partners.map((entry) => ({ value: entry.id, label: entry.name })), buttons: true, value: partner.id })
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
        h('p', { class: 'ce-hint' }, 'Tempat Yang Dilaporkan: ' + service.stop_labels.join(' → ') + '.'),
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
        try { await post('driver/partner-orders', { partner_id: partner.id, service_id: service.id }); toast('Order Dimulai. Laporkan Tiap Tempat.', 'success'); await load(); } catch (error) { toast(error instanceof Error ? error.message : 'Gagal Memulai Order.', 'error'); }
      });
    });
    drawServices();
    return card('Order Mitra', h('div', { class: 'ce-stack' }, partnerField.root, tujuan.root, info, start));
  }

  // ---- The order in progress: report the next place with time, GPS and photo -----------------------------------
  function progressCard(order: OpenOrder): HTMLElement {
    const next = order.stops.find((stop) => stop.reported_at === null);
    const last = next !== undefined && next.seq === order.stops.length;
    const adaKosong = order.stop_mode === 'ADA_KOSONG';
    let choice: 'ADA' | 'KOSONG' | '' = '';
    const list = h('ul', { class: 'ce-stack' }, order.stops.map((stop) => h('li', { class: 'ce-row ce-row-between' },
      h('span', null, h('strong', null, stop.label), stop.result ? ' · ' + (stop.result === 'ADA' ? 'Ada' : 'Kosong') : ''),
      stop.reported_at ? badge('Terlapor ' + clock(stop.reported_at), 'success') : stop === next ? badge('Berikutnya', 'warning') : badge('Menunggu', 'info'))));
    const parts: (HTMLElement | null)[] = [
      h('p', { class: 'ce-hint' }, order.invoice_code), list,
      adaKosong ? h('button', { type: 'button', class: 'ce-btn ce-btn-ghost ce-btn-full', onClick: () => { void copyText(whatsappText(order.stops)); } }, 'Salin Teks WhatsApp') : null,
    ];
    if (order.allow_waiting) parts.push(waitingBlock(order));
    if (next) {
      const parking = last && order.allow_parking ? field({ name: 'parking', label: 'Parkir (Rp)', type: 'number', inputmode: 'numeric', min: '0', max: '50000', value: '0', hint: 'Isi Jika Ada Parkir. Tidak Dihitung Komisi.' }) : null;
      const photoField = (): CameraField => cameraField({ label: 'Foto Bukti ' + next.label, hint: 'Foto Langsung Dari Kamera Sebagai Bukti Di ' + next.label + '.' });
      const photoHost = h('div', { class: 'ce-stack' });
      const showPhoto = (): void => { camera?.stop(); camera = photoField(); mount(photoHost, camera.root); };
      const choiceNode = adaKosong ? h('div', { class: 'ce-tabs', role: 'group' }, (['ADA', 'KOSONG'] as const).map((value) => h('button', {
        type: 'button', class: 'ce-tab', 'aria-pressed': 'false',
        onClick: (event: Event) => {
          choice = value;
          for (const node of Array.from((event.currentTarget as HTMLElement).parentElement!.children)) node.setAttribute('aria-pressed', String(node === event.currentTarget));
          if (value === 'ADA') showPhoto(); else { camera?.stop(); camera = null; mount(photoHost, h('p', { class: 'ce-hint' }, 'Kosong Tidak Perlu Foto.')); }
        },
      }, value === 'ADA' ? 'Ada Sampel' : 'Kosong'))) : null;
      if (!adaKosong) showPhoto();
      const submit = button('Laporkan ' + next.label + (last ? ' Dan Selesaikan' : ''), { variant: 'primary', full: true, large: true });
      submit.addEventListener('click', () => {
        if (adaKosong && !choice) { toast('Pilih Ada Atau Kosong Dulu.', 'error'); return; }
        const photo = camera?.value() ?? '';
        if ((!adaKosong || choice === 'ADA') && !photo) { toast('Ambil Foto Bukti Dulu.', 'error'); return; }
        void withBusy(submit, async () => {
          try {
            const position = await readPosition();
            const parkingValue = parking ? Number(parking.value()) || 0 : 0;
            await post('driver/partner-orders/' + order.id + '/stops', { latitude: position.latitude, longitude: position.longitude, accuracy_m: position.accuracy_m, ...(photo ? { photo } : {}), ...(adaKosong ? { result: choice } : {}), ...(parkingValue > 0 ? { parking_amount: parkingValue } : {}) });
            toast(last ? 'Order Selesai.' : next.label + ' Terlapor.', 'success');
            await load();
          } catch (error) { toast(error instanceof Error ? error.message : 'Gagal Melaporkan.', 'error'); }
        });
      });
      parts.push(h('h3', null, 'Tempat Berikutnya: ' + next.label), choiceNode, photoHost, parking?.root ?? null, submit);
    }
    return card(order.partner_name + ' · ' + order.service_name, h('div', { class: 'ce-stack' }, parts));
  }

  function waitingBlock(order: OpenOrder): HTMLElement {
    const started = order.waiting_started_at !== null && order.waiting_ended_at === null;
    const act = button(started ? 'Selesai Tunggu' : order.waiting_ended_at ? 'Tunggu Selesai (' + rupiah(order.waiting_charge) + ')' : 'Mulai Tunggu', { variant: 'secondary', full: true });
    act.disabled = order.waiting_ended_at !== null;
    act.addEventListener('click', () => void withBusy(act, async () => {
      try { await post('driver/partner-orders/' + order.id + '/waiting', { action: started ? 'END' : 'START' }); await load(); } catch (error) { toast(error instanceof Error ? error.message : 'Gagal.', 'error'); }
    }));
    return h('div', { class: 'ce-stack' }, h('small', { class: 'ce-hint' }, 'Charge Tunggu Rp5.000 Tiap 30 Menit, Maksimal Rp20.000.'), act);
  }

  function historyCard(mine: Mine[]): HTMLElement {
    if (!mine.length) return card('Riwayat Order Mitra', h('p', { class: 'ce-muted' }, 'Belum Ada Order Mitra.'));
    return card('Riwayat Order Mitra', h('ul', { class: 'ce-stack' }, mine.slice(0, 15).map((row) => {
      const status = STATUS[row.status] ?? { label: row.status, tone: 'info' as never };
      return h('li', { class: 'ce-row ce-row-between' },
        h('span', null, h('strong', null, row.service_name), h('small', { class: 'ce-hint ce-block' }, row.partner_name + ' · ' + clock(row.started_at))),
        h('span', { class: 'ce-stack' }, badge(status.label, status.tone), row.status === 'COMPLETED' ? h('small', null, 'Diterima ' + rupiah(row.driver_net)) : null));
    })));
  }

  window.addEventListener('hashchange', () => camera?.stop(), { once: true });
  void load();
}
