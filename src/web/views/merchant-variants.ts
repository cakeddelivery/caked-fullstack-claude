import { del, get, getObjectUrl, post, put } from '../ui/api.js';
import { button, emptyState, errorState, field, openDialog, skeleton, toast, withBusy, type Field } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { numberStepper } from '../ui/number-stepper.js';
import { compressImage } from '../ui/files.js';

type Product = { id: string; name: string };
type Sku = { key: string; label: string; price: number; status: 'ACTIVE' | 'INACTIVE' };
type VariantsView = { groups: { name: string; options: string[] }[]; skus: Sku[] };
type PhotoRow = { id: string; sort_order: number };

const MAX_GROUPS = 3;
const MAX_PHOTOS = 9;
const MAX_COMBINATIONS = 200;

/** Cartesian product, option names in group order (must match the server's key format). */
function combos(groups: string[][]): string[][] {
  return groups.reduce<string[][]>((acc, options) => acc.flatMap((prefix) => options.map((option) => [...prefix, option])), [[]]);
}

/**
 * Variasi & harga (Owner decision, 5 Okt 2026): up to three groups (e.g. VARIAN, LEVEL, SERIES). Every combination gets its own
 * price, and an unsold one is set to Nonaktif (or Habis) instead of being left out. Saving sends the whole matrix at once.
 */
export function openVariantsDialog(product: Product, onSaved: () => void): void {
  const body = h('div', { class: 'ce-stack' }, skeleton(3));
  openDialog({ title: 'Variasi & Harga · ' + product.name, body, variant: 'drawer' });
  mountVariantsEditor(body, product, onSaved);
}

/** The SKU table, mounted into any host: the product form shows it as a section (Owner, 6 Okt 2026). */
export function mountVariantsEditor(body: HTMLElement, product: Product, onSaved: () => void): void {
  const prices = new Map<string, number>();
  const statuses = new Map<string, 'ACTIVE' | 'INACTIVE'>();

  const load = () => {
    void get<VariantsView>('merchant/products/' + product.id + '/variants').then(({ data }) => {
      for (const sku of data.skus) { prices.set(sku.key, sku.price); statuses.set(sku.key, sku.status); }
      renderEditor(data.groups);
    }, (error: unknown) => mount(body, errorState(error instanceof Error ? error.message : 'Variasi Belum Dapat Dimuat.', load)));
  };

  function renderEditor(existing: { name: string; options: string[] }[]): void {
    const groupFields: { name: Field; options: Field }[] = [];
    const seed = existing.length ? existing : [{ name: 'VARIAN', options: [] }];
    const groupsHost = h('div', { class: 'ce-stack' });
    const matrixHost = h('div', { class: 'ce-stack' });
    const addGroup = button('+ Tambah Grup Variasi', { variant: 'ghost', full: true, onClick: () => { if (groupFields.length >= MAX_GROUPS) { toast('Maksimal ' + MAX_GROUPS + ' Grup Variasi.', 'info'); return; } addRow({ name: '', options: [] }); buildMatrix(); } });

    const addRow = (group: { name: string; options: string[] }) => {
      const name = field({ name: 'group_name', label: 'Nama Grup', maxlength: 40, capitalize: true, value: group.name });
      const options = field({ name: 'group_options', label: 'Opsi (Pisahkan Dengan Koma)', maxlength: 600, value: group.options.join(', '), hint: 'Contoh: Original, Keju, Coklat' });
      groupFields.push({ name, options });
      const remove = button('Hapus Grup', { variant: 'ghost', size: 'sm', icon: 'cross', onClick: () => {
        const index = groupFields.findIndex((row) => row.name === name);
        if (index >= 0) groupFields.splice(index, 1);
        groupsHost.replaceChildren(...groupFields.map((row) => row.name.root));
        buildMatrix();
      } });
      groupsHost.append(h('div', { class: 'ce-card' }, name.root, options.root, remove));
      options.input.addEventListener('change', buildMatrix);
      name.input.addEventListener('change', buildMatrix);
    };
    seed.forEach((group) => addRow(group));

    /** The matrix shows every combination with its own price and status. Rebuilt whenever the groups change. */
    function buildMatrix(): void {
      const parsed = groupFields.map((row) => ({ name: row.name.value().trim(), options: row.options.value().split(',').map((option) => option.trim()).filter(Boolean) }))
        .filter((row) => row.name || row.options.length);
      const valid = parsed.filter((row) => row.name && row.options.length);
      if (!valid.length) { mount(matrixHost, h('p', { class: 'ce-muted ce-keep' }, 'Isi Nama Grup Dan Opsinya Untuk Membuat Kombinasi.')); return; }
      const names = valid.map((row) => row.options);
      const count = names.reduce((total, options) => total * options.length, 1);
      if (count > MAX_COMBINATIONS) { mount(matrixHost, h('p', { class: 'ce-inline-notice ce-inline-notice-danger' }, 'Kombinasinya ' + count + ', Terlalu Banyak (Maksimal ' + MAX_COMBINATIONS + '). Kurangi Opsi.')); return; }
      const rows = combos(names);
      mount(matrixHost, h('div', { class: 'ce-stack' },
        h('p', { class: 'ce-muted ce-keep' }, rows.length + ' Kombinasi. Isi Harga Setiap Kombinasi. Yang Tidak Dijual Cukup Diset Nonaktif.'),
        rows.map((combo) => {
          const key = combo.join('|');
          const price = h('input', { type: 'number', inputmode: 'numeric', min: '0', step: '500', 'aria-label': 'Harga ' + combo.join(' · '), class: 'ce-tab-input' }) as HTMLInputElement;
          price.value = prices.has(key) ? String(prices.get(key)) : '';
          price.addEventListener('input', () => prices.set(key, Number(price.value) || 0));
          const status = statuses.get(key) ?? 'ACTIVE';
          const toggle = button(status === 'ACTIVE' ? 'Dijual' : 'Nonaktif', { size: 'sm', variant: status === 'ACTIVE' ? 'secondary' : 'ghost', onClick: (_event, target) => {
            const next = statuses.get(key) === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
            statuses.set(key, next);
            target.textContent = next === 'ACTIVE' ? 'Dijual' : 'Nonaktif';
            target.classList.toggle('ce-btn-secondary', next === 'ACTIVE');
            target.classList.toggle('ce-btn-ghost', next !== 'ACTIVE');
          } });
          return h('article', { class: 'ce-list-item ce-variant-row' }, h('div', null, h('strong', null, combo.join(' · '))), h('div', { class: 'ce-row' }, numberStepper(price, { money: true }), toggle));
        }),
        button('Simpan Variasi & Harga', { variant: 'primary', full: true, icon: 'check', onClick: (_event, target) => save(valid, rows, target) }),
      ));
    }

    function save(valid: { name: string; options: string[] }[], rows: string[][], target: HTMLButtonElement): void {
      const missing = rows.filter((combo) => !(prices.get(combo.join('|')) !== undefined && Number.isFinite(prices.get(combo.join('|'))))).map((combo) => combo.join(' · '));
      if (missing.length) { toast('Harga Belum Diisi Untuk ' + missing.length + ' Kombinasi, Misalnya ' + missing[0] + '.', 'error'); return; }
      const skus = rows.map((combo) => ({ key: combo.join('|'), price: prices.get(combo.join('|')) ?? 0, status: statuses.get(combo.join('|')) ?? 'ACTIVE' }));
      void withBusy(target, async () => {
        try {
          await put('merchant/products/' + product.id + '/variants', { groups: valid.map((row) => ({ name: row.name, options: row.options })), skus });
          toast('Variasi Dan Harga Disimpan.', 'success');
          onSaved();
        } catch (error) {
          toast(error instanceof Error ? error.message : 'Variasi Belum Tersimpan.', 'error');
        }
      });
    }

    mount(body, h('div', { class: 'ce-stack' },
      h('p', { class: 'ce-muted ce-desc-hide' }, 'Maksimal ' + MAX_GROUPS + ' Grup Variasi. Nama Dan Opsi Dipakai Untuk Membuat Kombinasi.'),
      groupsHost, addGroup, matrixHost));
    buildMatrix();
  }

  load();
}

/** A product photo in the portal: loaded with the session, since the file route needs a login. */
function tileImage(productId: string, photoId: string): HTMLImageElement {
  const img = h('img', { alt: '', class: 'ce-photo-img' }) as HTMLImageElement;
  void getObjectUrl('merchant/products/' + productId + '/photos/' + photoId + '/file').then((url) => { img.src = url; }, () => undefined);
  return img;
}

/** Foto produk (Owner decision, 5 Okt 2026): up to nine photos; the first one is the main photo. */
export function openPhotosDialog(product: Product, onChanged: () => void): void {
  openDialog({ title: 'Foto · ' + product.name, body: photosEditor(product, onChanged), variant: 'drawer' });
}

/** Photo grid and upload, mounted into any host: the product form shows it as a section (Owner, 6 Okt 2026). */
export function photosEditor(product: Product, onChanged: () => void): HTMLElement {
  const grid = h('div', { class: 'ce-photo-grid' }, skeleton(2));
  const status = h('small', { class: 'ce-hint', role: 'status' }, '');
  const pick = h('input', { type: 'file', accept: 'image/jpeg,image/png', hidden: true }) as HTMLInputElement;
  const addButton = button('Tambah Foto', { variant: 'primary', icon: 'upload', full: true, onClick: () => pick.click() });
  const container = h('div', { class: 'ce-stack' }, grid, status, pick, addButton);

  const load = () => {
    void get<PhotoRow[]>('merchant/products/' + product.id + '/photos').then(({ data }) => paint(data), () => paint([]));
  };

  function paint(photos: PhotoRow[]): void {
    status.textContent = photos.length + ' dari ' + MAX_PHOTOS + ' foto' + (photos.length ? '. Foto pertama jadi foto utama.' : '.');
    addButton.toggleAttribute('disabled', photos.length >= MAX_PHOTOS);
    if (!photos.length) { mount(grid, emptyState('package', 'Belum Ada Foto', 'Tambahkan Foto Produk Supaya Lebih Menarik Di Marketplace.')); return; }
    mount(grid, photos.map((photo, index) => h('figure', { class: 'ce-photo-tile' },
      h('span', { class: 'ce-photo-index' }, index === 0 ? 'Utama' : String(index + 1)),
      tileImage(product.id, photo.id),
      button('', { variant: 'ghost', size: 'sm', icon: 'cross', label: 'Hapus Foto', onClick: () => {
        void del('merchant/products/' + product.id + '/photos/' + photo.id).then(() => { load(); onChanged(); }, (error: unknown) => toast(error instanceof Error ? error.message : 'Foto Belum Dihapus.', 'error'));
      } }))));
  }

  pick.addEventListener('change', () => {
    const file = pick.files?.[0];
    pick.value = '';
    if (!file) return;
    void compressImage(file, 1280, 420_000).then((dataUrl) => {
      void post('merchant/products/' + product.id + '/photos', { photo: dataUrl }).then(() => { load(); onChanged(); }, (error: unknown) => toast(error instanceof Error ? error.message : 'Foto Belum Tersimpan.', 'error'));
    }, (error: unknown) => toast(error instanceof Error ? error.message : 'Foto Tidak Dapat Diproses.', 'error'));
  });
  load();
  return container;
}
