import type { AppContext } from '../session.js';
import { get, patch, post, type PageInfo } from '../ui/api.js';
import { badge, button, card, confirmDialog, dataTable, emptyState, errorState, field, formDialog, keyValues, openDialog, pageHead, skeleton, toast, withBusy, type Tone } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { authImage } from '../ui/files.js';
import { dateOnly, dateTime } from '../ui/format.js';
import { pageSize } from '../ui/paging.js';
import { routeQuery } from '../ui/router.js';
import { kpiCard, kpiGrid } from './admin-kpi.js';

type ApplicationRow = { id: string; status: string; full_name: string; whatsapp_number: string; region_name: string; vehicle_brand_model: string; plate_number: string; submitted_at: string; interview_at?: string | null };
type Area = { id: string; code: string; name: string; status: string };
type Doc = { type: string; file_id: string; expires_on?: string | null };
type ApplicationDetail = ApplicationRow & {
  email: string | null; nik: string; gender: string; birth_date: string; education: string | null; address_text: string; vehicle_year: number | null; sim_expires_on: string; stnk_expires_on: string;
  bank_name: string | null; bank_account_number: string | null; platform_experience: string | null; platform_name: string | null;
  review_note: string | null; reviewed_at: string | null; driver_id: string | null; interview_location?: string | null; documents: Doc[];
};
type DriverRow = { id: string; driver_code: string; full_name: string; username?: string | null; whatsapp_number: string; area_name: string; status: string; verification_status: string; bid_status: string; operational_state: string | null; joined_at: string };
type DriverDetail = DriverRow & {
  bpjstk_active?: boolean;
  email: string | null; gender: string | null; birth_date: string | null; education: string | null; address_text: string | null; region_name: string | null; bank_name: string | null; bank_account_masked: string | null;
  vehicles: { id: string; brand_model: string; plate_number: string; manufacture_year: number | null }[]; documents: Doc[];
};

const DOC_LABEL: Record<string, string> = { SELFIE: 'Foto selfie', SIM: 'Foto SIM', STNK: 'Foto STNK', VEHICLE_PHOTO: 'Foto motor', KTP: 'Foto KTP' };
const APP_STATUS: Record<string, { label: string; tone: Tone }> = { PENDING: { label: 'Perlu diverifikasi', tone: 'warning' }, INTERVIEW: { label: 'Interview', tone: 'info' }, APPROVED: { label: 'Disetujui', tone: 'success' }, REJECTED: { label: 'Ditolak', tone: 'danger' } };
const DRIVER_STATUS: Record<string, { label: string; tone: Tone }> = { ACTIVE: { label: 'Akun aktif', tone: 'success' }, TRAINING: { label: 'Training', tone: 'info' }, INACTIVE: { label: 'Nonaktif', tone: 'warning' }, SUSPENDED: { label: 'Ditangguhkan', tone: 'danger' } };
const DEFAULT_INTERVIEW_PLACE = 'Kantor Cak Ed Delivery\nJl. Sunan Giri Gang Beringin Indah no 3, Tumenggungan, Lamongan\nhttps://maps.app.goo.gl/5XQc3xUSvUB5aJtF8?g_st=ic';
const BID_LABEL: Record<string, { label: string; tone: Tone }> = { ON_BID: { label: 'ON BID', tone: 'success' }, BREAK: { label: 'BREAK', tone: 'warning' }, OFF_BID: { label: 'OFF BID', tone: 'neutral' } };

const docGrid = (documents: Doc[]): HTMLElement => h('div', { class: 'ce-doc-grid' }, documents.map((doc) => authImage(doc.file_id, DOC_LABEL[doc.type] ?? doc.type)));

// ---- Registration review ------------------------------------------------------------------

function openApplication(row: ApplicationRow, onDecided: () => void): void {
  const body = h('div', { class: 'ce-stack' }, skeleton(4));
  const dialog = openDialog({ title: 'Tinjau pendaftaran', body, variant: 'drawer' });

  void (async () => {
    try {
      const { data: detail } = await get<ApplicationDetail>('admin/driver-applications/' + row.id);
      const status = APP_STATUS[detail.status] ?? { label: detail.status, tone: 'neutral' as Tone };
      const parts: (HTMLElement | null)[] = [
        h('div', null, badge(status.label, status.tone)),
        card('Data diri', keyValues([
          ['Nama', detail.full_name], ['WhatsApp', detail.whatsapp_number], ['Email', detail.email ?? '—'], ['NIK', detail.nik],
          ['Jenis kelamin', detail.gender === 'L' ? 'Laki-laki' : 'Perempuan'], ['Tanggal lahir', dateOnly(detail.birth_date)], ['Pendidikan', detail.education ?? '—'],
          ['Alamat', detail.address_text], ['Desa/Kelurahan', detail.region_name],
          ['Pernah gabung delivery lokal/ojek online', detail.platform_experience === 'YES' ? 'Pernah (' + (detail.platform_name ?? '—') + ')' : 'Tidak pernah'],
        ])),
        card('Kendaraan dan rekening', keyValues([
          ['Motor', detail.vehicle_brand_model + (detail.vehicle_year ? ' (' + detail.vehicle_year + ')' : '')], ['Plat', detail.plate_number],
          ['SIM berlaku sampai', dateOnly(detail.sim_expires_on)], ['STNK berlaku sampai', dateOnly(detail.stnk_expires_on)],
          ['Bank', detail.bank_name ?? '—'], ['Rekening', detail.bank_account_number ?? '—'],
        ])),
        card('Dokumen', docGrid(detail.documents)),
      ];
      if (detail.status !== 'PENDING' && detail.status !== 'INTERVIEW') {
        parts.push(card('Hasil verifikasi', keyValues([['Diputuskan', dateTime(detail.reviewed_at)], ['Catatan', detail.review_note ?? '—']])));
        mount(body, parts);
        return;
      }
      const areas = (await get<Area[]>('admin/areas')).data.filter((area) => area.status === 'ACTIVE');
      const area = field({ name: 'area_id', label: 'Area operasional', required: true, options: areas.map((item) => ({ value: item.id, label: item.name })) });
      if (areas.length === 1) area.input.value = areas[0]!.id;
      const note = field({ name: 'note', label: 'Catatan verifikasi', multiline: true, maxlength: 500, hint: 'Wajib diisi saat menolak. Opsional saat menyetujui.', capitalize: true });
      const startAs = field({ name: 'initial_status', label: 'Mulai sebagai', required: true, options: [{ value: 'TRAINING', label: 'Training (tahap awal, tetap bisa bekerja)' }, { value: 'ACTIVE', label: 'Aktif langsung' }] });
      startAs.input.value = 'TRAINING';
      const invite = interviewInvite(detail, row.id, () => { dialog.close(); onDecided(); });
      const approve = button('Setujui dan buat akun driver', { variant: 'primary', icon: 'check', onClick: (_event, target) => {
        area.setError(null);
        if (!area.value()) { area.setError('Pilih area operasional.'); area.input.focus(); return; }
        void (async () => {
          if (!(await confirmDialog('Setujui pendaftaran', 'Akun driver dibuat untuk ' + detail.full_name + (startAs.value() === 'TRAINING' ? ' dengan status Training. Driver Training tetap bisa top-up, ON BID, absen, dan menerima order; ubah ke Aktif dari Data Driver setelah training selesai.' : ' dan langsung aktif.'), 'Setujui'))) return;
          await withBusy(target, async () => {
            const { data } = await post<{ driver_code: string }>('admin/driver-applications/' + row.id + '/approve', { area_id: area.value(), initial_status: startAs.value(), ...(note.value() ? { note: note.value() } : {}) }, { idempotent: true });
            toast('Driver ' + data.driver_code + ' berhasil dibuat.', 'success');
            dialog.close();
            onDecided();
          });
        })();
      } });
      const reject = button('Tolak pendaftaran', { variant: 'danger', icon: 'cross', onClick: (_event, target) => {
        note.setError(null);
        if (note.value().length < 3) { note.setError('Tulis alasan penolakan (minimal 3 karakter).'); note.input.focus(); return; }
        void (async () => {
          if (!(await confirmDialog('Tolak pendaftaran', 'Pendaftar tidak dapat masuk sebagai driver.', 'Tolak', true))) return;
          await withBusy(target, async () => {
            await post('admin/driver-applications/' + row.id + '/reject', { note: note.value() }, { idempotent: true });
            toast('Pendaftaran ditolak.', 'success');
            dialog.close();
            onDecided();
          });
        })();
      } });
      parts.push(invite, card('Keputusan', h('div', { class: 'ce-form' }, area.root, startAs.root, note.root, approve, reject)));
      mount(body, parts);
    } catch (error) {
      mount(body, errorState(error instanceof Error ? error.message : 'Data tidak dapat dimuat.'));
    }
  })();
}

/** One-click interview invitation: records the schedule and queues the WhatsApp message from the Owner-editable template. */
function interviewInvite(detail: ApplicationDetail, applicationId: string, onSent: () => void): HTMLElement {
  const tomorrow = new Date(Date.now() + 86_400_000 + 7 * 3_600_000).toISOString().slice(0, 10);
  const date = field({ name: 'interview_date', label: 'Tanggal interview', type: 'date', required: true, value: detail.interview_at ? new Date(new Date(detail.interview_at).getTime() + 7 * 3_600_000).toISOString().slice(0, 10) : tomorrow });
  const time = field({ name: 'interview_time', label: 'Jam (WIB)', type: 'time', required: true, value: detail.interview_at ? new Date(new Date(detail.interview_at).getTime() + 7 * 3_600_000).toISOString().slice(11, 16) : '09:00' });
  const place = field({ name: 'interview_location', label: 'Lokasi', required: true, multiline: true, maxlength: 500, placeholder: DEFAULT_INTERVIEW_PLACE, value: detail.interview_location ?? DEFAULT_INTERVIEW_PLACE });
  const send = button(detail.status === 'INTERVIEW' ? 'Kirim ulang undangan' : 'Kirim undangan interview', { variant: 'primary', icon: 'whatsapp', onClick: (_event, target) => {
    for (const item of [date, time, place]) item.setError(null);
    const missing = [date, time, place].find((item) => item.value().trim().length < 1);
    if (missing) { missing.setError('Wajib diisi.'); missing.input.focus(); return; }
    void withBusy(target, async () => {
      if (detail.status === 'INTERVIEW' && !(await confirmDialog('Kirim ulang undangan?', detail.full_name + ' sudah menerima undangan interview. Kirim undangan lagi lewat WhatsApp?', 'Kirim ulang'))) return;
      await post('admin/driver-applications/' + applicationId + '/interview', { scheduled_at: date.value() + 'T' + time.value() + ':00+07:00', location: place.value().trim() }, { idempotent: true });
      toast('Undangan interview dikirim lewat WhatsApp ke ' + detail.full_name + '.', 'success');
      onSent();
    });
  } });
  return card('Undangan interview', h('div', { class: 'ce-form' },
    detail.status === 'INTERVIEW' && detail.interview_at ? h('p', { class: 'ce-hint' }, 'Terjadwal: ' + dateTime(detail.interview_at) + ' di ' + (detail.interview_location ?? '—')) : null,
    date.root, time.root, place.root, send));
}

export function renderDriverApplications(host: HTMLElement, _app: AppContext): void {
  let status: 'PENDING' | 'INTERVIEW' | 'APPROVED' | 'REJECTED' = 'PENDING';
  let rows: ApplicationRow[] = [];
  let cursor: string | null = null;
  const list = h('div', { class: 'ce-stack' });
  const more = button('Muat berikutnya', { onClick: (_event, target) => { void withBusy(target, () => load(true)); } });
  more.hidden = true;
  const tabs = h('div', { class: 'ce-tabs ce-seg', role: 'group', 'aria-label': 'Filter status pendaftaran' });

  function drawTabs(): void {
    mount(tabs, (['PENDING', 'INTERVIEW', 'APPROVED', 'REJECTED'] as const).map((value) =>
      h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(status === value), onClick: () => { status = value; drawTabs(); void load(false); } }, APP_STATUS[value]!.label)));
  }

  async function load(append: boolean): Promise<void> {
    if (!append) { rows = []; mount(list, skeleton(3)); }
    try {
      const { data, page } = await get<ApplicationRow[]>('admin/driver-applications?status=' + status + '&limit=' + pageSize(15) + (append && cursor ? '&cursor=' + encodeURIComponent(cursor) : ''));
      rows = append ? rows.concat(data) : data;
      if (!rows.length) {
        mount(list, emptyState('users', 'Tidak ada pendaftaran', status === 'PENDING' ? 'Belum ada pendaftar yang menunggu verifikasi.' : 'Belum ada data pada status ini.'));
      } else {
        mount(list, dataTable([{ label: 'Nama', title: true }, { label: 'WhatsApp' }, { label: 'Wilayah' }, { label: 'Kendaraan' }, { label: 'Masuk' }, ...(status === 'INTERVIEW' ? [{ label: 'Jadwal interview' }] : []), { label: 'Aksi', action: true }],
          rows.map((row) => [
            h('strong', null, row.full_name),
            row.whatsapp_number,
            row.region_name,
            row.vehicle_brand_model + ' · ' + row.plate_number,
            dateTime(row.submitted_at),
            ...(status === 'INTERVIEW' ? [dateTime(row.interview_at ?? null)] : []),
            button(status === 'PENDING' || status === 'INTERVIEW' ? 'Tinjau' : 'Lihat', { variant: status === 'PENDING' || status === 'INTERVIEW' ? 'primary' : 'secondary', size: 'sm', icon: 'eye', onClick: () => openApplication(row, () => { void load(false); }) }),
          ])));
      }
      const info: PageInfo | null = page;
      cursor = info?.next_cursor ?? null;
      more.hidden = !info?.has_more || !cursor;
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Data tidak dapat dimuat.', () => { void load(false); })); }
  }

  mount(host, pageHead('Verifikasi Pendaftaran Driver', 'Pendaftar baru menunggu verifikasi dan persetujuan sebelum akun driver dibuat.'), h('div', { class: 'ce-toolbar' }, tabs), list, more);
  drawTabs();
  void load(false);
}

// ---- Driver directory -----------------------------------------------------------------------

/** Account status and BPJSTK enrolment. Suspending ends the driver's shift, so a reason is always recorded. */
function openManage(row: DriverDetail, onDone: () => void): void {
  const reason = field({ name: 'reason', label: 'Alasan', required: true, multiline: true, maxlength: 300, minlength: 3, hint: 'Tercatat di audit log.', capitalize: true });
  const status = field({ name: 'status', label: 'Status akun', required: true, options: [{ value: 'ACTIVE', label: 'Aktif' }, { value: 'TRAINING', label: 'Training (tahap awal, tetap bisa bekerja)' }, { value: 'INACTIVE', label: 'Nonaktif' }, { value: 'SUSPENDED', label: 'Ditangguhkan (suspend)' }] });
  status.input.value = row.status;
  const bpjs = field({ name: 'bpjstk_active', label: 'BPJS Ketenagakerjaan', required: true, options: [{ value: 'true', label: 'Terdaftar (iuran harian dipotong)' }, { value: 'false', label: 'Tidak terdaftar' }] });
  bpjs.input.value = String(Boolean(row.bpjstk_active));
  const stayName = field({ name: 'username', label: 'Nama Stay', maxlength: 30, value: row.username ?? '', hint: 'Tampil di Antrean Stay dan bisa dipakai sebagai username login. Huruf, angka, titik, atau garis bawah; kosongkan untuk memakai nama lengkap.' });
  formDialog({
    title: 'Kelola akun ' + row.driver_code, fields: [stayName, status, bpjs, reason], submitLabel: 'Simpan', successMessage: 'Akun driver diperbarui.',
    intro: 'Menonaktifkan atau menangguhkan akun otomatis mengubah status driver menjadi OFF BID. Driver dengan order aktif tidak dapat dinonaktifkan.',
    onSubmit: async () => {
      const body: Record<string, string | boolean | null> = { reason: reason.value() };
      if (status.value() !== row.status) body.status = status.value();
      if ((bpjs.value() === 'true') !== Boolean(row.bpjstk_active)) body.bpjstk_active = bpjs.value() === 'true';
      if (stayName.value().trim() !== (row.username ?? '')) body.username = stayName.value().trim() || null;
      await patch('admin/drivers/' + row.id, body);
      onDone();
    },
  });
}

function openDriver(row: DriverRow, canManage: boolean, onChanged: () => void): void {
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
        canManage ? card('Kelola akun', h('div', { class: 'ce-stack' }, data.status === 'TRAINING' ? button('Aktifkan driver (training selesai)', { variant: 'primary', icon: 'check', onClick: (_event, target) => {
          void (async () => {
            if (!(await confirmDialog('Aktifkan driver', data.full_name + ' sudah selesai training.', 'Aktifkan'))) return;
            await withBusy(target, async () => {
              await patch('admin/drivers/' + row.id, { status: 'ACTIVE', reason: 'Training selesai' });
              toast('Driver diaktifkan.', 'success');
              dialog.close();
              onChanged();
            });
          })();
        } }) : null, keyValues([['BPJS Ketenagakerjaan', data.bpjstk_active ? 'Terdaftar' : 'Tidak terdaftar']]), button('Ubah status atau BPJSTK', { icon: 'sliders', onClick: () => openManage(data, () => { dialog.close(); onChanged(); }) }))) : null);
    } catch (error) { mount(body, errorState(error instanceof Error ? error.message : 'Data tidak dapat dimuat.')); }
  })();
}

export function renderDriverDirectory(host: HTMLElement, app: AppContext): void {
  const canManage = app.identity.permissions.includes('drivers.manage');
  let cursor: string | null = null;
  const search = field({ name: 'q', label: 'Cari nama, Nama Stay, atau kode driver', type: 'search', placeholder: 'Ketik kata kunci…', value: routeQuery('q') ?? '' });
  const list = h('div', { class: 'ce-stack' });
  const more = button('Muat berikutnya', { onClick: (_event, target) => { void withBusy(target, () => load(true)); } });
  more.hidden = true;
  let rows: DriverRow[] = [];
  let timer = 0;
  search.input.addEventListener('input', () => { window.clearTimeout(timer); timer = window.setTimeout(() => { void load(false); }, 300); });

  async function load(append: boolean): Promise<void> {
    if (!append) { rows = []; mount(list, skeleton(3)); }
    try {
      const q = search.value();
      const { data, page } = await get<DriverRow[]>('admin/drivers?limit=' + pageSize(15) + (q ? '&q=' + encodeURIComponent(q) : '') + (append && cursor ? '&cursor=' + encodeURIComponent(cursor) : ''));
      rows = append ? rows.concat(data) : data;
      if (!rows.length) {
        mount(list, emptyState('users', 'Driver tidak ditemukan', q ? 'Coba kata kunci lain.' : 'Belum ada driver terdaftar. Setujui pendaftaran untuk menambahkan driver.'));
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
              button('Detail', { size: 'sm', icon: 'eye', onClick: () => openDriver(row, canManage, () => { void load(false); }) }),
            ];
          }),
        ));
      }
      const info: PageInfo | null = page;
      cursor = info?.next_cursor ?? null;
      more.hidden = !info?.has_more || !cursor;
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Data tidak dapat dimuat.', () => { void load(false); })); }
  }

  const kpiHost = h('div', null);
  void get<{ drivers?: { total: number; on_bid: number; stay: number; on_progress: number; on_break: number; off_bid: number } }>('admin/dashboard?days=1').then(({ data }) => {
    const d = data.drivers;
    if (!d) return;
    mount(kpiHost, kpiGrid([
      kpiCard('purple', 'users', 'Driver aktif', String(d.total), 'Terverifikasi dan aktif'),
      kpiCard('mint', 'bike', 'ON BID', String(d.on_bid), d.stay + ' STAY · ' + d.on_progress + ' ON PROGRESS'),
      kpiCard('orange', 'coffee', 'BREAK', String(d.on_break), 'Sedang istirahat'),
      kpiCard('skin', 'power', 'OFF BID', String(d.off_bid), 'Belum atau sudah selesai bertugas'),
    ]));
  }, () => undefined);
  mount(host, h('div', { class: 'ce-stack' }, pageHead('Data Driver', 'Cari, tinjau, dan kelola driver Cak Ed.'), kpiHost, h('div', { class: 'ce-toolbar' }, h('div', { class: 'ce-toolbar-search' }, search.root)), list, more));
  void load(false);
}
