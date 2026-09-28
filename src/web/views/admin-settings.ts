import type { AppContext } from '../session.js';
import { get, post, put } from '../ui/api.js';
import { button, card, errorState, field, friendlyError, skeleton, toast, withBusy, type Field } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { systemTab, whatsappTab } from './admin-connections.js';
import { photoField } from './register.js';

const STATUS_OPTIONS = [{ value: 'ACTIVE', label: 'Aktif' }, { value: 'INACTIVE', label: 'Nonaktif' }] as const;
const num = (item: Field): number => Number(item.value() || 0);
const withValue = (item: Field, value: string): Field => { item.input.value = value; return item; };
const numberField = (name: string, label: string, value: number | string, extra: { hint?: string; min?: number; max?: number; required?: boolean } = {}): Field =>
  field({ name, label, type: 'number', inputmode: 'decimal', required: extra.required ?? true, value: String(value), ...(extra.min !== undefined ? { min: extra.min } : {}), ...(extra.max !== undefined ? { max: extra.max } : {}), ...(extra.hint ? { hint: extra.hint } : {}) });

/** Runs a save and shows the verification hint when a sensitive write needs the Owner step-up. */
function saveButton(label: string, work: () => Promise<void>, notice: HTMLElement): HTMLButtonElement {
  return button(label, { variant: 'primary', icon: 'check', full: true, onClick: (_event, target) => {
    notice.hidden = true;
    void withBusy(target, work, (error) => { notice.hidden = false; notice.textContent = friendlyError(error); });
  } });
}

// ---- Loyalty ------------------------------------------------------------------------------------

type Loyalty = { name: string; min_orders: number; window_days: number; reward_percent: number; round_to: number; validity_days: number | null; status: 'ACTIVE' | 'INACTIVE' };

async function loyaltyTab(host: HTMLElement, canWrite: boolean): Promise<void> {
  const { data } = await get<Loyalty | null>('admin/loyalty');
  if (!data) { mount(host, h('p', { class: 'ce-muted' }, 'Program loyalty belum tersedia.')); return; }
  const name = field({ name: 'name', label: 'Nama program', required: true, maxlength: 80, value: data.name, capitalize: true });
  const minOrders = numberField('min_orders', 'Minimal order selesai', data.min_orders, { min: 1 });
  const windowDays = numberField('window_days', 'Rentang hari', data.window_days, { min: 1, hint: 'Order dihitung dalam rentang ini.' });
  const percent = numberField('reward_percent', 'Persen reward dari total ongkir', data.reward_percent, { min: 0, max: 100 });
  const round = numberField('round_to', 'Pembulatan ke atas (Rp)', data.round_to, { min: 1 });
  const validity = numberField('validity_days', 'Masa berlaku reward (hari)', data.validity_days ?? '', { min: 1, required: false, hint: 'Kosongkan bila reward tidak kedaluwarsa.' });
  const status = withValue(field({ name: 'status', label: 'Status', options: STATUS_OPTIONS }), data.status);
  const all = [name, minOrders, windowDays, percent, round, validity, status];
  const notice = h('div', { class: 'ce-inline-notice', role: 'alert', hidden: true });
  if (!canWrite) for (const item of all) item.input.setAttribute('disabled', '');
  mount(host, card('Loyalty pelanggan (gratis ongkir)', h('div', { class: 'ce-form' },
    h('p', { class: 'ce-muted' }, 'Pelanggan yang menyelesaikan order sesuai target mendapat reward gratis ongkir yang diklaim lewat link invoice dan dipakai otomatis di order berikutnya.'),
    all.map((item) => item.root), notice,
    canWrite ? saveButton('Simpan program loyalty', async () => {
      await put('admin/loyalty', { name: name.value(), min_orders: num(minOrders), window_days: num(windowDays), reward_percent: num(percent), round_to: num(round), validity_days: validity.value() ? num(validity) : null, status: status.value() });
      toast('Program loyalty disimpan.', 'success');
    }, notice) : h('p', { class: 'ce-hint' }, 'Perubahan program hanya oleh Owner.'))));
}

// ---- Rating -------------------------------------------------------------------------------------

type RatingConfig = { period_days: number; weight_customer: number; weight_performance: number; weight_professional: number; target_on_bid_days: number; target_orders: number; status: 'ACTIVE' | 'INACTIVE' };

async function ratingTab(host: HTMLElement, canWrite: boolean): Promise<void> {
  const { data } = await get<RatingConfig>('admin/rating-config');
  const period = numberField('period_days', 'Periode penilaian (hari)', data.period_days, { min: 7, max: 365 });
  const wCustomer = numberField('weight_customer', 'Bobot penilaian pelanggan', data.weight_customer, { min: 0, max: 100 });
  const wPerformance = numberField('weight_performance', 'Bobot performa', data.weight_performance, { min: 0, max: 100 });
  const wProfessional = numberField('weight_professional', 'Bobot profesionalitas', data.weight_professional, { min: 0, max: 100 });
  const targetDays = numberField('target_on_bid_days', 'Target hari ON BID', data.target_on_bid_days, { min: 1 });
  const targetOrders = numberField('target_orders', 'Target order selesai', data.target_orders, { min: 1 });
  const status = withValue(field({ name: 'status', label: 'Status', options: STATUS_OPTIONS }), data.status);
  const all = [period, wCustomer, wPerformance, wProfessional, targetDays, targetOrders, status];
  const notice = h('div', { class: 'ce-inline-notice', role: 'alert', hidden: true });
  if (!canWrite) for (const item of all) item.input.setAttribute('disabled', '');
  mount(host, card('Rating driver (3 poin)', h('div', { class: 'ce-form' },
    h('p', { class: 'ce-muted' }, 'Skor gabungan dari penilaian pelanggan, performa (hari ON BID, order selesai, hari reward) dan profesionalitas (absensi lengkap, order tidak dibatalkan driver). Bobot dijumlahkan lalu dinormalkan.'),
    all.map((item) => item.root), notice,
    canWrite ? saveButton('Simpan pengaturan rating', async () => {
      await put('admin/rating-config', { period_days: num(period), weight_customer: num(wCustomer), weight_performance: num(wPerformance), weight_professional: num(wProfessional), target_on_bid_days: num(targetDays), target_orders: num(targetOrders), status: status.value() });
      toast('Pengaturan rating disimpan.', 'success');
    }, notice) : h('p', { class: 'ce-hint' }, 'Perubahan pengaturan hanya oleh Owner.'))));
}

// ---- Branding -----------------------------------------------------------------------------------

type Branding = {
  business_name: string; tagline: string | null; footer_note: string | null; company_address: string | null; company_phone: string | null;
  transfer_accounts: { bank: string; account_number: string; holder: string }[]; logo_url: string | null; qris_url: string | null;
};

async function brandingTab(host: HTMLElement, canWrite: boolean): Promise<void> {
  const { data } = await get<Branding>('admin/settings/branding');
  const businessName = field({ name: 'business_name', label: 'Nama usaha di invoice', required: true, maxlength: 80, value: data.business_name, capitalize: true });
  const tagline = field({ name: 'tagline', label: 'Tagline', maxlength: 120, value: data.tagline ?? '', capitalize: true });
  const companyAddress = field({ name: 'company_address', label: 'Alamat perusahaan', multiline: true, maxlength: 300, value: data.company_address ?? '', capitalize: true, hint: 'Tampil di kop invoice.' });
  const companyPhone = field({ name: 'company_phone', label: 'Telepon/WhatsApp perusahaan', maxlength: 30, value: data.company_phone ?? '' });
  const footer = field({ name: 'footer_note', label: 'Catatan kaki invoice', multiline: true, maxlength: 400, value: data.footer_note ?? '', capitalize: true });
  const accounts = [0, 1, 2].map((index) => {
    const row = data.transfer_accounts[index];
    return { bank: field({ name: 'bank' + index, label: 'Bank ' + (index + 1), maxlength: 60, value: row?.bank ?? '', capitalize: true }), number: field({ name: 'number' + index, label: 'Nomor rekening ' + (index + 1), inputmode: 'numeric', maxlength: 30, value: row?.account_number ?? '' }), holder: field({ name: 'holder' + index, label: 'Atas nama ' + (index + 1), maxlength: 80, value: row?.holder ?? '', capitalize: true }) };
  });
  const all = [businessName, tagline, companyAddress, companyPhone, footer, ...accounts.flatMap((item) => [item.bank, item.number, item.holder])];
  const notice = h('div', { class: 'ce-inline-notice', role: 'alert', hidden: true });
  if (!canWrite) for (const item of all) item.input.setAttribute('disabled', '');
  const logo = photoField('logo', 'Logo (JPG/PNG)', { hint: 'Tampil di halaman invoice pelanggan. Gunakan gambar persegi atau lebar, maks. beberapa ratus KB.' });
  const logoPreview = data.logo_url ? h('img', { class: 'ce-photo-preview', src: data.logo_url, alt: 'Logo saat ini' }) : h('p', { class: 'ce-muted' }, 'Belum ada logo. Halaman invoice memakai tanda "ce" bawaan.');
  const logoNotice = h('div', { class: 'ce-inline-notice', role: 'alert', hidden: true });
  const qris = photoField('qris', 'Gambar QRIS (JPG/PNG)', { hint: 'Tampil di form top-up saldo Driver dan bisa diunduh Driver. Pakai gambar QRIS statis CAK ED DELIVERY.' });
  const qrisPreview = data.qris_url ? h('img', { class: 'ce-photo-preview', src: data.qris_url, alt: 'QRIS saat ini' }) : h('p', { class: 'ce-muted' }, 'Belum ada QRIS. Driver hanya melihat unggah bukti transfer.');
  const qrisNotice = h('div', { class: 'ce-inline-notice', role: 'alert', hidden: true });

  mount(host,
    card('Logo', h('div', { class: 'ce-form' }, logoPreview, canWrite ? [logo.root, logoNotice, button('Unggah logo', { icon: 'upload', full: true, onClick: (_event, target) => {
      logoNotice.hidden = true;
      if (!logo.value()) { logo.setError('Pilih gambar logo.'); return; }
      logo.setError(null);
      void withBusy(target, async () => { await post('admin/settings/logo', { image: logo.value() }, { timeoutMs: 45_000 }); toast('Logo diperbarui.', 'success'); void show(); }, (error) => { logoNotice.hidden = false; logoNotice.textContent = friendlyError(error); });
    } })] : null)),
    card('QRIS CAK ED DELIVERY (top-up Driver)', h('div', { class: 'ce-form' }, qrisPreview, canWrite ? [qris.root, qrisNotice, button('Unggah QRIS', { icon: 'upload', full: true, onClick: (_event, target) => {
      qrisNotice.hidden = true;
      if (!qris.value()) { qris.setError('Pilih gambar QRIS.'); return; }
      qris.setError(null);
      void withBusy(target, async () => { await post('admin/settings/qris', { image: qris.value() }, { timeoutMs: 45_000 }); toast('QRIS diperbarui.', 'success'); void show(); }, (error) => { qrisNotice.hidden = false; qrisNotice.textContent = friendlyError(error); });
    } })] : null)),
    card('Invoice dan pembayaran transfer', h('div', { class: 'ce-form' },
      businessName.root, tagline.root, companyAddress.root, companyPhone.root, footer.root,
      h('p', { class: 'ce-muted' }, 'Rekening tujuan transfer pelanggan ditampilkan di invoice untuk order dengan pembayaran transfer.'),
      accounts.flatMap((item) => [item.bank.root, item.number.root, item.holder.root]), notice,
      canWrite ? saveButton('Simpan pengaturan invoice', async () => {
        const transfer_accounts = accounts.filter((item) => item.bank.value() || item.number.value() || item.holder.value()).map((item) => ({ bank: item.bank.value(), account_number: item.number.value(), holder: item.holder.value() }));
        await put('admin/settings/branding', { business_name: businessName.value(), tagline: tagline.value() || null, footer_note: footer.value() || null, company_address: companyAddress.value() || null, company_phone: companyPhone.value() || null, transfer_accounts });
        toast('Pengaturan invoice disimpan.', 'success');
      }, notice) : h('p', { class: 'ce-hint' }, 'Perubahan hanya oleh Owner.'))));
  async function show(): Promise<void> { await brandingTab(host, canWrite); }
}

// ---- Screen -------------------------------------------------------------------------------------

export function renderAdminSettings(host: HTMLElement, app: AppContext): void {
  const canWrite = app.identity.permissions.includes('masterdata.manage');
  type TabId = 'loyalty' | 'rating' | 'branding' | 'whatsapp' | 'system';
  const tabsDef: { id: TabId; label: string; run: (host: HTMLElement, canWrite: boolean) => Promise<void> }[] = [
    { id: 'loyalty', label: 'Loyalty', run: loyaltyTab }, { id: 'rating', label: 'Rating driver', run: ratingTab }, { id: 'branding', label: 'Logo dan invoice', run: brandingTab },
    // Connection settings hold credentials, so they belong to the Owner only.
    ...(canWrite ? [{ id: 'whatsapp' as const, label: 'WhatsApp (Fonnte)', run: whatsappTab }, { id: 'system' as const, label: 'Sistem', run: systemTab }] : []),
  ];
  let active: TabId = 'loyalty';
  const tabs = h('div', { class: 'ce-tabs', role: 'group', 'aria-label': 'Pengaturan' });
  const panel = h('div', { class: 'ce-stack' });
  const draw = () => {
    mount(tabs, tabsDef.map((item) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(active === item.id), onClick: () => { active = item.id; draw(); } }, item.label)));
    mount(panel, skeleton(4));
    const current = tabsDef.find((item) => item.id === active)!;
    void current.run(panel, canWrite).catch((error: unknown) => mount(panel, errorState(error instanceof Error ? error.message : 'Pengaturan tidak dapat dimuat.', draw)));
  };
  mount(host, h('div', { class: 'ce-stack' }, h('h1', { class: 'ce-page-title' }, 'Pengaturan'), canWrite ? null : h('p', { class: 'ce-inline-notice' }, 'Anda dapat melihat pengaturan. Perubahan hanya oleh Owner.'), tabs, panel));
  draw();
}
