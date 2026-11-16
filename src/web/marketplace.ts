import { watchForNewVersion } from './ui/auto-update.js';
import './ui/no-zoom.js';
import { cachedGet, credentials, del, get, post, prefetch, put, restoreSession } from './ui/api.js';
import { badge, button, card, emptyState, errorState, field, keyValues, openDialog, skeleton, toast, withBusy, type Field } from './ui/components.js';
import { h, mount, type Child } from './ui/dom.js';
import { icon } from './ui/icons.js';
import { compressImage } from './ui/files.js';
import { dateTime, rupiah } from './ui/format.js';
import { attachRegionCombobox, type RegionOption } from './ui/region-combobox.js';
import { attachRegionSuggestion } from './ui/region-suggest-ui.js';
import { companyUrl } from './ui/portal.js';
import { addressSuggestions } from './ui/address-suggest.js';
import { customerLoginPanel } from './ui/customer-login.js';
import { installTile } from './ui/install-app.js';
import { customerPushCard } from './ui/push-card.js';
import { gacorBadge, gacorInfoButton } from './ui/gacor-badge.js';
import { categoryArt, merchantArt, serviceArt } from './marketplace-art.js';

type Merchant = { id: string; name: string; slug: string; merchant_type: 'FOOD' | 'SHOP'; area_id: string; rating_summary: { average: number; count: number }; logo_url?: string | null; cover_url?: string | null };
type Branch = { id: string; name: string; address: string; opens_at: string | null; closes_at: string | null; is_open_now: boolean };
type OptionChoice = { id: string; name: string; price_delta: number };
type OptionGroup = { id: string; name: string; selection_type: 'SINGLE' | 'MULTIPLE'; required: boolean; choices: OptionChoice[] };
type Variants = { groups: { name: string; options: string[] }[]; skus: { key: string; label: string; price: number; status: 'ACTIVE' | 'INACTIVE' }[] };
type Product = { id: string; name: string; category: string | null; price: number; description: string | null; option_groups: OptionGroup[]; photo_urls: string[]; variants: Variants | null; from_price: number | null };
type CartLine = { product: Product; quantity: number; chosenChoices: OptionChoice[]; unitPrice: number; sku: { key: string; label: string } | null };
type QuoteLine = { kind: string; label: string; amount: number };
type Quote = { delivery_fee: number; product_subtotal: number; promo_discount: number; promo_name: string | null; total_amount: number; lines: QuoteLine[] };
type Banner = { id: string; image_url: string; merchant: Merchant };

const root = document.getElementById('app');
if (!root) throw new Error('App Container Missing');

/** Every full-page view mounts through here instead of `mount(root!, ...)` directly, so every page change (and
 * everything a form submit leads to) gets the same soft fade-in — one shared animation, not one invented per page. */
function mountPage(node: HTMLElement): void {
  node.classList.add('ce-route-enter');
  mount(root!, node);
}

// The cart is deliberately client-side only and never persisted (AGENTS.md AC-CUS-004: a cart is always an
// estimate; the real order only exists once checkout submits everything through the service layer in one call).
let currentMerchant: Merchant | null = null;
let currentBranch: Branch | null = null;
// Keyed by product id + the sorted chosen choice ids, so "Es Kopi Susu (Large)" and "Es Kopi Susu (Regular)" are
// separate lines — quantity alone cannot tell two different customizations of the same product apart.
const cart = new Map<string, CartLine>();
const cartKey = (productId: string, choiceIds: string[], skuKey = ''): string => productId + '|' + skuKey + '|' + [...choiceIds].sort().join(',');
const cartCount = (): number => [...cart.values()].reduce((sum, line) => sum + line.quantity, 0);
const cartSubtotal = (): number => [...cart.values()].reduce((sum, line) => sum + line.unitPrice * line.quantity, 0);
const cartItemsPayload = () => [...cart.values()].map((line) => ({ product_id: line.product.id, quantity: line.quantity, ...(line.sku ? { sku_key: line.sku.key } : {}), ...(line.chosenChoices.length ? { option_choice_ids: line.chosenChoices.map((choice) => choice.id) } : {}) }));
function resetCart(): void { cart.clear(); currentMerchant = null; currentBranch = null; }

type Accent = 'brand' | 'food' | 'bike' | 'send' | 'shop' | 'car';
const accentOf = (code: string): Accent => (code === 'FOOD' ? 'food' : code === 'BIKE' ? 'bike' : code === 'SEND' ? 'send' : code === 'SHOP' ? 'shop' : code === 'CAR' ? 'car' : 'brand');

function backButton(onBack: () => void): HTMLButtonElement {
  return button(icon('chevron', { size: 18 }), { variant: 'ghost', label: 'Kembali', onClick: onBack });
}

/** White top bar with the back button and the page title (checkout, orders, profile). */
function header(title: string, onBack?: () => void): HTMLElement {
  return h('header', { class: 'ce-mp-bar' }, onBack ? h('span', { class: 'ce-mp-back' }, backButton(onBack)) : null, h('h1', { class: 'ce-mp-bar-title' }, title));
}

/** Coloured top block with the soft four-petal flower ornament at the top right: the service's own colour on Ed Food/Bike/Send/Shop/Car,
 * Cak Ed purple on the Beranda. `extra` (search field) sits inside the block, below the title. */
function hero(title: string, options: { accent?: Accent; onBack?: () => void; intro?: string; brand?: boolean; extra?: HTMLElement } = {}): HTMLElement {
  return h('header', { class: 'ce-mp-hero' + (options.brand ? ' is-brand' : ''), 'data-accent': options.accent ?? 'brand' },
    options.brand ? h('div', { class: 'ce-mp-brand' }, h('span', { class: 'ce-brand-mark', 'aria-hidden': 'true' }), h('strong', null, 'Cak Ed')) : options.onBack ? h('span', { class: 'ce-mp-back' }, backButton(options.onBack)) : null,
    h('h1', { class: 'ce-mp-hero-title' }, title),
    options.intro ? h('p', { class: 'ce-mp-hero-intro' }, options.intro) : null,
    options.extra ?? null);
}

/** Everything below a page's top block, padded like a phone screen. */
function padded(...children: Child[]): HTMLElement { return h('div', { class: 'ce-mp-body ce-stack' }, ...children); }

function hoursBadge(branch: Branch): ReturnType<typeof badge> | null {
  if (!branch.opens_at || !branch.closes_at) return null;
  return branch.is_open_now ? badge('Buka · ' + branch.opens_at + '–' + branch.closes_at, 'success', 'check') : badge('Tutup · Buka ' + branch.opens_at, 'neutral', 'more');
}

function cartBar(onOpen: () => void): HTMLElement | null {
  if (!cart.size) return null;
  return h('div', { class: 'ce-sticky-action ce-cart-float' }, h('div', { class: 'ce-sticky-action-row' },
    h('div', { class: 'ce-stack' }, h('small', null, cartCount() + ' item'), h('strong', { class: 'ce-money' }, rupiah(cartSubtotal()))),
    button('Checkout', { variant: 'primary', icon: 'check', onClick: onOpen })));
}

// ---- Beranda: all Cak Ed services, ala Gojek ------------------------------------------------

const STARS = (average: number): string => '★'.repeat(Math.round(average)) + '☆'.repeat(5 - Math.round(average));
function ratingBadge(summary: Merchant['rating_summary']): HTMLElement | null {
  if (!summary.count) return null;
  return h('small', { class: 'ce-rating-badge' }, STARS(summary.average) + ' ' + summary.average.toFixed(1) + ' (' + summary.count + ')');
}

/** Paid placements Admin has approved (Owner decision, 27 Sep 2026) — silently empty when there are none, since
 * this is promotional, not a core browsing function. Owner decision, 4 Okt 2026: auto-advances like a carousel
 * (every 4s) with dot indicators, but stays a plain scroll-snap strip underneath so a manual swipe still works
 * and immediately takes over the active dot. */
function bannerStrip(): HTMLElement {
  const strip = h('div', { class: 'ce-banner-strip', hidden: true });
  const dots = h('div', { class: 'ce-banner-dots', hidden: true });
  const wrap = h('div', { class: 'ce-banner-carousel' }, strip, dots);
  void get<Banner[]>('public/marketplace/banners', { anonymous: true }).then(({ data }) => {
    if (!data.length) return;
    strip.hidden = false;
    const items = data.map((row, index) => h('button', { type: 'button', class: 'ce-banner-item', 'data-index': String(index), onClick: () => { void showMerchant(row.merchant); } },
      h('img', { src: row.image_url, alt: row.merchant.name, loading: 'lazy' })));
    mount(strip, items);
    if (data.length < 2) return;
    dots.hidden = false;
    const dotNodes = data.map((_row, index) => h('span', { class: 'ce-banner-dot' + (index === 0 ? ' is-on' : '') }));
    mount(dots, dotNodes);
    let active = 0;
    const setActive = (index: number) => { active = index; dotNodes.forEach((dot, dotIndex) => dot.classList.toggle('is-on', dotIndex === index)); };
    let scrollTimer = 0;
    strip.addEventListener('scroll', () => {
      window.clearTimeout(scrollTimer);
      scrollTimer = window.setTimeout(() => {
        const nearest = items.reduce((best, item, index) => Math.abs(item.offsetLeft - strip.scrollLeft) < Math.abs(items[best]!.offsetLeft - strip.scrollLeft) ? index : best, 0);
        setActive(nearest);
      }, 100);
    });
    // The SPA router swaps page content without an unmount hook, so this interval must stop itself
    // once the carousel's own element leaves the document (same pattern as admin-live.ts's map refresh).
    const timer = window.setInterval(() => {
      if (!wrap.isConnected) { window.clearInterval(timer); return; }
      const next = (active + 1) % items.length;
      strip.scrollTo({ left: items[next]!.offsetLeft, behavior: 'smooth' });
      setActive(next);
    }, 4000);
  }, () => {});
  return wrap;
}

const BIG_SERVICES = [
  { code: 'FOOD' as const, label: 'Ed Food', note: 'Pesan Makanan' },
  { code: 'SHOP' as const, label: 'Ed Shop', note: 'Belanja Kebutuhan' },
];
const SMALL_SERVICES = [
  { code: 'BIKE' as const, label: 'Ed Bike' },
  { code: 'SEND' as const, label: 'Ed Send' },
  { code: 'CAR' as const, label: 'Ed Car' },
];

/** Food and Shop are the two big centred cards; Bike/Send/Car sit in one row below without a description. */
function serviceGrid(): HTMLElement {
  return h('section', { class: 'ce-mp-services', 'aria-label': 'Layanan' },
    h('div', { class: 'ce-mp-svc-pair' }, BIG_SERVICES.map((service) => h('button', { type: 'button', class: 'ce-mp-svc-big', onClick: () => { void showBrowse(service.code); } },
      h('span', { class: 'ce-service-icon', 'data-service': service.code.toLowerCase() }, serviceArt(service.code, 34)), h('strong', null, service.label), h('small', null, service.note)))),
    h('div', { class: 'ce-service-grid' }, SMALL_SERVICES.map((service) => h('button', { type: 'button', class: 'ce-service-tile', onClick: () => { void showServiceOrder(service.code); } },
      h('span', { class: 'ce-service-icon', 'data-service': service.code.toLowerCase() }, serviceArt(service.code, 34)), h('span', null, service.label)))));
}

/** A merchant card dominated by a picture: the merchant's front photo, then its logo, then a drawn placeholder
 * that Admin/Merchant replace by uploading a real photo. (The best-selling product photo comes with sales ranking.) */
function merchantCard(merchant: Merchant): HTMLElement {
  const photo = merchant.cover_url || merchant.logo_url;
  const rated = merchant.rating_summary.count > 0;
  return h('article', { class: 'ce-mp-pcard ce-tappable-row', role: 'button', tabindex: '0', onClick: () => { void showMerchant(merchant); } },
    h('div', { class: 'ce-mp-pcard-media', 'data-accent': accentOf(merchant.merchant_type) }, photo ? h('img', { src: photo, alt: '', loading: 'lazy' }) : merchantArt(merchant.name, merchant.merchant_type, 56)),
    h('div', { class: 'ce-mp-pcard-meta' }, h('strong', null, merchant.name),
      rated ? h('span', { class: 'ce-mp-rate' }, icon('star', { size: 13, filled: true }), merchant.rating_summary.average.toFixed(1).replace('.', ',')) : h('small', null, 'Belum Ada Ulasan')));
}

/** A swipeable row of merchants (sorted by rating — the best-seller ranking needs sales data first). */
function merchantRail(title: string, type: 'FOOD' | 'SHOP' | null, query: string, onAll: () => void): HTMLElement {
  const rail = h('div', { class: 'ce-mp-rail' }, skeleton(1));
  void cachedGet<Merchant[]>('marketplace/merchants?' + (type ? 'merchant_type=' + type + '&' : '') + query + '&limit=8').then(({ data }) => {
    if (!data.length) { mount(rail, h('p', { class: 'ce-muted' }, type === 'SHOP' ? 'Belum Ada Toko Yang Siap Menerima Order.' : 'Belum Ada Outlet Yang Siap Menerima Order.')); return; }
    mount(rail, data.map(merchantCard));
  }, () => mount(rail, h('p', { class: 'ce-muted' }, 'Data Tidak Dapat Dimuat.')));
  return h('section', { class: 'ce-stack' },
    h('div', { class: 'ce-row-between' }, h('h2', { class: 'ce-section-title' }, title), h('a', { href: '#', onClick: (event: Event) => { event.preventDefault(); onAll(); } }, 'Lihat Semua')),
    rail);
}

async function showBeranda(): Promise<void> {
  resetCart();
  mountPage(h('div', { class: 'ce-marketplace ce-mp ce-has-bottom-nav' },
    hero('Mau Pesan Apa Hari Ini?', { brand: true }),
    padded(bannerStrip(), serviceGrid(),
      merchantRail('Outlet Paling Laris', 'FOOD', 'sort=rating', () => { void showBrowse('FOOD'); }),
      merchantRail('Toko Paling Laris', 'SHOP', 'sort=rating', () => { void showBrowse('SHOP'); }),
      joinSection()),
    marketplaceBottomNav('beranda')));
  // Warm the lists the bottom tabs open next.
  prefetch(['public/merchant-categories?merchant_type=FOOD', 'marketplace/merchants?merchant_type=FOOD', 'marketplace/merchants?merchant_type=SHOP']);
}

/** Two photo-style cards that invite visitors to become partners, then a quiet translucent "Tentang Cak Ed" footer. */
function joinSection(): HTMLElement {
  const company = companyUrl();
  const partner = (href: string, art: 'BIKE' | 'SHOP', title: string, note: string) => h('a', { class: 'ce-mp-join-card', href },
    h('span', { class: 'ce-mp-join-art', 'data-service': art.toLowerCase(), 'aria-hidden': 'true' }, serviceArt(art, 44)),
    h('strong', null, title), h('small', null, note), h('span', { class: 'ce-mp-join-cta' }, 'Daftar Sekarang'));
  return h('section', { class: 'ce-stack ce-mp-join' },
    h('h2', { class: 'ce-section-title' }, 'Gabung Bersama Cak Ed'),
    h('div', { class: 'ce-mp-join-row' }, partner('/daftar/driver', 'BIKE', 'Mitra Driver', 'Gabung Jadi Driver'), partner('/daftar/merchant', 'SHOP', 'Merchant', 'Jual Lewat Cak Ed')),
    company ? h('a', { class: 'ce-mp-about', href: company }, 'Tentang Cak Ed') : null);
}

// ---- Outlet (Ed Food) and Toko (Ed Shop): separate lists so the two are never confused --------------------

async function showBrowse(type: 'FOOD' | 'SHOP' = 'FOOD', category: { id: string; name: string } | null = null): Promise<void> {
  resetCart();
  let sort: 'rating' | 'newest' | undefined;
  let term = '';
  const noun = type === 'FOOD' ? 'Outlet' : 'Toko';
  const shortcuts = h('div', { class: 'ce-mp-pills', role: 'group', 'aria-label': 'Urutkan' });
  const searchInput = h('input', { type: 'search', class: 'ce-mp-search-input', name: 'q', placeholder: 'Cari ' + noun, 'aria-label': 'Cari ' + noun, autocomplete: 'off' });
  const search = h('label', { class: 'ce-mp-search' }, icon('search', { size: 18 }), searchInput);
  const list = h('div', { class: 'ce-stack' });
  const drawShortcuts = () => mount(shortcuts, ([['rating', 'Rating Tertinggi'], ['newest', 'Baru Buka']] as const).map(([value, label]) => h('button', { type: 'button', class: 'ce-mp-pill', 'aria-pressed': String(sort === value), onClick: () => { sort = sort === value ? undefined : value; drawShortcuts(); void load(); } }, label)));
  let searchTimer = 0;
  searchInput.addEventListener('input', () => { window.clearTimeout(searchTimer); searchTimer = window.setTimeout(() => { term = searchInput.value.trim(); void load(); }, 300); });
  const topBlock = hero(category ? category.name : noun, { accent: 'brand', intro: type === 'FOOD' ? 'Ed Food' : 'Ed Shop', extra: search, onBack: () => { // Older registration links pointed at the portal app with #/daftar; the forms now live at /daftar/driver and /daftar/merchant.
    if (window.location.hash.startsWith('#/daftar')) window.location.replace(window.location.hash.startsWith('#/daftar-merchant') ? '/daftar/merchant' : '/daftar/driver');
    else void showJelajah(); } });

  async function load(): Promise<void> {
    mount(list, skeleton(3));
    try {
      const query = 'marketplace/merchants?merchant_type=' + type + (sort ? '&sort=' + sort : '') + (term ? '&q=' + encodeURIComponent(term) : '') + (category ? '&category_id=' + category.id : '');
      const { data } = await cachedGet<Merchant[]>(query);
      if (!data.length) { mount(list, emptyState('package', 'Belum Ada ' + noun, type === 'FOOD' ? 'Belum Ada Outlet Yang Siap Menerima Order Di Sini.' : 'Belum Ada Toko Yang Siap Menerima Order Di Sini.')); return; }
      mount(list, h('div', { class: 'ce-mp-grid' }, data.map(merchantCard)));
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Data Tidak Dapat Dimuat.', () => { void load(); })); }
  }

  mountPage(h('div', { class: 'ce-marketplace ce-mp ce-has-bottom-nav' }, topBlock,
    padded(h('div', { class: 'ce-mp-filters' }, shortcuts), list), marketplaceBottomNav('jelajah')));
  drawShortcuts();
  void load();
}

// ---- Jelajah: find an outlet or a shop (replaces the Food-only Kategori tab) -------------------------------------

type MerchantCategory = { id: string; name: string };

async function showJelajah(): Promise<void> {
  const searchInput = h('input', { type: 'search', class: 'ce-mp-search-input', name: 'q', placeholder: 'Cari Outlet Atau Toko', 'aria-label': 'Cari Outlet Atau Toko', autocomplete: 'off' });
  const search = h('label', { class: 'ce-mp-search' }, icon('search', { size: 18 }), searchInput);
  const results = h('div', { class: 'ce-stack', hidden: true });
  const grid = h('div', { class: 'ce-mp-cat-grid' }, skeleton(1));
  const sections = h('div', { class: 'ce-stack' },
    h('section', { class: 'ce-stack' },
      h('div', { class: 'ce-row-between' }, h('h2', { class: 'ce-section-title ce-mp-title-tag' }, h('span', { class: 'ce-mp-tag' }, 'Ed Food'), 'Kategori Outlet'), h('a', { href: '#', onClick: (event: Event) => { event.preventDefault(); void showBrowse('FOOD'); } }, 'Semua Outlet')),
      grid),
    h('section', { class: 'ce-stack' },
      h('div', { class: 'ce-row-between' }, h('h2', { class: 'ce-section-title ce-mp-title-tag' }, h('span', { class: 'ce-mp-tag is-shop' }, 'Ed Shop'), 'Kategori Toko'), h('a', { href: '#', onClick: (event: Event) => { event.preventDefault(); void showBrowse('SHOP'); } }, 'Semua Toko')),
      h('div', { class: 'ce-mp-soon' }, icon('shop', { size: 20 }), h('span', null, 'Kategori Toko Menyusul. Sementara, Buka Semua Toko Ed Shop.'))),
    merchantRail('Baru Buka', null, 'sort=newest', () => { void showBrowse('FOOD'); }));
  let searchTimer = 0;
  const runSearch = async (term: string): Promise<void> => {
    sections.hidden = Boolean(term); results.hidden = !term;
    if (!term) return;
    mount(results, skeleton(2));
    try {
      const find = (type: 'FOOD' | 'SHOP') => get<Merchant[]>('marketplace/merchants?merchant_type=' + type + '&q=' + encodeURIComponent(term) + '&limit=20', { anonymous: true });
      const [food, shop] = await Promise.all([find('FOOD'), find('SHOP')]);
      if (searchInput.value.trim() !== term) return; // a newer search replaced this one
      const block = (title: string, rows: Merchant[]) => rows.length ? h('section', { class: 'ce-stack' }, h('h2', { class: 'ce-section-title' }, title), h('div', { class: 'ce-mp-grid' }, rows.map(merchantCard))) : null;
      if (!food.data.length && !shop.data.length) { mount(results, emptyState('search', 'Tidak Ditemukan', 'Coba Kata Kunci Lain.')); return; }
      mount(results, block('Outlet', food.data), block('Toko', shop.data));
    } catch (error) { mount(results, errorState(error instanceof Error ? error.message : 'Data Tidak Dapat Dimuat.', () => { void runSearch(term); })); }
  };
  searchInput.addEventListener('input', () => { window.clearTimeout(searchTimer); searchTimer = window.setTimeout(() => { void runSearch(searchInput.value.trim()); }, 300); });
  mountPage(h('div', { class: 'ce-marketplace ce-mp ce-has-bottom-nav' },
    hero('Jelajah', { accent: 'brand', intro: 'Temukan Outlet Dan Toko Di Sekitar Anda.', extra: search }),
    padded(sections, results), marketplaceBottomNav('jelajah')));
  try {
    const { data } = await cachedGet<MerchantCategory[]>('public/merchant-categories?merchant_type=FOOD');
    const tile = (label: string, index: number, art: SVGElement | null, onOpen: () => void) => h('button', { type: 'button', class: 'ce-mp-cat', 'data-tone': String(index % 5), onClick: onOpen },
      h('span', { class: 'ce-mp-cat-mark', 'aria-hidden': 'true' }, (art ?? label.slice(0, 1).toUpperCase())), h('strong', null, label));
    mount(grid, [tile('Semua', 0, categoryArt(null), () => { void showBrowse('FOOD'); }), ...data.map((category, index) => tile(category.name, index + 1, categoryArt(category.name), () => { void showBrowse('FOOD', category); }))]);
  } catch (error) { mount(grid, errorState(error instanceof Error ? error.message : 'Kategori Tidak Dapat Dimuat.', () => { void showJelajah(); })); }
}

// ---- Promo: the merchant banners Admin approved, as their own tab ------------------------------------------------

async function showPromo(): Promise<void> {
  const list = h('div', { class: 'ce-stack' }, skeleton(2));
  mountPage(h('div', { class: 'ce-marketplace ce-mp ce-has-bottom-nav' },
    hero('Promo', { accent: 'brand', intro: 'Promo Pilihan Dari Merchant Cak Ed.' }), padded(list), marketplaceBottomNav('promo')));
  try {
    const { data } = await get<Banner[]>('public/marketplace/banners', { anonymous: true });
    if (!data.length) { mount(list, emptyState('tag', 'Belum Ada Promo', 'Promo Merchant Akan Muncul Di Sini.')); return; }
    mount(list, data.map((row) => h('button', { type: 'button', class: 'ce-mp-promo-card', onClick: () => { void showMerchant(row.merchant); } },
      h('img', { src: row.image_url, alt: row.merchant.name, loading: 'lazy' }),
      h('span', { class: 'ce-mp-promo-name' }, row.merchant.name))));
  } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Promo Tidak Dapat Dimuat.', () => { void showPromo(); })); }
}

// ---- Merchant: branch + products + cart ------------------------------------------------------

async function showMerchant(merchant: Merchant, branch?: Branch): Promise<void> {
  const body = h('div', { class: 'ce-stack ce-mp-store-page' }, padded(skeleton(4)));
  const bar = h('div');
  mountPage(h('div', { class: 'ce-marketplace ce-mp ce-has-sticky' }, h('span', { class: 'ce-mp-back ce-mp-back-float' }, backButton(() => { void showBrowse(merchant.merchant_type); })), body, bar));
  try {
    if (branch) { currentMerchant = merchant; await loadProducts(branch, body, bar); return; }
    const { data } = await cachedGet<{ merchant: Merchant; branches: Branch[] }>('marketplace/merchants/' + merchant.id + '/branches');
    if (!data.branches.length) { mount(body, padded(h('h2', { class: 'ce-mp-bar-title' }, merchant.name), emptyState('pin', 'Belum Siap Menerima Order', 'Merchant Ini Belum Memiliki Cabang Yang Siap Menerima Order Marketplace.'))); return; }
    currentMerchant = merchant;
    if (data.branches.length === 1) { await loadProducts(data.branches[0]!, body, bar); return; }
    const branchList = h('div', { class: 'ce-list' }, data.branches.map((branch) => h('article', { class: 'ce-list-item ce-tappable-row', role: 'button', tabindex: '0', onClick: () => { void loadProducts(branch, body, bar); } },
      h('div', null, h('strong', null, branch.name), h('small', null, branch.address), hoursBadge(branch)), icon('chevron', { size: 18 }))));
    mount(body, h('div', { class: 'ce-mp-body ce-stack ce-mp-branch-pick' }, h('h2', { class: 'ce-mp-bar-title' }, merchant.name), h('p', { class: 'ce-muted' }, 'Pilih Cabang:'), branchList));
  } catch (error) { mount(body, padded(errorState(error instanceof Error ? error.message : 'Data Tidak Dapat Dimuat.'))); }
}

async function loadProducts(branch: Branch, body: HTMLElement, bar: HTMLElement): Promise<void> {
  currentBranch = branch;
  mount(body, skeleton(4));
  try {
    const { data } = await cachedGet<{ merchant: Merchant; products: Product[] }>('marketplace/branches/' + branch.id + '/products', 20_000);
    const categories = [...new Set(data.products.map((product) => product.category).filter((category): category is string => Boolean(category)))].sort();
    let activeCategory: string | null = null;
    const chips = h('div', { class: 'ce-mp-pills', role: 'group', 'aria-label': 'Kategori Produk' });
    const list = h('div', { class: viewMode === 'grid' ? 'ce-product-grid' : 'ce-list' });
    const modeSwitch = h('div', { class: 'ce-mp-pills', role: 'group', 'aria-label': 'Tampilan Produk' });
    const drawMode = () => mount(modeSwitch, [['grid', 'Grid'], ['list', 'List']].map(([value, label]) => h('button', { type: 'button', class: 'ce-mp-pill', 'aria-pressed': String(viewMode === value), onClick: () => { setViewMode(value as 'grid' | 'list'); list.className = viewMode === 'grid' ? 'ce-product-grid' : 'ce-list'; drawMode(); drawList(); } }, label)));
    const drawChips = () => mount(chips, [null, ...categories].map((category) => h('button', { type: 'button', class: 'ce-mp-pill', 'aria-pressed': String(activeCategory === category), onClick: () => { activeCategory = category; drawChips(); drawList(); } }, category ?? 'Semua')));
    const drawList = () => {
      const filtered = activeCategory ? data.products.filter((product) => product.category === activeCategory) : data.products;
      mount(list);
      if (!filtered.length) list.append(emptyState('package', 'Belum Ada Produk', 'Cabang Ini Belum Menambahkan Produk.'));
      for (const product of filtered) list.append(productRow(product, () => mount(bar, cartBar(() => void showCheckout()))));
    };
    const floatingBack = (): HTMLElement | null => document.querySelector<HTMLElement>('.ce-mp-back-float');
    const drawStore = (): void => {
      floatingBack()?.removeAttribute('hidden');
      mount(body,
        storeHeader(data.merchant, branch),
        padded(
          h('div', { class: 'ce-row-between' }, h('p', { class: 'ce-muted' }, branch.address), hoursBadge(branch)),
          categories.length > 1 ? h('div', { class: 'ce-row-between' }, chips, h('a', { href: '#', class: 'ce-mp-link', onClick: (event: Event) => { event.preventDefault(); drawCategories(); } }, 'Semua Kategori')) : null,
          h('div', { class: 'ce-row-between' }, h('small', { class: 'ce-hint' }, 'Tampilan'), modeSwitch),
          list));
      drawMode();
      if (categories.length > 1) drawChips();
      drawList();
    };
    // Category grid (Kategori screen of the design): one tile per product category with its product count; a tap
    // returns to the store filtered on that category.
    const drawCategories = (): void => {
      floatingBack()?.setAttribute('hidden', '');
      const tiles = categories.map((category, index) => h('button', { type: 'button', class: 'ce-mp-cat', 'data-tone': String(index % 5), onClick: () => { activeCategory = category; drawStore(); } },
        h('span', { class: 'ce-mp-cat-mark', 'aria-hidden': 'true' }, category.slice(0, 1).toUpperCase()),
        h('strong', null, category), h('small', null, data.products.filter((product) => product.category === category).length + ' produk')));
      mount(body, header(data.merchant.name, drawStore), padded(h('p', { class: 'ce-muted' }, 'Pilih Kategori Produk'), h('div', { class: 'ce-mp-cat-grid' }, tiles)));
    };
    drawStore();
    mount(bar, cartBar(() => void showCheckout()));
  } catch (error) { mount(body, padded(errorState(error instanceof Error ? error.message : 'Data Tidak Dapat Dimuat.'))); }
}

/** Facebook-style store top: cover photo (the merchant's front photo), round profile photo (the logo), name, and category. */
function storeHeader(merchant: Merchant & { logo_url?: string | null; cover_url?: string | null }, branch: Branch): HTMLElement {
  const cover = merchant.cover_url ? h('img', { class: 'ce-store-cover-img', src: merchant.cover_url, alt: '' }) : h('div', { class: 'ce-store-cover-fallback', 'aria-hidden': 'true' });
  const logo = merchant.logo_url ? h('img', { src: merchant.logo_url, alt: '' }) : h('span', null, merchant.name.split(/\s+/).slice(0, 2).map((word) => word[0]?.toUpperCase() ?? '').join(''));
  return h('section', { class: 'ce-store', 'data-accent': accentOf(merchant.merchant_type) },
    h('div', { class: 'ce-store-cover' }, cover),
    h('div', { class: 'ce-store-id' },
      h('div', { class: 'ce-store-avatar' }, logo),
      h('div', { class: 'ce-store-name' }, h('h2', null, merchant.name), h('small', null, (merchant.merchant_type === 'FOOD' ? 'Ed Food' : 'Ed Shop') + ' · ' + branch.name), ratingBadge(merchant.rating_summary))));
}

const VIEW_MODE_KEY = 'cak-ed-store-view';
let viewMode: 'grid' | 'list' = (() => { try { return sessionStorage.getItem(VIEW_MODE_KEY) === 'grid' ? 'grid' : 'list'; } catch { return 'list'; } })();
function setViewMode(mode: 'grid' | 'list'): void {
  viewMode = mode;
  try { sessionStorage.setItem(VIEW_MODE_KEY, mode); } catch { /* the visitor's choice only lasts this visit when storage is blocked */ }
}

/** The quantity stepper: one box with − and + flush against the number (Owner decision, 5 Okt 2026). */
function quantityBox(current: number, onChange: (next: number) => void): HTMLElement {
  const qty = h('strong', { 'aria-live': 'polite' }, String(current));
  const box = h('div', { class: 'ce-stepper ce-qty-box' },
    button(icon('minus', { size: 16 }), { size: 'sm', label: 'Kurangi', onClick: () => onChange(Number(qty.textContent) - 1) }),
    qty,
    button(icon('plus', { size: 16 }), { size: 'sm', variant: 'primary', label: 'Tambah', onClick: () => onChange(Number(qty.textContent) + 1) }));
  return box;
}

/** A product card or row. Plain products get the quantity box straight away; products with variations open the
 * combination picker, since the price and the cart line depend on the chosen combination. */
function productRow(product: Product, onChange: () => void): HTMLElement {
  const hasVariants = Boolean(product.variants && product.variants.skus.length);
  const photo = product.photo_urls[0];
  const image = photo ? h('img', { class: 'ce-product-photo', src: photo, alt: '', loading: 'lazy' }) : h('div', { class: 'ce-product-photo ce-product-photo-empty', 'aria-hidden': 'true' }, icon('package', { size: 24 }));
  const shownPrice = hasVariants ? product.from_price : product.price;
  const priceText = hasVariants ? (shownPrice === null ? 'Habis' : 'Mulai Dari ' + rupiah(shownPrice)) : rupiah(product.price);
  const plainKey = cartKey(product.id, []);
  const plainStepper = () => quantityBox(cart.get(plainKey)?.quantity ?? 0, (next) => {
    if (next <= 0) cart.delete(plainKey); else cart.set(plainKey, { product, quantity: next, chosenChoices: [], unitPrice: product.price, sku: null });
    mount(stepperHost, plainStepper());
    onChange();
  });
  const stepperHost = h('div', { class: 'ce-product-action' }, hasVariants
    ? button('Pilih Varian', { size: 'sm', variant: 'primary', icon: 'plus', full: viewMode === 'grid', onClick: (event) => { event.stopPropagation(); openVariantPicker(product, onChange); } })
    : product.option_groups.length
      ? button('Pilih', { size: 'sm', variant: 'primary', icon: 'plus', full: viewMode === 'grid', onClick: (event) => { event.stopPropagation(); openCustomize(product, onChange); } })
      : plainStepper());
  if (hasVariants || product.option_groups.length) {
    return h('article', { class: viewMode === 'grid' ? 'ce-product-card' : 'ce-product-row', role: 'button', tabindex: '0', onClick: () => hasVariants ? openVariantPicker(product, onChange) : openCustomize(product, onChange) },
      image, h('div', { class: 'ce-product-text' }, h('strong', null, product.name), product.category ? h('small', null, product.category) : null, h('strong', { class: 'ce-money' }, priceText)), stepperHost);
  }
  return h('article', { class: viewMode === 'grid' ? 'ce-product-card' : 'ce-product-row' },
    image, h('div', { class: 'ce-product-text' }, h('strong', null, product.name), product.category ? h('small', null, product.category) : null, h('strong', { class: 'ce-money' }, priceText)), stepperHost);
}

/** Variation picker: one group of options at a time per row, the price of the chosen combination, unsold combinations
 * shown as Habis and not selectable. Adds one cart line per combination and quantity. */
function openVariantPicker(product: Product, onAdded: () => void): void {
  const variants = product.variants!;
  const picks = new Map<string, string>();
  const quantity = { value: 1 };
  const priceNode = h('strong', { class: 'ce-money' });
  const note = h('small', { class: 'ce-hint', role: 'status' });
  const addButton = button('Tambah Ke Keranjang', { variant: 'primary', icon: 'plus', full: true });
  const groupHost = h('div', { class: 'ce-stack' });
  const qtyHost = h('div');

  const comboKey = (): string | null => (variants.groups.every((group) => picks.has(group.name)) ? variants.groups.map((group) => picks.get(group.name)!).join('|') : null);
  const sku = () => { const key = comboKey(); return key ? variants.skus.find((row) => row.key === key) ?? null : null; };
  const refresh = (): void => {
    const current = sku();
    if (!comboKey()) { priceNode.textContent = '—'; note.textContent = 'Pilih Satu Opsi Di Setiap Grup.'; addButton.toggleAttribute('disabled', true); }
    else if (!current || current.status !== 'ACTIVE') { priceNode.textContent = 'Habis'; note.textContent = 'Kombinasi Ini Tidak Tersedia. Pilih Kombinasi Lain.'; addButton.toggleAttribute('disabled', true); }
    else { priceNode.textContent = rupiah(current.price); note.textContent = current.label; addButton.toggleAttribute('disabled', false); }
    // Options are shown as they are sold: a combination that is not available shows "Habis" for the option that would make it.
    for (const group of variants.groups) {
      const others = variants.groups.filter((item) => item !== group).map((item) => picks.get(item.name));
      const row = groupHost.querySelector('[data-group="' + group.name + '"]');
      row?.querySelectorAll<HTMLButtonElement>('button[data-option]').forEach((button) => {
        const option = button.dataset.option!;
        const combo = variants.groups.map((item) => (item === group ? option : picks.get(item.name) ?? '')).join('|');
        const entry = variants.skus.find((item) => item.key === combo);
        const soldOut = !entry || entry.status !== 'ACTIVE';
        button.setAttribute('aria-pressed', String(picks.get(group.name) === option));
        const decided = others.every((value) => value !== undefined);
        button.classList.toggle('is-soldout', soldOut && decided);
        // A combination that is not sold cannot be picked once the other groups are decided.
        (button as HTMLButtonElement).disabled = soldOut && decided;
      });
    }
  };
  mount(groupHost, variants.groups.map((group) => h('div', { class: 'ce-variant-group', 'data-group': group.name },
    h('h3', null, group.name),
    h('div', { class: 'ce-tabs', role: 'group', 'aria-label': group.name }, group.options.map((option) => h('button', { type: 'button', class: 'ce-tab', 'data-option': option, 'aria-pressed': 'false', onClick: () => {
      picks.set(group.name, option);
      refresh();
    } }, option)))),
  ));
  const renderQty = (): void => mount(qtyHost, quantityBox(quantity.value, (next) => { quantity.value = Math.max(1, next); renderQty(); }));
  renderQty();
  addButton.addEventListener('click', () => {
    const current = sku();
    if (!current || current.status !== 'ACTIVE') return;
    const key = cartKey(product.id, [], current.key);
    const existing = cart.get(key);
    cart.set(key, { product, quantity: (existing?.quantity ?? 0) + quantity.value, chosenChoices: [], unitPrice: current.price, sku: { key: current.key, label: current.label } });
    toast('Ditambahkan Ke Keranjang.', 'success');
    onAdded();
  });
  openDialog({
    title: product.name, variant: 'sheet',
    body: [groupHost, h('div', { class: 'ce-row-between' }, h('span', null, 'Harga'), priceNode), note, qtyHost],
    footer: addButton,
  });
  refresh();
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
    ...groupInputs.map(({ group, rows }) => h('div', { class: 'ce-mp-opt-group', role: group.selection_type === 'SINGLE' ? 'radiogroup' : 'group', 'aria-label': group.name },
      h('strong', { class: 'ce-mp-opt-title' }, group.name, group.required ? h('span', { class: 'ce-required' }, ' *') : null),
      rows.map(({ choice, input }) => {
        input.addEventListener('change', updateTotal);
        return h('label', { class: 'ce-mp-opt' }, input, h('span', { class: 'ce-mp-opt-name' }, choice.name), choice.price_delta > 0 ? h('span', { class: 'ce-mp-opt-price' }, '+' + rupiah(choice.price_delta)) : null);
      }))),
    h('div', { class: 'ce-row-between ce-mp-opt-qty' }, h('span', null, 'Jumlah'), h('div', { class: 'ce-qty-stepper' },
      button(icon('minus', { size: 16 }), { size: 'sm', label: 'Kurangi', onClick: () => { if (quantity.value > 1) { quantity.value -= 1; qtyLabel.textContent = String(quantity.value); updateTotal(); } } }),
      qtyLabel,
      button(icon('plus', { size: 16 }), { size: 'sm', label: 'Tambah', onClick: () => { quantity.value += 1; qtyLabel.textContent = String(quantity.value); updateTotal(); } }))),
    h('div', { class: 'ce-row-between' }, h('span', null, 'Total'), total));
  const addBtn = button('Tambah Ke Keranjang', { variant: 'primary', icon: 'check', full: true });
  addBtn.addEventListener('click', () => {
    const chosen = groupInputs.flatMap((g) => g.rows.filter((row) => row.input.checked).map((row) => row.choice));
    const missingRequired = groupInputs.find((g) => g.group.required && !g.rows.some((row) => row.input.checked));
    if (missingRequired) { toast('Pilih ' + missingRequired.group.name + ' Terlebih Dahulu.', 'error'); return; }
    const key = cartKey(product.id, chosen.map((choice) => choice.id));
    const existing = cart.get(key);
    const unitPrice = product.price + chosen.reduce((sum, choice) => sum + choice.price_delta, 0);
    cart.set(key, { product, quantity: (existing?.quantity ?? 0) + quantity.value, chosenChoices: chosen, unitPrice, sku: null });
    dialog.close();
    onAdded();
  });
  const dialog = openDialog({ title: product.name, body, footer: addBtn });
  updateTotal();
}

// ---- Saved addresses: up to three slots per customer (Rumah, Kantor, Sekolah, Lainnya) ----------------------------

type SavedAddress = { slot: number; label: string; address: string; region_name: string };
const ADDRESS_LABELS = [['RUMAH', 'Rumah'], ['KANTOR', 'Kantor'], ['SEKOLAH', 'Sekolah'], ['LAINNYA', 'Lainnya']] as const;
const addressLabelText = (value: string): string => ADDRESS_LABELS.find(([code]) => code === value)?.[1] ?? value;

let savedAddresses: Promise<SavedAddress[]> | null = null;
function loadSavedAddresses(force = false): Promise<SavedAddress[]> {
  if (!credentials.token) return Promise.resolve([]);
  if (force || !savedAddresses) savedAddresses = get<SavedAddress[]>('customer/addresses').then(({ data }) => data, () => []);
  return savedAddresses;
}

/** Where a trip starts or ends: one row of chips (the saved addresses, then "Ketik Sendiri"). A saved address fills
 * the form and shows one compact confirmation line (so the customer can check it is the right place); the address
 * and region fields only appear when the customer types an address themselves. Guests without saved addresses just
 * see the fields. */
function addressPicker(options: { label: string; address: Field; region: Field; manualFirst?: boolean }): HTMLElement {
  const { address, region } = options;
  const chips = h('div', { class: 'ce-mp-pills', role: 'group', 'aria-label': options.label, hidden: true });
  const head = h('div', { class: 'ce-row-between', hidden: true }, h('strong', { class: 'ce-mp-picker-label' }, options.label), h('a', { href: '#', onClick: (event: Event) => { event.preventDefault(); void showProfil(); } }, 'Kelola'));
  const summary = h('div', { class: 'ce-mp-conf', role: 'status', hidden: true });
  const fields = h('div', { class: 'ce-stack' }, address.root, region.root);
  let rows: SavedAddress[] = [];
  let current = -1; // -1 = the customer types the address
  const fire = (): void => { address.input.dispatchEvent(new Event('input', { bubbles: true })); region.input.dispatchEvent(new Event('change', { bubbles: true })); };
  const draw = (): void => mount(chips, [...rows.map((row, index) => [addressLabelText(row.label), index] as const), ['Ketik Sendiri', -1] as const].map(([text, index]) =>
    h('button', { type: 'button', class: 'ce-mp-pill', 'aria-pressed': String(current === index), onClick: () => choose(index) }, text)));
  const choose = (index: number): void => {
    const wasSaved = current >= 0;
    current = index;
    const row = rows[index];
    if (row) {
      address.input.value = row.address; region.input.value = row.region_name; fire();
      mount(summary, icon('check', { size: 16 }), h('div', null, h('strong', null, row.address), h('small', null, addressLabelText(row.label) + ' · Wilayah ' + row.region_name)));
    } else if (wasSaved) { address.input.value = ''; region.input.value = ''; fire(); }
    summary.hidden = !row;
    fields.hidden = Boolean(row);
    draw();
  };
  void loadSavedAddresses().then((found) => {
    if (!found.length) return;
    rows = found;
    head.hidden = false; chips.hidden = false;
    choose(options.manualFirst || address.value() ? -1 : 0);
  });
  return h('div', { class: 'ce-stack ce-mp-picker' }, head, chips, summary, fields);
}

function openAddressDialog(slot: number, current: SavedAddress | undefined, onDone: () => void): void {
  const label = field({ name: 'label', label: 'Label Alamat', required: true, buttons: true, options: ADDRESS_LABELS.map(([value, text]) => ({ value, label: text })) });
  const address = addressSuggestions(field({ name: 'address', label: 'Alamat Lengkap', required: true, multiline: true, maxlength: 500, capitalize: true }));
  const region = field({ name: 'region', label: 'Wilayah', required: true, maxlength: 120, placeholder: 'Ketik Nama Wilayah…', capitalize: true });
  let regionOptions: RegionOption[] = [];
  attachRegionCombobox(region, () => regionOptions);
  attachRegionSuggestion(address, region, () => regionOptions.map((option) => option.name), { quietWhenNone: true });
  void get<RegionOption[]>('marketplace/service-regions?detail=1', { anonymous: true }).then(({ data }) => { regionOptions = data; }, () => { /* the list just stays empty */ });
  if (current) {
    label.input.value = current.label; address.input.value = current.address; region.input.value = current.region_name;
    label.input.dispatchEvent(new Event('change', { bubbles: true }));
  }
  const save = button('Simpan Alamat', { variant: 'primary', icon: 'check', full: true });
  const remove = current ? button('Hapus Alamat', { variant: 'ghost', full: true }) : null;
  const dialog = openDialog({ title: 'Alamat ' + slot, variant: 'sheet', body: [label.root, address.root, region.root], footer: h('div', { class: 'ce-stack ce-mp-dialog-actions' }, save, remove) });
  save.addEventListener('click', () => {
    const parts = [label, address, region];
    for (const part of parts) part.setError(null);
    const missing = parts.filter((part) => part.value() === '');
    if (missing.length) { for (const part of missing) part.setError('Wajib Diisi.'); missing[0]!.input.focus(); return; }
    void withBusy(save, async () => {
      await put('customer/addresses/' + slot, { label: label.value(), address: address.value(), region_name: region.value() });
      toast('Alamat Disimpan.', 'success');
      dialog.close();
      onDone();
    }, (error) => { toast(error.message, 'error'); });
  });
  remove?.addEventListener('click', () => {
    void withBusy(remove, async () => {
      await del('customer/addresses/' + slot);
      toast('Alamat Dihapus.', 'success');
      dialog.close();
      onDone();
    }, (error) => { toast(error.message, 'error'); });
  });
}

/** The three slots as a card on Profil: a filled slot shows its label and address, an empty one invites adding. */
function addressCard(): HTMLElement {
  const list = h('div', { class: 'ce-mp-slots' }, skeleton(1));
  const draw = async (): Promise<void> => {
    const rows = await loadSavedAddresses(true);
    mount(list, [1, 2, 3].map((slot) => {
      const row = rows.find((item) => item.slot === slot);
      return h('div', { class: 'ce-mp-slot' },
        h('div', { class: 'ce-mp-slot-text' }, h('strong', null, row ? addressLabelText(row.label) : 'Alamat ' + slot), h('small', null, row ? row.address + ' · ' + row.region_name : 'Belum Diisi')),
        button(row ? 'Ubah' : 'Isi', { size: 'sm', onClick: () => { openAddressDialog(slot, row, () => { void draw(); }); } }));
    }));
  };
  void draw();
  return card('Alamat Saya', h('div', { class: 'ce-stack' }, h('small', { class: 'ce-hint' }, 'Sampai 3 Alamat, Bisa Dipilih Saat Memesan.'), list));
}

// ---- Checkout --------------------------------------------------------------------------------

/** Signed-in Customer: a read-only card with the name and WhatsApp number the order is placed under, in place of
 * the two identity fields. Stays empty for a guest session or when the profile cannot be read (the order still
 * goes through on the session). */
function identityCard(): HTMLElement {
  const slot = h('div', { class: 'ce-mp-identity-slot' });
  if (!credentials.token) return slot;
  void get<{ display_name: string; whatsapp_number?: string; customer_id: string | null; guest: boolean }>('auth/me').then(({ data }) => {
    if (data.guest || !data.customer_id || !data.display_name) return;
    mount(slot, h('section', { class: 'ce-mp-card ce-mp-identity', 'aria-label': 'Data Pemesan' },
      h('span', { class: 'ce-mp-avatar', 'aria-hidden': 'true' }, data.display_name.trim().slice(0, 1).toUpperCase() || '?'),
      h('div', null, h('small', null, 'Data Pemesan'), h('strong', null, data.display_name), data.whatsapp_number ? h('span', null, data.whatsapp_number) : null)));
  }, () => { /* no card; the order is still placed under the session */ });
  return slot;
}

async function ensureCustomerSession(name: Field, phone: Field): Promise<void> {
  if (credentials.token) return;
  const { data } = await post<{ session: { access_token: string; expires_at: string } }>('auth/guest', { whatsapp_number: phone.value(), name: name.value() }, { anonymous: true });
  credentials.set(data.session.access_token, data.session.expires_at);
}

// ---- Pilih driver (Cak Ed, 13 Nov 2026) --------------------------------------------------------

type Gender = 'L' | 'P';
const GENDER_LABEL: Record<Gender, string> = { L: 'Laki-Laki', P: 'Perempuan' };
type DriverChoice = { id: string; name: string; gender: Gender | null; is_gacor: boolean; rating: { average: number; count: number; is_new?: boolean } | null; status: 'READY' | 'BUSY'; active_orders: number; wait_minutes: number | null; wait_region: string | null };
type DriverList = { drivers: DriverChoice[]; gender_counts: { all: number; L: number; P: number } };
type RequestResult = { name: string | null; offer: 'SENT' | 'FALLBACK' | null };

/** The customer may pick an ON BID driver and/or a gender. A driver still on the road needs an explicit "Bersedia Menunggu" first, showing the estimated minutes. */
function driverChoiceCard(branchId: string, region: Field) {
  let gender: Gender | '' = '';
  let chosen: DriverChoice | null = null;
  let data: DriverList | null = null;
  let failed = false;
  let ticket = 0;
  const tabs = h('div', { class: 'ce-tabs ce-mp-gender', role: 'group', 'aria-label': 'Gender Driver' });
  const notice = h('div', { class: 'ce-inline-notice ce-mp-driver-note', role: 'status', hidden: true });
  const listHead = h('div', { class: 'ce-row-between', hidden: true });
  const list = h('div', { class: 'ce-mp-drivers' });
  const picked = h('div', { class: 'ce-mp-conf', role: 'status', hidden: true });
  const root = h('section', { class: 'ce-mp-card', hidden: true },
    h('h2', null, 'Pilih Driver'),
    h('small', { class: 'ce-hint' }, 'Opsional. Tidak Memilih? Sistem Akan Mencarikan Driver Untuk Anda.'),
    h('strong', { class: 'ce-mp-picker-label' }, 'Gender Driver'), tabs, notice, listHead, list, picked);

  const waitText = (driver: DriverChoice): string => (driver.status === 'READY' ? 'Siap' : driver.wait_minutes === null ? 'Sibuk' : '± ' + driver.wait_minutes + ' Mnt');

  function pick(driver: DriverChoice): void {
    if (chosen?.id === driver.id) { chosen = null; draw(); return; }
    if (driver.status === 'READY') { chosen = driver; draw(); return; }
    const dialog = openDialog({
      title: 'Driver Masih Mengantar', variant: 'sheet',
      body: h('div', { class: 'ce-stack' },
        driver.wait_minutes !== null
          ? h('div', { class: 'ce-mp-wait' }, h('small', null, 'Perkiraan Perlu Menunggu'), h('strong', { class: 'ce-mp-wait-big' }, '± ' + driver.wait_minutes + ' Menit'),
            driver.wait_region ? h('small', { class: 'ce-muted' }, 'Berdasarkan Kebiasaan Driver Menyelesaikan Order Di Wilayah ' + driver.wait_region + '.') : null)
          : h('p', { class: 'ce-muted' }, 'Perkiraan Waktu Tunggu Belum Tersedia Karena Data Belum Cukup.'),
        h('p', { class: 'ce-muted' }, 'Setelah Pesanan Dibuat, ' + driver.name + ' Langsung Menerima Notifikasi Dan Menjemput Setelah Order Sebelumnya Selesai.')),
      footer: h('div', { class: 'ce-stack ce-mp-dialog-actions' },
        button('Bersedia Menunggu', { variant: 'primary', full: true, onClick: () => { chosen = driver; draw(); dialog.close(); } }),
        button('Pilih Driver Lain', { full: true, onClick: () => dialog.close() })),
    });
  }

  function draw(): void {
    const counts = data?.gender_counts;
    mount(tabs, ([['', 'Semua', counts?.all], ['L', 'Laki-Laki', counts?.L], ['P', 'Perempuan', counts?.P]] as const).map(([value, label, count]) =>
      h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(gender === value), onClick: () => { gender = value; chosen = null; draw(); void load(); } }, count === undefined ? label : label + ' (' + count + ')')));
    const shown = data?.drivers ?? [];
    let message = '';
    if (failed) message = 'Daftar Driver Belum Dapat Dimuat. Anda Tetap Bisa Membuat Pesanan Tanpa Memilih Driver.';
    else if (data && gender && counts![gender] === 0) {
      const other: Gender = gender === 'L' ? 'P' : 'L';
      message = 'Driver ' + GENDER_LABEL[gender] + ' Belum Ada Yang ON BID.' + (counts![other] > 0 ? ' Saat Ini ' + counts![other] + ' Driver ' + GENDER_LABEL[other] + ' Tersedia.' : '');
    } else if (data && gender && !chosen) message = counts![gender] + ' Driver ' + GENDER_LABEL[gender] + ' ON BID. Sistem Akan Mencarikan Driver ' + GENDER_LABEL[gender] + ' Untuk Pesanan Anda.';
    else if (data && !gender && counts!.all === 0) message = 'Belum Ada Driver Yang ON BID Saat Ini. Pesanan Tetap Diteruskan Ke Admin.';
    notice.hidden = !message;
    notice.textContent = message;
    notice.classList.toggle('ce-inline-notice-danger', Boolean(data && gender && counts![gender] === 0));
    listHead.hidden = !shown.length;
    mount(listHead, h('strong', { class: 'ce-mp-picker-label' }, 'Driver ON BID'), shown.some((driver) => driver.is_gacor) ? h('span', { class: 'ce-mp-gacor-legend' }, gacorBadge(22), gacorInfoButton()) : null);
    mount(list, shown.map((driver) => h('button', { type: 'button', class: 'ce-mp-driver', 'aria-pressed': String(chosen?.id === driver.id), onClick: () => pick(driver) },
      h('span', { class: 'ce-mp-driver-av', 'aria-hidden': 'true' }, driver.name.slice(0, 2).toUpperCase()),
      h('span', { class: 'ce-mp-driver-text' },
        h('strong', null, driver.name, driver.is_gacor ? h('span', { class: 'ce-mp-driver-gacor' }, gacorBadge(20)) : null),
        h('small', null, [driver.gender ? GENDER_LABEL[driver.gender] : null, driver.rating ? (driver.rating.is_new ? 'Driver Baru' : 'Rating ' + driver.rating.average.toFixed(1).replace('.', ',')) : null].filter(Boolean).join(' · ') || 'Driver')),
      h('span', { class: 'ce-mp-driver-state', 'data-state': driver.status }, waitText(driver)))));
    picked.hidden = !chosen;
    if (chosen) mount(picked, icon('check', { size: 16 }), h('div', null, h('strong', null, 'Driver Pilihan: ' + chosen.name), chosen.status === 'BUSY' ? h('small', null, chosen.wait_minutes === null ? 'Bersedia Menunggu' : 'Bersedia Menunggu ± ' + chosen.wait_minutes + ' Menit') : h('small', null, 'Siap Menerima Pesanan'))); else mount(picked, []);
  }

  async function load(): Promise<void> {
    const value = region.value();
    if (!value) { root.hidden = true; chosen = null; return; }
    root.hidden = false;
    const mine = ++ticket;
    try {
      const { data: next } = await post<DriverList>('marketplace/drivers', { merchant_branch_id: branchId, destination_region: value, ...(gender ? { gender } : {}) }, { anonymous: true });
      if (mine !== ticket) return;
      data = next; failed = false;
      if (chosen) {
        const still = next.drivers.find((driver) => driver.id === chosen!.id);
        if (!still) toast('Driver Pilihan Anda Sudah Tidak Tersedia.', 'error');
        chosen = still ?? null;
      }
    } catch { if (mine !== ticket) return; data = null; failed = true; chosen = null; }
    draw();
  }
  draw();

  return {
    root, load,
    selection: (): { driverId?: string; gender?: Gender } => ({ ...(chosen ? { driverId: chosen.id } : {}), ...(gender ? { gender } : {}) }),
    /** A reason the order cannot go out with the current choice, or null. */
    problem: (): string | null => (data && gender && data.gender_counts[gender] === 0 ? 'Belum Ada Driver ' + GENDER_LABEL[gender] + ' Yang ON BID. Pilih Gender Lain Atau Semua.' : null),
    result: (): string | null => chosen?.name ?? null,
  };
}

async function showCheckout(): Promise<void> {
  if (!currentMerchant || !currentBranch || !cart.size) { void showBeranda(); return; }
  await restoreSession();
  const merchant = currentMerchant;
  const branch = currentBranch;
  const needsIdentity = !credentials.token;
  const name = field({ name: 'name', label: 'Nama Anda', required: true, maxlength: 120, capitalize: true });
  const phone = field({ name: 'whatsapp', label: 'Nomor WhatsApp', required: true, type: 'tel', inputmode: 'tel', placeholder: '08xxxxxxxxxx' });
  const address = addressSuggestions(field({ name: 'address', label: 'Alamat Lengkap', required: true, multiline: true, maxlength: 500, capitalize: true }));
  // A plain <select> would dump thousands of desa/kelurahan into one dropdown — unusable on a phone, so it is a
  // text field with a Desa/Kelurahan combobox that filters from the first letter and lists LAMKOT regions first.
  const region = field({ name: 'region', label: 'Wilayah', required: true, maxlength: 120, placeholder: 'Ketik Nama Wilayah…', capitalize: true });
  let regionOptions: RegionOption[] = [];
  attachRegionCombobox(region, () => regionOptions);
  attachRegionSuggestion(address, region, () => regionOptions.map((option) => option.name), { quietWhenNone: true });
  const notes = field({ name: 'notes', label: 'Catatan (Opsional)', maxlength: 1000, capitalize: true });
  const payment = field({ name: 'payment', label: 'Metode Pembayaran', required: true, buttons: true, options: [{ value: 'CASH_COD', label: 'Bayar Di Tempat' }, { value: 'BANK_TRANSFER', label: 'Transfer Bank' }] });
  let paymentProof = '';
  const proofPreview = h('img', { class: 'ce-photo-preview', alt: 'Pratinjau Bukti Transfer', hidden: true });
  const proofInput = h('input', { type: 'file', accept: 'image/jpeg,image/png', id: 'marketplace-proof-input' });
  const proofField = h('div', { class: 'ce-field', hidden: true }, h('label', { for: 'marketplace-proof-input' }, 'Bukti Transfer', h('span', { class: 'ce-required' }, ' *')), proofInput, proofPreview, h('small', { class: 'ce-hint' }, 'Foto Bukti Transfer (JPG/PNG).'));
  proofInput.addEventListener('change', () => {
    const file = proofInput.files?.[0];
    paymentProof = ''; proofPreview.hidden = true;
    if (!file) return;
    void compressImage(file, 1280, 420_000).then((dataUrl) => { paymentProof = dataUrl; proofPreview.src = dataUrl; proofPreview.hidden = false; }, (error: unknown) => { proofInput.value = ''; toast(error instanceof Error ? error.message : 'Foto Tidak Dapat Diproses.', 'error'); });
  });
  payment.input.addEventListener('change', () => { proofField.hidden = payment.value() !== 'BANK_TRANSFER'; });
  const quoteBox = h('div', { class: 'ce-mp-quote', role: 'status' });
  const summary = h('div', { class: 'ce-inline-notice', role: 'alert', hidden: true });
  const submitLabel = h('span', null, 'Buat Pesanan');
  const submit = button(submitLabel, { variant: 'primary', type: 'submit', icon: 'check', full: true });
  const all: Field[] = [...(needsIdentity ? [name, phone] : []), address, region, notes, payment];
  let quoted = false;
  const driverCard = driverChoiceCard(branch.id, region);

  // The cart lives on this page: each line keeps its own quantity box and the estimate follows every change.
  const lines = h('div', { class: 'ce-mp-lines' });
  const drawLines = (): void => {
    mount(lines, [...cart.entries()].map(([key, line]) => {
      const detail = line.sku?.label ?? line.chosenChoices.map((choice) => choice.name).join(', ');
      const total = h('strong', { class: 'ce-money' }, rupiah(line.unitPrice * line.quantity));
      return h('div', { class: 'ce-mp-line' },
        h('div', { class: 'ce-mp-line-text' }, h('strong', null, line.product.name), detail ? h('small', null, detail) : null, total),
        quantityBox(line.quantity, (next) => {
          if (next <= 0) cart.delete(key); else line.quantity = next;
          if (!cart.size) { void showMerchant(merchant, branch); return; }
          drawLines(); drawSummary(); void refreshQuote();
        }));
    }));
  };
  const drawSummary = (): void => {
    if (!quoted) {
      mount(quoteBox, keyValues([['Subtotal Produk', rupiah(cartSubtotal())]]), h('small', { class: 'ce-hint' }, 'Pilih Wilayah Untuk Melihat Ongkos Kirim.'));
      submitLabel.textContent = 'Buat Pesanan';
    }
  };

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
      quoted = true;
      mount(quoteBox, keyValues([
        ['Subtotal Produk', rupiah(data.product_subtotal)], ['Ongkos Kirim', rupiah(data.delivery_fee)],
        ...(data.promo_discount > 0 ? [['Diskon' + (data.promo_name ? ' (' + data.promo_name + ')' : ''), '− ' + rupiah(data.promo_discount)] as const] : []),
        ['Total', rupiah(data.total_amount)],
      ]));
      submitLabel.textContent = 'Buat Pesanan · ' + rupiah(data.total_amount);
    } catch (error) { quoted = false; mount(quoteBox, error instanceof Error ? error.message : 'Estimasi Ongkir Tidak Dapat Dimuat.'); }
  }
  region.input.addEventListener('change', () => { void refreshQuote(); void driverCard.load(); });

  const form = h('form', { class: 'ce-form ce-mp-form', novalidate: true },
    summary,
    h('section', { class: 'ce-mp-card' }, h('h2', null, 'Alamat Pengantaran'), h('div', { class: 'ce-stack' }, needsIdentity ? name.root : identityCard(), needsIdentity ? phone.root : null, addressPicker({ label: 'Antar Ke Alamat Mana?', address, region }))),
    h('section', { class: 'ce-mp-card' },
      h('div', { class: 'ce-row-between' }, h('h2', null, merchant.name), h('a', { href: '#', class: 'ce-mp-link', onClick: (event: Event) => { event.preventDefault(); void showMerchant(merchant, branch); } }, 'Tambah Menu')),
      h('small', { class: 'ce-hint' }, branch.name), lines),
    driverCard.root,
    notes.root, payment.root, proofField,
    h('section', { class: 'ce-mp-card' }, h('h2', null, 'Ringkasan Pembayaran'), quoteBox),
    h('div', { class: 'ce-mp-submit' }, submit));

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    summary.hidden = true;
    for (const part of all) part.setError(null);
    const missing = all.filter((part) => part.input.required && part.value() === '');
    if (missing.length) { for (const part of missing) part.setError('Wajib Diisi.'); summary.hidden = false; summary.textContent = 'Lengkapi ' + missing.length + ' Isian Wajib.'; missing[0]!.input.focus(); return; }
    if (payment.value() === 'BANK_TRANSFER' && !paymentProof) { summary.hidden = false; summary.textContent = 'Unggah Bukti Transfer Terlebih Dahulu.'; return; }
    const driverProblem = driverCard.problem();
    if (driverProblem) { summary.hidden = false; summary.textContent = driverProblem; return; }
    const wanted = driverCard.selection();
    const wantedName = driverCard.result();
    void withBusy(submit, async () => {
      if (needsIdentity) await ensureCustomerSession(name, phone);
      const { data } = await post<{ id: string; order_code: string; total_amount: number; delivery_fee: number; promo_discount: number; portal_url: string; request_offer: 'SENT' | 'FALLBACK' | null }>('customer/orders', {
        merchant_branch_id: branch.id, items: cartItemsPayload(),
        destination: { address: address.value(), region_name: region.value(), ...(notes.value() ? { notes: notes.value() } : {}) },
        payment_method: payment.value(), ...(payment.value() === 'BANK_TRANSFER' ? { payment_proof: paymentProof } : {}),
        ...(wanted.driverId ? { requested_driver_id: wanted.driverId } : {}), ...(wanted.gender ? { requested_gender: wanted.gender } : {}),
      }, { idempotent: true });
      showSuccess(data, null, { name: wantedName, offer: data.request_offer });
    }, (error) => { toast(error.message, 'error'); });
  });

  mountPage(h('div', { class: 'ce-marketplace ce-mp' },
    header('Checkout', () => { void showMerchant(merchant, branch); }),
    padded(form)));
  drawLines();
  drawSummary();
  void loadRegions();
}

// ---- Ed Bike / Ed Send / Ed Car order form (WIREFRAMES_FINAL.md §9.5) ------------------------------

const SERVICE_ORDER = {
  BIKE: { code: 'ED_BIKE', label: 'Ed Bike', intro: 'Antar Jemput Naik Motor.' },
  SEND: { code: 'ED_SEND', label: 'Ed Send', intro: 'Kirim Barang Ke Penerima.' },
  CAR: { code: 'ED_CAR', label: 'Ed Car', intro: 'Booking Mobil, Bisa Dijadwalkan.' },
} as const;

async function showServiceOrder(kind: keyof typeof SERVICE_ORDER): Promise<void> {
  const service = SERVICE_ORDER[kind];
  await restoreSession(); // a returning Customer has no token yet on a fresh page load; without this the form would ask for name and number again
  const needsIdentity = !credentials.token;
  const name = field({ name: 'name', label: 'Nama Anda', required: true, maxlength: 120, capitalize: true });
  const phone = field({ name: 'whatsapp', label: 'Nomor WhatsApp', required: true, type: 'tel', inputmode: 'tel', placeholder: '08xxxxxxxxxx' });
  const pickupAddress = addressSuggestions(field({ name: 'pickup_address', label: kind === 'SEND' ? 'Alamat Pengirim' : 'Alamat Jemput', required: true, multiline: true, maxlength: 500, capitalize: true }));
  const destAddress = addressSuggestions(field({ name: 'dest_address', label: kind === 'SEND' ? 'Alamat Penerima' : 'Alamat Tujuan', required: true, multiline: true, maxlength: 500, capitalize: true }));
  const region = field({ name: 'region', label: 'Wilayah Tujuan', required: true, maxlength: 120, placeholder: 'Ketik Nama Wilayah…', capitalize: true });
  let regionOptions: RegionOption[] = [];
  attachRegionCombobox(region, () => regionOptions);
  attachRegionSuggestion(destAddress, region, () => regionOptions.map((option) => option.name), { quietWhenNone: true });
  // The pickup region sits right under its address too; it is saved with the order (the price still follows the destination region).
  const pickupRegion = field({ name: 'pickup_region', label: 'Wilayah Asal', required: true, maxlength: 120, placeholder: 'Ketik Nama Wilayah…', capitalize: true });
  attachRegionCombobox(pickupRegion, () => regionOptions);
  attachRegionSuggestion(pickupAddress, pickupRegion, () => regionOptions.map((option) => option.name), { quietWhenNone: true });
  const senderName = field({ name: 'sender_name', label: 'Nama Pengirim (Opsional)', maxlength: 120, capitalize: true });
  const senderPhone = field({ name: 'sender_whatsapp', label: 'WhatsApp Pengirim (Opsional)', type: 'tel', inputmode: 'tel', placeholder: '08xxxxxxxxxx' });
  // Ed Send: the customer is either the sender (the pickup is their address) or the receiver (the destination is).
  let role: 'sender' | 'receiver' = 'sender';
  const recipientName = field({ name: 'recipient_name', label: 'Nama Penerima (Opsional)', maxlength: 120, capitalize: true });
  const recipientPhone = field({ name: 'recipient_whatsapp', label: 'WhatsApp Penerima (Opsional)', type: 'tel', inputmode: 'tel', placeholder: '08xxxxxxxxxx' });
  const itemDescription = field({ name: 'item_description', label: 'Detail Barang', required: true, multiline: true, maxlength: 1000, capitalize: true, hint: 'Jenis, Ukuran, Dan Berat Perkiraan Barang.' });
  const passengers = field({ name: 'passenger_count', label: 'Jumlah Penumpang', required: true, options: [1, 2, 3, 4, 5, 6].map((count) => ({ value: String(count), label: count + ' orang' })) });
  const schedule = field({ name: 'scheduled_pickup_at', label: 'Jadwal Jemput (Opsional)', type: 'datetime-local', hint: 'Kosongkan Bila Ingin Dijemput Secepatnya. Admin Akan Menyesuaikan Penugasan Driver Dengan Jadwal Ini.' });
  const notes = field({ name: 'notes', label: 'Catatan (Opsional)', maxlength: 1000, capitalize: true });
  const payment = field({ name: 'payment', label: 'Metode Pembayaran', required: true, buttons: true, options: [{ value: 'CASH_COD', label: 'Bayar Di Tempat' }, { value: 'BANK_TRANSFER', label: 'Transfer Bank' }] });
  let paymentProof = '';
  const proofPreview = h('img', { class: 'ce-photo-preview', alt: 'Pratinjau Bukti Transfer', hidden: true });
  const proofInput = h('input', { type: 'file', accept: 'image/jpeg,image/png', id: 'service-proof-input' });
  const proofField = h('div', { class: 'ce-field', hidden: true }, h('label', { for: 'service-proof-input' }, 'Bukti Transfer', h('span', { class: 'ce-required' }, ' *')), proofInput, proofPreview, h('small', { class: 'ce-hint' }, 'Foto Bukti Transfer (JPG/PNG).'));
  proofInput.addEventListener('change', () => {
    const file = proofInput.files?.[0];
    paymentProof = ''; proofPreview.hidden = true;
    if (!file) return;
    void compressImage(file, 1280, 420_000).then((dataUrl) => { paymentProof = dataUrl; proofPreview.src = dataUrl; proofPreview.hidden = false; }, (error: unknown) => { proofInput.value = ''; toast(error instanceof Error ? error.message : 'Foto Tidak Dapat Diproses.', 'error'); });
  });
  payment.input.addEventListener('change', () => { proofField.hidden = payment.value() !== 'BANK_TRANSFER'; });
  const quoteBox = h('div', { class: 'ce-mp-quote', role: 'status' }, h('small', { class: 'ce-hint' }, 'Pilih Wilayah Tujuan Untuk Melihat Estimasi Ongkir.'));
  const summary = h('div', { class: 'ce-inline-notice', role: 'alert', hidden: true });
  const submit = button('Buat Pesanan', { variant: 'primary', type: 'submit', icon: 'check', full: true });
  const all: Field[] = [...(needsIdentity ? [name, phone] : []), pickupAddress, pickupRegion, destAddress, region,
    ...(kind === 'SEND' ? [itemDescription] : []), ...(kind === 'CAR' ? [passengers, schedule] : []), notes, payment];

  async function refreshQuote(): Promise<void> {
    if (!region.value()) return;
    try {
      const { data } = await post<{ delivery_fee: number; additional_charge: number; total_amount: number }>('marketplace/service-quote', { service_code: service.code, destination_region: region.value() }, { anonymous: true });
      mount(quoteBox, keyValues([['Ongkos', rupiah(data.delivery_fee)], ...(data.additional_charge > 0 ? [['Biaya Tambahan', rupiah(data.additional_charge)] as const] : []), ['Total', rupiah(data.total_amount)]]));
    } catch (error) { mount(quoteBox, error instanceof Error ? error.message : 'Estimasi Ongkir Tidak Dapat Dimuat.'); }
  }
  region.input.addEventListener('change', () => { void refreshQuote(); });

  const routeHost = h('div', { class: 'ce-stack' });
  const section = (title: string, ...children: Child[]) => h('section', { class: 'ce-mp-card' }, h('h2', null, title), ...children);
  const roleSwitch = h('div', { class: 'ce-stack' }, h('strong', { class: 'ce-mp-picker-label' }, 'Kamu Sebagai'), h('div', { class: 'ce-tabs', role: 'group', 'aria-label': 'Kamu Sebagai' }));
  const drawRoute = (): void => {
    if (kind === 'SEND') {
      mount(roleSwitch.lastElementChild as HTMLElement, ([['sender', 'Pengirim'], ['receiver', 'Penerima']] as const).map(([value, text]) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(role === value), onClick: () => {
        if (role === value) return;
        role = value;
        for (const part of [pickupAddress, pickupRegion, destAddress, region]) { part.input.value = ''; part.setError(null); }
        drawRoute();
      } }, text)));
      mount(routeHost, roleSwitch, role === 'sender'
        ? [section('Barang Diambil Di', addressPicker({ label: 'Alamat Saya (Pengirim)', address: pickupAddress, region: pickupRegion })),
          section('Dikirim Ke Penerima', destAddress.root, region.root, recipientName.root, recipientPhone.root)]
        : [section('Barang Diambil Di', pickupAddress.root, pickupRegion.root, senderName.root, senderPhone.root),
          section('Dikirim Ke Alamat Saya', addressPicker({ label: 'Alamat Saya (Penerima)', address: destAddress, region }))]);
      return;
    }
    mount(routeHost,
      section('Posisi Kamu Sekarang', addressPicker({ label: 'Dijemput Dari Alamat Mana?', address: pickupAddress, region: pickupRegion })),
      section('Tujuan', addressPicker({ label: 'Diantar Ke Alamat Mana?', address: destAddress, region, manualFirst: true })));
  };
  drawRoute();

  const form = h('form', { class: 'ce-form ce-mp-form', novalidate: true },
    summary, needsIdentity ? name.root : identityCard(), needsIdentity ? phone.root : null,
    routeHost,
    ...(kind === 'SEND' ? [itemDescription.root] : []),
    ...(kind === 'CAR' ? [passengers.root, schedule.root] : []),
    notes.root, payment.root, proofField, h('section', { class: 'ce-mp-card' }, h('h2', null, 'Estimasi'), quoteBox), submit);

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    summary.hidden = true;
    for (const part of all) part.setError(null);
    const missing = all.filter((part) => part.input.required && part.value() === '');
    if (missing.length) { for (const part of missing) part.setError('Wajib Diisi.'); summary.hidden = false; summary.textContent = 'Lengkapi ' + missing.length + ' Isian Wajib.'; missing[0]!.input.focus(); return; }
    // Recipient is optional, but a half-filled recipient is not accepted by the server: both or neither.
    if (kind === 'SEND' && role === 'sender' && (recipientName.value() === '') !== (recipientPhone.value() === '')) { const empty = recipientName.value() === '' ? recipientName : recipientPhone; empty.setError('Isi Nama Dan WhatsApp Penerima, Atau Kosongkan Keduanya.'); empty.input.focus(); return; }
    if (payment.value() === 'BANK_TRANSFER' && !paymentProof) { summary.hidden = false; summary.textContent = 'Unggah Bukti Transfer Terlebih Dahulu.'; return; }
    void withBusy(submit, async () => {
      if (needsIdentity) await ensureCustomerSession(name, phone);
      const { data } = await post<{ order_code: string; total_amount: number; delivery_fee: number; portal_url: string; scheduled_pickup_at: string | null }>('customer/service-orders', {
        service_code: service.code,
        pickup: { address: pickupAddress.value(), region_name: pickupRegion.value(), ...(kind === 'SEND' && role === 'receiver' && (senderName.value() || senderPhone.value()) ? { notes: ('Pengirim: ' + senderName.value() + ' ' + senderPhone.value()).trim().slice(0, 300) } : {}) },
        destination: { address: destAddress.value(), region_name: region.value() },
        ...(kind === 'SEND' ? { ...(role === 'sender' && recipientName.value() ? { recipient: { name: recipientName.value(), whatsapp: recipientPhone.value() } } : {}), item_description: itemDescription.value() } : {}),
        ...(kind === 'CAR' ? { passenger_count: Number(passengers.value()) || undefined, ...(schedule.value() ? { scheduled_pickup_at: new Date(schedule.value()).toISOString() } : {}) } : {}),
        ...(notes.value() ? { notes: notes.value() } : {}),
        payment_method: payment.value(), ...(payment.value() === 'BANK_TRANSFER' ? { payment_proof: paymentProof } : {}),
      }, { idempotent: true });
      showSuccess({ ...data, promo_discount: 0 }, data.scheduled_pickup_at);
    }, (error) => { toast(error.message, 'error'); });
  });

  mountPage(h('div', { class: 'ce-marketplace ce-mp' },
    hero(service.label, { accent: accentOf(kind), onBack: () => { void showBeranda(); }, intro: service.intro }),
    padded(form)));
  void get<RegionOption[]>('marketplace/service-regions?detail=1', { anonymous: true }).then(({ data }) => { regionOptions = data; }, () => { /* suggestion list stays empty; validation still catches a bad region */ });
}

// ---- Success -----------------------------------------------------------------------------

function showSuccess(order: { order_code: string; total_amount: number; delivery_fee: number; promo_discount: number; portal_url: string }, scheduledPickupAt: string | null = null, requested: RequestResult = { name: null, offer: null }): void {
  mountPage(h('div', { class: 'ce-marketplace ce-mp ce-mp-success' },
    padded(
      h('div', { class: 'ce-mp-success-mark', 'aria-hidden': 'true' }, icon('check', { size: 34 })),
      h('h1', { class: 'ce-mp-success-title' }, 'Pesanan Diterima'),
      h('p', { class: 'ce-muted ce-mp-success-note' }, requested.offer === 'SENT' && requested.name ? 'Permintaan Anda Sudah Dikirim Ke ' + requested.name + '. Anda Akan Dikabari Setelah Driver Menerima Pesanan.'
        : requested.offer === 'FALLBACK' ? 'Driver Pilihan Anda Sudah Tidak Tersedia, Jadi Admin Kami Akan Mencarikan Driver Lain Untuk Pesanan Anda.'
          : 'Admin Kami Akan Meninjau Dan Menugaskan Driver Untuk Pesanan Anda.'),
      card('Pesanan ' + order.order_code, keyValues([
        ['Total', rupiah(order.total_amount)], ['Ongkos Kirim', rupiah(order.delivery_fee)],
        ...(order.promo_discount > 0 ? [['Diskon Promo', '− ' + rupiah(order.promo_discount)] as const] : []),
        ...(scheduledPickupAt ? [['Jadwal Jemput', dateTime(scheduledPickupAt)] as const] : []),
        ['Status', badge('Menunggu Admin', 'info', 'bell')],
      ])),
      button('Lihat Invoice', { variant: 'primary', icon: 'file', full: true, onClick: () => { window.location.href = order.portal_url; } }),
      button('Kembali Ke Beranda', { icon: 'package', full: true, onClick: () => { void showBeranda(); } }))));
}

// ---- Bottom navigation (Owner decision, 4 Okt 2026) --------------------------------------------

type NavTab = 'beranda' | 'jelajah' | 'promo' | 'pesanan' | 'profil';

function navTab(active: NavTab, key: NavTab, label: string, iconName: Parameters<typeof icon>[0], onClick: () => void): HTMLElement {
  return h('button', { type: 'button', class: 'ce-nav-item' + (key === active ? ' is-active' : '') + (key === 'promo' ? ' is-center' : ''), 'aria-current': key === active ? 'page' : 'false', onClick },
    icon(iconName, { size: 20, filled: key === active }), h('span', null, label));
}

/** Five tabs; Promo sits in the middle as the raised one. */
function marketplaceBottomNav(active: NavTab): HTMLElement {
  return h('nav', { class: 'ce-bottom-nav ce-bottom-nav-mp', 'aria-label': 'Navigasi Utama' },
    navTab(active, 'beranda', 'Beranda', 'home', () => { void showBeranda(); }),
    navTab(active, 'jelajah', 'Jelajah', 'grid', () => { void showJelajah(); }),
    navTab(active, 'promo', 'Promo', 'tag', () => { void showPromo(); }),
    navTab(active, 'pesanan', 'Pesanan', 'history', () => { void showPesanan(); }),
    navTab(active, 'profil', 'Profil', 'user', () => { void showProfil(); }));
}

// ---- Pesanan: own order history, once signed in as a Customer ---------------------------------

type PesananRow = { id: string; order_code: string; status: string; total_amount: number; delivery_fee: number; created_at: string };
type CancelReason = { code: string; label: string; fee_percent: number };
let cancelReasonsCache: CancelReason[] | null = null;

/** Reason + fee warning before confirming, same pattern as the Driver/Admin cancel dialog (AGENTS.md §5.5: the fee
 * warning must appear before Customer confirmation). Guest sessions can cancel too (same backend endpoint Guest
 * checkout itself uses), but this page only renders for a signed-in Customer — see the login gate above. */
function openCancelDialog(order: PesananRow, onDone: () => void): void {
  void (async () => {
    if (!cancelReasonsCache) {
      try { cancelReasonsCache = (await get<CancelReason[]>('customer/order-cancel-reasons')).data; }
      catch { toast('Alasan Pembatalan Tidak Dapat Dimuat.', 'error'); return; }
    }
    const reasons = cancelReasonsCache;
    const choice = field({ name: 'reason_code', label: 'Alasan Pembatalan', required: true, options: reasons.map((reason) => ({ value: reason.code, label: reason.label })) });
    const note = field({ name: 'note', label: 'Penjelasan', multiline: true, maxlength: 500, hint: 'Wajib Diisi Bila Memilih "Alasan Lain".', capitalize: true });
    const warning = h('div', { class: 'ce-inline-notice', role: 'status', hidden: true });
    const confirm = button('Batalkan Pesanan', { variant: 'danger', icon: 'cross', full: true });
    choice.input.addEventListener('change', () => {
      const reason = reasons.find((item) => item.code === choice.value());
      warning.hidden = !reason || reason.fee_percent === 0;
      if (reason && reason.fee_percent > 0) warning.textContent = 'Alasan Ini Dikenakan Biaya ' + reason.fee_percent + '% Dari Ongkos Kirim (' + rupiah(Math.round(order.delivery_fee * reason.fee_percent / 100)) + ').';
    });
    const dialog = openDialog({ title: 'Batalkan Pesanan ' + order.order_code, variant: 'sheet', body: [choice.root, warning, note.root], footer: confirm });
    confirm.addEventListener('click', () => {
      choice.setError(null); note.setError(null);
      if (!choice.value()) { choice.setError('Pilih Alasan Pembatalan.'); return; }
      void withBusy(confirm, async () => {
        await post('customer/orders/' + order.id + '/cancel', { reason_code: choice.value(), ...(note.value() ? { note: note.value() } : {}) }, { idempotent: true });
        toast('Pesanan Dibatalkan.', 'success');
        dialog.close();
        onDone();
      }, (error) => { if (error.issues.some((issue) => issue.field === 'note')) note.setError(error.message); else toast(error.message, 'error'); });
    });
  })();
}

async function showPesanan(): Promise<void> {
  const list = h('div', { class: 'ce-list' }, skeleton(3));
  mountPage(h('div', { class: 'ce-marketplace ce-mp ce-has-bottom-nav' }, hero('Pesanan Saya', { accent: 'brand' }), padded(list), marketplaceBottomNav('pesanan')));
  await restoreSession();
  if (!credentials.token) {
    mount(list,
      emptyState('history', 'Masuk Untuk Melihat Riwayat', 'Masuk Dengan WhatsApp Di Tab Profil Untuk Menyimpan Dan Melihat Riwayat Pesanan Anda Di Sini.'),
      button('Ke Profil', { variant: 'primary', icon: 'user', full: true, onClick: () => { void showProfil(); } }),
      h('a', { class: 'ce-btn ce-btn-ghost ce-btn-full', href: '/riwayat' }, 'Punya Link Invoice? Buka Riwayat'));
    return;
  }
  try {
    const [active, history] = await Promise.all([get<PesananRow[]>('customer/orders?scope=active&limit=10'), get<PesananRow[]>('customer/orders?scope=history&limit=10')]);
    const rows = [...active.data, ...history.data];
    mount(list);
    if (!rows.length) { list.append(emptyState('package', 'Belum Ada Pesanan', 'Pesanan Anda Akan Muncul Di Sini.')); return; }
    const activeIds = new Set(active.data.map((row) => row.id));
    for (const row of rows) list.append(h('article', { class: 'ce-mp-order' },
      h('div', { class: 'ce-row-between' }, h('strong', null, row.order_code), badge(row.status, 'neutral')),
      h('small', null, new Date(row.created_at).toLocaleDateString('id-ID', { dateStyle: 'medium', timeZone: 'Asia/Jakarta' })),
      h('strong', { class: 'ce-money' }, rupiah(row.total_amount)),
      activeIds.has(row.id) ? button('Batalkan', { variant: 'ghost', icon: 'cross', full: true, onClick: () => { openCancelDialog(row, () => { void showPesanan(); }); } }) : null));
  } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Riwayat Tidak Dapat Dimuat.', () => { void showPesanan(); })); }
}

// ---- Profil: WhatsApp sign-in, becoming-a-Customer benefits, and the signed-in profile ----------

function profileHead(title: string, note: string, initials = '?'): HTMLElement {
  return h('div', { class: 'ce-mp-profile-head' }, h('span', { class: 'ce-mp-avatar', 'aria-hidden': 'true' }, initials), h('div', null, h('strong', null, title), h('small', null, note)));
}

function drawLoggedOut(body: HTMLElement): void {
  mount(body,
    profileHead('Belum Masuk', 'Masuk Untuk Melihat Riwayat Pesanan'),
    card('Masuk Dengan WhatsApp', customerLoginPanel({ intro: 'Kami Kirim Kode 6 Digit Ke WhatsApp Anda.', onSignedIn: () => { void showProfil(); } })),
    joinSection());
}

function drawProfile(body: HTMLElement, me: { display_name: string; whatsapp_number?: string }): void {
  const logoutBtn = button('Keluar', { variant: 'ghost', full: true, onClick: () => {
    void withBusy(logoutBtn, async () => {
      try { await post('auth/logout', {}); } catch { /* the session may already be gone; local sign-out still applies */ }
      credentials.clear();
      void showProfil();
    });
  } });
  mount(body,
    profileHead(me.display_name, 'Pelanggan Cak Ed', me.display_name.trim().slice(0, 1).toUpperCase() || '?'),
    card('Data Pelanggan', keyValues([['Nama', me.display_name], ...(me.whatsapp_number ? [['WhatsApp', me.whatsapp_number] as const] : [])])),
    addressCard(),
    customerPushCard(),
    installTile(),
    joinSection(), logoutBtn);
}

async function showProfil(): Promise<void> {
  const body = h('div', { class: 'ce-stack' }, skeleton(3));
  mountPage(h('div', { class: 'ce-marketplace ce-mp ce-has-bottom-nav' }, hero('Profil', { accent: 'brand', intro: 'Akun Pelanggan Cak Ed' }), padded(body), marketplaceBottomNav('profil')));
  await restoreSession();
  if (!credentials.token) { drawLoggedOut(body); return; }
  try {
    const { data } = await get<{ display_name: string; whatsapp_number?: string; customer_id: string | null; guest: boolean }>('auth/me');
    if (data.guest || !data.customer_id) { drawLoggedOut(body); return; }
    drawProfile(body, data);
  } catch { drawLoggedOut(body); }
}

// ---- Bootstrap -------------------------------------------------------------------------------

void showBeranda();
watchForNewVersion();
if ('serviceWorker' in navigator) window.addEventListener('load', () => { void navigator.serviceWorker.register('/sw.js').catch(() => undefined); });
