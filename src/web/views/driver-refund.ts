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
  SUBMITTED: { label: 'Menunggu Diproses', tone: 'warning' }, CANCELLED: { label: 'Dibatalkan', tone: 'neutral' },
  APPROVED: { label: 'Disetujui Dan Dibayar', tone: 'success' }, REJECTED: { label: 'Ditolak', tone: 'danger' },
};

export function refundRow(request: RefundRequest): HTMLElement {
  const status = REFUND_STATUS[request.status]!;
  return h('article', { class: 'ce-list-item' },
    h('div', null, h('strong', null, request.request_number), h('small', null, dateTime(request.submitted_at)),
      request.review_note ? h('small', null, 'Catatan: ' + request.review_note) : null, badge(status.label, status.tone),
      request.pay_proof_file_id ? h('div', { class: 'ce-doc-grid' }, authImage(request.pay_proof_file_id, 'Bukti Transfer ' + request.request_number)) : null),
    h('strong', { class: 'ce-money' }, rupiah(request.paid_amount ?? request.amount)));
}

function openSubmit(balance: number, onDone: () => void): void {
  const reason = field({ name: 'reason', label: 'Alasan Resign (Opsional)', multiline: true, maxlength: 300, capitalize: true, quick: ['Pindah Kerja', 'Fokus Keluarga', 'Pindah Kota', 'Kesehatan', 'Alasan Lain'] });
  const key = crypto.randomUUID();
  formDialog({
    title: 'Ajukan Resign Dan Refund Saldo', fields: [reason], submitLabel: 'Ajukan', successMessage: 'Pengajuan Terkirim. Admin Keuangan Akan Memverifikasi Dan Mentransfer Saldo Anda.',
    intro: 'Saldo Anda Saat Ini ' + rupiah(balance) + ' Akan Dicairkan Ke Rekening Anda Setelah Admin Keuangan Memverifikasi. Anda Otomatis OFF BID Dan Tidak Bisa Menerima Order Baru Selama Pengajuan Ini Diproses — Batalkan Kapan Saja Sebelum Diproses Kalau Berubah Pikiran.',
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
        mount(host, card('Pengajuan Resign & Refund Saldo', [
          h('p', { class: 'ce-muted ce-keep' }, 'Pengajuan ' + pending.request_number + ' Sedang Menunggu Admin Keuangan — Anda OFF BID Sampai Diproses Atau Dibatalkan.'),
          h('div', { class: 'ce-row-between' }, h('span', null, 'Nominal Diajukan'), h('strong', { class: 'ce-money' }, rupiah(pending.amount))),
          button('Batalkan Pengajuan', { variant: 'secondary', icon: 'cross', full: true, onClick: (_event, target) => {
            void (async () => {
              if (!(await confirmDialog('Batalkan Pengajuan', 'Pengajuan Resign Dan Refund Saldo Ini Dibatalkan. Anda Bisa ON BID Kembali Seperti Biasa.', 'Batalkan', true))) return;
              await withBusy(target, async () => {
                await post('driver/refund-requests/' + pending.id + '/cancel', {});
                toast('Pengajuan Dibatalkan.', 'success');
                await load();
                onChanged();
              });
            })();
          } }),
        ]));
        return;
      }
      if (wallet.balance <= 0) { mount(host); return; }
      mount(host, card('Mau Resign?', [
        h('p', { class: 'ce-muted ce-desc-hide' }, 'Ajukan Refund Saldo Anda Yang Masih Tersisa, Diverifikasi Admin Keuangan Sebelum Ditransfer.'),
        button('Ajukan Resign Dan Refund Saldo', { variant: 'secondary', icon: 'wallet', full: true, onClick: () => openSubmit(wallet.balance, () => { void load(); onChanged(); }) }),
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
      mount(root, refundSection({ balance: data.balance }, () => { void load(); }), h('h2', { class: 'ce-section-title' }, 'Riwayat Pengajuan'), history);
      const rows = await get<RefundRequest[]>('driver/refund-requests?limit=15');
      mount(history, rows.data.length ? rows.data.map(refundRow) : h('p', { class: 'ce-muted ce-keep' }, 'Belum Ada Pengajuan Resign Dan Refund Saldo.'));
    } catch (error) { mount(root, h('p', { class: 'ce-muted ce-keep' }, error instanceof Error ? error.message : 'Data Tidak Dapat Dimuat.')); }
  }
  void load();
  return root;
}
