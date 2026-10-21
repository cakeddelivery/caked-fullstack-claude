import type { AppContext } from '../session.js';
import { ApiError, get, post, put, type PageInfo } from '../ui/api.js';
import { badge, button, card, confirmDialog, dataTable, emptyState, errorState, field, formDialog, pageHead, skeleton, toast, withBusy } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { authImage } from '../ui/files.js';
import { dateTime, rupiah } from '../ui/format.js';
import { pageSize } from '../ui/paging.js';
import { attachRupiahInput, attachSearchSelect, type SearchOption } from '../ui/search-select.js';
import { FAMILY_LABEL, SUBMISSION_STATUS } from './driver-collect.js';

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
  let cursor: string | null = null;
  let rows: Submission[] = [];
  const more = button('Muat berikutnya', { onClick: (_event, target) => { void withBusy(target, () => loadSubmissions(true)); } });
  more.hidden = true;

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
    const name = field({ name: 'driver', label: 'Nama Driver', required: true, maxlength: 120, placeholder: 'Cari nama atau kode driver…', value: existing ? existing.full_name + ' (' + existing.driver_code + ')' : '' });
    const options = (): SearchOption[] => drivers.map((row) => ({ label: row.full_name + ' (' + row.driver_code + ')', value: row.id }));
    const picker = attachSearchSelect(name, options, { empty: 'Driver tidak ditemukan.', loading: () => (loading ? 'Memuat daftar driver…' : null) });
    if (existing) (name.input as HTMLInputElement).disabled = true;
    else void loadDriverOptions(drivers).catch(() => toast('Daftar driver tidak dapat dimuat.', 'error')).finally(() => { loading = false; });
    const fee = field({ name: 'fee_amount', label: 'Fee per outlet yang disetujui', required: true, value: existing ? String(existing.fee_amount) : '' });
    const money = attachRupiahInput(fee);
    formDialog({
      title: existing ? 'Ubah fee collector' : 'Tambah collector', fields: [name, fee], submitLabel: 'Simpan', successMessage: 'Collector tersimpan.',
      intro: 'Hanya driver yang ditunjuk yang melihat menu Collect data outlet. Fee masuk ke saldo driver setelah data outlet disetujui.',
      onSubmit: async () => {
        const driverId = existing ? existing.id : picker.selected()?.value;
        if (!driverId) throw new ApiError('Pilih driver dari daftar.', 422, 'NOT_FOUND');
        if (money.parse() > 1_000_000) throw new ApiError('Fee maksimal Rp 1.000.000 per outlet.', 422, 'VALIDATION_ERROR');
        await put('admin/drivers/' + driverId + '/collector', { enabled: true, fee_amount: money.parse() });
        await loadCollectors();
      },
    });
  }

  async function loadCollectors(): Promise<void> {
    mount(collectorsHost, skeleton(2));
    try {
      const { data } = await get<Collector[]>('admin/collectors');
      mount(collectorsHost, data.length
        ? dataTable([{ label: 'Driver', title: true }, { label: 'Kode' }, { label: 'Fee per outlet', num: true }, { label: 'Menunggu', num: true }, { label: 'Disetujui', num: true }, { label: 'Ditolak', num: true }, { label: 'Aksi', action: true }],
          data.map((row) => [row.full_name, row.driver_code, rupiah(row.fee_amount), String(row.submitted), String(row.approved), String(row.rejected),
            canManage ? h('div', { class: 'ce-badges' },
              button('Ubah', { size: 'sm', onClick: () => openDesignate(row) }),
              button('Cabut', { size: 'sm', variant: 'danger', onClick: () => {
                void (async () => {
                  if (!(await confirmDialog('Cabut akses collector', row.full_name + ' tidak akan bisa mengirim data outlet lagi. Data yang sudah dikirim tetap diproses.', 'Cabut', true))) return;
                  await put('admin/drivers/' + row.id + '/collector', { enabled: false });
                  toast('Akses collector dicabut.', 'success');
                  await loadCollectors();
                })().catch((error: unknown) => toast(error instanceof Error ? error.message : 'Gagal mencabut akses.', 'error'));
              } })) : '—']))
        : emptyState('users', 'Belum ada collector', 'Tunjuk driver yang boleh mengumpulkan data outlet Food dan Shop.'));
    } catch (error) { mount(collectorsHost, errorState(error instanceof Error ? error.message : 'Daftar collector tidak dapat dimuat.', () => { void loadCollectors(); })); }
  }

  function review(row: Submission, decision: 'APPROVE' | 'REJECT'): void {
    if (decision === 'APPROVE') {
      void (async () => {
        if (!(await confirmDialog('Setujui data outlet', row.name + ' masuk ke data master outlet dan ' + row.full_name + ' mendapat fee ' + rupiah(row.fee_amount) + ' ke saldo.', 'Setujui'))) return;
        await post('admin/outlet-submissions/' + row.id + '/review', { decision });
        toast('Data outlet disetujui. Fee masuk saldo driver.', 'success');
        await loadSubmissions(false);
        await loadCollectors();
      })().catch((error: unknown) => toast(error instanceof Error ? error.message : 'Gagal menyetujui.', 'error'));
      return;
    }
    const note = field({ name: 'note', label: 'Alasan penolakan', required: true, multiline: true, maxlength: 300 });
    formDialog({ title: 'Tolak data outlet', fields: [note], submitLabel: 'Tolak', successMessage: 'Data outlet ditolak.', onSubmit: async () => {
      await post('admin/outlet-submissions/' + row.id + '/review', { decision, note: note.value() });
      await loadSubmissions(false);
      await loadCollectors();
    } });
  }

  function submissionCard(row: Submission): HTMLElement {
    const state = SUBMISSION_STATUS[row.status];
    return card(row.name, [
      h('div', { class: 'ce-badges' }, badge(state.label, state.tone), badge(FAMILY_LABEL[row.service_family], 'info'), badge('Fee ' + rupiah(row.fee_amount), 'neutral')),
      h('p', null, row.address, h('small', { class: 'ce-hint ce-block' }, [`Region ongkir: ${row.region_name}`, `WhatsApp outlet ${row.whatsapp_number ?? '—'}`, `WhatsApp pemilik ${row.owner_whatsapp ?? '—'}`, row.open_time && row.close_time ? `Buka ${row.open_time} – ${row.close_time} WIB` : ''].filter(Boolean).join(' · '))),
      h('p', null, h('a', { href: 'https://www.google.com/maps?q=' + row.latitude + ',' + row.longitude, target: '_blank', rel: 'noopener noreferrer' }, 'Lihat titik lokasi di peta'),
        h('small', { class: 'ce-hint ce-block' }, 'Dikirim ' + row.full_name + ' (' + row.driver_code + ') · ' + dateTime(row.submitted_at))),
      h('div', { class: 'ce-doc-grid' }, authImage(row.front_photo_file_id, 'Tampak depan ' + row.name), row.menu_photo_file_id ? authImage(row.menu_photo_file_id, 'Menu ' + row.name) : null),
      row.review_note ? h('p', { class: 'ce-muted' }, 'Catatan: ' + row.review_note) : null,
    ], { footer: row.status === 'SUBMITTED' && canReview ? h('div', { class: 'ce-badges' }, button('Setujui', { variant: 'primary', icon: 'check', onClick: () => review(row, 'APPROVE') }), button('Tolak', { variant: 'danger', onClick: () => review(row, 'REJECT') })) : '' });
  }

  async function loadSubmissions(append: boolean): Promise<void> {
    if (!append) { rows = []; mount(submissionsHost, skeleton(3)); }
    try {
      const { data, page } = await get<Submission[]>('admin/outlet-submissions?status=' + status + '&limit=' + pageSize(10) + (append && cursor ? '&cursor=' + encodeURIComponent(cursor) : ''));
      rows = append ? rows.concat(data) : data;
      mount(submissionsHost, rows.length ? rows.map(submissionCard) : emptyState('file', 'Tidak ada data', 'Belum ada data outlet dengan status ini.'));
      const info: PageInfo | null = page;
      cursor = info?.next_cursor ?? null;
      more.hidden = !info?.has_more || !cursor;
    } catch (error) { mount(submissionsHost, errorState(error instanceof Error ? error.message : 'Data outlet tidak dapat dimuat.', () => { void loadSubmissions(false); })); }
  }

  const tabs = h('div', { class: 'ce-tabs', role: 'group', 'aria-label': 'Status data outlet' }, STATUSES.map((item) =>
    h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(item.value === status), onClick: (event: MouseEvent) => {
      status = item.value;
      for (const node of Array.from(tabs.children)) node.setAttribute('aria-pressed', String(node === event.currentTarget));
      void loadSubmissions(false);
    } }, item.label)));

  mount(host, h('div', { class: 'ce-stack' },
    pageHead('Collector Data Outlet', 'Driver yang ditunjuk mengumpulkan data outlet Food dan Shop. Fee masuk saldo driver setelah data disetujui.', canManage ? button('Tambah collector', { variant: 'primary', icon: 'plus', onClick: () => openDesignate(null) }) : undefined),
    card('Collector', collectorsHost),
    card('Data outlet masuk', h('div', { class: 'ce-stack' }, tabs, submissionsHost, more))));
  void loadCollectors();
  void loadSubmissions(false);
}
