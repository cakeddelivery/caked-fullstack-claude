import { get, post } from '../ui/api.js';
import { badge, button, card, errorState, field, formDialog, withBusy, type Tone } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { authImage } from '../ui/files.js';
import { clock, dateTime } from '../ui/format.js';
import { PHOTO_VERDICT, RAIN_SOURCE, rainPlace, rainSummary, type RainFinding, type RainPhotoCheck } from '../ui/rain-text.js';

/** One change of the charge with its proof (RainChange in src/modules/orders/rain.ts). */
export type RainChangeView = {
  by: 'DRIVER' | 'ADMIN'; automatic: boolean; rain: boolean; reason: string | null; at: string; photo_file_id: string | null; taken_at: string | null;
  latitude: number | null; longitude: number | null; accuracy_m: number | null; weather: RainFinding | null; photo_check: RainPhotoCheck | null;
};
export type RainOrderView = {
  id: string; status: string; charge_flags?: { rain: boolean } | undefined; rain_identified?: (RainFinding & { at: string }) | null | undefined; rain_changes?: RainChangeView[] | undefined; progress_locations?: unknown[] | undefined;
};
type Moment = RainFinding & { step: string; at: string };

const ENDED = ['COMPLETED', 'CANCELLED', 'FAILED'];
/** Whether the photo backs the change it came with: a dry photo is right for switching the charge off. */
const photoTone = (check: RainPhotoCheck, rain: boolean): Tone => (check.verdict === 'TIDAK_JELAS' ? 'warning' : (check.verdict === 'HUJAN') === rain ? 'success' : 'danger');
/** A photo that arrives this much later than it was taken waited on a phone without signal; both times are then shown. */
const LATE_MS = 2 * 60_000;

/** The rain events of the order history; they carry the step the order was at, which is not what happened. */
export const RAIN_EVENT_LABEL: Record<string, string> = {
  'order.rain_auto': 'Charge Hujan Dinyalakan Driver Dari Data Satelit', 'order.rain_manual': 'Charge Hujan Diubah Driver Dengan Foto', 'order.rain_admin': 'Charge Hujan Diubah Admin', 'order.rain_requested': 'Charge Hujan Diajukan Driver', 'order.rain_reviewed': 'Pengajuan Charge Hujan Diputuskan',
};

const mapLink = (latitude: number, longitude: number): HTMLElement =>
  h('a', { href: 'https://www.google.com/maps/search/?api=1&query=' + latitude + ',' + longitude, target: '_blank', rel: 'noopener noreferrer' }, latitude.toFixed(5) + ', ' + longitude.toFixed(5));

function changeRow(change: RainChangeView): HTMLElement {
  const title = change.automatic ? 'Driver Menyalakan Dari Data Satelit' : (change.by === 'DRIVER' ? 'Driver ' : 'Admin ') + (change.rain ? 'Menyalakan' : 'Mematikan') + (change.photo_file_id ? ' Dengan Foto' : '');
  const late = change.taken_at && Math.abs(Date.parse(change.at) - Date.parse(change.taken_at)) > LATE_MS;
  return h('article', { class: 'ce-list-item' }, h('div', null,
    h('strong', null, title),
    h('small', null, dateTime(change.at) + (late ? ' · Foto Diambil ' + clock(change.taken_at!) + ' WIB' : '')),
    change.reason ? h('small', null, 'Alasan: ' + change.reason) : null,
    change.weather ? h('small', null, 'Satelit: ' + rainSummary(change.weather)) : null,
    change.latitude !== null && change.longitude !== null
      ? h('small', null, (change.weather ? rainPlace(change.weather) : 'Posisi') + ': ', mapLink(change.latitude, change.longitude), change.accuracy_m !== null ? ' · ±' + Math.round(change.accuracy_m) + ' m' : '') : null,
    change.photo_check ? h('div', { class: 'ce-badges' }, badge('AI: ' + PHOTO_VERDICT[change.photo_check.verdict], photoTone(change.photo_check, change.rain))) : null,
    change.photo_check?.reason ? h('small', { class: 'ce-muted' }, change.photo_check.reason) : null,
    change.photo_file_id ? authImage(change.photo_file_id, 'Foto Cuaca Dari Driver') : null));
}

/** The rain at every step of the order, read again from the satellite pictures on request; works for orders of weeks ago too. */
function evidence(orderId: string, stepName: (step: string) => string): HTMLElement {
  const list = h('div', { class: 'ce-list', 'aria-live': 'polite' });
  const step = (row: Moment): string => (row.step === 'PHOTO' ? 'Foto Hujan Diambil' : row.step === 'CREATED' ? 'Order Diproses' : stepName(row.step));
  const load = button('Cek Hujan Di Tiap Langkah', { variant: 'secondary', icon: 'radar', onClick: () => {
    void withBusy(load, async () => {
      try {
        const { data } = await get<{ rows: Moment[] }>('admin/orders/' + orderId + '/rain-evidence');
        mount(list, data.rows.length ? data.rows.map((row) => h('article', { class: 'ce-list-item' }, h('div', null,
          h('strong', null, step(row)), h('small', null, dateTime(row.at) + ' · ' + rainPlace(row)),
          h('div', { class: 'ce-badges' }, badge(rainSummary(row), !row.available ? 'warning' : row.level === 'HERE' ? 'info' : 'neutral')))))
          : h('small', { class: 'ce-muted' }, 'Belum Ada Posisi Driver Yang Tercatat Di Order Ini.'));
      } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Data Hujan Tidak Dapat Dimuat.')); }
    });
  } });
  return h('div', { class: 'ce-stack' }, h('div', { class: 'ce-actions-row' }, load), list);
}

/**
 * Charge hujan of one order (Cak Ed, 23 Nov 2026; evidence added in the audit of 22 Des 2026): what the satellite saw, every change with its photo,
 * time, place and AI view, and a switch for HRD, Ops Admin and Owner (anyone who may correct orders) with a reason. Finished orders use Koreksi Order Selesai.
 */
export function rainCard(order: RainOrderView, options: { canChange: boolean; stepName: (step: string) => string; onDone: () => void }): HTMLElement | null {
  const found = order.rain_identified;
  const changes = order.rain_changes ?? [];
  const on = Boolean(order.charge_flags?.rain);
  const running = ['PICKED_UP', 'GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER'].includes(order.status) || (on && !ENDED.includes(order.status));
  if (!found && !changes.length && !running && !order.progress_locations?.length) return null;
  const change = (): void => {
    const reason = field({ name: 'reason', label: 'Alasan', required: true, multiline: true, maxlength: 300, minlength: 3, capitalize: true, hint: 'Tercatat Di Riwayat Order Dan Log Audit; Driver Diberi Tahu.' });
    formDialog({ title: (on ? 'Matikan' : 'Nyalakan') + ' Charge Hujan', fields: [reason], submitLabel: on ? 'Matikan' : 'Nyalakan', successMessage: 'Charge Hujan Diubah.',
      onSubmit: async () => { await post('admin/orders/' + order.id + '/rain-set', { rain: !on, reason: reason.value() }); options.onDone(); } });
  };
  return card('Charge Hujan', h('div', { class: 'ce-stack' },
    h('div', { class: 'ce-badges' }, badge(on ? 'Aktif' : 'Tidak Aktif', on ? 'success' : 'neutral')),
    h('small', { class: 'ce-hint' }, found ? 'Saat Order Diproses (' + dateTime(found.at) + '): ' + rainSummary(found) + (found.basis ? ' · ' + rainPlace(found) : '') + '.' : 'Hujan Belum Dicek Otomatis Di Order Ini.'),
    changes.length ? h('div', { class: 'ce-list' }, changes.map(changeRow)) : null,
    evidence(order.id, options.stepName),
    h('small', { class: 'ce-muted' }, RAIN_SOURCE),
    options.canChange && running ? h('div', { class: 'ce-actions-row' }, button(on ? 'Matikan Charge Hujan' : 'Nyalakan Charge Hujan', { variant: 'secondary', icon: on ? 'cross' : 'check', onClick: change })) : null));
}
