import type { AppContext } from '../session.js';
import { get, post, put } from '../ui/api.js';
import { backHead, badge, button, card, countLabel, dataTable, emptyState, errorState, field, formDialog, keyValues, pageHead, skeleton, toast, withBusy } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { dateTime, rupiah } from '../ui/format.js';
import { liveRefresh } from '../ui/realtime.js';
import { REWARD_STATUS, rewardValue, type RewardItem } from './driver-klasemen.js';
import { klasemenTable, openKlasemenPreview, rankLabel, type Klasemen } from './klasemen.js';

type Config = { orders_prize: number; fee_prize: number; mitra_prize: number; claim_days: number };
type Tab = 'ringkasan' | 'klaim' | 'pengaturan';
const TABS: { key: Tab; label: string }[] = [{ key: 'ringkasan', label: 'Klasemen' }, { key: 'klaim', label: 'Klaim Hadiah' }, { key: 'pengaturan', label: 'Pengaturan' }];

function months(): { value: string; label: string }[] {
  const names = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
  const wib = new Date(Date.now() + 7 * 3_600_000);
  let year = wib.getUTCFullYear(); let month = wib.getUTCMonth();
  const out: { value: string; label: string }[] = [];
  for (let index = 0; index < 12; index += 1) { out.push({ value: year + '-' + String(month + 1).padStart(2, '0'), label: names[month] + ' ' + year + (index === 0 ? ' (Berjalan)' : '') }); month -= 1; if (month < 0) { month = 11; year -= 1; } }
  return out;
}

/** Driver > Klasemen: monthly standings (top 3 with a link to the detail page), the prize claims Admin Finance verifies, and the prize settings. */
export function renderAdminKlasemen(host: HTMLElement, app: AppContext, navigate: (path: string) => void, initialTab: Tab = 'ringkasan'): void {
  const canVerify = app.identity.permissions.includes('settlements.verify');
  const canConfigure = app.identity.permissions.includes('finance.rules.manage');
  const canSeeMoney = app.identity.permissions.includes('settlements.read.all');
  const visibleTabs = TABS.filter((item) => item.key === 'ringkasan' || canSeeMoney);
  let tab: Tab = canSeeMoney ? initialTab : 'ringkasan';
  let month = months()[0]!.value;
  let pending = 0;
  const pills = h('div', { class: 'ce-tabs ce-seg', role: 'group', 'aria-label': 'Bagian Klasemen' });
  const content = h('div', { class: 'ce-stack' });

  async function change(run: () => Promise<unknown>, success: string): Promise<boolean> {
    try { await run(); toast(success, 'success'); await draw(); return true; } catch (error) { toast(error instanceof Error ? error.message : 'Gagal Menyimpan.', 'error'); return false; }
  }

  async function drawRingkasan(): Promise<void> {
    const { data } = await get<Klasemen>('admin/klasemen?month=' + month);
    const picker = field({ name: 'month', label: 'Bulan', options: months(), value: month });
    picker.input.addEventListener('change', () => { month = picker.value(); void draw(); });
    const closeAction = canVerify && data.closed ? button('Tutup Bulan Dan Kirim Pemenang', { icon: 'check', onClick: (_event, target) => { void withBusy(target, async () => { await change(() => post('admin/monthly-rewards/close', { month }), 'Bulan Ditutup. Pemenang Yang Baru Dikabari Lewat WhatsApp.'); }); } }) : null;
    mount(content, h('div', { class: 'ce-stack' }, picker.root,
      h('p', { class: 'ce-hint ce-desc-hide' }, (data.is_current ? 'Peringkat sementara. ' : 'Hasil akhir. ') + data.driver_count + ' driver aktif ikut (Training dan Gacor tidak ikut). Bulan ditutup otomatis tiap tanggal 1, pemenang dikabari lewat WhatsApp.'),
      h('div', { class: 'ce-row' }, button('Lihat Detail Klasemen', { variant: 'primary', icon: 'chart', onClick: () => navigate('/driver/klasemen/' + month) }), button('Pratinjau PDF', { icon: 'file', onClick: () => openKlasemenPreview(data) }), closeAction),
      data.categories.map((category) => card(category.label + (category.prize > 0 ? ' · Hadiah ' + rupiah(category.prize) : ' · Hadiah Belum Diatur'), klasemenTable(category, 3),
        { footer: category.rows.length > 3 ? button('Lihat Semua ' + category.rows.length + ' Driver', { size: 'sm', onClick: () => navigate('/driver/klasemen/' + month) }) : undefined }))));
  }

  function verifyDialog(item: RewardItem): void {
    const reference = field({ name: 'transfer_reference', label: 'Nomor Atau Catatan Bukti Transfer', maxlength: 120, required: true });
    const transfer = item.claim_method === 'TRANSFER';
    formDialog({
      title: 'Verifikasi Hadiah ' + (item.driver_name ?? ''), intro: transfer ? 'Transfer ' + rupiah(item.prize_amount) + ' ke ' + (item.bank_name ?? '-') + ' ' + (item.bank_account_number ?? '-') + ' a.n. ' + (item.bank_account_name ?? '-') + ', lalu isi bukti transfer. Biaya tercatat dan mengurangi rekening Saldo.' : 'Hadiah ' + rupiah(item.prize_amount) + ' langsung ditambahkan ke saldo driver.',
      fields: transfer ? [reference] : [], submitLabel: transfer ? 'Tandai Sudah Ditransfer' : 'Tambahkan Ke Saldo', successMessage: 'Hadiah Terverifikasi.',
      onSubmit: async () => { await post('admin/monthly-rewards/' + item.id + '/verify', transfer ? { transfer_reference: reference.value().trim() } : {}); await draw(); },
    });
  }
  function sendBackDialog(item: RewardItem): void {
    const reason = field({ name: 'reason', label: 'Alasan (Dikirim Ke Driver)', multiline: true, maxlength: 300, required: true, placeholder: 'Contoh: Nomor Rekening Salah, Mohon Klaim Ulang.' });
    formDialog({ title: 'Kembalikan Klaim', about: 'Driver Bisa Klaim Ulang Setelah Memperbaiki Data.', fields: [reason], submitLabel: 'Kembalikan', successMessage: 'Klaim Dikembalikan Ke Driver.', onSubmit: async () => { await post('admin/monthly-rewards/' + item.id + '/send-back', { reason: reason.value().trim() }); await draw(); } });
  }

  function cancelDialog(item: RewardItem): void {
    const reason = field({ name: 'reason', label: 'Alasan Pembatalan', multiline: true, maxlength: 300, required: true, placeholder: 'Contoh: Hadiah Bulan Percobaan, Tidak Dibayarkan.' });
    formDialog({ title: 'Batalkan Hadiah', intro: 'Hadiah ' + rupiah(item.prize_amount) + ' ' + (item.driver_name ?? '') + ' Dibatalkan Dan Tidak Bisa Diklaim. Tindakan Ini Tidak Bisa Dibatalkan.', fields: [reason], submitLabel: 'Batalkan Hadiah', successMessage: 'Hadiah Dibatalkan.', onSubmit: async () => { await post('admin/monthly-rewards/' + item.id + '/cancel', { reason: reason.value().trim() }); await draw(); } });
  }

  async function drawKlaim(): Promise<void> {
    const { data } = await get<{ items: RewardItem[] }>('admin/monthly-rewards');
    paintKlaim(data);
  }
  let shownClaims = '';
  function paintKlaim(data: { items: RewardItem[] }): void {
    pending = data.items.filter((item) => item.status === 'CLAIMED').length;
    shownClaims = JSON.stringify(data.items);
    if (!data.items.length) { mount(content, emptyState('star', 'Belum Ada Pemenang', 'Pemenang Muncul Setelah Bulan Ditutup (Tanggal 1) Dan Hadiah Sudah Diatur.')); return; }
    mount(content, dataTable([{ label: 'Pemenang', title: true }, { label: 'Kategori' }, { label: 'Hadiah', num: true }, { label: 'Diambil Sebagai' }, { label: 'Status' }, { label: 'Aksi', action: true }],
      data.items.map((item) => {
        const status = REWARD_STATUS[item.status];
        return [h('div', null, h('strong', null, item.driver_name ?? ''), h('small', { class: 'ce-hint ce-block' }, (item.driver_code ?? '') + ' · ' + rewardValue(item))), item.category_label + ' ' + item.month_label, rupiah(item.prize_amount),
          item.claim_method ? (item.claim_method === 'SALDO' ? 'Saldo' : 'Transfer: ' + (item.bank_name ?? '') + ' ' + (item.bank_account_number ?? '')) : '—',
          h('div', null, badge(status.label, status.tone), item.status === 'PENDING_CLAIM' ? h('small', { class: 'ce-hint ce-block' }, 'Batas ' + dateTime(item.claim_expires_at)) : null),
          canVerify && item.status !== 'PAID' && item.status !== 'REJECTED' ? h('div', { class: 'ce-row' }, button('Batalkan', { size: 'sm', onClick: () => cancelDialog(item) }), item.status === 'CLAIMED' ? [button('Kembalikan', { size: 'sm', onClick: () => sendBackDialog(item) }), button('Verifikasi', { size: 'sm', variant: 'primary', icon: 'check', onClick: () => verifyDialog(item) })] : null) : ''];
      })));
  }

  async function drawPengaturan(): Promise<void> {
    const { data } = await get<{ config: Config }>('admin/monthly-rewards');
    const config = data.config;
    const orders = field({ name: 'orders_prize', label: 'Hadiah Order Terbanyak (Rp)', type: 'number', inputmode: 'numeric', min: 0, value: String(config.orders_prize), hint: 'Isi 0 Untuk Menonaktifkan Hadiah Kategori Ini. Maksimal Rp1.000.000.' });
    const fee = field({ name: 'fee_prize', label: 'Hadiah Ongkir Terbanyak (Rp)', type: 'number', inputmode: 'numeric', min: 0, value: String(config.fee_prize) });
    const mitraPrize = field({ name: 'mitra_prize', label: 'Hadiah Order Mitra RS Terbanyak (Rp)', type: 'number', inputmode: 'numeric', min: 0, value: String(config.mitra_prize), hint: 'Order RSIM Dan RSINU Digabung, Satu Driver Pemenang Tiap Bulan.' });
    const days = field({ name: 'claim_days', label: 'Batas Klaim (Hari)', type: 'number', inputmode: 'numeric', min: 1, max: 90, value: String(config.claim_days), hint: 'Lewat Batas Ini Hadiah Hangus.' });
    const save = button('Simpan Pengaturan', { variant: 'primary', icon: 'check', onClick: (_event, target) => { void withBusy(target, async () => { await change(() => put('admin/monthly-reward-config', { orders_prize: Number(orders.value()) || 0, fee_prize: Number(fee.value()) || 0, mitra_prize: Number(mitraPrize.value()) || 0, claim_days: Number(days.value()) || 14 }), 'Pengaturan Hadiah Disimpan.'); }); } });
    mount(content, card('Hadiah Bulanan Driver', h('div', { class: 'ce-form' },
      h('p', { class: 'ce-hint ce-desc-hide' }, 'Perubahan berlaku untuk bulan yang ditutup berikutnya. Satu driver maksimal satu hadiah: bila juara dua kategori, hadiah Ongkir Terbanyak untuk peringkat 2 (dari dua kategori) dengan rating tertinggi.'),
      orders.root, fee.root, mitraPrize.root, days.root, canConfigure ? save : h('p', { class: 'ce-hint' }, 'Hanya Owner Atau Admin Keuangan Yang Dapat Mengubah.'),
      keyValues([['Hadiah Saldo', 'Masuk saldo driver, tercatat sebagai Reward di Laba Rugi'], ['Hadiah Transfer', 'Tercatat sebagai Biaya Operasional dan mengurangi rekening Saldo']]))));
  }

  function drawPills(): void {
    mount(pills, visibleTabs.map((item) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(tab === item.key), onClick: () => { tab = item.key; void draw(); } }, item.key === 'klaim' ? countLabel(item.label, pending) : item.label)));
  }
  async function draw(): Promise<void> {
    drawPills();
    if (tab !== 'ringkasan' || !content.children.length) mount(content, skeleton(4));
    try { await (tab === 'ringkasan' ? drawRingkasan() : tab === 'klaim' ? drawKlaim() : drawPengaturan()); } catch (error) { mount(content, errorState(error instanceof Error ? error.message : 'Data Tidak Dapat Dimuat.', () => { void draw(); })); }
    drawPills();
  }

  mount(host, h('div', { class: 'ce-stack' }, pageHead('Klasemen Dan Hadiah', 'Juara Order Terbanyak Dan Ongkir Terbanyak Tiap Bulan.'), h('div', { class: 'ce-toolbar' }, pills), content));
  void (canSeeMoney ? get<{ items: RewardItem[] }>('admin/monthly-rewards') : Promise.reject(new Error('skip'))).then(({ data }) => { pending = data.items.filter((item) => item.status === 'CLAIMED').length; }, () => undefined).then(() => draw());
  // A driver's claim shows on the tab (and in the list, when it is open) the moment it is sent; the other tabs are left alone.
  if (canSeeMoney) liveRefresh(content, ['review'], async () => {
    try {
      const { data } = await get<{ items: RewardItem[] }>('admin/monthly-rewards');
      if (tab === 'klaim' && JSON.stringify(data.items) !== shownClaims) paintKlaim(data);
      else pending = data.items.filter((item) => item.status === 'CLAIMED').length;
      drawPills();
    } catch { /* keep the last numbers */ }
  }, 60_000);
}

/** Full standings of one month for both categories, with a PDF preview (admin detail page). */
export function renderAdminKlasemenDetail(host: HTMLElement, _app: AppContext, month: string, navigate: (path: string) => void): void {
  const content = h('div', { class: 'ce-stack' }, skeleton(5));
  const head = h('div');
  const paintHead = (label: string): void => mount(head, backHead(label, () => navigate('/driver/klasemen')));
  paintHead('Klasemen Bulanan');
  mount(host, h('div', { class: 'ce-stack' }, head, content));
  void get<Klasemen>('admin/klasemen?month=' + month).then(({ data }) => {
    const top = (category: Klasemen['categories'][number]) => category.rows[0] ? h('p', null, 'Juara: ', h('strong', null, rankLabel(1) + ' ' + category.rows[0].name), category.category === 'MITRA' ? ' (' + category.rows[0].mitra + ' order Mitra RS)' : ' (' + category.rows[0].orders + ' order, ' + rupiah(category.rows[0].fee) + ')') : null;
    paintHead('Klasemen ' + data.month_label);
    mount(content, h('div', { class: 'ce-stack' }, h('p', { class: 'ce-muted ce-desc-hide' }, (data.is_current ? 'Peringkat sementara. ' : 'Hasil akhir. ') + data.driver_count + ' driver aktif.'),
      h('div', { class: 'ce-row' }, button('Pratinjau PDF', { icon: 'file', variant: 'primary', onClick: () => openKlasemenPreview(data) })),
      data.categories.map((category) => card(category.label + (category.prize > 0 ? ' · Hadiah ' + rupiah(category.prize) : ''), h('div', { class: 'ce-stack' }, top(category), klasemenTable(category))))));
  }, (error) => mount(content, errorState(error instanceof Error ? error.message : 'Klasemen Tidak Dapat Dimuat.', () => renderAdminKlasemenDetail(host, _app, month, navigate))));
}
