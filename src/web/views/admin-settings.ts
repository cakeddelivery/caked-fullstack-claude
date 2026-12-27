import type { AppContext } from '../session.js';
import { numberStepper } from '../ui/number-stepper.js';
import { del, get, post, put } from '../ui/api.js';
import { badge, button, card, confirmDialog, errorState, field, friendlyError, keyValues, openDialog, pageHead, skeleton, toast, withBusy, type Field } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { rupiah } from '../ui/format.js';
import { systemTab, whatsappTab } from './admin-connections.js';
import { orderParserTab } from './admin-order-parser-settings.js';
import { photoField } from './register.js';
import { CUE_INFO, PROGRESS_STEPS, PROGRESS_STEPS_LABEL, SOUND_CUES, SOUND_IDS, SOUND_ROLES, SOUND_ROLE_LABELS, type SoundSettings } from '../../shared/sound-catalog.js';
import { SOUND_LABELS, playSound, speak } from '../ui/sounds.js';
import { PART_LABEL } from '../ui/rating-text.js';
import { bestPosition } from '../ui/best-position.js';
import { locationPicker } from '../ui/location-picker.js';
import { roughPointWarning } from '../../shared/office-check.js';
import type { HubSection } from './admin-hub.js';

const STATUS_OPTIONS = [{ value: 'ACTIVE', label: 'Aktif' }, { value: 'INACTIVE', label: 'Nonaktif' }] as const;
const num = (item: Field): number => Number(item.value() || 0);
const withValue = (item: Field, value: string): Field => { item.input.value = value; return item; };
const numberField = (name: string, label: string, value: number | string, extra: { hint?: string; min?: number; max?: number; required?: boolean } = {}): Field =>
  field({ name, label, type: 'number', inputmode: 'decimal', required: extra.required ?? true, value: String(value), ...(extra.min !== undefined ? { min: extra.min } : {}), ...(extra.max !== undefined ? { max: extra.max } : {}), ...(extra.hint ? { hint: extra.hint } : {}) });

/** Runs a save; what went wrong stays readable under the button. */
function saveButton(label: string, work: () => Promise<void>, notice: HTMLElement): HTMLButtonElement {
  return button(label, { variant: 'primary', icon: 'check', onClick: (_event, target) => {
    notice.hidden = true;
    void withBusy(target, work, (error) => { notice.hidden = false; notice.textContent = friendlyError(error); });
  } });
}

// ---- Loyalty ------------------------------------------------------------------------------------

type Loyalty = { name: string; min_orders: number; window_days: number; reward_percent: number; round_to: number; validity_days: number | null; status: 'ACTIVE' | 'INACTIVE' };

async function loyaltyTab(host: HTMLElement, canWrite: boolean): Promise<void> {
  const { data } = await get<Loyalty | null>('admin/loyalty');
  if (!data) { mount(host, h('p', { class: 'ce-muted ce-keep' }, 'Program Loyalty Belum Tersedia.')); return; }
  const name = field({ name: 'name', label: 'Nama Program', required: true, maxlength: 80, value: data.name, capitalize: true });
  const minOrders = numberField('min_orders', 'Minimal Order Selesai', data.min_orders, { min: 1 });
  const windowDays = numberField('window_days', 'Rentang Hari', data.window_days, { min: 1, hint: 'Order Dihitung Dalam Rentang Ini.' });
  const percent = numberField('reward_percent', 'Persen Reward Dari Total Ongkir', data.reward_percent, { min: 0, max: 100 });
  const round = numberField('round_to', 'Pembulatan Ke Atas (Rp)', data.round_to, { min: 1 });
  const validity = numberField('validity_days', 'Masa Berlaku Reward (Hari)', data.validity_days ?? '', { min: 1, required: false, hint: 'Kosongkan Bila Reward Tidak Kedaluwarsa.' });
  const status = withValue(field({ name: 'status', label: 'Status', options: STATUS_OPTIONS }), data.status);
  const all = [name, minOrders, windowDays, percent, round, validity, status];
  const notice = h('div', { class: 'ce-inline-notice', role: 'alert', hidden: true });
  if (!canWrite) for (const item of all) item.input.setAttribute('disabled', '');
  mount(host, card('Loyalty Pelanggan (Gratis Ongkir)', h('div', { class: 'ce-form' },
    h('p', { class: 'ce-muted ce-desc-hide' }, 'Pelanggan Yang Menyelesaikan Order Sesuai Target Mendapat Reward Gratis Ongkir Yang Diklaim Lewat Link Invoice Dan Dipakai Otomatis Di Order Berikutnya.'),
    name.root,
    h('div', { class: 'ce-form-row' }, minOrders.root, windowDays.root),
    h('div', { class: 'ce-form-row' }, percent.root, round.root),
    h('div', { class: 'ce-form-row' }, validity.root, status.root),
    notice,
    canWrite ? saveButton('Simpan Program Loyalty', async () => {
      await put('admin/loyalty', { name: name.value(), min_orders: num(minOrders), window_days: num(windowDays), reward_percent: num(percent), round_to: num(round), validity_days: validity.value() ? num(validity) : null, status: status.value() });
      toast('Program Loyalty Disimpan.', 'success');
    }, notice) : h('p', { class: 'ce-hint' }, 'Perubahan Program Hanya Oleh Owner.')), { className: 'ce-settings' }));
}

// ---- Saldo minimal ON BID -------------------------------------------------------------------------

async function minBalanceTab(host: HTMLElement, canWrite: boolean): Promise<void> {
  const { data } = await get<{ amount: number; default_amount: number }>('admin/settings/min-on-bid-balance');
  const amount = numberField('amount', 'Saldo Minimal ON BID (Rp)', data.amount, { min: 0, hint: 'Bawaan ' + rupiah(data.default_amount) + '.' });
  const notice = h('div', { class: 'ce-inline-notice', role: 'alert', hidden: true });
  if (!canWrite) amount.input.setAttribute('disabled', '');
  mount(host, card(null, h('div', { class: 'ce-form' },
    h('p', { class: 'ce-muted ce-desc-hide' }, 'Driver Dengan Saldo Di Bawah Nominal Ini Tidak Bisa Absen Masuk Maupun ON BID, Dan Driver Yang Sedang ON BID Otomatis BREAK Bila Saldonya Turun Di Bawah Nominal Ini. Saldo Sama Dengan Nominal Masih Boleh.'),
    amount.root, notice,
    canWrite ? saveButton('Simpan Saldo Minimal', async () => {
      await put('admin/settings/min-on-bid-balance', { amount: num(amount) });
      toast('Saldo Minimal ON BID Disimpan.', 'success');
    }, notice) : h('p', { class: 'ce-hint' }, 'Perubahan Pengaturan Hanya Oleh Owner.')), { className: 'ce-settings' }));
}

// ---- Lokasi kantor untuk absen staf (Cak Ed, 27 Des 2026) -----------------------------------------

type OfficeSettings = { office: { latitude: number; longitude: number; radius_m: number } | null; default_radius_m: number; min_radius_m: number; max_radius_m: number };

/** "-7.119400, 112.409400" as Google Maps copies it; null when it is not two coordinates. */
export function parseCoordinates(text: string): { latitude: number; longitude: number } | null {
  const match = /^\s*\(?\s*(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\s*\)?\s*$/.exec(text);
  if (!match) return null;
  const latitude = Number(match[1]); const longitude = Number(match[2]);
  return Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 ? { latitude, longitude } : null;
}

async function officeTab(host: HTMLElement, canWrite: boolean): Promise<void> {
  const [{ data }, map] = await Promise.all([
    get<OfficeSettings>('admin/settings/office-location'),
    canWrite ? get<{ style_url: string | null; attribution: string | null }>('public/map-config', { anonymous: true }).then((res) => res.data, () => null) : null,
  ]);
  const point = field({ name: 'point', label: 'Titik Kantor (Lintang, Bujur)', value: data.office ? data.office.latitude + ', ' + data.office.longitude : '', placeholder: '-7.119400, 112.409400', hint: 'Geser Peta Sampai Pin Tepat Di Kantor, Atau Salin Angka Dari Google Maps. Pakai Lokasi Saya Paling Tepat Dari HP Di Kantor; Lokasi Komputer Sering Meleset.' });
  const radius = numberField('radius_m', 'Radius (Meter)', data.office?.radius_m ?? data.default_radius_m, { min: data.min_radius_m, max: data.max_radius_m, hint: 'Bawaan ' + data.default_radius_m + ' Meter. Di Bawah Itu, Absen Di Dalam Gedung Sering Ditolak.' });
  if (!canWrite) { point.input.setAttribute('disabled', ''); radius.input.setAttribute('disabled', ''); }
  const notice = h('div', { class: 'ce-inline-notice', role: 'alert', hidden: true });
  const fail = (message: string): void => { notice.hidden = false; notice.textContent = message; };
  const warning = h('div', { class: 'ce-inline-notice', role: 'alert', hidden: true });
  /** The GPS reading the point came from; moving the pin or typing replaces it, and with it the doubt. */
  let reading: { latitude: number; longitude: number; accuracy_m: number } | null = null;
  const accuracyOfPoint = (): number | null => {
    const at = parseCoordinates(point.value());
    return reading && at && Math.abs(at.latitude - reading.latitude) < 0.00002 && Math.abs(at.longitude - reading.longitude) < 0.00002 ? reading.accuracy_m : null;
  };
  const warn = (): void => { const text = roughPointWarning(accuracyOfPoint()); warning.hidden = text === null; warning.textContent = text ?? ''; };
  const write = (at: { latitude: number; longitude: number }): void => { point.input.value = at.latitude.toFixed(6) + ', ' + at.longitude.toFixed(6); warn(); };
  // The map opens on the saved office; with none saved it waits at Lamongan, so nothing is filled until the Owner moves it or asks.
  const picker = canWrite && map?.style_url ? locationPicker({ label: 'Peta', hint: 'Geser Peta Untuk Memindahkan Pin.', styleUrl: map.style_url, attribution: map.attribution, simple: true, autoLocate: false, onChange: (at) => { if (at) write(at); } }) : null;
  if (data.office) picker?.setPoint(data.office);
  point.input.addEventListener('change', () => { const at = parseCoordinates(point.value()); if (at) picker?.setPoint(at); warn(); });
  const reload = async (): Promise<void> => { const body = h('div', { class: 'ce-stack' }); await officeTab(body, canWrite); mount(host, body); };
  const locate = button('Pakai Lokasi Saya', { variant: 'secondary', icon: 'pin', onClick: (_event, target) => {
    notice.hidden = true;
    void withBusy(target, async () => {
      const position = await bestPosition(8_000);
      if (!position) { fail('Lokasi Tidak Terbaca. Nyalakan GPS Dan Izinkan Lokasi, Lalu Coba Lagi.'); return; }
      reading = position;
      picker?.setPoint(position);
      write(position);
      toast('Titik Terisi (Akurasi ±' + position.accuracy_m + ' m). Periksa Di Peta, Lalu Simpan.', 'info');
    });
  } });
  mount(host, card(null, h('div', { class: 'ce-form' },
    h('p', { class: 'ce-muted ce-keep' }, data.office ? 'Aktif: Admin OPS Dan HRD Hanya Bisa Absen Masuk Dan Pulang Di Dalam Radius Ini.' : 'Belum Aktif: Absen Masih Bisa Dari Mana Saja Sampai Titik Kantor Disimpan.'),
    point.root, warning, picker?.root ?? null, radius.root, notice,
    canWrite ? h('div', { class: 'ce-stack' }, locate, saveButton('Simpan Lokasi Kantor', async () => {
      const at = parseCoordinates(point.value());
      if (!at) throw new Error('Isi Titik Kantor Dengan Format Lintang, Bujur.');
      const meters = Number(radius.value());
      if (!Number.isInteger(meters) || meters < data.min_radius_m || meters > data.max_radius_m) throw new Error('Radius Harus ' + data.min_radius_m + ' Sampai ' + data.max_radius_m + ' Meter.');
      const doubt = roughPointWarning(accuracyOfPoint());
      if (doubt && !await confirmDialog('Akurasi Titik Rendah', doubt, 'Tetap Simpan')) return;
      await put('admin/settings/office-location', { ...at, radius_m: meters });
      toast('Lokasi Kantor Disimpan.', 'success');
      await reload();
    }, notice), data.office ? button('Matikan Cek Lokasi', { variant: 'secondary', icon: 'cross', onClick: (_event, target) => {
      void withBusy(target, async () => { await del('admin/settings/office-location'); toast('Cek Lokasi Absen Dimatikan.', 'success'); await reload(); }, (error) => fail(friendlyError(error)));
    } }) : null) : h('p', { class: 'ce-hint' }, 'Perubahan Pengaturan Hanya Oleh Owner.')), { className: 'ce-settings' }));
}

// ---- Jeda progress driver (Cak Ed, 22 Nov 2026) ----------------------------------------------------

const GAP_STEPS = ['GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'PICKED_UP', 'GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER', 'COMPLETED'] as const;

type GapStep = (typeof GAP_STEPS)[number];
type GapService = { code: string; name: string; gaps: Record<GapStep, number> };

/**
 * Jeda Progress Driver per layanan (Cak Ed, 23 Nov 2026): one row per service, one column per step. Each column is the wait BEFORE the
 * driver may press that step, counted from the previous progress, in seconds (Cak Ed, 23 Nov 2026).
 */
async function progressGapsTab(host: HTMLElement, canWrite: boolean): Promise<void> {
  const { data } = await get<{ services: GapService[]; default_seconds: number; max_seconds: number; same_spot_radius_m: number; same_spot_min_m: number; same_spot_max_m: number }>('admin/settings/progress-gaps');
  const radius = numberField('same_spot_radius_m', 'Jarak Lokasi Sama (Meter)', data.same_spot_radius_m, { min: data.same_spot_min_m, max: data.same_spot_max_m, hint: 'Bawaan 100 Meter. Dua Progress Berurutan Yang Jaraknya Tidak Lebih Dari Ini Dianggap Satu Lokasi. Tiba, Pesanan Diambil, Dan Menuju Tujuan Boleh Satu Lokasi; Selain Itu Admin OPS, HRD, Dan Owner Dikabari Lewat WhatsApp.' });
  if (!canWrite) radius.input.setAttribute('disabled', '');
  const inputs: { code: string; step: GapStep; input: HTMLInputElement }[] = [];
  const cell = (service: GapService, step: GapStep): HTMLElement => {
    const input = h('input', { type: 'number', inputmode: 'numeric', min: '0', max: String(data.max_seconds), step: '1', value: String(service.gaps[step]), 'aria-label': 'Jeda Sebelum ' + PROGRESS_STEPS_LABEL[step] + ' ' + service.name + ' (Detik)' }) as HTMLInputElement;
    if (!canWrite) input.setAttribute('disabled', '');
    inputs.push({ code: service.code, step, input });
    return h('td', { 'data-label': PROGRESS_STEPS_LABEL[step] }, h('span', { class: 'ce-field ce-gap-cell' }, numberStepper(input)));
  };
  const table = h('div', { class: 'ce-table-wrap ce-gap-wrap' }, h('table', { class: 'ce-table ce-gap-table' },
    h('thead', null, h('tr', null, h('th', null, 'Layanan', h('small', null, 'Dalam Detik')), ...GAP_STEPS.map((step) => h('th', null, h('small', null, 'Jeda Sebelum'), h('span', null, PROGRESS_STEPS_LABEL[step]))))),
    h('tbody', null, ...data.services.map((service) => h('tr', null, h('th', { scope: 'row' }, service.name), ...GAP_STEPS.map((step) => cell(service, step)))))));
  const notice = h('div', { class: 'ce-inline-notice', role: 'alert', hidden: true });
  mount(host, card(null, h('div', { class: 'ce-form' },
    h('p', { class: 'ce-muted ce-desc-hide' }, 'Angka Dalam Detik. Setiap Kolom Adalah Waktu Tunggu Sebelum Driver Boleh Menekan Tahap Tersebut, Dihitung Sejak Progress Sebelumnya. Contoh: Jeda Sebelum Tiba Di Alamat Jemput 180 Detik Berarti Driver Baru Bisa Menekan Tiba Di Alamat Jemput 180 Detik (3 Menit) Setelah Menekan Menuju Alamat Jemput.'),
    h('p', { class: 'ce-muted ce-desc-hide' }, 'Isi 0 Untuk Tanpa Jeda, Maksimal ' + data.max_seconds + ' Detik (' + data.max_seconds / 60 + ' Menit). Driver Tidak Melihat Angkanya, Hanya Himbauan "Sesuaikan Progress Dengan Kondisi Lapangan." Progress Yang Tersimpan Saat Tanpa Sinyal Tidak Ikut Dibatasi.'),
    table, radius.root, notice,
    canWrite ? saveButton('Simpan Jeda Progress', async () => {
      const services: Record<string, Record<GapStep, number>> = {};
      for (const row of inputs) {
        const value = Number(row.input.value);
        if (!Number.isInteger(value) || value < 0 || value > data.max_seconds) throw new Error('Jeda Harus Angka Bulat 0 Sampai ' + data.max_seconds + ' Detik.');
        (services[row.code] ??= {} as Record<GapStep, number>)[row.step] = value;
      }
      const meters = Number(radius.value());
      if (!Number.isInteger(meters) || meters < data.same_spot_min_m || meters > data.same_spot_max_m) throw new Error('Jarak Lokasi Sama Harus Angka Bulat ' + data.same_spot_min_m + ' Sampai ' + data.same_spot_max_m + ' Meter.');
      await put('admin/settings/progress-gaps', { services, same_spot_radius_m: meters });
      toast('Jeda Progress Disimpan. Berlaku Untuk Progress Berikutnya.', 'success');
    }, notice) : h('p', { class: 'ce-hint' }, 'Perubahan Pengaturan Hanya Oleh Owner.')), { className: 'ce-settings' }));
}

// ---- Dispatch order ke driver ---------------------------------------------------------------------

type DispatchConfig = { enabled: boolean; offer_seconds: number; max_drivers: number; miss_limit: number };

async function dispatchTab(host: HTMLElement, canWrite: boolean): Promise<void> {
  const { data } = await get<DispatchConfig>('admin/settings/order-dispatch');
  let enabled = data.enabled;
  const seconds = numberField('offer_seconds', 'Waktu Tawar Per Driver (Detik)', data.offer_seconds, { min: 15, max: 120, hint: 'Bawaan 30 Detik.' });
  const drivers = numberField('max_drivers', 'Jumlah Driver Sebelum Diserahkan Ke Ops Admin', data.max_drivers, { min: 1, max: 10, hint: 'Bawaan 3 Driver.' });
  const notice = h('div', { class: 'ce-inline-notice', role: 'alert', hidden: true });
  const status = h('span', null);
  const toggle = h('button', { type: 'button', class: 'ce-btn ce-btn-secondary', disabled: !canWrite });
  const paint = (): void => { mount(status, enabled ? badge('Aktif', 'success') : badge('Tidak Aktif', 'warning')); mount(toggle, enabled ? 'Matikan Dispatch' : 'Aktifkan Dispatch'); };
  const save = async (): Promise<void> => { await put('admin/settings/order-dispatch', { enabled, offer_seconds: num(seconds), max_drivers: num(drivers) }); };
  toggle.addEventListener('click', () => {
    enabled = !enabled;
    toggle.disabled = true;
    save().then(() => { paint(); toast(enabled ? 'Dispatch Order Diaktifkan.' : 'Dispatch Order Dimatikan.', 'success'); }, (error: unknown) => { enabled = !enabled; toast(error instanceof Error ? error.message : 'Pengaturan Gagal Disimpan.', 'error'); }).finally(() => { toggle.disabled = false; });
  });
  if (!canWrite) { seconds.input.setAttribute('disabled', ''); drivers.input.setAttribute('disabled', ''); }
  paint();
  mount(host, card(null, h('div', { class: 'ce-form' },
    keyValues([['Status', status]]),
    h('p', { class: 'ce-muted ce-desc-hide' }, 'Saat Aktif, Order Dari Pelanggan Dan Order Manual Admin Ditawarkan Otomatis Ke Driver Antrean Stay Satu Per Satu, Mulai Dari Yang Paling Lama Menunggu. Bila Tidak Ada Yang Mengambil, Ops Admin Mendapat Popup Untuk Menugaskan. Saat Tidak Aktif, Order Menunggu Ditugaskan Admin Seperti Biasa. Order Yang Dibuat Driver Sendiri Tidak Terpengaruh.'),
    h('p', { class: 'ce-muted ce-desc-hide' }, 'Driver Yang Menolak Atau Mengabaikan ' + data.miss_limit + ' Kali Dalam Sehari Turun Ke Urutan Paling Bawah Antrean Stay.'),
    h('div', { class: 'ce-import-actions' }, toggle),
    seconds.root, drivers.root, notice,
    canWrite ? saveButton('Simpan Waktu Dan Jumlah Driver', async () => { await save(); toast('Pengaturan Dispatch Disimpan.', 'success'); }, notice) : h('p', { class: 'ce-hint' }, 'Perubahan Pengaturan Hanya Oleh Owner.')), { className: 'ce-settings' }));
}

// ---- Rating -------------------------------------------------------------------------------------

type RatingConfig = {
  period_days: number; weight_customer: number; weight_performance: number; weight_professional: number; target_on_bid_days: number; target_orders: number; status: 'ACTIVE' | 'INACTIVE';
  shares: { performance: Partial<Record<keyof typeof PART_LABEL, number>>; professional: Partial<Record<keyof typeof PART_LABEL, number>> };
};

async function ratingTab(host: HTMLElement, canWrite: boolean): Promise<void> {
  const { data } = await get<RatingConfig>('admin/rating-config');
  const period = numberField('period_days', 'Periode Penilaian (Hari)', data.period_days, { min: 7, max: 365 });
  const wCustomer = numberField('weight_customer', 'Porsi Penilaian Pelanggan (%)', data.weight_customer, { min: 0, max: 100 });
  const wPerformance = numberField('weight_performance', 'Porsi Performa (%)', data.weight_performance, { min: 0, max: 100 });
  const wProfessional = numberField('weight_professional', 'Porsi Profesionalitas (%)', data.weight_professional, { min: 0, max: 100 });
  const targetDays = numberField('target_on_bid_days', 'Target Hari ON BID Per Periode', data.target_on_bid_days, { min: 1 });
  const targetOrders = numberField('target_orders', 'Target Order Selesai Per Periode', data.target_orders, { min: 1 });
  const status = withValue(field({ name: 'status', label: 'Status', options: STATUS_OPTIONS }), data.status);
  const all = [period, wCustomer, wPerformance, wProfessional, targetDays, targetOrders, status];
  const notice = h('div', { class: 'ce-inline-notice', role: 'alert', hidden: true });
  const total = h('div', { role: 'status' });
  const showTotal = (): void => { const sum = num(wCustomer) + num(wPerformance) + num(wProfessional); mount(total, badge(sum === 100 ? '100%' : sum + '%, Harus 100%', sum === 100 ? 'success' : 'danger')); };
  for (const item of [wCustomer, wPerformance, wProfessional]) item.input.addEventListener('input', showTotal);
  showTotal();
  const inside = (shares: RatingConfig['shares']['performance']): string => (Object.keys(shares) as (keyof typeof PART_LABEL)[]).map((code) => PART_LABEL[code] + ' ' + shares[code] + '%').join(', ');
  if (!canWrite) for (const item of all) item.input.setAttribute('disabled', '');
  mount(host, card('Rating Driver (3 Faktor)', h('div', { class: 'ce-form' },
    h('p', { class: 'ce-muted ce-desc-hide' }, 'Skor Gabungan 0 Sampai 5 Yang Dilihat Driver Dan Admin. Pelanggan Hanya Melihat Penilaian Pelanggan. Target Driver Baru Mengikuti Jumlah Hari Yang Sudah Berjalan.'),
    h('div', { class: 'ce-form-row' }, wCustomer.root, wPerformance.root),
    h('div', { class: 'ce-form-row' }, wProfessional.root, h('div', { class: 'ce-field' }, h('label', null, 'Total Porsi'), total)),
    h('div', { class: 'ce-form-row' }, targetDays.root, targetOrders.root),
    h('div', { class: 'ce-form-row' }, period.root, status.root),
    keyValues([['Isi Performa', inside(data.shares.performance)], ['Isi Profesionalitas', inside(data.shares.professional)]]),
    notice,
    canWrite ? saveButton('Simpan Pengaturan Rating', async () => {
      await put('admin/rating-config', { period_days: num(period), weight_customer: num(wCustomer), weight_performance: num(wPerformance), weight_professional: num(wProfessional), target_on_bid_days: num(targetDays), target_orders: num(targetOrders), status: status.value() });
      toast('Pengaturan Rating Disimpan.', 'success');
    }, notice) : h('p', { class: 'ce-hint' }, 'Perubahan Pengaturan Hanya Oleh Owner.')), { className: 'ce-settings' }));
}

// ---- Branding -----------------------------------------------------------------------------------

type Branding = {
  business_name: string; tagline: string | null; footer_note: string | null; company_address: string | null; company_phone: string | null;
  transfer_accounts: { bank: string; account_number: string; holder: string }[]; logo_url: string | null; qris_url: string | null;
};

async function brandingTab(host: HTMLElement, canWrite: boolean): Promise<void> {
  const { data } = await get<Branding>('admin/settings/branding');
  const businessName = field({ name: 'business_name', label: 'Nama Usaha Di Invoice', required: true, maxlength: 80, value: data.business_name, capitalize: true });
  const tagline = field({ name: 'tagline', label: 'Tagline', maxlength: 120, value: data.tagline ?? '', capitalize: true });
  const companyAddress = field({ name: 'company_address', label: 'Alamat Perusahaan', multiline: true, maxlength: 300, value: data.company_address ?? '', capitalize: true, hint: 'Tampil Di Kop Invoice.' });
  const companyPhone = field({ name: 'company_phone', label: 'Telepon/WhatsApp Perusahaan', maxlength: 30, value: data.company_phone ?? '' });
  const footer = field({ name: 'footer_note', label: 'Catatan Kaki Invoice', multiline: true, maxlength: 400, value: data.footer_note ?? '', capitalize: true });
  const accounts = [0, 1, 2].map((index) => {
    const row = data.transfer_accounts[index];
    return { bank: field({ name: 'bank' + index, label: 'Bank ' + (index + 1), maxlength: 60, value: row?.bank ?? '', capitalize: true }), number: field({ name: 'number' + index, label: 'Nomor Rekening ' + (index + 1), inputmode: 'numeric', maxlength: 30, value: row?.account_number ?? '' }), holder: field({ name: 'holder' + index, label: 'Atas Nama ' + (index + 1), maxlength: 80, value: row?.holder ?? '', capitalize: true }) };
  });
  const all = [businessName, tagline, companyAddress, companyPhone, footer, ...accounts.flatMap((item) => [item.bank, item.number, item.holder])];
  const notice = h('div', { class: 'ce-inline-notice', role: 'alert', hidden: true });
  if (!canWrite) for (const item of all) item.input.setAttribute('disabled', '');
  /** Logo and QRIS show as an information table; the upload form opens only from the Ganti button. */
  const imageCard = (opts: { title: string; field: string; label: string; hint: string; current: string | null; emptyText: string; usedFor: string; route: string; alt: string; noun: string }): HTMLElement => {
    const preview = opts.current ? h('img', { class: 'ce-photo-preview', src: opts.current, alt: opts.alt }) : h('p', { class: 'ce-muted ce-keep' }, opts.emptyText);
    const openUpload = (): void => {
      const picker = photoField(opts.field, opts.label, { hint: opts.hint });
      const failure = h('div', { class: 'ce-inline-notice', role: 'alert', hidden: true });
      const upload = button('Unggah ' + opts.noun, { variant: 'primary', icon: 'upload', onClick: (_event, target) => {
        failure.hidden = true;
        if (!picker.value()) { picker.setError('Pilih Gambar ' + opts.noun + '.'); return; }
        picker.setError(null);
        void withBusy(target, async () => {
          await post(opts.route, { image: picker.value() }, { timeoutMs: 45_000 });
          toast(opts.noun.charAt(0).toUpperCase() + opts.noun.slice(1) + ' diperbarui.', 'success');
          dialog.close();
          void show();
        }, (error) => { failure.hidden = false; failure.textContent = friendlyError(error); });
      } });
      const dialog = openDialog({ title: 'Ganti ' + opts.noun, variant: 'drawer', body: h('div', { class: 'ce-form' }, preview, picker.root, failure, h('div', { class: 'ce-dialog-foot' }, upload)) });
    };
    return card(opts.title, h('div', { class: 'ce-stack' },
      keyValues([['Status', opts.current ? 'Terpasang' : 'Belum Ada'], ['Dipakai Di', opts.usedFor]]),
      preview,
      canWrite ? button('Ganti ' + opts.noun, { icon: 'upload', onClick: openUpload }) : null), { className: 'ce-settings' });
  };

  mount(host,
    imageCard({ title: 'Logo', field: 'logo', label: 'Logo (JPG/PNG)', hint: 'Tampil Di Halaman Invoice Pelanggan. Gunakan Gambar Persegi Atau Lebar, Maks. Beberapa Ratus KB.', current: data.logo_url, emptyText: 'Belum Ada Logo. Halaman Invoice Memakai Tanda "Ce" Bawaan.', usedFor: 'Halaman Invoice Pelanggan', route: 'admin/settings/logo', alt: 'Logo Saat Ini', noun: 'logo' }),
    imageCard({ title: 'QRIS CAK ED DELIVERY (Top-up Driver)', field: 'qris', label: 'Gambar QRIS (JPG/PNG)', hint: 'Tampil Di Form Top-up Saldo Driver Dan Bisa Diunduh Driver. Pakai Gambar QRIS Statis CAK ED DELIVERY.', current: data.qris_url, emptyText: 'Belum Ada QRIS. Driver Hanya Melihat Unggah Bukti Transfer.', usedFor: 'Form Top-up Saldo Driver', route: 'admin/settings/qris', alt: 'QRIS Saat Ini', noun: 'QRIS' }),
    card('Invoice Dan Pembayaran Transfer', h('div', { class: 'ce-form' },
      h('div', { class: 'ce-form-row' }, businessName.root, tagline.root), companyAddress.root, h('div', { class: 'ce-form-row' }, companyPhone.root, footer.root),
      h('p', { class: 'ce-muted ce-desc-hide' }, 'Rekening Tujuan Transfer Pelanggan Ditampilkan Di Invoice Untuk Order Dengan Pembayaran Transfer.'),
      accounts.flatMap((item) => [item.bank.root, item.number.root, item.holder.root]), notice,
      canWrite ? saveButton('Simpan Pengaturan Invoice', async () => {
        const transfer_accounts = accounts.filter((item) => item.bank.value() || item.number.value() || item.holder.value()).map((item) => ({ bank: item.bank.value(), account_number: item.number.value(), holder: item.holder.value() }));
        await put('admin/settings/branding', { business_name: businessName.value(), tagline: tagline.value() || null, footer_note: footer.value() || null, company_address: companyAddress.value() || null, company_phone: companyPhone.value() || null, transfer_accounts });
        toast('Pengaturan Invoice Disimpan.', 'success');
      }, notice) : h('p', { class: 'ce-hint' }, 'Perubahan Hanya Oleh Owner.')), { className: 'ce-settings' }));
  async function show(): Promise<void> { await brandingTab(host, canWrite); }
}

// ---- App icons (Pasang Aplikasi) ---------------------------------------------------------------------

type AppIcons = { limits: { format: string; min_px: number; max_px: number; max_bytes: number }; roles: { role: 'admin' | 'driver' | 'merchant'; custom: boolean; url: string }[] };
const ROLE_LABEL = { admin: 'Admin', driver: 'Driver', merchant: 'Merchant' } as const;

/** PNG picker that keeps the file byte-for-byte (the photo picker would re-compress it to a JPEG) and checks format, size and dimensions before upload. */
function iconPicker(limits: AppIcons['limits']): { root: HTMLElement; value: () => string; setError: (message: string | null) => void } {
  let dataUrl = '';
  const errorNode = h('small', { class: 'ce-field-error', role: 'alert' });
  const preview = h('img', { class: 'ce-photo-preview', alt: 'Pratinjau Logo Aplikasi', hidden: true });
  const input = h('input', { id: 'f-app-icon', name: 'app_icon', type: 'file', accept: 'image/png', 'aria-describedby': 'f-app-icon-hint' });
  const fail = (message: string): void => { dataUrl = ''; preview.hidden = true; input.value = ''; errorNode.textContent = message; };
  input.addEventListener('change', () => {
    dataUrl = ''; preview.hidden = true; errorNode.textContent = '';
    const file = input.files?.[0];
    if (!file) return;
    if (file.type !== 'image/png') { fail('File Harus Berformat PNG.'); return; }
    if (file.size > limits.max_bytes) { fail('Ukuran File ' + Math.ceil(file.size / 1000) + ' KB, Melebihi Batas ' + limits.max_bytes / 1000 + ' KB.'); return; }
    const reader = new FileReader();
    reader.addEventListener('load', () => {
      const result = String(reader.result);
      const probe = new Image();
      probe.addEventListener('load', () => {
        if (probe.naturalWidth !== probe.naturalHeight) { fail('Gambar Harus Persegi. Gambar Ini ' + probe.naturalWidth + ' x ' + probe.naturalHeight + ' px.'); return; }
        if (probe.naturalWidth < limits.min_px || probe.naturalWidth > limits.max_px) { fail('Ukuran Harus ' + limits.min_px + '–' + limits.max_px + ' px. Gambar Ini ' + probe.naturalWidth + ' x ' + probe.naturalHeight + ' px.'); return; }
        dataUrl = result; preview.src = result; preview.hidden = false;
      });
      probe.addEventListener('error', () => { fail('Gambar Tidak Dapat Dibaca.'); });
      probe.src = result;
    });
    reader.addEventListener('error', () => { fail('File Tidak Dapat Dibaca.'); });
    reader.readAsDataURL(file);
  });
  const root = h('div', { class: 'ce-field' }, h('label', { for: 'f-app-icon' }, 'Logo Aplikasi (PNG)'), input, preview,
    h('small', { id: 'f-app-icon-hint', class: 'ce-hint' }, 'PNG, Persegi, ' + limits.min_px + 'x' + limits.min_px + ' Sampai ' + limits.max_px + 'x' + limits.max_px + ' px, Maks. ' + limits.max_bytes / 1000 + ' KB.'), errorNode);
  return { root, value: () => dataUrl, setError(message) { errorNode.textContent = message ?? ''; } };
}

/** Icon of each installable app (Admin, Driver, Merchant); the Owner can replace the default with a logo of their own. */
async function appIconsTab(host: HTMLElement, canWrite: boolean): Promise<void> {
  const { data } = await get<AppIcons>('admin/settings/app-icons');
  const { limits } = data;
  const reload = (): void => { void appIconsTab(host, canWrite); };
  const hint = h('div', { class: 'ce-stack' },
    h('p', { class: 'ce-muted ce-desc-hide' }, 'Logo Ini Menjadi Ikon Aplikasi Di Layar Utama HP Saat Pengguna Menekan "Pasang Aplikasi", Dan Ikon Tab Browser. Tiap Peran Punya Ikon Sendiri.'),
    keyValues([['Format', limits.format + ' (Bukan JPG)'], ['Resolusi', 'Persegi, ' + limits.min_px + ' x ' + limits.min_px + ' Sampai ' + limits.max_px + ' x ' + limits.max_px + ' px'], ['Ukuran File Maks.', limits.max_bytes / 1000 + ' KB']]),
    h('p', { class: 'ce-hint ce-desc-hide' }, 'Letakkan Logo Di Tengah Dengan Ruang Kosong Sekitar 10% Di Tepi Supaya Tidak Terpotong Pada Ikon Bulat Android, Dan Pakai Latar Berwarna (Bukan Transparan). Aplikasi Yang Sudah Terpasang Memperbarui Ikon Sendiri Dalam Beberapa Hari; Pasang Ulang Bila Ingin Langsung Berubah.'));
  const roleCard = (item: AppIcons['roles'][number]): HTMLElement => {
    const label = ROLE_LABEL[item.role];
    const openUpload = (): void => {
      const picker = iconPicker(limits);
      const failure = h('div', { class: 'ce-inline-notice', role: 'alert', hidden: true });
      const upload = button('Unggah Logo', { variant: 'primary', icon: 'upload', onClick: (_event, target) => {
        failure.hidden = true;
        if (!picker.value()) { picker.setError('Pilih File PNG Yang Sesuai Ketentuan.'); return; }
        picker.setError(null);
        void withBusy(target, async () => { await post('admin/settings/app-icons/' + item.role, { image: picker.value() }, { timeoutMs: 45_000 }); toast('Logo Aplikasi ' + label + ' Diperbarui.', 'success'); dialog.close(); reload(); }, (error) => { failure.hidden = false; failure.textContent = friendlyError(error); });
      } });
      const dialog = openDialog({ title: 'Ganti Logo Aplikasi ' + label, variant: 'drawer', body: h('div', { class: 'ce-form' }, picker.root, failure, h('div', { class: 'ce-dialog-foot' }, upload)) });
    };
    const useDefault = (target: HTMLButtonElement): void => {
      void confirmDialog('Pakai Logo Bawaan?', 'Logo Yang Diunggah Dilepas Dari Aplikasi ' + label + '.', 'Ya, Pakai Bawaan').then((yes) => {
        if (!yes) return;
        void withBusy(target, async () => { await del('admin/settings/app-icons/' + item.role); toast('Logo Bawaan Dipakai.', 'success'); reload(); }, (error) => { toast(friendlyError(error), 'error'); });
      });
    };
    return card('Aplikasi ' + label, h('div', { class: 'ce-stack' },
      keyValues([['Status', item.custom ? 'Logo Kustom' : 'Logo Bawaan']]),
      h('img', { class: 'ce-photo-preview', src: item.url, alt: 'Logo Aplikasi ' + label + ' Saat Ini', width: '96', height: '96' }),
      canWrite ? h('div', { class: 'ce-actions' }, button('Ganti Logo', { icon: 'upload', onClick: openUpload }), item.custom ? button('Pakai Bawaan', { onClick: (_event, target) => { useDefault(target); } }) : null) : null), { className: 'ce-settings' });
  };
  mount(host, card('Logo Aplikasi Per Peran', hint, { className: 'ce-settings' }), ...data.roles.map(roleCard));
}

// ---- Company profile site -------------------------------------------------------------------------

type CompanySite = { hero_title: string; hero_description: string; primary_label: string; secondary_label: string; banner_url: string | null; publish_configured: boolean; published: boolean | null };

/** Hero banner and text of the public www site. The site itself is static; saving here republishes its config file. */
async function companySiteTab(host: HTMLElement, canWrite: boolean): Promise<void> {
  const { data } = await get<CompanySite>('admin/settings/company-site');
  const title = field({ name: 'hero_title', label: 'Judul', required: true, maxlength: 120, value: data.hero_title });
  const description = field({ name: 'hero_description', label: 'Deskripsi', required: true, multiline: true, maxlength: 400, value: data.hero_description });
  const primary = field({ name: 'primary_label', label: 'Label Tombol Utama', required: true, maxlength: 40, value: data.primary_label, hint: 'Menuju Marketplace.' });
  const secondary = field({ name: 'secondary_label', label: 'Label Tombol Kedua', required: true, maxlength: 40, value: data.secondary_label, hint: 'Menuju WhatsApp Cak Ed.' });
  const notice = h('div', { class: 'ce-inline-notice', role: 'alert', hidden: true });
  if (!canWrite) for (const item of [title, description, primary, secondary]) item.input.setAttribute('disabled', '');
  const afterSave = (result: CompanySite, message: string): void => {
    toast(result.published === false ? message + ' Tersimpan, Tetapi Belum Tayang Di Situs: Folder Situs Belum Diatur Di Server.' : message + ' Situs Diperbarui.', result.published === false ? 'info' : 'success');
    void companySiteTab(host, canWrite);
  };

  const preview = data.banner_url ? h('img', { class: 'ce-photo-preview', src: data.banner_url, alt: 'Banner Hero Saat Ini' }) : h('p', { class: 'ce-muted ce-keep' }, 'Memakai Tampilan Bawaan (Pola Cak Ed).');
  const openUpload = (): void => {
    const picker = photoField('banner', 'Gambar Banner (JPG/PNG)', { hint: 'Gunakan Gambar Lebar (Landscape). Overlay Gelap Otomatis Supaya Teks Tetap Terbaca.' });
    const failure = h('div', { class: 'ce-inline-notice', role: 'alert', hidden: true });
    const upload = button('Unggah Banner', { variant: 'primary', icon: 'upload', onClick: (_event, target) => {
      failure.hidden = true;
      if (!picker.value()) { picker.setError('Pilih Gambar Banner.'); return; }
      picker.setError(null);
      void withBusy(target, async () => {
        const { data: result } = await post<CompanySite>('admin/settings/company-site/banner', { image: picker.value() }, { timeoutMs: 45_000 });
        dialog.close();
        afterSave(result, 'Banner Diperbarui.');
      }, (error) => { failure.hidden = false; failure.textContent = friendlyError(error); });
    } });
    const dialog = openDialog({ title: 'Ganti Banner', variant: 'drawer', body: h('div', { class: 'ce-form' }, picker.root, failure, h('div', { class: 'ce-dialog-foot' }, upload)) });
  };
  const resetBanner = (target: HTMLButtonElement): void => {
    void confirmDialog('Pakai Banner Bawaan?', 'Banner Yang Diunggah Dilepas Dari Situs. Gambarnya Tidak Dihapus Dari Penyimpanan.', 'Ya, Pakai Bawaan').then((yes) => {
      if (!yes) return;
      void withBusy(target, async () => { const { data: result } = await del<CompanySite>('admin/settings/company-site/banner'); afterSave(result, 'Banner Bawaan Dipakai.'); }, (error) => { toast(friendlyError(error), 'error'); });
    });
  };

  mount(host,
    data.publish_configured ? null : h('p', { class: 'ce-inline-notice' }, 'Folder Situs Belum Diatur Di Server Ini (COMPANY_SITE_DIR). Perubahan Tersimpan Tetapi Belum Tayang Di Situs.'),
    card('Banner Hero', h('div', { class: 'ce-stack' }, preview,
      canWrite ? h('div', { class: 'ce-actions' }, button('Ganti Banner', { icon: 'upload', onClick: openUpload }), data.banner_url ? button('Pakai Bawaan', { onClick: (_event, target) => { resetBanner(target); } }) : null) : null,
      h('p', { class: 'ce-hint ce-desc-hide' }, 'Overlay Gelap Otomatis Supaya Teks Tetap Terbaca.')), { className: 'ce-settings' }),
    card('Teks Hero', h('div', { class: 'ce-form' }, title.root, description.root, h('div', { class: 'ce-form-row' }, primary.root, secondary.root), notice,
      canWrite ? saveButton('Simpan Perubahan', async () => {
        for (const item of [title, description, primary, secondary]) item.setError(null);
        const { data: result } = await put<CompanySite>('admin/settings/company-site', { hero_title: title.value(), hero_description: description.value(), primary_label: primary.value(), secondary_label: secondary.value() });
        afterSave(result, 'Teks Hero Disimpan.');
      }, notice) : h('p', { class: 'ce-hint' }, 'Perubahan Hanya Oleh Owner.')), { className: 'ce-settings' }));
}

/** Loyalty as its own page under the Pelanggan menu (Owner, 25 Okt 2026); the same program is also reachable from Master Data. */
// ---- Sound notifikasi -------------------------------------------------------------------------------

async function soundsTab(host: HTMLElement, canWrite: boolean): Promise<void> {
  const { data } = await get<SoundSettings>('settings/sounds');
  const options = SOUND_IDS.map((id) => ({ value: id, label: SOUND_LABELS[id] }));
  const toggleOptions = [{ value: 'on', label: 'Menyala' }, { value: 'off', label: 'Mati' }];
  const voiceOptions = [{ value: 'on', label: 'Dibacakan (Suara Ucapan Indonesia)' }, { value: 'off', label: 'Nada Saja' }];
  const rows = SOUND_CUES.map((cue) => {
    const info = CUE_INFO[cue];
    const current = data.cues[cue];
    const state = withValue(field({ name: cue + '_on', label: 'Status', options: toggleOptions }), current.enabled ? 'on' : 'off');
    const sound = withValue(field({ name: cue + '_sound', label: 'Nada', options }), current.sound);
    const voice = info.spoken ? withValue(field({ name: cue + '_voice', label: 'Bentuk', options: voiceOptions }), current.voice ? 'on' : 'off') : null;
    const roleBoxes = SOUND_ROLES.map((role) => {
      const box = h('input', { type: 'checkbox', checked: current.roles.includes(role), disabled: !canWrite }) as HTMLInputElement;
      return { role, box, node: h('label', { class: 'ce-check' }, box, ' ', SOUND_ROLE_LABELS[role]) };
    });
    if (!canWrite) for (const item of [state, sound, voice]) item?.input.setAttribute('disabled', '');
    const preview = button('Coba Suara', { icon: 'bell', onClick: () => { playSound(sound.value() as (typeof SOUND_IDS)[number]); if (voice?.value() === 'on') speak(CUE_INFO[cue].hint.match(/"([^"]+)"/)?.[1] ?? info.title); } });
    const node = h('div', { class: 'ce-stack' }, h('h3', null, info.title), h('p', { class: 'ce-muted ce-desc-hide' }, info.hint),
      h('div', { class: 'ce-form-row' }, state.root, sound.root, voice?.root ?? null),
      h('div', null, h('strong', null, 'Siapa Yang Mendengar'), h('div', { class: 'ce-actions' }, ...roleBoxes.map((item) => item.node))), preview);
    return { cue, state, sound, voice, roleBoxes, node };
  });
  const stepBoxes = PROGRESS_STEPS.map((step) => {
    const box = h('input', { type: 'checkbox', checked: data.progress_steps.includes(step), disabled: !canWrite }) as HTMLInputElement;
    return { step, box, node: h('label', { class: 'ce-check' }, box, ' ', PROGRESS_STEPS_LABEL[step]) };
  });
  const notice = h('div', { class: 'ce-inline-notice', role: 'alert', hidden: true });
  mount(host, card(null, h('div', { class: 'ce-form' },
    h('p', { class: 'ce-muted ce-desc-hide' }, 'Atur Setiap Suara: Menyala Atau Mati, Nadanya, Dibacakan Atau Tidak, Dan Peran Mana Yang Mendengarnya. Suara Hanya Berbunyi Saat Aplikasi Atau Portal Terbuka Dan Setelah Layar Pernah Disentuh Atau Diklik (Aturan Peramban). Tombol "Suara" Di Pojok Atas Portal Admin Membisukan Hanya Perangkat Itu.'),
    ...rows.map((row) => row.node),
    h('div', { class: 'ce-stack' }, h('h3', null, 'Tahap Progress Yang Dibacakan'), h('p', { class: 'ce-muted ce-desc-hide' }, 'Berlaku Untuk "Progress Driver Dibacakan". Hilangkan Centang Pada Tahap Yang Tidak Perlu Dibacakan Supaya Tidak Terlalu Ramai.'),
      h('div', { class: 'ce-actions' }, ...stepBoxes.map((item) => item.node))),
    notice,
    canWrite ? saveButton('Simpan Sound', async () => {
      const cues = Object.fromEntries(rows.map((row) => [row.cue, { enabled: row.state.value() === 'on', sound: row.sound.value(), voice: row.voice?.value() === 'on', roles: row.roleBoxes.filter((item) => item.box.checked).map((item) => item.role) }]));
      await put('admin/settings/sounds', { cues, progress_steps: stepBoxes.filter((item) => item.box.checked).map((item) => item.step) });
      toast('Sound Notifikasi Disimpan. Perangkat Memakai Pilihan Baru Saat Tersambung Ulang.', 'success');
    }, notice) : h('p', { class: 'ce-hint' }, 'Perubahan Sound Hanya Oleh Owner.')), { className: 'ce-settings' }));
}

export function renderLoyaltyPage(host: HTMLElement, app: AppContext): void {
  const canWrite = app.identity.permissions.includes('masterdata.manage');
  const body = h('div', { class: 'ce-stack' }, skeleton(3));
  mount(host, h('div', { class: 'ce-stack' }, pageHead('Loyalty Pelanggan', 'Aturan Gratis Ongkir Untuk Pelanggan Setia.'), canWrite ? null : h('p', { class: 'ce-inline-notice' }, 'Anda Dapat Melihat Pengaturan. Perubahan Hanya Oleh Owner.'), body));
  void loyaltyTab(body, canWrite).catch((error: unknown) => { mount(body, errorState(error instanceof Error ? error.message : 'Program Loyalty Tidak Dapat Dimuat.', () => { renderLoyaltyPage(host, app); })); });
}

// ---- Sections of the Master Data hub --------------------------------------------------------------

export function settingsSections(app: AppContext): HubSection[] {
  const canWrite = app.identity.permissions.includes('masterdata.manage');
  const notice = canWrite ? null : h('p', { class: 'ce-inline-notice' }, 'Anda Dapat Melihat Pengaturan. Perubahan Hanya Oleh Owner.');
  const run = (tab: (host: HTMLElement, canWrite: boolean) => Promise<void>) => async (panel: HTMLElement) => { const body = h('div', { class: 'ce-stack' }); await tab(body, canWrite); mount(panel, notice ? notice.cloneNode(true) as HTMLElement : null, body); };
  const can = (permission: string) => app.identity.permissions.includes(permission);
  return [
    ...(can('settings.tariff.read') ? [
      { id: 'loyalty', label: 'Loyalty Pelanggan', group: 'Program', icon: 'star', render: run(loyaltyTab) },
      { id: 'rating', label: 'Rating Driver', heading: 'Pengaturan Rating', group: 'Program', icon: 'chart', render: run(ratingTab) },
      { id: 'min-balance', label: 'Saldo Minimal ON BID', group: 'Program', icon: 'wallet', render: run(minBalanceTab) },
      { id: 'office-location', label: 'Lokasi Kantor (Absen)', group: 'Program', icon: 'pin', render: run(officeTab) },
      { id: 'dispatch', label: 'Dispatch Order Ke Driver', group: 'Program', icon: 'user', render: run(dispatchTab) },
      { id: 'progress-gaps', label: 'Jeda Progress Driver', group: 'Program', icon: 'progress', render: run(progressGapsTab) },
    ] satisfies HubSection[] : []),
    ...(can('settings.system.read') ? [
      { id: 'sounds', label: 'Sound Notifikasi', group: 'Sistem & Tampilan', icon: 'bell', render: run(soundsTab) },
      { id: 'branding', label: 'Logo, QRIS, Dan Invoice', group: 'Sistem & Tampilan', icon: 'file', render: run(brandingTab) },
      { id: 'app-icons', label: 'Logo Aplikasi', group: 'Sistem & Tampilan', icon: 'download', render: run(appIconsTab) },
      { id: 'company-site', label: 'Situs Company Profile', group: 'Sistem & Tampilan', icon: 'file', render: run(companySiteTab) },
    ] satisfies HubSection[] : []),
    // Connection settings hold credentials, so they belong to the Owner only.
    ...(canWrite ? [
      { id: 'whatsapp', label: 'WhatsApp (Fonnte)', group: 'Sistem & Tampilan', icon: 'whatsapp' as const, render: run(whatsappTab) },
      { id: 'order-parser', label: 'Parser Order', group: 'Sistem & Tampilan', icon: 'key' as const, render: run(orderParserTab) },
      { id: 'system', label: 'Sistem', group: 'Sistem & Tampilan', icon: 'key' as const, render: run(systemTab) },
    ] : []),
  ];
}
