import type { AppContext } from '../session.js';
import { ApiError, del, get, getObjectUrl, patch, post } from '../ui/api.js';
import { badge, button, card, emptyState, errorState, field, formDialog, openDialog, skeleton, toast, withBusy, type Field } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { rupiah } from '../ui/format.js';
import { photoPicker } from './merchant-profile.js';
import { mountVariantsEditor, photosEditor } from './merchant-variants.js';

type Branch = { id: string; name: string };
type Product = { id: string; branch_id: string; name: string; category: string | null; price: number; description: string | null; status: 'ACTIVE' | 'INACTIVE'; sort_order: number; first_photo_id?: string | null; length_cm?: number | null; width_cm?: number | null; height_cm?: number | null; weight_gram?: number | null };
type Choice = { id: string; name: string; price_delta: number; status: 'ACTIVE' | 'INACTIVE'; sort_order: number };
type Group = { id: string; product_id: string; name: string; selection_type: 'SINGLE' | 'MULTIPLE'; required: boolean; choices: Choice[] };

/** Mengisi nilai awal; 'change' membuat pilihan berbentuk tombol ikut menandai nilai itu. */
const withValue = (item: Field, value: string): Field => { item.input.value = value; item.input.dispatchEvent(new Event('change')); return item; };
const optional = (value: string): string | undefined => (value ? value : undefined);

// Cabang itu opsional (kebanyakan Merchant cuma satu lokasi, dibuatkan otomatis saat profil dibuat) — jadi
// pemilihan cabang di form produk cuma ditampilkan kalau memang ada lebih dari satu, supaya kasus umum (satu
// lokasi) tidak perlu mikirin konsep cabang sama sekali.
/** One form for adding and editing (Owner, 6 Okt 2026): photos first, then the details, then Variasi and Pilihan tambahan.
 * A new product shows the same sections; they fill in once it is saved, and the form reopens as an edit. */
function openProduct(branches: Branch[], product: Product | null, onSaved: () => void, isShop = false): void {
  const showBranchField = !product && branches.length > 1;
  const branch = showBranchField ? withValue(field({ name: 'branch_id', label: 'Cabang', required: true, options: branches.map((item) => ({ value: item.id, label: item.name })) }), branches[0]?.id ?? '') : null;
  const name = field({ name: 'name', label: 'Nama Produk', required: true, maxlength: 160, value: product?.name ?? '', capitalize: true });
  const category = field({ name: 'category', label: 'Kategori', maxlength: 80, value: product?.category ?? '', capitalize: true });
  const price = field({ name: 'price', label: 'Harga (Rp)', type: 'number', required: true, inputmode: 'numeric', min: 0, value: product ? String(product.price) : '' });
  const description = field({ name: 'description', label: 'Deskripsi', multiline: true, maxlength: 1000, value: product?.description ?? '', capitalize: true });
  const status = product ? withValue(field({ name: 'status', label: 'Status', buttons: true, options: [{ value: 'ACTIVE', label: 'Aktif' }, { value: 'INACTIVE', label: 'Nonaktif' }] }), product.status) : null;
  // Shop saja: ukuran dan berat barang, supaya Driver tinggal ambil dan antar tanpa Validasi Barang (Cak Ed, 1 Des 2026).
  const sizeField = (key: string, label: string, value: number | null | undefined, max: number): Field => field({ name: key, label, type: 'number', inputmode: 'numeric', min: 1, max, value: value ? String(value) : '' });
  const sizes = isShop ? { length_cm: sizeField('length_cm', 'Panjang (cm)', product?.length_cm, 500), width_cm: sizeField('width_cm', 'Lebar (cm)', product?.width_cm, 500), height_cm: sizeField('height_cm', 'Tinggi (cm)', product?.height_cm, 500), weight_gram: sizeField('weight_gram', 'Berat (gram)', product?.weight_gram, 100000) } : null;
  const sizeBody = (): Record<string, unknown> => (sizes ? Object.fromEntries(Object.entries(sizes).map(([key, item]) => [key, item.value() ? Number(item.value()) : null])) : {});
  const body = (): Record<string, unknown> => ({ ...sizeBody(), name: name.value(), price: Number(price.value()), ...(optional(category.value()) ? { category: category.value() } : {}), ...(optional(description.value()) ? { description: description.value() } : {}) });

  const saveHint = (text: string) => h('p', { class: 'ce-muted' }, text);
  const firstPhoto = product ? null : photoPicker('Foto Produk (Wajib)');
  const photosHost = product ? photosEditor(product, onSaved) : h('div', { class: 'ce-stack' }, firstPhoto!.root, saveHint('Foto Pertama Wajib. Foto Lain (Sampai 9) Bisa Ditambah Setelah Produk Disimpan.'));
  const variantsHost = product ? h('div', { class: 'ce-stack' }, skeleton(2)) : saveHint('Simpan Produk Dulu Untuk Mengatur Variasi Dan Harga.');
  const optionsHost = product ? h('div', { class: 'ce-stack' }, skeleton(2)) : saveHint('Simpan Produk Dulu Untuk Mengatur Pilihan Tambahan.');
  if (product) { mountVariantsEditor(variantsHost, product, onSaved); mountOptions(optionsHost, product); }

  const save = button(product ? 'Simpan Produk' : 'Tambah Produk', { variant: 'primary', icon: 'check', full: true });
  const fields = [branch, name, category, price, description, status].filter((item): item is Field => item !== null);
  const dialog = openDialog({
    title: product ? 'Ubah Produk' : 'Tambah Produk', variant: 'drawer',
    body: [
      card('Foto Produk', photosHost),
      ...fields.map((item) => item.root),
      ...(sizes ? [card('Ukuran & Berat Barang', h('div', { class: 'ce-stack' }, h('small', { class: 'ce-hint ce-desc-hide' }, 'Isi Agar Driver Tidak Perlu Validasi Barang: Tinggal Ambil Dan Antar.'), h('div', { class: 'ce-two' }, sizes.length_cm.root, sizes.width_cm.root), h('div', { class: 'ce-two' }, sizes.height_cm.root, sizes.weight_gram.root)))] : []),
      card('Variasi & Harga', variantsHost),
      card('Pilihan Tambahan', optionsHost),
    ],
    footer: save,
  });
  save.addEventListener('click', () => {
    void withBusy(save, async () => {
      try {
        if (product) {
          const { data: existing } = await get<unknown[]>('merchant/products/' + product.id + '/photos');
          if (!existing.length) { toast('Foto Produk Wajib Diisi. Tambahkan Minimal 1 Foto.', 'error'); return; }
          await patch('merchant/products/' + product.id, { ...body(), ...(status ? { status: status.value() } : {}) });
          dialog.close();
          toast('Produk Disimpan.', 'success');
          onSaved();
        } else {
          if (!firstPhoto!.value()) { toast('Foto Produk Wajib Diisi.', 'error'); return; }
          const { data } = await post<Product>('merchant/products', { ...body(), branch_id: branch ? branch.value() : branches[0]!.id });
          try { await post('merchant/products/' + data.id + '/photos', { photo: firstPhoto!.value() }); } catch { toast('Produk Tersimpan, Tapi Foto Belum Terunggah. Tambahkan Foto Di Bawah.', 'error'); }
          dialog.close();
          toast('Produk Ditambahkan. Atur Foto Dan Variasinya Di Bawah.', 'success');
          onSaved();
          openProduct(branches, data, onSaved, isShop);
        }
      } catch (error) {
        toast(error instanceof Error ? error.message : 'Produk Belum Tersimpan.', 'error');
      }
    });
  });
}

// ---- Product options: size/topping/add-on groups, each choice adjusts price (AC-MER-002) ---------------

function openAddChoice(group: Group, onSaved: () => void): void {
  const name = field({ name: 'name', label: 'Nama Pilihan', required: true, maxlength: 80, capitalize: true });
  const priceDelta = field({ name: 'price_delta', label: 'Tambahan Harga (Rp)', type: 'number', min: 0, inputmode: 'numeric', value: '0' });
  formDialog({
    title: 'Tambah Pilihan · ' + group.name, fields: [name, priceDelta], submitLabel: 'Simpan', successMessage: 'Pilihan Ditambahkan.',
    onSubmit: async () => { await post('merchant/options/' + group.id + '/choices', { name: name.value(), price_delta: Number(priceDelta.value() || 0) }); onSaved(); },
  });
}

function openAddGroup(product: Product, onSaved: () => void): void {
  const name = field({ name: 'name', label: 'Nama Grup Pilihan', required: true, maxlength: 80, capitalize: true, hint: 'Mis. "Ukuran" Atau "Topping".' });
  const selectionType = withValue(field({ name: 'selection_type', label: 'Tipe Pilihan', required: true, buttons: true, options: [{ value: 'SINGLE', label: 'Pilih Satu (Mis. Ukuran)' }, { value: 'MULTIPLE', label: 'Pilih Beberapa (Mis. Topping)' }] }), 'SINGLE');
  const required = withValue(field({ name: 'required', label: 'Wajib Dipilih Pelanggan?', buttons: true, options: [{ value: 'true', label: 'Wajib' }, { value: 'false', label: 'Opsional' }] }), 'false');
  formDialog({
    title: 'Tambah Grup Pilihan', fields: [name, selectionType, required], submitLabel: 'Simpan', successMessage: 'Grup Pilihan Ditambahkan.',
    about: 'Setelah Tersimpan, Tambahkan Pilihannya Satu Per Satu (Mis. Small/Medium/Large).',
    onSubmit: async () => { await post('merchant/options', { product_id: product.id, name: name.value(), selection_type: selectionType.value(), required: required.value() === 'true', choices: [] }); onSaved(); },
  });
}

function renderVariantsBody(host: HTMLElement, product: Product, groups: Group[], onChanged: () => void): void {
  mount(host,
    groups.length ? groups.map((group) => card(
      h('div', { class: 'ce-row-between' }, h('span', null, group.name + (group.required ? ' (wajib)' : '')), badge(group.selection_type === 'SINGLE' ? 'Pilih Satu' : 'Pilih Beberapa', 'info')),
      h('div', { class: 'ce-list' }, [
        ...group.choices.map((choice) => h('article', { class: 'ce-list-item' },
          h('div', null, h('strong', null, choice.name), choice.price_delta > 0 ? h('small', null, '+' + rupiah(choice.price_delta)) : null),
          h('div', { class: 'ce-row' }, choice.status === 'INACTIVE' ? badge('Nonaktif', 'neutral') : null,
            button(choice.status === 'ACTIVE' ? 'Nonaktifkan' : 'Aktifkan', { size: 'sm', onClick: () => { void patch('merchant/option-choices/' + choice.id, { status: choice.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE' }).then(onChanged); } })))),
        button('+ Tambah Pilihan', { size: 'sm', full: true, onClick: () => openAddChoice(group, onChanged) }),
      ]),
      { action: button('Hapus Grup', { size: 'sm', variant: 'danger', icon: 'cross', onClick: () => { void del('merchant/options/' + group.id).then(onChanged); } }) },
    )) : emptyState('sliders', 'Belum Ada Varian', 'Tambah Grup Pilihan Seperti Ukuran Atau Topping Untuk Produk Ini.'),
    button('+ Tambah Grup Pilihan', { variant: 'primary', full: true, onClick: () => openAddGroup(product, onChanged) }));
}

function mountOptions(host: HTMLElement, product: Product): void {
  const load = () => {
    void get<Group[]>('merchant/options?product_id=' + product.id).then(({ data }) => renderVariantsBody(host, product, data, load), (error: unknown) => mount(host, errorState(error instanceof Error ? error.message : 'Pilihan Tambahan Tidak Dapat Dimuat.', load)));
  };
  load();
}

/** One product, one row: its first photo as the thumbnail (Owner, 6 Okt 2026). */
function productThumb(row: Product): HTMLElement {
  if (!row.first_photo_id) return h('span', { class: 'ce-product-thumb ce-product-thumb-empty', 'aria-hidden': 'true' });
  const img = h('img', { class: 'ce-product-thumb', alt: '' }) as HTMLImageElement;
  void getObjectUrl('merchant/products/' + row.id + '/photos/' + row.first_photo_id + '/file').then((url) => { img.src = url; }, () => undefined);
  return img;
}

export function renderMerchantProducts(host: HTMLElement, _app: AppContext): void {
  mount(host, h('div', { class: 'ce-stack' }, skeleton(3)));
  void load();

  async function load(): Promise<void> {
    try {
      const [{ data: branches }, { data: products }, { data: profile }] = await Promise.all([get<Branch[]>('merchant/branches'), get<Product[]>('merchant/products'), get<{ merchant_type: string }>('merchant/profile')]);
      const isShop = profile.merchant_type === 'SHOP';
      const showBranchName = branches.length > 1;
      const branchName = new Map(branches.map((item) => [item.id, item.name]));
      const list = h('div', { class: 'ce-list' },
        products.length ? products.map((row) => h('article', { class: 'ce-list-item ce-product-item' },
          productThumb(row),
          h('div', null, h('strong', null, row.name), h('small', null, [showBranchName ? branchName.get(row.branch_id) : null, row.category].filter(Boolean).join(' · '))),
          h('div', { class: 'ce-ledger-amount' }, h('strong', { class: 'ce-money' }, rupiah(row.price)), row.status === 'INACTIVE' ? badge('Nonaktif', 'neutral') : null,
            button('Ubah', { size: 'sm', icon: 'sliders', onClick: () => openProduct(branches, row, load, isShop) })),
        )) : emptyState('package', 'Belum Ada Produk', 'Tambah Produk Supaya Usaha Anda Siap Tampil Di Marketplace.'));
      mount(host, h('div', { class: 'ce-stack' },
        h('h1', { class: 'ce-page-title' }, 'Produk'),
        button('Tambah Produk', { variant: 'primary', icon: 'plus', full: true, onClick: () => openProduct(branches, null, load, isShop) }),
        list,
      ));
    } catch (error) {
      if (error instanceof ApiError && error.code === 'FORBIDDEN') { mount(host, emptyState('shield', 'Lengkapi Profil Dulu', 'Buat Profil Usaha Di Menu Profil Sebelum Menambah Produk.')); return; }
      mount(host, errorState(error instanceof Error ? error.message : 'Produk Tidak Dapat Dimuat.', load));
    }
  }
}
