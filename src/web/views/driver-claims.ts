import { get, post } from '../ui/api.js';
import { badge, button, card, confirmDialog, toast, withBusy, type Tone } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { authImage } from '../ui/files.js';
import { dateTime, rupiah } from '../ui/format.js';

type Eligible = { items: { order_id: string; order_code: string; customer_name: string; completed_at: string | null; amount: number }[]; total_amount: number };
export type Claim = { id: string; claim_number: string; status: 'SUBMITTED' | 'PAID_OUT' | 'REJECTED'; total_amount: number; items: { order_id: string; order_code: string; amount: number }[]; submitted_at: string; reviewed_at: string | null; review_note: string | null; pay_proof_file_id: string | null };

export const CLAIM_STATUS: Record<string, { label: string; tone: Tone }> = { SUBMITTED: { label: 'Menunggu Pembayaran', tone: 'warning' }, PAID_OUT: { label: 'Sudah Dibayar', tone: 'success' }, REJECTED: { label: 'Ditolak', tone: 'danger' } };

export function claimRow(claim: Claim): HTMLElement {
  const status = CLAIM_STATUS[claim.status]!;
  return h('article', { class: 'ce-list-item' },
    h('div', null, h('strong', null, claim.claim_number), h('small', null, claim.items.length + ' Order · ' + dateTime(claim.submitted_at)), claim.review_note ? h('small', null, 'Catatan: ' + claim.review_note) : null, badge(status.label, status.tone),
      claim.pay_proof_file_id ? h('div', { class: 'ce-doc-grid' }, authImage(claim.pay_proof_file_id, 'Bukti Pembayaran ' + claim.claim_number)) : null),
    h('strong', { class: 'ce-money' }, rupiah(claim.total_amount)));
}

/**
 * Transfer orders: the customer paid Cak Ed, so the driver claims the payout here and Finance transfers it.
 * Renders nothing when there is nothing to claim.
 */
export function claimsSection(onChanged: () => void): HTMLElement {
  const host = h('div', { class: 'ce-stack ce-dw-slot' });
  const key = { value: crypto.randomUUID() };

  async function load(): Promise<void> {
    try {
      const { data } = await get<Eligible>('driver/claims/eligible');
      if (!data.items.length) { mount(host); return; }
      const selected = new Set(data.items.map((item) => item.order_id));
      const total = h('strong', { class: 'ce-money' }, rupiah(data.total_amount));
      const submit = button('Ajukan Klaim', { variant: 'primary', icon: 'check', full: true, onClick: (_event, target) => {
        void (async () => {
          const amount = data.items.filter((item) => selected.has(item.order_id)).reduce((sum, item) => sum + item.amount, 0);
          if (!(await confirmDialog('Ajukan Klaim Transfer', selected.size + ' Order Senilai ' + rupiah(amount) + ' Akan Dibayarkan Admin Keuangan Ke Rekening Anda.', 'Ajukan'))) return;
          await withBusy(target, async () => {
            await post('driver/claims', { order_ids: [...selected] }, { idempotencyKey: key.value });
            key.value = crypto.randomUUID();
            toast('Klaim Terkirim. Admin Keuangan Akan Memproses Pembayaran.', 'success');
            await load();
            onChanged();
          });
        })();
      } });
      const refresh = () => { const amount = data.items.filter((item) => selected.has(item.order_id)).reduce((sum, item) => sum + item.amount, 0); total.textContent = rupiah(amount); submit.disabled = selected.size === 0; };
      mount(host, card('Klaim Order Transfer', [
        h('p', { class: 'ce-muted ce-desc-hide' }, 'Pelanggan Membayar Ke Rekening Cak Ed. Ajukan Klaim Agar Ongkir Dan Biaya Yang Anda Kerjakan Dibayarkan Ke Rekening Anda.'),
        h('div', { class: 'ce-list' }, data.items.map((item) => {
          const box = h('input', { type: 'checkbox', checked: true, id: 'claim-' + item.order_id });
          box.addEventListener('change', () => { if (box.checked) selected.add(item.order_id); else selected.delete(item.order_id); refresh(); });
          return h('label', { class: 'ce-list-item ce-check', for: 'claim-' + item.order_id }, box, h('div', null, h('strong', null, item.order_code), h('small', null, item.customer_name + ' · ' + dateTime(item.completed_at))), h('strong', { class: 'ce-money' }, rupiah(item.amount)));
        })),
        h('div', { class: 'ce-row-between' }, h('span', null, 'Total Klaim'), total), submit,
      ]));
    } catch { mount(host); }
  }
  void load();
  return host;
}
