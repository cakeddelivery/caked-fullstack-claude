import type { AppContext } from '../session.js';
import { ApiError, get, post } from '../ui/api.js';
import { badge, button, card, emptyState, errorState, field, openDialog, skeleton, toast, withBusy, type Tone } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { compressImage } from '../ui/files.js';
import { dateTime, rupiah } from '../ui/format.js';

type Placement = { id: string; name: string; description: string | null; price: number; duration_days: number };
type Submission = {
  id: string; placement_id: string; placement_name?: string; price_amount: number; duration_days: number; status: 'SUBMITTED' | 'APPROVED' | 'REJECTED';
  rejection_reason: string | null; starts_at: string | null; ends_at: string | null; created_at: string;
};
type Branding = { company_phone: string | null };
const STATUS: Record<Submission['status'], { label: string; tone: Tone }> = { SUBMITTED: { label: 'Menunggu Verifikasi', tone: 'warning' }, APPROVED: { label: 'Aktif', tone: 'success' }, REJECTED: { label: 'Ditolak', tone: 'danger' } };

function photoPicker(label: string): { root: HTMLElement; value: () => string } {
  let data = '';
  const input = h('input', { type: 'file', accept: 'image/jpeg,image/png', 'aria-label': label });
  const preview = h('img', { class: 'ce-photo-preview', alt: 'Pratinjau ' + label, hidden: true });
  input.addEventListener('change', () => {
    const file = input.files?.[0]; data = ''; preview.hidden = true;
    if (!file) return;
    void compressImage(file, 1280, 420_000).then((dataUrl) => { data = dataUrl; preview.src = dataUrl; preview.hidden = false; }, (error: unknown) => { input.value = ''; toast(error instanceof Error ? error.message : 'Foto Tidak Dapat Diproses.', 'error'); });
  });
  return { root: h('div', { class: 'ce-field' }, h('label', null, label), input, preview), value: () => data };
}

function waLink(companyPhone: string | null, placementName: string, priceAmount: number, submissionId: string): string | null {
  if (!companyPhone) return null;
  const number = companyPhone.replace(/\D/g, '');
  const text = 'Halo Admin Cak Ed, saya sudah transfer untuk banner iklan "' + placementName + '" (' + rupiah(priceAmount) + '). Kode Pengajuan: ' + submissionId.slice(0, 8) + '. Mohon diverifikasi. Terima kasih.';
  return 'https://wa.me/' + number + '?text=' + encodeURIComponent(text);
}

function openSubmitDialog(placements: Placement[], companyPhone: string | null, onSaved: () => void): void {
  if (!placements.length) { toast('Belum Ada Opsi Penempatan Banner Yang Tersedia. Hubungi Admin.', 'error'); return; }
  const placement = field({ name: 'placement_id', label: 'Pilih Penempatan', required: true, options: placements.map((item) => ({ value: item.id, label: item.name + ' — ' + rupiah(item.price) + ' / ' + item.duration_days + ' hari' })) });
  const banner = photoPicker('Gambar Banner');
  const proof = photoPicker('Bukti Transfer Pembayaran');
  const submit = button('Kirim Pengajuan', { variant: 'primary', icon: 'check', full: true });
  const dialog = openDialog({
    title: 'Ajukan Banner Iklan', variant: 'sheet',
    body: [
      h('p', { class: 'ce-muted ce-desc-hide' }, 'Pilih Penempatan, Transfer Sesuai Nominal Ke Rekening Cak Ed, Lalu Unggah Bukti Transfer Di Sini. Admin Memverifikasi Secara Manual Setelah Anda Konfirmasi Via WhatsApp.'),
      placement.root, banner.root, proof.root,
    ],
    footer: submit,
  });
  submit.addEventListener('click', () => {
    void withBusy(submit, async () => {
      if (!banner.value()) { toast('Unggah Gambar Banner Terlebih Dahulu.', 'error'); return; }
      if (!proof.value()) { toast('Unggah Bukti Transfer Terlebih Dahulu.', 'error'); return; }
      const { data } = await post<Submission>('merchant/banner-submissions', { placement_id: placement.value(), banner_image: banner.value(), payment_proof: proof.value() });
      dialog.close();
      toast('Pengajuan Terkirim. Konfirmasi Via WhatsApp Untuk Mempercepat Verifikasi.', 'success');
      const link = waLink(companyPhone, data.placement_name ?? placements.find((item) => item.id === data.placement_id)?.name ?? 'Banner', data.price_amount, data.id);
      if (link) window.open(link, '_blank', 'noreferrer');
      onSaved();
    });
  });
}

function openResubmitDialog(submission: Submission, onSaved: () => void): void {
  const proof = photoPicker('Bukti Transfer Baru');
  const submit = button('Kirim Ulang', { variant: 'primary', icon: 'check', full: true });
  const dialog = openDialog({
    title: 'Unggah Ulang Bukti Transfer', variant: 'sheet',
    body: [h('p', { class: 'ce-muted ce-keep' }, 'Alasan Ditolak: ' + (submission.rejection_reason ?? '—')), proof.root],
    footer: submit,
  });
  submit.addEventListener('click', () => {
    void withBusy(submit, async () => {
      if (!proof.value()) { toast('Unggah Bukti Transfer Terlebih Dahulu.', 'error'); return; }
      await post('merchant/banner-submissions/' + submission.id + '/resubmit-proof', { payment_proof: proof.value() });
      dialog.close();
      toast('Bukti Transfer Terkirim Ulang. Menunggu Verifikasi Admin.', 'success');
      onSaved();
    });
  });
}

export function renderMerchantBanners(host: HTMLElement, _app: AppContext): void {
  mount(host, h('div', { class: 'ce-stack' }, skeleton(3)));
  void load();

  async function load(): Promise<void> {
    try {
      const [{ data: placements }, { data: submissions }, { data: branding }] = await Promise.all([
        get<Placement[]>('merchant/banner-placements'), get<Submission[]>('merchant/banner-submissions'), get<Branding>('public/branding'),
      ]);
      const list = h('div', { class: 'ce-list' },
        submissions.length ? submissions.map((row) => {
          const status = STATUS[row.status];
          return h('article', { class: 'ce-list-item' },
            h('div', null, h('strong', null, row.placement_name ?? 'Banner'), h('small', null, rupiah(row.price_amount) + ' · ' + row.duration_days + ' hari'), h('small', null, dateTime(row.created_at))),
            h('div', { class: 'ce-row' }, badge(status.label, status.tone), row.status === 'REJECTED' ? button('Unggah Ulang', { size: 'sm', icon: 'upload', onClick: () => openResubmitDialog(row, load) }) : null));
        }) : emptyState('star', 'Belum Ada Pengajuan Banner', 'Tampilkan Tokomu Di Halaman Depan Marketplace Lewat Banner Berbayar.'));
      mount(host, h('div', { class: 'ce-stack' },
        h('h1', { class: 'ce-page-title' }, 'Banner Iklan'),
        card('Cara Kerja', h('p', { class: 'ce-muted ce-desc-hide' }, 'Pilih Penempatan, Transfer Sesuai Nominal, Unggah Bukti Transfer, Lalu Konfirmasi Via WhatsApp. Banner Tayang Otomatis Setelah Admin Memverifikasi Pembayaran.'), { className: 'ce-desc-hide' }),
        button('Ajukan Banner Baru', { variant: 'primary', icon: 'plus', full: true, onClick: () => openSubmitDialog(placements, branding.company_phone, load) }),
        list,
      ));
    } catch (error) {
      if (error instanceof ApiError && error.code === 'FORBIDDEN') { mount(host, emptyState('shield', 'Lengkapi Profil Dulu', 'Buat Profil Usaha Di Menu Profil Sebelum Mengajukan Banner.')); return; }
      mount(host, errorState(error instanceof Error ? error.message : 'Data Tidak Dapat Dimuat.', load));
    }
  }
}
