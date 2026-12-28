import type { AppContext } from '../session.js';
import { ApiError, get, post, type PageInfo } from '../ui/api.js';
import { badge, button, card, countLabel, emptyState, errorState, field, keyValues, openDialog, skeleton, tabCount, toast, withBusy } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { dateTime, rupiah } from '../ui/format.js';
import { pageSize } from '../ui/paging.js';
import { pageParam, pager, sessionValue } from '../ui/pager.js';
import { orderFilterBar } from '../ui/order-filter.js';
import { chatDayGroups, type ChatMessage } from './chat-ui.js';
import { MERCHANT_QUICK_REPLIES } from './chat-rules.js';
import { STATUS_ICON, STATUS_LABEL, statusLabel, statusTone } from './order-meta.js';
import { groupOrderItems, requestLine, type OrderItemRow } from '../../shared/order-items.js';
import { orderProgressCard, progressSteps, type ProgressInput } from './order-progress.js';

type Order = { id: string; order_code: string; status: string; merchant_prep_status: 'NEW' | 'PREPARING' | 'READY' | null; customer_name: string; notes: string | null; items: OrderItemRow[]; created_at: string; promo_discount?: number; store_payable?: number | null };

const PREP_LABEL = { NEW: 'Baru', PREPARING: 'Diproses', READY: 'Siap Diambil' } as const;
const PREP_TONE = { NEW: 'info', PREPARING: 'warning', READY: 'success' } as const;
const NEXT_PREP_ACTION: Partial<Record<'NEW' | 'PREPARING' | 'READY', string>> = { NEW: 'Mulai Diproses', PREPARING: 'Tandai Siap Diambil' };

/** What to make (Cak Ed, 22 Des 2026): per product, every request on a row of its own with how many portions of it. */
function itemList(items: OrderItemRow[]): HTMLElement {
  return h('div', { class: 'ce-mo-items' }, groupOrderItems(items).map((group) => h('section', { class: 'ce-mo-item' },
    h('header', null, h('strong', null, group.name), group.rows.length > 1 ? h('span', { class: 'ce-mo-total' }, group.quantity + ' Total') : null),
    group.rows.map((row) => h('div', { class: 'ce-mo-row' },
      h('span', { class: 'ce-mo-qty' }, row.quantity + '×'),
      h('div', null,
        row.request ? h('strong', null, row.request) : h('span', { class: 'ce-muted' }, 'Tanpa Request'),
        row.note ? h('span', { class: 'ce-mo-note' }, 'Catatan: ' + row.note) : null),
      h('span', { class: 'ce-money' }, rupiah(row.subtotal)))))));
}

/** Owner decision, 27 Sep 2026: rejecting an incoming order cancels it outright (never sent back to Admin), with
 * no fee — the Merchant must give Admin a reason, which becomes the order's cancellation note. */
function openReject(order: Order, onChanged: () => void): void {
  const reason = field({ name: 'reason', label: 'Alasan Penolakan', required: true, multiline: true, maxlength: 300, capitalize: true, hint: 'Dikirim Ke Admin Sebagai Catatan Pembatalan.' });
  const submit = button('Tolak Order', { variant: 'danger', icon: 'cross', full: true });
  const dialog = openDialog({ title: 'Tolak ' + order.order_code, body: [h('p', { class: 'ce-muted ce-keep' }, 'Order Akan Langsung Dibatalkan Tanpa Biaya Untuk Pelanggan.'), reason.root], footer: submit });
  submit.addEventListener('click', () => {
    reason.setError(null);
    if (reason.value().trim().length < 3) { reason.setError('Tulis Alasan Penolakan (Minimal 3 Karakter).'); reason.input.focus(); return; }
    void withBusy(submit, async () => {
      await post('merchant/orders/' + order.id + '/reject', { reason: reason.value() });
      toast('Order Ditolak Dan Dibatalkan.', 'success');
      dialog.close();
      onChanged();
    });
  });
}

/** Chat with the driver who holds the order (Cak Ed, 16 Nov 2026, poin 11). Admin can read it; no phone number is shown. */
function openDriverChat(order: Order): void {
  const list = h('div', { class: 'ce-list ce-chat-list' });
  const input = h('textarea', { class: 'ce-review', rows: 2, maxlength: 1000, placeholder: 'Tulis Pesan Untuk Driver…' });
  const send = button('Kirim', { variant: 'primary', icon: 'check', full: true });
  const load = async (): Promise<void> => {
    try {
      const { data } = await get<ChatMessage[]>('merchant/orders/' + order.id + '/messages');
      mount(list, data.length ? chatDayGroups(data, (item) => item.sender_type === 'MERCHANT') : h('p', { class: 'ce-muted ce-keep' }, 'Belum Ada Pesan.'));
      list.scrollTop = list.scrollHeight;
    } catch { /* keep the last render on a transient failure */ }
  };
  const submit = async (body: string, target: HTMLButtonElement): Promise<void> => { await withBusy(target, async () => { await post('merchant/orders/' + order.id + '/messages', { body }); await load(); }); };
  send.addEventListener('click', () => { const body = input.value.trim(); if (body) void submit(body, send).then(() => { input.value = ''; }); });
  const quick = h('div', { class: 'ce-chat-suggestions ce-quick-replies', role: 'group', 'aria-label': 'Balasan Cepat' },
    MERCHANT_QUICK_REPLIES.map((text) => button(text, { variant: 'secondary', size: 'sm', onClick: (_event, target) => { void submit(text, target); } })));
  const timer = window.setInterval(() => { void load(); }, 6000);
  openDialog({ title: 'Chat Driver · ' + order.order_code, body: [list, quick, input], footer: send, onClose: () => window.clearInterval(timer) });
  void load();
}

function openOrder(order: Order, onChanged: () => void): void {
  const body = h('div', { class: 'ce-stack' });
  const dialog = openDialog({ title: order.order_code, body });
  const nextAction = order.merchant_prep_status ? NEXT_PREP_ACTION[order.merchant_prep_status] : undefined;
  const terminal = ['COMPLETED', 'CANCELLED', 'FAILED'].includes(order.status);
  const advanceBtn = nextAction && !terminal ? button(nextAction, { variant: 'primary', icon: 'check', full: true }) : null;
  advanceBtn?.addEventListener('click', () => {
    void withBusy(advanceBtn, async () => { await post('merchant/orders/' + order.id + '/advance', {}); dialog.close(); onChanged(); });
  });
  const rejectBtn = !terminal ? button('Tolak Order', { variant: 'danger', icon: 'cross', full: true, onClick: () => { openReject(order, () => { dialog.close(); onChanged(); }); } }) : null;
  // The list row has no steps: they are read when the order is opened, so the hours are always the latest.
  const progress = h('div', { class: 'ce-stack' }, skeleton(1));
  const status = h('span', null, badge(STATUS_LABEL[order.status] ?? order.status, statusTone(order.status), STATUS_ICON[order.status] ?? 'package'));
  void get<Order & { progress: Omit<ProgressInput, 'status'> }>('merchant/orders/' + order.id)
    .then(({ data }) => {
      mount(progress, orderProgressCard(progressSteps({ ...data.progress, status: data.status }), { key: 'order:' + data.id }));
      mount(status, badge(statusLabel(data.status, data.progress.service_family, data.progress.service_code), statusTone(data.status), STATUS_ICON[data.status] ?? 'package'));
    }, () => { progress.remove(); });
  mount(body,
    h('div', { class: 'ce-badges' },
      status,
      order.merchant_prep_status ? badge(PREP_LABEL[order.merchant_prep_status], PREP_TONE[order.merchant_prep_status], 'package') : null),
    progress,
    card('Pesanan', keyValues([
      ['Pelanggan', order.customer_name], ['Waktu Masuk', dateTime(order.created_at)], ['Catatan', order.notes ?? '—'],
    ])),
    card('Item', [
      itemList(order.items),
      // What the driver pays here: the store's own promo is already taken off the customer's bill (Cak Ed, 22 Des 2026).
      typeof order.store_payable === 'number' ? keyValues([
        ...((order.promo_discount ?? 0) > 0 ? [['Promo Toko', '- ' + rupiah(order.promo_discount!)] as const] : []),
        ['Dibayar Driver', h('strong', { class: 'ce-money' }, rupiah(order.store_payable))] as const,
      ]) : null,
    ]),
    terminal ? null : button('Chat Driver', { variant: 'secondary', icon: 'chat', full: true, onClick: () => openDriverChat(order) }),
    advanceBtn, rejectBtn);
}

export function renderMerchantOrders(host: HTMLElement, _app: AppContext): void {
  const scopeMemory = sessionValue('merchant-orders', ['active', 'history'] as const, 'active');
  let scope: 'active' | 'history' = scopeMemory.get();
  const tabs = h('div', { class: 'ce-tabs', role: 'group', 'aria-label': 'Filter Order' });
  const list = h('div', { class: 'ce-list' });
  // Halaman bernomor dan filter tanggal/layanan/driver (Cak Ed, 22 Nov 2026, poin 11).
  const filter = orderFilterBar({ name: 'merchant-orders', driver: true, onChange: () => { pages.reset(); void load(); } });
  const pages = pager(() => 'merchant-orders:' + scope + filter.query(), () => { void load(); });
  let counts: Record<string, number> = {};
  const drawTabs = () => mount(tabs, (['active', 'history'] as const).map((value) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(scope === value), onClick: () => { scope = value; scopeMemory.set(value); drawTabs(); pages.reset(); void load(); } }, countLabel(value === 'active' ? 'Masuk' : 'Riwayat', tabCount(counts, value)))));

  async function load(): Promise<void> {
    mount(list, skeleton(3));
    try {
      const limit = pageSize(15);
      const { data, page } = await get<Order[]>('merchant/orders?limit=' + limit + '&scope=' + scope + filter.query() + pageParam(pages.page()));
      if (page?.counts) { counts = page.counts; drawTabs(); }
      mount(list);
      if (!data.length) list.append(emptyState('package', scope === 'active' ? 'Belum Ada Order Masuk' : 'Belum Ada Riwayat', 'Order Dari Marketplace Akan Muncul Di Sini.'));
      for (const order of data) {
        list.append(h('article', { class: 'ce-mo-card ce-tappable-row', role: 'button', tabindex: '0', onClick: () => openOrder(order, () => { void load(); }) },
          h('div', { class: 'ce-row-between' }, h('strong', null, order.order_code), h('div', { class: 'ce-badges' },
            order.merchant_prep_status ? badge(PREP_LABEL[order.merchant_prep_status], PREP_TONE[order.merchant_prep_status], 'package') : null,
            badge(STATUS_LABEL[order.status] ?? order.status, statusTone(order.status), STATUS_ICON[order.status] ?? 'package'))),
          h('ul', null, groupOrderItems(order.items).map((group) => h('li', null, h('strong', null, group.quantity + '× ' + group.name), requestLine(group) ? h('span', null, requestLine(group)) : null))),
          h('small', null, order.customer_name + ' · ' + dateTime(order.created_at))));
      }
      const info: PageInfo | null = page;
      pages.set({ has_more: Boolean(info?.has_more), total: counts[scope], limit });
    } catch (error) {
      if (error instanceof ApiError && error.code === 'FORBIDDEN') { mount(list, emptyState('shield', 'Lengkapi Profil Dulu', 'Buat Profil Usaha Di Menu Profil Sebelum Melihat Order Masuk.')); return; }
      mount(list, errorState(error instanceof Error ? error.message : 'Order Tidak Dapat Dimuat.', () => { void load(); }));
    }
  }

  mount(host, h('div', { class: 'ce-stack' }, h('h1', { class: 'ce-page-title' }, 'Order Masuk'), tabs, filter.root, list, pages.root));
  drawTabs();
  void load();
}
