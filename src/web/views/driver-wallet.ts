import type { AppContext } from '../session.js';
import { ApiError, get, post, type PageInfo } from '../ui/api.js';
import { wasOpen } from '../ui/drafts.js';
import { badge, button, card, emptyState, errorState, field, formDialog, keyValues, skeleton, withBusy, type Tone } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { dateOnly, dateTime, rupiah } from '../ui/format.js';
import { icon } from '../ui/icons.js';
import { claimRow, claimsSection, type Claim } from './driver-claims.js';
import { refundRow, refundSection, type RefundRequest } from './driver-refund.js';
import { photoField } from './register.js';
import { pageSize } from '../ui/paging.js';

export type Wallet = {
  balance: number; blocked: boolean; business_date: string; bid_status: string;
  today: { completed_orders: number; omset: number; commission: number };
  close_preview: { dues: number; bpjstk: number; penalty: number; reward: number; net: number };
  targets: { min_orders: number | null; min_delivery_total: number | null; amount: number } | null;
  reward_levels: { id: string; name: string; min_orders: number; min_delivery_total: number; reward_percent: number }[];
  pending_deposits: { count: number; amount: number };
};
type Entry = { id: string; type: string; amount: number; balance_after: number; business_date: string; description: string; created_at: string };
type Deposit = { id: string; deposit_number: string; amount: number; status: 'PENDING_REVIEW' | 'APPROVED' | 'REJECTED'; note: string | null; review_note: string | null; submitted_at: string; reviewed_at: string | null };

export const ENTRY_LABEL: Record<string, string> = {
  ORDER_COMMISSION: 'Komisi order', DAILY_DUES: 'Iuran operasional', DAILY_PENALTY: 'Denda target', DAILY_BPJSTK: 'BPJS Ketenagakerjaan', DAILY_REWARD: 'Reward harian', WEEKLY_ABSENCE_PENALTY: 'Denda Bolos', DEPOSIT: 'Top-up saldo', ADJUSTMENT: 'Penyesuaian', BALANCE_REFUND: 'Refund saldo (resign)', COLLECTOR_FEE: 'Fee collector data outlet',
};
export const DEPOSIT_STATUS: Record<string, { label: string; tone: Tone }> = { PENDING_REVIEW: { label: 'Menunggu verifikasi', tone: 'warning' }, APPROVED: { label: 'Terverifikasi', tone: 'success' }, REJECTED: { label: 'Ditolak', tone: 'danger' } };

function closeRow(title: string, sub: string, value: string, label: string, tone: Tone): HTMLElement {
  return h('article', { class: 'ce-list-item ce-dw-row' },
    h('div', null, h('strong', null, title), h('small', null, sub)),
    h('div', { class: 'ce-dw-row-side' }, h('strong', { class: 'ce-money' }, value), h('span', { class: 'ce-badge ce-tone-' + tone }, label)));
}

export const signed = (value: number): string => (value > 0 ? '+' : value < 0 ? '−' : '') + rupiah(Math.abs(value));

/** One thin line per mutation (Owner decision, 4 Okt 2026: the three-line card felt too tall for a list that can
 * run long) — label and date on the left, the signed amount on the right. The description and running balance
 * that used to show here are still in the API response and in the detail dialog, just not on this summary line. */
export function entryRow(entry: Entry): HTMLElement {
  return h('div', { class: 'ce-ledger-line', title: entry.description + ' · Saldo ' + rupiah(entry.balance_after) },
    h('span', null, ENTRY_LABEL[entry.type] ?? entry.type, h('small', { class: 'ce-muted' }, ' · ' + dateOnly(entry.created_at))),
    h('strong', { class: entry.amount >= 0 ? 'ce-money-in' : 'ce-money-out' }, signed(entry.amount)));
}

function openTopUp(onDone: () => void): void {
  const amount = field({ name: 'amount', label: 'Nominal top-up (Rp)', type: 'number', required: true, inputmode: 'numeric', min: 10000, max: 50000000, hint: 'Minimal Rp 10.000. Transfer sesuai nominal lalu unggah bukti.' });
  const note = field({ name: 'note', label: 'Catatan (opsional)', maxlength: 300, placeholder: 'Mis. transfer BCA a.n. Anda', capitalize: true });
  const proof = photoField('proof', 'Bukti transfer', { required: true, hint: 'Foto atau tangkapan layar bukti transfer.' });
  const chipButtons = [50000, 100000, 200000, 500000].map((value) => button(rupiah(value), { onClick: () => {
    amount.input.value = String(value);
    amount.input.dispatchEvent(new Event('input', { bubbles: true }));
  } }));
  const chips = h('div', { class: 'ce-amount-chips', role: 'group', 'aria-label': 'Nominal top-up cepat' }, chipButtons);
  // The chip matching the typed amount stays purple, so the current choice is always visible (also after a restored draft).
  const paintChips = () => chipButtons.forEach((chip, index) => chip.setAttribute('aria-pressed', String(amount.input.value === String([50000, 100000, 200000, 500000][index]))));
  amount.input.addEventListener('input', paintChips);
  const qris = h('div', { class: 'ce-qris', hidden: true });
  void get<{ qris_url: string | null }>('public/branding', { anonymous: true }).then(({ data }) => {
    if (!data.qris_url) return;
    qris.hidden = false;
    mount(qris, h('strong', null, 'QRIS CAK ED DELIVERY'), h('img', { class: 'ce-qris-image', src: data.qris_url, alt: 'QRIS CAK ED DELIVERY' }),
      h('a', { class: 'ce-btn ce-btn-secondary', href: data.qris_url, download: 'QRIS-CAK-ED-DELIVERY.png' }, icon('download', { size: 18 }), 'Unduh QRIS'),
      h('small', { class: 'ce-hint' }, 'Scan atau unduh QRIS ini, bayar sesuai nominal, lalu unggah bukti transfer di bawah.'));
  }, () => undefined);
  const key = crypto.randomUUID();
  const dialog = formDialog({ draftKey: 'driver-topup',
    title: 'Top-up saldo', fields: [amount, proof, note], submitLabel: 'Kirim untuk diverifikasi', successMessage: 'Top-up terkirim. Saldo bertambah setelah Admin Keuangan memverifikasi.',
    intro: 'Saldo dipakai untuk komisi order dan potongan harian. Top-up dicatat setelah diverifikasi Admin Keuangan.',
    onSubmit: async () => {
      const value = Number(amount.value());
      if (!Number.isInteger(value) || value < 10000) throw new ApiError('Isi nominal minimal Rp 10.000.', 400, 'VALIDATION_ERROR', [{ field: 'amount', code: 'too_small' }]);
      if (!proof.value()) throw new ApiError('Bukti transfer wajib diunggah.', 400, 'VALIDATION_ERROR', [{ field: 'proof', code: 'invalid_type' }]);
      await post('driver/deposits', { amount: value, proof: proof.value(), ...(note.value() ? { note: note.value() } : {}) }, { idempotencyKey: key });
      onDone();
    },
  });
  const formNode = dialog.root.querySelector('.ce-form');
  formNode?.insertBefore(qris, amount.root.nextSibling);
  formNode?.insertBefore(chips, amount.root.nextSibling);
  paintChips();
}

export function renderDriverWallet(host: HTMLElement, _app: AppContext): void {
  let tab: 'ledger' | 'deposits' | 'claims' | 'refunds' = 'ledger';
  let cursor: string | null = null;
  const summary = h('div', { class: 'ce-stack' }, skeleton(4));
  const tabs = h('div', { class: 'ce-tabs', role: 'group', 'aria-label': 'Riwayat saldo' });
  const list = h('div', { class: 'ce-list' });
  const more = button('Muat berikutnya', { onClick: (_event, target) => { void withBusy(target, () => loadList(true)); } });
  more.hidden = true;

  const TAB_LABEL = { ledger: 'Mutasi', deposits: 'Top-up', claims: 'Klaim TF', refunds: 'Resign' } as const;
  const drawTabs = () => mount(tabs, (['ledger', 'deposits', 'claims', 'refunds'] as const).map((value) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(tab === value), onClick: () => { tab = value; drawTabs(); void loadList(false); } }, TAB_LABEL[value])));

  async function loadList(append: boolean): Promise<void> {
    if (!append) mount(list, skeleton(3));
    try {
      const query = '?limit=' + pageSize(15) + (append && cursor ? '&cursor=' + encodeURIComponent(cursor) : '');
      let page: PageInfo | null;
      if (tab === 'ledger') {
        const result = await get<Entry[]>('driver/wallet/ledger' + query);
        if (!append) mount(list);
        if (!result.data.length && !append) list.append(emptyState('wallet', 'Belum ada mutasi', 'Komisi order, potongan harian, dan top-up muncul di sini.'));
        for (const entry of result.data) list.append(entryRow(entry));
        page = result.page;
      } else if (tab === 'claims') {
        const result = await get<Claim[]>('driver/claims' + query);
        if (!append) mount(list);
        if (!result.data.length && !append) list.append(emptyState('file', 'Belum ada klaim', 'Klaim untuk order transfer yang sudah selesai tampil di sini.'));
        for (const claim of result.data) list.append(claimRow(claim));
        page = result.page;
      } else if (tab === 'refunds') {
        const result = await get<RefundRequest[]>('driver/refund-requests' + query);
        if (!append) mount(list);
        if (!result.data.length && !append) list.append(emptyState('wallet', 'Belum ada pengajuan', 'Pengajuan resign dan refund saldo tampil di sini.'));
        for (const request of result.data) list.append(refundRow(request));
        page = result.page;
      } else {
        const result = await get<Deposit[]>('driver/deposits' + query);
        if (!append) mount(list);
        if (!result.data.length && !append) list.append(emptyState('upload', 'Belum ada top-up', 'Ketuk “Top-up saldo” untuk menambah saldo.'));
        for (const deposit of result.data) {
          const status = DEPOSIT_STATUS[deposit.status]!;
          list.append(h('article', { class: 'ce-list-item' },
            h('div', null, h('strong', null, deposit.deposit_number), h('small', null, dateTime(deposit.submitted_at)), deposit.review_note ? h('small', null, 'Catatan: ' + deposit.review_note) : null, badge(status.label, status.tone)),
            h('strong', { class: 'ce-money' }, rupiah(deposit.amount))));
        }
        page = result.page;
      }
      cursor = page?.next_cursor ?? null;
      more.hidden = !page?.has_more || !cursor;
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Data tidak dapat dimuat.', () => { void loadList(false); })); }
  }

  async function loadSummary(): Promise<void> {
    try {
      const { data } = await get<Wallet>('driver/wallet');
      const preview = data.close_preview;
      const penaltyNote = data.targets && preview.penalty > 0
        ? 'Target ' + (data.targets.min_orders ?? 0) + ' order atau ' + rupiah(data.targets.min_delivery_total ?? 0) + ' belum tercapai — denda ' + rupiah(preview.penalty) + ' jika tidak tercapai hingga 23:59.'
        : null;
      mount(summary,
        h('section', { class: 'ce-hero ce-balance ce-dw-hero' },
          h('div', null, h('small', null, 'Saldo aktif'), h('strong', { class: 'ce-balance-value' }, rupiah(data.balance)),
            data.blocked ? badge('Saldo minim — top-up diperlukan', 'danger', 'alert') : data.balance <= 10_000 ? badge('Saldo hampir habis — segera top-up', 'warning', 'alert') : null),
          button('Top up', { icon: 'upload', onClick: () => openTopUp(() => { void loadSummary(); if (tab === 'deposits') void loadList(false); }) })),
        data.pending_deposits.count > 0 ? h('div', { class: 'ce-inline-notice', role: 'status' }, icon('bell', { size: 18 }), h('span', null, data.pending_deposits.count + ' top-up (' + rupiah(data.pending_deposits.amount) + ') menunggu verifikasi Admin Keuangan.')) : null,
        claimsSection(() => { if (tab === 'claims') void loadList(false); }),
        refundSection({ balance: data.balance }, () => { void loadSummary(); if (tab === 'refunds') void loadList(false); }),
        data.blocked ? h('div', { class: 'ce-inline-notice', role: 'alert' }, icon('alert', { size: 18 }), h('span', null, 'Saldo Rp7.000 atau kurang. Anda tidak dapat ON BID sampai top-up terverifikasi.')) : null,
        card('Hari ini', [
          h('div', { class: 'ce-two' }, h('div', { class: 'ce-stat' }, h('span', { class: 'ce-stat-label' }, 'Order selesai'), h('strong', { class: 'ce-stat-value' }, String(data.today.completed_orders))), h('div', { class: 'ce-stat' }, h('span', { class: 'ce-stat-label' }, 'Omset (ongkir + charge)'), h('strong', { class: 'ce-stat-value' }, rupiah(data.today.omset)))),
          keyValues([['Komisi hari ini', rupiah(data.today.commission)]]),
        ]),
        h('section', { class: 'ce-dw-close' },
          h('h2', { class: 'ce-dw-close-title' }, 'Reward dan penutupan hari'),
          h('div', { class: 'ce-hero ce-dw-hero' },
            h('div', null, h('small', null, 'Perkiraan perubahan saldo pukul 23:59 WIB'), h('strong', { class: 'ce-balance-value' }, signed(preview.net)))),
          h('p', { class: 'ce-muted' }, 'Hanya dipotong jika Anda ON BID hari ini. Angka ini berubah mengikuti order Anda.'),
          closeRow('Iuran operasional', 'Dipotong pukul 23:59', preview.dues ? '−' + rupiah(preview.dues) : '—', 'Iuran', 'neutral'),
          closeRow('BPJS Ketenagakerjaan', 'Per hari', preview.bpjstk ? '−' + rupiah(preview.bpjstk) : '—', 'BPJSTK', 'neutral'),
          closeRow('Denda target', preview.penalty ? 'Target belum tercapai' : 'Tidak ada', preview.penalty ? '−' + rupiah(preview.penalty) : rupiah(0), preview.penalty ? 'Denda' : 'Aman', preview.penalty ? 'danger' : 'success'),
          closeRow('Reward', 'Dari omset ongkir hari ini', preview.reward ? '+' + rupiah(preview.reward) : '—', 'Reward', 'info'),
          penaltyNote ? h('div', { class: 'ce-inline-notice' }, icon('alert', { size: 18 }), h('span', null, penaltyNote)) : null,
          data.reward_levels.length ? h('small', { class: 'ce-hint' }, 'Reward: ' + data.reward_levels.map((level) => level.name + ' ' + [level.min_orders ? level.min_orders + ' order' : '', level.min_delivery_total ? rupiah(level.min_delivery_total) : ''].filter(Boolean).join(' atau ') + ' → ' + level.reward_percent + '%').join(' · ')) : null));
    } catch (error) { mount(summary, errorState(error instanceof Error ? error.message : 'Saldo tidak dapat dimuat.', () => { void loadSummary(); })); }
  }

  mount(host, h('div', { class: 'ce-stack' }, h('h1', { class: 'ce-page-title' }, 'Saldo'), summary, tabs, list, more));
  drawTabs();
  void loadSummary();
  void loadList(false);
  // A top-up form that was still open when the page was reloaded or killed comes back with its typed values.
  if (wasOpen('driver-topup')) openTopUp(() => { void loadSummary(); if (tab === 'deposits') void loadList(false); });
}
