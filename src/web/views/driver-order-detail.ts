import type { AppContext } from '../session.js';
import { get, post } from '../ui/api.js';
import { badge, button, capitalizeWords, card, errorState, field, keyValues, openDialog, skeleton, toast, withBusy } from '../ui/components.js';
import { h, linkify, mount } from '../ui/dom.js';
import { authImage, compressImage } from '../ui/files.js';
import { dateTime, rupiah } from '../ui/format.js';
import { icon } from '../ui/icons.js';
import { downloadInvoiceImage } from '../ui/invoice-image.js';
import { readPosition, type Position } from './attendance-dialog.js';
import { type Family, PAYMENT_LABEL, PAYMENT_STATUS_LABEL, STATUS_ICON, STEPS, nextActionLabel, statusLabel, statusTone } from './order-meta.js';
import { shareLinkRow } from './order-share.js';

type Detail = {
  id: string; order_code: string; status: string; state_version: number; next_progress: string | null; customer_name: string; customer_whatsapp: string; service_family: Family | null;
  pickup: { address: string; region_name: string | null; notes: string | null }; destination: { address: string; region_name: string | null; notes: string | null };
  item_description: string | null; notes: string | null; payment_method: string; payment_status: string; delivery_fee: number; additional_charge: number; reward_discount: number; total_amount: number;
  commission_percent: number; commission_amount: number; cancellation_reason: string | null; cancellation_fee: number; invoice: { number: string; status: string } | null; invoice_issued_at: string | null;
  customer_location: { latitude: number; longitude: number; shared_at: string } | null;
  lines: { kind: string; label: string; amount: number }[]; events: { id: string; to_status: string | null; event_type: string; occurred_at: string; metadata: { note?: string | null; reason_code?: string | null; fee_amount?: number } }[];
  payment: { proof_file_id: string | null; claim_status: string } | null;
};
type Reason = { code: string; label: string; fee_percent: number };
type Message = { id: string; sender_type: 'DRIVER' | 'CUSTOMER'; body: string; created_at: string };

/** PICKED_UP and COMPLETED are the only steps that ever show a dialog (they collect an evidence photo); everything else auto-advances on tap. RIDE orders have nothing to photograph at pickup, so PICKED_UP auto-advances for them too. */
function needsPhotoDialog(next: string, family: Family | null): boolean {
  if (next === 'COMPLETED') return true;
  if (next === 'PICKED_UP') return family !== 'RIDE';
  return false;
}

function pickupPhotoLabel(family: Family | null): string {
  return family === 'MARKETPLACE' ? 'Foto Nota' : 'Foto Bukti Pengambilan';
}

/** GPS is supporting evidence only (AGENTS.md §5.4): never block a progress step waiting for it. */
async function tryPosition(): Promise<Position | null> {
  return Promise.race([readPosition().catch(() => null), new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 2500))]);
}

export function renderDriverOrderDetail(host: HTMLElement, app: AppContext, orderId: string, navigate: (path: string) => void): void {
  mount(host, h('div', { class: 'ce-stack' }, skeleton(5)));
  let reasons: Reason[] = [];
  void load();

  async function load(): Promise<void> {
    try {
      const [{ data }, form] = await Promise.all([get<Detail>('driver/orders/' + orderId), get<{ cancel_reasons: Reason[] }>('driver/order-form').catch(() => null)]);
      reasons = form?.data.cancel_reasons ?? [];
      draw(data);
    } catch (error) { mount(host, errorState(error instanceof Error ? error.message : 'Order tidak dapat dimuat.', () => renderDriverOrderDetail(host, app, orderId, navigate)), button('Kembali', { onClick: () => navigate('/riwayat') })); }
  }

  async function submitProgress(order: Detail, next: string, photo = ''): Promise<void> {
    const position = await tryPosition();
    await post('driver/orders/' + order.id + '/progress', {
      progress_type: next, expected_version: order.state_version,
      ...(position ? { latitude: position.latitude, longitude: position.longitude, accuracy_m: position.accuracy_m } : {}), ...(photo ? { evidence_photo: photo } : {}),
    }, { idempotent: true, timeoutMs: 45_000 });
    toast(next === 'COMPLETED' ? 'Pesanan selesai. Invoice difinalisasi.' : 'Progress diperbarui.', 'success');
    await load();
  }

  /** Only PICKED_UP (non-RIDE) and COMPLETED show a dialog, and it now holds nothing but the evidence photo — no notes field, per Owner request. */
  function openProgress(order: Detail, next: string): void {
    const photoLabel = next === 'COMPLETED' ? 'Foto serah terima (opsional)' : pickupPhotoLabel(order.service_family);
    let photo = '';
    const picker = h('input', { type: 'file', accept: 'image/jpeg,image/png', id: 'evidence-input' });
    const preview = h('img', { class: 'ce-photo-preview', alt: 'Pratinjau foto', hidden: true });
    picker.addEventListener('change', () => {
      const file = picker.files?.[0]; photo = ''; preview.hidden = true;
      if (!file) return;
      void compressImage(file, 1280, 420_000).then((dataUrl) => { photo = dataUrl; preview.src = dataUrl; preview.hidden = false; }, (error: unknown) => { picker.value = ''; toast(error instanceof Error ? error.message : 'Foto tidak dapat diproses.', 'error'); });
    });
    const confirm = button(nextActionLabel(next, order.service_family), { variant: 'primary', icon: 'check', full: true });
    const dialog = openDialog({
      title: nextActionLabel(next, order.service_family), variant: 'sheet',
      body: [
        h('p', { class: 'ce-muted' }, next === 'COMPLETED' ? 'Pastikan pesanan sudah diterima pelanggan dan pembayaran sudah sesuai.' : 'Progress diubah manual oleh Anda. GPS hanya menjadi data pendukung.'),
        h('div', { class: 'ce-field' }, h('label', { for: 'evidence-input' }, photoLabel), picker, preview),
      ],
      footer: confirm,
    });
    confirm.addEventListener('click', () => {
      void withBusy(confirm, async () => {
        await submitProgress(order, next, photo);
        dialog.close();
      });
    });
  }

  let chatPollTimer = 0;
  /** Polling, same as everywhere else in this app — there is no websocket/SSE transport anywhere in the codebase. */
  function openChat(order: Detail): void {
    const list = h('div', { class: 'ce-list ce-chat-list' });
    const input = h('textarea', { class: 'ce-review', rows: 2, maxlength: 1000, placeholder: 'Tulis pesan untuk pelanggan…' });
    input.addEventListener('blur', () => { const capped = capitalizeWords(input.value); if (capped !== input.value) input.value = capped; });
    const send = button('Kirim', { variant: 'primary', icon: 'check', full: true });
    async function loadMessages(): Promise<void> {
      try {
        const { data } = await get<Message[]>('driver/orders/' + order.id + '/messages');
        mount(list, data.length ? data.map((item) => h('div', { class: 'ce-chat-bubble ' + (item.sender_type === 'DRIVER' ? 'is-mine' : 'is-theirs') }, h('p', null, linkify(item.body)), h('small', null, dateTime(item.created_at)))) : h('p', { class: 'ce-muted' }, 'Belum ada pesan.'));
      } catch { /* keep the last successful render on a transient poll failure */ }
    }
    async function sendMessage(body: string, target: HTMLButtonElement): Promise<void> {
      await withBusy(target, async () => { await post('driver/orders/' + order.id + '/messages', { body }); await loadMessages(); });
    }
    send.addEventListener('click', () => {
      const body = input.value.trim();
      if (!body) return;
      void sendMessage(body, send).then(() => { input.value = ''; });
    });
    // Moved here from a standalone page button: requesting the customer's location is now part of the conversation
    // itself, visible to both sides as a chat message, instead of a silent WhatsApp/push-only nudge.
    const suggestions = order.status === 'COMPLETED' || order.status === 'CANCELLED' ? null : h('div', { class: 'ce-chat-suggestions' },
      button('Minta Share Location', { variant: 'ghost', icon: 'pin', onClick: (_event, target) => { void sendMessage('Bisa bagikan lokasi Anda saat ini? Ini akan memudahkan saya menemukan Anda.', target); } }));
    const dialog = openDialog({ title: 'Chat dengan ' + order.customer_name, variant: 'sheet', body: [list, suggestions, input], footer: send, onClose: () => window.clearInterval(chatPollTimer) });
    void loadMessages();
    window.clearInterval(chatPollTimer);
    chatPollTimer = window.setInterval(() => { void loadMessages(); }, 5_000);
    void dialog;
  }

  async function downloadInvoice(order: Detail): Promise<void> {
    if (!order.invoice) return;
    const branding = await get<{ business_name: string; tagline: string | null; company_address: string | null; company_phone: string | null; logo_url: string | null }>('public/branding', { anonymous: true }).then((result) => result.data, () => null);
    await downloadInvoiceImage({
      invoice_number: order.invoice.number, order_code: order.order_code, status_label: statusLabel(order.status, order.service_family), customer_name: order.customer_name,
      issued_at: order.invoice_issued_at ?? new Date().toISOString(), lines: order.lines, total_amount: order.status === 'CANCELLED' ? order.cancellation_fee : order.total_amount,
      payment_label: PAYMENT_LABEL[order.payment_method] ?? order.payment_method, payment_status_label: PAYMENT_STATUS_LABEL[order.payment_status] ?? order.payment_status,
    }, branding);
  }

  function openCancel(order: Detail): void {
    const choice = field({ name: 'reason_code', label: 'Alasan pembatalan', required: true, options: reasons.map((reason) => ({ value: reason.code, label: reason.label })) });
    const note = field({ name: 'note', label: 'Penjelasan', multiline: true, maxlength: 500, hint: 'Wajib diisi bila memilih "Alasan lain".' });
    const warning = h('div', { class: 'ce-inline-notice', role: 'status', hidden: true });
    const confirm = button('Batalkan order', { variant: 'danger', icon: 'cross', full: true });
    choice.input.addEventListener('change', () => {
      const reason = reasons.find((item) => item.code === choice.value());
      warning.hidden = !reason || reason.fee_percent === 0;
      if (reason && reason.fee_percent > 0) warning.textContent = 'Alasan ini dikenakan biaya ' + reason.fee_percent + '% dari ongkos kirim (' + rupiah(Math.round(order.delivery_fee * reason.fee_percent / 100)) + ') kepada pelanggan.';
    });
    const dialog = openDialog({ title: 'Batalkan order ' + order.order_code, variant: 'sheet', body: [choice.root, warning, note.root], footer: confirm });
    confirm.addEventListener('click', () => {
      choice.setError(null); note.setError(null);
      if (!choice.value()) { choice.setError('Pilih alasan pembatalan.'); return; }
      void withBusy(confirm, async () => {
        await post('driver/orders/' + order.id + '/cancel', { reason_code: choice.value(), ...(note.value() ? { note: note.value() } : {}) }, { idempotent: true });
        toast('Order dibatalkan.', 'success');
        dialog.close();
        await load();
      }, (error) => { if (error.issues.some((issue) => issue.field === 'note')) note.setError(error.message); else toast(error.message, 'error'); });
    });
  }

  function stepper(order: Detail): HTMLElement {
    const reached = new Map(order.events.filter((event) => event.to_status).map((event) => [event.to_status!, event]));
    const currentIndex = STEPS.indexOf(order.status as (typeof STEPS)[number]);
    return h('ol', { class: 'ce-steps' }, STEPS.map((step, index) => {
      const event = reached.get(step);
      const state = order.status === 'CANCELLED' ? (event ? 'done' : 'idle') : index < currentIndex || order.status === 'COMPLETED' ? 'done' : index === currentIndex ? 'current' : 'idle';
      return h('li', { class: 'ce-step is-' + state, 'aria-current': state === 'current' ? 'step' : undefined },
        h('span', { class: 'ce-step-dot', 'aria-hidden': 'true' }, state === 'done' ? icon('check', { size: 12 }) : null),
        h('div', null, h('strong', null, statusLabel(step, order.service_family)), event ? h('small', null, dateTime(event.occurred_at) + (event.metadata.note ? ' · ' + event.metadata.note : '')) : null));
    }));
  }

  function draw(order: Detail): void {
    const next = order.next_progress;
    const terminal = order.status === 'COMPLETED' || order.status === 'CANCELLED';
    const linkHost = h('div');
    const rotate = button('Buat ulang link invoice', { icon: 'refresh', onClick: (_event, target) => {
      void withBusy(target, async () => {
        const { data } = await post<{ portal_url: string; portal_expires_at: string }>('driver/orders/' + order.id + '/portal-link', {});
        const link = window.location.origin + data.portal_url;
        mount(linkHost, shareLinkRow(link, 'Halo ' + order.customer_name + ', berikut invoice pesanan Anda di Cak Ed (' + order.order_code + '): ' + link, order.customer_whatsapp, 'Link lama sudah tidak berlaku. Link ini hanya ditampilkan sekali.'));
      });
    } });

    const actionBar = terminal ? null : h('div', { class: 'ce-sticky-action' },
      next ? button(nextActionLabel(next, order.service_family), { variant: 'primary', large: true, full: true, icon: 'progress', onClick: (_event, target) => {
        if (needsPhotoDialog(next, order.service_family)) openProgress(order, next);
        else void withBusy(target, () => submitProgress(order, next));
      } }) : null,
      button('Batalkan order', { variant: 'ghost', icon: 'cross', onClick: () => openCancel(order) }));

    mount(host, h('div', { class: 'ce-stack ce-has-sticky' },
      h('div', { class: 'ce-row-between' }, button('Kembali', { variant: 'ghost', icon: 'chevron', onClick: () => navigate('/riwayat') }), badge(statusLabel(order.status, order.service_family), statusTone(order.status), STATUS_ICON[order.status] ?? 'package')),
      h('h1', { class: 'ce-page-title' }, order.order_code),
      order.status === 'CANCELLED' ? card('Dibatalkan', keyValues([['Alasan', reasons.find((item) => item.code === order.cancellation_reason)?.label ?? order.cancellation_reason ?? '—'], ['Biaya pembatalan', rupiah(order.cancellation_fee)]])) : null,
      card('Progress', stepper(order)),
      card('Pelanggan', [
        keyValues([['Nama', order.customer_name], ['WhatsApp', order.customer_whatsapp]]),
        h('div', { class: 'ce-actions' },
          button('Chat Pelanggan', { icon: 'chat', onClick: () => openChat(order) }),
          h('a', { class: 'ce-btn ce-btn-secondary', href: 'https://wa.me/' + order.customer_whatsapp.replace(/[^0-9]/g, ''), target: '_blank', rel: 'noopener noreferrer' }, icon('phone', { size: 18 }), 'WhatsApp'),
          order.customer_location ? h('a', { class: 'ce-btn ce-btn-secondary', href: 'https://www.google.com/maps/dir/?api=1&destination=' + order.customer_location.latitude + ',' + order.customer_location.longitude, target: '_blank', rel: 'noopener noreferrer' }, icon('route', { size: 18 }), 'Rute ke Pelanggan') : null),
        order.customer_location ? h('small', { class: 'ce-hint' }, 'Lokasi dibagikan pelanggan ' + dateTime(order.customer_location.shared_at) + '.') : null]),
      card('Alamat', keyValues([['Jemput', order.pickup.address + (order.pickup.region_name ? ' (' + order.pickup.region_name + ')' : '')], ['Tujuan', order.destination.address + (order.destination.region_name ? ' (' + order.destination.region_name + ')' : '')], ['Barang', order.item_description ?? '—'], ['Catatan', order.notes ?? '—']])),
      card('Tagihan pelanggan', [
        keyValues([...order.lines.map((line) => [line.label, rupiah(line.amount)] as const), ...(order.reward_discount > 0 ? [['Diskon reward', '- ' + rupiah(order.reward_discount)] as const] : []), ['Total', rupiah(order.status === 'CANCELLED' ? order.cancellation_fee : order.total_amount)]]),
        h('small', { class: 'ce-hint' }, 'Komisi Anda ' + order.commission_percent + '% dari ongkos kirim = ' + rupiah(order.commission_amount) + '.'),
      ]),
      card('Pembayaran', [
        keyValues([['Metode', PAYMENT_LABEL[order.payment_method] ?? order.payment_method], ['Status', PAYMENT_STATUS_LABEL[order.payment_status] ?? order.payment_status], ['Invoice', order.invoice ? order.invoice.number + ' (' + order.invoice.status + ')' : '—']]),
        order.payment?.proof_file_id ? authImage(order.payment.proof_file_id, 'Bukti transfer') : null,
      ]),
      card('Link invoice pelanggan', [h('p', { class: 'ce-muted' }, 'Pelanggan membuka invoice dan progress lewat link ini tanpa login.'), linkHost,
        h('div', { class: 'ce-actions' }, rotate, order.invoice ? button('Unduh Invoice', { icon: 'upload', onClick: (_event, target) => { void withBusy(target, () => downloadInvoice(order)); } }) : null)]),
      actionBar));
  }
}
