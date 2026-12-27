import type { AppContext } from '../session.js';
import { liveRefresh } from '../ui/realtime.js';
import { ApiError, get, post, type PageInfo } from '../ui/api.js';
import { getCached, storedNote } from '../ui/offline-cache.js';
import { wasOpen } from '../ui/drafts.js';
import { badge, button, card, emptyState, errorState, field, formDialog, keyValues, skeleton, toast, type Tone } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { celebrateNewReward, countUp } from '../ui/motion.js';
import { dateOnly, dateShort, dateTime, rupiah } from '../ui/format.js';
import { icon } from '../ui/icons.js';
import { kasbonEntry } from './kasbon.js';
import { claimRow, claimsSection, type Claim } from './driver-claims.js';
import { photoField } from './register.js';
import { pageSize } from '../ui/paging.js';
import { pageParam, pager } from '../ui/pager.js';

export type Wallet = {
  balance: number; blocked: boolean; min_on_bid_balance: number; business_date: string; bid_status: string;
  today: { completed_orders: number; omset: number; commission: number };
  close_preview: { dues: number; bpjstk: number; penalty: number; reward: number; net: number };
  targets: { min_orders: number | null; min_delivery_total: number | null; amount: number; rule_text?: string } | null;
  reward_levels: { id: string; name: string; min_orders: number; min_delivery_total: number; reward_percent: number }[];
  pending_deposits: { count: number; amount: number };
  off_rules: { absence: number; dues: number; bpjstk: number; charging_from: string | null };
};
type Entry = { id: string; type: string; amount: number; balance_after: number; business_date: string; description: string; created_at: string };
type Deposit = { id: string; deposit_number: string; amount: number; status: 'PENDING_REVIEW' | 'APPROVED' | 'REJECTED'; note: string | null; review_note: string | null; submitted_at: string; reviewed_at: string | null };

export const ENTRY_LABEL: Record<string, string> = {
  ORDER_COMMISSION: 'Komisi Order', DAILY_DUES: 'Iuran Operasional', DAILY_PENALTY: 'Denda Target', DAILY_BPJSTK: 'BPJS Ketenagakerjaan', DAILY_REWARD: 'Reward Harian', MONTHLY_REWARD: 'Hadiah Bulanan', WEEKLY_ABSENCE_PENALTY: 'Denda Bolos', DEPOSIT: 'Top-up Saldo', ADJUSTMENT: 'Penyesuaian', BALANCE_REFUND: 'Refund Saldo (Resign)', COLLECTOR_FEE: 'Fee Collector Data Outlet', PROMO_REIMBURSEMENT: 'Ganti Potongan Ongkir', KASBON_PAYMENT: 'Cicilan Kasbon', CASH_ADMIN_FEE: 'Biaya Admin Tarik/Setor',
};
export const DEPOSIT_STATUS: Record<string, { label: string; tone: Tone }> = { PENDING_REVIEW: { label: 'Menunggu Verifikasi', tone: 'warning' }, APPROVED: { label: 'Terverifikasi', tone: 'success' }, REJECTED: { label: 'Ditolak', tone: 'danger' } };

/** Owner, 2 Nov 2026: quick top-up amounts. */
const TOPUP_SUGGESTIONS = [20000, 50000, 75000, 100000, 200000, 300000];

function closeRow(title: string, sub: string, value: string, label: string, tone: Tone): HTMLElement {
  return h('article', { class: 'ce-list-item ce-dw-row' },
    h('div', null, h('strong', null, title), h('small', null, sub)),
    h('div', { class: 'ce-dw-row-side' }, h('strong', { class: 'ce-money' }, value), h('span', { class: 'ce-badge ce-tone-' + tone }, label)));
}

export const signed = (value: number): string => (value > 0 ? '+' : value < 0 ? '−' : '') + rupiah(Math.abs(value));

/** One thin line per mutation (Owner decision, 4 Okt 2026: the three-line card felt too tall for a list that can
 * run long) — label and date on the left, the signed amount on the right. The description and running balance
 * that used to show here are still in the API response and in the detail dialog, just not on this summary line. */
export function entryRow(entry: Entry, driverView = false): HTMLElement {
  return h('div', { class: 'ce-ledger-line', title: entry.description + ' · Saldo ' + rupiah(entry.balance_after) },
    h('span', null, (driverView && entry.type === 'ORDER_COMMISSION' ? 'Setoran Order' : ENTRY_LABEL[entry.type] ?? entry.type), h('small', { class: 'ce-muted' }, ' · ' + dateShort(entry.created_at))),
    h('strong', { class: entry.amount >= 0 ? 'ce-money-in' : 'ce-money-out' }, signed(entry.amount)));
}

function openTopUp(onDone: () => void): void {
  const amount = field({ name: 'amount', label: 'Nominal Top-up (Rp)', type: 'number', required: true, inputmode: 'numeric', min: 10000, max: 50000000, hint: 'Minimal Rp 10.000. Transfer Sesuai Nominal Lalu Unggah Bukti.' });
  const note = field({ name: 'note', label: 'Catatan (Opsional)', maxlength: 300, placeholder: 'Mis. Transfer BCA A.n. Anda', capitalize: true, quickMode: 'set', quick: ['Transfer BCA', 'Transfer BRI', 'Transfer Mandiri', 'Transfer DANA', 'Tunai Ke Admin'] });
  const proof = photoField('proof', 'Bukti Transfer', { required: true, hint: 'Foto Atau Tangkapan Layar Bukti Transfer.' });
  const chipButtons = TOPUP_SUGGESTIONS.map((value) => button(rupiah(value), { onClick: () => {
    amount.input.value = String(value);
    amount.input.dispatchEvent(new Event('input', { bubbles: true }));
  } }));
  const chips = h('div', { class: 'ce-amount-chips', role: 'group', 'aria-label': 'Nominal Top-up Cepat' }, chipButtons);
  // The chip matching the typed amount stays purple, so the current choice is always visible (also after a restored draft).
  const paintChips = () => chipButtons.forEach((chip, index) => chip.setAttribute('aria-pressed', String(amount.input.value === String(TOPUP_SUGGESTIONS[index]))));
  amount.input.addEventListener('input', paintChips);
  const qris = h('div', { class: 'ce-qris', hidden: true });
  void get<{ qris_url: string | null }>('public/branding', { anonymous: true }).then(({ data }) => {
    if (!data.qris_url) return;
    qris.hidden = false;
    mount(qris, h('strong', null, 'QRIS CAK ED DELIVERY'), h('img', { class: 'ce-qris-image', src: data.qris_url, alt: 'QRIS CAK ED DELIVERY' }),
      h('a', { class: 'ce-btn ce-btn-secondary', href: data.qris_url, download: 'QRIS-CAK-ED-DELIVERY.png' }, icon('download', { size: 18 }), 'Unduh QRIS'),
      h('small', { class: 'ce-hint ce-desc-hide' }, 'Scan Atau Unduh QRIS Ini, Bayar Sesuai Nominal, Lalu Unggah Bukti Transfer Di Bawah.'));
  }, () => undefined);
  const key = crypto.randomUUID();
  const dialog = formDialog({ draftKey: 'driver-topup',
    title: 'Top-up Saldo', fields: [amount, proof, note], submitLabel: 'Kirim Untuk Diverifikasi', successMessage: 'Top-up Terkirim. Saldo Bertambah Setelah Admin Keuangan Memverifikasi.',
    about: 'Saldo Dipakai Untuk Setoran Order Dan Potongan Harian. Top-up Dicatat Setelah Diverifikasi Admin Keuangan.',
    onSubmit: async () => {
      const value = Number(amount.value());
      if (!Number.isInteger(value) || value < 10000) throw new ApiError('Isi Nominal Minimal Rp 10.000.', 400, 'VALIDATION_ERROR', [{ field: 'amount', code: 'too_small' }]);
      if (!proof.value()) {
        proof.setError('Bukti Transfer Wajib Diunggah. Pilih Foto Bukti Transfer Dulu.');
        proof.input.scrollIntoView({ block: 'center' });
        throw new ApiError('Bukti Transfer Wajib Diunggah.', 400, 'VALIDATION_ERROR');
      }
      await post('driver/deposits', { amount: value, proof: proof.value(), ...(note.value() ? { note: note.value() } : {}) }, { idempotencyKey: key });
      onDone();
    },
  });
  const formNode = dialog.root.querySelector('.ce-form');
  formNode?.insertBefore(qris, amount.root.nextSibling);
  formNode?.insertBefore(chips, amount.root.nextSibling);
  paintChips();
}

/** Reward and day-closing preview, shown in the Simulasi tab (Owner, 27 Okt 2026). */
function closeSection(data: Wallet): HTMLElement {
  const preview = data.close_preview;
  const penaltyNote = data.targets && preview.penalty > 0
    ? 'Target Belum Tercapai — Denda ' + rupiah(preview.penalty) + ' Jika Tidak Tercapai Hingga 23:59. ' + (data.targets.rule_text ?? '')
    : null;
  return h('section', { class: 'ce-dw-close' },
    h('h2', { class: 'ce-dw-close-title' }, 'Reward Dan Penutupan Hari'),
    h('div', { class: 'ce-hero ce-dw-hero' },
      h('div', null, h('small', null, 'Perkiraan Perubahan Saldo Pukul 23:59 WIB'), h('strong', { class: 'ce-balance-value' }, signed(preview.net)))),
    h('p', { class: 'ce-muted ce-desc-hide' }, 'Hanya Dipotong Jika Anda ON BID Hari Ini. Angka Ini Berubah Mengikuti Order Anda.'),
    closeRow('Iuran Operasional', 'Dipotong Pukul 23:59', preview.dues ? '−' + rupiah(preview.dues) : '—', 'Iuran', 'neutral'),
    closeRow('BPJS Ketenagakerjaan', 'Per Hari', preview.bpjstk ? '−' + rupiah(preview.bpjstk) : '—', 'BPJSTK', 'neutral'),
    closeRow('Denda Target', preview.penalty ? 'Target Belum Tercapai' : 'Tidak Ada', preview.penalty ? '−' + rupiah(preview.penalty) : rupiah(0), preview.penalty ? 'Denda' : 'Aman', preview.penalty ? 'danger' : 'success'),
    closeRow('Reward', 'Dari Omset Ongkir Hari Ini', preview.reward ? '+' + rupiah(preview.reward) : '—', 'Reward', 'info'),
    penaltyNote ? h('div', { class: 'ce-inline-notice' }, icon('alert', { size: 18 }), h('span', null, penaltyNote)) : null,
    data.reward_levels.length ? h('small', { class: 'ce-hint ce-keep' }, 'Reward: ' + data.reward_levels.map((level) => level.name + ' ' + [level.min_orders ? level.min_orders + ' order' : '', level.min_delivery_total ? rupiah(level.min_delivery_total) : ''].filter(Boolean).join(' atau ') + ' → ' + level.reward_percent + '%').join(' · ')) : null);
}

/** Always-available explanation of the deductions (Owner, 12 Nov 2026), so every driver can check the rules and when OFF days start to count. */
function rulesCard(data: Wallet): HTMLElement {
  const rules = data.off_rules;
  const offFees = [rules.absence > 0 ? 'Denda Bolos ' + rupiah(rules.absence) : null, rules.dues > 0 ? 'Iuran Operasional ' + rupiah(rules.dues) : null, rules.bpjstk > 0 ? 'BPJS Ketenagakerjaan ' + rupiah(rules.bpjstk) : null].filter(Boolean).join(' + ');
  const status = rules.charging_from
    ? 'Potongan Hari OFF Penuh Berlaku Untuk Anda Mulai ' + dateOnly(rules.charging_from + 'T00:00:00+07:00') + '.'
    : 'Potongan Hari OFF Penuh Belum Berlaku Untuk Anda. Setelah Top-up Pertama Terverifikasi, Mulai Hari Berikutnya Anda Wajib ON BID.';
  return card('Aturan Potongan Saldo', [
    h('p', { class: 'ce-hint ce-keep' }, status),
    h('ul', { class: 'ce-list' },
      h('li', null, h('strong', null, 'Hari ON BID: '), 'Iuran Operasional' + (rules.bpjstk > 0 ? ', BPJS' : '') + ' Dan Denda Target Bila Target Belum Tercapai Sampai 23:59. ' + (data.targets?.rule_text ?? 'Order 6+: Bebas. Order 4-5: Bebas Bila Ongkir+Charge Minimal Rp50.000. Order 1-3: Bebas Bila Ongkir+Charge Minimal Rp150.000.')),
      h('li', null, h('strong', null, 'Hari OFF Penuh (Tidak ON BID Seharian): '), 'OFF Pertama Tiap Minggu (Senin-Minggu) Gratis. OFF Kedua Dan Seterusnya Per Hari: ' + (offFees || 'Tidak Ada Potongan') + '. Tanpa Denda Target.'),
      h('li', null, h('strong', null, 'Minggu Saja OFF: '), 'Bebas Jika Senin-Sabtu Anda ON BID Dan Ada Order Selesai; Jika Tidak, Hanya Denda Bolos.'),
      h('li', null, h('strong', null, 'OFF 7 Hari Berturut-turut: '), 'Setelah Hari Ke-7 Tidak Ada Potongan Lagi Sampai Ada Kepastian Resign Atau Aktif Kembali. Saldo Minus Menjadi Tunggakan Yang Wajib Dilunasi (Top-up) Sebelum Resign Atau Aktif Kembali.'),
      h('li', null, h('strong', null, 'Driver Baru: '), 'Potongan Hari OFF Tidak Berlaku Sebelum Top-up Saldo Pertama Terverifikasi.'),
      h('li', null, h('strong', null, 'Saldo Minimal ON BID: '), rupiah(data.min_on_bid_balance) + '. Di Bawah Itu Anda Tidak Bisa ON BID, Jadi Jaga Saldo Agar Tidak Terkena Potongan OFF.')),
  ], { collapsible: true, open: false });
}

export function renderDriverWallet(host: HTMLElement, _app: AppContext): void {
  let tab: 'ledger' | 'deposits' | 'claims' | 'simulation' = 'ledger';
  const summary = h('div', { class: 'ce-stack' }, skeleton(4));
  const tabs = h('div', { class: 'ce-tabs', role: 'group', 'aria-label': 'Riwayat Saldo' });
  const list = h('div', { class: 'ce-list' });
  const more = pager('driver-wallet:1', () => { void loadList(true); });

  const TAB_LABEL = { ledger: 'Mutasi', deposits: 'Top-up', claims: 'Klaim TF', simulation: 'Simulasi' } as const;
  const drawTabs = () => mount(tabs, (['ledger', 'deposits', 'claims', 'simulation'] as const).map((value) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(tab === value), onClick: () => { tab = value; drawTabs(); more.reset(); void loadList(false); } }, TAB_LABEL[value])));

  async function loadList(append: boolean, quiet = false): Promise<void> {
    if (!append && !quiet) mount(list, skeleton(3));
    try {
      const query = '?limit=' + pageSize(15) + pageParam(more.page());
      let page: PageInfo | null;
      if (tab === 'ledger') {
        const result = await getCached<Entry[]>('driver/wallet/ledger' + query);
        mount(list);
        if (!result.data.length) list.append(emptyState('wallet', 'Belum Ada Mutasi', 'Setoran Order, Potongan Harian, Dan Top-up Muncul Di Sini.'));
        for (const entry of result.data) list.append(entryRow(entry, true));
        // Newest reward entry not seen on this device yet: a small celebration (Owner, 12 Nov 2026).
        const newestReward = !append ? result.data.find((entry) => entry.type === 'DAILY_REWARD') : undefined;
        if (newestReward && celebrateNewReward(newestReward.id)) toast('Reward Diterima: ' + rupiah(newestReward.amount), 'success');
        page = result.page;
      } else if (tab === 'claims') {
        const result = await getCached<Claim[]>('driver/claims' + query);
        mount(list);
        if (!result.data.length) list.append(emptyState('file', 'Belum Ada Klaim', 'Klaim Untuk Order Transfer Yang Sudah Selesai Tampil Di Sini.'));
        for (const claim of result.data) list.append(claimRow(claim));
        page = result.page;
      } else if (tab === 'simulation') {
        // Owner, 27 Okt 2026: the reward and day-closing section lives in its own "Simulasi" tab (it replaced the Resign tab).
        mount(list, closeSection((await getCached<Wallet>('driver/wallet')).data));
        page = null;
      } else {
        const result = await getCached<Deposit[]>('driver/deposits' + query);
        mount(list);
        if (!result.data.length) list.append(emptyState('upload', 'Belum Ada Top-up', 'Ketuk “Top-up Saldo” Untuk Menambah Saldo.'));
        for (const deposit of result.data) {
          const status = DEPOSIT_STATUS[deposit.status]!;
          list.append(h('article', { class: 'ce-list-item' },
            h('div', null, h('strong', null, deposit.deposit_number), h('small', null, dateTime(deposit.submitted_at)), deposit.review_note ? h('small', null, 'Catatan: ' + deposit.review_note) : null, badge(status.label, status.tone)),
            h('strong', { class: 'ce-money' }, rupiah(deposit.amount))));
        }
        page = result.page;
      }
      more.set({ has_more: Boolean(page?.has_more), total: page?.total, limit: page?.limit ?? 20 });
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Data Tidak Dapat Dimuat.', () => { void loadList(false); })); }
  }

  async function loadSummary(): Promise<void> {
    try {
      const { data, fromCache } = await getCached<Wallet>('driver/wallet');
      mount(summary,
        storedNote(fromCache),
        h('section', { class: 'ce-hero ce-balance ce-dw-hero' },
          h('div', null, h('small', null, 'Saldo Aktif'), (() => { const value = h('strong', { class: 'ce-balance-value' }, rupiah(data.balance)); countUp(value, 'driver-balance', data.balance, rupiah); return value; })(),
            data.blocked ? badge('Saldo Minim — Top-up Diperlukan', 'danger', 'alert') : data.balance <= Math.max(10_000, data.min_on_bid_balance) ? badge('Saldo Hampir Habis — Segera Top-up', 'warning', 'alert') : null),
          button('Top Up', { icon: 'upload', onClick: () => openTopUp(() => { void loadSummary(); if (tab === 'deposits') void loadList(false); }) })),
        data.pending_deposits.count > 0 ? h('div', { class: 'ce-inline-notice', role: 'status' }, icon('bell', { size: 18 }), h('span', null, data.pending_deposits.count + ' Top-up (' + rupiah(data.pending_deposits.amount) + ') Menunggu Verifikasi Admin Keuangan.')) : null,
        claimsSection(() => { if (tab === 'claims') void loadList(false); }),
        kasbonEntry(() => { window.location.hash = '#/kasbon'; }),
        rulesCard(data),
        data.blocked ? h('div', { class: 'ce-inline-notice', role: 'alert' }, icon('alert', { size: 18 }), h('span', null, 'Saldo Di Bawah ' + rupiah(data.min_on_bid_balance) + '. Anda Tidak Dapat ON BID Sampai Top-up Terverifikasi.')) : null,
        card('Hari Ini', [
          h('div', { class: 'ce-two' }, h('div', { class: 'ce-stat' }, h('span', { class: 'ce-stat-label' }, 'Order Selesai'), h('strong', { class: 'ce-stat-value' }, String(data.today.completed_orders))), h('div', { class: 'ce-stat' }, h('span', { class: 'ce-stat-label' }, 'Omset'), h('strong', { class: 'ce-stat-value' }, rupiah(data.today.omset)))),
          keyValues([['Setoran Hari Ini', rupiah(data.today.commission)]]),
        ]));
    } catch (error) { mount(summary, errorState(error instanceof Error ? error.message : 'Saldo Tidak Dapat Dimuat.', () => { void loadSummary(); })); }
  }

  mount(host, h('div', { class: 'ce-stack' }, h('h1', { class: 'ce-page-title' }, 'Saldo'), summary, h('div', { class: 'ce-row' }, button('Klasemen Bulanan', { icon: 'chart', onClick: () => { window.location.hash = '#/klasemen'; } }), button('Hadiah Saya', { icon: 'star', onClick: () => { window.location.hash = '#/hadiah'; } })), tabs, list, more.root));
  drawTabs();
  void loadSummary();
  void loadList(false);
  // Balance, ledger and top-up status change the moment Finance verifies; the 10 s timer is the fallback while the stream is down.
  liveRefresh(host, ['wallet', 'finance'], () => Promise.all([loadSummary(), loadList(false, true)]), 10_000);
  // A top-up form that was still open when the page was reloaded or killed comes back with its typed values.
  if (wasOpen('driver-topup')) openTopUp(() => { void loadSummary(); if (tab === 'deposits') void loadList(false); });
}
