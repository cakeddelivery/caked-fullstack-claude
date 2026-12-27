import type { AppContext } from '../session.js';
import { get, post, patch } from '../ui/api.js';
import { badge, button, card, confirmDialog, countLabel, dataTable, emptyState, errorState, field, formDialog, keyValues, openDialog, hubHead, skeleton, tabCount, toast, withBusy, type Field, type Tone } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { authImage } from '../ui/files.js';
import { dateTime, rupiah } from '../ui/format.js';
import { createListLoader, type LoadMode } from '../ui/list-loader.js';
import { liveRefresh } from '../ui/realtime.js';
import type { HubSection } from './admin-hub.js';

type Placement = { id: string; name: string; description: string | null; price: number; duration_days: number; status: 'ACTIVE' | 'INACTIVE' };
type Submission = {
  id: string; placement_id: string; placement_name?: string; merchant_name?: string; price_amount: number; duration_days: number;
  status: 'SUBMITTED' | 'APPROVED' | 'REJECTED'; rejection_reason: string | null; starts_at: string | null; ends_at: string | null;
  banner_image_id: string; payment_proof_id: string; created_at: string;
};
const STATUS: Record<Submission['status'], { label: string; tone: Tone }> = { SUBMITTED: { label: 'Menunggu Verifikasi', tone: 'warning' }, APPROVED: { label: 'Disetujui', tone: 'success' }, REJECTED: { label: 'Ditolak', tone: 'danger' } };

/** Mengisi nilai awal; 'change' membuat pilihan berbentuk tombol ikut menandai nilai itu. */
const withValue = (item: Field, value: string): Field => { item.input.value = value; item.input.dispatchEvent(new Event('change')); return item; };
/** Add and edit forms open as a drawer so the list stays the main thing on the page. */
const drawerForm = (options: Parameters<typeof formDialog>[0]) => formDialog({ ...options, variant: 'drawer' });

function openPlacement(placement: Placement | null, onSaved: () => void): void {
  const name = field({ name: 'name', label: 'Nama Penempatan', required: true, maxlength: 120, value: placement?.name ?? '', capitalize: true, hint: 'Mis. "Banner Utama Beranda 7 Hari".' });
  const description = field({ name: 'description', label: 'Deskripsi (Opsional)', multiline: true, maxlength: 500, value: placement?.description ?? '' });
  const price = field({ name: 'price', label: 'Harga (Rp)', type: 'number', required: true, min: 0, value: String(placement?.price ?? '') });
  const duration = field({ name: 'duration_days', label: 'Durasi Tayang (Hari)', type: 'number', required: true, min: 1, value: String(placement?.duration_days ?? '') });
  const status = placement ? withValue(field({ name: 'status', label: 'Status', buttons: true, options: [{ value: 'ACTIVE', label: 'Aktif' }, { value: 'INACTIVE', label: 'Nonaktif' }] }), placement.status) : null;
  const fields = [name, description, price, duration, status].filter((item): item is Field => item !== null);
  drawerForm({
    title: placement ? 'Ubah Opsi Penempatan' : 'Tambah Opsi Penempatan', fields, submitLabel: 'Simpan', successMessage: 'Opsi Penempatan Disimpan.',
    onSubmit: async () => {
      const body = { name: name.value(), description: description.value() || undefined, price: Number(price.value()), duration_days: Number(duration.value()) };
      if (placement) await patch('admin/banner-placements/' + placement.id, { ...body, status: status?.value() });
      else await post('admin/banner-placements', body);
      onSaved();
    },
  });
}

async function renderPlacements(host: HTMLElement, canWrite: boolean): Promise<void> {
  const { data } = await get<Placement[]>('admin/banner-placements');
  const reload = () => { void renderPlacements(host, canWrite); };
  const add = canWrite ? button('Tambah Opsi Penempatan', { variant: 'primary', icon: 'plus', onClick: () => openPlacement(null, reload) }) : null;
  mount(host, hubHead('Pilihan Tempat Dan Durasi Banner Yang Bisa Diajukan Merchant.', add),
    data.length
      ? dataTable([{ label: 'Penempatan', title: true }, { label: 'Harga', num: true }, { label: 'Durasi' }, { label: 'Status' }, ...(canWrite ? [{ label: 'Aksi', action: true }] : [])],
        data.map((row) => [
          h('div', null, h('strong', null, row.name), row.description ? h('small', { class: 'ce-hint ce-block' }, row.description) : null),
          rupiah(row.price),
          row.duration_days + ' hari',
          badge(row.status === 'ACTIVE' ? 'Aktif' : 'Nonaktif', row.status === 'ACTIVE' ? 'success' : 'neutral'),
          ...(canWrite ? [button('Ubah', { size: 'sm', onClick: () => openPlacement(row, reload) })] : []),
        ]))
      : emptyState('star', 'Belum Ada Opsi Penempatan', 'Tambahkan Opsi Agar Merchant Bisa Mengajukan Banner.', add ?? undefined));
}

function openSubmission(row: Submission, canReview: boolean, onDecided: () => void): void {
  const reason = field({ name: 'reason', label: 'Alasan Penolakan', multiline: true, maxlength: 300, hint: 'Wajib Diisi Saat Menolak.', capitalize: true });
  const decide = (decision: 'APPROVE' | 'REJECT') => (_event: MouseEvent, target: HTMLButtonElement) => {
    reason.setError(null);
    if (decision === 'REJECT' && reason.value().trim().length < 3) { reason.setError('Tulis Alasan Penolakan (Minimal 3 Karakter).'); reason.input.focus(); return; }
    void (async () => {
      if (!(await confirmDialog(decision === 'APPROVE' ? 'Setujui Banner' : 'Tolak Banner', decision === 'APPROVE' ? 'Banner Akan Langsung Tayang Di Marketplace.' : 'Merchant Akan Diminta Mengunggah Ulang Bukti Transfer.', decision === 'APPROVE' ? 'Setujui' : 'Tolak', decision === 'REJECT'))) return;
      await withBusy(target, async () => {
        if (decision === 'APPROVE') await post('admin/banner-submissions/' + row.id + '/approve', {});
        else await post('admin/banner-submissions/' + row.id + '/reject', { reason: reason.value() });
        toast(decision === 'APPROVE' ? 'Banner Disetujui Dan Tayang.' : 'Pengajuan Ditolak.', 'success');
        dialog.close();
        onDecided();
      });
    })();
  };
  const status = STATUS[row.status];
  const dialog = openDialog({
    title: row.merchant_name ?? 'Pengajuan Banner', variant: 'drawer',
    body: h('div', { class: 'ce-stack' },
      h('div', { class: 'ce-badges' }, badge(status.label, status.tone)),
      keyValues([['Penempatan', row.placement_name ?? '—'], ['Harga', rupiah(row.price_amount)], ['Durasi', row.duration_days + ' hari'], ['Diajukan', dateTime(row.created_at)]]),
      card('Gambar Banner', authImage(row.banner_image_id, 'Gambar Banner')),
      card('Bukti Transfer', authImage(row.payment_proof_id, 'Bukti Transfer')),
      row.status !== 'SUBMITTED' ? card('Hasil', keyValues([['Status', status.label], ['Alasan', row.rejection_reason ?? '—']])) : null,
      row.status === 'SUBMITTED' && canReview ? card('Keputusan', h('div', { class: 'ce-form' }, reason.root, button('Setujui', { variant: 'primary', icon: 'check', onClick: decide('APPROVE') }), button('Tolak', { variant: 'danger', icon: 'cross', onClick: decide('REJECT') }))) : null),
  });
}

async function renderSubmissions(host: HTMLElement, canReview: boolean): Promise<void> {
  let status: Submission['status'] = 'SUBMITTED';
  const tabs = h('div', { class: 'ce-tabs ce-seg', role: 'group', 'aria-label': 'Filter Status Pengajuan' });
  const list = h('div', { class: 'ce-stack' });
  let counts: Record<string, number> = {};
  const drawTabs = () => mount(tabs, (['SUBMITTED', 'APPROVED', 'REJECTED'] as const).map((value) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(status === value), onClick: () => { status = value; drawTabs(); void load(); } }, countLabel(STATUS[value].label, tabCount(counts, value)))));
  const load: (mode?: LoadMode) => Promise<void> = createListLoader({
    read: async () => { const { data, page } = await get<Submission[]>('admin/banner-submissions?status=' + status); return { data, page }; },
    wait: () => { mount(list, skeleton(3)); },
    draw: ({ data, page }) => {
      if (page?.counts) { counts = page.counts; drawTabs(); }
      if (!data.length) { mount(list, emptyState('shield', 'Tidak Ada Pengajuan', status === 'SUBMITTED' ? 'Semua Pengajuan Sudah Diverifikasi.' : 'Belum Ada Data Pada Status Ini.')); return; }
      mount(list, dataTable(
        [{ label: 'Merchant', title: true }, { label: 'Penempatan' }, { label: 'Harga', num: true }, { label: 'Diajukan' }, { label: 'Aksi', action: true }],
        data.map((row) => [
          h('strong', null, row.merchant_name ?? '—'),
          row.placement_name ?? '—',
          rupiah(row.price_amount),
          dateTime(row.created_at),
          button(row.status === 'SUBMITTED' && canReview ? 'Tinjau' : 'Lihat', { variant: row.status === 'SUBMITTED' && canReview ? 'primary' : 'secondary', size: 'sm', icon: 'eye', onClick: () => openSubmission(row, canReview, () => { void load('page'); }) }),
        ]),
      ));
    },
    fail: (error) => { mount(list, errorState(error instanceof Error ? error.message : 'Data Tidak Dapat Dimuat.', () => { void load(); })); },
  });
  mount(host, hubHead('Banner Dari Merchant. Setujui Setelah Bukti Transfer Dicek.'), h('div', { class: 'ce-toolbar' }, tabs), list);
  drawTabs();
  void load();
  liveRefresh(list, ['review'], () => load('quiet'), 60_000);
}

/** Banner placement options and Merchant submissions, as sections of the Master Data hub. */
export function bannerSections(app: AppContext): HubSection[] {
  const canWrite = app.identity.permissions.includes('catalog.manage');
  return [
    ...(app.identity.permissions.includes('masterdata.manage') ? [{ id: 'banner-placements', label: 'Opsi Penempatan', heading: 'Opsi Penempatan Banner', group: 'Sistem & Tampilan', icon: 'camera', render: async (panel: HTMLElement) => { const body = h('div', { class: 'ce-stack' }); await renderPlacements(body, true); mount(panel, body); } } satisfies HubSection] : []),
    { id: 'banner-submissions', label: 'Pengajuan Merchant', heading: 'Pengajuan Banner', group: 'Sistem & Tampilan', icon: 'shop', render: async (panel) => { const body = h('div', { class: 'ce-stack' }); await renderSubmissions(body, canWrite); mount(panel, body); } },
  ];
}
