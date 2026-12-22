import './ui/no-zoom.js';
import { credentials, get, post, restoreSession, type ApiError, type PageInfo } from './ui/api.js';
import { badge, button, capitalizeWords, card, confirmDialog, emptyState, errorState, keyValues, openDialog, progressBar, skeleton, toast, withBusy } from './ui/components.js';
import { h, mount } from './ui/dom.js';
import { dateTime, lineLabel, rupiah } from './ui/format.js';
import { openFilePreview } from './ui/files.js';
import { icon } from './ui/icons.js';
import { openCustomerLogin } from './ui/customer-login.js';
import { gacorInfoButton, gacorPhotoBadge } from './ui/gacor-badge.js';
import { downloadInvoiceImage } from './ui/invoice-image.js';
import { enablePush, pushBlockedReason, pushPermission } from './ui/push.js';
import { watchOrder, type OrderStream } from './ui/realtime-order.js';
import { locationRequested } from './views/chat-rules.js';
import { chatDayGroups, type ChatMessage } from './views/chat-ui.js';
import { extraDestinationRows, itemCheckCards, type ExtraDestination, type ItemCheckView } from './views/order-extras.js';
import { PAYMENT_LABEL, PAYMENT_STATUS_LABEL, RANDOM_CUSTOMER_LABEL, STATUS_ICON, STATUS_LABEL, STEPS, TASK_STEPS, statusTone } from './views/order-meta.js';
import { celebrate } from './ui/motion.js';

type Line = { kind: string; label: string; amount: number };
type View = {
  service_name: string | null; service_code?: string | null; boncengan_driver: { name: string; plate_number: string | null } | null;
  order_code: string; status: string; created_at: string; completed_at: string | null; customer_name: string; delivery_fee_payer: 'SENDER' | 'RECIPIENT' | null;
  pickup: { address: string; region_name: string | null }; destination: { address: string; region_name: string | null; additional?: ExtraDestination[] }; item_description: string | null; scheduled_pickup_at: string | null;
  driver: { name: string; gacor?: boolean; whatsapp_number: string; vehicle: string | null; plate_number: string | null; unread_messages: number; photo_url: string | null } | null; payment: { method: string; status: string; has_proof: boolean };
  invoice: { number: string; status: string; issued_at: string; lines: Line[]; total_amount: number } | null; cancellation: { fee: number } | null;
  item_check: (ItemCheckView & { photo_url: string }) | null;
  item_checks?: (ItemCheckView & { photo_url: string })[];
  nota_url: string | null;
  events: { status: string | null; occurred_at: string; stop?: string | null }[];
  reward: { program: { name: string; min_orders: number; window_days: number; reward_percent: number } | null; progress: { orders_in_cycle: number; min_orders: number } | null; available: { amount: number } | null; claimed: { amount: number } | null };
  rating: { can_rate: boolean; score: number | null; review: string | null; reason?: string | null; can_edit?: boolean; edited?: boolean };
  merchant: { name: string; rating: { can_rate: boolean; score: number | null; review: string | null } } | null;
};

const root = document.querySelector<HTMLElement>('#portal');
if (!root) throw new Error('Portal Container Missing');
// The link is the only credential. It stays in this page's URL and is never copied into storage.
const token = window.location.pathname.split('/').filter(Boolean).at(-1) ?? '';
const api = (path: string) => 'public/orders/' + encodeURIComponent(token) + path;

// Realtime: the server signals a change of this order and the page reloads at once. The old timers stay as the slow fallback
// (they only fire often while the stream is down), so a blocked or dropped stream changes nothing for the customer.
let stream: OrderStream | null = null;
let onOrderChange: (() => void) | null = null;
function poll(fn: () => void, ms: number): number {
  stream ??= watchOrder(token, () => onOrderChange?.());
  let last = Date.now();
  onOrderChange = () => { last = Date.now(); fn(); };
  return window.setInterval(() => { if (!stream?.live() || Date.now() - last >= 60_000) { last = Date.now(); fn(); } }, ms);
}
const TERMINAL = ['COMPLETED', 'CANCELLED', 'FAILED'];

/**
 * The portal has no static manifest (unlike the driver/admin shell): each link is its own order, so `start_url` must point
 * at THIS order's URL, not a generic root that would 404 for an anonymous visitor. Built as a blob and linked at runtime
 * (CSP's manifest-src allows 'self' and blob: for exactly this).
 */
function installPortalManifest(): void {
  const manifest = {
    id: window.location.pathname, name: 'Invoice Cak Ed', short_name: 'Invoice', start_url: window.location.pathname, scope: '/portal/',
    display: 'standalone', background_color: '#ffffff', theme_color: '#6834a6',
    icons: [{ src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' }, { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' }],
  };
  const link = h('link', { rel: 'manifest', href: URL.createObjectURL(new Blob([JSON.stringify(manifest)], { type: 'application/manifest+json' })) });
  document.head.appendChild(link);
}

type Branding = {
  business_name: string; tagline: string | null; footer_note: string | null; company_address: string | null; company_phone: string | null;
  transfer_accounts: { bank: string; account_number: string; holder: string }[]; logo_url: string | null;
};
let branding: Branding | null = null;

/** Business name, logo, transfer accounts and footer are configured by the Owner; the page still works without them. */
async function loadBranding(): Promise<void> {
  try {
    branding = (await get<Branding>('public/branding', { anonymous: true })).data;
    const head = document.querySelector<HTMLElement>('.ce-portal-head');
    if (head && branding) {
      const mark = branding.logo_url ? h('img', { class: 'ce-brand-logo', src: branding.logo_url, alt: '' }) : h('span', { class: 'ce-brand-mark', 'aria-hidden': 'true' }, 'ce');
      mount(head, h('span', { class: 'ce-brand', 'aria-label': branding.business_name }, mark, h('span', { class: 'ce-brand-name' }, branding.business_name, branding.tagline ? h('small', null, branding.tagline) : null)));
    }
  } catch { branding = null; }
}
let timer = 0;

/** Draws the invoice as a JPG the customer can save or share (DATABASE.md §12.2), using the real business branding. */
function downloadInvoice(view: View): void {
  if (!view.invoice) return;
  void downloadInvoiceImage({
    invoice_number: view.invoice.number, order_code: view.order_code, status_label: STATUS_LABEL[view.status] ?? view.status, customer_name: view.customer_name,
    issued_at: view.invoice.issued_at, lines: view.invoice.lines, total_amount: view.invoice.total_amount,
    payment_label: PAYMENT_LABEL[view.payment.method] ?? view.payment.method, payment_status_label: PAYMENT_STATUS_LABEL[view.payment.status] ?? view.payment.status,
    delivery_fee_payer: view.delivery_fee_payer, payment_verified: view.payment.status === 'VERIFIED',
    service_name: view.service_name, pickup_address: view.pickup.address, destination_address: view.destination.address,
    payment_proof_url: view.payment.has_proof ? '/api/v1/' + api('/payment-proof') : null,
    driver_name: view.driver?.name ?? null, boncengan_driver_name: view.boncengan_driver?.name ?? null,
  }, branding).catch((error: unknown) => toast(error instanceof Error ? error.message : 'Gambar Tidak Dapat Dibuat.', 'error'));
}

/** Name, vehicle and quick contact for the assigned driver — the WhatsApp icon is the one Owner-approved exception
 * to "never expose Driver phone number to Customer" (AGENTS.md §6.6/§8.4, decided 25 Sep 2026). Chat stays in-app,
 * opened as its own full page (not a dialog) by `onOpenChat`. */
function driverProfileCard(view: View, onOpenChat: () => void): HTMLElement | null {
  const driver = view.driver;
  if (!driver) return null;
  const initials = driver.name.split(/\s+/).slice(0, 2).map((word) => word[0]?.toUpperCase() ?? '').join('');
  const chatIcon = h('span', { class: 'ce-icon-action-icon is-chat' }, icon('chat', { size: 20 }));
  if (driver.unread_messages > 0) { chatIcon.classList.add('ce-chat-badge', 'has-unread'); chatIcon.setAttribute('data-count', String(driver.unread_messages)); }
  const partner = view.boncengan_driver;
  return h('section', { class: 'ce-card' }, h('div', { class: 'ce-card-body ce-driver-card' },
    driver.gacor ? gacorPhotoBadge(108, driver.photo_url, initials) : driverAvatar(driver.photo_url, initials),
    h('div', { class: 'ce-driver-card-info' }, h('strong', { class: 'ce-driver-name' }, h('span', { class: driver.gacor ? 'ce-gold-name' : '' }, driver.name), driver.gacor ? gacorInfoButton() : null), h('small', null, [driver.vehicle, driver.plate_number].filter(Boolean).join(' · ') || 'Driver Cak Ed'),
      partner ? h('small', { class: 'ce-boncengan-note' }, 'Boncengan Dengan ' + partner.name + (partner.plate_number ? ' · ' + partner.plate_number : '')) : null),
    h('div', { class: 'ce-driver-card-actions' },
      h('button', { type: 'button', class: 'ce-icon-action', onClick: onOpenChat },
        chatIcon, h('span', { class: 'ce-icon-action-label' }, 'Chat Dengan Driver')),
      h('a', { class: 'ce-icon-action', href: 'https://wa.me/' + driver.whatsapp_number.replace(/[^0-9]/g, ''), target: '_blank', rel: 'noopener noreferrer' },
        h('span', { class: 'ce-icon-action-icon is-whatsapp' }, icon('whatsapp', { size: 20, filled: true })), h('span', { class: 'ce-icon-action-label' }, 'WhatsApp Driver')))));
}

/** Driver photo when the invoice has one, otherwise initials. The photo is served by the invoice token only. */
function driverAvatar(photoUrl: string | null, initials: string, extra = ''): HTMLElement {
  return h('span', { class: 'ce-avatar ' + extra, 'aria-hidden': 'true' }, photoUrl ? h('img', { class: 'ce-avatar-photo', src: photoUrl, alt: '' }) : initials);
}

/** WhatsApp-style chat header for the customer: back, driver photo, name, and motor under the name; WhatsApp on the far right. */
function chatHeader(view: View, onBack: () => void): HTMLElement {
  const driver = view.driver;
  const initials = driver ? driver.name.split(/\s+/).slice(0, 2).map((word) => word[0]?.toUpperCase() ?? '').join('') : 'D';
  return h('div', { class: 'ce-chat-head' },
    button('', { variant: 'ghost', icon: 'back', label: 'Kembali', onClick: onBack }),
    driverAvatar(driver?.photo_url ?? null, initials, 'ce-chat-head-avatar'),
    h('div', { class: 'ce-chat-head-info' }, h('strong', null, driver?.name ?? 'Driver'), h('small', null, [driver?.vehicle, driver?.plate_number].filter(Boolean).join(' · ') || 'Driver Cak Ed')),
    driver ? h('a', { class: 'ce-icon-action', href: 'https://wa.me/' + driver.whatsapp_number.replace(/[^0-9]/g, ''), target: '_blank', rel: 'noopener noreferrer', 'aria-label': 'Chat WhatsApp Dengan Driver' },
      h('span', { class: 'ce-icon-action-icon is-whatsapp' }, icon('whatsapp', { size: 20, filled: true }))) : null);
}

/** One flat row per fee, as the backend computed them (ongkir, each extra charge, discounts), with the total in its own
 * soft box. A discount row is tinted with the orange accent; nothing else on the page uses it except free shipping. */
function invoiceTable(lines: Line[], total: number): HTMLElement {
  return h('div', { class: 'ce-invoice-table' },
    h('div', { class: 'ce-invoice-rows' }, lines.map((line) => h('div', { class: 'ce-invoice-row' + (line.kind === 'DISCOUNT' ? ' is-discount' : '') }, h('span', null, lineLabel(line)), h('span', null, (line.kind === 'DISCOUNT' ? '- ' : '') + rupiah(line.amount))))),
    h('div', { class: 'ce-invoice-total-box' }, h('span', null, 'Total Tagihan'), h('strong', null, rupiah(total))));
}

/** Four coarse phases for the at-a-glance bar; the full step-by-step timeline stays one tap away below it. */
const PHASES = ['Diterima', 'Dijemput', 'Diantar', 'Selesai'] as const;
/** Ed-Random has its own four phases: no pickup or delivery, the driver goes there and does the work. */
const RANDOM_PHASES = ['Diterima', 'Menuju', 'Mengerjakan', 'Selesai'] as const;
const isRandom = (view: { service_code?: string | null }): boolean => view.service_code === 'ED_RANDOM';
/** The label of a status as the customer reads it; Ed-Random uses its own words. */
const statusText = (view: { service_code?: string | null }, status: string): string => (isRandom(view) ? RANDOM_CUSTOMER_LABEL[status] : undefined) ?? STATUS_LABEL[status] ?? status;
function phaseIndex(status: string, random = false): number {
  if (random) return status === 'COMPLETED' ? 3 : status === 'PICKED_UP' ? 2 : status === 'GOING_TO_PICKUP' || status === 'ARRIVED_PICKUP' ? 1 : 0;
  if (status === 'COMPLETED') return 3;
  if (status === 'GOING_TO_CUSTOMER' || status === 'ARRIVED_CUSTOMER') return 2;
  if (status === 'GOING_TO_PICKUP' || status === 'ARRIVED_PICKUP' || status === 'PICKED_UP') return 1;
  return 0;
}
/** While no driver holds the order yet: the Cak Ed mascot rides along a moving road (Cak Ed, 12 Nov 2026). Decorative; the text carries the meaning. */
function searchingDriver(): HTMLElement {
  return h('div', { class: 'ce-searching', role: 'status' },
    h('div', { class: 'ce-searching-scene', 'aria-hidden': 'true' },
      h('span', { class: 'ce-searching-ping' }), h('span', { class: 'ce-searching-ping ce-searching-ping-2' }),
      h('img', { class: 'ce-searching-mascot', src: '/brand/driver-mascot.png', alt: '', width: 140, height: 117 }),
      h('span', { class: 'ce-searching-road' })),
    h('strong', null, 'Sedang Mencari Driver Untuk Anda'),
    h('small', { class: 'ce-muted' }, 'Mohon Tunggu Sebentar. Halaman Ini Berubah Sendiri Begitu Driver Menerima Pesanan.'),
    // Poin 4 (Cak Ed, 30 Nov 2026): a game while waiting; the game page watches this order and says when a driver accepts.
    h('a', { class: 'ce-btn ce-btn-primary ce-btn-full ce-game-cta', href: '/game?o=' + encodeURIComponent(token) }, icon('star', { size: 16 }), 'Bosan Menunggu? Main Balap Motor'),
    h('small', { class: 'ce-muted' }, 'Skor Tertinggi Bulan Ini Menang Voucher Ongkir Dari Cak Ed.'));
}

function phaseBar(status: string, random = false): HTMLElement {
  const current = phaseIndex(status, random);
  return h('ol', { class: 'ce-phases', 'aria-label': 'Tahap Pesanan' }, (random ? RANDOM_PHASES : PHASES).map((name, index) =>
    h('li', { class: 'ce-phase ' + (index < current ? 'is-done' : index === current ? 'is-current' : ''), 'aria-current': index === current ? 'step' : undefined }, h('span', { class: 'ce-phase-dot', 'aria-hidden': 'true' }), h('small', null, name))));
}

/** Place and goods rows of the invoice; Ed-Random names them for what they are: one Lokasi Bantuan and the Bantuan asked for. */
function placeRows(view: View): (readonly [string, string])[] {
  const where = view.destination.address + (view.destination.region_name ? ' (' + view.destination.region_name + ')' : '');
  if (isRandom(view)) return [['Lokasi Bantuan', where], ['Bantuan', view.item_description ?? '—']];
  return [['Jemput', view.pickup.address], ['Tujuan', where], ...extraDestinationRows(view.destination), ['Barang', view.item_description ?? '—']];
}

/** Lihat Nota and bukti transfer open in the shared preview popup, so the customer never leaves the invoice. */
const openPhoto = (title: string, url: string, alt: string): void => openFilePreview(title, url, alt);

function timeline(view: View): HTMLElement {
  // Several outlets: every pickup step is listed with the outlet it is for, so the customer sees each stop (Owner, 6 Okt 2026).
  if (view.events.some((event) => event.stop)) {
    const steps = view.events.filter((event) => event.status).map((event) => ({ status: event.status!, stop: event.stop ?? null, at: event.occurred_at }));
    return h('ol', { class: 'ce-steps' },
      ...steps.map((step, index) => h('li', { class: 'ce-step is-done', 'aria-current': index === steps.length - 1 && view.status !== 'COMPLETED' ? 'step' : undefined },
        h('span', { class: 'ce-step-dot', 'aria-hidden': 'true' }, icon('check', { size: 12 })),
        h('div', null, h('strong', null, (STATUS_LABEL[step.status] ?? step.status) + (step.stop ? ' · ' + step.stop : '')), h('small', null, dateTime(step.at))))),
      view.status === 'COMPLETED' ? null : h('li', { class: 'ce-step is-idle' }, h('span', { class: 'ce-step-dot', 'aria-hidden': 'true' }), h('div', null, h('strong', null, STATUS_LABEL[view.status] ?? view.status))));
  }
  const reached = new Map(view.events.filter((event) => event.status).map((event) => [event.status!, event]));
  const steps: readonly string[] = isRandom(view) ? TASK_STEPS : STEPS;
  const current = steps.indexOf(view.status);
  return h('ol', { class: 'ce-steps' }, steps.map((step, index) => {
    const event = reached.get(step);
    const state = view.status === 'CANCELLED' ? (event ? 'done' : 'idle') : index < current || view.status === 'COMPLETED' ? 'done' : index === current ? 'current' : 'idle';
    return h('li', { class: 'ce-step is-' + state, 'aria-current': state === 'current' ? 'step' : undefined },
      h('span', { class: 'ce-step-dot', 'aria-hidden': 'true' }, state === 'done' ? icon('check', { size: 12 }) : null),
      h('div', null, h('strong', null, statusText(view, step)), event ? h('small', null, dateTime(event.occurred_at)) : null,
        isRandom(view) && step === 'COMPLETED' && view.nota_url ? button('Lihat Foto Bukti', { variant: 'ghost', size: 'sm', icon: 'camera', onClick: () => openPhoto('Foto Bukti Hasil', view.nota_url!, 'Foto Bukti Hasil Bantuan') }) : null,
        step === 'PICKED_UP' && !isRandom(view) && view.nota_url ? button('Lihat Nota', { variant: 'ghost', size: 'sm', icon: 'camera', onClick: () => openPhoto('Nota', view.nota_url!, 'Foto Nota Pengambilan') }) : null));
  }));
}

/** Cak Ed, 1 Des 2026: rating, Bantuan and the reward claim only work for the customer signed in with the WhatsApp number of this invoice,
 * so a driver cannot rate himself from the link. Runs `action` with the session; on 401 it asks for the WhatsApp-code login and retries once. */
async function asInvoiceCustomer(title: string, intro: string, action: () => Promise<void>): Promise<void> {
  if (!credentials.token) await restoreSession();
  try { await action(); } catch (error) {
    if ((error as ApiError).code !== 'CUSTOMER_LOGIN_REQUIRED' && (error as ApiError).status !== 401) throw error;
    await new Promise<void>((resolve, reject) => {
      openCustomerLogin({ title, intro, onSignedIn: () => { action().then(() => resolve(), reject); } });
    });
  }
}

/** A promo, not a settings panel — kept always open and visually distinct (brand-accent card, big icon) instead of
 * a plain collapsible list, so it actually draws the eye toward claiming/working toward free shipping. */
function rewardCard(view: View): HTMLElement | null {
  const { reward } = view;
  if (!reward.program) return null;
  const progress = reward.progress;
  // Owner, 25 Okt 2026: the invoice link alone is not enough to claim — the customer signs in with a WhatsApp code first.
  const claimNow = async (target: HTMLButtonElement): Promise<void> => {
    await withBusy(target, async () => {
      if (!credentials.token) await restoreSession();
      try { await post(api('/reward-claim'), {}); } catch (error) {
        if ((error as ApiError).code === 'CUSTOMER_LOGIN_REQUIRED' || (error as ApiError).status === 401) { askLogin(target); return; }
        throw error;
      }
      toast('Reward Diklaim. Dipakai Otomatis Pada Pesanan Berikutnya.', 'success'); await load();
    }, (error: ApiError) => toast(error.message, 'error'));
  };
  const askLogin = (target: HTMLButtonElement): void => {
    openCustomerLogin({ title: 'Masuk Untuk Klaim', intro: 'Untuk Klaim Gratis Ongkir, Masuk Dulu Dengan Kode WhatsApp Ke Nomor Pelanggan Invoice Ini.', onSignedIn: () => { void claimNow(target); } });
  };
  const claim = reward.available ? button('KLAIM GRATIS ONGKIR ' + rupiah(reward.available.amount), { variant: 'primary', icon: 'star', full: true, onClick: (_event, target) => {
    void (async () => {
      if (!(await confirmDialog('Klaim Gratis Ongkir', 'Reward ' + rupiah(reward.available!.amount) + ' Akan Dipotong Otomatis Dari Ongkos Kirim Pada Pesanan Anda Berikutnya.', 'Ya, Klaim'))) return;
      await claimNow(target);
    })();
  } }) : null;
  return h('section', { class: 'ce-card ce-reward-promo' },
    h('div', { class: 'ce-reward-promo-head' }, h('span', { class: 'ce-reward-promo-star' }, icon('star', { size: 28, filled: true })), h('div', null, h('strong', null, 'Gratis Ongkir'), h('small', null, reward.program.reward_percent + '% Dari Total Ongkir'))),
    h('div', { class: 'ce-card-body' },
      h('p', { class: 'ce-muted' }, 'Selesaikan ' + reward.program.min_orders + ' Pesanan Dalam ' + reward.program.window_days + ' Hari Untuk Mendapat Potongan ' + reward.program.reward_percent + '% Dari Total Ongkir.'),
      progress ? progressBar((progress.orders_in_cycle / progress.min_orders) * 100, 'Kemajuan Reward') : null,
      progress ? h('small', { class: 'ce-hint' }, progress.orders_in_cycle + ' dari ' + progress.min_orders + ' Pesanan Selesai') : null,
      claim,
      claim ? h('small', { class: 'ce-hint' }, 'Klaim Memerlukan Masuk Dengan Kode WhatsApp.') : null,
      reward.claimed ? h('div', { class: 'ce-inline-notice' }, 'Reward ' + rupiah(reward.claimed.amount) + ' Sudah Diklaim Dan Dipakai Otomatis Pada Pesanan Anda Berikutnya.') : null,
    ));
}

/** Reasons offered for a low driver rating; the codes are the ones the server accepts (modules/ratings/quality.ts). */
const RATING_REASONS: readonly (readonly [string, string])[] = [['DRIVER_LAMBAT', 'Driver Lambat'], ['DRIVER_KASAR', 'Driver Kurang Ramah'], ['DRIVER_LAINNYA', 'Masalah Lain Dari Driver'], ['MERCHANT_LAMA', 'Merchant Lama Menyiapkan'], ['CUACA', 'Cuaca Atau Jalan'], ['ALAMAT_SALAH', 'Alamat Kurang Jelas'], ['ONGKIR', 'Ongkir Terasa Mahal']];

function ratingFormCard(title: string, endpoint: string, rating: { can_rate: boolean; score: number | null; review: string | null; reason?: string | null; can_edit?: boolean; edited?: boolean }, editing = false): HTMLElement | null {
  // Own rating, shown large and centred in gold, with the review text the customer wrote (other customers' reviews are never shown here).
  if (rating.score !== null && !editing) {
    const own = card('Penilaian Anda', h('div', { class: 'ce-rating-own' }, h('span', { class: 'ce-rating-own-stars', 'aria-label': rating.score + ' Dari 5 Bintang' }, '★'.repeat(rating.score) + '☆'.repeat(5 - rating.score)), h('small', { class: 'ce-hint' }, rating.edited ? 'Penilaian Sudah Diubah.' : 'Terima Kasih Atas Penilaiannya.'), rating.review ? h('blockquote', { class: 'ce-rating-own-review' }, rating.review) : null,
      // Poin 22 (Cak Ed, 22 Nov 2026): one change, within 7 days of completion.
      rating.can_edit ? button('Ubah Penilaian (Sekali, Maks. 7 Hari)', { variant: 'ghost', icon: 'edit', full: true, onClick: () => { own.replaceWith(ratingFormCard('Ubah Penilaian Driver', endpoint, rating, true) ?? own); } }) : null), { collapsible: true, open: Boolean(rating.can_edit) });
    return own;
  }
  if (!rating.can_rate && !editing) return null;
  let score = editing ? rating.score ?? 0 : 0;
  const stars = h('div', { class: 'ce-stars', role: 'radiogroup', 'aria-label': 'Beri Bintang' });
  const review = h('textarea', { class: 'ce-review', rows: 3, maxlength: 500, placeholder: 'Tulis Ulasan Singkat (Opsional)', 'aria-label': 'Ulasan' });
  review.addEventListener('blur', () => { const capped = capitalizeWords(review.value); if (capped !== review.value) review.value = capped; });
  if (editing && rating.review) review.value = rating.review;
  const submit = button(editing ? 'Simpan Perubahan Penilaian' : 'Kirim Penilaian', { variant: 'primary', full: true });
  submit.disabled = !editing;
  // 1-3 stars on the driver rating ask what went wrong; reasons outside the driver's control (merchant, weather, address, price) do not lower the driver's score (Cak Ed, 16 Nov 2026).
  let reason = editing ? rating.reason ?? '' : '';
  const reasons = h('div', { class: 'ce-rating-reasons', role: 'radiogroup', 'aria-label': 'Alasan Penilaian' });
  const drawReasons = () => {
    reasons.hidden = !(endpoint === '/rating' && score > 0 && score <= 3);
    if (reasons.hidden) { reason = ''; mount(reasons, []); return; }
    mount(reasons, h('small', { class: 'ce-hint' }, 'Apa Yang Kurang? (Opsional)'), h('div', { class: 'ce-rating-reason-list' }, RATING_REASONS.map(([code, label]) => h('button', { type: 'button', role: 'radio', class: 'ce-mp-pill', 'aria-checked': String(reason === code), 'aria-pressed': String(reason === code), onClick: () => { reason = reason === code ? '' : code; drawReasons(); } }, label))));
  };
  drawReasons();
  const draw = () => mount(stars, [1, 2, 3, 4, 5].map((value) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(score === value), 'aria-label': value + ' bintang', class: 'ce-star' + (value <= score ? ' is-on' : ''), onClick: () => { score = value; submit.disabled = false; draw(); drawReasons(); } }, icon('star', { size: 28, filled: value <= score }))));
  draw();
  submit.addEventListener('click', () => {
    void withBusy(submit, async () => { await asInvoiceCustomer('Masuk Untuk Menilai', 'Untuk Memberi Penilaian, Masuk Dulu Dengan Kode WhatsApp Ke Nomor Pelanggan Invoice Ini.', async () => { await post(api(editing ? endpoint + '/edit' : endpoint), { score, ...(review.value.trim() ? { review: review.value.trim() } : {}), ...(reason && score <= 3 ? { reason } : {}) }); }); toast('Terima Kasih Atas Penilaian Anda.', 'success'); await load(); }, (error: ApiError) => toast(error.message, 'error'));
  });
  return card(title, [stars, reasons, review, editing ? h('small', { class: 'ce-hint' }, 'Penilaian Hanya Bisa Diubah Satu Kali.') : null, submit], { collapsible: true, open: true });
}
/** Who is being rated: photo, name, motor and plate above the rating form, so the customer knows which driver the stars are for. */
function ratedDriverCard(view: View): HTMLElement | null {
  const driver = view.driver;
  if (!driver) return null;
  const initials = driver.name.split(/\s+/).slice(0, 2).map((word) => word[0]?.toUpperCase() ?? '').join('');
  const partner = view.boncengan_driver;
  return h('section', { class: 'ce-card' }, h('div', { class: 'ce-card-body ce-driver-card ce-rated-driver' },
    driverAvatar(driver.photo_url, initials, 'ce-avatar-large'),
    h('div', { class: 'ce-driver-card-info' },
      h('small', null, 'Driver Yang Mengantar Pesanan Anda'),
      h('strong', null, driver.name),
      h('small', null, [driver.vehicle, driver.plate_number].filter(Boolean).join(' · ') || 'Driver Cak Ed'),
      partner ? h('small', { class: 'ce-boncengan-note' }, 'Boncengan Dengan ' + partner.name + (partner.plate_number ? ' · ' + partner.plate_number : '')) : null)));
}
const ratingCard = (view: View): HTMLElement | null => {
  const form = ratingFormCard('Beri Penilaian Driver', '/rating', view.rating);
  return form && view.rating.score === null ? h('div', { class: 'ce-stack' }, ratedDriverCard(view), form) : form;
};
const merchantRatingCard = (view: View): HTMLElement | null => (view.merchant ? ratingFormCard('Beri Penilaian ' + view.merchant.name, '/rating/merchant', view.merchant.rating) : null);

/** Where to send the money for transfer orders that are not verified yet. */
function transferCard(view: View): HTMLElement | null {
  const accounts = branding?.transfer_accounts ?? [];
  if (view.payment.method !== 'BANK_TRANSFER' || view.payment.status === 'VERIFIED' || !accounts.length || !view.invoice) return null;
  return card('Pembayaran Transfer', h('div', { class: 'ce-stack' }, accounts.map((account) => h('div', { class: 'ce-stack' }, h('strong', null, account.bank + ' · ' + account.account_number), h('small', null, 'a.n. ' + account.holder)))), { collapsible: true, open: true });
}

/** Push notification is the default channel now (Owner decision); WhatsApp only applies when this order has no active subscription. */
function notificationCard(view: View): HTMLElement | null {
  if (TERMINAL.includes(view.status)) return null;
  const permission = pushPermission();
  if (permission === 'granted') return null;
  // iPhone in a Safari tab (or an old browser): say why there is no button, instead of showing nothing.
  if (permission === 'unsupported') { const reason = pushBlockedReason(); return reason ? card('Notifikasi', h('p', { class: 'ce-muted' }, reason), { collapsible: true, open: false }) : null; }
  const status = h('p', { class: 'ce-muted ce-keep' }, permission === 'denied'
    ? 'Notifikasi Diblokir Di Pengaturan Peramban. Aktifkan Lewat Pengaturan Situs Untuk Menerima Kabar Order Ini.'
    : 'Aktifkan Notifikasi Supaya Kabar Order (Progress, Chat Driver) Langsung Muncul Di HP Anda, Tanpa Harus Membuka Halaman Ini Terus-menerus.');
  const enableBtn = button('Aktifkan Notifikasi', { variant: 'primary', icon: 'bell', full: true, onClick: (_event, target) => {
    void withBusy(target, async () => {
      const ok = await enablePush('/portal-sw.js', api('/push-subscribe'), { anonymous: true });
      toast(ok ? 'Notifikasi Diaktifkan Untuk Order Ini.' : 'Notifikasi Tidak Dapat Diaktifkan. Periksa Izin Notifikasi Peramban Anda.', ok ? 'success' : 'error');
      if (ok) void load(true);
    });
  } });
  enableBtn.hidden = permission === 'denied';
  return card('Notifikasi', [status, enableBtn], { collapsible: true, open: true });
}


/** Owner decisions, 4 and 20 Okt 2026: explain the benefit in our own dialog before the browser's native permission
 * prompt, instead of leaving it as an easy-to-miss card. It shows on the first visit and again after every page
 * refresh while the customer has neither allowed nor blocked notifications — but only once per page load, because
 * the invoice view re-renders on a 5-second poll and the dialog must not keep reappearing after "Nanti saja". */
let notifyPromptShown = false;
function maybePromptNotifications(view: View): void {
  if (notifyPromptShown || TERMINAL.includes(view.status) || pushPermission() !== 'default') return;
  notifyPromptShown = true;
  const body = h('p', null, 'Aktifkan Notifikasi Supaya Kabar Order Ini (Progress, Chat Driver) Langsung Muncul Di HP Anda, Tanpa Harus Membuka Halaman Ini Terus-menerus.');
  const dialog = openDialog({ title: 'Aktifkan Notifikasi?', body, footer: [
    button('Nanti Saja', { variant: 'ghost', onClick: () => dialog.close() }),
    button('Aktifkan Notifikasi', { variant: 'primary', icon: 'bell', onClick: (_event, target) => {
      void withBusy(target, async () => {
        const ok = await enablePush('/portal-sw.js', api('/push-subscribe'), { anonymous: true });
        toast(ok ? 'Notifikasi Diaktifkan Untuk Order Ini.' : 'Notifikasi Tidak Dapat Diaktifkan. Periksa Izin Notifikasi Peramban Anda.', ok ? 'success' : 'error');
        dialog.close();
        if (ok) void load(true);
      });
    } }),
  ] });
}

type Message = ChatMessage;
let chatTimer = 0;

/** Full page (own back button to the invoice), not an inline card — reads like a normal messaging app with
 * WhatsApp-style read ticks. Polling, not websockets: this codebase has no real-time transport anywhere; every
 * other near-real-time screen (this page's own status refresh, admin live map) already polls the same way. */
function renderChatPage(view: View): void {
  const list = h('div', { class: 'ce-list ce-chat-list ce-chat-list-full' });
  // Chat is sent exactly as the customer types it — no auto-capitalization, unlike ordinary form fields.
  const input = h('textarea', { class: 'ce-review', rows: 2, maxlength: 1000, placeholder: 'Tulis Pesan Untuk Driver…' });
  const send = button('Kirim', { variant: 'primary', icon: 'check' });

  let scrolled = false;
  // Sharing location is a suggested action inside the conversation, not a separate feature — sends the customer's
  // position (via the existing endpoint the driver's "Rute ke Pelanggan" button reads from) and drops a message
  // with a tappable map link into this same thread. The button hides once shared and returns when the location
  // is asked for again (chat-rules.ts).
  const shareBtn = button('Kirim Share Loc', { variant: 'primary', icon: 'pin', onClick: (_event, target) => shareLocation(target, () => { void loadMessages(); }) });
  const suggestions = TERMINAL.includes(view.status) ? null : h('div', { class: 'ce-chat-suggestions ce-chat-suggestions-end' }, shareBtn);
  async function loadMessages(): Promise<void> {
    try {
      const { data } = await get<Message[]>(api('/messages'), { anonymous: true });
      if (suggestions) suggestions.hidden = !locationRequested(data);
      mount(list, data.length ? chatDayGroups(data, (item) => item.sender_type === 'CUSTOMER') : h('p', { class: 'ce-muted' }, 'Belum Ada Pesan. Kirim Pesan Pertama Anda Ke Driver.'));
      // Open at the newest message, but never yank the page while the customer scrolls back through history.
      if (!scrolled) { scrolled = true; window.scrollTo(0, document.body.scrollHeight); }
    } catch { /* keep the last successful render on a transient poll failure */ }
  }
  send.addEventListener('click', () => {
    const body = input.value.trim();
    if (!body) return;
    void withBusy(send, async () => { await post(api('/messages'), { body }, { anonymous: true }); input.value = ''; await loadMessages(); }, (error: ApiError) => toast(error.message, 'error'));
  });
  // The outer page's own 30s status poll (`timer`) keeps running in the background and would otherwise overwrite
  // this whole page with the invoice view again mid-conversation; "Kembali" below restarts it via render(view).
  window.clearInterval(timer);
  // The chat is a full-screen conversation: the site brand bar gives way to the driver's header at the very top.
  document.body.classList.add('is-chat-open');
  mount(root!, h('div', { class: 'ce-stack ce-chat-page' },
    chatHeader(view, () => { window.clearInterval(chatTimer); render(view); }),
    list, suggestions,
    h('div', { class: 'ce-chat-composer' }, input, send)));
  void loadMessages();
  window.clearInterval(chatTimer);
  if (!TERMINAL.includes(view.status)) chatTimer = poll(() => { void loadMessages(); }, 6_000);
}

/** Shares the customer's current position (AGENTS.md §5.4: GPS is operational context, never collected without the
 * customer's own action) — a suggested action inside the chat now, not a standalone card, so it reads as part of
 * the conversation with the driver rather than a separate feature. */
function shareLocation(target: HTMLButtonElement, onDone: () => void): void {
  void withBusy(target, () => new Promise<void>((resolve) => {
    if (!navigator.geolocation) { toast('Peramban Tidak Mendukung Berbagi Lokasi.', 'error'); resolve(); return; }
    navigator.geolocation.getCurrentPosition(
      (position) => {
        post(api('/location'), { latitude: position.coords.latitude, longitude: position.coords.longitude }, { anonymous: true })
          .then(() => { toast('Lokasi Terkirim Ke Driver.', 'success'); onDone(); }, (error: unknown) => toast(error instanceof Error ? error.message : 'Lokasi Gagal Terkirim.', 'error'))
          .finally(() => resolve());
      },
      () => { toast('Izin Lokasi Ditolak Atau Tidak Tersedia.', 'error'); resolve(); },
      { enableHighAccuracy: true, timeout: 10_000 },
    );
  }));
}

// ---- Order history, reached from this invoice link (the link itself proves whose history it is) -------------------

type HistoryRow = { id: string; order_code: string; status: string; created_at: string; payment_method: string; payment_status: string; total_amount: number; region_name: string | null };
type HistoryDetail = {
  order_code: string; status: string; created_at: string; completed_at: string | null; region_name: string | null; item_description: string | null; driver_name: string | null; merchant_name: string | null;
  payment: { method: string; status: string }; invoice: { number: string; status: string; lines: Line[]; total_amount: number } | null; cancellation: { fee: number } | null; events: { status: string | null; occurred_at: string }[];
};
let historyCurrentId = '';
let historyCursor: string | null = null;
let historyLoaded = false;
const historyList = h('div', { class: 'ce-list' });
const historyMore = button('Muat Berikutnya', { onClick: (_event, target) => { void withBusy(target, () => loadHistory(true)); } });
historyMore.hidden = true;
const historyBody = h('div', { class: 'ce-stack', hidden: true }, historyList, historyMore);

function openHistoryOrder(row: HistoryRow): void {
  const body = h('div', { class: 'ce-stack' }, skeleton(3));
  openDialog({ title: 'Pesanan ' + row.order_code, body, variant: 'drawer' });
  void get<HistoryDetail>(api('/history/' + encodeURIComponent(row.id)), { anonymous: true }).then(({ data }) => {
    mount(body,
      h('div', { class: 'ce-badges' }, badge(STATUS_LABEL[data.status] ?? data.status, statusTone(data.status), STATUS_ICON[data.status] ?? 'package')),
      keyValues([
        ['Tanggal', dateTime(data.created_at)], ['Wilayah', data.region_name ?? '—'], ['Barang', data.item_description ?? '—'], ['Merchant', data.merchant_name ?? '—'], ['Driver', data.driver_name ?? '—'],
        ['Pembayaran', (PAYMENT_LABEL[data.payment.method] ?? data.payment.method) + ' · ' + (PAYMENT_STATUS_LABEL[data.payment.status] ?? data.payment.status)],
      ]),
      data.cancellation ? h('div', { class: 'ce-inline-notice' }, 'Pesanan Dibatalkan.' + (data.cancellation.fee > 0 ? ' Biaya Pembatalan ' + rupiah(data.cancellation.fee) + '.' : '')) : null,
      data.invoice ? invoiceTable(data.invoice.lines, data.invoice.total_amount) : null,
      data.events.length ? h('ol', { class: 'ce-list' }, data.events.map((event) => h('li', { class: 'ce-list-item' }, h('span', null, STATUS_LABEL[event.status ?? ''] ?? event.status ?? '—'), h('small', null, dateTime(event.occurred_at))))) : null);
  }, (error: unknown) => mount(body, errorState(error instanceof Error ? error.message : 'Pesanan Tidak Dapat Dimuat.')));
}

async function loadHistory(append: boolean): Promise<void> {
  if (!append) mount(historyList, skeleton(2));
  try {
    const { data, page } = await get<{ current_order_id: string; orders: HistoryRow[] }>(api('/history?limit=10' + (append && historyCursor ? '&cursor=' + encodeURIComponent(historyCursor) : '')), { anonymous: true });
    if (!append) mount(historyList);
    historyCurrentId = data.current_order_id;
    if (!data.orders.length && !append) historyList.append(emptyState('package', 'Belum Ada Pesanan', 'Pesanan Anda Akan Tampil Di Sini.'));
    for (const row of data.orders) {
      historyList.append(h('article', { class: 'ce-list-item ce-tappable-row', role: 'button', tabindex: '0', onClick: () => openHistoryOrder(row), onKeydown: (event: KeyboardEvent) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openHistoryOrder(row); } } },
        h('div', null,
          h('div', { class: 'ce-row-between' }, h('strong', null, row.order_code), badge(STATUS_LABEL[row.status] ?? row.status, statusTone(row.status), STATUS_ICON[row.status] ?? 'package')),
          // Transaction label on every order (Owner, 20 Okt 2026): payment method and its status, so a customer can tell paid from unpaid at a glance.
          h('div', { class: 'ce-badges' }, badge((PAYMENT_LABEL[row.payment_method] ?? row.payment_method) + ' · ' + (PAYMENT_STATUS_LABEL[row.payment_status] ?? row.payment_status), row.payment_status === 'VERIFIED' ? 'success' : row.payment_status === 'FAILED' ? 'danger' : 'neutral', 'wallet')),
          h('small', null, dateTime(row.created_at) + (row.region_name ? ' · ' + row.region_name : '') + (row.id === historyCurrentId ? ' · Pesanan Ini' : ''))),
        h('strong', { class: 'ce-money' }, rupiah(row.total_amount))));
    }
    const info: PageInfo | null = page;
    historyCursor = info?.next_cursor ?? null;
    historyMore.hidden = !info?.has_more || !historyCursor;
  } catch (error) { mount(historyList, errorState(error instanceof Error ? error.message : 'Riwayat Tidak Dapat Dimuat.', () => { void loadHistory(false); })); }
}

function toggleHistory(): void {
  historyBody.hidden = !historyBody.hidden;
  if (!historyLoaded) { historyLoaded = true; void loadHistory(false); }
}

// ---- Bantuan (AC-CUS-012): the customer writes to Cak Ed from the invoice; replies show here and arrive on WhatsApp. ----
type SupportRequest = {
  id: string; request_code: string; category_label: string; status: 'OPEN' | 'IN_PROGRESS' | 'RESOLVED'; created_at: string; resolution_note: string | null; can_reply: boolean;
  messages: { from: 'CUSTOMER' | 'ADMIN'; body: string; at: string }[];
};
const SUPPORT_CATEGORIES: [string, string][] = [['KETERLAMBATAN', 'Pesanan Terlambat'], ['BARANG', 'Barang Bermasalah'], ['DRIVER', 'Masalah Dengan Driver'], ['PEMBAYARAN', 'Pembayaran Atau Tagihan'], ['LAINNYA', 'Lainnya']];
const SUPPORT_STATUS = { OPEN: { label: 'Menunggu Balasan', tone: 'warning' }, IN_PROGRESS: { label: 'Sedang Ditangani', tone: 'info' }, RESOLVED: { label: 'Selesai', tone: 'success' } } as const;
let supportLoaded = false;
const supportCategory = h('select', { class: 'ce-review', 'aria-label': 'Jenis Masalah' }, SUPPORT_CATEGORIES.map(([value, label]) => h('option', { value }, label)));
/** Who the complaint is about (Cak Ed, poin 18): only a complaint about the Driver counts toward the driver's rating. */
const supportTarget = h('select', { class: 'ce-review', 'aria-label': 'Komplain Ditujukan Kepada' }, [['DRIVER', 'Komplain Untuk Driver'], ['ADMIN', 'Komplain Untuk Admin'], ['COMPANY', 'Komplain Untuk Cak Ed Delivery']].map(([value, label]) => h('option', { value }, label)));
const supportText = h('textarea', { class: 'ce-review', rows: 4, maxlength: 1000, placeholder: 'Ceritakan Masalahnya (Minimal 5 Karakter)', 'aria-label': 'Isi Keluhan' });
const supportSend = button('Kirim Ke Cak Ed', { variant: 'primary', full: true, icon: 'chat' });
const supportList = h('div', { class: 'ce-stack' });
const supportBody = h('div', { class: 'ce-stack', hidden: true },
  h('div', { class: 'ce-card' }, h('div', { class: 'ce-card-body ce-stack' }, h('strong', null, 'Tulis Keluhan Atau Pertanyaan'), supportCategory, supportTarget, supportText, supportSend)),
  supportList);
supportSend.addEventListener('click', () => {
  const message = supportText.value.trim();
  if (message.length < 5) { toast('Tulis Keluhan Minimal 5 Karakter.', 'error'); return; }
  void withBusy(supportSend, async () => {
    await asInvoiceCustomer('Masuk Untuk Bantuan', SUPPORT_LOGIN_INTRO, async () => { await post(api('/support'), { category: supportCategory.value, target: supportTarget.value, message }); });
    supportText.value = '';
    toast('Keluhan Terkirim. Kami Akan Membalas Di Sini Dan Lewat WhatsApp.', 'success');
    await loadSupport();
  }, (error: ApiError) => toast(error.message, 'error'));
});

const SUPPORT_LOGIN_INTRO = 'Untuk Menghubungi Kami Dari Invoice Ini, Masuk Dulu Dengan Kode WhatsApp Ke Nomor Pelanggan Invoice Ini.';

async function loadSupport(): Promise<void> {
  try {
    if (!credentials.token) await restoreSession();
    let data: { requests: SupportRequest[] };
    try { data = (await get<{ requests: SupportRequest[] }>(api('/support'))).data; } catch (error) {
      // Not signed in as this invoice's customer: the list stays closed until the sign-in, the form above still works (it asks for the sign-in when sending).
      if ((error as ApiError).code === 'CUSTOMER_LOGIN_REQUIRED' || (error as ApiError).status === 401) {
        mount(supportList, h('div', { class: 'ce-inline-notice' }, 'Masuk Dengan Kode WhatsApp Untuk Melihat Riwayat Keluhan.', button('Masuk', { size: 'sm', onClick: () => { openCustomerLogin({ title: 'Masuk Untuk Bantuan', intro: SUPPORT_LOGIN_INTRO, onSignedIn: () => { void loadSupport(); } }); } })));
        return;
      }
      throw error;
    }
    mount(supportList, data.requests.length ? data.requests.map((request) => {
      const status = SUPPORT_STATUS[request.status];
      const reply = h('textarea', { class: 'ce-review', rows: 2, maxlength: 1000, placeholder: request.status === 'RESOLVED' ? 'Masih Ada Masalah? Balas Di Sini Untuk Membukanya Lagi' : 'Tulis Balasan', 'aria-label': 'Balasan Untuk ' + request.request_code });
      const send = button('Kirim Balasan', { size: 'sm', icon: 'chat' });
      send.addEventListener('click', () => {
        if (reply.value.trim().length < 5) { toast('Tulis Balasan Minimal 5 Karakter.', 'error'); return; }
        void withBusy(send, async () => { await asInvoiceCustomer('Masuk Untuk Bantuan', SUPPORT_LOGIN_INTRO, async () => { await post(api('/support/' + request.id + '/messages'), { body: reply.value.trim() }); }); reply.value = ''; toast('Balasan Terkirim.', 'success'); await loadSupport(); }, (error: ApiError) => toast(error.message, 'error'));
      });
      return h('section', { class: 'ce-card' }, h('div', { class: 'ce-card-body ce-stack' },
        h('div', { class: 'ce-row-between' }, h('strong', null, request.request_code + ' · ' + request.category_label), badge(status.label, status.tone)),
        h('div', { class: 'ce-stack' }, request.messages.map((entry) => h('div', { class: 'ce-list-item' }, h('div', null, h('strong', null, entry.from === 'CUSTOMER' ? 'Anda' : 'Tim Cak Ed'), h('small', { class: 'ce-hint ce-block' }, dateTime(entry.at)), h('p', null, entry.body))))),
        request.status === 'RESOLVED' && request.resolution_note ? h('div', { class: 'ce-inline-notice' }, 'Penyelesaian: ' + request.resolution_note) : null,
        request.can_reply ? h('div', { class: 'ce-stack' }, reply, send) : h('small', { class: 'ce-hint' }, 'Keluhan Ini Sudah Lama Selesai. Silakan Tulis Keluhan Baru Bila Perlu.')));
    }) : []);
  } catch (error) { mount(supportList, errorState(error instanceof Error ? error.message : 'Keluhan Tidak Dapat Dimuat.', () => { void loadSupport(); })); }
}

function toggleSupport(): void {
  supportBody.hidden = !supportBody.hidden;
  if (!supportBody.hidden && !supportLoaded) { supportLoaded = true; void loadSupport(); }
}

/** Kept as one persistent element, like the history card, so the invoice's own refresh never clears a message being typed. */
const supportCard = h('div', { class: 'ce-stack' }, button('Butuh Bantuan? Hubungi Kami', { icon: 'chat', full: true, onClick: toggleSupport }), supportBody);

/** Kept as one persistent element so the 30-second refresh of the invoice does not close or reset an open history. */
const historyCard = h('div', { class: 'ce-stack' },
  button('Lihat Riwayat Pesanan Saya', { icon: 'history', full: true, onClick: toggleHistory }),
  historyBody);

/** A finished order shows only what is left to do (Owner, 20 Okt 2026): the free-shipping progress under a short
 * thank-you, the rating forms, and the way back to the order history. The invoice download stays as a quiet link
 * because the JPG is only offered for completed orders. */
function renderCompleted(view: View): void {
  const progress = view.reward.progress;
  const remaining = progress ? Math.max(0, progress.min_orders - progress.orders_in_cycle) : null;
  const praise = view.reward.available ? 'Selamat! Gratis Ongkir Anda Siap Diklaim.'
    : remaining !== null && remaining > 0 ? 'Pesanan Selesai, Terima Kasih! Tinggal ' + remaining + ' Pesanan Lagi Untuk Gratis Ongkir.'
    : 'Pesanan Selesai, Terima Kasih Sudah Memakai Cak Ed!';
  mount(root!, h('div', { class: 'ce-stack' },
    h('section', { class: 'ce-card ce-completed-praise' }, h('div', { class: 'ce-card-body' }, h('strong', null, praise), h('small', { class: 'ce-hint' }, 'Order ' + view.order_code))),
    // Poin 21 (Cak Ed, 22 Nov 2026): the finished order still shows its details and the bill, above gratis ongkir, the rating and help.
    card('Detail Pesanan', keyValues([...(view.service_name ? [['Layanan', view.service_name] as const] : []), ...placeRows(view), ...(view.driver ? [['Driver', view.driver.name] as const] : [])]), { collapsible: true, open: false }),
    view.invoice ? card('Rincian Biaya', [
      invoiceTable(view.invoice.lines, view.invoice.total_amount),
      h('small', { class: 'ce-hint' }, (PAYMENT_LABEL[view.payment.method] ?? view.payment.method) + ' · ' + (PAYMENT_STATUS_LABEL[view.payment.status] ?? view.payment.status)),
    ], { collapsible: true, open: true }) : null,
    rewardCard(view),
    ratingCard(view),
    merchantRatingCard(view),
    supportCard,
    view.invoice ? button('Unduh Invoice (JPG)', { variant: 'ghost', icon: 'download', full: true, onClick: () => downloadInvoice(view) }) : null,
    button('Kembali Ke Riwayat Pesanan Saya', { icon: 'history', full: true, onClick: toggleHistory }),
    historyBody,
    branding?.footer_note ? h('p', { class: 'ce-muted ce-portal-footer' }, branding.footer_note) : null));
  window.clearInterval(timer);
}

/** Status seen on the previous draw: a customer who was waiting for a driver gets a confetti burst when one accepts (Cak Ed, 16 Nov 2026). */
let lastStatus: string | null = null;

function render(view: View): void {
  document.body.classList.remove('is-chat-open');
  if (lastStatus === 'WAITING_ADMIN' && view.status !== 'WAITING_ADMIN' && view.status !== 'CANCELLED' && view.status !== 'FAILED') celebrate();
  lastStatus = view.status;
  if (view.status === 'COMPLETED') { renderCompleted(view); return; }
  const invoice = view.invoice;
  const cancelled = view.status === 'CANCELLED';
  mount(root!, h('div', { class: 'ce-stack' },
    notificationCard(view),
    h('section', { class: 'ce-card ce-status-card' }, h('div', { class: 'ce-card-body' },
      h('small', { class: 'ce-hint' }, 'Invoice ' + (invoice?.number ?? view.order_code) + ' · Atas Nama ' + view.customer_name),
      h('h1', { class: 'ce-status-title' }, view.status === 'WAITING_ADMIN' ? 'Mencari Driver' : statusText(view, view.status)),
      view.status === 'WAITING_ADMIN' ? searchingDriver() : null,
      cancelled ? null : phaseBar(view.status, isRandom(view)),
      invoice ? h('div', { class: 'ce-badges' }, badge(invoice.status === 'FINAL' ? 'Invoice Final' : invoice.status === 'VOID' ? 'Invoice Dibatalkan' : 'Invoice Sementara', 'brand', 'file')) : null,
      h('details', { class: 'ce-fold ce-fold-hint' }, h('summary', null, 'Rincian Pengiriman'),
        keyValues([...(view.service_name ? [['Layanan', view.service_name] as const] : []), ...placeRows(view), ...(view.scheduled_pickup_at ? [[isRandom(view) ? 'Jadwal Bantuan' : 'Jadwal Jemput', dateTime(view.scheduled_pickup_at)] as const] : [])])))),
    card('Status Pengiriman', [
      cancelled ? h('div', { class: 'ce-inline-notice' }, 'Pesanan Dibatalkan.' + (view.cancellation && view.cancellation.fee > 0 ? ' Biaya Pembatalan ' + rupiah(view.cancellation.fee) + '.' : '')) : null,
      timeline(view),
    ], { collapsible: true, open: false, className: 'ce-fold-hint' }),
    driverProfileCard(view, () => { renderChatPage(view); }),
    invoice ? card('Rincian Tagihan', [
      invoiceTable(invoice.lines, invoice.total_amount),
      h('small', { class: 'ce-hint' }, (PAYMENT_LABEL[view.payment.method] ?? view.payment.method) + ' · ' + (PAYMENT_STATUS_LABEL[view.payment.status] ?? view.payment.status)),
      view.delivery_fee_payer ? h('small', { class: 'ce-hint' }, 'Pembayar Ongkir: ' + (view.delivery_fee_payer === 'SENDER' ? 'Pengirim' : 'Penerima')) : null,
      // The image URL needs the full /api/v1 path: api() alone is relative to the page and loaded as a broken image.
      view.payment.has_proof ? h('figure', { class: 'ce-doc' }, h('div', { class: 'ce-doc-frame' }, h('button', { type: 'button', class: 'ce-doc-open', onClick: () => openPhoto('Bukti Transfer', '/api/v1/' + api('/payment-proof'), 'Bukti Transfer') }, h('img', { src: '/api/v1/' + api('/payment-proof'), alt: 'Bukti Transfer', loading: 'lazy' }))), h('figcaption', null, 'Bukti Transfer')) : null,
      ...itemCheckCards(view.item_checks, view.item_check),
      view.status === 'COMPLETED' ? button('Unduh Invoice (JPG)', { icon: 'download', full: true, onClick: () => downloadInvoice(view) }) : null,
    ], { collapsible: true, open: true }) : null,
    transferCard(view),
    rewardCard(view),
    ratingCard(view),
    merchantRatingCard(view),
    supportCard,
    historyCard,
    branding?.footer_note ? h('p', { class: 'ce-muted ce-portal-footer' }, branding.footer_note) : null));
  window.clearInterval(timer);
  if (!TERMINAL.includes(view.status)) timer = poll(() => { void load(true); }, 5_000);
}

async function load(quiet = false): Promise<void> {
  if (!quiet) mount(root!, skeleton(5));
  try {
    const { data } = await get<View>(api(''), { anonymous: true });
    // A tapped "message from the driver" notification opens this page on #chat: go straight to the conversation.
    if (!quiet && window.location.hash === '#chat' && !TERMINAL.includes(data.status)) { window.history.replaceState(null, '', window.location.pathname); renderChatPage(data); return; }
    render(data);
    maybePromptNotifications(data);
  }
  catch (error) {
    if (quiet) return;
    window.clearInterval(timer);
    mount(root!, errorState(error instanceof Error ? error.message : 'Invoice Tidak Dapat Dimuat. Periksa Kembali Link Dari Kurir Anda.', () => { void load(); }));
  }
}

installPortalManifest();
// The page may already be open when the notification is tapped: the service worker only changes the hash then.
window.addEventListener('hashchange', () => {
  if (window.location.hash !== '#chat') return;
  void get<View>(api(''), { anonymous: true }).then(({ data }) => { if (!TERMINAL.includes(data.status)) { window.history.replaceState(null, '', window.location.pathname); renderChatPage(data); } }, () => undefined);
});
// Branding and the order view are independent reads; waiting for one before even starting the other (as a
// chained .then() did) doubled the wait on a page opened straight from a WhatsApp link on mobile data.
void Promise.all([loadBranding(), load()]);
