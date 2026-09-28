import type { AppContext } from '../session.js';
import { get, post, type PageInfo } from '../ui/api.js';
import { button, card, emptyState, errorState, field, skeleton, toast, withBusy } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { authImage, compressImage } from '../ui/files.js';
import { dateTime } from '../ui/format.js';
import { pageSize } from '../ui/paging.js';

type Announcement = { id: string; title: string; body: string; image_file_id: string | null; created_at: string };

/** One broadcast reaches every driver's Beranda at once (Owner decision: simple, not targeted by driver/wilayah).
 * Each driver's own read state lives on their side (driver/announcements) — this view only shows what was sent. */
export function renderAdminAnnouncements(host: HTMLElement, _app: AppContext): void {
  let cursor: string | null = null;
  const list = h('div', { class: 'ce-list' });
  const more = button('Muat berikutnya', { onClick: (_event, target) => { void withBusy(target, () => load(true)); } });
  more.hidden = true;

  async function load(append: boolean): Promise<void> {
    if (!append) mount(list, skeleton(3));
    try {
      const { data, page } = await get<Announcement[]>('admin/announcements?limit=' + pageSize(20) + (append && cursor ? '&cursor=' + encodeURIComponent(cursor) : ''));
      if (!append) mount(list);
      if (!data.length && !append) list.append(emptyState('bell', 'Belum ada informasi', 'Broadcast yang Anda kirim ke semua driver akan muncul di sini.'));
      for (const row of data) list.append(h('article', { class: 'ce-list-item' }, h('div', null, h('strong', null, row.title), h('p', null, row.body), row.image_file_id ? authImage(row.image_file_id, 'Gambar informasi') : null, h('small', null, dateTime(row.created_at)))));
      const info: PageInfo | null = page;
      cursor = info?.next_cursor ?? null;
      more.hidden = !info?.has_more || !cursor;
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Data tidak dapat dimuat.', () => { void load(false); })); }
  }

  const title = field({ name: 'title', label: 'Judul', required: true, maxlength: 120, capitalize: true });
  const body = field({ name: 'body', label: 'Isi informasi', required: true, multiline: true, maxlength: 2000, capitalize: true });
  let image = '';
  const preview = h('img', { class: 'ce-photo-preview', alt: 'Pratinjau gambar informasi', hidden: true });
  const imageInput = h('input', { type: 'file', accept: 'image/png,image/jpeg', id: 'announcement-image-input' });
  const imageField = h('div', { class: 'ce-field' }, h('label', { for: 'announcement-image-input' }, 'Gambar PNG (opsional)'), imageInput, preview, h('small', { class: 'ce-hint' }, 'Tampil di bawah teks saat driver membuka informasi.'));
  imageInput.addEventListener('change', () => {
    const file = imageInput.files?.[0];
    image = ''; preview.hidden = true;
    if (!file) return;
    void compressImage(file, 1280, 420_000).then((dataUrl) => { image = dataUrl; preview.src = dataUrl; preview.hidden = false; }, (error: unknown) => { imageInput.value = ''; toast(error instanceof Error ? error.message : 'Gambar tidak dapat diproses.', 'error'); });
  });
  const send = button('Kirim ke Semua Driver', { variant: 'primary', icon: 'bell', full: true, type: 'submit' });
  const form = h('form', { class: 'ce-form', novalidate: true }, title.root, body.root, imageField, send);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    title.setError(null); body.setError(null);
    if (!title.value()) { title.setError('Wajib diisi.'); return; }
    if (!body.value()) { body.setError('Wajib diisi.'); return; }
    void withBusy(send, async () => {
      await post('admin/announcements', { title: title.value(), body: body.value(), ...(image ? { image } : {}) });
      title.input.value = ''; body.input.value = ''; imageInput.value = ''; image = ''; preview.hidden = true;
      toast('Informasi terkirim ke semua driver.', 'success');
      cursor = null;
      await load(false);
    }, (error) => toast(error.message, 'error'));
  });

  mount(host, h('div', { class: 'ce-stack' },
    h('h1', { class: 'ce-page-title' }, 'Informasi Driver'),
    card('Kirim informasi baru', form),
    card('Riwayat terkirim', [list, more]),
  ));
  void load(false);
}
