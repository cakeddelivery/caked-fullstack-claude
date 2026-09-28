import { credentials, get, post } from './ui/api.js';
import { badge, button, card, emptyState, errorState, field, keyValues, openDialog, skeleton, toast, withBusy, type Field } from './ui/components.js';
import { h, mount } from './ui/dom.js';
import { icon } from './ui/icons.js';
import { compressImage } from './ui/files.js';
import { rupiah } from './ui/format.js';
import { attachRegionCombobox, type RegionOption } from './ui/region-combobox.js';
import { companyUrl } from './ui/portal.js';

type Merchant = { id: string; name: string; slug: string; merchant_type: 'FOOD' | 'SHOP'; area_id: string; rating_summary: { average: number; count: number } };
type Branch = { id: string; name: string; address: string; opens_at: string | null; closes_at: string | null; is_open_now: boolean };
type OptionChoice = { id: string; name: string; price_delta: number };
type OptionGroup = { id: string; name: string; selection_type: 'SINGLE' | 'MULTIPLE'; required: boolean; choices: OptionChoice[] };
type Product = { id: string; name: string; category: string | null; price: number; description: string | null; option_groups: OptionGroup[] };
type CartLine = { product: Product; quantity: number; chosenChoices: OptionChoice[]; unitPrice: number };
type QuoteLine = { kind: string; label: string; amount: number };
type Quote = { delivery_fee: number; product_subtotal: number; promo_discount: number; promo_name: string | null; total_amount: number; lines: QuoteLine[] };
type Banner = { id: string; image_url: string; merchant: Merchant };

const root = document.getElementById('app');
if (!root) throw new Error('App container missing');

// The cart is deliberately client-side only and never persisted (AGENTS.md AC-CUS-004: a cart is always an
// estimate; the real order only exists once checkout submits everything through the service layer in one call).
let currentMerchant: Merchant | null = null;
let currentBranch: Branch | null = null;
// Keyed by product id + the sorted chosen choice ids, so "Es Kopi Susu (Large)" and "Es Kopi Susu (Regular)" are
// separate lines — quantity alone cannot tell two different customizations of the same product apart.
const cart = new Map<string, CartLine>();
const cartKey = (productId: string, choiceIds: string[]): string => productId + '|' + [...choiceIds].sort().join(',');
const cartCount = (): number => [...cart.values()].reduce((sum, line) => sum + line.quantity, 0);
const cartSubtotal = (): number => [...cart.values()].reduce((sum, line) => sum + line.unitPrice * line.quantity, 0);
const cartItemsPayload = () => [...cart.values()].map((line) => ({ product_id: line.product.id, quantity: line.quantity, ...(line.chosenChoices.length ? { option_choice_ids: line.chosenChoices.map((choice) => choice.id) } : {}) }));
function resetCart(): void { cart.clear(); currentMerchant = null; currentBranch = null; }

function header(title: string, onBack?: () => void): HTMLElement {
  return h('div', { class: 'ce-row-between' }, h('div', { class: 'ce-row' }, onBack ? button(icon('chevron', { size: 18 }), { variant: 'ghost', label: 'Kembali', onClick: onBack }) : null, h('h1', { class: 'ce-page-title' }, title)));
}

function hoursBadge(branch: Branch): ReturnType<typeof badge> | null {
  if (!branch.opens_at || !branch.closes_at) return null;
  return branch.is_open_now ? badge('Buka · ' + branch.opens_at + '–' + branch.closes_at, 'success', 'check') : badge('Tutup · buka ' + branch.opens_at, 'neutral', 'more');
}

function cartBar(onOpen: () => void): HTMLElement | null {
  if (!cart.size) return null;
  return h('div', { class: 'ce-sticky-action' }, h('div', { class: 'ce-sticky-action-row' },
    h('div', { class: 'ce-stack' }, h('small', null, cartCount() + ' item'), h('strong', { class: 'ce-money' }, rupiah(cartSubtotal()))),
    button('Lihat Keranjang', { variant: 'primary', icon: 'package', onClick: onOpen })));
}

// ---- Beranda: all Cak Ed services, ala Gojek ------------------------------------------------

const STARS = (average: number): string => '★'.repeat(Math.round(average)) + '☆'.repeat(5 - Math.round(average));
function ratingBadge(summary: Merchant['rating_summary']): HTMLElement | null {
  if (!summary.count) return null;
  return h('small', { class: 'ce-rating-badge' }, STARS(summary.average) + ' ' + summary.average.toFixed(1) + ' (' + summary.count + ')');
}

/** Paid placements Admin has approved (Owner decision, 27 Sep 2026) — silently empty when there are none, since
 * this is promotional, not a core browsing function. */
function bannerStrip(): HTMLElement {
  const strip = h('div', { class: 'ce-banner-strip', hidden: true });
  void get<Banner[]>('public/marketplace/banners', { anonymous: true }).then(({ data }) => {
    if (!data.length) return;
    strip.hidden = false;
    mount(strip, data.map((row) => h('button', { type: 'button', class: 'ce-banner-item', onClick: () => { void showMerchant(row.merchant); } },
      h('img', { src: row.image_url, alt: row.merchant.name, loading: 'lazy' }))));
  }, () => {});
  return strip;
}

const SERVICES = [
  { code: 'FOOD' as const, label: 'Ed Food', icon: 'coffee' as const },
  { code: 'BIKE' as const, label: 'Ed Bike', icon: 'bike' as const },
  { code: 'SEND' as const, label: 'Ed Send', icon: 'package' as const },
  { code: 'SHOP' as const, label: 'Ed Shop', icon: 'shop' as const },
  { code: 'CAR' as const, label: 'Ed Car', icon: 'car' as const },
];

function serviceGrid(): HTMLElement {
  return h('div', { class: 'ce-service-grid' }, SERVICES.map((service) => h('button', {
    type: 'button', class: 'ce-service-tile', onClick: () => {
      if (service.code === 'FOOD' || service.code === 'SHOP') void showBrowse(service.code);
      else showServiceOrder(service.code);
    },
  }, h('span', { class: 'ce-service-icon', 'data-service': service.code.toLowerCase() }, icon(service.icon, { size: 26 })), h('span', null, service.label))));
}

function topRatedSection(): HTMLElement {
  const list = h('div', { class: 'ce-list ce-list-row' }, skeleton(3));
  void get<Merchant[]>('marketplace/merchants?sort=rating&limit=5', { anonymous: true }).then(({ data }) => {
    const rated = data.filter((merchant) => merchant.rating_summary.count > 0);
    if (!rated.length) { mount(list); return; }
    mount(list, rated.map((merchant) => h('article', { class: 'ce-card-row ce-tappable-row', role: 'button', tabindex: '0', onClick: () => { void showMerchant(merchant); } },
      h('div', { class: 'ce-card-row-thumb' }), h('strong', null, merchant.name), ratingBadge(merchant.rating_summary))));
  }, () => mount(list));
  return h('div', { class: 'ce-stack' },
    h('div', { class: 'ce-row-between' }, h('h2', { class: 'ce-section-title' }, 'Resto Top Rating'), h('a', { href: '#', onClick: (event: Event) => { event.preventDefault(); void showBrowse('FOOD'); } }, 'Lihat semua')),
    list);
}

async function showBeranda(): Promise<void> {
  resetCart();
  mount(root!, h('div', { class: 'ce-stack ce-marketplace' },
    h('h1', { class: 'ce-page-title' }, 'Mau pesan apa hari ini?'),
    serviceGrid(),
    bannerStrip(),
    topRatedSection(),
    joinSection()));
}

/** Where a visitor goes to learn about Cak Ed or to become a partner; registration is public, the portals themselves live on their own hosts. */
function joinSection(): HTMLElement {
  const company = companyUrl();
  return card('Bergabung bersama Cak Ed', h('div', { class: 'ce-stack' },
    h('p', { class: 'ce-muted' }, 'Punya kendaraan atau usaha? Daftar sebagai mitra Cak Ed.'),
    h('a', { class: 'ce-btn ce-btn-primary ce-btn-full', href: '/daftar/driver' }, 'Daftar Mitra Driver'),
    h('a', { class: 'ce-btn ce-btn-full', href: '/daftar/merchant' }, 'Daftar Merchant'),
    h('a', { class: 'ce-btn ce-btn-ghost ce-btn-full', href: '/riwayat' }, 'Riwayat Pesanan'),
    company ? h('a', { class: 'ce-btn ce-btn-ghost ce-btn-full', href: company }, 'Tentang Cak Ed') : null));
}

// ---- Browse: merchant list -----------------------------------------------------------------

async function showBrowse(initialType: 'FOOD' | 'SHOP' = 'FOOD'): Promise<void> {
  resetCart();
  let type: 'FOOD' | 'SHOP' = initialType;
  let sort: 'rating' | 'newest' | undefined;
  let term = '';
  const tabs = h('div', { class: 'ce-tabs', role: 'group', 'aria-label': 'Jenis marketplace' });
  const shortcuts = h('div', { class: 'ce-tabs', role: 'group', 'aria-label': 'Urutkan' });
  const search = field({ name: 'q', label: 'Cari resto atau toko', type: 'search' });
  const list = h('div', { class: 'ce-list' });
  const drawTabs = () => mount(tabs, (['FOOD', 'SHOP'] as const).map((value) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(type === value), onClick: () => { type = value; drawTabs(); void load(); } }, value === 'FOOD' ? 'Ed Food' : 'Ed Shop')));
  const drawShortcuts = () => mount(shortcuts, ([['rating', 'Rating Tertinggi'], ['newest', 'Baru Buka']] as const).map(([value, label]) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(sort === value), onClick: () => { sort = sort === value ? undefined : value; drawShortcuts(); void load(); } }, label)));
  let searchTimer = 0;
  search.input.addEventListener('input', () => { window.clearTimeout(searchTimer); searchTimer = window.setTimeout(() => { term = search.value(); void load(); }, 300); });

  async function load(): Promise<void> {
    mount(list, skeleton(3));
    try {
      const query = 'marketplace/merchants?merchant_type=' + type + (sort ? '&sort=' + sort : '') + (term ? '&q=' + encodeURIComponent(term) : '');
      const { data } = await get<Merchant[]>(query, { anonymous: true });
      mount(list);
      if (!data.length) list.append(emptyState('package', 'Belum ada Merchant', type === 'FOOD' ? 'Belum ada resto/warung yang siap menerima order di sini.' : 'Belum ada toko yang siap menerima order di sini.'));
      for (const merchant of data) list.append(h('article', { class: 'ce-list-item ce-tappable-row', role: 'button', tabindex: '0', onClick: () => { void showMerchant(merchant); } },
        h('div', null, h('strong', null, merchant.name), ratingBadge(merchant.rating_summary)), icon('chevron', { size: 18 })));
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Data tidak dapat dimuat.', () => { void load(); })); }
  }

  mount(root!, h('div', { class: 'ce-stack ce-marketplace' }, header('Marketplace Cak Ed', () => { // Older registration links pointed at the portal app with #/daftar; the forms now live at /daftar/driver and /daftar/merchant.
if (window.location.hash.startsWith('#/daftar')) window.location.replace(window.location.hash.startsWith('#/daftar-merchant') ? '/daftar/merchant' : '/daftar/driver');
else void showBeranda(); }), search.root, tabs, shortcuts, list));
  drawTabs();
  drawShortcuts();
  void load();
}

// ---- Merchant: branch + products + cart ------------------------------------------------------

async function showMerchant(merchant: Merchant): Promise<void> {
  const body = h('div', { class: 'ce-stack' }, skeleton(4));
  const bar = h('div');
  mount(root!, h('div', { class: 'ce-stack ce-marketplace ce-has-sticky' }, header(merchant.name, () => { void showBrowse(merchant.merchant_type); }), body, bar));
  try {
    const { data } = await get<{ merchant: Merchant; branches: Branch[] }>('marketplace/merchants/' + merchant.id + '/branches', { anonymous: true });
    if (!data.branches.length) { mount(body, emptyState('pin', 'Belum siap menerima order', 'Merchant ini belum memiliki cabang yang siap menerima order Marketplace.')); return; }
    currentMerchant = merchant;
    if (data.branches.length === 1) { await loadProducts(data.branches[0]!, body, bar); return; }
    const branchList = h('div', { class: 'ce-list' }, data.branches.map((branch) => h('article', { class: 'ce-list-item ce-tappable-row', role: 'button', tabindex: '0', onClick: () => { void loadProducts(branch, body, bar); } },
      h('div', null, h('strong', null, branch.name), h('small', null, branch.address), hoursBadge(branch)), icon('chevron', { size: 18 }))));
    mount(body, h('p', { class: 'ce-muted' }, 'Pilih cabang:'), branchList);
  } catch (error) { mount(body, errorState(error instanceof Error ? error.message : 'Data tidak dapat dimuat.')); }
}

async function loadProducts(branch: Branch, body: HTMLElement, bar: HTMLElement): Promise<void> {
  currentBranch = branch;
  mount(body, skeleton(4));
  try {
    const { data } = await get<{ products: Product[] }>('marketplace/branches/' + branch.id + '/products', { anonymous: true });
    const categories = [...new Set(data.products.map((product) => product.category).filter((category): category is string => Boolean(category)))].sort();
    let activeCategory: string | null = null;
    const chips = h('div', { class: 'ce-tabs', role: 'group', 'aria-label': 'Kategori produk' });
    const list = h('div', { class: 'ce-list' });
    const drawChips = () => mount(chips, [null, ...categories].map((category) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(activeCategory === category), onClick: () => { activeCategory = category; drawChips(); drawList(); } }, category ?? 'Semua')));
    const drawList = () => {
      const filtered = activeCategory ? data.products.filter((product) => product.category === activeCategory) : data.products;
      mount(list);
      if (!filtered.length) list.append(emptyState('package', 'Belum ada produk', 'Cabang ini belum menambahkan produk.'));
      for (const product of filtered) list.append(productRow(product, () => mount(bar, cartBar(() => void showCart()))));
    };
    mount(body, h('div', { class: 'ce-row-between' }, h('p', { class: 'ce-muted' }, branch.address), hoursBadge(branch)), categories.length > 1 ? chips : null, list);
    if (categories.length > 1) drawChips();
    drawList();
    mount(bar, cartBar(() => void showCart()));
  } catch (error) { mount(body, errorState(error instanceof Error ? error.message : 'Data tidak dapat dimuat.')); }
}

/** A product with no option groups keeps the plain quantity stepper; one with groups (size, topping, add-on —
 * AC-MER-002) opens a customize dialog instead, since quantity alone can no longer identify a single cart line. */
function productRow(product: Product, onChange: () => void): HTMLElement {
  if (product.option_groups.length) {
    return h('article', { class: 'ce-list-item ce-tappable-row', role: 'button', tabindex: '0', onClick: () => openCustomize(product, onChange) },
      h('div', null, h('strong', null, product.name), product.category ? h('small', null, product.category) : null, h('small', null, 'Mulai dari ' + rupiah(product.price))),
      button('Pilih', { size: 'sm', variant: 'primary', icon: 'plus', onClick: (event) => { event.stopPropagation(); openCustomize(product, onChange); } }));
  }
  const plainKey = cartKey(product.id, []);
  const qty = h('strong', null, String(cart.get(plainKey)?.quantity ?? 0));
  const set = (next: number) => {
    if (next <= 0) cart.delete(plainKey); else cart.set(plainKey, { product, quantity: next, chosenChoices: [], unitPrice: product.price });
    qty.textContent = String(next);
    onChange();
  };
  return h('article', { class: 'ce-list-item' },
    h('div', null, h('strong', null, product.name), product.category ? h('small', null, product.category) : null, h('strong', { class: 'ce-money' }, rupiah(product.price))),
    h('div', { class: 'ce-qty-stepper' },
      button(icon('minus', { size: 16 }), { size: 'sm', label: 'Kurangi', onClick: () => set((cart.get(plainKey)?.quantity ?? 0) - 1) }),
      qty,
      button(icon('plus', { size: 16 }), { size: 'sm', variant: 'primary', label: 'Tambah', onClick: () => set((cart.get(plainKey)?.quantity ?? 0) + 1) })));
}

/** Radio buttons for a SINGLE group (native <select> would hide the price delta per option), checkboxes for
 * MULTIPLE — plain h() elements, not the field() helper, since neither shape fits a single labeled input. */
function openCustomize(product: Product, onAdded: () => void): void {
  const groupInputs = product.option_groups.map((group) => {
    const name = 'group-' + group.id;
    const rows = group.choices.map((choice, index) => {
      const input = h('input', { type: group.selection_type === 'SINGLE' ? 'radio' : 'checkbox', name: group.selection_type === 'SINGLE' ? name : name + '-' + choice.id, checked: group.selection_type === 'SINGLE' && group.required && index === 0 });
      return { choice, input };
    });
    return { group, rows };
  });
  const quantity = { value: 1 };
  const qtyLabel = h('strong', null, '1');
  const total = h('strong', { class: 'ce-money' });
  const updateTotal = () => {
    const chosen = groupInputs.flatMap((g) => g.rows.filter((row) => row.input.checked).map((row) => row.choice));
    total.textContent = rupiah((product.price + chosen.reduce((sum, choice) => sum + choice.price_delta, 0)) * quantity.value);
  };
  const body = h('div', { class: 'ce-stack' },
    product.description ? h('p', { class: 'ce-muted' }, product.description) : null,
    ...groupInputs.map(({ group, rows }) => h('div', { class: 'ce-field' },
      h('label', null, group.name, group.required ? h('span', { class: 'ce-required' }, ' *') : null),
      h('div', { class: 'ce-list' }, rows.map(({ choice, input }) => {
        input.addEventListener('change', updateTotal);
        return h('label', { class: 'ce-qty-stepper' }, input, h('span', null, choice.name + (choice.price_delta > 0 ? ' (+' + rupiah(choice.price_delta) + ')' : '')));
      })))),
    h('div', { class: 'ce-qty-stepper' },
      button(icon('minus', { size: 16 }), { size: 'sm', label: 'Kurangi', onClick: () => { if (quantity.value > 1) { quantity.value -= 1; qtyLabel.textContent = String(quantity.value); updateTotal(); } } }),
      qtyLabel,
      button(icon('plus', { size: 16 }), { size: 'sm', label: 'Tambah', onClick: () => { quantity.value += 1; qtyLabel.textContent = String(quantity.value); updateTotal(); } })),
    h('div', { class: 'ce-row-between' }, h('span', null, 'Total'), total));
  const addBtn = button('Tambah ke Keranjang', { variant: 'primary', icon: 'check', full: true });
  addBtn.addEventListener('click', () => {
    const chosen = groupInputs.flatMap((g) => g.rows.filter((row) => row.input.checked).map((row) => row.choice));
    const missingRequired = groupInputs.find((g) => g.group.required && !g.rows.some((row) => row.input.checked));
    if (missingRequired) { toast('Pilih ' + missingRequired.group.name + ' terlebih dahulu.', 'error'); return; }
    const key = cartKey(product.id, chosen.map((choice) => choice.id));
    const existing = cart.get(key);
    const unitPrice = product.price + chosen.reduce((sum, choice) => sum + choice.price_delta, 0);
    cart.set(key, { product, quantity: (existing?.quantity ?? 0) + quantity.value, chosenChoices: chosen, unitPrice });
    dialog.close();
    onAdded();
  });
  const dialog = openDialog({ title: product.name, body, footer: addBtn });
  updateTotal();
}

// ---- Cart review -----------------------------------------------------------------------------

async function showCart(): Promise<void> {
  if (!currentMerchant || !currentBranch) { void showBeranda(); return; }
  const merchant = currentMerchant;
  const list = h('div', { class: 'ce-list' }, [...cart.values()].map((line) => h('article', { class: 'ce-list-item' },
    h('div', null, h('strong', null, line.product.name + (line.chosenChoices.length ? ' (' + line.chosenChoices.map((choice) => choice.name).join(', ') + ')' : '')), h('small', null, line.quantity + ' × ' + rupiah(line.unitPrice))),
    h('strong', { class: 'ce-money' }, rupiah(line.unitPrice * line.quantity)))));
  const footer = h('div', { class: 'ce-sticky-action' }, h('div', { class: 'ce-sticky-action-row' },
    h('div', { class: 'ce-stack' }, h('small', null, 'Subtotal produk'), h('strong', { class: 'ce-money' }, rupiah(cartSubtotal()))),
    button('Checkout', { variant: 'primary', icon: 'check', onClick: () => { void showCheckout(); } })));
  mount(root!, h('div', { class: 'ce-stack ce-marketplace ce-has-sticky' },
    header('Keranjang', () => { void showMerchant(merchant); }),
    !cart.size ? emptyState('package', 'Keranjang kosong', 'Tambahkan produk terlebih dahulu.') : list, footer));
}

// ---- Checkout --------------------------------------------------------------------------------

async function ensureCustomerSession(name: Field, phone: Field): Promise<void> {
  if (credentials.token) return;
  const { data } = await post<{ session: { access_token: string; expires_at: string } }>('auth/guest', { whatsapp_number: phone.value(), name: name.value() }, { anonymous: true });
  credentials.set(data.session.access_token, data.session.expires_at);
}

async function showCheckout(): Promise<void> {
  if (!currentMerchant || !currentBranch || !cart.size) { void showBeranda(); return; }
  const merchant = currentMerchant;
  const branch = currentBranch;
  const needsIdentity = !credentials.token;
  const name = field({ name: 'name', label: 'Nama Anda', required: true, maxlength: 120, capitalize: true });
  const phone = field({ name: 'whatsapp', label: 'Nomor WhatsApp', required: true, type: 'tel', inputmode: 'tel', placeholder: '08xxxxxxxxxx' });
  const address = field({ name: 'address', label: 'Alamat lengkap', required: true, multiline: true, maxlength: 500, capitalize: true });
  // A plain <select> would dump thousands of desa/kelurahan into one dropdown — unusable on a phone, so it is a
  // text field with a Desa/Kelurahan combobox that filters from the first letter and lists LAMKOT regions first.
  const region = field({ name: 'region', label: 'Wilayah', required: true, maxlength: 120, placeholder: 'Ketik nama wilayah…', capitalize: true });
  let regionOptions: RegionOption[] = [];
  attachRegionCombobox(region, () => regionOptions);
  const notes = field({ name: 'notes', label: 'Catatan (opsional)', maxlength: 1000, capitalize: true });
  const payment = field({ name: 'payment', label: 'Metode pembayaran', required: true, buttons: true, options: [{ value: 'CASH_COD', label: 'Bayar di tempat' }, { value: 'BANK_TRANSFER', label: 'Transfer bank' }] });
  let paymentProof = '';
  const proofPreview = h('img', { class: 'ce-photo-preview', alt: 'Pratinjau bukti transfer', hidden: true });
  const proofInput = h('input', { type: 'file', accept: 'image/jpeg,image/png', id: 'marketplace-proof-input' });
  const proofField = h('div', { class: 'ce-field', hidden: true }, h('label', { for: 'marketplace-proof-input' }, 'Bukti transfer', h('span', { class: 'ce-required' }, ' *')), proofInput, proofPreview, h('small', { class: 'ce-hint' }, 'Foto bukti transfer (JPG/PNG).'));
  proofInput.addEventListener('change', () => {
    const file = proofInput.files?.[0];
    paymentProof = ''; proofPreview.hidden = true;
    if (!file) return;
    void compressImage(file, 1280, 420_000).then((dataUrl) => { paymentProof = dataUrl; proofPreview.src = dataUrl; proofPreview.hidden = false; }, (error: unknown) => { proofInput.value = ''; toast(error instanceof Error ? error.message : 'Foto tidak dapat diproses.', 'error'); });
  });
  payment.input.addEventListener('change', () => { proofField.hidden = payment.value() !== 'BANK_TRANSFER'; });
  const quoteBox = h('div', { class: 'ce-inline-notice', role: 'status' }, 'Pilih wilayah untuk melihat estimasi ongkir.');
  const submit = button('Buat Pesanan', { variant: 'primary', icon: 'check', full: true });

  async function loadRegions(): Promise<void> {
    try {
      const { data } = await get<RegionOption[]>('marketplace/branches/' + branch.id + '/regions?detail=1', { anonymous: true });
      regionOptions = data;
    } catch { /* the suggestion list just stays empty; submitting without a valid region is caught by validation */ }
  }

  async function refreshQuote(): Promise<void> {
    if (!region.value()) return;
    try {
      const { data } = await post<Quote>('marketplace/quote', { merchant_branch_id: branch.id, items: cartItemsPayload(), destination_region: region.value() }, { anonymous: true });
      mount(quoteBox, keyValues([
        ['Subtotal produk', rupiah(data.product_subtotal)], ['Ongkos kirim', rupiah(data.delivery_fee)],
        ...(data.promo_discount > 0 ? [['Diskon' + (data.promo_name ? ' (' + data.promo_name + ')' : ''), '− ' + rupiah(data.promo_discount)] as const] : []),
        ['Total', rupiah(data.total_amount)],
      ]));
    } catch (error) { mount(quoteBox, error instanceof Error ? error.message : 'Estimasi ongkir tidak dapat dimuat.'); }
  }
  region.input.addEventListener('change', () => { void refreshQuote(); });

  submit.addEventListener('click', () => {
    void withBusy(submit, async () => {
      if (needsIdentity) await ensureCustomerSession(name, phone);
      const { data } = await post<{ id: string; order_code: string; total_amount: number; delivery_fee: number; promo_discount: number; portal_url: string }>('customer/orders', {
        merchant_branch_id: branch.id, items: cartItemsPayload(),
        destination: { address: address.value(), region_name: region.value(), ...(notes.value() ? { notes: notes.value() } : {}) },
        payment_method: payment.value(), ...(payment.value() === 'BANK_TRANSFER' ? { payment_proof: paymentProof } : {}),
      }, { idempotent: true });
      showSuccess(data);
    }, (error) => { toast(error.message, 'error'); });
  });

  mount(root!, h('div', { class: 'ce-stack ce-marketplace' },
    header('Checkout', () => { void showCart(); }),
    card(merchant.name, h('p', { class: 'ce-muted' }, branch.address)),
    h('form', { class: 'ce-form', novalidate: true },
      needsIdentity ? name.root : null, needsIdentity ? phone.root : null,
      address.root, region.root, notes.root, payment.root, proofField,
      card('Estimasi', quoteBox), submit)));
  void loadRegions();
}

// ---- Ed Bike / Ed Send / Ed Car order form (WIREFRAMES_FINAL.md §9.5) ------------------------------

const SERVICE_ORDER = {
  BIKE: { code: 'ED_BIKE', label: 'Ed Bike', intro: 'Antar jemput naik motor.' },
  SEND: { code: 'ED_SEND', label: 'Ed Send', intro: 'Kirim barang ke penerima.' },
  CAR: { code: 'ED_CAR', label: 'Ed Car', intro: 'Booking mobil, bisa dijadwalkan.' },
} as const;

function showServiceOrder(kind: keyof typeof SERVICE_ORDER): void {
  const service = SERVICE_ORDER[kind];
  const needsIdentity = !credentials.token;
  const name = field({ name: 'name', label: 'Nama Anda', required: true, maxlength: 120, capitalize: true });
  const phone = field({ name: 'whatsapp', label: 'Nomor WhatsApp', required: true, type: 'tel', inputmode: 'tel', placeholder: '08xxxxxxxxxx' });
  const pickupAddress = field({ name: 'pickup_address', label: kind === 'SEND' ? 'Alamat pengirim / jemput barang' : 'Alamat jemput', required: true, multiline: true, maxlength: 500, capitalize: true });
  const destAddress = field({ name: 'dest_address', label: kind === 'SEND' ? 'Alamat penerima' : 'Alamat tujuan', required: true, multiline: true, maxlength: 500, capitalize: true });
  const region = field({ name: 'region', label: 'Wilayah tujuan', required: true, maxlength: 120, placeholder: 'Ketik nama wilayah…', capitalize: true, hint: 'Ongkir dihitung dari wilayah tujuan.' });
  let regionOptions: RegionOption[] = [];
  attachRegionCombobox(region, () => regionOptions);
  const recipientName = field({ name: 'recipient_name', label: 'Nama penerima', required: true, maxlength: 120, capitalize: true });
  const recipientPhone = field({ name: 'recipient_whatsapp', label: 'WhatsApp penerima', required: true, type: 'tel', inputmode: 'tel', placeholder: '08xxxxxxxxxx' });
  const itemDescription = field({ name: 'item_description', label: 'Detail barang', required: true, multiline: true, maxlength: 1000, capitalize: true, hint: 'Jenis, ukuran, dan berat perkiraan barang.' });
  const passengers = field({ name: 'passenger_count', label: 'Jumlah penumpang', required: true, options: [1, 2, 3, 4, 5, 6].map((count) => ({ value: String(count), label: count + ' orang' })) });
  const schedule = field({ name: 'scheduled_pickup_at', label: 'Jadwal jemput (opsional)', type: 'datetime-local', hint: 'Kosongkan bila ingin dijemput secepatnya. Admin akan menyesuaikan penugasan driver dengan jadwal ini.' });
  const notes = field({ name: 'notes', label: 'Catatan (opsional)', maxlength: 1000, capitalize: true });
  const payment = field({ name: 'payment', label: 'Metode pembayaran', required: true, buttons: true, options: [{ value: 'CASH_COD', label: 'Bayar di tempat' }, { value: 'BANK_TRANSFER', label: 'Transfer bank' }] });
  let paymentProof = '';
  const proofPreview = h('img', { class: 'ce-photo-preview', alt: 'Pratinjau bukti transfer', hidden: true });
  const proofInput = h('input', { type: 'file', accept: 'image/jpeg,image/png', id: 'service-proof-input' });
  const proofField = h('div', { class: 'ce-field', hidden: true }, h('label', { for: 'service-proof-input' }, 'Bukti transfer', h('span', { class: 'ce-required' }, ' *')), proofInput, proofPreview, h('small', { class: 'ce-hint' }, 'Foto bukti transfer (JPG/PNG).'));
  proofInput.addEventListener('change', () => {
    const file = proofInput.files?.[0];
    paymentProof = ''; proofPreview.hidden = true;
    if (!file) return;
    void compressImage(file, 1280, 420_000).then((dataUrl) => { paymentProof = dataUrl; proofPreview.src = dataUrl; proofPreview.hidden = false; }, (error: unknown) => { proofInput.value = ''; toast(error instanceof Error ? error.message : 'Foto tidak dapat diproses.', 'error'); });
  });
  payment.input.addEventListener('change', () => { proofField.hidden = payment.value() !== 'BANK_TRANSFER'; });
  const quoteBox = h('div', { class: 'ce-inline-notice', role: 'status' }, 'Pilih wilayah tujuan untuk melihat estimasi ongkir.');
  const submit = button('Buat Pesanan', { variant: 'primary', icon: 'check', full: true });

  async function refreshQuote(): Promise<void> {
    if (!region.value()) return;
    try {
      const { data } = await post<{ delivery_fee: number; additional_charge: number; total_amount: number }>('marketplace/service-quote', { service_code: service.code, destination_region: region.value() }, { anonymous: true });
      mount(quoteBox, keyValues([['Ongkos', rupiah(data.delivery_fee)], ...(data.additional_charge > 0 ? [['Biaya tambahan', rupiah(data.additional_charge)] as const] : []), ['Total', rupiah(data.total_amount)]]));
    } catch (error) { mount(quoteBox, error instanceof Error ? error.message : 'Estimasi ongkir tidak dapat dimuat.'); }
  }
  region.input.addEventListener('change', () => { void refreshQuote(); });

  submit.addEventListener('click', () => {
    void withBusy(submit, async () => {
      if (needsIdentity) await ensureCustomerSession(name, phone);
      const { data } = await post<{ order_code: string; total_amount: number; delivery_fee: number; portal_url: string; scheduled_pickup_at: string | null }>('customer/service-orders', {
        service_code: service.code,
        pickup: { address: pickupAddress.value() },
        destination: { address: destAddress.value(), region_name: region.value() },
        ...(kind === 'SEND' ? { recipient: { name: recipientName.value(), whatsapp: recipientPhone.value() }, item_description: itemDescription.value() } : {}),
        ...(kind === 'CAR' ? { passenger_count: Number(passengers.value()) || undefined, ...(schedule.value() ? { scheduled_pickup_at: new Date(schedule.value()).toISOString() } : {}) } : {}),
        ...(notes.value() ? { notes: notes.value() } : {}),
        payment_method: payment.value(), ...(payment.value() === 'BANK_TRANSFER' ? { payment_proof: paymentProof } : {}),
      }, { idempotent: true });
      showSuccess({ ...data, promo_discount: 0 }, data.scheduled_pickup_at);
    }, (error) => { toast(error.message, 'error'); });
  });

  mount(root!, h('div', { class: 'ce-stack ce-marketplace' },
    header(service.label, () => { void showBeranda(); }),
    h('p', { class: 'ce-muted' }, service.intro),
    h('form', { class: 'ce-form', novalidate: true },
      needsIdentity ? name.root : null, needsIdentity ? phone.root : null,
      pickupAddress.root, destAddress.root, region.root,
      ...(kind === 'SEND' ? [recipientName.root, recipientPhone.root, itemDescription.root] : []),
      ...(kind === 'CAR' ? [passengers.root, schedule.root] : []),
      notes.root, payment.root, proofField, card('Estimasi', quoteBox), submit)));
  void get<RegionOption[]>('marketplace/service-regions?detail=1', { anonymous: true }).then(({ data }) => { regionOptions = data; }, () => { /* suggestion list stays empty; validation still catches a bad region */ });
}

// ---- Success -----------------------------------------------------------------------------

function showSuccess(order: { order_code: string; total_amount: number; delivery_fee: number; promo_discount: number; portal_url: string }, scheduledPickupAt: string | null = null): void {
  mount(root!, h('div', { class: 'ce-stack ce-marketplace' },
    header('Pesanan Diterima'),
    card('Pesanan ' + order.order_code, keyValues([
      ['Total', rupiah(order.total_amount)], ['Ongkos kirim', rupiah(order.delivery_fee)],
      ...(order.promo_discount > 0 ? [['Diskon promo', '− ' + rupiah(order.promo_discount)] as const] : []),
      ...(scheduledPickupAt ? [['Jadwal jemput', new Date(scheduledPickupAt).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })] as const] : []),
      ['Status', badge('Menunggu admin', 'info', 'bell')],
    ])),
    h('p', { class: 'ce-muted' }, 'Admin kami akan meninjau dan menugaskan driver untuk pesanan Anda.'),
    button('Lihat Detail Pesanan', { variant: 'primary', icon: 'file', full: true, onClick: () => { window.location.href = order.portal_url; } }),
    button('Kembali ke Beranda', { icon: 'package', full: true, onClick: () => { void showBeranda(); } })));
}

void showBeranda();
