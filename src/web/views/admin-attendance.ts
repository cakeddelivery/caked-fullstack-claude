import type { AppContext } from '../session.js';
import { ApiError, get, getFileBlob, post, type PageInfo } from '../ui/api.js';
import { badge, button, confirmDialog, emptyState, errorState, field, friendlyError, keyValues, openDialog, pageHead, skeleton, toast, type Tone } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { authImage, avatarImage, purpleShare } from '../ui/files.js';
import { clock, dateOnly } from '../ui/format.js';
import { icon } from '../ui/icons.js';
import { wearsJacket } from '../ui/jacket.js';
import { pageSize } from '../ui/paging.js';
import { pageParam, pager } from '../ui/pager.js';
import { retryWhenLimited } from '../ui/rate-pause.js';

/** One driver on one day: the check-in is the row, the check-out of the same day comes along. */
type Row = {
  id: string; driver_id: string; driver_code: string; full_name: string; business_date: string; occurred_at: string; photo_file_id: string | null; profile_file_id: string | null;
  latitude: number | null; longitude: number | null; accuracy_m: number | null; geofence_status: string; distance_m: number | null; dresscode_purple_percent: number | null; location_note: string | null;
  check_out: { occurred_at: string; photo_file_id: string | null } | null;
};
const PLACE: Record<string, { label: string; tone: Tone }> = {
  INSIDE: { label: 'Dalam Jangkauan', tone: 'success' }, OUTSIDE: { label: 'Di Luar Jangkauan', tone: 'danger' }, UNKNOWN: { label: 'Tanpa Lokasi', tone: 'warning' },
};

/** Where and in what: an area without a geofence has nothing to say about the place, so it shows no badge. */
function marks(row: Row): HTMLElement {
  const place = PLACE[row.geofence_status];
  const percent = row.dresscode_purple_percent;
  return h('div', { class: 'ce-badges' }, place ? badge(place.label, place.tone, 'pin') : null, percent === null ? null : wearsJacket(percent) ? badge('Berjaket', 'success', 'shield') : badge('Tanpa Jaket', 'warning', 'shield'));
}
const initials = (name: string): string => name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase() ?? '').join('');
const distance = (meters: number): string => (meters < 1000 ? meters + ' m' : (meters / 1000).toFixed(1).replace('.', ',') + ' km');

function attendanceRow(row: Row): HTMLElement {
  return h('button', { type: 'button', class: 'ce-att-row', 'aria-label': 'Detail Absensi ' + row.full_name, onClick: () => openDetail(row) },
    avatarImage(row.photo_file_id ?? undefined, initials(row.full_name), 'ce-att-photo'),
    h('span', { class: 'ce-att-name' }, h('strong', null, row.full_name), h('small', null, row.driver_code)),
    h('span', { class: 'ce-att-time' }, h('small', null, 'Masuk'), h('b', null, clock(row.occurred_at))),
    h('span', { class: 'ce-att-time' }, h('small', null, 'Pulang'), h('b', null, row.check_out ? clock(row.check_out.occurred_at) : 'Belum')),
    marks(row), icon('chevron', { size: 18 }));
}

/** Check-in photo next to the profile photo, so Admin sees at a glance whether the face and the jacket are right (Cak Ed, 22 Des 2026). */
function openDetail(row: Row): void {
  const percent = row.dresscode_purple_percent;
  const photo = (fileId: string | null, label: string): HTMLElement => fileId ? authImage(fileId, label) : h('figure', { class: 'ce-doc' }, h('div', { class: 'ce-doc-frame ce-doc-missing' }, 'Belum Ada Foto'), h('figcaption', null, label));
  const dialog = openDialog({
    title: row.full_name, variant: window.matchMedia('(max-width: 767px)').matches ? 'sheet' : 'modal', guard: false,
    body: h('div', { class: 'ce-stack ce-att-detail' },
      h('div', { class: 'ce-att-photos' }, photo(row.photo_file_id, 'Foto Absen Masuk'), photo(row.profile_file_id, 'Foto Profil'), row.check_out?.photo_file_id ? photo(row.check_out.photo_file_id, 'Foto Absen Pulang') : null),
      h('div', { class: 'ce-stack ce-att-facts' }, marks(row), keyValues([
        ['Kode Driver', row.driver_code],
        ['Tanggal', dateOnly(row.business_date)],
        ['Absen Masuk', clock(row.occurred_at) + ' WIB'],
        ['Absen Pulang', row.check_out ? clock(row.check_out.occurred_at) + ' WIB' + (row.check_out.photo_file_id ? '' : ' (Otomatis Saat OFF BID)') : 'Belum Pulang'],
        ['Jaket Terbaca Di Foto', percent === null ? 'Belum Diukur' : percent + '%'],
        ['Jarak Dari Titik Absen', row.distance_m === null ? 'Tidak Dibatasi' : distance(row.distance_m)],
        ['Akurasi GPS', row.accuracy_m === null ? 'Tidak Terbaca' : '±' + row.accuracy_m + ' m'],
        ...(row.location_note ? [['Catatan Lokasi', row.location_note] as const] : []),
      ]))),
    ...(row.latitude !== null && row.longitude !== null ? { footer: h('a', { class: 'ce-btn ce-btn-secondary ce-btn-full', href: 'https://www.google.com/maps?q=' + row.latitude + ',' + row.longitude, target: '_blank', rel: 'noopener noreferrer' }, icon('pin', { size: 18 }), 'Lihat Lokasi Di Peta') } : {}),
  });
  dialog.root.classList.add('ce-att-dialog');
}

export function renderAdminAttendance(host: HTMLElement, _app: AppContext): void {
  let rows: Row[] = [];
  const date = field({ name: 'date', label: 'Tanggal', type: 'date' });
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date());
  date.input.value = today;
  const list = h('div', { class: 'ce-stack' });
  const more = pager('admin-attendance:1', () => { void load(true); });
  date.input.addEventListener('change', () => { more.reset(); void load(false); });

  async function load(append: boolean): Promise<void> {
    if (!append) { rows = []; mount(list, skeleton(5)); }
    try {
      const { data, page } = await get<Row[]>('admin/attendance/daily?limit=' + pageSize(20) + '&date=' + encodeURIComponent(date.value() || today) + pageParam(more.page()));
      rows = data;
      mount(list, rows.length
        ? h('div', { class: 'ce-att-list' }, h('div', { class: 'ce-att-head', 'aria-hidden': 'true' }, ['Driver', 'Masuk', 'Pulang', 'Lokasi Dan Jaket'].map((label) => h('span', null, label))), rows.map(attendanceRow))
        : emptyState('history', 'Belum Ada Absensi', 'Tidak Ada Catatan Absensi Pada Tanggal Ini.'));
      const info: PageInfo | null = page;
      more.set({ has_more: Boolean(info?.has_more), total: info?.total, limit: info?.limit ?? 20 });
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Data Tidak Dapat Dimuat.', () => { void load(false); })); }
  }

  const progress = h('p', { class: 'ce-hint ce-keep', role: 'status', hidden: true });
  const say = (text: string) => { progress.textContent = text; progress.hidden = !text; };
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
      // The server limits calls per minute. Waiting keeps the photos already measured; before (Cak Ed, 22 Des 2026) the run stopped with an error after about 100 photos.
      const pause = async (ms: number) => { say('Berhenti Sebentar Mengikuti Batas Server, Lanjut Otomatis. Jangan Tutup Halaman Ini.'); await new Promise((resolve) => { window.setTimeout(resolve, ms); }); };
      const flush = async () => { if (batch.length) { const result = await retryWhenLimited(() => post<{ updated: number }>('admin/attendance/jacket-remeasure', { items: batch }), pause); saved += result.data.updated; batch = []; } };
      for (const item of items) {
        say('Mengukur ' + (done + failed + 1) + ' Dari ' + items.length + '…');
        try {
          const bytes = await retryWhenLimited(() => getFileBlob('files/' + item.photo_file_id), pause);
          const dataUrl = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(new Error('read')); reader.readAsDataURL(bytes); });
          batch.push({ id: item.id, percent: await purpleShare(dataUrl) }); done += 1;
        } catch { failed += 1; }
        if (batch.length >= 50) await flush();
      }
      await flush();
      say('');
      toast(saved + ' Foto Selesai Diukur Ulang' + (failed ? ', ' + failed + ' Foto Tidak Dapat Dibaca.' : '.'), 'success');
      void load(false);
    } catch (error) { say(''); toast(error instanceof ApiError ? friendlyError(error) : 'Pengukuran Ulang Gagal.', 'error'); } finally { remeasure.disabled = false; }
  }

  mount(host, h('div', { class: 'ce-stack' }, pageHead('Riwayat Absensi', 'Absensi Masuk Dan Pulang Driver Pada Tanggal Yang Dipilih.'),
    h('div', { class: 'ce-toolbar' }, h('div', { class: 'ce-toolbar-search' }, date.root), remeasure), progress, list, more.root));
  void load(false);
}
