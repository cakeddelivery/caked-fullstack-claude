import type { AppContext } from '../session.js';
import { get, post } from '../ui/api.js';
import { getCached, storedNote } from '../ui/offline-cache.js';
import { backHead, badge, button, card, emptyState, errorState, field, openDialog, pageHead, skeleton, toast, type Tone, withBusy } from '../ui/components.js';
import { cameraField, type CameraField } from '../ui/camera-field.js';
import { h, mount } from '../ui/dom.js';
import { authImage } from '../ui/files.js';
import { dateTime, rupiah } from '../ui/format.js';
import { createListLoader, type LoadMode } from '../ui/list-loader.js';
import { liveRefresh } from '../ui/realtime.js';

/** Izin driver (Cak Ed, 22 Nov 2026, poin 13): shared by the driver app (Profil > Izin) and the admin portal (Driver > Izin Driver). */
export type LeaveCharges = { dues: boolean; penalty: boolean; bpjstk: boolean; absence: boolean };
export type Leave = {
  id: string; driver_id: string; reason: string; reason_label: string; start_date: string; end_date: string; days: number; dates: string[]; note: string;
  photo_file_ids: string[]; status: 'PENDING' | 'APPROVED' | 'REJECTED'; submitted_by_type: 'DRIVER' | 'ADMIN'; charges: Record<string, LeaveCharges>;
  reviewed_at: string | null; review_note: string | null; created_at: string;
  driver_code?: string | null; full_name?: string | null; bpjstk_active?: boolean; submitted_by_name?: string | null; reviewed_by_name?: string | null;
};
export type LeaveRates = { dues: number; penalty: number; bpjstk: number; absence: number };

export const LEAVE_STATUS: Record<Leave['status'], { label: string; tone: Tone }> = {
  PENDING: { label: 'Menunggu Verifikasi', tone: 'warning' }, APPROVED: { label: 'Disetujui', tone: 'success' }, REJECTED: { label: 'Ditolak', tone: 'danger' },
};
const REASONS = [{ value: 'ACARA_KELUARGA', label: 'Acara Keluarga' }, { value: 'SAKIT', label: 'Sakit' }, { value: 'MUSIBAH', label: 'Musibah' }];
const CHARGE_LABEL: Record<keyof LeaveCharges, string> = { dues: 'Iuran Operasional', penalty: 'Denda Target', bpjstk: 'BPJSTK', absence: 'Denda Bolos' };
const CHARGE_KEYS = Object.keys(CHARGE_LABEL) as (keyof LeaveCharges)[];

const todayWib = (): string => new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
export const dayLabel = (date: string): string => new Date(date + 'T12:00:00+07:00').toLocaleDateString('id-ID', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const rangeLabel = (leave: Pick<Leave, 'start_date' | 'end_date' | 'days'>): string => leave.days === 1 ? dayLabel(leave.start_date) : dayLabel(leave.start_date) + ' - ' + dayLabel(leave.end_date) + ' (' + leave.days + ' Hari)';

/** The charges an izin day still carries, with the BPJSTK line only for a driver who is a participant. */
export function chargeTotal(charges: Record<string, LeaveCharges>, rates: LeaveRates, bpjstk: boolean): number {
  return Object.values(charges).reduce((sum, day) => sum + CHARGE_KEYS.reduce((inner, key) => inner + (day[key] && (key !== 'bpjstk' || bpjstk) ? rates[key] : 0), 0), 0);
}

/** One izin as a list row: who, when, why, the photos, and what is still charged once approved. */
export function leaveRow(leave: Leave, rates: LeaveRates, options: { showDriver?: boolean; actions?: HTMLElement | null } = {}): HTMLElement {
  const status = LEAVE_STATUS[leave.status];
  const bpjstk = leave.bpjstk_active ?? true;
  const charged = leave.status === 'APPROVED' ? CHARGE_KEYS.filter((key) => Object.values(leave.charges).some((day) => day[key]) && (key !== 'bpjstk' || bpjstk)).map((key) => CHARGE_LABEL[key]) : [];
  return h('article', { class: 'ce-list-item ce-leave-row' },
    h('div', { class: 'ce-stack' },
      options.showDriver ? h('strong', null, (leave.full_name ?? '-') + ' · ' + (leave.driver_code ?? '')) : null,
      h('strong', null, leave.reason_label + ' · ' + rangeLabel(leave)),
      h('small', null, leave.note),
      h('small', { class: 'ce-muted' }, 'Diajukan ' + dateTime(leave.created_at) + (leave.submitted_by_type === 'ADMIN' ? ' Oleh Admin' + (leave.submitted_by_name ? ' (' + leave.submitted_by_name + ')' : '') : ' Oleh Driver')),
      leave.photo_file_ids.length ? h('div', { class: 'ce-doc-grid' }, leave.photo_file_ids.map((id, index) => authImage(id, 'Bukti Izin ' + (index + 1)))) : null,
      leave.status === 'APPROVED' ? h('small', null, charged.length ? 'Tetap Dibayar: ' + charged.join(', ') + ' (' + rupiah(chargeTotal(leave.charges, rates, bpjstk)) + ')' : 'Semua Potongan Dibebaskan') : null,
      leave.review_note ? h('small', null, 'Catatan: ' + leave.review_note) : null,
      leave.reviewed_at ? h('small', { class: 'ce-muted' }, 'Diverifikasi ' + dateTime(leave.reviewed_at) + (leave.reviewed_by_name ? ' Oleh ' + leave.reviewed_by_name : '')) : null,
      h('div', { class: 'ce-row' }, badge(status.label, status.tone), options.actions ?? null)));
}

/**
 * Ajukan Izin: reason, start date (today or later, no backdate), days, a note and 1-3 photos taken with the camera (no gallery).
 * `path` is driver/leaves for the driver, admin/drivers/:id/leaves when Ops Admin files it for the driver.
 */
/** Calendar day arithmetic on a YYYY-MM-DD string (no time zone involved). */
function addDaysIso(day: string, days: number): string {
  const date = new Date(day + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function openLeaveForm(options: { path: string; title?: string; intro?: string; onDone: () => void }): void {
  const today = todayWib();
  const reason = field({ name: 'reason', label: 'Alasan Izin', options: REASONS, buttons: true, required: true });
  const start = field({ name: 'start_date', label: 'Mulai Tanggal', type: 'date', value: today, min: today, required: true, hint: 'Tidak Bisa Untuk Tanggal Yang Sudah Lewat.', quickMode: 'set', quick: [{ label: 'Hari Ini', value: today }, { label: 'Besok', value: addDaysIso(today, 1) }, { label: 'Lusa', value: addDaysIso(today, 2) }] });
  const days = field({ name: 'days', label: 'Berapa Hari', type: 'number', value: '1', min: '1', max: '14', inputmode: 'numeric', required: true, quickMode: 'set', quick: ['1', '2', '3', '5', '7'], hint: 'Izin 1 Hari Hanya Bila Jatah Libur Minggu Ini Sudah Dipakai.' });
  const note = field({ name: 'note', label: 'Keterangan', multiline: true, maxlength: 5000, required: true, capitalize: true, placeholder: 'Ceritakan Alasan Izin Anda.', quick: ['Demam, Istirahat', 'Anggota Keluarga Sakit', 'Ada Acara Keluarga', 'Musibah Di Rumah', 'Urusan Keluarga Mendesak'] });
  const photos: string[] = [];
  const thumbs = h('div', { class: 'ce-doc-grid' });
  const cameraHost = h('div', { class: 'ce-stack' });
  const counter = h('small', { class: 'ce-hint' });
  let camera: CameraField | null = null;
  const addPhoto = button('Simpan Foto Ini', { icon: 'check', variant: 'secondary', full: true });

  function drawPhotos(): void {
    mount(thumbs, photos.map((value, index) => h('figure', { class: 'ce-leave-thumb' }, h('img', { src: value, alt: 'Bukti ' + (index + 1) }),
      button('Hapus', { size: 'sm', variant: 'ghost', icon: 'x', onClick: () => { photos.splice(index, 1); drawPhotos(); newCamera(); } }))));
    counter.textContent = 'Bukti Foto ' + photos.length + ' Dari 3' + (photos.length ? '' : ' (Minimal 1)');
  }
  function newCamera(): void {
    camera?.stop();
    if (photos.length >= 3) { camera = null; mount(cameraHost); addPhoto.hidden = true; return; }
    camera = cameraField({ label: 'Bukti Izin', hint: 'Ambil Foto Bukti Langsung Dari Kamera. Foto Dari Galeri Tidak Diterima.' });
    mount(cameraHost, camera.root);
    addPhoto.hidden = false;
  }
  addPhoto.addEventListener('click', () => {
    const value = camera?.value() ?? '';
    if (!value) { toast('Ambil Foto Dulu.', 'error'); return; }
    photos.push(value); drawPhotos(); newCamera();
  });
  const send = button('Ajukan Izin', { variant: 'primary', icon: 'check', full: true });
  const dialog = openDialog({
    title: options.title ?? 'Ajukan Izin', variant: 'sheet', onClose: () => camera?.stop(),
    body: [options.intro ? h('p', { class: 'ce-muted ce-desc-hide' }, options.intro) : null, reason.root, start.root, days.root, note.root, h('strong', null, 'Bukti Foto'), counter, thumbs, cameraHost, addPhoto],
    footer: [send],
  });
  send.addEventListener('click', () => {
    void withBusy(send, async () => {
      if (!reason.value()) { toast('Pilih Alasan Izin.', 'error'); return; }
      if (note.value().length < 3) { toast('Isi Keterangan Izin.', 'error'); return; }
      if (!photos.length) { toast('Ambil Minimal 1 Foto Bukti.', 'error'); return; }
      await post(options.path, { reason: reason.value(), start_date: start.value(), days: Number(days.value() || '1'), note: note.value(), photos }, { timeoutMs: 60_000 });
      toast('Izin Terkirim. Menunggu Verifikasi HRD, Admin Keuangan, Atau Owner.', 'success');
      camera?.stop(); dialog.close(); options.onDone();
    }).catch((error: unknown) => toast(error instanceof Error ? error.message : 'Izin Belum Terkirim.', 'error'));
  });
  drawPhotos(); newCamera();
}

/** The per-day checklist a verifier ticks, with the total that will be charged. Defaults: iuran and BPJSTK ticked, both denda unticked. */
function chargeChecklist(leave: Leave, rates: LeaveRates): { root: HTMLElement; value: () => Record<string, LeaveCharges> } {
  const state: Record<string, LeaveCharges> = Object.fromEntries(leave.dates.map((date) => [date, { ...(leave.charges[date] ?? { dues: true, penalty: false, bpjstk: true, absence: false }) }]));
  const bpjstk = leave.bpjstk_active ?? true;
  const total = h('strong', { class: 'ce-money' });
  const paint = () => { total.textContent = 'Total Tetap Ditagih: ' + rupiah(chargeTotal(state, rates, bpjstk)); };
  const rows = leave.dates.map((date) => h('fieldset', { class: 'ce-leave-day' }, h('legend', null, dayLabel(date)),
    CHARGE_KEYS.filter((key) => key !== 'bpjstk' || bpjstk).map((key) => {
      const box = h('input', { type: 'checkbox', checked: state[date]![key] });
      box.addEventListener('change', () => { state[date]![key] = box.checked; paint(); });
      return h('label', { class: 'ce-check' }, box, ' ' + CHARGE_LABEL[key] + ' (' + rupiah(rates[key]) + ')');
    })));
  paint();
  return { root: h('div', { class: 'ce-stack' }, h('small', { class: 'ce-hint ce-desc-hide' }, 'Centang Potongan Yang Tetap Dibayar Driver Di Hari Izin.'), rows, total), value: () => state };
}

/** Verify (approve with the checklist, or reject with a reason), or change the checklist of an approved izin. */
export function openLeaveReview(leave: Leave, rates: LeaveRates, onDone: () => void): void {
  const checklist = chargeChecklist(leave, rates);
  const note = field({ name: 'note', label: leave.status === 'PENDING' ? 'Catatan (Wajib Bila Ditolak)' : 'Catatan', multiline: true, maxlength: 500 });
  const approve = button(leave.status === 'PENDING' ? 'Setujui Izin' : 'Simpan Checklist', { variant: 'primary', icon: 'check', full: true });
  const reject = leave.status === 'PENDING' ? button('Tolak', { variant: 'danger', icon: 'x', full: true }) : null;
  const dialog = openDialog({
    title: (leave.status === 'PENDING' ? 'Verifikasi Izin ' : 'Ubah Checklist Izin ') + (leave.full_name ?? ''), variant: 'sheet',
    body: [h('p', { class: 'ce-muted ce-keep' }, leave.reason_label + ' · ' + rangeLabel(leave) + '. ' + leave.note),
      leave.photo_file_ids.length ? h('div', { class: 'ce-doc-grid' }, leave.photo_file_ids.map((id, index) => authImage(id, 'Bukti Izin ' + (index + 1)))) : null,
      leave.status === 'APPROVED' ? h('small', { class: 'ce-hint ce-keep' }, 'Izin Yang Sudah Disetujui Tidak Bisa Dibatalkan. Hari Yang Sudah Ditutup Disesuaikan Otomatis Ke Saldo Driver.') : null,
      checklist.root, leave.status === 'PENDING' ? note.root : null],
    footer: [reject, approve],
  });
  const done = () => { dialog.close(); onDone(); };
  approve.addEventListener('click', () => {
    void withBusy(approve, async () => {
      if (leave.status === 'PENDING') await post('admin/driver-leaves/' + leave.id + '/review', { decision: 'APPROVE', charges: checklist.value(), ...(note.value() ? { note: note.value() } : {}) });
      else await post('admin/driver-leaves/' + leave.id + '/charges', { charges: checklist.value() });
      toast(leave.status === 'PENDING' ? 'Izin Disetujui.' : 'Checklist Tersimpan.', 'success'); done();
    }).catch((error: unknown) => toast(error instanceof Error ? error.message : 'Belum Tersimpan.', 'error'));
  });
  reject?.addEventListener('click', () => {
    void withBusy(reject, async () => {
      if (note.value().length < 3) { toast('Isi Alasan Penolakan.', 'error'); return; }
      await post('admin/driver-leaves/' + leave.id + '/review', { decision: 'REJECT', note: note.value() });
      toast('Izin Ditolak.', 'success'); done();
    }).catch((error: unknown) => toast(error instanceof Error ? error.message : 'Belum Tersimpan.', 'error'));
  });
}

/** Driver app, Profil > Izin: own izin list and the Ajukan Izin form. */
export function renderDriverLeaves(host: HTMLElement, onBack: () => void): void {
  const list = h('div', { class: 'ce-stack' }, skeleton(3));
  const load = async () => {
    try {
      const { data, fromCache } = await getCached<{ items: Leave[]; rates: LeaveRates; bpjstk_active: boolean }>('driver/leaves');
      mount(list, storedNote(fromCache), data.items.length ? data.items.map((leave) => leaveRow({ ...leave, bpjstk_active: data.bpjstk_active }, data.rates)) : emptyState('history', 'Belum Ada Izin', 'Izin Yang Anda Ajukan Tampil Di Sini.'));
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Izin Tidak Dapat Dimuat.', () => void load())); }
  };
  mount(host, h('section', { class: 'ce-page ce-stack' },
    backHead('Izin', onBack),
    button('Ajukan Izin', { icon: 'plus', variant: 'primary', full: true, onClick: () => openLeaveForm({ path: 'driver/leaves', onDone: () => void load() }) }),
    card('Riwayat Izin', list)));
  void load();
}

/** Admin portal, Driver > Izin Driver: tabs by status; HRD, Admin Finance and Owner verify, Ops Admin sees the list. */
export function renderAdminLeaves(host: HTMLElement, _app: AppContext): void {
  let status: Leave['status'] = 'PENDING';
  const tabs = h('div', { class: 'ce-tabs ce-seg', role: 'group', 'aria-label': 'Status Izin' });
  const list = h('div', { class: 'ce-stack' });
  type LeaveList = { items: Leave[]; rates: LeaveRates; counts: Record<string, number>; can_verify: boolean };
  const load: (mode?: LoadMode) => Promise<void> = createListLoader({
    read: async () => (await get<LeaveList>('admin/driver-leaves?status=' + status)).data,
    wait: () => { mount(list, skeleton(3)); },
    draw: (data) => {
      mount(tabs, (Object.keys(LEAVE_STATUS) as Leave['status'][]).map((key) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(key === status), onClick: () => { status = key; void load(); } },
        LEAVE_STATUS[key].label + (data.counts[key] ? ' (' + data.counts[key] + ')' : ''))));
      mount(list, data.items.length ? data.items.map((leave) => leaveRow(leave, data.rates, {
        showDriver: true,
        actions: data.can_verify && leave.status !== 'REJECTED' ? button(leave.status === 'PENDING' ? 'Verifikasi' : 'Ubah Checklist', { size: 'sm', variant: leave.status === 'PENDING' ? 'primary' : 'secondary', onClick: () => openLeaveReview(leave, data.rates, () => void load('page')) }) : null,
      })) : emptyState('history', 'Tidak Ada Izin', 'Belum Ada Izin Dengan Status Ini.'));
    },
    fail: (error) => { mount(list, errorState(error instanceof Error ? error.message : 'Izin Tidak Dapat Dimuat.', () => void load())); },
  });
  mount(host, h('section', { class: 'ce-page ce-stack' }, pageHead('Izin Driver', 'Izin Acara Keluarga, Sakit, Atau Musibah. Ajukan Izin Untuk Driver Dari Halaman Detail Driver.'), tabs, list));
  void load();
  liveRefresh(list, ['review'], () => load('quiet'), 60_000);
}
