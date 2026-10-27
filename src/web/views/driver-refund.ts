import { get, post } from '../ui/api.js';
import { badge, button, card, confirmDialog, field, formDialog, toast, withBusy, type Tone } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { authImage } from '../ui/files.js';
import { dateTime, rupiah } from '../ui/format.js';

export type RefundRequest = {
  id: string; request_number: string; status: 'SUBMITTED' | 'CANCELLED' | 'APPROVED' | 'REJECTED'; amount: number; reason: string | null;
  submitted_at: string; cancelled_at: string | null; reviewed_at: string | null; review_note: string | null; pay_proof_file_id: string | null; paid_amount: number | null;
};

export const REFUND_STATUS: Record<string, { label: string; tone: Tone }> = {
  SUBMITTED: { label: 'Menunggu diproses', tone: 'warning' }, CANCELLED: { label: 'Dibatalkan', tone: 'neutral' },
  APPROVED: { label: 'Disetujui dan dibayar', tone: 'success' }, REJECTED: { label: 'Ditolak', tone: 'danger' },
};

export function refundRow(request: RefundRequest): HTMLElement {
  const status = REFUND_STATUS[request.status]!;
  return h('article', { class: 'ce-list-item' },
    h('div', null, h('strong', null, request.request_number), h('small', null, dateTime(request.submitted_at)),
      request.review_note ? h('small', null, 'Catatan: ' + request.review_note) : null, badge(status.label, status.tone),
      request.pay_proof_file_id ? h('div', { class: 'ce-doc-grid' }, authImage(request.pay_proof_file_id, 'Bukti transfer ' + request.request_number)) : null),
    h('strong', { class: 'ce-money' }, rupiah(request.paid_amount ?? request.amount)));
}

function openSubmit(balance: number, onDone: () => void): void {
  const reason = field({ name: 'reason', label: 'Alasan resign (opsional)', multiline: true, maxlength: 300, capitalize: true });
  const key = crypto.randomUUID();
  formDialog({
    title: 'Ajukan resign dan refund saldo', fields: [reason], submitLabel: 'Ajukan', successMessage: 'Pengajuan terkirim. Admin Keuangan akan memverifikasi dan mentransfer saldo Anda.',
    intro: 'Saldo Anda saat ini ' + rupiah(balance) + ' akan dicairkan ke rekening Anda setelah Admin Keuangan memverifikasi. Anda otomatis OFF BID dan tidak bisa menerima order baru selama pengajuan ini diproses — batalkan kapan saja sebelum diproses kalau berubah pikiran.',
    onSubmit: async () => { await post('driver/refund-requests', reason.value() ? { reason: reason.value() } : {}, { idempotencyKey: key }); onDone(); },
  });
}

/** Resign + refund saldo: hidden entirely when there is nothing to refund (balance <= 0, Owner decision 12 Okt 2026). */
export function refundSection(wallet: { balance: number }, onChanged: () => void): HTMLElement {
  const host = h('div', { class: 'ce-stack' });

  async function load(): Promise<void> {
    try {
      const { data } = await get<RefundRequest[]>('driver/refund-requests?limit=5');
      const pending = data.find((row) => row.status === 'SUBMITTED');
      if (pending) {
        mount(host, card('Pengajuan resign & refund saldo', [
          h('p', { class: 'ce-muted' }, 'Pengajuan ' + pending.request_number + ' sedang menunggu Admin Keuangan — Anda OFF BID sampai diproses atau dibatalkan.'),
          h('div', { class: 'ce-row-between' }, h('span', null, 'Nominal diajukan'), h('strong', { class: 'ce-money' }, rupiah(pending.amount))),
          button('Batalkan pengajuan', { variant: 'secondary', icon: 'cross', full: true, onClick: (_event, target) => {
            void (async () => {
              if (!(await confirmDialog('Batalkan pengajuan', 'Pengajuan resign dan refund saldo ini dibatalkan. Anda bisa ON BID kembali seperti biasa.', 'Batalkan', true))) return;
              await withBusy(target, async () => {
                await post('driver/refund-requests/' + pending.id + '/cancel', {});
                toast('Pengajuan dibatalkan.', 'success');
                await load();
                onChanged();
              });
            })();
          } }),
        ]));
        return;
      }
      if (wallet.balance <= 0) { mount(host); return; }
      mount(host, card('Mau resign?', [
        h('p', { class: 'ce-muted' }, 'Ajukan refund saldo Anda yang masih tersisa, diverifikasi Admin Keuangan sebelum ditransfer.'),
        button('Ajukan resign dan refund saldo', { variant: 'secondary', icon: 'wallet', full: true, onClick: () => openSubmit(wallet.balance, () => { void load(); onChanged(); }) }),
      ]));
    } catch { mount(host); }
  }
  void load();
  return host;
}

/** Resign and refund, opened from Profil > Pengaturan (Owner, 27 Okt 2026): the request card plus the history of earlier requests. */
export function resignPanel(): HTMLElement {
  const root = h('div', { class: 'ce-stack' }, h('div', { class: 'ce-skeleton-line' }));
  const history = h('div', { class: 'ce-list' });
  async function load(): Promise<void> {
    try {
      const { data } = await get<{ balance: number }>('driver/wallet');
      mount(root, refundSection({ balance: data.balance }, () => { void load(); }), h('h2', { class: 'ce-section-title' }, 'Riwayat pengajuan'), history);
      const rows = await get<RefundRequest[]>('driver/refund-requests?limit=15');
      mount(history, rows.data.length ? rows.data.map(refundRow) : h('p', { class: 'ce-muted' }, 'Belum ada pengajuan resign dan refund saldo.'));
    } catch (error) { mount(root, h('p', { class: 'ce-muted' }, error instanceof Error ? error.message : 'Data tidak dapat dimuat.')); }
  }
  void load();
  return root;
}
