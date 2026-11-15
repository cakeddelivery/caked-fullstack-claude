import type { AppContext } from '../session.js';
import { get, post } from '../ui/api.js';
import { badge, button, card, emptyState, errorState, field, formDialog, keyValues, skeleton, type Tone } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { dateTime, rupiah } from '../ui/format.js';
import { klasemenTable, openKlasemenPreview, type Klasemen } from './klasemen.js';

export type RewardItem = {
  id: string; month: string; month_label: string; category: 'ORDERS' | 'FEE' | 'MITRA'; category_label: string; value: number; prize_amount: number;
  status: 'PENDING_CLAIM' | 'CLAIMED' | 'PAID' | 'REJECTED' | 'EXPIRED'; claim_method: 'SALDO' | 'TRANSFER' | null; claim_expires_at: string; transfer_reference: string | null; reject_reason: string | null;
  driver_name?: string; driver_code?: string; bank_name?: string | null; bank_account_number?: string | null; bank_account_name?: string | null; claimed_at?: string | null;
};
export const REWARD_STATUS: Record<RewardItem['status'], { label: string; tone: Tone }> = {
  PENDING_CLAIM: { label: 'Belum Diklaim', tone: 'warning' }, CLAIMED: { label: 'Menunggu Verifikasi', tone: 'info' }, PAID: { label: 'Selesai', tone: 'success' }, REJECTED: { label: 'Ditolak', tone: 'danger' }, EXPIRED: { label: 'Hangus', tone: 'neutral' },
};
export const rewardValue = (item: Pick<RewardItem, 'category' | 'value'>): string => (item.category === 'FEE' ? rupiah(item.value) + ' Ongkir' : item.value + (item.category === 'MITRA' ? ' Order Mitra RS' : ' Order'));
type Tab = 'klasemen' | 'hadiah';

function recentMonths(): { value: string; label: string }[] {
  const names = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
  const wib = new Date(Date.now() + 7 * 3_600_000);
  let year = wib.getUTCFullYear(); let month = wib.getUTCMonth();
  const out: { value: string; label: string }[] = [];
  for (let index = 0; index < 6; index += 1) { out.push({ value: year + '-' + String(month + 1).padStart(2, '0'), label: names[month] + ' ' + year + (index === 0 ? ' (Berjalan)' : '') }); month -= 1; if (month < 0) { month = 11; year -= 1; } }
  return out;
}

/** Driver portal: the monthly standings (with a PDF preview) and the driver's own monthly prizes, where a winner claims as Saldo or bank transfer. */
export function renderDriverKlasemen(host: HTMLElement, _app: AppContext, initial: Tab = 'klasemen'): void {
  let tab: Tab = initial;
  let month = recentMonths()[0]!.value;
  const tabs = h('div', { class: 'ce-tabs', role: 'group', 'aria-label': 'Klasemen' });
  const content = h('div', { class: 'ce-stack' });

  function claimDialog(item: RewardItem, bank: { bank_name: string | null; bank_account_number: string | null }): void {
    const method = field({ name: 'method', label: 'Hadiah Diambil Sebagai', options: [{ value: 'SALDO', label: 'Tambah Ke Saldo' }, { value: 'TRANSFER', label: 'Transfer Ke Rekening' }], buttons: true, value: 'SALDO' });
    const bankName = field({ name: 'bank_name', label: 'Nama Bank', value: bank.bank_name ?? '', maxlength: 60, placeholder: 'Contoh: BCA' });
    const number = field({ name: 'bank_account_number', label: 'Nomor Rekening', value: bank.bank_account_number ?? '', inputmode: 'numeric', maxlength: 25 });
    const holder = field({ name: 'bank_account_name', label: 'Atas Nama', maxlength: 100, hint: 'Kosongkan Jika Sama Dengan Nama Akun.' });
    const bankBox = h('div', { class: 'ce-form' }, bankName.root, number.root, holder.root);
    const sync = () => { bankBox.hidden = method.value() !== 'TRANSFER'; };
    method.root.addEventListener('click', () => window.setTimeout(sync, 0));
    method.root.addEventListener('change', sync);
    sync();
    formDialog({
      title: 'Klaim Hadiah ' + item.category_label, intro: 'Hadiah ' + rupiah(item.prize_amount) + '. Setelah Diklaim, Admin Finance Memverifikasi Lalu Hadiah Masuk Ke Saldo Atau Ditransfer.',
      fields: [method, { root: bankBox, input: bankName.input, name: 'bank', value: () => '', setError: () => undefined }], submitLabel: 'Kirim Klaim', successMessage: 'Klaim Terkirim. Menunggu Verifikasi Admin Finance.',
      onSubmit: async () => {
        const chosen = method.value() as 'SALDO' | 'TRANSFER';
        await post('driver/monthly-rewards/' + item.id + '/claim', chosen === 'SALDO' ? { method: chosen } : { method: chosen, bank_name: bankName.value().trim(), bank_account_number: number.value().trim(), ...(holder.value().trim() ? { bank_account_name: holder.value().trim() } : {}) });
        await draw();
      },
    });
  }

  async function drawHadiah(): Promise<void> {
    const { data } = await get<{ items: RewardItem[]; bank: { bank_name: string | null; bank_account_number: string | null } }>('driver/monthly-rewards');
    if (!data.items.length) { mount(content, emptyState('star', 'Belum Ada Hadiah', 'Jadilah Juara Order Terbanyak Atau Ongkir Terbanyak Bulan Ini. Pemenang Dikabari Lewat WhatsApp.')); return; }
    mount(content, data.items.map((item) => {
      const status = REWARD_STATUS[item.status];
      return card(item.category_label + ' · ' + item.month_label, h('div', { class: 'ce-stack' },
        keyValues([['Hasil', rewardValue(item)], ['Hadiah', rupiah(item.prize_amount)], ['Status', badge(status.label, status.tone)],
          ...(item.claim_method ? [['Diambil Sebagai', item.claim_method === 'SALDO' ? 'Tambah Ke Saldo' : 'Transfer Ke Rekening'] as [string, string]] : []),
          ...(item.status === 'PENDING_CLAIM' ? [['Batas Klaim', dateTime(item.claim_expires_at)] as [string, string]] : []),
          ...(item.transfer_reference ? [['Bukti Transfer', item.transfer_reference] as [string, string]] : [])]),
        item.reject_reason ? h('p', { class: 'ce-hint' }, 'Catatan Admin: ' + item.reject_reason) : null,
        item.status === 'PENDING_CLAIM' ? button('Klaim Hadiah', { variant: 'primary', icon: 'star', full: true, onClick: () => claimDialog(item, data.bank) }) : null));
    }));
  }

  async function drawKlasemen(): Promise<void> {
    const { data } = await get<Klasemen>('driver/klasemen?month=' + month);
    const picker = field({ name: 'month', label: 'Bulan', options: recentMonths(), value: month });
    picker.input.addEventListener('change', () => { month = picker.value(); void draw(); });
    mount(content, h('div', { class: 'ce-stack' }, picker.root,
      h('p', { class: 'ce-hint' }, (data.is_current ? 'Peringkat sementara ' : 'Hasil akhir ') + data.month_label + '. Yang dihitung: order selesai dan ongkir bagian Anda. Driver Training belum ikut.'),
      button('Pratinjau PDF', { icon: 'file', onClick: () => openKlasemenPreview(data) }),
      data.categories.map((category) => card(category.label + (category.prize > 0 ? ' · Hadiah ' + rupiah(category.prize) : ''), klasemenTable(category)))));
  }

  async function draw(): Promise<void> {
    mount(tabs, (['klasemen', 'hadiah'] as const).map((value) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(tab === value), onClick: () => { tab = value; void draw(); } }, value === 'klasemen' ? 'Klasemen' : 'Hadiah Saya')));
    mount(content, skeleton(4));
    try { await (tab === 'klasemen' ? drawKlasemen() : drawHadiah()); } catch (error) { mount(content, errorState(error instanceof Error ? error.message : 'Data Tidak Dapat Dimuat.', () => { void draw(); })); }
  }

  mount(host, h('div', { class: 'ce-stack' }, h('h1', { class: 'ce-page-title' }, 'Klasemen Dan Hadiah'), tabs, content));
  void draw();
}
