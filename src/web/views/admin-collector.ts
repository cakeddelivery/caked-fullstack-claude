import type { AppContext } from '../session.js';
import { ApiError, get, post, put, type PageInfo } from '../ui/api.js';
import { badge, button, card, confirmDialog, countLabel, dataTable, emptyState, errorState, field, formDialog, pageHead, skeleton, tabCount, toast } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { authImage } from '../ui/files.js';
import { dateTime, rupiah } from '../ui/format.js';
import { createListLoader, type LoadMode } from '../ui/list-loader.js';
import { liveRefresh } from '../ui/realtime.js';
import { pageSize } from '../ui/paging.js';
import { attachRupiahInput, attachSearchSelect, type SearchOption } from '../ui/search-select.js';
import { FAMILY_LABEL, SUBMISSION_STATUS } from './driver-collect.js';
import { pageParam, pager } from '../ui/pager.js';

type Collector = { id: string; driver_code: string; full_name: string; fee_amount: number; submitted: number; approved: number; rejected: number };
type Submission = {
  id: string; name: string; service_family: 'FOOD' | 'SHOP'; address: string; region_name: string; latitude: number; longitude: number; whatsapp_number: string | null; owner_whatsapp?: string | null; open_time?: string | null; close_time?: string | null;
  front_photo_file_id: string; menu_photo_file_id: string | null; status: 'SUBMITTED' | 'APPROVED' | 'REJECTED'; fee_amount: number; review_note: string | null; submitted_at: string;
  driver_code: string; full_name: string;
};
type DriverHit = { id: string; driver_code: string; full_name: string };
const STATUSES = [{ value: 'SUBMITTED', label: 'Menunggu' }, { value: 'APPROVED', label: 'Disetujui' }, { value: 'REJECTED', label: 'Ditolak' }] as const;

/**
 * Owner, 21 Okt 2026 (poin 23): Admin picks which drivers collect outlet data and what each earns per approved outlet,
 * then approves what they submit. An approved outlet goes into the outlet master data and the fee lands in the driver's saldo.
 */
export function renderAdminCollector(host: HTMLElement, app: AppContext): void {
  const canManage = app.identity.permissions.includes('drivers.manage');
  const canReview = app.identity.permissions.includes('catalog.manage');
  const collectorsHost = h('div', { class: 'ce-stack' });
  const submissionsHost = h('div', { class: 'ce-stack' });
  let status: (typeof STATUSES)[number]['value'] = 'SUBMITTED';
  const more = pager('admin-collector:1', () => { void loadSubmissions('page'); });

  /** Every active or training driver, fetched a page at a time, for the Nama Driver dropdown. */
  async function loadDriverOptions(into: DriverHit[]): Promise<void> {
    let cursor: string | null = null;
    for (let page = 0; page < 10; page += 1) {
      const url: string = 'admin/drivers?limit=100' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : '');
      const result: { data: (DriverHit & { status: string })[]; page: PageInfo | null } = await get<(DriverHit & { status: string })[]>(url);
      into.push(...result.data.filter((row) => row.status === 'ACTIVE' || row.status === 'TRAINING'));
      cursor = result.page?.next_cursor ?? null;
      if (!result.page?.has_more || !cursor) return;
    }
  }

  function openDesignate(existing: Collector | null): void {
    const drivers: DriverHit[] = [];
    let loading = !existing;
    const name = field({ name: 'driver', label: 'Nama Driver', required: true, maxlength: 120, placeholder: 'Cari Nama Atau Kode Driver…', value: existing ? existing.full_name + ' (' + existing.driver_code + ')' : '' });
    const options = (): SearchOption[] => drivers.map((row) => ({ label: row.full_name + ' (' + row.driver_code + ')', value: row.id }));
    const picker = attachSearchSelect(name, options, { empty: 'Driver Tidak Ditemukan.', loading: () => (loading ? 'Memuat Daftar Driver…' : null) });
    if (existing) (name.input as HTMLInputElement).disabled = true;
    else void loadDriverOptions(drivers).catch(() => toast('Daftar Driver Tidak Dapat Dimuat.', 'error')).finally(() => { loading = false; });
    const fee = field({ name: 'fee_amount', label: 'Fee Per Outlet Yang Disetujui', required: true, value: existing ? String(existing.fee_amount) : '' });
    const money = attachRupiahInput(fee);
    formDialog({
      title: existing ? 'Ubah Fee Collector' : 'Tambah Collector', fields: [name, fee], submitLabel: 'Simpan', successMessage: 'Collector Tersimpan.',
      about: 'Hanya Driver Yang Ditunjuk Yang Melihat Menu Collect Data Outlet. Fee Masuk Ke Saldo Driver Setelah Data Outlet Disetujui.',
      onSubmit: async () => {
        const driverId = existing ? existing.id : picker.selected()?.value;
        if (!driverId) throw new ApiError('Pilih Driver Dari Daftar.', 422, 'NOT_FOUND');
        if (money.parse() > 1_000_000) throw new ApiError('Fee Maksimal Rp 1.000.000 Per Outlet.', 422, 'VALIDATION_ERROR');
        await put('admin/drivers/' + driverId + '/collector', { enabled: true, fee_amount: money.parse() });
        await loadCollectors('page');
      },
    });
  }

  const loadCollectors: (mode?: LoadMode) => Promise<void> = createListLoader({
    read: async () => (await get<Collector[]>('admin/collectors')).data,
    wait: () => { mount(collectorsHost, skeleton(2)); },
    draw: (data) => {
      mount(collectorsHost, data.length
        ? dataTable([{ label: 'Driver', title: true }, { label: 'Kode' }, { label: 'Fee Per Outlet', num: true }, { label: 'Menunggu', num: true }, { label: 'Disetujui', num: true }, { label: 'Ditolak', num: true }, { label: 'Aksi', action: true }],
          data.map((row) => [row.full_name, row.driver_code, rupiah(row.fee_amount), String(row.submitted), String(row.approved), String(row.rejected),
            canManage ? h('div', { class: 'ce-badges' },
              button('Ubah', { size: 'sm', onClick: () => openDesignate(row) }),
              button('Cabut', { size: 'sm', variant: 'danger', onClick: () => {
                void (async () => {
                  if (!(await confirmDialog('Cabut Akses Collector', row.full_name + ' Tidak Akan Bisa Mengirim Data Outlet Lagi. Data Yang Sudah Dikirim Tetap Diproses.', 'Cabut', true))) return;
                  await put('admin/drivers/' + row.id + '/collector', { enabled: false });
                  toast('Akses Collector Dicabut.', 'success');
                  await loadCollectors('page');
                })().catch((error: unknown) => toast(error instanceof Error ? error.message : 'Gagal Mencabut Akses.', 'error'));
              } })) : '—']))
        : emptyState('users', 'Belum Ada Collector', 'Tunjuk Driver Yang Boleh Mengumpulkan Data Outlet Food Dan Shop.'));
    },
    fail: (error) => { mount(collectorsHost, errorState(error instanceof Error ? error.message : 'Daftar Collector Tidak Dapat Dimuat.', () => { void loadCollectors(); })); },
  });

  function review(row: Submission, decision: 'APPROVE' | 'REJECT'): void {
    if (decision === 'APPROVE') {
      void (async () => {
        if (!(await confirmDialog('Setujui Data Outlet', row.name + ' Masuk Ke Data Master Outlet Dan ' + row.full_name + ' Mendapat Fee ' + rupiah(row.fee_amount) + ' Ke Saldo.', 'Setujui'))) return;
        await post('admin/outlet-submissions/' + row.id + '/review', { decision });
        toast('Data Outlet Disetujui. Fee Masuk Saldo Driver.', 'success');
        await loadSubmissions('page');
        await loadCollectors('page');
      })().catch((error: unknown) => toast(error instanceof Error ? error.message : 'Gagal Menyetujui.', 'error'));
      return;
    }
    const note = field({ name: 'note', label: 'Alasan Penolakan', required: true, multiline: true, maxlength: 300 });
    formDialog({ title: 'Tolak Data Outlet', fields: [note], submitLabel: 'Tolak', successMessage: 'Data Outlet Ditolak.', onSubmit: async () => {
      await post('admin/outlet-submissions/' + row.id + '/review', { decision, note: note.value() });
      await loadSubmissions('page');
      await loadCollectors('page');
    } });
  }

  function submissionCard(row: Submission): HTMLElement {
    const state = SUBMISSION_STATUS[row.status];
    return card(row.name, [
      h('div', { class: 'ce-badges' }, badge(state.label, state.tone), badge(FAMILY_LABEL[row.service_family], 'info'), badge('Fee ' + rupiah(row.fee_amount), 'neutral')),
      h('p', null, row.address, h('small', { class: 'ce-hint ce-block' }, [`Region Ongkir: ${row.region_name}`, `WhatsApp Outlet ${row.whatsapp_number ?? '—'}`, `WhatsApp Pemilik ${row.owner_whatsapp ?? '—'}`, row.open_time && row.close_time ? `Buka ${row.open_time} – ${row.close_time} WIB` : ''].filter(Boolean).join(' · '))),
      h('p', null, h('a', { href: 'https://www.google.com/maps?q=' + row.latitude + ',' + row.longitude, target: '_blank', rel: 'noopener noreferrer' }, 'Lihat Titik Lokasi Di Peta'),
        h('small', { class: 'ce-hint ce-block' }, 'Dikirim ' + row.full_name + ' (' + row.driver_code + ') · ' + dateTime(row.submitted_at))),
      h('div', { class: 'ce-doc-grid' }, authImage(row.front_photo_file_id, 'Tampak Depan ' + row.name), row.menu_photo_file_id ? authImage(row.menu_photo_file_id, 'Menu ' + row.name) : null),
      row.review_note ? h('p', { class: 'ce-muted ce-keep' }, 'Catatan: ' + row.review_note) : null,
    ], { footer: row.status === 'SUBMITTED' && canReview ? h('div', { class: 'ce-badges' }, button('Setujui', { variant: 'primary', icon: 'check', onClick: () => review(row, 'APPROVE') }), button('Tolak', { variant: 'danger', onClick: () => review(row, 'REJECT') })) : '' });
  }

  let counts: Record<string, number> = {};
  const loadSubmissions: (mode?: LoadMode) => Promise<void> = createListLoader({
    read: async () => { const { data, page } = await get<Submission[]>('admin/outlet-submissions?status=' + status + '&limit=' + pageSize(10) + pageParam(more.page())); return { rows: data, page }; },
    wait: () => { mount(submissionsHost, skeleton(3)); },
    draw: ({ rows, page }) => {
      if (page?.counts) { counts = page.counts; drawTabs(); }
      mount(submissionsHost, rows.length ? rows.map(submissionCard) : emptyState('file', 'Tidak Ada Data', 'Belum Ada Data Outlet Dengan Status Ini.'));
      const info: PageInfo | null = page;
      more.set({ has_more: Boolean(info?.has_more), total: info?.total, limit: info?.limit ?? 20 });
    },
    fail: (error) => { mount(submissionsHost, errorState(error instanceof Error ? error.message : 'Data Outlet Tidak Dapat Dimuat.', () => { void loadSubmissions(); })); },
  });

  const tabs = h('div', { class: 'ce-tabs', role: 'group', 'aria-label': 'Status Data Outlet' });
  function drawTabs(): void {
    mount(tabs, STATUSES.map((item) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(item.value === status), onClick: () => { status = item.value; drawTabs(); more.reset(); void loadSubmissions(); } }, countLabel(item.label, tabCount(counts, item.value)))));
  }
  drawTabs();

  mount(host, h('div', { class: 'ce-stack' },
    pageHead('Collector Outlet', 'Driver Yang Ditunjuk Mengumpulkan Data Outlet Food Dan Shop. Fee Masuk Saldo Driver Setelah Data Disetujui.', canManage ? button('Tambah Collector', { variant: 'primary', icon: 'plus', onClick: () => openDesignate(null) }) : undefined),
    card('Collector', collectorsHost),
    card('Data Outlet Masuk', h('div', { class: 'ce-stack' }, tabs, submissionsHost, more.root))));
  void loadCollectors();
  void loadSubmissions();
  // The review itself and the collector's own totals move together.
  liveRefresh(submissionsHost, ['review'], () => Promise.all([loadSubmissions('quiet'), loadCollectors('quiet')]), 60_000);
}
