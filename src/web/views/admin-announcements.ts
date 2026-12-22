import type { AppContext } from '../session.js';
import { get, post, type PageInfo } from '../ui/api.js';
import { button, dataTable, emptyState, errorState, field, openDialog, pageHead, skeleton, toast, withBusy } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { authImage, compressImage } from '../ui/files.js';
import { dateTime } from '../ui/format.js';
import { pageSize } from '../ui/paging.js';
import { pageParam, pager } from '../ui/pager.js';

type Announcement = { id: string; title: string; body: string; image_file_id: string | null; created_at: string };

/** One broadcast reaches every driver's Beranda at once (Owner decision: simple, not targeted by driver/wilayah).
 * Each driver's own read state lives on their side (driver/announcements) — this view only shows what was sent. */
export function renderAdminAnnouncements(host: HTMLElement, _app: AppContext): void {
  let rows: Announcement[] = [];
  const list = h('div', { class: 'ce-stack' });
  const more = pager('admin-announcements:1', () => { void load(true); });

  function openDetail(row: Announcement): void {
    openDialog({ title: row.title, variant: 'drawer', body: h('div', { class: 'ce-stack' }, h('p', null, row.body), row.image_file_id ? authImage(row.image_file_id, 'Gambar Informasi') : null, h('small', { class: 'ce-hint' }, 'Dikirim ' + dateTime(row.created_at))) });
  }

  async function load(append: boolean): Promise<void> {
    if (!append) { rows = []; mount(list, skeleton(3)); }
    try {
      const { data, page } = await get<Announcement[]>('admin/announcements?limit=' + pageSize(20) + pageParam(more.page()));
      rows = data;
      if (!rows.length) {
        mount(list, emptyState('bell', 'Belum Ada Informasi', 'Broadcast Yang Anda Kirim Ke Semua Driver Akan Muncul Di Sini.', button('Kirim Informasi', { variant: 'primary', icon: 'plus', onClick: openForm })));
      } else {
        mount(list, dataTable([{ label: 'Judul', title: true }, { label: 'Dikirim' }, { label: 'Gambar' }, { label: 'Aksi', action: true }],
          rows.map((row) => [
            h('strong', null, row.title),
            dateTime(row.created_at),
            row.image_file_id ? 'Ada' : '—',
            button('Lihat', { size: 'sm', icon: 'eye', onClick: () => openDetail(row) }),
          ])));
      }
      const info: PageInfo | null = page;
      more.set({ has_more: Boolean(info?.has_more), total: info?.total, limit: info?.limit ?? 20 });
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Data Tidak Dapat Dimuat.', () => { void load(false); })); }
  }

  /** The send form opens in a drawer, so the page itself shows only what was already sent. */
  function openForm(): void {
    const title = field({ name: 'title', label: 'Judul', required: true, maxlength: 120, capitalize: true });
    const body = field({ name: 'body', label: 'Isi Informasi', required: true, multiline: true, maxlength: 2000, capitalize: true });
    let image = '';
    const preview = h('img', { class: 'ce-photo-preview', alt: 'Pratinjau Gambar Informasi', hidden: true });
    const imageInput = h('input', { type: 'file', accept: 'image/png,image/jpeg', id: 'announcement-image-input' });
    const imageField = h('div', { class: 'ce-field' }, h('label', { for: 'announcement-image-input' }, 'Gambar PNG (Opsional)'), imageInput, preview, h('small', { class: 'ce-hint ce-desc-hide' }, 'Tampil Di Bawah Teks Saat Driver Membuka Informasi.'));
    imageInput.addEventListener('change', () => {
      const file = imageInput.files?.[0];
      image = ''; preview.hidden = true;
      if (!file) return;
      void compressImage(file, 1280, 420_000).then((dataUrl) => { image = dataUrl; preview.src = dataUrl; preview.hidden = false; }, (error: unknown) => { imageInput.value = ''; toast(error instanceof Error ? error.message : 'Gambar Tidak Dapat Diproses.', 'error'); });
    });
    const send = button('Kirim Ke Semua Driver', { variant: 'primary', icon: 'bell', type: 'submit' });
    const form = h('form', { class: 'ce-form', novalidate: true }, title.root, body.root, imageField, h('div', { class: 'ce-dialog-foot' }, send));
    const dialog = openDialog({ title: 'Kirim Informasi Baru', variant: 'drawer', body: form });
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      title.setError(null); body.setError(null);
      if (!title.value()) { title.setError('Wajib Diisi.'); return; }
      if (!body.value()) { body.setError('Wajib Diisi.'); return; }
      void withBusy(send, async () => {
        await post('admin/announcements', { title: title.value(), body: body.value(), ...(image ? { image } : {}) });
        toast('Informasi Terkirim Ke Semua Driver.', 'success');
        dialog.close();
        await load(false);
      }, (error) => toast(error.message, 'error'));
    });
    title.input.focus();
  }

  mount(host, pageHead('Informasi Driver', 'Broadcast Ke Beranda Semua Driver.', button('Kirim Informasi', { variant: 'primary', icon: 'plus', onClick: openForm })), list, more.root);
  void load(false);
}
