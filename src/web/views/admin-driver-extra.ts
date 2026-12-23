import type { AppContext } from '../session.js';
import { get, post, type PageInfo } from '../ui/api.js';
import { badge, button, card, confirmDialog, countLabel, dataTable, emptyState, errorState, field, keyValues, openDialog, pageHead, skeleton, tabCount, toast, withBusy, type Tone } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { authImage } from '../ui/files.js';
import { dateOnly, dateTime } from '../ui/format.js';
import { createListLoader, type LoadMode } from '../ui/list-loader.js';
import { liveRefresh } from '../ui/realtime.js';
import { pageSize } from '../ui/paging.js';
import { pageParam, pager } from '../ui/pager.js';
import { customerRating, scoreText, scoreWait, type ScoreView } from '../ui/rating-text.js';

type ChangeRow = {
  id: string; status: 'PENDING' | 'APPROVED' | 'REJECTED'; categories: { code: string; label: string }[]; submitted_at: string; reviewed_at: string | null; review_note: string | null;
  driver_id: string; driver_code: string; full_name: string;
  changes: { profile?: Record<string, string>; bank?: { bank_name: string; bank_account_number: string }; vehicle?: { brand_model?: string; plate_number?: string; manufacture_year?: number }; documents?: { type: string; file_id: string; expires_on?: string }[] };
  before: { profile: Record<string, string | null>; bank: { bank_name: string | null; bank_account_number: string | null }; vehicle: { brand_model: string; plate_number: string; manufacture_year: number | null } | null; documents: { type: string; file_id: string; expires_on: string | null }[] };
};
const STATUS: Record<string, { label: string; tone: Tone }> = { PENDING: { label: 'Menunggu Verifikasi', tone: 'warning' }, APPROVED: { label: 'Disetujui', tone: 'success' }, REJECTED: { label: 'Ditolak', tone: 'danger' } };
const FIELD_LABEL: Record<string, string> = { email: 'Email', education: 'Pendidikan', address_text: 'Alamat', region_name: 'Wilayah' };
const DOC_LABEL: Record<string, string> = { SELFIE: 'Foto Selfie', SIM: 'Foto SIM', STNK: 'Foto STNK', VEHICLE_PHOTO: 'Foto Motor' };

const compare = (label: string, before: string | number | null | undefined, after: string | number | null | undefined): HTMLElement =>
  h('div', { class: 'ce-compare' }, h('strong', null, label), h('small', null, 'Sebelumnya: ' + (before ?? '—')), h('span', null, 'Menjadi: ' + (after ?? '—')));

function openChange(row: ChangeRow, canReview: boolean, onDecided: () => void): void {
  const status = STATUS[row.status]!;
  const note = field({ name: 'note', label: 'Catatan', multiline: true, maxlength: 500, hint: 'Wajib Diisi Saat Menolak.', capitalize: true });
  const decide = (decision: 'APPROVE' | 'REJECT') => (_event: MouseEvent, target: HTMLButtonElement) => {
    note.setError(null);
    if (decision === 'REJECT' && note.value().length < 3) { note.setError('Tulis Alasan Penolakan (Minimal 3 Karakter).'); note.input.focus(); return; }
    void (async () => {
      if (!(await confirmDialog(decision === 'APPROVE' ? 'Setujui Perubahan' : 'Tolak Perubahan', decision === 'APPROVE' ? 'Data Driver Diperbarui Sesuai Permintaan.' : 'Data Driver Tidak Berubah.', decision === 'APPROVE' ? 'Setujui' : 'Tolak', decision === 'REJECT'))) return;
      await withBusy(target, async () => {
        await post('admin/driver-changes/' + row.id + '/review', { decision, ...(note.value() ? { note: note.value() } : {}) });
        toast(decision === 'APPROVE' ? 'Perubahan Disetujui.' : 'Perubahan Ditolak.', 'success');
        dialog.close();
        onDecided();
      });
    })();
  };
  const c = row.changes;
  const sections: (HTMLElement | null)[] = [];
  if (c.profile) sections.push(card('Data Pribadi', h('div', { class: 'ce-stack' }, Object.entries(c.profile).map(([key, value]) => compare(FIELD_LABEL[key] ?? key, row.before.profile[key], value)))));
  if (c.bank) sections.push(card('Rekening', h('div', { class: 'ce-stack' }, compare('Bank', row.before.bank.bank_name, c.bank.bank_name), compare('Nomor Rekening', row.before.bank.bank_account_number, c.bank.bank_account_number))));
  if (c.vehicle) sections.push(card('Kendaraan', h('div', { class: 'ce-stack' },
    c.vehicle.brand_model ? compare('Merk / Tipe', row.before.vehicle?.brand_model, c.vehicle.brand_model) : null, c.vehicle.plate_number ? compare('Plat', row.before.vehicle?.plate_number, c.vehicle.plate_number) : null,
    c.vehicle.manufacture_year ? compare('Tahun', row.before.vehicle?.manufacture_year, c.vehicle.manufacture_year) : null)));
  if (c.documents) {
    sections.push(card('Dokumen Baru', h('div', { class: 'ce-stack' }, c.documents.map((doc) => {
      const old = row.before.documents.find((item) => item.type === doc.type);
      return h('div', { class: 'ce-stack' }, h('strong', null, (DOC_LABEL[doc.type] ?? doc.type) + (doc.expires_on ? ' · Berlaku Sampai ' + dateOnly(doc.expires_on) : '')),
        h('div', { class: 'ce-doc-grid' }, old ? authImage(old.file_id, 'Sebelumnya') : null, authImage(doc.file_id, 'Baru')));
    }))));
  }
  const dialog = openDialog({
    title: row.full_name + ' · ' + row.driver_code, variant: 'drawer',
    body: h('div', { class: 'ce-stack' }, h('div', { class: 'ce-badges' }, badge(status.label, status.tone), ...row.categories.map((item) => badge(item.label, 'brand'))), h('small', null, 'Diajukan ' + dateTime(row.submitted_at)), sections,
      row.status !== 'PENDING' ? card('Hasil', keyValues([['Diproses', dateTime(row.reviewed_at)], ['Catatan', row.review_note ?? '—']])) : null,
      row.status === 'PENDING' && canReview ? card('Keputusan', h('div', { class: 'ce-form' }, note.root, button('Setujui Perubahan', { variant: 'primary', icon: 'check', onClick: decide('APPROVE') }), button('Tolak', { variant: 'danger', icon: 'cross', onClick: decide('REJECT') }))) : null),
  });
}

export function renderDriverChanges(host: HTMLElement, app: AppContext): void {
  const canReview = app.identity.permissions.includes('drivers.changes.review');
  let status: ChangeRow['status'] = 'PENDING';
  const tabs = h('div', { class: 'ce-tabs ce-seg', role: 'group', 'aria-label': 'Filter Perubahan' });
  const list = h('div', { class: 'ce-stack' });
  const more = pager('admin-driver-extra:1', () => { void load('page'); });
  let counts: Record<string, number> = {};
  const drawTabs = () => mount(tabs, (['PENDING', 'APPROVED', 'REJECTED'] as const).map((value) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(status === value), onClick: () => { status = value; drawTabs(); more.reset(); void load(); } }, countLabel(STATUS[value]!.label, tabCount(counts, value)))));

  const load: (mode?: LoadMode) => Promise<void> = createListLoader({
    read: async () => { const { data, page } = await get<ChangeRow[]>('admin/driver-changes?status=' + status + '&limit=' + pageSize(15) + pageParam(more.page())); return { rows: data, page }; },
    wait: () => { mount(list, skeleton(3)); },
    draw: ({ rows, page }) => {
      if (page?.counts) { counts = page.counts; drawTabs(); }
      if (!rows.length) {
        mount(list, emptyState('shield', 'Tidak Ada Permintaan', status === 'PENDING' ? 'Semua Perubahan Data Sudah Diverifikasi.' : 'Belum Ada Data Pada Status Ini.'));
      } else {
        mount(list, dataTable([{ label: 'Driver', title: true }, { label: 'Kode' }, { label: 'Perubahan' }, { label: 'Diajukan' }, { label: 'Aksi', action: true }],
          rows.map((row) => [
            h('strong', null, row.full_name),
            row.driver_code,
            row.categories.map((item) => item.label).join(', '),
            dateTime(row.submitted_at),
            button(row.status === 'PENDING' && canReview ? 'Tinjau' : 'Lihat', { variant: row.status === 'PENDING' && canReview ? 'primary' : 'secondary', size: 'sm', icon: 'eye', onClick: () => openChange(row, canReview, () => { void load('page'); }) }),
          ])));
      }
      const info: PageInfo | null = page;
      more.set({ has_more: Boolean(info?.has_more), total: info?.total, limit: info?.limit ?? 20 });
    },
    fail: (error) => { mount(list, errorState(error instanceof Error ? error.message : 'Data Tidak Dapat Dimuat.', () => { void load(); })); },
  });
  mount(host, pageHead('Verifikasi Perubahan', 'Permintaan Ubah Data Dari Driver Menunggu Persetujuan Sebelum Berlaku.'), h('div', { class: 'ce-toolbar' }, tabs), list, more.root);
  drawTabs();
  void load();
  liveRefresh(list, ['review'], () => load('quiet'), 60_000);
}

// ---- Ratings ----------------------------------------------------------------------------------

type Score = ScoreView & { id: string; driver_code: string; full_name: string; quality_score: number | null; counts: { completed_orders: number } };
type Review = { id: string; score: number; review: string | null; visibility: 'VISIBLE' | 'HIDDEN'; reason_code: string | null; created_at: string; edited_at?: string | null; previous_score?: number | null; previous_review?: string | null; order_code: string; customer_name: string; driver_code: string; full_name: string };
type Flag = { code: string; driver_id: string; driver_code: string; label: string; detail: string };
const REASON_LABEL: Record<string, string> = { DRIVER_LAMBAT: 'Driver Lambat', DRIVER_KASAR: 'Driver Kurang Ramah', DRIVER_LAINNYA: 'Masalah Lain Dari Driver', MERCHANT_LAMA: 'Merchant Lama (Tidak Dihitung)', CUACA: 'Cuaca Atau Jalan (Tidak Dihitung)', ALAMAT_SALAH: 'Alamat Kurang Jelas (Tidak Dihitung)', ONGKIR: 'Ongkir Mahal (Tidak Dihitung)' };

const stars = (value: number): string => '★'.repeat(Math.round(value)) + '☆'.repeat(5 - Math.round(value));

export function renderDriverRatings(host: HTMLElement, _app: AppContext): void {
  let tab: 'scores' | 'reviews' | 'flags' = 'scores';
  let scores: Score[] = [];
  let reviews: Review[] = [];
  let flags: Flag[] = [];
  const search = field({ name: 'q', label: 'Cari Nama Atau Kode Driver', type: 'search', placeholder: 'Ketik Kata Kunci…' });
  const tabs = h('div', { class: 'ce-tabs ce-seg', role: 'group', 'aria-label': 'Rating Driver' });
  const list = h('div', { class: 'ce-stack' });
  const more = pager('admin-driver-extra:2', () => { void load(true); });
  const drawTabs = () => mount(tabs, (['scores', 'reviews', 'flags'] as const).map((value) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(tab === value), onClick: () => { tab = value; search.root.hidden = tab !== 'scores'; drawTabs(); more.reset(); void load(false); } }, value === 'scores' ? 'Skor Driver' : value === 'reviews' ? 'Ulasan Pelanggan' : 'Perlu Dicek')));
  let timer = 0;
  search.input.addEventListener('input', () => { window.clearTimeout(timer); timer = window.setTimeout(() => { more.reset(); void load(false); }, 300); });

  async function load(append: boolean): Promise<void> {
    if (!append) { scores = []; reviews = []; flags = []; mount(list, skeleton(3)); }
    try {
      const tail = '&limit=' + pageSize(15) + pageParam(more.page());
      let page: PageInfo | null;
      if (tab === 'scores') {
        const q = search.value();
        const result = await get<Score[]>('admin/ratings/drivers?' + (q ? 'q=' + encodeURIComponent(q) : '') + tail);
        scores = result.data;
        if (!scores.length) { mount(list, emptyState('star', 'Belum Ada Driver', 'Skor Muncul Setelah Ada Driver Terverifikasi.')); }
        else {
          const { weights } = scores[0]!;
          const factor = (value: number | null) => (value === null ? '—' : scoreText(value));
          mount(list,
            h('small', { class: 'ce-hint ce-keep' }, 'Porsi: Pelanggan ' + weights.customer + '%, Performa ' + weights.performance + '%, Profesionalitas ' + weights.professional + '%'),
            dataTable([{ label: 'Driver', title: true }, { label: 'Kode', phone: 'hide' }, { label: 'Skor Gabungan', num: true, phone: 'value' }, { label: 'Pelanggan', num: true }, { label: 'Performa', num: true }, { label: 'Profesionalitas', num: true }, { label: 'Skor Mutu', num: true, phone: 'hide' }, { label: 'Order', num: true, phone: 'hide' }],
              scores.map((row) => {
                const seen = customerRating(row.customer_view);
                const customer = seen.rated ? '★ ' + seen.text : row.customer_view.is_new ? seen.text : 'Belum Ada';
                return [
                  h('strong', null, row.full_name),
                  h('span', { class: 'ce-nowrap' }, row.driver_code),
                  row.score === null ? h('span', { class: 'ce-muted' }, scoreWait(row)?.short) : h('strong', null, scoreText(row.score)),
                  customer,
                  factor(row.performance),
                  factor(row.professional),
                  row.quality_score === null ? '—' : scoreText(row.quality_score),
                  String(row.counts.completed_orders),
                ];
              })));
        }
        page = result.page;
      } else if (tab === 'flags') {
        const result = await get<Flag[]>('admin/ratings/flags');
        flags = result.data;
        if (!flags.length) mount(list, emptyState('star', 'Tidak Ada Yang Mencurigakan', 'Pola Bintang 5 Yang Janggal Dalam 30 Hari Terakhir Tampil Di Sini. Cek Ulasan Driver Lalu Sembunyikan Bila Perlu.'));
        else mount(list, dataTable([{ label: 'Driver', title: true }, { label: 'Pola' }, { label: 'Keterangan' }], flags.map((row) => [h('strong', null, row.driver_code), row.label, row.detail])));
        page = null;
      } else {
        const result = await get<Review[]>('admin/ratings/reviews?' + tail.slice(1));
        reviews = result.data;
        if (!reviews.length) { mount(list, emptyState('star', 'Belum Ada Ulasan', 'Ulasan Pelanggan Dari Halaman Invoice Tampil Di Sini.')); }
        else {
          mount(list, dataTable([{ label: 'Driver', title: true }, { label: 'Order' }, { label: 'Pelanggan' }, { label: 'Nilai' }, { label: 'Ulasan' }, { label: 'Tanggal' }, { label: 'Aksi', action: true }],
            reviews.map((row) => [
              h('strong', null, row.full_name),
              row.order_code,
              row.customer_name,
              // Poin 22: a rating the customer changed keeps its first answer here, for Admin and Owner only.
              h('span', { 'aria-label': 'Nilai ' + row.score + ' Dari 5' }, stars(row.score), row.edited_at && row.previous_score ? h('small', { class: 'ce-hint' }, ' · Diubah ' + dateTime(row.edited_at) + ', Sebelumnya ' + stars(row.previous_score) + (row.previous_review ? ' "' + row.previous_review + '"' : '')) : null),
              h('span', null, row.review ?? h('span', { class: 'ce-muted' }, 'Tanpa Komentar'), row.reason_code ? h('small', { class: 'ce-hint' }, ' · ' + (REASON_LABEL[row.reason_code] ?? row.reason_code)) : null, row.visibility === 'HIDDEN' ? h('small', { class: 'ce-hint' }, ' · Disembunyikan') : null),
              dateTime(row.created_at),
              button(row.visibility === 'HIDDEN' ? 'Tampilkan' : 'Sembunyikan', { onClick: (_event, target) => { void withBusy(target, async () => { await post('admin/ratings/' + row.id + '/visibility', { visible: row.visibility === 'HIDDEN' }); toast(row.visibility === 'HIDDEN' ? 'Penilaian Ditampilkan.' : 'Penilaian Disembunyikan, Rating Driver Dihitung Ulang.', 'success'); await load(false); }, (error) => toast(error.message, 'error')); } }),
            ])));
        }
        page = result.page;
      }
      more.set({ has_more: Boolean(page?.has_more), total: page?.total, limit: page?.limit ?? 20 });
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Data Tidak Dapat Dimuat.', () => { void load(false); })); }
  }
  mount(host, pageHead('Rating Driver', 'Skor Gabungan Tiap Driver Dan Ulasan Pelanggan. Pelanggan Hanya Melihat Angka Di Kolom Pelanggan.'), h('div', { class: 'ce-toolbar' }, tabs, h('div', { class: 'ce-toolbar-search' }, search.root)), list, more.root);
  drawTabs();
  void load(false);
}
