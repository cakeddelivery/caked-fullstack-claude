import { driverStats } from './admin-driver-stats.js';
import type { AppContext } from '../session.js';
import { get, patch, post, type PageInfo } from '../ui/api.js';
import { badge, button, card, confirmDialog, countLabel, dataTable, emptyState, errorState, field, formDialog, keyValues, listTotal, openDialog, pageHead, skeleton, tabCount, toast, withBusy, type Tone } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { authImage } from '../ui/files.js';
import { dateOnly, dateTime } from '../ui/format.js';
import { pageSize } from '../ui/paging.js';
import { createListLoader, type LoadMode } from '../ui/list-loader.js';
import { liveRefresh } from '../ui/realtime.js';
import { routeQuery } from '../ui/router.js';
import { hasRole } from '../session.js';
import { openLeaveForm } from './leaves.js';
import { pageParam, pager } from '../ui/pager.js';

type ApplicationRow = { id: string; status: string; full_name: string; whatsapp_number: string; region_name: string; vehicle_brand_model: string; plate_number: string; submitted_at: string; interview_at?: string | null; interview_response?: string | null; interview_attendance?: string | null };
type Area = { id: string; code: string; name: string; status: string };
type Doc = { type: string; file_id: string; expires_on?: string | null };
type ApplicationDetail = ApplicationRow & {
  email: string | null; nik: string; gender: string; birth_date: string; education: string | null; address_text: string; vehicle_year: number | null; sim_expires_on: string; stnk_expires_on: string;
  bank_name: string | null; bank_account_number: string | null; platform_experience: string | null; platform_name: string | null; registration_area_code?: string | null;
  review_note: string | null; reviewed_at: string | null; driver_id: string | null; interview_location?: string | null; interview_invited_at?: string | null; interview_response_note?: string | null; interview_responded_at?: string | null; interview_reminder_sent_at?: string | null; documents: Doc[];
};
type DriverRow = { id: string; driver_code: string; full_name: string; username?: string | null; whatsapp_number: string; area_name: string; status: string; verification_status: string; bid_status: string; operational_state: string | null; joined_at: string };
type DriverDetail = DriverRow & {
  bpjstk_active?: boolean; bpjstk_monthly_start?: string | null; dues_exempt?: boolean; penalty_exempt?: boolean; region_check_exempt?: boolean;
  email: string | null; gender: string | null; birth_date: string | null; education: string | null; address_text: string | null; region_name: string | null; bank_name: string | null; bank_account_masked: string | null;
  vehicles: { id: string; brand_model: string; plate_number: string; manufacture_year: number | null }[]; documents: Doc[];
};

const DOC_LABEL: Record<string, string> = { SELFIE: 'Foto Selfie', SIM: 'Foto SIM', STNK: 'Foto STNK', VEHICLE_PHOTO: 'Foto Motor', KTP: 'Foto KTP' };
const APP_STATUS: Record<string, { label: string; tone: Tone }> = { PENDING: { label: 'Perlu Diverifikasi', tone: 'warning' }, INTERVIEW: { label: 'Interview', tone: 'info' }, APPROVED: { label: 'Disetujui', tone: 'success' }, REJECTED: { label: 'Ditolak', tone: 'danger' } };
const DRIVER_STATUS: Record<string, { label: string; tone: Tone }> = { ACTIVE: { label: 'Akun Aktif', tone: 'success' }, TRAINING: { label: 'Training', tone: 'info' }, INACTIVE: { label: 'Nonaktif', tone: 'warning' }, SUSPENDED: { label: 'Ditangguhkan', tone: 'danger' }, BLACKLISTED: { label: 'Blacklist', tone: 'danger' } };
const RESPONSE_BADGE: Record<string, { label: string; tone: Tone }> = { ATTENDING: { label: 'Hadir', tone: 'success' }, DECLINED: { label: 'Tidak Bisa Hadir', tone: 'danger' }, RESCHEDULE: { label: 'Minta Jadwal Lain', tone: 'warning' } };
const ATTENDANCE_BADGE: Record<string, { label: string; tone: Tone }> = { ARRIVED: { label: 'Datang', tone: 'success' }, NO_SHOW: { label: 'Tidak Datang', tone: 'danger' } };
/** What the applicant answered (or the real attendance, once HRD marked it) as one status badge for the Interview tab. */
function confirmationBadge(row: { interview_response?: string | null; interview_attendance?: string | null }): HTMLElement {
  const mark = row.interview_attendance ? ATTENDANCE_BADGE[row.interview_attendance] : row.interview_response ? RESPONSE_BADGE[row.interview_response] : { label: 'Menunggu Konfirmasi', tone: 'neutral' as Tone };
  return badge(mark?.label ?? '—', mark?.tone ?? 'neutral');
}

const DEFAULT_INTERVIEW_PLACE = 'Kantor Cak Ed Delivery\nJl. Sunan Giri Gang Beringin Indah No 3, Tumenggungan, Lamongan\nhttps://maps.app.goo.gl/5XQc3xUSvUB5aJtF8?g_st=ic';
const BID_LABEL: Record<string, { label: string; tone: Tone }> = { ON_BID: { label: 'ON BID', tone: 'success' }, BREAK: { label: 'BREAK', tone: 'warning' }, OFF_BID: { label: 'OFF BID', tone: 'neutral' } };

const docGrid = (documents: Doc[]): HTMLElement => h('div', { class: 'ce-doc-grid' }, documents.map((doc) => authImage(doc.file_id, DOC_LABEL[doc.type] ?? doc.type)));

// ---- Registration review ------------------------------------------------------------------

function openApplication(row: ApplicationRow, onDecided: () => void): void {
  const body = h('div', { class: 'ce-stack' }, skeleton(4));
  const dialog = openDialog({ title: 'Tinjau Pendaftaran', body, variant: 'drawer' });

  void (async () => {
    try {
      const { data: detail } = await get<ApplicationDetail>('admin/driver-applications/' + row.id);
      const status = APP_STATUS[detail.status] ?? { label: detail.status, tone: 'neutral' as Tone };
      const parts: (HTMLElement | null)[] = [
        h('div', null, badge(status.label, status.tone)),
        card('Data Diri', keyValues([
          ['Nama', detail.full_name], ['WhatsApp', detail.whatsapp_number], ['Email', detail.email ?? '—'], ['NIK', detail.nik],
          ['Gender', detail.gender === 'L' ? 'Laki-laki' : 'Perempuan'], ['Tanggal Lahir', dateOnly(detail.birth_date)], ['Pendidikan', detail.education ?? '—'],
          ['Alamat', detail.address_text], ['Desa/Kelurahan', detail.region_name], ['Link Pendaftaran Area', detail.registration_area_code ?? '—'],
          ['Pernah Gabung Delivery Lokal/Ojek Online', detail.platform_experience === 'YES' ? 'Pernah (' + (detail.platform_name ?? '—') + ')' : 'Tidak Pernah'],
        ])),
        card('Kendaraan Dan Rekening', keyValues([
          ['Motor', detail.vehicle_brand_model + (detail.vehicle_year ? ' (' + detail.vehicle_year + ')' : '')], ['Plat', detail.plate_number],
          ['SIM Berlaku Sampai', dateOnly(detail.sim_expires_on)], ['STNK Berlaku Sampai', dateOnly(detail.stnk_expires_on)],
          ['Bank', detail.bank_name ?? '—'], ['Rekening', detail.bank_account_number ?? '—'],
        ])),
        card('Dokumen', docGrid(detail.documents)),
      ];
      if (detail.status !== 'PENDING' && detail.status !== 'INTERVIEW') {
        parts.push(card('Hasil Verifikasi', keyValues([['Diputuskan', dateTime(detail.reviewed_at)], ['Catatan', detail.review_note ?? '—']])));
        mount(body, parts);
        return;
      }
      const areas = (await get<Area[]>('admin/areas')).data.filter((area) => area.status === 'ACTIVE');
      const area = field({ name: 'area_id', label: 'Area Operasional', required: true, options: areas.map((item) => ({ value: item.id, label: item.name })) });
      if (areas.length === 1) area.input.value = areas[0]!.id;
      const note = field({ name: 'note', label: 'Catatan Verifikasi', multiline: true, maxlength: 500, hint: 'Wajib Diisi Saat Menolak. Opsional Saat Menyetujui.', capitalize: true });
      const stayName = field({ name: 'username', label: 'Nama Stay', required: true, maxlength: 30, hint: 'Jadi Username Login Driver Dan Tampil Di Antrean Stay. Huruf, Angka, Titik, Atau Garis Bawah (3-30 Karakter). Password Awal Dibuat Otomatis Dan Dikirim Lewat WhatsApp.' });
      const startAs = field({ name: 'initial_status', label: 'Mulai Sebagai', required: true, options: [{ value: 'TRAINING', label: 'Training (Tahap Awal, Tetap Bisa Bekerja)' }, { value: 'ACTIVE', label: 'Aktif Langsung' }] });
      startAs.input.value = 'TRAINING';
      const invite = interviewInvite(detail, row.id, () => { dialog.close(); onDecided(); });
      const approve = button('Setujui Dan Buat Akun Driver', { variant: 'primary', icon: 'check', onClick: (_event, target) => {
        area.setError(null);
        stayName.setError(null);
        if (!area.value()) { area.setError('Pilih Area Operasional.'); area.input.focus(); return; }
        const stay = stayName.value().trim();
        if (!/^[A-Za-z0-9_.]{3,30}$/.test(stay)) { stayName.setError('Nama Stay 3-30 Karakter: Huruf, Angka, Titik, Atau Garis Bawah Tanpa Spasi.'); stayName.input.focus(); return; }
        void (async () => {
          if (!(await confirmDialog('Setujui Pendaftaran', 'Akun Driver Dibuat Untuk ' + detail.full_name + (startAs.value() === 'TRAINING' ? ' Dengan Status Training. Driver Training Tetap Bisa Top-up, ON BID, Absen, Dan Menerima Order; Ubah Ke Aktif Dari Data Driver Setelah Training Selesai.' : ' Dan Langsung Aktif.') + ' Username Login: ' + stay + '. Password Awal Dikirim Ke WhatsApp Driver Bersama Cara Menggantinya.', 'Setujui'))) return;
          await withBusy(target, async () => {
            const { data } = await post<{ driver_code: string }>('admin/driver-applications/' + row.id + '/approve', { area_id: area.value(), username: stay, initial_status: startAs.value(), ...(note.value() ? { note: note.value() } : {}) }, { idempotent: true });
            toast('Driver ' + data.driver_code + ' Berhasil Dibuat.', 'success');
            dialog.close();
            onDecided();
          });
        })();
      } });
      const reject = button('Tolak Pendaftaran', { variant: 'danger', icon: 'cross', onClick: (_event, target) => {
        note.setError(null);
        if (note.value().length < 3) { note.setError('Tulis Alasan Penolakan (Minimal 3 Karakter).'); note.input.focus(); return; }
        void (async () => {
          if (!(await confirmDialog('Tolak Pendaftaran', 'Pendaftar Tidak Dapat Masuk Sebagai Driver.', 'Tolak', true))) return;
          await withBusy(target, async () => {
            await post('admin/driver-applications/' + row.id + '/reject', { note: note.value() }, { idempotent: true });
            toast('Pendaftaran Ditolak.', 'success');
            dialog.close();
            onDecided();
          });
        })();
      } });
      parts.push(invite, card('Keputusan', h('div', { class: 'ce-form' }, area.root, stayName.root, startAs.root, note.root, approve, reject)));
      mount(body, parts);
    } catch (error) {
      mount(body, errorState(error instanceof Error ? error.message : 'Data Tidak Dapat Dimuat.'));
    }
  })();
}

/** One-click interview invitation: records the schedule and queues the WhatsApp message from the Owner-editable template. */
function interviewInvite(detail: ApplicationDetail, applicationId: string, onSent: () => void): HTMLElement {
  const tomorrow = new Date(Date.now() + 86_400_000 + 7 * 3_600_000).toISOString().slice(0, 10);
  const date = field({ name: 'interview_date', label: 'Tanggal Interview', type: 'date', required: true, value: detail.interview_at ? new Date(new Date(detail.interview_at).getTime() + 7 * 3_600_000).toISOString().slice(0, 10) : tomorrow });
  const time = field({ name: 'interview_time', label: 'Jam (WIB)', type: 'time', required: true, value: detail.interview_at ? new Date(new Date(detail.interview_at).getTime() + 7 * 3_600_000).toISOString().slice(11, 16) : '09:00' });
  const place = field({ name: 'interview_location', label: 'Lokasi', required: true, multiline: true, maxlength: 500, placeholder: DEFAULT_INTERVIEW_PLACE, value: detail.interview_location ?? DEFAULT_INTERVIEW_PLACE });
  const send = button(detail.status === 'INTERVIEW' ? 'Kirim Ulang Undangan' : 'Kirim Undangan Interview', { variant: 'primary', icon: 'whatsapp', onClick: (_event, target) => {
    for (const item of [date, time, place]) item.setError(null);
    const missing = [date, time, place].find((item) => item.value().trim().length < 1);
    if (missing) { missing.setError('Wajib Diisi.'); missing.input.focus(); return; }
    void withBusy(target, async () => {
      if (detail.status === 'INTERVIEW' && !(await confirmDialog('Undangan Sudah Pernah Dikirim', 'Undangan Interview Untuk ' + detail.full_name + ' Sudah Dikirim Lewat WhatsApp Pada ' + dateTime(detail.interview_invited_at ?? null) + (detail.interview_response ? ' Dan Sudah Dijawab (' + (RESPONSE_BADGE[detail.interview_response]?.label ?? detail.interview_response) + ')' : ' Dan Belum Dijawab') + '. Kirim Ulang? Jawaban Sebelumnya Akan Dikosongkan.', 'Kirim Ulang'))) return;
      await post('admin/driver-applications/' + applicationId + '/interview', { scheduled_at: date.value() + 'T' + time.value() + ':00+07:00', location: place.value().trim() }, { idempotent: true });
      toast('Undangan Interview Dikirim Lewat WhatsApp Ke ' + detail.full_name + '.', 'success');
      onSent();
    });
  } });
  const mark = (result: 'ARRIVED' | 'NO_SHOW') => button(result === 'ARRIVED' ? 'Tandai Datang' : 'Tandai Tidak Datang', { variant: result === 'ARRIVED' ? 'secondary' : 'danger', size: 'sm', icon: result === 'ARRIVED' ? 'check' : 'cross', onClick: (_event, target) => {
    void withBusy(target, async () => {
      await post('admin/driver-applications/' + applicationId + '/attendance', { result }, { idempotent: true });
      toast(result === 'ARRIVED' ? 'Kehadiran Dicatat: Datang.' : 'Kehadiran Dicatat: Tidak Datang.', 'success');
      onSent();
    });
  } });
  const sentInfo = detail.status === 'INTERVIEW' ? h('div', { class: 'ce-stack' },
    detail.interview_at ? h('p', { class: 'ce-hint ce-keep' }, 'Terjadwal: ' + dateTime(detail.interview_at) + ' di ' + (detail.interview_location ?? '—')) : null,
    h('p', { class: 'ce-hint ce-keep' }, 'Undangan Dikirim: ' + dateTime(detail.interview_invited_at ?? null) + (detail.interview_reminder_sent_at ? ' · Pengingat Terkirim: ' + dateTime(detail.interview_reminder_sent_at) : '')),
    h('div', null, 'Konfirmasi Pelamar: ', confirmationBadge(detail), detail.interview_response_note ? h('span', { class: 'ce-hint' }, ' “' + detail.interview_response_note + '”') : null),
    h('div', { class: 'ce-actions' }, mark('ARRIVED'), mark('NO_SHOW'))) : null;
  // Once the applicant has answered (any answer) the invitation is settled: the form and the send button stay out of the way (Cak Ed, 3 Nov 2026) until HRD asks to change the schedule.
  const confirmed = detail.status === 'INTERVIEW' && Boolean(detail.interview_response);
  const formFields = h('div', { class: 'ce-form' }, date.root, time.root, place.root, send);
  const form = h('div', { class: 'ce-form' }, confirmed ? null : formFields);
  const change = confirmed ? button('Ubah Jadwal Atau Kirim Ulang Undangan', { variant: 'ghost', size: 'sm', icon: 'edit', onClick: (_event, target) => { target.remove(); form.append(formFields); } }) : null;
  return card('Undangan Interview', h('div', { class: 'ce-form' }, sentInfo, change, form));
}

/** `initial` opens a given status first (the Interview menu); `embedded` leaves out the page heading (inside Data Driver); `title` renames the heading. */
export function renderDriverApplications(host: HTMLElement, _app: AppContext, options: { initial?: 'PENDING' | 'INTERVIEW' | 'APPROVED' | 'REJECTED'; embedded?: boolean; title?: string } = {}): void {
  let status: 'PENDING' | 'INTERVIEW' | 'APPROVED' | 'REJECTED' = options.initial ?? 'PENDING';
  let counts: Record<string, number> = {};
  const list = h('div', { class: 'ce-stack' });
  const more = pager('admin-drivers:1', () => { void load('page'); });
  const tabs = h('div', { class: 'ce-tabs ce-seg', role: 'group', 'aria-label': 'Filter Status Pendaftaran' });

  function drawTabs(): void {
    mount(tabs, (['PENDING', 'INTERVIEW', 'APPROVED', 'REJECTED'] as const).map((value) =>
      h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(status === value), onClick: () => { status = value; drawTabs(); more.reset(); void load(); } }, countLabel(APP_STATUS[value]!.label, counts[value] ?? (Object.keys(counts).length ? 0 : undefined)))));
  }

  const load: (mode?: LoadMode) => Promise<void> = createListLoader({
    read: async () => { const { data, page } = await get<ApplicationRow[]>('admin/driver-applications?status=' + status + '&limit=' + pageSize(15) + pageParam(more.page())); return { rows: data, page }; },
    wait: () => { mount(list, skeleton(3)); },
    draw: ({ rows, page }) => {
      if (page?.counts) { counts = page.counts; drawTabs(); }
      if (!rows.length) {
        mount(list, emptyState('users', 'Tidak Ada Pendaftaran', status === 'PENDING' ? 'Belum Ada Pendaftar Yang Menunggu Verifikasi.' : 'Belum Ada Data Pada Status Ini.'));
      } else {
        mount(list, dataTable([{ label: 'Nama', title: true }, { label: 'WhatsApp' }, { label: 'Wilayah' }, { label: 'Kendaraan' }, { label: 'Masuk' }, ...(status === 'INTERVIEW' ? [{ label: 'Jadwal Interview' }, { label: 'Konfirmasi' }] : []), { label: 'Aksi', action: true }],
          rows.map((row) => [
            h('strong', null, row.full_name),
            row.whatsapp_number,
            row.region_name,
            row.vehicle_brand_model + ' · ' + row.plate_number,
            dateTime(row.submitted_at),
            ...(status === 'INTERVIEW' ? [dateTime(row.interview_at ?? null), confirmationBadge(row)] : []),
            button(status === 'PENDING' || status === 'INTERVIEW' ? 'Tinjau' : 'Lihat', { variant: status === 'PENDING' || status === 'INTERVIEW' ? 'primary' : 'secondary', size: 'sm', icon: 'eye', onClick: () => openApplication(row, () => { void load('page'); }) }),
          ])));
      }
      const info: PageInfo | null = page;
      more.set({ has_more: Boolean(info?.has_more), total: info?.total, limit: info?.limit ?? 20 });
    },
    fail: (error) => { mount(list, errorState(error instanceof Error ? error.message : 'Data Tidak Dapat Dimuat.', () => { void load(); })); },
  });

  // The WhatsApp notice links to one applicant (/#/driver/verifikasi?buka=<id>): open that applicant's popup straight away.
  const direct = routeQuery('buka');
  if (direct) openApplication({ id: direct } as ApplicationRow, () => { void load('page'); });
  mount(host, options.embedded ? null : pageHead(options.title ?? 'Verifikasi Pendaftaran', 'Pendaftar Baru Menunggu Verifikasi Dan Persetujuan Sebelum Akun Driver Dibuat.'), h('div', { class: 'ce-toolbar' }, tabs), list, more.root);
  drawTabs();
  void load();
  liveRefresh(list, ['review'], () => load('quiet'), 60_000);
}

// ---- Driver directory -----------------------------------------------------------------------

/** Account status and BPJSTK enrolment. Suspending ends the driver's shift, so a reason is always recorded. */
function openManage(row: DriverDetail, onDone: () => void): void {
  const reason = field({ name: 'reason', label: 'Alasan', required: true, multiline: true, maxlength: 300, minlength: 3, hint: 'Tercatat Di Audit Log.', capitalize: true });
  const status = field({ name: 'status', label: 'Status Akun', required: true, options: [{ value: 'ACTIVE', label: 'Aktif' }, { value: 'TRAINING', label: 'Training (Tahap Awal, Tetap Bisa Bekerja)' }, { value: 'INACTIVE', label: 'Nonaktif' }, { value: 'SUSPENDED', label: 'Ditangguhkan (Suspend)' }, { value: 'BLACKLISTED', label: 'Blacklist (Kabur, Tidak Bisa Diaktifkan Lagi)' }] });
  status.input.value = row.status;
  // Cak Ed, 23 Nov 2026: BPJSTK is daily, monthly (saldo charged on a chosen day of every month) or not enrolled.
  const bpjs = field({ name: 'bpjstk_mode', label: 'BPJS Ketenagakerjaan', required: true, options: [{ value: 'DAILY', label: 'Terdaftar (Iuran Harian Dipotong)' }, { value: 'MONTHLY', label: 'Terdaftar (Dibayar Bulanan, Saldo Dipotong Sesuai Tanggal)' }, { value: 'NONE', label: 'Tidak Terdaftar' }] });
  const currentMode = row.bpjstk_monthly_start ? 'MONTHLY' : row.bpjstk_active ? 'DAILY' : 'NONE';
  bpjs.input.value = currentMode;
  const monthlyStart = field({ name: 'bpjstk_monthly_start', label: 'Mulai Bayar BPJSTK Bulanan', type: 'date', value: row.bpjstk_monthly_start ?? '', hint: 'Saldo Driver Dipotong Otomatis Pada Tanggal Ini Setiap Bulan Sebesar Nilai BPJSTK Di Master Data (Per Bulan). Bila Bulan Itu Tidak Punya Tanggal Tersebut, Dipotong Pada Hari Terakhir Bulan.' });
  const syncMonthly = () => { monthlyStart.root.hidden = bpjs.value() !== 'MONTHLY'; };
  bpjs.input.addEventListener('change', syncMonthly);
  syncMonthly();
  const stayName = field({ name: 'username', label: 'Nama Stay', maxlength: 30, value: row.username ?? '', hint: 'Tampil Di Antrean Stay Dan Bisa Dipakai Sebagai Username Login. Huruf, Angka, Titik, Atau Garis Bawah; Kosongkan Untuk Memakai Nama Lengkap.' });
  formDialog({
    title: 'Kelola Akun ' + row.driver_code, fields: [stayName, status, bpjs, monthlyStart, reason], submitLabel: 'Simpan', successMessage: 'Akun Driver Diperbarui.',
    intro: 'Menonaktifkan Atau Menangguhkan Akun Otomatis Mengubah Status Driver Menjadi OFF BID. Driver Dengan Order Aktif Tidak Dapat Dinonaktifkan.',
    onSubmit: async () => {
      const body: Record<string, string | boolean | null> = { reason: reason.value() };
      if (status.value() !== row.status) body.status = status.value();
      const mode = bpjs.value();
      if (mode === 'MONTHLY' && !monthlyStart.value()) { monthlyStart.setError('Pilih Tanggal Mulai Bayar.'); throw new Error('Pilih tanggal mulai bayar BPJSTK bulanan.'); }
      if (mode !== currentMode || (mode === 'MONTHLY' && monthlyStart.value() !== (row.bpjstk_monthly_start ?? ''))) {
        if (mode === 'MONTHLY') body.bpjstk_monthly_start = monthlyStart.value();
        else { body.bpjstk_active = mode === 'DAILY'; body.bpjstk_monthly_start = null; }
      }
      if (stayName.value().trim() !== (row.username ?? '')) body.username = stayName.value().trim() || null;
      await patch('admin/drivers/' + row.id, body);
      onDone();
    },
  });
}

/** Owner and Admin OPS correct the data columns of an active driver; empty fields stay unchanged and a reason is always recorded (Cak Ed, 16 Nov 2026). */
function openEditProfile(row: DriverDetail, onDone: () => void): void {
  const f = (name: string, label: string, value = '', extra: Record<string, unknown> = {}) => field({ name, label, value, maxlength: 200, ...extra } as Parameters<typeof field>[0]);
  const fullName = f('full_name', 'Nama Lengkap', row.full_name);
  const wa = f('whatsapp_number', 'Nomor WhatsApp', row.whatsapp_number);
  const email = f('email', 'Email', row.email ?? '');
  const nik = f('nik', 'NIK (16 Digit, Kosongkan Bila Tidak Diubah)');
  const gender = field({ name: 'gender', label: 'Gender', options: [{ value: '', label: 'Tidak Diubah' }, { value: 'L', label: 'Laki-Laki' }, { value: 'P', label: 'Perempuan' }] });
  const birth = f('birth_date', 'Tanggal Lahir (YYYY-MM-DD)', row.birth_date ?? '');
  const education = f('education', 'Pendidikan', row.education ?? '');
  const address = f('address_text', 'Alamat', row.address_text ?? '', { multiline: true, maxlength: 500 });
  const region = f('region_name', 'Wilayah', row.region_name ?? '');
  const bankName = f('bank_name', 'Nama Bank', row.bank_name ?? '');
  const bankNo = f('bank_account_number', 'Nomor Rekening (Kosongkan Bila Tidak Diubah)');
  const vehicle = row.vehicles[0];
  const brand = f('vehicle_brand_model', 'Merk Dan Tipe Motor', vehicle?.brand_model ?? '');
  const plate = f('plate_number', 'Plat Nomor', vehicle?.plate_number ?? '');
  const year = f('vehicle_year', 'Tahun Motor', vehicle?.manufacture_year ? String(vehicle.manufacture_year) : '');
  const sim = f('sim_expires_on', 'Masa Berlaku SIM (YYYY-MM-DD, Kosongkan Bila Tidak Diubah)');
  const stnk = f('stnk_expires_on', 'Masa Berlaku STNK (YYYY-MM-DD, Kosongkan Bila Tidak Diubah)');
  const reason = field({ name: 'reason', label: 'Alasan Perubahan', required: true, multiline: true, maxlength: 300, minlength: 3, capitalize: true, hint: 'Tercatat Di Audit Log Beserta Data Sebelum Dan Sesudah.' });
  formDialog({
    title: 'Ubah Data ' + row.driver_code, fields: [fullName, wa, email, nik, gender, birth, education, address, region, bankName, bankNo, brand, plate, year, sim, stnk, reason], submitLabel: 'Simpan Perubahan', successMessage: 'Data Driver Diperbarui.',
    about: 'Hanya Kolom Yang Diubah Yang Disimpan. Saldo Dan Status Akun Tidak Diubah Di Sini.',
    onSubmit: async () => {
      const body: Record<string, string | number | null> = { reason: reason.value() };
      const put = (key: string, value: string, original: string | null | undefined, asNumber = false) => {
        const v = value.trim();
        if (v === '' || v === (original ?? '')) return;
        body[key] = asNumber ? Number(v) : v;
      };
      put('full_name', fullName.value(), row.full_name); put('whatsapp_number', wa.value(), row.whatsapp_number); put('email', email.value(), row.email);
      put('nik', nik.value(), ''); put('gender', gender.value(), ''); put('birth_date', birth.value(), row.birth_date); put('education', education.value(), row.education);
      put('address_text', address.value(), row.address_text); put('region_name', region.value(), row.region_name);
      put('bank_name', bankName.value(), row.bank_name); put('bank_account_number', bankNo.value(), '');
      put('vehicle_brand_model', brand.value(), vehicle?.brand_model); put('plate_number', plate.value(), vehicle?.plate_number);
      put('vehicle_year', year.value(), vehicle?.manufacture_year ? String(vehicle.manufacture_year) : '', true);
      put('sim_expires_on', sim.value(), ''); put('stnk_expires_on', stnk.value(), '');
      await patch('admin/drivers/' + row.id + '/profile', body);
      onDone();
    },
  });
}

/**
 * Izin dan hak khusus (Cak Ed, 22 Nov 2026, poin 13 & 15): Ops Admin files an izin for the driver; HRD, Admin Finance or Owner switch the
 * permanent privileges (bebas iuran; bebas semua denda). BPJSTK is never waived by them.
 */
function privilegeBlock(data: DriverDetail, canManage: boolean, canVerify: boolean): HTMLElement {
  const toggle = (label: string, hint: string, on: boolean, save: (value: boolean) => Promise<void>) => {
    const box = h('input', { type: 'checkbox', checked: on, disabled: !canVerify });
    box.addEventListener('change', () => { void save(box.checked).then(() => toast('Tersimpan.', 'success')).catch((error: unknown) => { box.checked = !box.checked; toast(error instanceof Error ? error.message : 'Belum Tersimpan.', 'error'); }); });
    return h('label', { class: 'ce-check' }, box, ' ', h('span', null, h('strong', null, label), h('small', { class: 'ce-hint' }, ' ' + hint)));
  };
  const state = { dues_exempt: Boolean(data.dues_exempt), penalty_exempt: Boolean(data.penalty_exempt) };
  const save = (key: 'dues_exempt' | 'penalty_exempt') => async (value: boolean) => {
    const reason = (window.prompt('Alasan mengubah saklar ini (wajib, tercatat di audit):') ?? '').trim();
    if (reason.length < 3) throw new Error('Alasan wajib diisi.');
    await post('admin/drivers/' + data.id + '/privilege', { ...state, [key]: value, reason }); state[key] = value;
  };
  return h('div', { class: 'ce-stack' },
    toggle('Bebas Iuran Operasional', 'Iuran Harian Tidak Dipotong.', state.dues_exempt, save('dues_exempt')),
    toggle('Bebas Semua Denda', 'Denda Target Dan Denda Bolos Tidak Dipotong. BPJSTK Tetap.', state.penalty_exempt, save('penalty_exempt')),
    canVerify ? null : h('small', { class: 'ce-hint ce-keep' }, 'Saklar Hanya Bisa Diubah HRD, Admin Keuangan, Atau Owner.'),
    testAccountToggle(data, canManage),
    canManage ? button('Ajukan Izin Untuk Driver Ini', { icon: 'file', onClick: () => openLeaveForm({ path: 'admin/drivers/' + data.id + '/leaves', title: 'Ajukan Izin ' + data.full_name, onDone: () => undefined }) }) : null);
}

/**
 * Akun Uji Coba (Cak Ed, 30 Nov 2026): a driver account Owner, Admin OPS or HRD use to test orders from the office skips Validasi Region.
 * A driver account that also holds Owner, Admin OPS or HRD skips it without this switch.
 */
function testAccountToggle(data: DriverDetail, canManage: boolean): HTMLElement {
  const box = h('input', { type: 'checkbox', checked: Boolean(data.region_check_exempt), disabled: !canManage }) as HTMLInputElement;
  box.addEventListener('change', () => {
    const reason = (window.prompt('Alasan mengubah saklar ini (wajib, tercatat di audit):') ?? '').trim();
    if (reason.length < 3) { box.checked = !box.checked; toast('Alasan wajib diisi.', 'error'); return; }
    void post('admin/drivers/' + data.id + '/test-account', { region_check_exempt: box.checked, reason })
      .then(() => toast('Tersimpan.', 'success'))
      .catch((error: unknown) => { box.checked = !box.checked; toast(error instanceof Error ? error.message : 'Belum Tersimpan.', 'error'); });
  });
  return h('label', { class: 'ce-check' }, box, ' ', h('span', null, h('strong', null, 'Akun Uji Coba'), h('small', { class: 'ce-hint' }, ' Lewati Validasi Region Saat Progress. Untuk Uji Coba Order Owner, Admin, Dan HRD Tanpa Ke Lapangan.')));
}

function openDriver(row: DriverRow, canManage: boolean, canEdit: boolean, onChanged: () => void, canVerify = false): void {
  const body = h('div', { class: 'ce-stack' }, skeleton(4));
  const dialog = openDialog({ title: row.driver_code + ' · ' + row.full_name, body, variant: 'drawer' });
  void (async () => {
    try {
      const { data } = await get<DriverDetail>('admin/drivers/' + row.id);
      const bid = BID_LABEL[data.bid_status] ?? { label: data.bid_status, tone: 'neutral' as Tone };
      mount(body,
        h('div', { class: 'ce-badges' }, badge((DRIVER_STATUS[data.status] ?? { label: data.status }).label, (DRIVER_STATUS[data.status] ?? { tone: 'warning' as Tone }).tone), badge(bid.label, bid.tone)),
        card('Profil', keyValues([
          ['Kode', data.driver_code], ['Nama Stay', data.username ?? '—'], ['WhatsApp', data.whatsapp_number], ['Email', data.email ?? '—'], ['Area', data.area_name], ['Wilayah', data.region_name ?? '—'],
          ['Alamat', data.address_text ?? '—'], ['Bergabung', dateOnly(data.joined_at)], ['Bank', data.bank_name ? data.bank_name + ' ' + (data.bank_account_masked ?? '') : '—'],
        ])),
        card('Kendaraan', keyValues(data.vehicles.map((vehicle) => [vehicle.plate_number, vehicle.brand_model + (vehicle.manufacture_year ? ' (' + vehicle.manufacture_year + ')' : '')] as const))),
        card('Dokumen', docGrid(data.documents)),
        canEdit && data.status !== 'BLACKLISTED' ? card('Ubah Data Driver', button('Ubah Data Profil, Rekening, Dan Motor', { icon: 'edit', onClick: () => openEditProfile(data, () => { dialog.close(); onChanged(); }) })) : null,
        canManage ? card('Kelola Akun', h('div', { class: 'ce-stack' }, data.status === 'TRAINING' ? button('Aktifkan Driver (Training Selesai)', { variant: 'primary', icon: 'check', onClick: (_event, target) => {
          void (async () => {
            if (!(await confirmDialog('Aktifkan Driver', data.full_name + ' Sudah Selesai Training.', 'Aktifkan'))) return;
            await withBusy(target, async () => {
              await patch('admin/drivers/' + row.id, { status: 'ACTIVE', reason: 'Training Selesai' });
              toast('Driver Diaktifkan.', 'success');
              dialog.close();
              onChanged();
            });
          })();
        } }) : null, keyValues([['BPJS Ketenagakerjaan', data.bpjstk_monthly_start ? 'Terdaftar, Bulanan (Mulai ' + data.bpjstk_monthly_start + ', Tiap Tanggal ' + Number(data.bpjstk_monthly_start.slice(8, 10)) + ')' : data.bpjstk_active ? 'Terdaftar' : 'Tidak Terdaftar']]), button('Ubah Status Atau BPJSTK', { icon: 'sliders', onClick: () => openManage(data, () => { dialog.close(); onChanged(); }) }))) : null,
        canManage || canVerify ? card('Izin Dan Hak Khusus', privilegeBlock(data, canManage, canVerify)) : null);
    } catch (error) { mount(body, errorState(error instanceof Error ? error.message : 'Data Tidak Dapat Dimuat.')); }
  })();
}

export function renderDriverDirectory(host: HTMLElement, app: AppContext): void {
  const canManage = app.identity.permissions.includes('drivers.manage');
  const canEdit = canManage && (hasRole(app.identity, 'OWNER') || hasRole(app.identity, 'OPS_ADMIN'));
  const canVerifyLeave = ['OWNER', 'HRD', 'FINANCE_ADMIN'].some((role) => hasRole(app.identity, role));
  const search = field({ name: 'q', label: 'Cari Nama, Nama Stay, Atau Kode Driver', type: 'search', placeholder: 'Ketik Kata Kunci…', value: routeQuery('q') ?? '' });
  const list = h('div', { class: 'ce-stack' });
  const more = pager('admin-drivers:2', () => { void load(true); });
  let rows: DriverRow[] = [];
  const total = listTotal('Driver');
  // Filter by account status, "Aktif" first so resigned and suspended drivers stay out of the daily list (Owner, 11 Nov 2026).
  const canReview = app.identity.permissions.includes('drivers.applications.review');
  const roles = app.identity.roles.map((grant) => grant.role);
  let status = canReview && roles.includes('HRD') && !roles.includes('OWNER') ? 'APPLICANT' : 'ACTIVE';
  const tabs = h('div', { class: 'ce-tabs ce-seg', role: 'group', 'aria-label': 'Filter Status Akun' });
  const options: (readonly [string, string])[] = [...(canReview ? [['APPLICANT', 'Pelamar'] as const] : []), ['ACTIVE', 'Aktif'], ['TRAINING', 'Training'], ['INACTIVE', 'Nonaktif / Resign'], ['SUSPENDED', 'Ditangguhkan'], ['BLACKLISTED', 'Blacklist'], ['', 'Semua']];
  let counts: Record<string, number> = {};
  let applicantCount: number | undefined;
  const applicantsHost = h('div', { class: 'ce-stack' });
  const directoryParts: HTMLElement[] = [];
  const showStatus = (): void => {
    const applicants = status === 'APPLICANT';
    for (const part of directoryParts) part.hidden = applicants;
    toolbar.classList.toggle('is-nosearch', applicants);
    applicantsHost.hidden = !applicants;
    if (applicants) renderDriverApplications(applicantsHost, app, { embedded: true }); else applicantsHost.replaceChildren();
  };
  const drawTabs = () => mount(tabs, options.map(([value, label]) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(status === value), onClick: () => { status = value; drawTabs(); showStatus(); if (value !== 'APPLICANT') more.reset(); void load(false); } }, countLabel(label, value === 'APPLICANT' ? applicantCount : tabCount(counts, value || 'ALL')))));
  drawTabs();
  let timer = 0;
  search.input.addEventListener('input', () => { window.clearTimeout(timer); timer = window.setTimeout(() => { more.reset(); void load(false); }, 300); });

  async function load(append: boolean): Promise<void> {
    if (!append) { rows = []; mount(list, skeleton(3)); }
    try {
      const q = search.value();
      const { data, page } = await get<DriverRow[]>('admin/drivers?limit=' + pageSize(15) + (status ? '&status=' + status : '') + (q ? '&q=' + encodeURIComponent(q) : '') + pageParam(more.page()));
      rows = data;
      total.set(page?.total);
      if (page?.counts) { counts = page.counts; drawTabs(); }
      if (!rows.length) {
        mount(list, emptyState('users', 'Driver Tidak Ditemukan', q || status ? 'Coba Kata Kunci Atau Filter Lain.' : 'Belum Ada Driver Terdaftar. Setujui Pendaftaran Untuk Menambahkan Driver.'));
      } else {
        mount(list, dataTable(
          [{ label: 'Nama', title: true }, { label: 'Nama Stay' }, { label: 'Kode' }, { label: 'WhatsApp' }, { label: 'Area' }, { label: 'Akun' }, { label: 'Status BID' }, { label: 'Aksi', action: true }],
          rows.map((row) => {
            const bid = BID_LABEL[row.bid_status] ?? { label: row.bid_status, tone: 'neutral' as Tone };
            return [
              h('strong', null, row.full_name),
              row.username ?? '—',
              row.driver_code,
              row.whatsapp_number,
              row.area_name,
              badge((DRIVER_STATUS[row.status] ?? { label: row.status }).label, (DRIVER_STATUS[row.status] ?? { tone: 'warning' as Tone }).tone),
              badge(bid.label, bid.tone),
              button('Detail', { size: 'sm', icon: 'eye', onClick: () => openDriver(row, canManage, canEdit, () => { void load(false); }, canVerifyLeave) }),
            ];
          }),
        ));
      }
      const info: PageInfo | null = page;
      more.set({ has_more: Boolean(info?.has_more), total: info?.total, limit: info?.limit ?? 20 });
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Data Tidak Dapat Dimuat.', () => { void load(false); })); }
  }

  const toolbar = h('div', { class: 'ce-toolbar' }, tabs, h('div', { class: 'ce-toolbar-search' }, search.root));
  const stats = driverStats();
  directoryParts.push(stats, total.root, list, more.root);
  mount(host, h('div', { class: 'ce-stack' }, pageHead('Data Driver', 'Cari, Tinjau, Dan Kelola Driver Cak Ed.'), stats, toolbar, total.root, list, more.root, applicantsHost));
  showStatus();
  if (status !== 'APPLICANT') void load(false);
  // The applicant count shows on its tab before the tab is opened.
  if (canReview) {
    void get<unknown[]>('admin/driver-applications?status=PENDING&limit=1').then(({ page }) => { applicantCount = page?.counts?.PENDING ?? 0; drawTabs(); }).catch(() => undefined);
  }
}
