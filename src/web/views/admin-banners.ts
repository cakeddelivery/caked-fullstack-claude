import type { AppContext } from '../session.js';
import { get, post, patch } from '../ui/api.js';
import { badge, button, card, confirmDialog, emptyState, errorState, field, formDialog, keyValues, openDialog, skeleton, toast, withBusy, type Field, type Tone } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { authImage } from '../ui/files.js';
import { dateTime, rupiah } from '../ui/format.js';

type Placement = { id: string; name: string; description: string | null; price: number; duration_days: number; status: 'ACTIVE' | 'INACTIVE' };
type Submission = {
  id: string; placement_id: string; placement_name?: string; merchant_name?: string; price_amount: number; duration_days: number;
  status: 'SUBMITTED' | 'APPROVED' | 'REJECTED'; rejection_reason: string | null; starts_at: string | null; ends_at: string | null;
  banner_image_id: string; payment_proof_id: string; created_at: string;
};
const TABS = [{ id: 'placements', label: 'Opsi Penempatan' }, { id: 'submissions', label: 'Pengajuan' }] as const;
const STATUS: Record<Submission['status'], { label: string; tone: Tone }> = { SUBMITTED: { label: 'Menunggu verifikasi', tone: 'warning' }, APPROVED: { label: 'Disetujui', tone: 'success' }, REJECTED: { label: 'Ditolak', tone: 'danger' } };

const withValue = (item: Field, value: string): Field => { item.input.value = value; return item; };

function openPlacement(placement: Placement | null, onSaved: () => void): void {
  const name = field({ name: 'name', label: 'Nama penempatan', required: true, maxlength: 120, value: placement?.name ?? '', capitalize: true, hint: 'Mis. "Banner Utama Beranda 7 Hari".' });
  const description = field({ name: 'description', label: 'Deskripsi (opsional)', multiline: true, maxlength: 500, value: placement?.description ?? '' });
  const price = field({ name: 'price', label: 'Harga (Rp)', type: 'number', required: true, min: 0, value: String(placement?.price ?? '') });
  const duration = field({ name: 'duration_days', label: 'Durasi tayang (hari)', type: 'number', required: true, min: 1, value: String(placement?.duration_days ?? '') });
  const status = placement ? withValue(field({ name: 'status', label: 'Status', buttons: true, options: [{ value: 'ACTIVE', label: 'Aktif' }, { value: 'INACTIVE', label: 'Nonaktif' }] }), placement.status) : null;
  const fields = [name, description, price, duration, status].filter((item): item is Field => item !== null);
  formDialog({
    title: placement ? 'Ubah opsi penempatan' : 'Tambah opsi penempatan', fields, submitLabel: 'Simpan', successMessage: 'Opsi penempatan disimpan.',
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
  mount(host, h('div', { class: 'ce-stack' },
    canWrite ? button('Tambah opsi penempatan', { variant: 'primary', icon: 'plus', full: true, onClick: () => openPlacement(null, reload) }) : null,
    data.length ? h('div', { class: 'ce-list' }, data.map((row) => h('article', { class: 'ce-list-item' },
      h('div', null, h('strong', null, row.name), h('small', null, rupiah(row.price) + ' / ' + row.duration_days + ' hari'), row.description ? h('small', null, row.description) : null),
      h('div', { class: 'ce-row' }, badge(row.status === 'ACTIVE' ? 'Aktif' : 'Nonaktif', row.status === 'ACTIVE' ? 'success' : 'neutral'),
        canWrite ? button('Ubah', { size: 'sm', icon: 'sliders', onClick: () => openPlacement(row, reload) }) : null))))
      : emptyState('star', 'Belum ada opsi penempatan', 'Tambahkan opsi agar Merchant bisa mengajukan banner.')));
}

function openSubmission(row: Submission, canReview: boolean, onDecided: () => void): void {
  const reason = field({ name: 'reason', label: 'Alasan penolakan', multiline: true, maxlength: 300, hint: 'Wajib diisi saat menolak.', capitalize: true });
  const decide = (decision: 'APPROVE' | 'REJECT') => (_event: MouseEvent, target: HTMLButtonElement) => {
    reason.setError(null);
    if (decision === 'REJECT' && reason.value().trim().length < 3) { reason.setError('Tulis alasan penolakan (minimal 3 karakter).'); reason.input.focus(); return; }
    void (async () => {
      if (!(await confirmDialog(decision === 'APPROVE' ? 'Setujui banner' : 'Tolak banner', decision === 'APPROVE' ? 'Banner akan langsung tayang di Marketplace.' : 'Merchant akan diminta mengunggah ulang bukti transfer.', decision === 'APPROVE' ? 'Setujui' : 'Tolak', decision === 'REJECT'))) return;
      await withBusy(target, async () => {
        if (decision === 'APPROVE') await post('admin/banner-submissions/' + row.id + '/approve', {});
        else await post('admin/banner-submissions/' + row.id + '/reject', { reason: reason.value() });
        toast(decision === 'APPROVE' ? 'Banner disetujui dan tayang.' : 'Pengajuan ditolak.', 'success');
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
      card('Gambar banner', authImage(row.banner_image_id, 'Gambar banner')),
      card('Bukti transfer', authImage(row.payment_proof_id, 'Bukti transfer')),
      row.status !== 'SUBMITTED' ? card('Hasil', keyValues([['Status', status.label], ['Alasan', row.rejection_reason ?? '—']])) : null,
      row.status === 'SUBMITTED' && canReview ? card('Keputusan', h('div', { class: 'ce-form' }, reason.root, button('Setujui', { variant: 'primary', icon: 'check', full: true, onClick: decide('APPROVE') }), button('Tolak', { variant: 'danger', icon: 'cross', full: true, onClick: decide('REJECT') }))) : null),
  });
}

async function renderSubmissions(host: HTMLElement, canReview: boolean): Promise<void> {
  let status: Submission['status'] = 'SUBMITTED';
  const tabs = h('div', { class: 'ce-tabs', role: 'group', 'aria-label': 'Filter status pengajuan' });
  const list = h('div', { class: 'ce-list' });
  const drawTabs = () => mount(tabs, (['SUBMITTED', 'APPROVED', 'REJECTED'] as const).map((value) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(status === value), onClick: () => { status = value; drawTabs(); void load(); } }, STATUS[value].label)));
  async function load(): Promise<void> {
    mount(list, skeleton(3));
    const { data } = await get<Submission[]>('admin/banner-submissions?status=' + status);
    mount(list);
    if (!data.length) { list.append(emptyState('shield', 'Tidak ada pengajuan', status === 'SUBMITTED' ? 'Semua pengajuan sudah diverifikasi.' : 'Belum ada data pada status ini.')); return; }
    for (const row of data) {
      list.append(h('article', { class: 'ce-list-item' },
        h('div', null, h('strong', null, row.merchant_name ?? '—'), h('small', null, (row.placement_name ?? '—') + ' · ' + rupiah(row.price_amount)), h('small', null, dateTime(row.created_at))),
        button(row.status === 'SUBMITTED' && canReview ? 'Tinjau' : 'Lihat', { variant: row.status === 'SUBMITTED' ? 'primary' : 'secondary', size: 'sm', icon: 'eye', onClick: () => openSubmission(row, canReview, () => { void load(); }) })));
    }
  }
  mount(host, h('div', { class: 'ce-stack' }, tabs, list));
  drawTabs();
  void load();
}

export async function renderAdminBanners(host: HTMLElement, app: AppContext): Promise<void> {
  const canWrite = app.identity.permissions.includes('catalog.manage');
  const tabsHost = h('div', { class: 'ce-tabs', role: 'tablist', 'aria-label': 'Bagian Banner Iklan' });
  const body = h('div', { class: 'ce-stack' });
  let active: (typeof TABS)[number]['id'] = 'placements';
  const drawTabs = () => mount(tabsHost, TABS.map((tab) => h('button', { type: 'button', class: 'ce-tab', role: 'tab', 'aria-selected': String(tab.id === active), onClick: () => { active = tab.id; drawTabs(); void show(); } }, tab.label)));
  async function show(): Promise<void> {
    mount(body, skeleton(3));
    try {
      if (active === 'placements') await renderPlacements(body, canWrite);
      else await renderSubmissions(body, canWrite);
    } catch (error) { mount(body, errorState(error instanceof Error ? error.message : 'Data tidak dapat dimuat.', show)); }
  }
  mount(host, h('div', { class: 'ce-stack' }, h('h1', { class: 'ce-page-title' }, 'Banner Iklan Marketplace'), tabsHost, body));
  drawTabs();
  await show();
}
