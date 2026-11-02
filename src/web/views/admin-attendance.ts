import type { AppContext } from '../session.js';
import { get, type PageInfo } from '../ui/api.js';
import { badge, button, dataTable, emptyState, errorState, field, pageHead, skeleton, withBusy, type Tone } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { authImage } from '../ui/files.js';
import { clock } from '../ui/format.js';
import { pageSize } from '../ui/paging.js';

type Row = {
  id: string; type: 'CHECK_IN' | 'CHECK_OUT'; business_date: string; occurred_at: string; photo_file_id: string | null; geofence_status: string; distance_m: number | null; dresscode_purple_percent: number | null;
  location_note: string | null; driver_id: string; driver_code: string; full_name: string;
};
const GEOFENCE: Record<string, { label: string; tone: Tone }> = {
  INSIDE: { label: 'Dalam Jangkauan', tone: 'success' }, OUTSIDE: { label: 'Di Luar Jangkauan', tone: 'danger' }, UNKNOWN: { label: 'Lokasi Tidak Diketahui', tone: 'warning' }, DISABLED: { label: 'Geofence Nonaktif', tone: 'neutral' },
};

export function renderAdminAttendance(host: HTMLElement, _app: AppContext): void {
  let cursor: string | null = null;
  let rows: Row[] = [];
  const date = field({ name: 'date', label: 'Tanggal', type: 'date' });
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date());
  date.input.value = today;
  const list = h('div', { class: 'ce-stack' });
  const more = button('Muat Berikutnya', { onClick: (_event, target) => { void withBusy(target, () => load(true)); } });
  more.hidden = true;
  date.input.addEventListener('change', () => { void load(false); });

  async function load(append: boolean): Promise<void> {
    if (!append) { rows = []; mount(list, skeleton(3)); }
    try {
      const { data, page } = await get<Row[]>('admin/attendance?limit=' + pageSize(20) + '&date=' + encodeURIComponent(date.value() || today) + (append && cursor ? '&cursor=' + encodeURIComponent(cursor) : ''));
      rows = append ? rows.concat(data) : data;
      if (!rows.length) {
        mount(list, emptyState('history', 'Belum Ada Absensi', 'Tidak Ada Catatan Absensi Pada Tanggal Ini.'));
      } else {
        mount(list, dataTable([{ label: 'Driver', title: true }, { label: 'Kode' }, { label: 'Jenis' }, { label: 'Waktu' }, { label: 'Lokasi' }, { label: 'Dresscode' }, { label: 'Foto', action: true }],
          rows.map((row) => {
            const geo = GEOFENCE[row.geofence_status] ?? { label: row.geofence_status, tone: 'neutral' as Tone };
            return [
              h('div', null, h('strong', null, row.full_name), row.location_note ? h('small', { class: 'ce-hint ce-block' }, row.location_note) : null),
              row.driver_code,
              row.type === 'CHECK_IN' ? 'Masuk' : 'Pulang',
              clock(row.occurred_at),
              h('div', { class: 'ce-badges' }, badge(geo.label, geo.tone, 'pin'), row.distance_m !== null ? badge(row.distance_m + ' m', 'info', 'route') : null),
              row.type === 'CHECK_IN' && row.dresscode_purple_percent !== null ? badge((row.dresscode_purple_percent >= 40 ? 'Berjaket' : 'Tanpa Jaket') + ' · Ungu ' + row.dresscode_purple_percent + '%', row.dresscode_purple_percent >= 40 ? 'success' : 'warning', 'shield') : '—',
              row.photo_file_id ? h('div', { class: 'ce-thumb' }, authImage(row.photo_file_id, 'Selfie Absensi')) : '—',
            ];
          })));
      }
      const info: PageInfo | null = page;
      cursor = info?.next_cursor ?? null;
      more.hidden = !info?.has_more || !cursor;
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Data Tidak Dapat Dimuat.', () => { void load(false); })); }
  }

  mount(host, h('div', { class: 'ce-stack' }, pageHead('Riwayat Absensi', 'Absensi Masuk Dan Pulang Driver Pada Tanggal Yang Dipilih.'),
    h('div', { class: 'ce-toolbar' }, h('div', { class: 'ce-toolbar-search' }, date.root)), list, more));
  void load(false);
}
