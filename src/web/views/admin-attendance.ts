import type { AppContext } from '../session.js';
import { get, type PageInfo } from '../ui/api.js';
import { badge, button, emptyState, errorState, field, skeleton, withBusy, type Tone } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { authImage } from '../ui/files.js';
import { clock } from '../ui/format.js';
import { pageSize } from '../ui/paging.js';

type Row = {
  id: string; type: 'CHECK_IN' | 'CHECK_OUT'; business_date: string; occurred_at: string; photo_file_id: string | null; geofence_status: string; distance_m: number | null; dresscode_purple_percent: number | null;
  location_note: string | null; driver_id: string; driver_code: string; full_name: string;
};
const GEOFENCE: Record<string, { label: string; tone: Tone }> = {
  INSIDE: { label: 'Dalam jangkauan', tone: 'success' }, OUTSIDE: { label: 'Di luar jangkauan', tone: 'danger' }, UNKNOWN: { label: 'Lokasi tidak diketahui', tone: 'warning' }, DISABLED: { label: 'Geofence nonaktif', tone: 'neutral' },
};

export function renderAdminAttendance(host: HTMLElement, _app: AppContext): void {
  let cursor: string | null = null;
  const date = field({ name: 'date', label: 'Tanggal', type: 'date' });
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date());
  date.input.value = today;
  const list = h('div', { class: 'ce-list' });
  const more = button('Muat berikutnya', { onClick: (_event, target) => { void withBusy(target, () => load(true)); } });
  more.hidden = true;
  date.input.addEventListener('change', () => { void load(false); });

  async function load(append: boolean): Promise<void> {
    if (!append) mount(list, skeleton(3));
    try {
      const { data, page } = await get<Row[]>('admin/attendance?limit=' + pageSize(20) + '&date=' + encodeURIComponent(date.value() || today) + (append && cursor ? '&cursor=' + encodeURIComponent(cursor) : ''));
      if (!append) mount(list);
      if (!data.length && !append) list.append(emptyState('history', 'Belum ada absensi', 'Tidak ada catatan absensi pada tanggal ini.'));
      for (const row of data) {
        const geo = GEOFENCE[row.geofence_status] ?? { label: row.geofence_status, tone: 'neutral' as Tone };
        list.append(h('article', { class: 'ce-list-item' },
          h('div', null,
            h('strong', null, row.full_name),
            h('small', null, row.driver_code + ' · ' + (row.type === 'CHECK_IN' ? 'Masuk' : 'Pulang') + ' ' + clock(row.occurred_at)),
            h('div', { class: 'ce-badges' }, badge(geo.label, geo.tone, 'pin'), row.distance_m !== null ? badge(row.distance_m + ' m dari titik', 'info', 'route') : null,
              row.type === 'CHECK_IN' && row.dresscode_purple_percent !== null ? badge('Ungu ' + row.dresscode_purple_percent + '%', row.dresscode_purple_percent >= 40 ? 'success' : 'warning', 'shield') : null),
            row.location_note ? h('small', null, row.location_note) : null),
          row.photo_file_id ? h('div', { class: 'ce-thumb' }, authImage(row.photo_file_id, 'Selfie absensi')) : null));
      }
      const info: PageInfo | null = page;
      cursor = info?.next_cursor ?? null;
      more.hidden = !info?.has_more || !cursor;
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Data tidak dapat dimuat.', () => { void load(false); })); }
  }

  mount(host, h('div', { class: 'ce-stack' }, h('h1', { class: 'ce-page-title' }, 'Riwayat Absensi'), date.root, list, more));
  void load(false);
}
