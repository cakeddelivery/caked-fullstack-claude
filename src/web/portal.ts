import { get, post, type ApiError } from './ui/api.js';
import { badge, button, capitalizeWords, card, confirmDialog, errorState, keyValues, progressBar, skeleton, toast, withBusy } from './ui/components.js';
import { h, mount } from './ui/dom.js';
import { dateTime, rupiah } from './ui/format.js';
import { icon } from './ui/icons.js';
import { PAYMENT_LABEL, PAYMENT_STATUS_LABEL, STATUS_ICON, STATUS_LABEL, STEPS, statusTone } from './views/order-meta.js';

type Line = { kind: string; label: string; amount: number };
type View = {
  order_code: string; status: string; created_at: string; completed_at: string | null; customer_name: string;
  pickup: { address: string; region_name: string | null }; destination: { address: string; region_name: string | null }; item_description: string | null;
  driver: { name: string; vehicle: string | null } | null; payment: { method: string; status: string };
  invoice: { number: string; status: string; issued_at: string; lines: Line[]; total_amount: number } | null; cancellation: { fee: number } | null;
  events: { status: string | null; occurred_at: string }[];
  reward: { program: { name: string; min_orders: number; window_days: number; reward_percent: number } | null; progress: { orders_in_cycle: number; min_orders: number } | null; available: { amount: number } | null; claimed: { amount: number } | null };
  rating: { can_rate: boolean; score: number | null };
};

const root = document.querySelector<HTMLElement>('#portal');
if (!root) throw new Error('Portal container missing');
// The link is the only credential. It stays in this page's URL and is never copied into storage.
const token = window.location.pathname.split('/').filter(Boolean).at(-1) ?? '';
const api = (path: string) => 'public/orders/' + encodeURIComponent(token) + path;
const TERMINAL = ['COMPLETED', 'CANCELLED', 'FAILED'];

type Branding = { business_name: string; tagline: string | null; footer_note: string | null; transfer_accounts: { bank: string; account_number: string; holder: string }[]; logo_url: string | null };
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

/** Draws the invoice as a JPG the customer can save or share (DATABASE.md §12.2). */
function downloadInvoice(view: View): void {
  if (!view.invoice) return;
  const lines = view.invoice.lines;
  const canvas = document.createElement('canvas');
  const scale = 2; const width = 420; const height = 250 + lines.length * 28 + 90;
  canvas.width = width * scale; canvas.height = height * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) { toast('Peramban tidak mendukung pembuatan gambar.', 'error'); return; }
  ctx.scale(scale, scale);
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#6834a6'; ctx.fillRect(0, 0, width, 72);
  ctx.fillStyle = '#ffffff'; ctx.font = '700 22px sans-serif'; ctx.fillText('CAK ED', 24, 44);
  ctx.font = '12px sans-serif'; ctx.fillText('INVOICE PENGIRIMAN', 24, 62);
  ctx.fillStyle = '#262237'; ctx.font = '700 16px sans-serif'; ctx.fillText(view.invoice.number, 24, 108);
  ctx.font = '13px sans-serif'; ctx.fillStyle = '#625c72';
  ctx.fillText('Order ' + view.order_code + ' · ' + STATUS_LABEL[view.status], 24, 130);
  ctx.fillText('Atas nama ' + view.customer_name, 24, 150);
  ctx.fillText(dateTime(view.invoice.issued_at), 24, 170);
  let y = 210;
  ctx.font = '14px sans-serif';
  for (const line of lines) {
    ctx.fillStyle = '#262237'; ctx.textAlign = 'left'; ctx.fillText(line.label, 24, y);
    ctx.textAlign = 'right'; ctx.fillText((line.kind === 'DISCOUNT' ? '- ' : '') + rupiah(line.amount), width - 24, y);
    y += 28;
  }
  ctx.strokeStyle = '#e7e3ed'; ctx.beginPath(); ctx.moveTo(24, y - 12); ctx.lineTo(width - 24, y - 12); ctx.stroke();
  ctx.font = '700 17px sans-serif'; ctx.textAlign = 'left'; ctx.fillStyle = '#262237'; ctx.fillText('Total', 24, y + 14);
  ctx.textAlign = 'right'; ctx.fillStyle = '#6834a6'; ctx.fillText(rupiah(view.invoice.total_amount), width - 24, y + 14);
  ctx.textAlign = 'left'; ctx.font = '12px sans-serif'; ctx.fillStyle = '#70697f';
  ctx.fillText((PAYMENT_LABEL[view.payment.method] ?? view.payment.method) + ' · ' + (PAYMENT_STATUS_LABEL[view.payment.status] ?? view.payment.status), 24, y + 42);
  canvas.toBlob((blob) => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const link = h('a', { href: url, download: view.invoice!.number + '.jpg' });
    document.body.appendChild(link); link.click(); link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 5000);
  }, 'image/jpeg', 0.92);
}

function timeline(view: View): HTMLElement {
  const reached = new Map(view.events.filter((event) => event.status).map((event) => [event.status!, event]));
  const current = STEPS.indexOf(view.status as (typeof STEPS)[number]);
  return h('ol', { class: 'ce-steps' }, STEPS.map((step, index) => {
    const event = reached.get(step);
    const state = view.status === 'CANCELLED' ? (event ? 'done' : 'idle') : index < current || view.status === 'COMPLETED' ? 'done' : index === current ? 'current' : 'idle';
    return h('li', { class: 'ce-step is-' + state, 'aria-current': state === 'current' ? 'step' : undefined },
      h('span', { class: 'ce-step-dot', 'aria-hidden': 'true' }, state === 'done' ? icon('check', { size: 12 }) : null),
      h('div', null, h('strong', null, STATUS_LABEL[step] ?? step), event ? h('small', null, dateTime(event.occurred_at)) : null));
  }));
}

function rewardCard(view: View): HTMLElement | null {
  const { reward } = view;
  if (!reward.program) return null;
  const progress = reward.progress;
  const claim = reward.available ? button('Klaim gratis ongkir ' + rupiah(reward.available.amount), { variant: 'primary', icon: 'star', full: true, onClick: (_event, target) => {
    void (async () => {
      if (!(await confirmDialog('Klaim gratis ongkir', 'Reward ' + rupiah(reward.available!.amount) + ' akan dipotong otomatis dari ongkos kirim pada pesanan Anda berikutnya.', 'Ya, klaim'))) return;
      await withBusy(target, async () => { await post(api('/reward-claim'), {}, { anonymous: true }); toast('Reward diklaim. Dipakai otomatis pada pesanan berikutnya.', 'success'); await load(); }, (error: ApiError) => toast(error.message, 'error'));
    })();
  } }) : null;
  return card('Gratis ongkir', [
    h('p', { class: 'ce-muted' }, 'Selesaikan ' + reward.program.min_orders + ' pesanan dalam ' + reward.program.window_days + ' hari untuk mendapat potongan ' + reward.program.reward_percent + '% dari total ongkir.'),
    progress ? progressBar((progress.orders_in_cycle / progress.min_orders) * 100, 'Kemajuan reward') : null,
    progress ? h('small', { class: 'ce-hint' }, progress.orders_in_cycle + ' dari ' + progress.min_orders + ' pesanan selesai') : null,
    claim,
    reward.claimed ? h('div', { class: 'ce-inline-notice' }, 'Reward ' + rupiah(reward.claimed.amount) + ' sudah diklaim dan dipakai otomatis pada pesanan Anda berikutnya.') : null,
  ], { collapsible: true });
}

function ratingCard(view: View): HTMLElement | null {
  if (view.rating.score !== null) return card('Penilaian Anda', h('p', null, '★'.repeat(view.rating.score) + '☆'.repeat(5 - view.rating.score) + ' · terima kasih atas penilaiannya.'), { collapsible: true });
  if (!view.rating.can_rate) return null;
  let score = 0;
  const stars = h('div', { class: 'ce-stars', role: 'radiogroup', 'aria-label': 'Beri bintang' });
  const review = h('textarea', { class: 'ce-review', rows: 3, maxlength: 500, placeholder: 'Tulis ulasan singkat (opsional)', 'aria-label': 'Ulasan' });
  review.addEventListener('blur', () => { const capped = capitalizeWords(review.value); if (capped !== review.value) review.value = capped; });
  const submit = button('Kirim penilaian', { variant: 'primary', full: true });
  submit.disabled = true;
  const draw = () => mount(stars, [1, 2, 3, 4, 5].map((value) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(score === value), 'aria-label': value + ' bintang', class: 'ce-star' + (value <= score ? ' is-on' : ''), onClick: () => { score = value; submit.disabled = false; draw(); } }, icon('star', { size: 28, filled: value <= score }))));
  draw();
  submit.addEventListener('click', () => {
    void withBusy(submit, async () => { await post(api('/rating'), { score, ...(review.value.trim() ? { review: review.value.trim() } : {}) }, { anonymous: true }); toast('Terima kasih atas penilaian Anda.', 'success'); await load(); }, (error: ApiError) => toast(error.message, 'error'));
  });
  return card('Beri penilaian driver', [stars, review, submit], { collapsible: true, open: true });
}

/** Where to send the money for transfer orders that are not verified yet. */
function transferCard(view: View): HTMLElement | null {
  const accounts = branding?.transfer_accounts ?? [];
  if (view.payment.method !== 'BANK_TRANSFER' || view.payment.status === 'VERIFIED' || !accounts.length || !view.invoice) return null;
  return card('Pembayaran transfer', h('div', { class: 'ce-stack' }, accounts.map((account) => h('div', { class: 'ce-stack' }, h('strong', null, account.bank + ' · ' + account.account_number), h('small', null, 'a.n. ' + account.holder)))), { collapsible: true, open: true });
}

function render(view: View): void {
  const invoice = view.invoice;
  const cancelled = view.status === 'CANCELLED';
  mount(root!, h('div', { class: 'ce-stack' },
    h('section', { class: 'ce-hero' },
      h('span', { class: 'ce-hero-label' }, 'INVOICE PELANGGAN'),
      h('h1', { class: 'ce-hero-name' }, invoice?.number ?? view.order_code),
      h('small', null, 'Order ' + view.order_code + ' · atas nama ' + view.customer_name),
      h('div', { class: 'ce-badges' }, badge(STATUS_LABEL[view.status] ?? view.status, statusTone(view.status), STATUS_ICON[view.status] ?? 'package'), invoice ? badge(invoice.status === 'FINAL' ? 'Invoice final' : invoice.status === 'VOID' ? 'Invoice dibatalkan' : 'Invoice sementara', 'brand', 'file') : null)),
    card('Status pengiriman', [
      cancelled ? h('div', { class: 'ce-inline-notice' }, 'Pesanan dibatalkan.' + (view.cancellation && view.cancellation.fee > 0 ? ' Biaya pembatalan ' + rupiah(view.cancellation.fee) + '.' : '')) : null,
      timeline(view),
      view.driver ? h('p', { class: 'ce-muted' }, icon('user', { size: 14 }), ' Driver: ' + view.driver.name + (view.driver.vehicle ? ' · ' + view.driver.vehicle : '')) : null,
    ], { action: button('Muat ulang', { variant: 'ghost', icon: 'refresh', onClick: () => { void load(); } }) }),
    card('Rincian pengiriman', keyValues([['Jemput', view.pickup.address], ['Tujuan', view.destination.address + (view.destination.region_name ? ' (' + view.destination.region_name + ')' : '')], ['Barang', view.item_description ?? '—']]), { collapsible: true }),
    invoice ? card('Rincian tagihan', [
      keyValues([...invoice.lines.map((line) => [line.label, (line.kind === 'DISCOUNT' ? '- ' : '') + rupiah(line.amount)] as const), ['Total', rupiah(invoice.total_amount)]]),
      h('small', { class: 'ce-hint' }, (PAYMENT_LABEL[view.payment.method] ?? view.payment.method) + ' · ' + (PAYMENT_STATUS_LABEL[view.payment.status] ?? view.payment.status)),
      button('Unduh invoice (JPG)', { icon: 'upload', full: true, onClick: () => downloadInvoice(view) }),
    ], { collapsible: true, open: true }) : null,
    transferCard(view),
    rewardCard(view),
    ratingCard(view),
    branding?.footer_note ? h('p', { class: 'ce-muted ce-portal-footer' }, branding.footer_note) : null));
  window.clearInterval(timer);
  if (!TERMINAL.includes(view.status)) timer = window.setInterval(() => { void load(true); }, 30_000);
}

async function load(quiet = false): Promise<void> {
  if (!quiet) mount(root!, skeleton(5));
  try { render((await get<View>(api(''), { anonymous: true })).data); }
  catch (error) {
    if (quiet) return;
    window.clearInterval(timer);
    mount(root!, errorState(error instanceof Error ? error.message : 'Invoice tidak dapat dimuat. Periksa kembali link dari kurir Anda.', () => { void load(); }));
  }
}

void loadBranding().then(() => load());
