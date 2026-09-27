import type { AppContext } from '../session.js';
import { ApiError, get, patch, post } from '../ui/api.js';
import { badge, button, emptyState, errorState, field, formDialog, skeleton, type Field } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { rupiah } from '../ui/format.js';

type Branch = { id: string; name: string };
type Product = { id: string; branch_id: string; name: string; category: string | null; price: number; description: string | null; status: 'ACTIVE' | 'INACTIVE'; sort_order: number };

const withValue = (item: Field, value: string): Field => { item.input.value = value; return item; };
const optional = (value: string): string | undefined => (value ? value : undefined);

// Cabang itu opsional (kebanyakan Merchant cuma satu lokasi, dibuatkan otomatis saat profil dibuat) — jadi
// pemilihan cabang di form produk cuma ditampilkan kalau memang ada lebih dari satu, supaya kasus umum (satu
// lokasi) tidak perlu mikirin konsep cabang sama sekali.
function openProduct(branches: Branch[], product: Product | null, onSaved: () => void): void {
  const showBranchField = !product && branches.length > 1;
  const branch = showBranchField ? withValue(field({ name: 'branch_id', label: 'Cabang', required: true, options: branches.map((item) => ({ value: item.id, label: item.name })) }), branches[0]?.id ?? '') : null;
  const name = field({ name: 'name', label: 'Nama produk', required: true, maxlength: 160, value: product?.name ?? '', capitalize: true });
  const category = field({ name: 'category', label: 'Kategori', maxlength: 80, value: product?.category ?? '', capitalize: true });
  const price = field({ name: 'price', label: 'Harga (Rp)', type: 'number', required: true, inputmode: 'numeric', min: 0, value: product ? String(product.price) : '' });
  const description = field({ name: 'description', label: 'Deskripsi', multiline: true, maxlength: 1000, value: product?.description ?? '', capitalize: true });
  const status = product ? withValue(field({ name: 'status', label: 'Status', buttons: true, options: [{ value: 'ACTIVE', label: 'Aktif' }, { value: 'INACTIVE', label: 'Nonaktif' }] }), product.status) : null;
  const fields = [branch, name, category, price, description, status].filter((item): item is Field => item !== null);
  formDialog({
    title: product ? 'Ubah produk' : 'Tambah produk', fields, submitLabel: 'Simpan', successMessage: 'Produk disimpan.',
    onSubmit: async () => {
      const body = { name: name.value(), price: Number(price.value()), ...(optional(category.value()) ? { category: category.value() } : {}), ...(optional(description.value()) ? { description: description.value() } : {}) };
      if (product) await patch('merchant/products/' + product.id, { ...body, ...(status ? { status: status.value() } : {}) });
      else await post('merchant/products', { ...body, branch_id: branch ? branch.value() : branches[0]!.id });
      onSaved();
    },
  });
}

export function renderMerchantProducts(host: HTMLElement, _app: AppContext): void {
  mount(host, h('div', { class: 'ce-stack' }, skeleton(3)));
  void load();

  async function load(): Promise<void> {
    try {
      const [{ data: branches }, { data: products }] = await Promise.all([get<Branch[]>('merchant/branches'), get<Product[]>('merchant/products')]);
      const showBranchName = branches.length > 1;
      const branchName = new Map(branches.map((item) => [item.id, item.name]));
      const list = h('div', { class: 'ce-list' },
        products.length ? products.map((row) => h('article', { class: 'ce-list-item' },
          h('div', null, h('strong', null, row.name), h('small', null, [showBranchName ? branchName.get(row.branch_id) : null, row.category].filter(Boolean).join(' · '))),
          h('div', { class: 'ce-ledger-amount' }, h('strong', { class: 'ce-money' }, rupiah(row.price)), row.status === 'INACTIVE' ? badge('Nonaktif', 'neutral') : null, button('Ubah', { size: 'sm', icon: 'sliders', onClick: () => openProduct(branches, row, load) })),
        )) : emptyState('package', 'Belum ada produk', 'Tambah produk supaya usaha Anda siap tampil di marketplace.'));
      mount(host, h('div', { class: 'ce-stack' },
        h('h1', { class: 'ce-page-title' }, 'Produk'),
        button('Tambah produk', { variant: 'primary', icon: 'plus', full: true, onClick: () => openProduct(branches, null, load) }),
        list,
      ));
    } catch (error) {
      if (error instanceof ApiError && error.code === 'FORBIDDEN') { mount(host, emptyState('shield', 'Lengkapi profil dulu', 'Buat profil usaha di menu Profil sebelum menambah produk.')); return; }
      mount(host, errorState(error instanceof Error ? error.message : 'Produk tidak dapat dimuat.', load));
    }
  }
}
