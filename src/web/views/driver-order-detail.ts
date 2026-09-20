import type { AppContext } from '../session.js';
import { get, post } from '../ui/api.js';
import { badge, button, card, errorState, field, keyValues, openDialog, skeleton, toast, withBusy } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { authImage, compressImage } from '../ui/files.js';
import { dateTime, rupiah } from '../ui/format.js';
import { icon } from '../ui/icons.js';
import { readPosition, type Position } from './attendance-dialog.js';
import { NEXT_ACTION_LABEL, PAYMENT_LABEL, PAYMENT_STATUS_LABEL, STATUS_ICON, STATUS_LABEL, STEPS, statusTone } from './order-meta.js';
import { shareLinkRow } from './order-share.js';

type Detail = {
  id: string; order_code: string; status: string; state_version: number; next_progress: string | null; customer_name: string; customer_whatsapp: string;
  pickup: { address: string; region_name: string | null; notes: string | null }; destination: { address: string; region_name: string | null; notes: string | null };
  item_description: string | null; notes: string | null; payment_method: string; payment_status: string; delivery_fee: number; additional_charge: number; reward_discount: number; total_amount: number;
  commission_percent: number; commission_amount: number; cancellation_reason: string | null; cancellation_fee: number; invoice: { number: string; status: string } | null;
  lines: { kind: string; label: string; amount: number }[]; events: { id: string; to_status: string | null; event_type: string; occurred_at: string; metadata: { note?: string | null; reason_code?: string | null; fee_amount?: number } }[];
  payment: { proof_file_id: string | null; claim_status: string } | null;
};
type Reason = { code: string; label: string; fee_percent: number };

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

  function openProgress(order: Detail, next: string): void {
    const wantsPhoto = next === 'PICKED_UP' || next === 'COMPLETED';
    const note = field({ name: 'note', label: 'Catatan (opsional)', multiline: true, maxlength: 500 });
    let photo = '';
    const picker = h('input', { type: 'file', accept: 'image/jpeg,image/png', id: 'evidence-input' });
    const preview = h('img', { class: 'ce-photo-preview', alt: 'Pratinjau foto', hidden: true });
    picker.addEventListener('change', () => {
      const file = picker.files?.[0]; photo = ''; preview.hidden = true;
      if (!file) return;
      void compressImage(file, 1280, 420_000).then((dataUrl) => { photo = dataUrl; preview.src = dataUrl; preview.hidden = false; }, (error: unknown) => { picker.value = ''; toast(error instanceof Error ? error.message : 'Foto tidak dapat diproses.', 'error'); });
    });
    const confirm = button(NEXT_ACTION_LABEL[next] ?? 'Lanjutkan', { variant: 'primary', icon: 'check', full: true });
    const dialog = openDialog({
      title: NEXT_ACTION_LABEL[next] ?? 'Lanjutkan progress', variant: 'sheet',
      body: [
        h('p', { class: 'ce-muted' }, next === 'COMPLETED' ? 'Pastikan pesanan sudah diterima pelanggan dan pembayaran sudah sesuai.' : 'Progress diubah manual oleh Anda. GPS hanya menjadi data pendukung.'),
        note.root,
        wantsPhoto ? h('div', { class: 'ce-field' }, h('label', { for: 'evidence-input' }, next === 'PICKED_UP' ? 'Foto pickup (opsional)' : 'Foto serah terima (opsional)'), picker, preview) : null,
      ],
      footer: confirm,
    });
    confirm.addEventListener('click', () => {
      void withBusy(confirm, async () => {
        const position = await tryPosition();
        await post('driver/orders/' + order.id + '/progress', {
          progress_type: next, expected_version: order.state_version, ...(note.value() ? { note: note.value() } : {}),
          ...(position ? { latitude: position.latitude, longitude: position.longitude, accuracy_m: position.accuracy_m } : {}), ...(photo ? { evidence_photo: photo } : {}),
        }, { idempotent: true, timeoutMs: 45_000 });
        toast(next === 'COMPLETED' ? 'Pesanan selesai. Invoice difinalisasi.' : 'Progress diperbarui.', 'success');
        dialog.close();
        await load();
      });
    });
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
        h('div', null, h('strong', null, STATUS_LABEL[step] ?? step), event ? h('small', null, dateTime(event.occurred_at) + (event.metadata.note ? ' · ' + event.metadata.note : '')) : null));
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
      next ? button(NEXT_ACTION_LABEL[next] ?? 'Lanjutkan', { variant: 'primary', large: true, full: true, icon: 'progress', onClick: () => openProgress(order, next) }) : null,
      button('Batalkan order', { variant: 'ghost', icon: 'cross', onClick: () => openCancel(order) }));

    mount(host, h('div', { class: 'ce-stack ce-has-sticky' },
      h('div', { class: 'ce-row-between' }, button('Kembali', { variant: 'ghost', icon: 'chevron', onClick: () => navigate('/riwayat') }), badge(STATUS_LABEL[order.status] ?? order.status, statusTone(order.status), STATUS_ICON[order.status] ?? 'package')),
      h('h1', { class: 'ce-page-title' }, order.order_code),
      order.status === 'CANCELLED' ? card('Dibatalkan', keyValues([['Alasan', reasons.find((item) => item.code === order.cancellation_reason)?.label ?? order.cancellation_reason ?? '—'], ['Biaya pembatalan', rupiah(order.cancellation_fee)]])) : null,
      card('Progress', stepper(order)),
      card('Pelanggan', [
        keyValues([['Nama', order.customer_name], ['WhatsApp', order.customer_whatsapp]]),
        h('div', { class: 'ce-actions' }, h('a', { class: 'ce-btn ce-btn-secondary', href: 'tel:' + order.customer_whatsapp }, icon('phone', { size: 18 }), 'Telepon'),
          h('a', { class: 'ce-btn ce-btn-secondary', href: 'https://wa.me/' + order.customer_whatsapp.replace(/[^0-9]/g, ''), target: '_blank', rel: 'noopener noreferrer' }, icon('phone', { size: 18 }), 'WhatsApp'))]),
      card('Alamat', keyValues([['Jemput', order.pickup.address + (order.pickup.region_name ? ' (' + order.pickup.region_name + ')' : '')], ['Tujuan', order.destination.address + (order.destination.region_name ? ' (' + order.destination.region_name + ')' : '')], ['Barang', order.item_description ?? '—'], ['Catatan', order.notes ?? '—']])),
      card('Tagihan pelanggan', [
        keyValues([...order.lines.map((line) => [line.label, rupiah(line.amount)] as const), ...(order.reward_discount > 0 ? [['Diskon reward', '- ' + rupiah(order.reward_discount)] as const] : []), ['Total', rupiah(order.status === 'CANCELLED' ? order.cancellation_fee : order.total_amount)]]),
        h('small', { class: 'ce-hint' }, 'Komisi Anda ' + order.commission_percent + '% dari ongkos kirim = ' + rupiah(order.commission_amount) + '.'),
      ]),
      card('Pembayaran', [
        keyValues([['Metode', PAYMENT_LABEL[order.payment_method] ?? order.payment_method], ['Status', PAYMENT_STATUS_LABEL[order.payment_status] ?? order.payment_status], ['Invoice', order.invoice ? order.invoice.number + ' (' + order.invoice.status + ')' : '—']]),
        order.payment?.proof_file_id ? authImage(order.payment.proof_file_id, 'Bukti transfer') : null,
      ]),
      card('Link invoice pelanggan', [h('p', { class: 'ce-muted' }, 'Pelanggan membuka invoice dan progress lewat link ini tanpa login.'), linkHost, rotate]),
      actionBar));
  }
}
