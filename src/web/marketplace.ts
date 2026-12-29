import { cashFields } from './views/cash-service.js';
import { watchForNewVersion } from './ui/auto-update.js';
import { tripPlanner, type StopSpec, type TripStop } from './ui/trip-planner.js';
import './ui/no-zoom.js';
import { cachedGet, credentials, del, get, post, prefetch, put, restoreSession } from './ui/api.js';
import { badge, button, card, confirmDialog, emptyState, errorState, field, keyValues, openDialog, skeleton, toast, withBusy, type Field } from './ui/components.js';
import { h, mount, type Child } from './ui/dom.js';
import { icon, type IconName } from './ui/icons.js';
import { genericPhoto } from './ui/generic-photos.js';
import { serviceIcon } from './ui/service-icons.js';
import { type Variants, activePriceRange, comboKey, groupProducts, linePrice, optionState, optionsDifferInPrice, rupiahShort } from './ui/product-pricing.js';
import { dateTime, rupiah } from './ui/format.js';
import { attachRegionCombobox, type RegionOption } from './ui/region-combobox.js';
import { attachRegionSuggestion } from './ui/region-suggest-ui.js';
import { regionLocator } from './ui/region-locator.js';
import { locationPicker, type LocationPickerField } from './ui/location-picker.js';
import type { MapConfig } from './ui/live-map.js';
import { numberStepper } from './ui/number-stepper.js';
import { companyUrl } from './ui/portal.js';
import { addressSuggestions } from './ui/address-suggest.js';
import { customerLoginPanel } from './ui/customer-login.js';
import { lazyView } from './ui/lazy-view.js';
import { installTile } from './ui/install-app.js';
import { customerPushCard } from './ui/push-card.js';
import { gacorBadge, gacorInfoButton } from './ui/gacor-badge.js';
import { customerRating } from './ui/rating-text.js';
import { openCustomerCatalogDialog } from './ui/store-catalog.js';
import { idleReveal } from './ui/idle-reveal.js';
import { cartKey, linesOfProduct, setLineQuantity } from './ui/store-cart.js';

type Merchant = { closed_today?: boolean; id: string; name: string; slug: string; merchant_type: 'FOOD' | 'SHOP'; area_id: string; rating_summary: { average: number; count: number }; logo_url?: string | null; cover_url?: string | null; featured_photo_url?: string | null; category_name?: string | null; is_open_now?: boolean; opens_at?: string | null };
type Branch = { id: string; name: string; address: string; opens_at: string | null; closes_at: string | null; is_open_now: boolean; closed_today?: boolean };
type OptionChoice = { id: string; name: string; price_delta: number };
type OptionGroup = { id: string; name: string; selection_type: 'SINGLE' | 'MULTIPLE'; required: boolean; choices: OptionChoice[] };
type Product = { id: string; name: string; category: string | null; price: number; description: string | null; option_groups: OptionGroup[]; photo_urls: string[]; variants: Variants | null; from_price: number | null };
type CartLine = { product: Product; quantity: number; chosenChoices: OptionChoice[]; unitPrice: number; sku: { key: string; label: string } | null; note: string };
type QuoteLine = { kind: string; label: string; amount: number };
type Quote = { basis?: { origin: { region: string; tariff_type: string } | null; destination: { region: string; tariff_type: string } | null }; delivery_fee: number; product_subtotal: number; promo_discount: number; promo_name: string | null; total_amount: number; lines: QuoteLine[] };
type CartQuote = { places: number; basis?: Quote['basis']; product_subtotal: number; delivery_fee: number; promo_discount: number; total_amount: number; ongkir: { label: string; amount: number }[] };
type CartOrderResult = { id: string; order_code: string; portal_url: string; request_offer: 'SENT' | 'FALLBACK' | null; group: { total_amount: number; delivery_fee: number; promo_discount: number }; orders: { id: string; order_code: string; merchant_name: string; total_amount: number; portal_url: string }[] };
type Banner = { id: string; image_url: string; merchant: Merchant };

const root = document.getElementById('app');
if (!root) throw new Error('App Container Missing');

const GUIDE_HASH = '#/panduan';
const onGuidePath = (): boolean => window.location.hash === GUIDE_HASH || window.location.hash.startsWith(GUIDE_HASH + '/');

/** Every full-page view mounts through here instead of `mount(root!, ...)` directly, so every page change (and
 * everything a form submit leads to) gets the same soft fade-in — one shared animation, not one invented per page. */
function mountPage(node: HTMLElement): void {
  // The guide is the only page with an address of its own; leaving it drops that address so a refresh opens Beranda again.
  if (onGuidePath() && !node.classList.contains('ce-mp-guide')) window.history.replaceState(null, '', window.location.pathname);
  node.classList.add('ce-route-enter');
  mount(root!, node);
  window.scrollTo(0, 0); // a new page starts at its top, not where the previous one was scrolled to (audit 28 Des 2026)
}

// The cart is deliberately client-side only and never persisted (AGENTS.md AC-CUS-004: a cart is always an
// estimate; the real order only exists once checkout submits everything through the service layer in one call).
// Keranjang multi toko (Cak Ed, 7 Des 2026): one basket per store, any number of stores, all ordered at one checkout.
type StoreCart = { merchant: Merchant; branch: Branch; lines: Map<string, CartLine> };
let currentMerchant: Merchant | null = null;
let currentBranch: Branch | null = null;
let baskets = new Map<string, StoreCart>();
// The lines of the store being viewed, one per request of a product (see ui/store-cart.ts).
let cart = new Map<string, CartLine>();
/** What the customer asked for on this line: variant and choices, without the note. */
const requestText = (line: CartLine): string => [line.sku?.label, ...line.chosenChoices.map((choice) => choice.name)].filter(Boolean).join(' · ');
const filledStores = (): StoreCart[] => [...baskets.values()].filter((store) => store.lines.size > 0);
const storeCount = (store: StoreCart): number => [...store.lines.values()].reduce((sum, line) => sum + line.quantity, 0);
const storeSubtotal = (store: StoreCart): number => [...store.lines.values()].reduce((sum, line) => sum + line.unitPrice * line.quantity, 0);
const cartCount = (): number => filledStores().reduce((sum, store) => sum + storeCount(store), 0);
const cartSubtotal = (): number => filledStores().reduce((sum, store) => sum + storeSubtotal(store), 0);
const storesPayload = () => filledStores().map((store) => ({
  merchant_branch_id: store.branch.id,
  items: [...store.lines.values()].map((line) => ({ product_id: line.product.id, quantity: line.quantity, ...(line.sku ? { sku_key: line.sku.key } : {}), ...(line.chosenChoices.length ? { option_choice_ids: line.chosenChoices.map((choice) => choice.id) } : {}), ...(line.note ? { note: line.note } : {}) })),
}));
/** Opens (or creates) the basket of a store; the lines being edited from now on are that store's. */
function useBasket(merchant: Merchant, branch: Branch): void {
  let store = baskets.get(branch.id);
  if (!store) { store = { merchant, branch, lines: new Map() }; baskets.set(branch.id, store); }
  cart = store.lines;
  currentMerchant = merchant;
  currentBranch = branch;
}
function resetCart(): void { baskets = new Map(); cart = new Map(); stashedBaskets = null; currentMerchant = null; currentBranch = null; }
/** Beli Sekarang (Cak Ed, 7 Des 2026): checks out one product on its own; the whole cart is set aside and comes back when the customer returns to the store or the order is made. */
let stashedBaskets: Map<string, StoreCart> | null = null;
function restoreStashedCart(): void {
  if (!stashedBaskets) return;
  baskets = stashedBaskets;
  stashedBaskets = null;
  cart = (currentBranch ? baskets.get(currentBranch.id)?.lines : undefined) ?? new Map();
}
function buyNow(key: string, line: CartLine): void {
  if (!currentMerchant || !currentBranch) return;
  if (!stashedBaskets) stashedBaskets = new Map([...baskets].map(([id, store]) => [id, { ...store, lines: new Map(store.lines) }]));
  const single: StoreCart = { merchant: currentMerchant, branch: currentBranch, lines: new Map([[key, line]]) };
  baskets = new Map([[currentBranch.id, single]]);
  cart = single.lines;
  void showCheckout();
}

type Accent = 'brand' | 'food' | 'bike' | 'send' | 'shop' | 'car';
const accentOf = (code: string): Accent => (code === 'FOOD' ? 'food' : code === 'BIKE' ? 'bike' : code === 'SEND' ? 'send' : code === 'SHOP' ? 'shop' : code === 'CAR' ? 'car' : 'brand');

function backButton(onBack: () => void): HTMLButtonElement {
  return button(icon('back', { size: 22 }), { variant: 'ghost', label: 'Kembali', onClick: onBack });
}

/** White top bar with the back button and the page title (checkout, orders, profile). */
function header(title: string, onBack?: () => void, withCart = true): HTMLElement {
  return h('header', { class: 'ce-mp-bar' }, onBack ? h('span', { class: 'ce-mp-back' }, backButton(onBack)) : null, h('h1', { class: 'ce-mp-bar-title' }, title), withCart ? cartButton() : null);
}

/** The cart icon of the header (Cak Ed, 7 Des 2026): on every marketplace page, with the number of items of all stores. */
function cartButton(): HTMLElement {
  const count = cartCount();
  return h('button', { type: 'button', class: 'ce-mp-cart-btn', 'aria-label': 'Keranjang' + (count ? ', ' + count + ' item' : ''), onClick: () => { showKeranjang(); } },
    icon('l-shopping-cart', { size: 20 }), h('span', { class: 'ce-mp-cart-badge', hidden: count === 0 }, count > 99 ? '99+' : String(count)));
}
/** Keeps every cart icon on the page in step after the cart changes. */
function refreshCartBadges(): void {
  const count = cartCount();
  for (const badgeNode of Array.from(document.querySelectorAll<HTMLElement>('.ce-mp-cart-badge'))) { badgeNode.hidden = count === 0; badgeNode.textContent = count > 99 ? '99+' : String(count); }
}

/** Coloured top block with the soft four-petal flower ornament at the top right: the service's own colour on Ed Food/Bike/Send/Shop/Car,
 * Cak Ed purple on the Beranda. `extra` (search field) sits inside the block, below the title. */
function hero(title: string, options: { accent?: Accent; onBack?: () => void; intro?: string; brand?: boolean; extra?: HTMLElement; noCart?: boolean } = {}): HTMLElement {
  return h('header', { class: 'ce-mp-hero' + (options.brand ? ' is-brand' : ''), 'data-accent': options.accent ?? 'brand' },
    options.brand ? h('div', { class: 'ce-mp-brand' }, h('img', { class: 'ce-mp-logo', src: '/brand/logo-cak-ed-putih.png', alt: 'Cak Ed Indonesia', width: 112, height: 31 })) : null,
    options.onBack ? h('div', { class: 'ce-mp-hero-row' }, h('span', { class: 'ce-mp-back' }, backButton(options.onBack)), h('h1', { class: 'ce-mp-hero-title' }, title)) : h('h1', { class: 'ce-mp-hero-title' }, title),
    options.intro ? h('p', { class: 'ce-mp-hero-intro' }, options.intro) : null,
    options.extra ?? null,
    options.noCart ? null : cartButton());
}

/** Everything below a page's top block, padded like a phone screen. */
function padded(...children: Child[]): HTMLElement { return h('div', { class: 'ce-mp-body ce-stack' }, ...children); }

function hoursBadge(branch: Branch): ReturnType<typeof badge> | null {
  if (branch.closed_today) return badge('Libur Hari Ini', 'neutral', 'more');
  if (!branch.opens_at || !branch.closes_at) return null;
  return branch.is_open_now ? badge('Buka · ' + branch.opens_at + '–' + branch.closes_at, 'success', 'check') : badge('Tutup · Buka ' + branch.opens_at, 'neutral', 'more');
}

/** The floating bottom of a store page (Cak Ed, 22 Des 2026): a small Menu button that is always there, and below it the cart. The cart only
 * slides up from the bottom once the page has not moved for 2 seconds and slides away again on the next scroll, so it never covers the
 * products while someone is looking for one. Items and price sit in the Checkout button itself; the cart is an icon next to it. */
function storeDock(menuLabel: string, openMenu: () => void): { root: HTMLElement; refresh: () => void } {
  const items = h('small', null);
  const total = h('strong', { class: 'ce-money' });
  const count = h('span', { class: 'ce-mp-dock-count', 'aria-hidden': 'true' });
  const cartIcon = h('button', { type: 'button', class: 'ce-mp-dock-cart', onClick: () => { showKeranjang(); } }, icon('l-shopping-cart', { size: 22 }), count);
  const bar = h('div', { class: 'ce-mp-dock-bar' },
    h('button', { type: 'button', class: 'ce-mp-dock-checkout', onClick: () => { void showCheckout(); } }, h('span', null, h('strong', null, 'Checkout'), items), total, icon('chevron', { size: 18 })),
    cartIcon);
  const root = h('div', { class: 'ce-mp-dock' }, h('button', { type: 'button', class: 'ce-mp-dock-menu', onClick: openMenu }, icon('l-book-open', { size: 18 }), menuLabel), bar);
  let quiet = false;
  const refresh = (): void => {
    const amount = cartCount();
    const stores = filledStores().length;
    if (amount) {
      items.textContent = amount + ' Item' + (stores > 1 ? ' · ' + stores + ' Toko' : '');
      total.textContent = rupiah(cartSubtotal());
      count.textContent = amount > 99 ? '99+' : String(amount);
      cartIcon.setAttribute('aria-label', 'Keranjang, ' + amount + ' item');
    }
    const shown = quiet && amount > 0;
    root.classList.toggle('is-shown', shown);
    bar.toggleAttribute('inert', !shown);
  };
  const rest = idleReveal(2000, (shown) => { quiet = shown; refresh(); });
  const onScroll = (): void => {
    if (root.isConnected) { rest.moved(); return; }
    rest.stop();
    window.removeEventListener('scroll', onScroll);
  };
  window.addEventListener('scroll', onScroll, { passive: true });
  refresh();
  return { root, refresh };
}

// ---- Beranda: all Cak Ed services, ala Gojek ------------------------------------------------

const STARS = (average: number): string => '★'.repeat(Math.round(average)) + '☆'.repeat(5 - Math.round(average));
function ratingBadge(summary: Merchant['rating_summary']): HTMLElement | null {
  if (!summary.count) return null;
  return h('small', { class: 'ce-rating-badge' }, STARS(summary.average) + ' ' + summary.average.toFixed(1) + ' (' + summary.count + ')');
}

/** The running banner (Cak Ed, 9 Des 2026): one slide at a time, full width, under the header (never on top of it), sliding by itself
 * every 4 s and by swipe. Slides: the game invitation (Beranda only) + the merchant banners Admin approved. A slide opens its own page:
 * the game, or the merchant's store. `scope` keeps Ed Food / Ed Shop pages to banners of merchants of that type only. */
function promoCarousel(scope: 'ALL' | 'FOOD' | 'SHOP' = 'ALL'): HTMLElement {
  const strip = h('div', { class: 'ce-promo-strip' });
  const dots = h('div', { class: 'ce-banner-dots', hidden: true });
  const wrap = h('section', { class: 'ce-promo', 'aria-label': 'Promo', 'aria-roledescription': 'carousel', hidden: scope !== 'ALL' }, strip, dots);
  const slides: HTMLElement[] = [];
  const draw = () => {
    mount(strip, slides);
    wrap.hidden = slides.length === 0;
    if (slides.length < 2) return;
    dots.hidden = false;
    const dotNodes = slides.map((_slide, index) => h('span', { class: 'ce-banner-dot' + (index === 0 ? ' is-on' : '') }));
    mount(dots, dotNodes);
    let active = 0;
    const setActive = (index: number) => { active = index; dotNodes.forEach((dot, dotIndex) => dot.classList.toggle('is-on', dotIndex === index)); };
    let scrollTimer = 0;
    strip.addEventListener('scroll', () => {
      window.clearTimeout(scrollTimer);
      scrollTimer = window.setTimeout(() => { setActive(Math.round(strip.scrollLeft / Math.max(1, strip.clientWidth))); }, 80);
    });
    // The SPA router swaps page content without an unmount hook, so this interval stops itself once the carousel leaves the document.
    const timer = window.setInterval(() => {
      if (!wrap.isConnected) { window.clearInterval(timer); return; }
      const next = (active + 1) % slides.length;
      strip.scrollTo({ left: slides[next]!.offsetLeft, behavior: 'smooth' });
      setActive(next);
    }, 4000);
  };
  if (scope === 'ALL') slides.push(gameBanner());
  void get<Banner[]>('public/marketplace/banners', { anonymous: true }).then(({ data }) => {
    for (const row of data.filter((item) => scope === 'ALL' || item.merchant.merchant_type === scope)) {
      slides.push(h('button', { type: 'button', class: 'ce-promo-slide', 'aria-label': 'Promo ' + row.merchant.name, onClick: () => { void showMerchant(row.merchant); } }, h('img', { src: row.image_url, alt: row.merchant.name, loading: 'lazy' })));
    }
    draw();
  }, () => { draw(); });
  if (scope === 'ALL') mount(strip, slides);
  return wrap;
}

const SERVICES = [
  { code: 'FOOD' as const, label: 'Food' }, { code: 'SHOP' as const, label: 'Shop' },
  { code: 'BIKE' as const, label: 'Bike' }, { code: 'SEND' as const, label: 'Send' }, { code: 'CAR' as const, label: 'Car' },
  { code: 'RANDOM' as const, label: 'Random' }, { code: 'CASH' as const, label: 'Tarik/Setor' },
];

/** Cak Ed, 9 Des 2026: all services in two rows right under the search field and above the game banner; names without "Ed". */
function serviceGrid(): HTMLElement {
  const open = (code: (typeof SERVICES)[number]['code']) => {
    if (code === 'FOOD' || code === 'SHOP') void showJelajah(code);
    else void showServiceOrder(code);
  };
  return h('section', { class: 'ce-mp-services', 'aria-label': 'Layanan' },
    h('div', { class: 'ce-service-grid ce-service-row is-two-rows' }, SERVICES.map((service) => h('button', { type: 'button', class: 'ce-service-tile', onClick: () => { open(service.code); } },
      h('span', { class: 'ce-service-icon', 'data-service': service.code.toLowerCase() }, serviceIcon(service.code, 40)), h('span', null, service.label)))));
}

/** Line icon for a category: matched on the category name, with one default glyph per merchant type. */
const CATEGORY_GLYPHS: [RegExp, IconName][] = [
  [/ayam|geprek|bebek|sate/i, 'l-drumstick'], [/minum|kopi|teh|jus|es\b|boba/i, 'l-cup-soda'], [/kue|dessert|manis|donat/i, 'l-cake-slice'], [/roti|bakery/i, 'l-croissant'],
  [/mie|bakso|soto|sup|kuah/i, 'l-soup'], [/ikan|seafood|laut/i, 'l-fish'], [/daging|steak|bbq/i, 'l-beef'], [/nasi|rice/i, 'l-utensils'], [/pizza|burger|western/i, 'l-pizza'],
  [/snack|camilan|jajan/i, 'l-cookie'], [/sehat|salad|sayur/i, 'l-salad'], [/buah|fresh/i, 'l-apple'], [/fashion|pakaian|baju|kemeja|kaos|celana|topi/i, 'l-shirt'],
  [/elektronik|gadget/i, 'l-plug'], [/hp|ponsel|aksesori/i, 'l-smartphone'], [/sepatu|sandal/i, 'l-footprints'], [/buku|alat tulis|atk/i, 'l-book-open'], [/rumah|dekor|perabot/i, 'l-lamp'],
  [/olahraga|sport/i, 'l-dumbbell'], [/mainan|hobi|game/i, 'l-puzzle'], [/kecantikan|kosmetik|skincare/i, 'l-sparkles'], [/bayi|anak/i, 'l-baby'], [/jam|perhiasan/i, 'l-watch'],
  [/bunga|tanaman/i, 'l-flower-2'], [/kesehatan|apotek/i, 'l-heart-pulse'], [/grosir|sembako|kebutuhan/i, 'l-shopping-basket'],
];
function categoryGlyph(name: string, type: 'FOOD' | 'SHOP'): IconName {
  return CATEGORY_GLYPHS.find(([pattern]) => pattern.test(name))?.[1] ?? (type === 'FOOD' ? 'l-utensils' : 'l-store');
}

/** A merchant card dominated by a picture: the merchant's front photo, then its logo, then a line-icon placeholder
 * that Admin/Merchant replace by uploading a real photo. */
/** Closed outlets always go to the bottom of a list (Cak Ed, 9 Des 2026); the order of the rest is kept. */
function openFirst(list: Merchant[]): Merchant[] { return [...list.filter((item) => item.is_open_now !== false), ...list.filter((item) => item.is_open_now === false)]; }

/** `showType`: the Ed Food / Ed Shop label, only wanted where both kinds are mixed (Beranda); not on the Food and Shop pages themselves. */
function merchantCard(merchant: Merchant, showType = true): HTMLElement {
  // Cak Ed, 9 Des 2026: an uploaded product photo first; a stock photo that fits the name/category while the merchant has none.
  const photo = merchant.featured_photo_url || genericPhoto(merchant.name, merchant.category_name, merchant.merchant_type);
  const rated = merchant.rating_summary.count > 0;
  const type = merchant.merchant_type;
  const closed = merchant.is_open_now === false; // Cak Ed, 9 Des 2026: a closed outlet stays visible, greyed, with a "Tutup" label.
  return h('article', { class: 'ce-mp-pcard ce-tappable-row' + (closed ? ' is-closed' : ''), role: 'button', tabindex: '0', onClick: () => { void showMerchant(merchant); }, onKeydown: (event: KeyboardEvent) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); void showMerchant(merchant); } } },
    h('div', { class: 'ce-mp-pcard-media', 'data-accent': accentOf(type) }, photo ? h('img', { src: photo, alt: '', loading: 'lazy' }) : icon(type === 'FOOD' ? 'l-utensils' : 'l-store', { size: 34 }),
      closed ? h('span', { class: 'ce-mp-closed-tag' }, merchant.closed_today ? 'Libur Hari Ini' : 'Tutup' + (merchant.opens_at ? ' · Buka ' + merchant.opens_at.replace(':', '.') : '')) : null),
    h('div', { class: 'ce-mp-pcard-meta' }, h('strong', null, merchant.name),
      h('div', { class: 'ce-mp-pcard-sub' }, showType ? h('span', { class: 'ce-mp-type' + (type === 'SHOP' ? ' is-shop' : '') }, type === 'FOOD' ? 'Ed Food' : 'Ed Shop') : null,
        rated ? h('span', { class: 'ce-mp-rate' }, icon('star', { size: 13, filled: true }), merchant.rating_summary.average.toFixed(1).replace('.', ',')) : h('small', { 'aria-label': 'Belum Ada Ulasan', title: 'Belum Ada Ulasan' }, 'Baru'))));
}

/** A swipeable row of merchants (sorted by rating — the best-seller ranking needs sales data first). */
function merchantRail(title: string, type: 'FOOD' | 'SHOP' | null, query: string, onAll: () => void): HTMLElement {
  const rail = h('div', { class: 'ce-mp-rail' }, skeleton(1));
  void cachedGet<Merchant[]>('marketplace/merchants?' + (type ? 'merchant_type=' + type + '&' : '') + query + '&limit=8').then(({ data }) => {
    if (!data.length) { mount(rail, h('p', { class: 'ce-muted' }, type === 'SHOP' ? 'Belum Ada Toko Yang Siap Menerima Order.' : 'Belum Ada Outlet Yang Siap Menerima Order.')); return; }
    mount(rail, openFirst(data).map((item) => merchantCard(item)));
  }, () => mount(rail, h('p', { class: 'ce-muted' }, 'Data Tidak Dapat Dimuat.')));
  return h('section', { class: 'ce-stack' },
    h('div', { class: 'ce-row-between' }, h('h2', { class: 'ce-section-title' }, title), h('a', { href: '#', onClick: (event: Event) => { event.preventDefault(); onAll(); } }, 'Lihat Semua')),
    rail);
}

/** Poin 4 (Cak Ed, 30 Nov 2026): invites every visitor to the racing game; sign-in is asked on the game page itself. */
function gameBanner(): HTMLElement {
  return h('a', { class: 'ce-game-banner ce-promo-slide', href: '/game', 'aria-label': 'Main Balap Motor dan menangkan voucher ongkir' },
    h('span', { class: 'ce-game-banner-text' },
      h('small', null, 'Game Baru'),
      h('strong', null, 'Main Balap Motor, Menangkan Voucher Ongkir!'),
      h('span', null, 'Juara 1 Sampai 3 Tiap Bulan Dapat Voucher Dari Cak Ed'),
      h('span', { class: 'ce-game-banner-cta' }, 'Main Sekarang')),
    h('span', { class: 'ce-game-banner-art', 'aria-hidden': 'true' },
      h('span', { class: 'ce-game-phone' }, h('img', { src: '/game/preview.jpg', alt: '', width: 220, height: 360, loading: 'lazy' })),
      h('img', { class: 'ce-game-mascot', src: '/brand/driver-mascot.webp', alt: '', width: 140, height: 117, loading: 'lazy' })));
}

/** Cak Ed, 9 Des 2026: search under "Mau Pesan Apa Hari Ini?" finds outlets (Food) and stores (Shop) by name AND the products they sell. */
type SearchProduct = { id: string; name: string; price: number; photo_url: string | null; merchant: Merchant };
type SearchResult = { merchants: Merchant[]; products: SearchProduct[] };
function searchBox(onResults: (node: HTMLElement | null) => void): HTMLElement {
  const input = h('input', { type: 'search', class: 'ce-mp-search-input', name: 'q', placeholder: 'Cari Outlet, Toko Atau Produk', 'aria-label': 'Cari Outlet, Toko Atau Produk', autocomplete: 'off' });
  let timer = 0;
  let token = 0;
  input.addEventListener('input', () => {
    window.clearTimeout(timer);
    const term = input.value.trim();
    if (term.length < 2) { token++; onResults(null); return; }
    timer = window.setTimeout(() => {
      const mine = ++token;
      onResults(h('div', { class: 'ce-stack' }, skeleton(2)));
      get<SearchResult>('marketplace/search?q=' + encodeURIComponent(term), { anonymous: true }).then(({ data }) => {
        if (mine !== token) return;
        if (!data.merchants.length && !data.products.length) { onResults(emptyState('search', 'Tidak Ditemukan', 'Coba Kata Kunci Lain, Misalnya Nama Menu Atau Nama Toko.')); return; }
        onResults(h('div', { class: 'ce-stack ce-mp-results' },
          data.merchants.length ? h('section', { class: 'ce-stack' }, h('h2', { class: 'ce-section-title' }, 'Outlet Dan Toko'), h('div', { class: 'ce-mp-list-wide' }, openFirst(data.merchants).map((item) => merchantCard(item)))) : null,
          data.products.length ? h('section', { class: 'ce-stack' }, h('h2', { class: 'ce-section-title' }, 'Produk'), h('div', { class: 'ce-list' }, data.products.map((product) => h('article', { class: 'ce-list-item ce-tappable-row ce-mp-hit', role: 'button', tabindex: '0', onClick: () => { void showMerchant(product.merchant); } },
            h('span', { class: 'ce-mp-hit-photo' }, h('img', { src: product.photo_url || genericPhoto(product.name, product.merchant.category_name, product.merchant.merchant_type), alt: '', loading: 'lazy' })),
            h('div', null, h('strong', null, product.name), h('small', null, product.merchant.name + ' · ' + (product.merchant.merchant_type === 'FOOD' ? 'Ed Food' : 'Ed Shop'))),
            h('span', { class: 'ce-money' }, rupiah(product.price)))))) : null));
      }, (error: unknown) => { if (mine === token) onResults(errorState(error instanceof Error ? error.message : 'Pencarian Gagal.', () => { input.dispatchEvent(new Event('input')); })); });
    }, 300);
  });
  return h('label', { class: 'ce-mp-search ce-mp-search-hero' }, icon('search', { size: 18 }), input);
}

async function showBeranda(): Promise<void> {
  const normal = h('div', { class: 'ce-stack' },
    serviceGrid(), promoCarousel('ALL'),
    merchantRail('Outlet Paling Laris', 'FOOD', 'sort=rating', () => { void showJelajah('FOOD'); }),
    merchantRail('Toko Paling Laris', 'SHOP', 'sort=rating', () => { void showJelajah('SHOP'); }),
    guideLink(),
    joinSection());
  const found = h('div', { class: 'ce-stack', hidden: true });
  const search = searchBox((node) => { found.hidden = !node; normal.hidden = !!node; if (node) mount(found, node); });
  mountPage(h('div', { class: 'ce-marketplace ce-mp ce-has-bottom-nav' },
    hero('Mau Pesan Apa Hari Ini?', { brand: true, extra: search }),
    padded(found, normal),
    marketplaceBottomNav('beranda')));
  // Warm the lists the bottom tabs open next.
  prefetch(['public/merchant-categories?merchant_type=FOOD', 'public/merchant-categories?merchant_type=SHOP', 'marketplace/merchants?merchant_type=FOOD', 'marketplace/merchants?merchant_type=SHOP']);
}

/** Two photo-style cards that invite visitors to become partners, then a quiet translucent "Tentang Cak Ed" footer. */
function joinSection(): HTMLElement {
  const company = companyUrl();
  const partner = (href: string, art: 'BIKE' | 'SHOP', title: string, note: string) => h('a', { class: 'ce-mp-join-card', href },
    h('span', { class: 'ce-mp-join-art', 'data-service': art.toLowerCase(), 'aria-hidden': 'true' }, h('img', { src: art === 'BIKE' ? '/gabung/foto/driver-hero.jpg' : '/gabung/foto/merchant-hero.jpg', alt: '', loading: 'lazy', width: 480, height: 360 })),
    h('strong', null, title), h('small', null, note), h('span', { class: 'ce-mp-join-cta' }, 'Gabung Sekarang'));
  return h('section', { class: 'ce-stack ce-mp-join' },
    h('h2', { class: 'ce-section-title' }, 'Gabung Bersama Cak Ed'),
    h('div', { class: 'ce-mp-join-row' }, partner('/gabung/driver', 'BIKE', 'Mitra Driver', 'Gabung Jadi Driver'), partner('/gabung/merchant', 'SHOP', 'Merchant', 'Jual Lewat Cak Ed')),
    company ? h('a', { class: 'ce-mp-about', href: company }, 'Tentang Cak Ed') : null);
}

// ---- Jelajah: Outlet (Ed Food) and Toko (Ed Shop) behind one switch, so the two are never confused ---------------------

type MerchantCategory = { id: string; name: string };
type BrowseType = 'FOOD' | 'SHOP';

/** One page for both lists: a Food / Shop switch and the search field share a single row, the category tiles and the
 * merchant list below always belong to the side that is switched on. */
async function showJelajah(type: BrowseType = 'FOOD', category: MerchantCategory | null = null, startTerm = ''): Promise<void> {
  let term = startTerm;
  let sort: 'rating' | 'newest' | undefined;
  let token = 0;
  const noun = type === 'FOOD' ? 'Outlet' : 'Toko';
  const searchInput = h('input', { type: 'search', class: 'ce-mp-search-input', name: 'q', placeholder: 'Cari ' + noun, 'aria-label': 'Cari ' + noun, autocomplete: 'off', value: startTerm });
  const switchButton = (value: BrowseType, label: string, glyph: IconName) => h('button', { type: 'button', role: 'tab', class: 'ce-mp-switch-btn', 'aria-selected': String(type === value), onClick: () => { if (type !== value) void showJelajah(value, null, searchInput.value.trim()); } }, icon(glyph, { size: 16 }), h('span', null, label));
  const controls = h('div', { class: 'ce-mp-switchrow' },
    h('div', { class: 'ce-mp-switch', role: 'tablist', 'aria-label': 'Jenis Merchant' }, switchButton('FOOD', 'Food', 'l-utensils'), switchButton('SHOP', 'Shop', 'l-shopping-bag')),
    h('label', { class: 'ce-mp-search' }, icon('search', { size: 18 }), searchInput));
  const categoryHost = h('div', { class: 'ce-mp-cat-strip', role: 'group', 'aria-label': 'Kategori ' + noun });
  const sortHost = h('div', { class: 'ce-mp-pills', role: 'group', 'aria-label': 'Urutkan' });
  const list = h('div', { class: 'ce-stack' });
  const drawSort = () => mount(sortHost, ([['rating', 'Rating Tertinggi'], ['newest', 'Baru Buka']] as const).map(([value, label]) => h('button', { type: 'button', class: 'ce-mp-pill', 'aria-pressed': String(sort === value), onClick: () => { sort = sort === value ? undefined : value; drawSort(); void load(); } }, label)));
  let searchTimer = 0;
  searchInput.addEventListener('input', () => { window.clearTimeout(searchTimer); searchTimer = window.setTimeout(() => { term = searchInput.value.trim(); void load(); }, 300); });

  async function load(): Promise<void> {
    const mine = ++token;
    mount(list, skeleton(3));
    try {
      const query = 'marketplace/merchants?merchant_type=' + type + (sort ? '&sort=' + sort : '') + (term ? '&q=' + encodeURIComponent(term) : '') + (category ? '&category_id=' + category.id : '');
      const { data } = await cachedGet<Merchant[]>(query);
      if (mine !== token) return; // a newer search or filter replaced this one
      if (!data.length) { mount(list, emptyState(term ? 'search' : 'package', term ? 'Tidak Ditemukan' : 'Belum Ada ' + noun, term ? 'Coba Kata Kunci Atau Kategori Lain.' : 'Belum Ada ' + (type === 'FOOD' ? 'Outlet' : 'Toko') + ' Yang Siap Menerima Order Di Sini.')); return; }
      mount(list, h('div', { class: 'ce-mp-list-wide' }, openFirst(data).map((item) => merchantCard(item, false))));
    } catch (error) { if (mine === token) mount(list, errorState(error instanceof Error ? error.message : 'Data Tidak Dapat Dimuat.', () => { void load(); })); }
  }

  mountPage(h('div', { class: 'ce-marketplace ce-mp ce-has-bottom-nav' },
    hero('Jelajah', { accent: 'brand', intro: type === 'FOOD' ? 'Ed Food · Pesan Makanan Dan Minuman' : 'Ed Shop · Belanja Kebutuhan', extra: controls }),
    padded(promoCarousel(type), categoryHost, h('div', { class: 'ce-mp-filters' }, sortHost), list, favoriteOutletCard(type)), marketplaceBottomNav('jelajah')));
  drawSort();
  void load();
  try {
    const { data } = await cachedGet<MerchantCategory[]>('public/merchant-categories?merchant_type=' + type);
    const chip = (label: string, glyph: IconName, active: boolean, onPick: () => void) => h('button', { type: 'button', class: 'ce-mp-chip', 'aria-pressed': String(active), onClick: onPick }, icon(glyph, { size: 16 }), h('span', null, label));
    const draw = () => mount(categoryHost, [chip('Semua', 'l-layout-grid', !category, () => { category = null; draw(); void load(); }),
      ...data.map((item) => chip(item.name, categoryGlyph(item.name, type), category?.id === item.id, () => { category = category?.id === item.id ? null : item; draw(); void load(); }))]);
    if (data.length) draw(); else categoryHost.hidden = true;
  } catch { categoryHost.hidden = true; } // categories are a shortcut only; the list still works without them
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
  restoreStashedCart();
  const body = h('div', { class: 'ce-stack ce-mp-store-page' }, padded(skeleton(4)));
  const bar = h('div');
  const toList = (): void => { void showJelajah(merchant.merchant_type); };
  let back = toList;
  mountPage(h('div', { class: 'ce-marketplace ce-mp ce-has-dock' }, h('span', { class: 'ce-mp-back ce-mp-back-float' }, backButton(() => back())), h('span', { class: 'ce-mp-cart-float' }, cartButton()), body, bar));
  try {
    if (branch) { await loadProducts(merchant, branch, body, bar); return; }
    const { data } = await cachedGet<{ merchant: Merchant; branches: Branch[] }>('marketplace/merchants/' + merchant.id + '/branches');
    if (!data.branches.length) { mount(body, storeHeader(data.merchant), padded(emptyState('pin', 'Belum Siap Menerima Order', 'Merchant Ini Belum Memiliki Cabang Yang Siap Menerima Order Marketplace.'))); return; }
    if (data.branches.length === 1) { await loadProducts(merchant, data.branches[0]!, body, bar); return; }
    // Several branches: the store's own cover, logo and name first, then one card per branch. Back from a branch returns to this list.
    const pickBranch = (): void => {
      back = toList;
      mount(bar);
      mount(body, storeHeader(data.merchant), padded(
        h('div', { class: 'ce-row-between' }, h('h2', { class: 'ce-section-title' }, 'Pilih Cabang'), h('small', { class: 'ce-muted' }, data.branches.length + ' Cabang')),
        h('div', { class: 'ce-mp-branches' }, data.branches.map((item) => branchCard(item, () => { back = pickBranch; window.scrollTo(0, 0); void loadProducts(merchant, item, body, bar); })))));
    };
    pickBranch();
  } catch (error) { mount(body, padded(errorState(error instanceof Error ? error.message : 'Data Tidak Dapat Dimuat.'))); }
}

function branchCard(branch: Branch, onPick: () => void): HTMLElement {
  const closed = branch.closed_today || (!branch.is_open_now && Boolean(branch.opens_at && branch.closes_at));
  return h('button', { type: 'button', class: 'ce-mp-branch' + (closed ? ' is-closed' : ''), onClick: onPick },
    h('span', { class: 'ce-mp-branch-icon', 'aria-hidden': 'true' }, icon('l-store', { size: 22 })),
    h('span', { class: 'ce-mp-branch-text' }, h('strong', null, branch.name), h('small', null, branch.address), hoursBadge(branch)),
    icon('chevron', { size: 18 }));
}

async function loadProducts(merchant: Merchant, branch: Branch, body: HTMLElement, bar: HTMLElement): Promise<void> {
  useBasket(merchant, branch);
  mount(body, skeleton(4));
  try {
    const { data } = await cachedGet<{ merchant: Merchant; products: Product[] }>('marketplace/branches/' + branch.id + '/products', 20_000);
    const open = !branch.closed_today && (branch.is_open_now || !branch.opens_at || !branch.closes_at); // no hours set = always open
    let term = '';
    let activeCategory: string | null = null;
    const categories = groupProducts(data.products, '').map((group) => group.category);
    const sections = h('div', { class: 'ce-stack ce-mp2-sections' });
    const chips = h('div', { class: 'ce-mp-cat-strip ce-mp2-tabs', role: 'group', 'aria-label': 'Kategori Produk' });
    const food = data.merchant.merchant_type === 'FOOD';
    const dock = data.products.length ? storeDock(food ? 'Menu' : 'Produk', () => openMenuSheet()) : null;
    const refreshBar = (): void => { dock?.refresh(); refreshCartBadges(); };
    const drawChips = (): void => mount(chips, [null, ...categories].map((category) => h('button', { type: 'button', class: 'ce-mp-chip', 'aria-pressed': String(activeCategory === category), onClick: () => { activeCategory = category; drawChips(); drawSections(); } }, h('span', null, category ?? 'Semua'))));
    const drawSections = (): void => {
      const groups = groupProducts(data.products, term).filter((group) => !activeCategory || group.category === activeCategory);
      mount(sections);
      if (!data.products.length) { sections.append(emptyState('package', 'Belum Ada Produk', 'Cabang Ini Belum Menambahkan Produk.')); return; }
      if (!groups.length) { sections.append(emptyState('search', 'Produk Tidak Ditemukan', 'Coba Kata Kunci Lain.')); return; }
      for (const group of groups) sections.append(h('section', { class: 'ce-stack' },
        h('h3', { class: 'ce-mp2-section-title' }, group.category, h('small', null, group.items.length + ' Produk')),
        h('div', { class: 'ce-mp2-list' }, group.items.map((product) => productCard(product, open, refreshBar)))));
    };
    /** The Menu button: every category with its number of products; a tap shows them all again and scrolls to that one. */
    const openMenuSheet = (): void => {
      const dialog = openDialog({ title: food ? 'Menu' : 'Produk', variant: 'sheet', guard: false,
        body: h('div', { class: 'ce-mp-menu' }, groupProducts(data.products, '').map((group, index) => h('button', { type: 'button', onClick: () => {
          activeCategory = null; term = ''; searchInput.value = '';
          drawChips(); drawSections();
          dialog.close();
          sections.children[index]?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
        } }, h('span', null, group.category), h('small', null, group.items.length + ' Produk')))) });
    };
    const searchInput = h('input', { type: 'search', class: 'ce-mp-search-input', name: 'q', placeholder: data.merchant.merchant_type === 'FOOD' ? 'Cari Menu' : 'Cari Produk', 'aria-label': 'Cari Produk', autocomplete: 'off' });
    let searchTimer = 0;
    searchInput.addEventListener('input', () => { window.clearTimeout(searchTimer); searchTimer = window.setTimeout(() => { term = searchInput.value.trim(); drawSections(); }, 200); });
    mount(body,
      storeHeader(data.merchant, branch),
      padded(
        h('div', { class: 'ce-mp2-info' }, h('span', { class: 'ce-mp2-addr' }, icon('pin', { size: 15 }), h('span', null, branch.address)), hoursBadge(branch)),
        open ? null : h('div', { class: 'ce-inline-notice ce-mp2-closed', role: 'status' }, (branch.closed_today ? 'Toko Libur Hari Ini' : 'Toko Sedang Tutup' + (branch.opens_at ? ' · Buka Pukul ' + branch.opens_at : '')) + '. Produk Bisa Dilihat, Tapi Belum Bisa Dipesan.'),
        h('div', { class: 'ce-mp2-tools' },
          h('label', { class: 'ce-mp-search ce-mp2-search' }, icon('search', { size: 18 }), searchInput),
          button('Katalog', { size: 'sm', icon: 'download', onClick: () => openCustomerCatalogDialog(data.merchant, branch) })),
        categories.length > 1 ? chips : null,
        sections,
        reportCard(data.merchant, branch)));
    mount(bar, dock?.root);
    if (categories.length > 1) drawChips();
    drawSections();
    refreshBar();
  } catch (error) { mount(body, padded(errorState(error instanceof Error ? error.message : 'Data Tidak Dapat Dimuat.'))); }
}

const CAK_ED_WHATSAPP = '6281335190701';
/** Foot of a store page (Cak Ed, 22 Des 2026, his words): a wrong price, hour or address reaches Cak Ed through WhatsApp, store name filled in. */
function reportCard(merchant: Merchant, branch: Branch): HTMLElement {
  const food = merchant.merchant_type === 'FOOD';
  const store = merchant.name + (branch.name === merchant.name ? '' : ' (' + branch.name + ')');
  return h('aside', { class: 'ce-mp-report' },
    h('span', { class: 'ce-mp-report-icon', 'aria-hidden': 'true' }, icon('l-message-heart', { size: 22 })),
    h('span', { class: 'ce-mp-report-text' }, h('strong', null, 'Bantu Cak Ed lebih baik lagi'), h('span', null, 'Informasikan ke Cak Ed jika ada info yang tidak akurat di ' + (food ? 'restoran' : 'toko') + ' ini ya')),
    h('a', { class: 'ce-mp-report-btn', href: 'https://wa.me/' + CAK_ED_WHATSAPP + '?text=' + encodeURIComponent('Halo Cak Ed, ada info yang tidak akurat di ' + store + ': '), target: '_blank', rel: 'noopener noreferrer' }, 'Lapor'));
}

/** Facebook-style store top: cover photo (the merchant's front photo), round profile photo (the logo), name, and category. The branch is
 * named only once one is chosen and only when it says more than the store's own name. */
function storeHeader(merchant: Merchant & { logo_url?: string | null; cover_url?: string | null }, branch?: Branch): HTMLElement {
  const cover = merchant.cover_url ? h('img', { class: 'ce-store-cover-img', src: merchant.cover_url, alt: '' }) : h('div', { class: 'ce-store-cover-fallback', 'aria-hidden': 'true' });
  const logo = merchant.logo_url ? h('img', { src: merchant.logo_url, alt: '' }) : icon(merchant.merchant_type === 'FOOD' ? 'l-utensils' : 'l-store', { size: 34 });
  return h('section', { class: 'ce-store', 'data-accent': accentOf(merchant.merchant_type) },
    h('div', { class: 'ce-store-cover' }, cover),
    h('div', { class: 'ce-store-id' },
      h('div', { class: 'ce-store-avatar' }, logo),
      h('div', { class: 'ce-store-name' }, h('h2', null, merchant.name), h('small', null, (merchant.merchant_type === 'FOOD' ? 'Ed Food' : 'Ed Shop') + (branch && branch.name !== merchant.name ? ' · ' + branch.name : '')), ratingBadge(merchant.rating_summary))));
}

/** The quantity stepper: one box with − and + flush against the number (Owner decision, 5 Okt 2026). `removable`: at 1 the minus is a bin,
 * because the next tap takes the line out of the cart. */
function quantityBox(current: number, onChange: (next: number) => void, removable = false): HTMLElement {
  const qty = h('strong', { 'aria-live': 'polite' }, String(current));
  const last = removable && current <= 1;
  const box = h('div', { class: 'ce-stepper ce-qty-box' + (last ? ' is-last' : '') },
    button(icon(last ? 'l-trash' : 'minus', { size: 16 }), { size: 'sm', label: last ? 'Hapus' : 'Kurangi', onClick: () => onChange(Number(qty.textContent) - 1) }),
    qty,
    button(icon('plus', { size: 16 }), { size: 'sm', variant: 'primary', label: 'Tambah', onClick: () => onChange(Number(qty.textContent) + 1) }));
  return box;
}

/** One product: name, description and price on the left, the photo with its action on the right (Cak Ed, 22 Des 2026). A product without
 * requests steps in place; every request of a product is a row of its own under it with its own quantity, so nothing has to be changed or
 * removed from the cart page. A tap on the product opens the sheet (choices, note, Beli Sekarang). */
function productCard(product: Product, storeOpen: boolean, onChange: () => void): HTMLElement {
  const variants = product.variants && product.variants.skus.length ? product.variants : null;
  const range = variants ? activePriceRange(variants) : null;
  const soldOut = variants ? range === null : false;
  const priceText = variants ? (range === null ? 'Habis' : range[0] === range[1] ? rupiah(range[0]) : rupiahShort(range[0]) + ' – ' + rupiahShort(range[1])) : rupiah(product.price);
  const photo = product.photo_urls[0];
  const image = photo ? h('img', { class: 'ce-product-photo', src: photo, alt: '', loading: 'lazy' }) : h('div', { class: 'ce-product-photo ce-product-photo-empty', 'aria-hidden': 'true' }, icon('l-image', { size: 26 }));
  const orderable = storeOpen && !soldOut;
  const plainKey = cartKey(product.id, []);
  const lines = linesOfProduct(cart, product.id);
  const steps = !variants && !product.option_groups.length && lines.every(([key]) => key === plainKey);
  const redraw = (): void => { node.replaceWith(productCard(product, storeOpen, onChange)); onChange(); };
  const change = (key: string, next: number): void => { setLineQuantity(cart, key, next); redraw(); };
  const openSheet = (): void => openProductSheet(product, redraw);
  const add = (): void => { cart.set(plainKey, { product, quantity: 1, chosenChoices: [], unitPrice: product.price, sku: null, note: '' }); redraw(); };
  const action = !orderable ? h('span', { class: 'ce-mp2-state' }, storeOpen ? 'Habis' : 'Tutup')
    : steps && lines.length ? quantityBox(lines[0]![1].quantity, (next) => change(plainKey, next), true)
    : lines.length ? button('Request Lain', { size: 'sm', variant: 'secondary', label: 'Tambah ' + product.name + ' Dengan Request Lain', onClick: openSheet })
    : button('Tambah', { size: 'sm', variant: 'primary', icon: 'plus', label: 'Tambah ' + product.name, onClick: steps ? add : openSheet });
  const ownTap = { onClick: (event: Event) => event.stopPropagation() }; // a tap on a control is not a tap on the product
  const lineRow = ([key, line]: [string, CartLine]): HTMLElement => h('div', { class: 'ce-mp2-line' },
    h('div', { class: 'ce-mp2-line-text' }, h('strong', null, requestText(line) || line.note || 'Tanpa Request'), requestText(line) && line.note ? h('small', null, line.note) : null),
    h('span', { class: 'ce-money' }, rupiah(line.unitPrice * line.quantity)),
    quantityBox(line.quantity, (next) => change(key, next), true));
  const node = h('article', { class: 'ce-mp2-card' + (orderable ? '' : ' is-off'), ...(orderable ? { role: 'button', tabindex: '0', onClick: openSheet, onKeydown: (event: KeyboardEvent) => { if (event.key === 'Enter' && event.target === node) openSheet(); } } : {}) },
    h('div', { class: 'ce-product-text ce-mp2-text' }, h('strong', null, product.name), product.description ? h('small', { class: 'ce-mp2-desc' }, product.description) : null, h('strong', { class: 'ce-money' }, priceText),
      variants ? h('small', { class: 'ce-hint' }, variants.groups.map((group) => group.options.length + ' ' + group.name).join(' · ')) : null),
    h('div', { class: 'ce-mp2-side' }, h('div', { class: 'ce-mp2-photo' }, image), h('div', { class: 'ce-mp2-action', ...ownTap }, action)),
    lines.length && !(steps && orderable) ? h('div', { class: 'ce-mp2-lines', ...ownTap }, lines.map(lineRow)) : null);
  return node;
}

/** One sheet for every product: variants (price of each option, sold-out ones disabled), add-ons such as "tambah nasi",
 * quantity, and a total that always equals what the cart line and checkout will charge. Variants and add-ons combine. */
function openProductSheet(product: Product, onAdded: () => void): void {
  const variants = product.variants && product.variants.skus.length ? product.variants : null;
  const picks: (string | undefined)[] = variants ? variants.groups.map(() => undefined) : [];
  // A variant group with a single option has nothing to choose, so it is pre-picked.
  variants?.groups.forEach((group, index) => { if (group.options.length === 1) picks[index] = group.options[0]; });
  const quantity = { value: 1 };
  const addOns = product.option_groups.map((group) => ({ group, chosen: new Set<string>(group.selection_type === 'SINGLE' && group.required && group.choices[0] ? [group.choices[0].id] : []) }));
  const total = h('strong', { class: 'ce-money' });
  const note = h('small', { class: 'ce-hint', role: 'status' });
  const addButton = button('Tambah Ke Keranjang', { variant: 'secondary', icon: 'l-shopping-cart', full: true });
  const buyButton = button('Beli Sekarang', { variant: 'primary', icon: 'check', full: true });
  // For any product, also one without choices: the customer's own words travel with this request to the Merchant and the Driver.
  const wish = field({ name: 'note', label: 'Catatan (Opsional)', maxlength: 120, placeholder: 'Contoh: Kuah Dipisah', capitalize: true });
  const variantHost = h('div', { class: 'ce-stack' });
  const addOnHost = h('div', { class: 'ce-stack' });
  const qtyHost = h('div');
  const chosenChoices = (): OptionChoice[] => addOns.flatMap(({ group, chosen }) => group.choices.filter((choice) => chosen.has(choice.id)));
  const currentSku = () => { const key = variants ? comboKey(variants, picks) : null; return key && variants ? variants.skus.find((row) => row.key === key) ?? null : null; };
  const missingAddOn = () => addOns.find(({ group, chosen }) => group.required && chosen.size === 0)?.group.name ?? null;

  const refresh = (): void => {
    const sku = currentSku();
    const base = variants ? (sku && sku.status === 'ACTIVE' ? sku.price : null) : product.price;
    const price = base === null ? null : linePrice(base, chosenChoices().map((choice) => choice.price_delta), quantity.value);
    const missing = missingAddOn();
    total.textContent = price ? rupiah(price.total) : '—';
    if (variants && (!sku || sku.status !== 'ACTIVE') && picks.every((pick) => pick !== undefined)) note.textContent = 'Kombinasi Ini Tidak Tersedia. Pilih Kombinasi Lain.';
    else if (variants && picks.some((pick) => pick === undefined)) note.textContent = 'Pilih ' + variants.groups.filter((_group, index) => picks[index] === undefined).map((group) => group.name).join(', ') + ' Terlebih Dahulu.';
    else if (missing) note.textContent = 'Pilih ' + missing + ' Terlebih Dahulu.';
    else note.textContent = variants ? sku?.label ?? '' : '';
    addButton.toggleAttribute('disabled', price === null || missing !== null);
    buyButton.toggleAttribute('disabled', price === null || missing !== null);
    addButton.replaceChildren(icon('l-shopping-cart', { size: 18 }), document.createTextNode(price ? ' Keranjang · ' + rupiahShort(price.total) : ' Tambah Ke Keranjang'));
    if (variants) variants.groups.forEach((group, groupIndex) => {
      const showPrice = optionsDifferInPrice(variants, picks, groupIndex);
      variantHost.querySelectorAll<HTMLButtonElement>('button[data-group="' + groupIndex + '"]').forEach((node) => {
        const option = node.dataset.option!;
        const state = optionState(variants, picks, groupIndex, option);
        node.setAttribute('aria-pressed', String(picks[groupIndex] === option));
        node.disabled = state.soldOut;
        node.classList.toggle('is-soldout', state.soldOut);
        const priceNode = node.querySelector('small');
        if (priceNode) priceNode.textContent = state.soldOut ? 'Habis' : showPrice && state.price !== null ? rupiahShort(state.price) : '';
      });
    });
  };
  if (variants) mount(variantHost, variants.groups.map((group, groupIndex) => h('div', { class: 'ce-mp2-group' },
    h('h3', null, group.name, h('span', { class: 'ce-mp2-req' }, 'Wajib')),
    h('div', { class: 'ce-mp2-opts', role: 'group', 'aria-label': group.name }, group.options.map((option) => h('button', { type: 'button', class: 'ce-mp2-opt', 'data-group': String(groupIndex), 'data-option': option, 'aria-pressed': 'false', onClick: () => {
      picks[groupIndex] = picks[groupIndex] === option ? undefined : option;
      refresh();
    } }, h('span', null, option), h('small', null)))))));
  mount(addOnHost, addOns.map(({ group, chosen }) => {
    const single = group.selection_type === 'SINGLE';
    const rowsHost = h('div', { class: 'ce-mp2-rows', role: single ? 'radiogroup' : 'group', 'aria-label': group.name });
    const drawRows = (): void => mount(rowsHost, group.choices.map((choice) => {
      const on = chosen.has(choice.id);
      return h('button', { type: 'button', class: 'ce-mp2-row', role: single ? 'radio' : 'checkbox', 'aria-checked': String(on), onClick: () => {
        if (single) { if (on && !group.required) chosen.delete(choice.id); else { chosen.clear(); chosen.add(choice.id); } } else if (on) chosen.delete(choice.id); else chosen.add(choice.id);
        drawRows(); refresh();
      } }, h('span', { class: 'ce-mp2-mark' + (single ? ' is-radio' : '') }, on ? icon('l-check', { size: 14 }) : null), h('span', { class: 'ce-mp2-rowname' }, choice.name), choice.price_delta !== 0 ? h('span', { class: 'ce-mp2-rowprice' }, (choice.price_delta > 0 ? '+' : '−') + rupiahShort(Math.abs(choice.price_delta))) : null);
    }));
    drawRows();
    return h('div', { class: 'ce-mp2-group' }, h('h3', null, group.name, h('span', { class: 'ce-mp2-req' + (group.required ? '' : ' is-optional') }, group.required ? 'Wajib' : single ? 'Opsional' : 'Opsional · Bisa Lebih Dari Satu')), rowsHost);
  }));
  const renderQty = (): void => mount(qtyHost, quantityBox(quantity.value, (next) => { quantity.value = Math.max(1, Math.min(99, next)); renderQty(); refresh(); }));
  renderQty();
  const dialog = openDialog({
    title: product.name, variant: 'sheet', guard: false,
    body: [product.description ? h('p', { class: 'ce-muted' }, product.description) : null, variantHost, addOnHost, wish.root,
      h('div', { class: 'ce-row-between ce-mp2-qty' }, h('span', null, 'Jumlah'), qtyHost), h('div', { class: 'ce-row-between' }, h('span', null, 'Total'), total), note],
    footer: h('div', { class: 'ce-stack' }, buyButton, addButton),
  });
  /** The line the sheet describes, or null while a variant or a required add-on is still missing. */
  const picked = (): { key: string; chosen: OptionChoice[]; unit: number; sku: ReturnType<typeof currentSku> } | null => {
    const sku = currentSku();
    if (variants && (!sku || sku.status !== 'ACTIVE')) return null;
    if (missingAddOn()) return null;
    const chosen = chosenChoices();
    const { unit } = linePrice(variants ? sku!.price : product.price, chosen.map((choice) => choice.price_delta), 1);
    return { key: cartKey(product.id, chosen.map((choice) => choice.id), sku?.key ?? '', wish.value()), chosen, unit, sku };
  };
  const lineOf = (pick: NonNullable<ReturnType<typeof picked>>, count: number): CartLine => ({ product, quantity: Math.min(99, count), chosenChoices: pick.chosen, unitPrice: pick.unit, sku: pick.sku ? { key: pick.sku.key, label: pick.sku.label } : null, note: wish.value().trim() });
  addButton.addEventListener('click', () => {
    const pick = picked();
    if (!pick) return;
    cart.set(pick.key, lineOf(pick, (cart.get(pick.key)?.quantity ?? 0) + quantity.value));
    dialog.close();
    toast('Ditambahkan Ke Keranjang.', 'success');
    onAdded();
  });
  buyButton.addEventListener('click', () => {
    const pick = picked();
    if (!pick) return;
    dialog.close();
    buyNow(pick.key, lineOf(pick, quantity.value));
  });
  refresh();
}

// ---- Saved addresses: up to three slots per customer (Rumah, Kantor, Sekolah, Lainnya) ----------------------------

type SavedAddress = { slot: number; label: string; address: string; region_name: string; latitude: number | null; longitude: number | null };
const SEARCH_HINT = 'Ketik Nama Tempat Atau Alamat Di Atas Lalu Pilih Dari Daftar: Pin Di Peta Pindah Otomatis, Dan Bisa Digeser.';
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
  const locator = regionLocator(region, { address, mineHint: SEARCH_HINT });
  const chips = h('div', { class: 'ce-mp-pills', role: 'group', 'aria-label': options.label, hidden: true });
  const head = h('div', { class: 'ce-row-between', hidden: true }, h('strong', { class: 'ce-mp-picker-label' }, options.label), h('a', { href: '#', onClick: (event: Event) => { event.preventDefault(); void showProfil(); } }, 'Kelola'));
  const summary = h('div', { class: 'ce-mp-conf', role: 'status', hidden: true });
  const fields = h('div', { class: 'ce-stack' }, address.root, locator.root);
  let rows: SavedAddress[] = [];
  let current = -1; // -1 = the customer types the address
  const fire = (): void => { address.input.dispatchEvent(new Event('input', { bubbles: true })); region.input.dispatchEvent(new Event('change', { bubbles: true })); };
  const draw = (): void => mount(chips, [...rows.map((row, index) => [addressLabelText(row.label), index] as const), ['Ketik Sendiri', -1] as const].map(([text, index]) =>
    h('button', { type: 'button', class: 'ce-mp-pill', 'aria-pressed': String(current === index), onClick: () => choose(index) }, text)));
  const choose = (index: number): void => {
    const wasSaved = current >= 0;
    current = index;
    const row = rows[index];
    const hasPoint = Boolean(row && row.latitude !== null && row.longitude !== null);
    if (row) {
      address.input.value = row.address; region.input.value = row.region_name; fire();
      // Saved addresses always bring their map point; an old one without a point asks for it right here.
      if (hasPoint) locator.setPoint({ latitude: row.latitude!, longitude: row.longitude! }, false); else locator.clear();
      mount(summary, icon('check', { size: 16 }), h('div', null, h('strong', null, row.address), h('small', null, addressLabelText(row.label) + ' · Wilayah ' + row.region_name + (hasPoint ? '' : ' · Titik Di Peta Belum Ada'))));
    } else { locator.clear(); if (wasSaved) { address.input.value = ''; region.input.value = ''; fire(); } }
    summary.hidden = !row;
    fields.hidden = Boolean(row) && hasPoint;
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
  const locator = regionLocator(region, { address, mineHint: SEARCH_HINT });
  let regionOptions: RegionOption[] = [];
  attachRegionCombobox(region, () => regionOptions);
  attachRegionSuggestion(address, region, () => regionOptions.map((option) => option.name), { quietWhenNone: true });
  void get<RegionOption[]>('marketplace/service-regions?detail=1', { anonymous: true }).then(({ data }) => { regionOptions = data; }, () => { /* the list just stays empty */ });
  if (current) {
    label.input.value = current.label; address.input.value = current.address; region.input.value = current.region_name;
    label.input.dispatchEvent(new Event('change', { bubbles: true }));
    if (current.latitude !== null && current.longitude !== null) locator.setPoint({ latitude: current.latitude, longitude: current.longitude }, false);
  }
  const save = button('Simpan Alamat', { variant: 'primary', icon: 'check', full: true });
  const remove = current ? button('Hapus Alamat', { variant: 'ghost', full: true }) : null;
  const dialog = openDialog({ title: 'Alamat ' + slot, variant: 'sheet', body: [label.root, address.root, locator.root], footer: h('div', { class: 'ce-stack ce-mp-dialog-actions' }, save, remove) });
  save.addEventListener('click', () => {
    const parts = [label, address, region];
    for (const part of parts) part.setError(null);
    const missing = parts.filter((part) => part.value() === '');
    if (missing.length) { for (const part of missing) part.setError('Wajib Diisi.'); missing[0]!.input.focus(); return; }
    const at = locator.point();
    if (!at) { address.setError('Pilih Tempat Dari Daftar, Lokasi Saya, Atau Geser Pin Di Peta Agar Titik Alamat Tersimpan.'); address.input.focus(); return; }
    void withBusy(save, async () => {
      await put('customer/addresses/' + slot, { label: label.value(), address: address.value(), region_name: region.value(), latitude: at.latitude, longitude: at.longitude });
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
        h('div', { class: 'ce-mp-slot-text' }, h('strong', null, row ? addressLabelText(row.label) : 'Alamat ' + slot), h('small', null, row ? row.address + ' · ' + row.region_name + (row.latitude === null ? ' · Titik Di Peta Belum Ada, Ketuk Ubah' : '') : 'Belum Diisi')),
        button(row ? 'Ubah' : 'Isi', { size: 'sm', onClick: () => { openAddressDialog(slot, row, () => { void draw(); }); } }));
    }));
  };
  void draw();
  return card('Alamat Saya', h('div', { class: 'ce-stack' }, h('small', { class: 'ce-hint ce-desc-hide' }, 'Sampai 3 Alamat, Bisa Dipilih Saat Memesan.'), list));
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
type DriverChoice = { id: string; name: string; gender: Gender | null; photo_url: string | null; is_gacor: boolean; is_new: boolean; rating: { average: number; count: number } | null; status: 'READY' | 'BUSY'; active_orders: number; wait_minutes: number | null; wait_region: string | null };
type DriverList = { drivers: DriverChoice[]; gender_counts: { all: number; L: number; P: number } };
type RequestResult = { name: string | null; offer: 'SENT' | 'FALLBACK' | null };

/** The customer may pick any ON BID driver (no gender filter since 16 Nov 2026). A driver still on the road needs an explicit "Bersedia Menunggu" first, showing the estimated minutes. */
function driverChoiceCard(order: () => { merchant_branch_id: string } | { service_code: string }, region: () => string) {
  let chosen: DriverChoice | null = null;
  let data: DriverList | null = null;
  let failed = false;
  let ticket = 0;
  const notice = h('div', { class: 'ce-inline-notice ce-mp-driver-note', role: 'status', hidden: true });
  const listHead = h('div', { class: 'ce-row-between', hidden: true });
  const list = h('div', { class: 'ce-mp-drivers' });
  const picked = h('div', { class: 'ce-mp-conf', role: 'status', hidden: true });
  const root = h('section', { class: 'ce-mp-card', hidden: true },
    h('h2', null, 'Pilih Driver'),
    h('small', { class: 'ce-hint' }, 'Opsional. Tidak Memilih? Sistem Akan Mencarikan Driver Untuk Anda.'),
    notice, listHead, list, picked);

  const waitText = (driver: DriverChoice): string => (driver.status === 'READY' ? 'Siap' : driver.wait_minutes === null ? 'Sibuk' : '± ' + driver.wait_minutes + ' Mnt');

  function pick(driver: DriverChoice): void {
    if (chosen?.id === driver.id) { chosen = null; draw(); return; }
    if (driver.status === 'READY') { chosen = driver; draw(); return; }
    const dialog = openDialog({
      title: 'Driver Masih Mengantar', variant: 'sheet',
      body: h('div', { class: 'ce-stack' },
        driver.wait_minutes !== null
          ? h('div', { class: 'ce-mp-wait' }, h('small', null, 'Perkiraan Perlu Menunggu'), h('strong', { class: 'ce-mp-wait-big' }, '± ' + driver.wait_minutes + ' Menit'),
            driver.wait_region ? h('small', { class: 'ce-muted ce-desc-hide' }, 'Berdasarkan Kebiasaan Driver Menyelesaikan Order Di Wilayah ' + driver.wait_region + '.') : null)
          : h('p', { class: 'ce-muted' }, 'Perkiraan Waktu Tunggu Belum Tersedia Karena Data Belum Cukup.'),
        h('p', { class: 'ce-muted ce-desc-hide' }, 'Setelah Pesanan Dibuat, ' + driver.name + ' Langsung Menerima Notifikasi Dan Menjemput Setelah Order Sebelumnya Selesai.')),
      footer: h('div', { class: 'ce-stack ce-mp-dialog-actions' },
        button('Bersedia Menunggu', { variant: 'primary', full: true, onClick: () => { chosen = driver; draw(); dialog.close(); } }),
        button('Pilih Driver Lain', { full: true, onClick: () => dialog.close() })),
    });
  }

  function draw(): void {
    const shown = data?.drivers ?? [];
    let message = '';
    if (failed) message = 'Daftar Driver Belum Dapat Dimuat. Anda Tetap Bisa Membuat Pesanan Tanpa Memilih Driver.';
    else if (data && !shown.length) message = 'Belum Ada Driver Yang ON BID Saat Ini. Pesanan Tetap Diteruskan Ke Admin.';
    notice.hidden = !message;
    notice.textContent = message;
    listHead.hidden = !shown.length;
    mount(listHead, h('strong', { class: 'ce-mp-picker-label' }, 'Driver ON BID'), shown.some((driver) => driver.is_gacor) ? h('span', { class: 'ce-mp-gacor-legend' }, gacorBadge(22), gacorInfoButton()) : null);
    mount(list, shown.map((driver) => {
      const seen = customerRating({ is_new: driver.is_new, average: driver.rating?.average ?? null, count: driver.rating?.count ?? 0 });
      return h('button', { type: 'button', class: 'ce-mp-driver', 'aria-pressed': String(chosen?.id === driver.id), onClick: () => pick(driver) },
        h('span', { class: 'ce-mp-driver-av', 'aria-hidden': 'true' }, driver.photo_url ? h('img', { src: driver.photo_url, alt: '', loading: 'lazy' }) : driver.name.slice(0, 2).toUpperCase()),
        h('span', { class: 'ce-mp-driver-text' },
          h('strong', null, driver.name, driver.is_gacor ? h('span', { class: 'ce-mp-driver-gacor' }, gacorBadge(20)) : null),
          h('small', { class: 'ce-mp-driver-rate' }, seen.rated ? [icon('star', { size: 12, filled: true }), ' ' + seen.text] : seen.text)),
        h('span', { class: 'ce-mp-driver-state', 'data-state': driver.status }, waitText(driver)));
    }));
    picked.hidden = !chosen;
    if (chosen) mount(picked, icon('check', { size: 16 }), h('div', null, h('strong', null, 'Driver Pilihan: ' + chosen.name), chosen.status === 'BUSY' ? h('small', null, chosen.wait_minutes === null ? 'Bersedia Menunggu' : 'Bersedia Menunggu ± ' + chosen.wait_minutes + ' Menit') : h('small', null, 'Siap Menerima Pesanan'))); else mount(picked, []);
  }

  async function load(): Promise<void> {
    const value = region();
    if (!value) { root.hidden = true; chosen = null; return; }
    root.hidden = false;
    const mine = ++ticket;
    try {
      const { data: next } = await post<DriverList>('marketplace/drivers', { ...order(), destination_region: value }, { anonymous: true });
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
    selection: (): { driverId?: string; gender?: Gender } => ({ ...(chosen ? { driverId: chosen.id } : {}) }),
    /** A reason the order cannot go out with the current choice, or null. */
    problem: (): string | null => null,
    result: (): string | null => chosen?.name ?? null,
  };
}

/** The lines of one store with a quantity box each; `onChange` redraws the page that shows them. */
function storeLines(store: StoreCart, onChange: () => void): HTMLElement {
  return h('div', { class: 'ce-mp-lines' }, [...store.lines.entries()].map(([key, line]) => {
    const detail = requestText(line);
    return h('div', { class: 'ce-mp-line' },
      h('div', { class: 'ce-mp-line-text' }, h('strong', null, line.product.name), detail ? h('small', null, detail) : null, line.note ? h('small', null, 'Catatan: ' + line.note) : null, h('strong', { class: 'ce-money' }, rupiah(line.unitPrice * line.quantity))),
      quantityBox(line.quantity, (next) => { setLineQuantity(store.lines, key, next); onChange(); }, true));
  }));
}

/** One card per store: its name, branch, "Tambah Menu" and its lines. */
function storeCard(store: StoreCart, onChange: () => void): HTMLElement {
  return h('section', { class: 'ce-mp-card' },
    h('div', { class: 'ce-row-between' }, h('h2', null, store.merchant.name), h('a', { href: '#', class: 'ce-mp-link', onClick: (event: Event) => { event.preventDefault(); void showMerchant(store.merchant, store.branch); } }, 'Tambah Menu')),
    h('small', { class: 'ce-hint' }, (store.merchant.merchant_type === 'FOOD' ? 'Ed Food' : 'Ed Shop') + ' · ' + store.branch.name),
    storeLines(store, onChange));
}

/** Keranjang (Cak Ed, 7 Des 2026): what the customer picked from every store so far, before checkout. */
function showKeranjang(): void {
  restoreStashedCart();
  const back = (): void => { if (currentMerchant && currentBranch) void showMerchant(currentMerchant, currentBranch); else void showBeranda(); };
  const host = h('div', { class: 'ce-stack' });
  const subtotal = h('strong', { class: 'ce-money' }, '');
  const footer = h('div', { class: 'ce-stack' });
  const draw = (): void => {
    const stores = filledStores();
    if (!stores.length) {
      mount(host, emptyState('l-shopping-cart', 'Keranjang Masih Kosong', 'Tambahkan Produk Dari Toko Mana Pun, Lalu Pesan Sekaligus.'));
      mount(footer, button('Mulai Belanja', { variant: 'primary', icon: 'home', full: true, onClick: () => { void showBeranda(); } }));
      return;
    }
    subtotal.textContent = rupiah(cartSubtotal());
    mount(host, stores.map((store) => storeCard(store, draw)));
    mount(footer,
      h('div', { class: 'ce-row-between' }, h('span', null, 'Subtotal Produk · ' + cartCount() + ' Item' + (stores.length > 1 ? ' · ' + stores.length + ' Toko' : '')), subtotal),
      button('Checkout', { variant: 'primary', icon: 'check', full: true, onClick: () => void showCheckout() }),
      button('Tambah Dari Toko Lain', { variant: 'secondary', icon: 'plus', full: true, onClick: () => { void showBeranda(); } }));
    refreshCartBadges();
  };
  mountPage(h('div', { class: 'ce-marketplace ce-mp' }, header('Keranjang', back, false), padded(host, footer)));
  draw();
}

async function showCheckout(): Promise<void> {
  if (!filledStores().length) { void showBeranda(); return; }
  await restoreSession();
  // The first store is the titik nol of the ongkir; the list of drivers and the regions follow it.
  const branch = filledStores()[0]!.branch;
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
  const quoteBox = h('div', { class: 'ce-mp-quote', role: 'status' });
  const summary = h('div', { class: 'ce-inline-notice', role: 'alert', hidden: true });
  const submitLabel = h('span', null, 'Buat Pesanan');
  const submit = button(submitLabel, { variant: 'primary', type: 'submit', icon: 'check', full: true });
  const all: Field[] = [...(needsIdentity ? [name, phone] : []), address, region, notes];
  let quoted = false;
  const driverCard = driverChoiceCard(() => ({ merchant_branch_id: branch.id }), () => region.value());

  // The cart lives on this page: each store keeps its own lines with a quantity box and the estimate follows every change.
  const storeCards = h('div', { class: 'ce-stack' });
  const drawLines = (): void => {
    if (!filledStores().length) { void showBeranda(); return; }
    mount(storeCards, filledStores().map((store) => storeCard(store, () => { drawLines(); drawSummary(); void refreshQuote(); })));
    refreshCartBadges();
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
      const { data } = await post<CartQuote>('marketplace/cart-quote', { stores: storesPayload(), destination_region: region.value() }, { anonymous: true });
      quoted = true;
      // The ongkir is shown by name only (Ongkos kirim, Tambah tempat · Toko), never as a formula.
      mount(quoteBox, keyValues([
        ['Subtotal Produk', rupiah(data.product_subtotal)], ...data.ongkir.map((row) => [row.label, rupiah(row.amount)] as const),
        ...(data.promo_discount > 0 ? [['Diskon Promo', '− ' + rupiah(data.promo_discount)] as const] : []),
        ['Total', rupiah(data.total_amount)],
      ]), data.places === 1 && data.basis ? h('small', { class: 'ce-hint' }, 'Ongkir Dari ' + (data.basis.origin ? data.basis.origin.region + ' (' + (data.basis.origin.tariff_type === 'NO_LAMKOT' ? 'NO LAMKOT' : 'LAMKOT') + ')' : 'Outlet') + ' Ke ' + (data.basis.destination?.region ?? region.value()) + '.') : null);
      submitLabel.textContent = 'Buat Pesanan · ' + rupiah(data.total_amount);
    } catch (error) { quoted = false; mount(quoteBox, error instanceof Error ? error.message : 'Estimasi Ongkir Tidak Dapat Dimuat.'); }
  }
  region.input.addEventListener('change', () => { void refreshQuote(); void driverCard.load(); });

  const form = h('form', { class: 'ce-form ce-mp-form', novalidate: true },
    summary,
    h('section', { class: 'ce-mp-card' }, h('h2', null, 'Alamat Pengantaran'), h('div', { class: 'ce-stack' }, needsIdentity ? name.root : identityCard(), needsIdentity ? phone.root : null, addressPicker({ label: 'Antar Ke Alamat Mana?', address, region }))),
    storeCards,
    h('a', { href: '#', class: 'ce-mp-link', onClick: (event: Event) => { event.preventDefault(); void showBeranda(); } }, '+ Tambah Dari Toko Lain'),
    driverCard.root,
    notes.root,
    h('section', { class: 'ce-mp-card' }, h('h2', null, 'Ringkasan Pembayaran'), quoteBox),
    h('div', { class: 'ce-mp-submit' }, submit));

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    summary.hidden = true;
    for (const part of all) part.setError(null);
    const missing = all.filter((part) => part.input.required && part.value() === '');
    if (missing.length) { for (const part of missing) part.setError('Wajib Diisi.'); summary.hidden = false; summary.textContent = 'Lengkapi ' + missing.length + ' Isian Wajib.'; missing[0]!.input.focus(); return; }
    const driverProblem = driverCard.problem();
    if (driverProblem) { summary.hidden = false; summary.textContent = driverProblem; return; }
    const wanted = driverCard.selection();
    const wantedName = driverCard.result();
    void withBusy(submit, async () => {
      if (needsIdentity) await ensureCustomerSession(name, phone);
      const { data } = await post<CartOrderResult>('customer/cart-orders', {
        stores: storesPayload(),
        destination: { address: address.value(), region_name: region.value(), ...(notes.value() ? { notes: notes.value() } : {}) },
        payment_method: 'CASH_COD',
        ...(wanted.driverId ? { requested_driver_id: wanted.driverId } : {}), ...(wanted.gender ? { requested_gender: wanted.gender } : {}),
      }, { idempotent: true });
      if (stashedBaskets) { restoreStashedCart(); } else resetCart();
      showSuccess({ ...data, total_amount: data.group.total_amount, delivery_fee: data.group.delivery_fee, promo_discount: data.group.promo_discount }, null, { name: wantedName, offer: data.request_offer });
    }, (error) => { toast(error.message, 'error'); });
  });

  mountPage(h('div', { class: 'ce-marketplace ce-mp' },
    header('Checkout', () => { if (currentMerchant && currentBranch) void showMerchant(currentMerchant, currentBranch); else void showBeranda(); }, false),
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
  RANDOM: { code: 'ED_RANDOM', label: 'Ed-Random', intro: 'Bantuan Harian Dikerjakan Driver Kami.' },
  CASH: { code: 'ED_CASH', label: 'Tarik/Setor Tunai', intro: 'Setor Atau Tarik Uang Tanpa Keluar Rumah.' },
} as const;

async function showServiceOrder(kind: keyof typeof SERVICE_ORDER): Promise<void> {
  const service = SERVICE_ORDER[kind];
  await restoreSession(); // a returning Customer has no token yet on a fresh page load; without this the form would ask for name and number again
  const needsIdentity = !credentials.token;
  const name = field({ name: 'name', label: 'Nama Anda', required: true, maxlength: 120, capitalize: true });
  const phone = field({ name: 'whatsapp', label: 'Nomor WhatsApp', required: true, type: 'tel', inputmode: 'tel', placeholder: '08xxxxxxxxxx' });
  let regionOptions: RegionOption[] = [];
  const senderName = field({ name: 'sender_name', label: 'Nama Pengirim (Opsional)', maxlength: 120, capitalize: true });
  const senderPhone = field({ name: 'sender_whatsapp', label: 'WhatsApp Pengirim (Opsional)', type: 'tel', inputmode: 'tel', placeholder: '08xxxxxxxxxx' });
  // Ed Send: the customer is either the sender (the pickup is their address) or the receiver (the destination is).
  let role: 'sender' | 'receiver' = 'sender';
  const recipientName = field({ name: 'recipient_name', label: 'Nama Penerima (Opsional)', maxlength: 120, capitalize: true });
  const recipientPhone = field({ name: 'recipient_whatsapp', label: 'WhatsApp Penerima (Opsional)', type: 'tel', inputmode: 'tel', placeholder: '08xxxxxxxxxx' });
  const itemDescription = kind === 'RANDOM'
    ? field({ name: 'item_description', label: 'Butuh Bantuan Apa?', required: true, multiline: true, maxlength: 300, capitalize: true, placeholder: 'Tulis Bantuan Yang Dibutuhkan…', hint: 'Pilih Saran Di Bawah Atau Tulis Sendiri.' })
    : field({ name: 'item_description', label: 'Detail Barang', required: true, multiline: true, maxlength: 1000, capitalize: true, hint: 'Jenis, Ukuran, Dan Berat Perkiraan Barang.' });
  // Ed-Random: suggestions come from Master Data > Saran Bantuan; tapping one fills the request, which can still be edited.
  const suggestionHost = h('div', { class: 'ce-mp-pills', role: 'group', 'aria-label': 'Saran Bantuan' });
  if (kind === 'RANDOM') {
    void get<{ suggestions: string[] }>('marketplace/random-options', { anonymous: true }).then(({ data }) => {
      mount(suggestionHost, data.suggestions.map((text) => h('button', { type: 'button', class: 'ce-mp-pill', onClick: () => { itemDescription.input.value = text; itemDescription.setError(null); itemDescription.input.focus(); } }, text)));
    }, () => { suggestionHost.hidden = true; });
  }
  const passengers = field({ name: 'passenger_count', label: 'Jumlah Penumpang', required: true, options: [1, 2, 3, 4, 5, 6].map((count) => ({ value: String(count), label: count + ' orang' })) });
  const schedule = field({ name: 'scheduled_pickup_at', label: kind === 'RANDOM' ? 'Jadwal Bantuan (Opsional)' : 'Jadwal Jemput (Opsional)', type: 'datetime-local', hint: kind === 'RANDOM' ? 'Kosongkan Bila Ingin Dibantu Secepatnya.' : 'Kosongkan Bila Ingin Dijemput Secepatnya. Admin Akan Menyesuaikan Penugasan Driver Dengan Jadwal Ini.' });
  const notes = field({ name: 'notes', label: 'Catatan (Opsional)', maxlength: 1000, capitalize: true });
  const cashPart = kind === 'CASH' ? cashFields() : null;
  // Ed-Random and Tarik/Setor Tunai have one address: it is both sides of the order.
  const onePlace = kind === 'RANDOM' || kind === 'CASH';
  const quoteBox = h('div', { class: 'ce-mp-quote', role: 'status' }, h('small', { class: 'ce-hint' }));
  const summary = h('div', { class: 'ce-inline-notice', role: 'alert', hidden: true });
  const submit = button('Buat Pesanan', { variant: 'primary', type: 'submit', icon: 'check', full: true });
  const all: Field[] = [...(needsIdentity ? [name, phone] : []), ...(kind === 'RANDOM' || kind === 'SEND' ? [itemDescription] : []), ...(kind === 'CAR' ? [passengers, schedule] : []), notes];

  // Ed-Random and Tarik/Setor Tunai have one place; the others go from a pickup (from) to a destination (to).
  const planner = tripPlanner({
    regions: () => regionOptions,
    saved: async () => (await loadSavedAddresses()).map((row) => ({ label: addressLabelText(row.label), address: row.address, region: row.region_name, point: row.latitude !== null && row.longitude !== null ? { latitude: row.latitude, longitude: row.longitude } : null })),
    onChange: () => { void refreshQuote(); void driverCard.load(); },
  });
  const place = (): TripStop | null => planner.stop('to');
  const driverCard = driverChoiceCard(() => ({ service_code: service.code }), () => place()?.region ?? '');
  const scheduled = (): boolean => (kind === 'CAR' || kind === 'RANDOM') && schedule.value() !== '';
  // A scheduled order gets its driver nearer the time, so no driver is picked for it now.
  const driverSlot = h('div', null, driverCard.root);
  schedule.input.addEventListener('change', () => { driverSlot.hidden = scheduled(); });

  let quoteTicket = 0;
  async function refreshQuote(): Promise<void> {
    const to = place(); const from = planner.stop('from');
    const mine = ++quoteTicket;
    planner.setFare(null);
    if (!to) return;
    try {
      // Ed-Random is priced from the region of the place only (Cak Ed, 9 Des 2026).
      const points = !onePlace && from?.point && to.point ? { pickup_point: from.point, destination_point: to.point } : {};
      const { data } = await post<{ delivery_fee: number; additional_charge: number; total_amount: number; basis?: 'ROUTE' | 'REGION'; distance_km?: number; route_line?: { distance_km: number; geometry: [number, number][] } }>('marketplace/service-quote', {
        service_code: service.code, destination_region: to.region, ...(!onePlace && from ? { pickup_region_name: from.region } : {}), ...points,
      }, { anonymous: true });
      if (mine !== quoteTicket) return;
      // The road route, or a straight line when the route server cannot answer.
      if (!onePlace && from?.point && to.point) planner.drawRoute(data.route_line && data.route_line.geometry.length > 1 ? data.route_line.geometry : [[from.point.longitude, from.point.latitude], [to.point.longitude, to.point.latitude]]);
      // The map shows the price once the trip is complete.
      planner.setFare(onePlace || from ? 'Ongkir ' + rupiah(data.delivery_fee) : null);
      mount(quoteBox, keyValues([...(data.basis === 'ROUTE' && data.distance_km ? [['Jarak Rute', data.distance_km.toLocaleString('id-ID') + ' km'] as const] : []), ['Ongkos', rupiah(data.delivery_fee)], ...(data.additional_charge > 0 ? [[kind === 'RANDOM' ? 'Biaya Layanan' : kind === 'CASH' ? 'Biaya Admin' : 'Biaya Tambahan', rupiah(data.additional_charge)] as const] : []), ['Total', rupiah(data.total_amount)], ...(cashPart?.value() ? [['Nominal Uang', rupiah(cashPart.value()!.amount)] as const, [cashPart.kind() === 'SETOR' ? 'Bayar Tunai Ke Driver' : 'Total Transfer', rupiah(cashPart.value()!.amount + data.total_amount)] as const] : [])]));
    } catch (error) { if (mine === quoteTicket) mount(quoteBox, error instanceof Error ? error.message : 'Estimasi Ongkir Tidak Dapat Dimuat.'); }
  }
  cashPart?.onChange(() => { void refreshQuote(); });

  const section = (title: string, ...children: Child[]) => h('section', { class: 'ce-mp-card' }, h('h2', null, title), ...children);
  const roleSwitch = h('div', { class: 'ce-stack' }, h('strong', { class: 'ce-mp-picker-label' }, 'Kamu Sebagai'), h('div', { class: 'ce-tabs', role: 'group', 'aria-label': 'Kamu Sebagai' }));
  // Ed Send: the other person's name and number follow the role.
  const otherHost = h('div', { class: 'ce-stack' });
  const stopSpecs = (): StopSpec[] => {
    if (kind === 'RANDOM') return [{ key: 'to', title: 'Lokasi Bantuan', empty: 'Bantuan Di Alamat Mana?', addressLabel: 'Alamat Bantuan' }];
    if (kind === 'CASH') return [{ key: 'to', title: 'Alamat', empty: 'Di Mana Alamat Anda?', addressLabel: 'Alamat' }];
    if (kind === 'SEND') return [
      { key: 'from', title: 'Barang Diambil Di', empty: 'Pilih Titik Pengambilan', addressLabel: 'Alamat Pengirim' },
      { key: 'to', title: 'Dikirim Ke', empty: 'Pilih Titik Penerima', addressLabel: 'Alamat Penerima' }];
    return [
      { key: 'from', title: 'Titik Jemput', empty: 'Dijemput Dari Mana?', addressLabel: 'Alamat Jemput' },
      { key: 'to', title: 'Tujuan', empty: 'Mau Ke Mana?', addressLabel: 'Alamat Tujuan' }];
  };
  const drawTrip = (): void => {
    planner.setStops(stopSpecs());
    mount(quoteBox, h('small', { class: 'ce-hint' }, onePlace ? 'Pilih Lokasi Untuk Melihat Estimasi Biaya.' : 'Pilih Tujuan Untuk Melihat Estimasi Ongkir.'));
    void driverCard.load();
    if (kind === 'SEND') {
      mount(roleSwitch.lastElementChild as HTMLElement, ([['sender', 'Pengirim'], ['receiver', 'Penerima']] as const).map(([value, text]) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(role === value), onClick: () => {
        if (role === value) return;
        role = value;
        drawTrip();
      } }, text)));
      mount(otherHost, role === 'sender' ? section('Penerima', recipientName.root, recipientPhone.root) : section('Pengirim', senderName.root, senderPhone.root));
    }
    // The customer's own side starts on their first saved address: the pickup, or for a receiver the destination.
    if (kind === 'RANDOM') return;
    const own = kind === 'CASH' || (kind === 'SEND' && role === 'receiver') ? 'to' : 'from';
    const wanted = role;
    void loadSavedAddresses().then(([first]) => {
      if (first && role === wanted && first.latitude !== null && first.longitude !== null) planner.fill(own, { address: first.address, region: first.region_name, point: { latitude: first.latitude, longitude: first.longitude } });
    });
  };
  drawTrip();

  const form = h('form', { class: 'ce-form ce-mp-form', novalidate: true },
    summary, needsIdentity ? name.root : identityCard(), needsIdentity ? phone.root : null,
    ...(kind === 'RANDOM' ? [section('Butuh Bantuan Apa?', itemDescription.root, suggestionHost)] : []),
    ...(kind === 'SEND' ? [roleSwitch] : []),
    planner.root,
    ...(cashPart ? [section('Uang', cashPart.root)] : []),
    ...(kind === 'SEND' ? [otherHost, itemDescription.root] : []),
    ...(kind === 'CAR' || kind === 'RANDOM' ? [...(kind === 'CAR' ? [passengers.root] : []), schedule.root] : []),
    driverSlot, notes.root, h('section', { class: 'ce-mp-card' }, h('h2', null, 'Estimasi'), quoteBox), submit);

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    summary.hidden = true;
    for (const part of all) part.setError(null);
    const required = [...all, ...(cashPart?.fields() ?? [])];
    for (const part of required) part.setError(null);
    const missing = required.filter((part) => part.input.required && part.value() === '');
    for (const part of missing) part.setError('Wajib Diisi.');
    const unset = stopSpecs().filter((spec) => !planner.stop(spec.key));
    for (const spec of unset) planner.setError(spec.key, 'Wajib Diisi.');
    if (missing.length || unset.length) {
      summary.hidden = false; summary.textContent = 'Lengkapi ' + (missing.length + unset.length) + ' Isian Wajib.';
      if (missing[0]) missing[0].input.focus(); else planner.open(unset[0]!.key);
      return;
    }
    if (cashPart && !cashPart.value()) { summary.hidden = false; summary.textContent = 'Nominal Uang Minimal Rp1.000.'; return; }
    // Recipient is optional, but a half-filled recipient is not accepted by the server: both or neither.
    if (kind === 'SEND' && role === 'sender' && (recipientName.value() === '') !== (recipientPhone.value() === '')) { const empty = recipientName.value() === '' ? recipientName : recipientPhone; empty.setError('Isi Nama Dan WhatsApp Penerima, Atau Kosongkan Keduanya.'); empty.input.focus(); return; }
    const to = place()!; const from = onePlace ? to : planner.stop('from')!;
    const body = (stop: TripStop) => ({ address: stop.address, region_name: stop.region, ...stop.point });
    const wanted = scheduled() ? {} : driverCard.selection();
    const wantedName = scheduled() ? null : driverCard.result();
    void withBusy(submit, async () => {
      if (needsIdentity) await ensureCustomerSession(name, phone);
      const { data } = await post<{ order_code: string; total_amount: number; delivery_fee: number; portal_url: string; scheduled_pickup_at: string | null; request_offer: RequestResult['offer'] }>('customer/service-orders', {
        service_code: service.code,
        pickup: { ...body(from), ...(kind === 'SEND' && role === 'receiver' && (senderName.value() || senderPhone.value()) ? { notes: ('Pengirim: ' + senderName.value() + ' ' + senderPhone.value()).trim().slice(0, 300) } : {}) },
        destination: body(to),
        ...(kind === 'SEND' ? { ...(role === 'sender' && recipientName.value() ? { recipient: { name: recipientName.value(), whatsapp: recipientPhone.value() } } : {}), item_description: itemDescription.value() } : {}),
        ...(kind === 'RANDOM' ? { item_description: itemDescription.value(), ...(schedule.value() ? { scheduled_pickup_at: new Date(schedule.value()).toISOString() } : {}) } : {}),
        ...(kind === 'CAR' ? { passenger_count: Number(passengers.value()) || undefined, ...(schedule.value() ? { scheduled_pickup_at: new Date(schedule.value()).toISOString() } : {}) } : {}),
        ...(cashPart ? { cash: cashPart.value() } : {}),
        ...(notes.value() ? { notes: notes.value() } : {}),
        ...(wanted.driverId ? { requested_driver_id: wanted.driverId } : {}),
        payment_method: 'CASH_COD',
      }, { idempotent: true });
      showSuccess({ ...data, promo_discount: 0 }, data.scheduled_pickup_at, { name: wantedName, offer: data.request_offer });
    }, (error) => { toast(error.message, 'error'); void driverCard.load(); });
  });

  mountPage(h('div', { class: 'ce-marketplace ce-mp' },
    hero(service.label, { accent: accentOf(kind), onBack: () => { void showBeranda(); }, intro: service.intro }),
    padded(form)));
  void get<RegionOption[]>('marketplace/service-regions?detail=1', { anonymous: true }).then(({ data }) => { regionOptions = data; }, () => { /* suggestion list stays empty; validation still catches a bad region */ });
}

// ---- Outlet favorit belum ada (Cak Ed, 13 Des 2026) -------------------------------------------------------------

type OutletHit = { id: string; name: string; address: string; region_name: string | null; latitude: number | null; longitude: number | null };

/** The card at the bottom of the Food / Shop list: the favourite outlet or store is not registered, so the customer writes it down and a driver buys it. */
function favoriteOutletCard(type: BrowseType): HTMLElement {
  const noun = type === 'FOOD' ? 'Outlet' : 'Toko';
  return h('section', { class: 'ce-mp-fav' }, h('strong', null, noun + ' Favoritmu Belum Ada?'),
    h('p', null, 'Tidak masalah. Tulis nama dan alamat ' + noun.toLowerCase() + ', Driver Cak Ed yang membelikan dan mengantarkannya.'),
    button('Pesan Dari ' + noun + ' Lain', { variant: 'primary', full: true, onClick: () => { void showFavoriteOutlet(type); } }));
}

/**
 * Pesan dari outlet atau toko yang belum terdaftar: Layanan sudah terisi, nama outlet dicari dari outlet hasil input driver (alamat dan region ikut
 * terisi, tidak ada kolom region), alamat atau titik di peta salah satu wajib, dan Pesanan satu baris satu barang (Pesanan, Jumlah/Porsi, Satuan untuk Shop).
 */
async function showFavoriteOutlet(type: BrowseType): Promise<void> {
  const code = type === 'FOOD' ? 'ED_FOOD' : 'ED_SHOP';
  const noun = type === 'FOOD' ? 'Outlet' : 'Toko';
  await restoreSession();
  const needsIdentity = !credentials.token;
  const name = field({ name: 'name', label: 'Nama Anda', required: true, maxlength: 120, capitalize: true });
  const phone = field({ name: 'whatsapp', label: 'Nomor WhatsApp', required: true, type: 'tel', inputmode: 'tel', placeholder: '08xxxxxxxxxx' });
  const outletName = field({ name: 'outlet_name', label: 'Nama ' + noun, required: true, maxlength: 120, capitalize: true, placeholder: 'Contoh: Warung Bu Tini' });
  const outletAddress = field({ name: 'outlet_address', label: 'Alamat ' + noun, multiline: true, maxlength: 500, capitalize: true, hint: 'Alamat Atau Pilih Lokasi Di Peta, Salah Satu Wajib Diisi.' });
  const destAddress = addressSuggestions(field({ name: 'dest_address', label: 'Alamat Pengantaran', required: true, multiline: true, maxlength: 500, capitalize: true }));
  const region = field({ name: 'region', label: 'Wilayah Tujuan', required: true, maxlength: 120, placeholder: 'Ketik Nama Wilayah…', capitalize: true });
  let regionOptions: RegionOption[] = [];
  attachRegionCombobox(region, () => regionOptions);
  attachRegionSuggestion(destAddress, region, () => regionOptions.map((option) => option.name), { quietWhenNone: true });
  const notes = field({ name: 'notes', label: 'Catatan (Opsional)', maxlength: 1000, capitalize: true });
  const summary = h('div', { class: 'ce-inline-notice', role: 'alert', hidden: true });
  const submit = button('Buat Pesanan', { variant: 'primary', type: 'submit', icon: 'check', full: true });
  const quoteBox = h('div', { class: 'ce-mp-quote', role: 'status' }, h('small', { class: 'ce-hint' }, 'Pilih Wilayah Tujuan Untuk Melihat Estimasi Ongkir.'));

  // Nama outlet: the outlets the drivers entered, with address and region already known; the customer can still edit the address.
  let outletId: string | null = null;
  let outletPoint: { latitude: number; longitude: number } | null = null;
  const results = h('div', { class: 'ce-fav-results', role: 'listbox', hidden: true });
  let outletTimer = 0; let outletToken = 0;
  const forget = (): void => { outletId = null; };
  outletName.input.addEventListener('input', () => {
    forget();
    window.clearTimeout(outletTimer);
    const typed = outletName.value().trim();
    if (typed.length < 2) { results.hidden = true; return; }
    outletTimer = window.setTimeout(() => {
      const mine = ++outletToken;
      void get<OutletHit[]>('marketplace/outlet-search?service=' + code + '&q=' + encodeURIComponent(typed), { anonymous: true }).then(({ data }) => {
        if (mine !== outletToken) return;
        results.hidden = !data.length;
        mount(results, data.map((hit) => h('button', { type: 'button', class: 'ce-fav-hit', role: 'option', onClick: () => {
          outletName.input.value = hit.name; outletId = hit.id; results.hidden = true;
          if (hit.address) outletAddress.input.value = hit.address;
          outletPoint = hit.latitude !== null && hit.longitude !== null ? { latitude: hit.latitude, longitude: hit.longitude } : null;
          if (outletPoint) pickerSet(outletPoint);
          outletName.setError(null);
        } }, h('span', null, hit.name), hit.address ? h('small', null, hit.address) : null)));
      }, () => { results.hidden = true; });
    }, 250);
  });

  // Pilih Lokasi: the map under the address; a point replaces the typed address as the proof of where the outlet is.
  let picked: { latitude: number; longitude: number } | null = null;
  const mapHost = h('div', { class: 'ce-stack', hidden: true });
  let picker: LocationPickerField | null = null;
  function pickerSet(at: { latitude: number; longitude: number }): void { picked = at; if (picker) picker.setPoint(at); else openPicker(at); }
  function openPicker(initial?: { latitude: number; longitude: number }): void {
    mapHost.hidden = false;
    if (picker) { if (initial) picker.setPoint(initial); return; }
    void get<MapConfig | null>('public/map-config', { anonymous: true }).then(({ data }) => {
      picker = locationPicker({ label: 'Geser Peta Sampai Pin Tepat Di Lokasi ' + noun, hint: 'Alamat Atau Titik Peta, Salah Satu Wajib.', styleUrl: data?.style_url ?? null, attribution: data?.attribution ?? null, onChange: (next) => { picked = next; } });
      mount(mapHost, picker.root);
      if (initial) picker.setPoint(initial);
    }, () => { mapHost.hidden = true; toast('Peta Tidak Bisa Dimuat. Isi Alamat Saja.', 'info'); });
  }
  const mapButton = button('Pilih Lokasi Di Peta', { icon: 'pin', size: 'sm', full: true, onClick: () => { openPicker(); } });

  // Pesanan (opsi B): the name takes the full width, under it one pill with − number + and, for Shop, the satuan.
  let units: string[] = [type === 'FOOD' ? 'Porsi' : 'Pcs'];
  type Line = { root: HTMLElement; name: HTMLInputElement; qty: HTMLInputElement; unit: HTMLSelectElement | null };
  const lines: Line[] = [];
  const lineHost = h('div', { class: 'ce-fav-lines' });
  const addLine = (focus = false): Line => {
    const nameInput = h('input', { type: 'text', class: 'ce-fav-name', name: 'line_name', maxlength: 120, placeholder: type === 'FOOD' ? 'Contoh: Nasi Pecel Telur' : 'Contoh: Beras 5 Kg', autocomplete: 'off', autocapitalize: 'words', 'aria-label': 'Pesanan' }) as HTMLInputElement;
    const qty = h('input', { type: 'number', class: 'ce-fav-qty', name: 'line_qty', min: '0', max: '10000', value: '0', inputmode: 'numeric', 'aria-label': type === 'FOOD' ? 'Porsi' : 'Jumlah' }) as HTMLInputElement;
    const unit = type === 'SHOP' ? h('select', { class: 'ce-fav-unit', 'aria-label': 'Satuan' }, ...units.map((item) => h('option', { value: item }, item))) as HTMLSelectElement : null;
    const line: Line = { root: h('div', { class: 'ce-fav-line' }), name: nameInput, qty, unit };
    const remove = h('button', { type: 'button', class: 'ce-fav-x', 'aria-label': 'Hapus Baris', onClick: () => {
      if (lines.length <= 1) { nameInput.value = ''; qty.value = '0'; return; }
      lines.splice(lines.indexOf(line), 1); line.root.remove();
    } }, icon('x', { size: 14 }));
    mount(line.root, h('div', { class: 'ce-fav-top' }, nameInput, remove), h('div', { class: 'ce-fav-qtyrow' }, numberStepper(qty), unit));
    // 3 letters in Pesanan fill the Porsi/Jumlah with 1; Enter adds the next line.
    nameInput.addEventListener('input', () => { if (nameInput.value.trim().length >= 3 && (Number(qty.value) || 0) === 0) { qty.value = '1'; qty.dispatchEvent(new Event('input', { bubbles: true })); } });
    nameInput.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); addLine(true); } });
    lines.push(line); lineHost.append(line.root);
    if (focus) nameInput.focus();
    return line;
  };
  addLine();
  const itemsError = h('small', { class: 'ce-field-error' });
  void get<string[]>('marketplace/order-units?service=' + code, { anonymous: true }).then(({ data }) => {
    if (!data.length) return;
    units = data;
    for (const line of lines) if (line.unit) { const chosen = line.unit.value; mount(line.unit, units.map((item) => h('option', { value: item }, item))); line.unit.value = units.includes(chosen) ? chosen : units[0]!; }
  }, () => { /* the default satuan stays */ });

  async function refreshQuote(): Promise<void> {
    if (!region.value()) return;
    try {
      const from = picked ?? outletPoint; const to = regionLocator(region).point();
      const { data } = await post<{ delivery_fee: number; additional_charge: number; total_amount: number }>('marketplace/service-quote', {
        service_code: code, destination_region: region.value(),
        ...(from && to ? { pickup_point: { latitude: Number(from.latitude.toFixed(6)), longitude: Number(from.longitude.toFixed(6)) }, destination_point: { latitude: Number(to.latitude.toFixed(6)), longitude: Number(to.longitude.toFixed(6)) } } : {}),
      }, { anonymous: true });
      mount(quoteBox, keyValues([['Ongkos', rupiah(data.delivery_fee)], ...(data.additional_charge > 0 ? [['Biaya Tambahan', rupiah(data.additional_charge)] as const] : []), ['Total Ongkir', rupiah(data.total_amount)]]), h('small', { class: 'ce-hint' }, 'Belum Termasuk Harga ' + (type === 'FOOD' ? 'Makanan' : 'Barang') + ', Dibayar Ke Driver Saat Pesanan Tiba.'));
    } catch (error) { mount(quoteBox, error instanceof Error ? error.message : 'Estimasi Ongkir Tidak Dapat Dimuat.'); }
  }
  region.input.addEventListener('change', () => { void refreshQuote(); });
  region.input.addEventListener('pointchange', () => { void refreshQuote(); });

  const section = (title: string, ...children: Child[]) => h('section', { class: 'ce-mp-card' }, h('h2', null, title), ...children);
  const form = h('form', { class: 'ce-form ce-mp-form', novalidate: true },
    summary, needsIdentity ? name.root : identityCard(), needsIdentity ? phone.root : null,
    section('Beli Di', h('div', { class: 'ce-field' }, h('label', null, 'Layanan'), h('span', { class: 'ce-fav-lock', 'data-accent': accentOf(type) }, icon(type === 'FOOD' ? 'l-utensils' : 'l-shopping-bag', { size: 16 }), type === 'FOOD' ? 'Ed Food' : 'Ed Shop')),
      h('div', { class: 'ce-stack ce-fav-outlet' }, outletName.root, results), outletAddress.root, mapButton, mapHost),
    section('Pesanan', h('div', { class: 'ce-fav-head' }, h('span', null, 'Pesanan'), h('span', null, type === 'FOOD' ? 'Porsi' : 'Jumlah · Satuan')), lineHost, itemsError,
      button('Tambah Baris', { icon: 'plus', full: true, onClick: () => { addLine(true); } })),
    section('Diantar Ke', addressPicker({ label: 'Antar Ke Alamat Mana?', address: destAddress, region })),
    notes.root, section('Estimasi', quoteBox), submit);

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    summary.hidden = true; itemsError.textContent = '';
    for (const part of [outletName, outletAddress, destAddress, region, ...(needsIdentity ? [name, phone] : [])]) part.setError(null);
    const problems: Field[] = [];
    if (needsIdentity) for (const part of [name, phone]) if (part.value() === '') problems.push(part);
    if (outletName.value().trim().length < 2) problems.push(outletName);
    if (outletAddress.value().trim().length < 5 && !picked) { outletAddress.setError('Isi Alamat Atau Pilih Lokasi Di Peta.'); problems.push(outletAddress); }
    for (const part of [destAddress, region]) if (part.value() === '') problems.push(part);
    const items = lines.filter((line) => line.name.value.trim().length >= 2).map((line) => ({ name: line.name.value.trim(), quantity: Math.max(1, Math.round(Number(line.qty.value) || 0)), ...(line.unit ? { unit: line.unit.value } : {}) }));
    if (!items.length) itemsError.textContent = 'Isi Minimal Satu Pesanan.';
    for (const part of problems) if (!(part === outletAddress)) part.setError('Wajib Diisi.');
    if (problems.length || !items.length) { summary.hidden = false; summary.textContent = 'Lengkapi Isian Yang Wajib.'; (problems[0]?.input ?? lines[0]!.name).focus(); return; }
    const at = picked ?? (outletAddress.value().trim().length < 5 ? outletPoint : null);
    void withBusy(submit, async () => {
      if (needsIdentity) await ensureCustomerSession(name, phone);
      const to = regionLocator(region).point();
      const { data } = await post<{ order_code: string; total_amount: number; delivery_fee: number; portal_url: string; scheduled_pickup_at: string | null }>('customer/service-orders', {
        service_code: code,
        outlet: { name: outletName.value().trim(), ...(outletId ? { id: outletId } : {}) },
        items,
        pickup: { ...(outletAddress.value().trim().length >= 5 ? { address: outletAddress.value().trim() } : {}), ...(at ? { latitude: Number(at.latitude.toFixed(6)), longitude: Number(at.longitude.toFixed(6)) } : {}) },
        destination: { address: destAddress.value(), region_name: region.value(), ...(to ? { latitude: Number(to.latitude.toFixed(6)), longitude: Number(to.longitude.toFixed(6)) } : {}) },
        ...(notes.value() ? { notes: notes.value() } : {}),
        payment_method: 'CASH_COD',
      }, { idempotent: true });
      showSuccess({ ...data, promo_discount: 0 }, data.scheduled_pickup_at);
    }, (error) => { toast(error.message, 'error'); });
  });

  mountPage(h('div', { class: 'ce-marketplace ce-mp' },
    hero('Pesan Dari ' + noun + ' Lain', { accent: accentOf(type), onBack: () => { void showJelajah(type); }, intro: (type === 'FOOD' ? 'Ed Food' : 'Ed Shop') + ' · Driver Yang Membelikan' }),
    padded(form)));
  void get<RegionOption[]>('marketplace/service-regions?detail=1', { anonymous: true }).then(({ data }) => { regionOptions = data; }, () => { /* validation still catches a bad region */ });
}

// ---- Success -----------------------------------------------------------------------------

function showSuccess(order: { order_code: string; total_amount: number; delivery_fee: number; promo_discount: number; portal_url: string; orders?: CartOrderResult['orders'] }, scheduledPickupAt: string | null = null, requested: RequestResult = { name: null, offer: null }): void {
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
      ...(order.orders && order.orders.length > 1 ? [card('Pesanan Per Toko', h('div', { class: 'ce-list' }, order.orders.map((row) => h('article', { class: 'ce-list-item ce-tappable-row', role: 'button', tabindex: '0', onClick: () => { window.location.href = row.portal_url; } }, h('div', null, h('strong', null, row.merchant_name), h('small', null, row.order_code + ' · ' + rupiah(row.total_amount))), icon('chevron', { size: 18 })))))] : []),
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

type PesananRow = { id: string; order_code: string; status: string; total_amount: number; delivery_fee: number; created_at: string; service_name?: string | null };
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
        // Poin 19: tell the customer what the cancellation costs, or that the driver has to confirm it, before it is sent.
        const { data: preview } = await get<{ fee: number | null; needs_driver: boolean; message: string }>('customer/orders/' + order.id + '/cancel-preview');
        const costs = preview.fee === null || preview.fee > 0;
        if (costs && !(await confirmDialog('Konfirmasi Pembatalan', preview.message + (preview.fee ? ' Biaya ' + rupiah(preview.fee) + '.' : '') + ' Lanjutkan Pembatalan?', 'Ya, Batalkan'))) return;
        const { data: result } = await post<{ cancel_pending?: boolean }>('customer/orders/' + order.id + '/cancel', { reason_code: choice.value(), ...(note.value() ? { note: note.value() } : {}), ...(costs ? { accept_fee: true } : {}) }, { idempotent: true });
        toast(result?.cancel_pending ? 'Permintaan Pembatalan Dikirim. Menunggu Konfirmasi Driver.' : 'Pesanan Dibatalkan.', 'success');
        dialog.close();
        onDone();
      }, (error) => { if (error.issues.some((issue) => issue.field === 'note')) note.setError(error.message); else toast(error.message, 'error'); });
    });
  })();
}

const ORDER_STATUS_LABEL: Record<string, string> = {
  WAITING_ADMIN: 'Mencari Driver', ASSIGNED: 'Driver Ditugaskan', ACCEPTED: 'Driver Menerima', GOING_TO_PICKUP: 'Menuju Lokasi Jemput', ARRIVED_PICKUP: 'Tiba Di Lokasi Jemput',
  PICKED_UP: 'Pesanan Diambil', GOING_TO_CUSTOMER: 'Menuju Alamat Anda', ARRIVED_CUSTOMER: 'Tiba Di Alamat Anda', COMPLETED: 'Selesai', CANCELLED: 'Dibatalkan', FAILED: 'Gagal',
};
type PesananTab = 'ACTIVE' | 'DONE' | 'CANCELLED';

/** Pesanan Saya (Cak Ed, 16 Nov 2026): tabs Aktif / Selesai / Batal, and every order opens its invoice-style detail, active or not. */
async function showPesanan(tab: PesananTab = 'ACTIVE'): Promise<void> {
  const list = h('div', { class: 'ce-list' }, skeleton(3));
  const tabs = h('div', { class: 'ce-tabs', role: 'group', 'aria-label': 'Filter Pesanan' });
  mountPage(h('div', { class: 'ce-marketplace ce-mp ce-has-bottom-nav' }, hero('Pesanan Saya', { accent: 'brand' }), padded(tabs, list), marketplaceBottomNav('pesanan')));
  await restoreSession();
  if (!credentials.token) {
    mount(tabs);
    mount(list,
      emptyState('history', 'Masuk Untuk Melihat Riwayat', 'Masuk Dengan WhatsApp Di Tab Profil Untuk Menyimpan Dan Melihat Riwayat Pesanan Anda Di Sini.'),
      button('Ke Profil', { variant: 'primary', icon: 'user', full: true, onClick: () => { void showProfil(); } }),
      h('a', { class: 'ce-btn ce-btn-ghost ce-btn-full', href: '/riwayat' }, 'Punya Link Invoice? Buka Riwayat'));
    return;
  }
  try {
    const [active, history] = await Promise.all([get<PesananRow[]>('customer/orders?scope=active&limit=30'), get<PesananRow[]>('customer/orders?scope=history&limit=50')]);
    const groups: Record<PesananTab, PesananRow[]> = {
      ACTIVE: active.data,
      DONE: history.data.filter((row) => row.status === 'COMPLETED'),
      CANCELLED: history.data.filter((row) => row.status !== 'COMPLETED'),
    };
    const labels: [PesananTab, string][] = [['ACTIVE', 'Aktif'], ['DONE', 'Selesai'], ['CANCELLED', 'Batal']];
    const draw = (): void => {
      mount(tabs, labels.map(([value, label]) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(tab === value), onClick: () => { tab = value; draw(); } }, label + ' (' + groups[value].length + ')')));
      const rows = groups[tab];
      if (!rows.length) { mount(list, emptyState('package', tab === 'ACTIVE' ? 'Tidak Ada Pesanan Aktif' : tab === 'DONE' ? 'Belum Ada Pesanan Selesai' : 'Tidak Ada Pesanan Dibatalkan', 'Pesanan Anda Akan Muncul Di Sini.')); return; }
      mount(list, rows.map((row) => h('article', { class: 'ce-mp-order' },
        h('div', { class: 'ce-row-between' }, h('strong', null, row.order_code), badge(ORDER_STATUS_LABEL[row.status] ?? row.status, row.status === 'COMPLETED' ? 'success' : row.status === 'CANCELLED' || row.status === 'FAILED' ? 'danger' : 'neutral')),
        h('small', null, (row.service_name ? row.service_name + ' · ' : '') + new Date(row.created_at).toLocaleDateString('id-ID', { dateStyle: 'medium', timeZone: 'Asia/Jakarta' })),
        h('strong', { class: 'ce-money' }, rupiah(row.total_amount)),
        button('Lihat Detail', { variant: 'secondary', icon: 'file', full: true, onClick: (_event, target) => {
          void withBusy(target, async () => { const { data } = await post<{ portal_url: string }>('customer/orders/' + row.id + '/portal-link', {}); window.location.assign(data.portal_url); }, (error) => toast(error.message, 'error'));
        } }),
        tab === 'ACTIVE' ? button('Batalkan', { variant: 'ghost', icon: 'cross', full: true, onClick: () => { openCancelDialog(row, () => { void showPesanan(tab); }); } }) : null)));
    };
    draw();
  } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Riwayat Tidak Dapat Dimuat.', () => { void showPesanan(tab); })); }
}

// ---- Profil: WhatsApp sign-in, becoming-a-Customer benefits, and the signed-in profile ----------

function profileHead(title: string, note: string, initials = '?'): HTMLElement {
  return h('div', { class: 'ce-mp-profile-head' }, h('span', { class: 'ce-mp-avatar', 'aria-hidden': 'true' }, initials), h('div', null, h('strong', null, title), h('small', null, note)));
}

function drawLoggedOut(body: HTMLElement): void {
  mount(body,
    profileHead('Belum Masuk', 'Masuk Untuk Melihat Riwayat Pesanan'),
    card('Masuk Dengan WhatsApp', customerLoginPanel({ intro: 'Kami Kirim Kode 6 Digit Ke WhatsApp Anda.', onSignedIn: () => { void showProfil(); } })),
    guideLink(),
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
    // Voucher Potongan Ongkir (Cak Ed, 20 Des 2026): saved vouchers and a box to type a code live on /v.
    h('a', { class: 'ce-btn ce-btn-secondary ce-btn-full', href: '/v' }, 'Voucher Saya'),
    addressCard(),
    customerPushCard(),
    installTile(),
    guideLink(),
    joinSection(), logoutBtn);
}

// ---- Panduan Dan FAQ (Cak Ed, 28 Des 2026): open to everyone, with the customer videos inside the chapters ----------

const guideLink = (): HTMLElement => button('Panduan Dan FAQ', { variant: 'secondary', icon: 'info', full: true, onClick: () => { openGuide(GUIDE_HASH); } });

/** Each chapter gets a history entry, so the phone's back button walks back through the guide instead of leaving the website. */
function openGuide(hash: string): void {
  window.history.pushState(null, '', hash);
  showPanduan();
}
function showPanduan(): void {
  const host = h('div');
  mountPage(h('div', { class: 'ce-marketplace ce-mp ce-mp-guide ce-has-bottom-nav' }, padded(host), marketplaceBottomNav('profil')));
  const chapter = window.location.hash.slice(GUIDE_HASH.length + 1) || null;
  lazyView(host, () => import('./guide/customer-view.js'), (module) => {
    module.renderCustomerGuide(host, chapter, (path) => { if (path.startsWith('/panduan')) openGuide('#' + path); else void showProfil(); });
  });
}
window.addEventListener('popstate', () => {
  if (onGuidePath()) showPanduan();
  else if (document.querySelector('.ce-mp-guide')) void showProfil();
});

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

// A store QR code opens /toko/<slug>: show that store straight away (back goes to the browse list).
const storePath = /^\/toko\/([^/]+)\/?$/.exec(window.location.pathname);
if (storePath) {
  const slug = decodeURIComponent(storePath[1]!);
  mountPage(h('div', { class: 'ce-marketplace ce-mp' }, padded(skeleton(4))));
  void get<Merchant>('marketplace/merchants/by-slug/' + encodeURIComponent(slug), { anonymous: true })
    .then(({ data }) => showMerchant(data))
    .catch(() => { void showBeranda().then(() => toast('Toko Tidak Ditemukan Atau Belum Aktif.', 'error')); });
} else if (onGuidePath()) showPanduan();
else if (window.location.hash.startsWith('#/daftar')) {
  // Older registration links pointed at the portal app with #/daftar; the forms now live at /daftar/driver and /daftar/merchant.
  window.location.replace(window.location.hash.startsWith('#/daftar-merchant') ? '/daftar/merchant' : '/daftar/driver');
} else void showBeranda();
watchForNewVersion();
if ('serviceWorker' in navigator) window.addEventListener('load', () => { void navigator.serviceWorker.register('/sw.js').catch(() => undefined); });
