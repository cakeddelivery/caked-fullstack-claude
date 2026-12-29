import type { AppContext } from '../session.js';
import { liveRefresh } from '../ui/realtime.js';
import { ApiError, get, post, type PageInfo } from '../ui/api.js';
import { getCached, storedNote } from '../ui/offline-cache.js';
import { wasOpen } from '../ui/drafts.js';
import { badge, button, card, emptyState, errorState, field, formDialog, keyValues, openDialog, skeleton, toast, type Tone } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { celebrateNewReward, countUp } from '../ui/motion.js';
import { dateOnly, dateShort, dateTime, rupiah } from '../ui/format.js';
import { icon } from '../ui/icons.js';
import { kasbonEntry } from './kasbon.js';
import { claimRow, claimsSection, type Claim } from './driver-claims.js';
import { photoField } from './register.js';
import { compressImage } from '../ui/files.js';
import { prepareOcr, readTransferLines } from '../ui/nota-ocr.js';
import { proofCheckOf, readTransferAmount } from '../../shared/transfer-amount.js';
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
type Deposit = { id: string; deposit_number: string; amount: number; requested_amount: number | null; status: 'PENDING_REVIEW' | 'APPROVED' | 'REJECTED'; note: string | null; review_note: string | null; submitted_at: string; reviewed_at: string | null };

export const ENTRY_LABEL: Record<string, string> = {
  ORDER_COMMISSION: 'Komisi Order', DAILY_DUES: 'Iuran Operasional', DAILY_PENALTY: 'Denda Target', DAILY_BPJSTK: 'BPJS Ketenagakerjaan', DAILY_REWARD: 'Reward Harian', MONTHLY_REWARD: 'Hadiah Bulanan', WEEKLY_ABSENCE_PENALTY: 'Denda Bolos', DEPOSIT: 'Top-up Saldo', ADJUSTMENT: 'Penyesuaian', BALANCE_REFUND: 'Refund Saldo (Resign)', COLLECTOR_FEE: 'Fee Collector Data Outlet', PROMO_REIMBURSEMENT: 'Ganti Potongan Ongkir', KASBON_PAYMENT: 'Cicilan Kasbon', CASH_ADMIN_FEE: 'Biaya Admin Tarik/Setor',
};
export const DEPOSIT_STATUS: Record<string, { label: string; tone: Tone }> = { PENDING_REVIEW: { label: 'Menunggu Verifikasi', tone: 'warning' }, APPROVED: { label: 'Terverifikasi', tone: 'success' }, REJECTED: { label: 'Ditolak', tone: 'danger' } };

/** Quick top-up amounts, up to Rp100.000 (Cak Ed, 29 Des 2026). */
const TOPUP_SUGGESTIONS = [20000, 50000, 75000, 100000];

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

type TopupCode = { amount: number; unique_code: number; total_amount: number; expires_at: string };

/** "50000" → "50.000" while typing, with the caret kept behind the same digit. */
function groupThousands(input: HTMLInputElement): void {
  const digits = input.value.replace(/\D/g, '').replace(/^0+/, '').slice(0, 8);
  const shown = digits ? Number(digits).toLocaleString('id-ID') : '';
  if (shown === input.value) return;
  const behind = input.value.slice(input.selectionStart ?? input.value.length).replace(/\D/g, '').length;
  input.value = shown;
  if (document.activeElement !== input) return;
  let caret = shown.length;
  for (let left = behind; left > 0 && caret > 0; caret -= 1) if (/\d/.test(shown[caret - 1]!)) left -= 1;
  input.setSelectionRange(caret, caret);
}

/** How long the driver waits for the reading before being allowed to send without it. */
const OCR_WAIT_MS = 12_000;

function openQris(url: string): void {
  openDialog({ title: 'QRIS CAK ED DELIVERY', guard: false, body: h('div', { class: 'ce-qris' },
    h('img', { class: 'ce-qris-image', src: url, alt: 'QRIS CAK ED DELIVERY' }),
    h('a', { class: 'ce-btn ce-btn-secondary', href: url, download: 'QRIS-CAK-ED-DELIVERY.png' }, icon('download', { size: 18 }), 'Unduh QRIS')) });
}

/**
 * Popup Top-up Saldo (Cak Ed, 29 Des 2026): hampir setinggi layar dan muat tanpa digeser. Nominal yang dibayar memakai kode unik 1-499
 * (finance/topup-code.ts); kode itu ikut menjadi saldo, dan tetap sama selama 24 jam walau popup ditutup untuk membuka aplikasi bank.
 */
function openTopUp(onDone: () => void): void {
  const amount = field({ name: 'amount', label: 'Nominal Top-up', required: true, inputmode: 'numeric', autocomplete: 'off' });
  const amountInput = amount.input as HTMLInputElement;
  const box = h('div', { class: 'ce-topup-amount' }, h('span', { 'aria-hidden': 'true' }, 'Rp.'));
  amountInput.replaceWith(box);
  box.append(amountInput);
  // Set once the dialog exists; a restored draft already fires `input` while the dialog is being built.
  let submit: HTMLButtonElement | null = null;
  prepareOcr();
  const typed = (): number => Number(amountInput.value.replace(/\D/g, ''));

  const chipButtons = TOPUP_SUGGESTIONS.map((value) => button(rupiah(value), { onClick: () => { amountInput.value = String(value); amountInput.dispatchEvent(new Event('input', { bubbles: true })); } }));
  const chips = h('div', { class: 'ce-amount-chips ce-topup-chips', role: 'group', 'aria-label': 'Nominal Top-up Cepat' }, chipButtons);

  // The amount to pay and its copy action are one tappable box, so it is clear what gets copied.
  let code: TopupCode | null = null;
  const total = h('strong');
  const copyLabel = h('span', { class: 'ce-topup-copy-act' });
  const copyBox = h('button', { type: 'button', class: 'ce-topup-copy' }, total, copyLabel) as HTMLButtonElement;
  const explain = h('p');
  const pay = h('div', { class: 'ce-topup-pay', 'aria-live': 'polite' }, h('small', null, 'Bayar Tepat Sebesar'), copyBox, explain);
  let copiedTimer = 0;
  const paintCopy = (copied: boolean): void => { copyBox.classList.toggle('is-copied', copied); mount(copyLabel, icon(copied ? 'check' : 'copy', { size: 18 }), copied ? 'Tersalin' : 'Salin'); };
  const paintPay = (state: 'empty' | 'loading' | 'ready' | 'failed'): void => {
    window.clearTimeout(copiedTimer);
    copyBox.disabled = state !== 'ready';
    paintCopy(false);
    if (state === 'ready' && code) {
      const shown = rupiah(code.total_amount);
      // The last three digits are the code only for whole thousands; Rp 75.123 + 115 = Rp 75.238 (Cak Ed, 30 Des 2026).
      const round = code.amount % 1000 === 0;
      if (round) mount(total, shown.slice(0, -3), h('mark', null, shown.slice(-3)));
      else mount(total, shown);
      copyBox.setAttribute('aria-label', 'Salin ' + shown);
      explain.textContent = (round ? shown.slice(-3) + ' = Kode Unik' : rupiah(code.amount) + ' + Kode Unik ' + code.unique_code) + ', Bukan Biaya Admin. Saldo Anda Bertambah Penuh ' + shown + '.';
      return;
    }
    mount(total, 'Rp —');
    copyBox.setAttribute('aria-label', 'Salin Nominal');
    if (state === 'failed') mount(explain, 'Kode Unik Belum Bisa Dimuat. ', h('button', { type: 'button', class: 'ce-topup-link', onClick: () => { void loadCode(); } }, 'Coba Lagi'));
    else explain.textContent = state === 'loading' ? 'Menyiapkan Kode Unik…' : 'Pilih Nominal Dulu, Minimal Rp 10.000. Kode Unik Ditambahkan Otomatis Dan Ikut Jadi Saldo Anda.';
  };
  copyBox.addEventListener('click', () => {
    if (!code) return;
    const digits = String(code.total_amount);
    void navigator.clipboard.writeText(digits).then(() => { paintCopy(true); copiedTimer = window.setTimeout(() => paintCopy(false), 2500); }, () => toast('Tidak Bisa Menyalin. Ketik ' + digits + ' Di Aplikasi Pembayaran.', 'info'));
  });

  let asked = 0;
  async function loadCode(): Promise<void> {
    const value = typed();
    const turn = ++asked;
    code = null;
    if (value < 10000 || value > 50000000) { paintPay('empty'); refresh(); return; }
    paintPay('loading'); refresh();
    try {
      const { data } = await post<TopupCode>('driver/deposits/code', { amount: value });
      if (turn !== asked) return;
      code = data; paintPay('ready');
    } catch (error) {
      if (turn !== asked) return;
      paintPay('failed');
      amount.setError(error instanceof ApiError && error.code === 'TOPUP_CODE_UNAVAILABLE' ? error.message : null);
    }
    refresh();
  }
  let typing = 0;
  amountInput.addEventListener('input', () => {
    groupThousands(amountInput);
    const value = typed();
    // The chip matching the typed amount stays purple, so the current choice is always visible (also after a restored draft).
    chipButtons.forEach((chip, index) => chip.setAttribute('aria-pressed', String(value === TOPUP_SUGGESTIONS[index])));
    if (code?.amount === value) return;
    window.clearTimeout(typing);
    asked += 1; code = null; agree.checked = false; amount.setError(null); paintPay(value >= 10000 ? 'loading' : 'empty'); refresh();
    // Wait for the last digit, so typing 100.000 does not reserve a code for 10.000 on the way.
    typing = window.setTimeout(() => { void loadCode(); }, 500);
  });

  // The phone reads the amount on the proof (Cak Ed, 29 Des 2026). It only helps: a wrong or failed reading never stops the driver, who then
  // states that the amount is right, and the admin sees "Perlu Dicek".
  let lines: string[] | null = null;
  let reading = 0;
  const proof = photoField('proof', 'Bukti Transfer', { required: true, onChange: () => { void readProof(); } });
  async function readProof(): Promise<void> {
    const turn = ++reading;
    lines = null; agree.checked = false;
    refresh();
    const file = (proof.input as HTMLInputElement).files?.[0];
    if (!proof.value() || !file) return;
    // The upload is made small for mobile data; reading uses a sharper copy that stays on the phone.
    const sharp = await compressImage(file, 2200, 4_000_000).catch(() => proof.value());
    const show = (found: string[]): void => { if (turn === reading) { lines = found; refresh(); } };
    // On a slow connection the first download of the reader takes long: the driver may then send with the statement, and a late reading
    // still turns the hint green.
    const waiting = window.setTimeout(() => show([]), OCR_WAIT_MS);
    const found = await readTransferLines(sharp, (texts) => code !== null && readTransferAmount(texts, code.total_amount).amount === code.total_amount);
    window.clearTimeout(waiting);
    show(found);
  }
  const agree = h('input', { type: 'checkbox' }) as HTMLInputElement;
  agree.addEventListener('change', () => refresh());
  const agreeText = h('span');
  const agreeRow = h('label', { class: 'ce-topup-agree', hidden: true }, agree, agreeText);
  const hint = h('div', { class: 'ce-topup-hint', role: 'status', hidden: true });
  const paintHint = (tone: 'wait' | 'ok' | 'warn', title: string, text: string): void => {
    hint.className = 'ce-topup-hint is-' + tone;
    mount(hint, icon(tone === 'ok' ? 'check' : tone === 'warn' ? 'alert' : 'history', { size: 18 }), h('div', null, h('strong', null, title), h('span', null, text)));
  };
  /** Whether the proof lets the request go: it matches, or the driver stated that the amount is right. */
  function checkProof(): boolean {
    hint.hidden = !proof.value();
    agreeRow.hidden = true;
    if (!proof.value() || !code) { hint.hidden = true; return false; }
    if (lines === null) { paintHint('wait', 'Membaca Nominal…', 'Sebentar Ya, Bukti Sedang Dicocokkan.'); return false; }
    const { amount: found } = readTransferAmount(lines, code.total_amount);
    const check = proofCheckOf(found, code.total_amount);
    if (check === 'MATCH') { paintHint('ok', 'Nominal Cocok: ' + rupiah(code.total_amount), 'Biaya Admin Tidak Dihitung. Silakan Kirim.'); return true; }
    if (check === 'DIFFERENT') paintHint('warn', 'Terbaca ' + rupiah(found!) + ', Berbeda', 'Ganti Foto Bila Salah Pilih.');
    else paintHint('warn', 'Nominal Belum Terbaca', 'Coba Foto Lebih Jelas, Atau Centang Ini.');
    agreeText.textContent = 'Sudah Bayar ' + rupiah(code.total_amount) + ', Mohon Dicek Admin.';
    agreeRow.hidden = false;
    return agree.checked;
  }
  const tile = h('label', { class: 'ce-topup-upload', for: 'f-proof' });
  const paintTile = (): void => {
    const chosen = proof.value() !== '';
    tile.classList.toggle('is-small', chosen);
    if (chosen) mount(tile, 'Ganti Foto');
    else mount(tile, icon('camera', { size: 28 }), h('strong', null, 'Unggah Bukti'), h('small', null, 'Galeri Atau Kamera'));
  };
  proof.root.querySelector('.ce-photo-preview')!.after(tile);
  proof.root.classList.add('ce-topup-proof');
  const thumb = h('button', { type: 'button', class: 'ce-topup-qris', 'aria-label': 'Perbesar QRIS', hidden: true });
  const pair = h('div', { class: 'ce-topup-pair' }, thumb, proof.root);
  const pairLabel = h('div', { class: 'ce-topup-label' }, 'Unggah Bukti Transfer', h('span', { class: 'ce-required' }, ' *'));
  void get<{ qris_url: string | null }>('public/branding', { anonymous: true }).then(({ data }) => {
    const url = data.qris_url;
    if (!url) return;
    thumb.hidden = false;
    pairLabel.firstChild!.textContent = 'Scan QRIS, Lalu Unggah Bukti';
    mount(thumb, h('img', { src: url, alt: 'QRIS CAK ED DELIVERY' }), h('small', null, 'Ketuk Untuk Perbesar'));
    thumb.addEventListener('click', () => openQris(url));
  }, () => undefined);

  const note = field({ name: 'note', label: 'Catatan (Opsional)', maxlength: 300, placeholder: 'Tulis Bila Perlu', capitalize: true });
  const addNote = h('button', { type: 'button', class: 'ce-topup-link ce-topup-note', onClick: () => { showNote(); note.input.focus(); } }, '+ Tambah Catatan (Opsional)');
  const showNote = (): void => { note.root.hidden = false; addNote.hidden = true; };
  note.root.hidden = true;

  const key = crypto.randomUUID();
  const dialog = formDialog({ draftKey: 'driver-topup',
    title: 'Top-up Saldo', fields: [amount, note], submitLabel: 'Kirim Untuk Diverifikasi', successMessage: 'Top-up Terkirim. Saldo Bertambah Setelah Admin Keuangan Memverifikasi.',
    onSubmit: async () => {
      if (!code) throw new ApiError('Isi Nominal Minimal Rp 10.000.', 400, 'VALIDATION_ERROR', [{ field: 'amount', code: 'too_small' }]);
      if (!proof.value()) {
        proof.setError('Bukti Transfer Wajib Diunggah.');
        throw new ApiError('Bukti Transfer Wajib Diunggah.', 400, 'VALIDATION_ERROR');
      }
      try {
        await post('driver/deposits', { amount: code.amount, unique_code: code.unique_code, proof_amount: readTransferAmount(lines ?? [], code.total_amount).amount, proof: proof.value(), ...(note.value() ? { note: note.value() } : {}) }, { idempotencyKey: key });
      } catch (error) {
        if (error instanceof ApiError && error.code === 'TOPUP_CODE_EXPIRED') await loadCode();
        throw error;
      }
      onDone();
    },
  });
  dialog.root.classList.add('ce-dialog-topup');
  amount.root.after(chips, pay, pairLabel, pair, hint, agreeRow, addNote);
  submit = dialog.root.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  function refresh(): void { paintTile(); const ready = checkProof(); if (submit) submit.disabled = !ready; }
  // On a phone the keyboard would cover the very popup that has to fit on one screen, so it opens only when the driver taps the box.
  if (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches) amountInput.blur();
  if (note.value()) showNote();
  window.clearTimeout(typing);
  void loadCode();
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
            h('div', null, h('strong', null, deposit.deposit_number), h('small', null, dateTime(deposit.submitted_at)), deposit.requested_amount !== null && deposit.requested_amount !== undefined && deposit.requested_amount !== deposit.amount ? h('small', null, 'Diajukan ' + rupiah(deposit.requested_amount) + ', Uang Masuk ' + rupiah(deposit.amount)) : null, deposit.review_note ? h('small', null, 'Catatan: ' + deposit.review_note) : null, badge(status.label, status.tone)),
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
