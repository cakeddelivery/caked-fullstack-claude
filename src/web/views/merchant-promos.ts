import type { AppContext } from '../session.js';
import { ApiError, get, patch, post } from '../ui/api.js';
import { badge, button, emptyState, errorState, field, formDialog, skeleton, type Field } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { rupiah } from '../ui/format.js';

type Branch = { id: string; name: string };
type Product = { id: string; branch_id: string; name: string };
type Promo = {
  id: string; branch_id: string; name: string; discount_type: 'PERCENT' | 'FIXED' | 'FREE_ONGKIR'; discount_percent: number | null; discount_amount: number | null;
  max_discount_amount: number | null; min_subtotal_amount: number; product_ids: string[] | null; starts_at: string | null; ends_at: string | null; status: 'ACTIVE' | 'INACTIVE';
};

const withValue = (item: Field, value: string): Field => { item.input.value = value; return item; };
const optionalNumber = (value: string): number | undefined => (value ? Number(value) : undefined);
const toLocalInput = (iso: string | null): string => (iso ? iso.slice(0, 16) : '');

function discountSummary(promo: Promo): string {
  if (promo.discount_type === 'FREE_ONGKIR') return 'Gratis ongkir ' + rupiah(promo.discount_amount ?? 0) + (promo.min_subtotal_amount > 0 ? ' · min. belanja ' + rupiah(promo.min_subtotal_amount) : '');
  const amount = promo.discount_type === 'PERCENT' ? promo.discount_percent + '%' + (promo.max_discount_amount ? ' (maks ' + rupiah(promo.max_discount_amount) + ')' : '') : rupiah(promo.discount_amount ?? 0);
  return 'Diskon ' + amount + (promo.min_subtotal_amount > 0 ? ' · min. belanja ' + rupiah(promo.min_subtotal_amount) : '');
}

function openPromo(branches: Branch[], products: Product[], promo: Promo | null, onSaved: () => void): void {
  const showBranchField = !promo && branches.length > 1;
  const branch = showBranchField ? withValue(field({ name: 'branch_id', label: 'Cabang', required: true, options: branches.map((item) => ({ value: item.id, label: item.name })) }), branches[0]?.id ?? '') : null;
  const branchId = promo?.branch_id ?? branches[0]?.id ?? '';
  const name = field({ name: 'name', label: 'Nama promo', required: true, maxlength: 120, value: promo?.name ?? '', capitalize: true, hint: 'Ditampilkan ke Customer, mis. "Diskon Akhir Bulan".' });
  const discountType = withValue(field({ name: 'discount_type', label: 'Jenis diskon', required: true, buttons: true, options: [{ value: 'PERCENT', label: 'Persen' }, { value: 'FIXED', label: 'Nominal tetap' }, { value: 'FREE_ONGKIR', label: 'Gratis ongkir' }] }), promo?.discount_type ?? 'PERCENT');
  const discountPercent = field({ name: 'discount_percent', label: 'Besar diskon (%)', type: 'number', min: 1, max: 100, inputmode: 'numeric', value: promo?.discount_percent ? String(promo.discount_percent) : '' });
  const discountAmount = field({ name: 'discount_amount', label: 'Besar diskon (Rp)', type: 'number', min: 1, inputmode: 'numeric', value: promo?.discount_amount ? String(promo.discount_amount) : '' });
  const freeOngkirAmount = field({ name: 'discount_amount', label: 'Nominal gratis ongkir (Rp, min. 1000)', type: 'number', min: 1000, inputmode: 'numeric', value: promo?.discount_amount ? String(promo.discount_amount) : '', hint: 'Dipotong dari ongkos kirim, bukan dari harga produk. Dibatasi maksimal sebesar ongkir itu sendiri.' });
  const maxDiscount = field({ name: 'max_discount_amount', label: 'Maks. potongan (Rp, opsional)', type: 'number', min: 1, inputmode: 'numeric', value: promo?.max_discount_amount ? String(promo.max_discount_amount) : '', hint: 'Kosongkan bila tidak ada batas.' });
  const minSubtotal = field({ name: 'min_subtotal_amount', label: 'Minimal belanja (Rp)', type: 'number', min: 0, inputmode: 'numeric', value: String(promo?.min_subtotal_amount ?? 0) });
  const startsAt = field({ name: 'starts_at', label: 'Mulai (opsional)', type: 'datetime-local', value: toLocalInput(promo?.starts_at ?? null) });
  const endsAt = field({ name: 'ends_at', label: 'Berakhir (opsional)', type: 'datetime-local', value: toLocalInput(promo?.ends_at ?? null) });
  const status = promo ? withValue(field({ name: 'status', label: 'Status', buttons: true, options: [{ value: 'ACTIVE', label: 'Aktif' }, { value: 'INACTIVE', label: 'Nonaktif' }] }), promo.status) : null;

  const branchProducts = products.filter((item) => item.branch_id === (branch ? branch.value() : branchId));
  const productChecks = new Map<string, HTMLInputElement>();
  const productScope = h('div', { class: 'ce-field' },
    h('label', null, 'Berlaku untuk produk (opsional)'),
    h('small', { class: 'ce-hint' }, 'Kosongkan semua untuk berlaku ke seluruh cabang.'),
    h('div', { class: 'ce-list' }, branchProducts.map((item) => {
      const checkbox = h('input', { type: 'checkbox', checked: promo?.product_ids?.includes(item.id) ?? false });
      productChecks.set(item.id, checkbox);
      return h('label', { class: 'ce-qty-stepper' }, checkbox, h('span', null, item.name));
    })));

  const toggleDiscountFields = () => {
    discountPercent.root.hidden = discountType.value() !== 'PERCENT'; maxDiscount.root.hidden = discountType.value() !== 'PERCENT';
    discountAmount.root.hidden = discountType.value() !== 'FIXED'; freeOngkirAmount.root.hidden = discountType.value() !== 'FREE_ONGKIR';
  };
  discountType.input.addEventListener('change', toggleDiscountFields);

  const fields = [branch, name, discountType, discountPercent, discountAmount, freeOngkirAmount, maxDiscount, minSubtotal, startsAt, endsAt, status].filter((item): item is Field => item !== null);
  const dialog = formDialog({
    title: promo ? 'Ubah promo' : 'Tambah promo', fields, submitLabel: 'Simpan', successMessage: 'Promo disimpan.',
    intro: 'Promo berlaku otomatis saat checkout memenuhi syarat — Customer tidak perlu memasukkan kode apa pun.',
    onSubmit: async () => {
      const selectedProducts = [...productChecks.entries()].filter(([, box]) => box.checked).map(([id]) => id);
      const body: Record<string, unknown> = {
        name: name.value(), discount_type: discountType.value(),
        ...(discountType.value() === 'PERCENT' ? { discount_percent: optionalNumber(discountPercent.value()) }
          : discountType.value() === 'FREE_ONGKIR' ? { discount_amount: optionalNumber(freeOngkirAmount.value()) }
          : { discount_amount: optionalNumber(discountAmount.value()) }),
        max_discount_amount: discountType.value() === 'PERCENT' ? optionalNumber(maxDiscount.value()) ?? null : null,
        min_subtotal_amount: optionalNumber(minSubtotal.value()) ?? 0,
        product_ids: selectedProducts.length ? selectedProducts : null,
        starts_at: startsAt.value() ? new Date(startsAt.value()).toISOString() : null, ends_at: endsAt.value() ? new Date(endsAt.value()).toISOString() : null,
      };
      if (promo) await patch('merchant/promos/' + promo.id, { ...body, ...(status ? { status: status.value() } : {}) });
      else await post('merchant/promos', { ...body, branch_id: branch ? branch.value() : branchId });
      onSaved();
    },
  });
  dialog.root.querySelector('.ce-form')?.insertBefore(productScope, dialog.root.querySelector('.ce-dialog-foot'));
  toggleDiscountFields();
}

export function renderMerchantPromos(host: HTMLElement, _app: AppContext): void {
  mount(host, h('div', { class: 'ce-stack' }, skeleton(3)));
  void load();

  async function load(): Promise<void> {
    try {
      const [{ data: branches }, { data: products }, { data: promos }] = await Promise.all([get<Branch[]>('merchant/branches'), get<Product[]>('merchant/products'), get<Promo[]>('merchant/promos')]);
      const showBranchName = branches.length > 1;
      const branchName = new Map(branches.map((item) => [item.id, item.name]));
      const list = h('div', { class: 'ce-list' },
        promos.length ? promos.map((row) => h('article', { class: 'ce-list-item' },
          h('div', null, h('strong', null, row.name), h('small', null, [showBranchName ? branchName.get(row.branch_id) : null, discountSummary(row)].filter(Boolean).join(' · '))),
          h('div', { class: 'ce-row' }, row.status === 'INACTIVE' ? badge('Nonaktif', 'neutral') : badge('Aktif', 'success'), button('Ubah', { size: 'sm', icon: 'sliders', onClick: () => openPromo(branches, products, row, load) })),
        )) : emptyState('star', 'Belum ada promo', 'Buat promo otomatis untuk menarik lebih banyak pesanan.'));
      mount(host, h('div', { class: 'ce-stack' },
        h('h1', { class: 'ce-page-title' }, 'Promo'),
        button('Tambah promo', { variant: 'primary', icon: 'plus', full: true, onClick: () => openPromo(branches, products, null, load) }),
        list,
      ));
    } catch (error) {
      if (error instanceof ApiError && error.code === 'FORBIDDEN') { mount(host, emptyState('shield', 'Lengkapi profil dulu', 'Buat profil usaha di menu Profil sebelum menambah promo.')); return; }
      mount(host, errorState(error instanceof Error ? error.message : 'Promo tidak dapat dimuat.', load));
    }
  }
}
