import type { AppContext } from '../session.js';
import { ApiError, get, getObjectUrl, post, type PageInfo } from '../ui/api.js';
import { badge, button, confirmDialog, dataTable, emptyState, errorState, field, friendlyError, pageHead, skeleton, toast, type Tone } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { authImage, purpleShare } from '../ui/files.js';
import { clock } from '../ui/format.js';
import { pageSize } from '../ui/paging.js';
import { pageParam, pager } from '../ui/pager.js';

type Row = {
  id: string; type: 'CHECK_IN' | 'CHECK_OUT'; business_date: string; occurred_at: string; photo_file_id: string | null; geofence_status: string; distance_m: number | null; dresscode_purple_percent: number | null;
  location_note: string | null; driver_id: string; driver_code: string; full_name: string;
};
const GEOFENCE: Record<string, { label: string; tone: Tone }> = {
  INSIDE: { label: 'Dalam Jangkauan', tone: 'success' }, OUTSIDE: { label: 'Di Luar Jangkauan', tone: 'danger' }, UNKNOWN: { label: 'Lokasi Tidak Diketahui', tone: 'warning' }, DISABLED: { label: 'Geofence Nonaktif', tone: 'neutral' },
};

export function renderAdminAttendance(host: HTMLElement, _app: AppContext): void {
  let rows: Row[] = [];
  const date = field({ name: 'date', label: 'Tanggal', type: 'date' });
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date());
  date.input.value = today;
  const list = h('div', { class: 'ce-stack' });
  const more = pager('admin-attendance:1', () => { void load(true); });
  date.input.addEventListener('change', () => { more.reset(); void load(false); });

  async function load(append: boolean): Promise<void> {
    if (!append) { rows = []; mount(list, skeleton(3)); }
    try {
      const { data, page } = await get<Row[]>('admin/attendance?limit=' + pageSize(20) + '&date=' + encodeURIComponent(date.value() || today) + pageParam(more.page()));
      rows = data;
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
              row.type === 'CHECK_IN' && row.dresscode_purple_percent !== null ? badge(row.dresscode_purple_percent >= 40 ? 'Berjaket' : 'Tanpa Jaket', row.dresscode_purple_percent >= 40 ? 'success' : 'warning', 'shield') : '—',
              row.photo_file_id ? h('div', { class: 'ce-thumb' }, authImage(row.photo_file_id, 'Selfie Absensi')) : '—',
            ];
          })));
      }
      const info: PageInfo | null = page;
      more.set({ has_more: Boolean(info?.has_more), total: info?.total, limit: info?.limit ?? 20 });
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Data Tidak Dapat Dimuat.', () => { void load(false); })); }
  }

  const progress = h('small', { class: 'ce-hint' });
  const remeasure = button('Ukur Ulang Jaket 14 Hari', { icon: 'refresh', onClick: () => { void runRemeasure(); } });
  /** Re-measures the stored check-in photos of the rating window with the current detector (see jacketRemeasureList on the server). */
  async function runRemeasure(): Promise<void> {
    const ok = await confirmDialog('Ukur Ulang Jaket?', 'Foto Absen Masuk 14 Hari Terakhir Diukur Ulang Dengan Pengukur Jaket Terbaru, Lalu Skor Jaket Driver Diperbarui. Biarkan Halaman Ini Terbuka Sampai Selesai.', 'Ya, Ukur Ulang');
    if (!ok) return;
    remeasure.disabled = true;
    try {
      const { data: items } = await get<{ id: string; photo_file_id: string }[]>('admin/attendance/jacket-remeasure');
      let done = 0; let failed = 0; let saved = 0;
      let batch: { id: string; percent: number }[] = [];
      const flush = async () => { if (batch.length) { const result = await post<{ updated: number }>('admin/attendance/jacket-remeasure', { items: batch }); saved += result.data.updated; batch = []; } };
      for (const item of items) {
        progress.textContent = 'Mengukur ' + (done + failed + 1) + ' Dari ' + items.length + '…';
        try {
          const url = await getObjectUrl('files/' + item.photo_file_id);
          try {
            const bytes = await (await fetch(url)).blob();
            const dataUrl = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(new Error('read')); reader.readAsDataURL(bytes); });
            batch.push({ id: item.id, percent: await purpleShare(dataUrl) }); done += 1;
          } finally { URL.revokeObjectURL(url); }
        } catch { failed += 1; }
        if (batch.length >= 50) await flush();
      }
      await flush();
      progress.textContent = '';
      toast(saved + ' Foto Selesai Diukur Ulang' + (failed ? ', ' + failed + ' Foto Tidak Dapat Dibaca.' : '.'), 'success');
      void load(false);
    } catch (error) { progress.textContent = ''; toast(error instanceof ApiError ? friendlyError(error) : 'Pengukuran Ulang Gagal.', 'error'); } finally { remeasure.disabled = false; }
  }

  mount(host, h('div', { class: 'ce-stack' }, pageHead('Riwayat Absensi', 'Absensi Masuk Dan Pulang Driver Pada Tanggal Yang Dipilih.'),
    h('div', { class: 'ce-toolbar' }, h('div', { class: 'ce-toolbar-search' }, date.root), remeasure), progress, list, more.root));
  void load(false);
}
