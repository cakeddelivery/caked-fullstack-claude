import type { AppContext } from '../session.js';
import { del, get, post, put } from '../ui/api.js';
import { button, card, confirmDialog, errorState, field, friendlyError, keyValues, openDialog, pageHead, skeleton, toast, withBusy, type Field } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { systemTab, whatsappTab } from './admin-connections.js';
import { orderParserTab } from './admin-order-parser-settings.js';
import { photoField } from './register.js';
import type { HubSection } from './admin-hub.js';

const STATUS_OPTIONS = [{ value: 'ACTIVE', label: 'Aktif' }, { value: 'INACTIVE', label: 'Nonaktif' }] as const;
const num = (item: Field): number => Number(item.value() || 0);
const withValue = (item: Field, value: string): Field => { item.input.value = value; return item; };
const numberField = (name: string, label: string, value: number | string, extra: { hint?: string; min?: number; max?: number; required?: boolean } = {}): Field =>
  field({ name, label, type: 'number', inputmode: 'decimal', required: extra.required ?? true, value: String(value), ...(extra.min !== undefined ? { min: extra.min } : {}), ...(extra.max !== undefined ? { max: extra.max } : {}), ...(extra.hint ? { hint: extra.hint } : {}) });

/** Runs a save and shows the verification hint when a sensitive write needs the Owner step-up. */
function saveButton(label: string, work: () => Promise<void>, notice: HTMLElement): HTMLButtonElement {
  return button(label, { variant: 'primary', icon: 'check', onClick: (_event, target) => {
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
    name.root,
    h('div', { class: 'ce-form-row' }, minOrders.root, windowDays.root),
    h('div', { class: 'ce-form-row' }, percent.root, round.root),
    h('div', { class: 'ce-form-row' }, validity.root, status.root),
    notice,
    canWrite ? saveButton('Simpan program loyalty', async () => {
      await put('admin/loyalty', { name: name.value(), min_orders: num(minOrders), window_days: num(windowDays), reward_percent: num(percent), round_to: num(round), validity_days: validity.value() ? num(validity) : null, status: status.value() });
      toast('Program loyalty disimpan.', 'success');
    }, notice) : h('p', { class: 'ce-hint' }, 'Perubahan program hanya oleh Owner.')), { className: 'ce-settings' }));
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
    h('div', { class: 'ce-form-row' }, period.root, wCustomer.root),
    h('div', { class: 'ce-form-row' }, wPerformance.root, wProfessional.root),
    h('div', { class: 'ce-form-row' }, targetDays.root, targetOrders.root),
    status.root, notice,
    canWrite ? saveButton('Simpan pengaturan rating', async () => {
      await put('admin/rating-config', { period_days: num(period), weight_customer: num(wCustomer), weight_performance: num(wPerformance), weight_professional: num(wProfessional), target_on_bid_days: num(targetDays), target_orders: num(targetOrders), status: status.value() });
      toast('Pengaturan rating disimpan.', 'success');
    }, notice) : h('p', { class: 'ce-hint' }, 'Perubahan pengaturan hanya oleh Owner.')), { className: 'ce-settings' }));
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
  /** Logo and QRIS show as an information table; the upload form opens only from the Ganti button. */
  const imageCard = (opts: { title: string; field: string; label: string; hint: string; current: string | null; emptyText: string; usedFor: string; route: string; alt: string; noun: string }): HTMLElement => {
    const preview = opts.current ? h('img', { class: 'ce-photo-preview', src: opts.current, alt: opts.alt }) : h('p', { class: 'ce-muted' }, opts.emptyText);
    const openUpload = (): void => {
      const picker = photoField(opts.field, opts.label, { hint: opts.hint });
      const failure = h('div', { class: 'ce-inline-notice', role: 'alert', hidden: true });
      const upload = button('Unggah ' + opts.noun, { variant: 'primary', icon: 'upload', onClick: (_event, target) => {
        failure.hidden = true;
        if (!picker.value()) { picker.setError('Pilih gambar ' + opts.noun + '.'); return; }
        picker.setError(null);
        void withBusy(target, async () => {
          await post(opts.route, { image: picker.value() }, { timeoutMs: 45_000 });
          toast(opts.noun.charAt(0).toUpperCase() + opts.noun.slice(1) + ' diperbarui.', 'success');
          dialog.close();
          void show();
        }, (error) => { failure.hidden = false; failure.textContent = friendlyError(error); });
      } });
      const dialog = openDialog({ title: 'Ganti ' + opts.noun, variant: 'drawer', body: h('div', { class: 'ce-form' }, preview, picker.root, failure, h('div', { class: 'ce-dialog-foot' }, upload)) });
    };
    return card(opts.title, h('div', { class: 'ce-stack' },
      keyValues([['Status', opts.current ? 'Terpasang' : 'Belum ada'], ['Dipakai di', opts.usedFor]]),
      preview,
      canWrite ? button('Ganti ' + opts.noun, { icon: 'upload', onClick: openUpload }) : null), { className: 'ce-settings' });
  };

  mount(host,
    imageCard({ title: 'Logo', field: 'logo', label: 'Logo (JPG/PNG)', hint: 'Tampil di halaman invoice pelanggan. Gunakan gambar persegi atau lebar, maks. beberapa ratus KB.', current: data.logo_url, emptyText: 'Belum ada logo. Halaman invoice memakai tanda "ce" bawaan.', usedFor: 'Halaman invoice pelanggan', route: 'admin/settings/logo', alt: 'Logo saat ini', noun: 'logo' }),
    imageCard({ title: 'QRIS CAK ED DELIVERY (top-up Driver)', field: 'qris', label: 'Gambar QRIS (JPG/PNG)', hint: 'Tampil di form top-up saldo Driver dan bisa diunduh Driver. Pakai gambar QRIS statis CAK ED DELIVERY.', current: data.qris_url, emptyText: 'Belum ada QRIS. Driver hanya melihat unggah bukti transfer.', usedFor: 'Form top-up saldo Driver', route: 'admin/settings/qris', alt: 'QRIS saat ini', noun: 'QRIS' }),
    card('Invoice dan pembayaran transfer', h('div', { class: 'ce-form' },
      h('div', { class: 'ce-form-row' }, businessName.root, tagline.root), companyAddress.root, h('div', { class: 'ce-form-row' }, companyPhone.root, footer.root),
      h('p', { class: 'ce-muted' }, 'Rekening tujuan transfer pelanggan ditampilkan di invoice untuk order dengan pembayaran transfer.'),
      accounts.flatMap((item) => [item.bank.root, item.number.root, item.holder.root]), notice,
      canWrite ? saveButton('Simpan pengaturan invoice', async () => {
        const transfer_accounts = accounts.filter((item) => item.bank.value() || item.number.value() || item.holder.value()).map((item) => ({ bank: item.bank.value(), account_number: item.number.value(), holder: item.holder.value() }));
        await put('admin/settings/branding', { business_name: businessName.value(), tagline: tagline.value() || null, footer_note: footer.value() || null, company_address: companyAddress.value() || null, company_phone: companyPhone.value() || null, transfer_accounts });
        toast('Pengaturan invoice disimpan.', 'success');
      }, notice) : h('p', { class: 'ce-hint' }, 'Perubahan hanya oleh Owner.')), { className: 'ce-settings' }));
  async function show(): Promise<void> { await brandingTab(host, canWrite); }
}

// ---- Company profile site -------------------------------------------------------------------------

type CompanySite = { hero_title: string; hero_description: string; primary_label: string; secondary_label: string; banner_url: string | null; publish_configured: boolean; published: boolean | null };

/** Hero banner and text of the public www site. The site itself is static; saving here republishes its config file. */
async function companySiteTab(host: HTMLElement, canWrite: boolean): Promise<void> {
  const { data } = await get<CompanySite>('admin/settings/company-site');
  const title = field({ name: 'hero_title', label: 'Judul', required: true, maxlength: 120, value: data.hero_title });
  const description = field({ name: 'hero_description', label: 'Deskripsi', required: true, multiline: true, maxlength: 400, value: data.hero_description });
  const primary = field({ name: 'primary_label', label: 'Label tombol utama', required: true, maxlength: 40, value: data.primary_label, hint: 'Menuju Marketplace.' });
  const secondary = field({ name: 'secondary_label', label: 'Label tombol kedua', required: true, maxlength: 40, value: data.secondary_label, hint: 'Menuju WhatsApp Cak Ed.' });
  const notice = h('div', { class: 'ce-inline-notice', role: 'alert', hidden: true });
  if (!canWrite) for (const item of [title, description, primary, secondary]) item.input.setAttribute('disabled', '');
  const afterSave = (result: CompanySite, message: string): void => {
    toast(result.published === false ? message + ' Tersimpan, tetapi belum tayang di situs: folder situs belum diatur di server.' : message + ' Situs diperbarui.', result.published === false ? 'info' : 'success');
    void companySiteTab(host, canWrite);
  };

  const preview = data.banner_url ? h('img', { class: 'ce-photo-preview', src: data.banner_url, alt: 'Banner hero saat ini' }) : h('p', { class: 'ce-muted' }, 'Memakai tampilan bawaan (pola Cak Ed).');
  const openUpload = (): void => {
    const picker = photoField('banner', 'Gambar banner (JPG/PNG)', { hint: 'Gunakan gambar lebar (landscape). Overlay gelap otomatis supaya teks tetap terbaca.' });
    const failure = h('div', { class: 'ce-inline-notice', role: 'alert', hidden: true });
    const upload = button('Unggah banner', { variant: 'primary', icon: 'upload', onClick: (_event, target) => {
      failure.hidden = true;
      if (!picker.value()) { picker.setError('Pilih gambar banner.'); return; }
      picker.setError(null);
      void withBusy(target, async () => {
        const { data: result } = await post<CompanySite>('admin/settings/company-site/banner', { image: picker.value() }, { timeoutMs: 45_000 });
        dialog.close();
        afterSave(result, 'Banner diperbarui.');
      }, (error) => { failure.hidden = false; failure.textContent = friendlyError(error); });
    } });
    const dialog = openDialog({ title: 'Ganti banner', variant: 'drawer', body: h('div', { class: 'ce-form' }, picker.root, failure, h('div', { class: 'ce-dialog-foot' }, upload)) });
  };
  const resetBanner = (target: HTMLButtonElement): void => {
    void confirmDialog('Pakai banner bawaan?', 'Banner yang diunggah dilepas dari situs. Gambarnya tidak dihapus dari penyimpanan.', 'Ya, pakai bawaan').then((yes) => {
      if (!yes) return;
      void withBusy(target, async () => { const { data: result } = await del<CompanySite>('admin/settings/company-site/banner'); afterSave(result, 'Banner bawaan dipakai.'); }, (error) => { toast(friendlyError(error), 'error'); });
    });
  };

  mount(host,
    data.publish_configured ? null : h('p', { class: 'ce-inline-notice' }, 'Folder situs belum diatur di server ini (COMPANY_SITE_DIR). Perubahan tersimpan tetapi belum tayang di situs.'),
    card('Banner hero', h('div', { class: 'ce-stack' }, preview,
      canWrite ? h('div', { class: 'ce-actions' }, button('Ganti banner', { icon: 'upload', onClick: openUpload }), data.banner_url ? button('Pakai bawaan', { onClick: (_event, target) => { resetBanner(target); } }) : null) : null,
      h('p', { class: 'ce-hint' }, 'Overlay gelap otomatis supaya teks tetap terbaca.')), { className: 'ce-settings' }),
    card('Teks hero', h('div', { class: 'ce-form' }, title.root, description.root, h('div', { class: 'ce-form-row' }, primary.root, secondary.root), notice,
      canWrite ? saveButton('Simpan perubahan', async () => {
        for (const item of [title, description, primary, secondary]) item.setError(null);
        const { data: result } = await put<CompanySite>('admin/settings/company-site', { hero_title: title.value(), hero_description: description.value(), primary_label: primary.value(), secondary_label: secondary.value() });
        afterSave(result, 'Teks hero disimpan.');
      }, notice) : h('p', { class: 'ce-hint' }, 'Perubahan hanya oleh Owner.')), { className: 'ce-settings' }));
}

/** Loyalty as its own page under the Pelanggan menu (Owner, 25 Okt 2026); the same program is also reachable from Master Data. */
export function renderLoyaltyPage(host: HTMLElement, app: AppContext): void {
  const canWrite = app.identity.permissions.includes('masterdata.manage');
  const body = h('div', { class: 'ce-stack' }, skeleton(3));
  mount(host, h('div', { class: 'ce-stack' }, pageHead('Loyalty Pelanggan', 'Aturan gratis ongkir untuk pelanggan setia.'), canWrite ? null : h('p', { class: 'ce-inline-notice' }, 'Anda dapat melihat pengaturan. Perubahan hanya oleh Owner.'), body));
  void loyaltyTab(body, canWrite).catch((error: unknown) => { mount(body, errorState(error instanceof Error ? error.message : 'Program loyalty tidak dapat dimuat.', () => { renderLoyaltyPage(host, app); })); });
}

// ---- Sections of the Master Data hub --------------------------------------------------------------

export function settingsSections(app: AppContext): HubSection[] {
  const canWrite = app.identity.permissions.includes('masterdata.manage');
  const notice = canWrite ? null : h('p', { class: 'ce-inline-notice' }, 'Anda dapat melihat pengaturan. Perubahan hanya oleh Owner.');
  const run = (tab: (host: HTMLElement, canWrite: boolean) => Promise<void>) => async (panel: HTMLElement) => { const body = h('div', { class: 'ce-stack' }); await tab(body, canWrite); mount(panel, notice ? notice.cloneNode(true) as HTMLElement : null, body); };
  return [
    { id: 'loyalty', label: 'Loyalty pelanggan', group: 'Program', icon: 'star', render: run(loyaltyTab) },
    { id: 'rating', label: 'Rating driver', group: 'Program', icon: 'chart', render: run(ratingTab) },
    { id: 'branding', label: 'Logo, QRIS, dan invoice', group: 'Sistem & Tampilan', icon: 'file', render: run(brandingTab) },
    { id: 'company-site', label: 'Situs Company Profile', group: 'Sistem & Tampilan', icon: 'file', render: run(companySiteTab) },
    // Connection settings hold credentials, so they belong to the Owner only.
    ...(canWrite ? [
      { id: 'whatsapp', label: 'WhatsApp (Fonnte)', group: 'Sistem & Tampilan', icon: 'whatsapp' as const, render: run(whatsappTab) },
      { id: 'order-parser', label: 'Parser Order', group: 'Sistem & Tampilan', icon: 'key' as const, render: run(orderParserTab) },
      { id: 'system', label: 'Sistem', group: 'Sistem & Tampilan', icon: 'key' as const, render: run(systemTab) },
    ] : []),
  ];
}
