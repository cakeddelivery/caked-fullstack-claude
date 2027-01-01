import { placeParts } from '../../shared/order-chat/places.js';
import { joinPlaceDetails, orderDetailLabel } from '../../shared/order-detail.js';
import { matchOutlet, type OutletMatch } from '../../shared/outlet-match.js';
import { detailCount, outletMatchNote, placeFold, type PlaceFold } from '../ui/place-fold.js';
import { UNIT_GROUP } from './order-meta.js';
import { numberStepper } from '../ui/number-stepper.js';
import { suggestTariffTypeForAddresses } from '../ui/tariff-suggest.js';
import type { AppContext } from '../session.js';
import { regionIndex } from '../../shared/order-chat/regions.js';
import { chatReport, fieldLabel, markFieldChecks } from '../ui/chat-report.js';
import { readOrderChat, orderChatSummary, DraftGuard, canonicalDraftField } from '../ui/order-draft-parser.js';
import { regionChoices, type ChatCheckItem, type ParsedChat } from '../ui/order-manual-draft.js';
import { aiChecks, aiFields } from '../ui/driver-chat-ai.js';
import { watchChat } from '../ui/chat-sync.js';
import { needsAssistant } from '../../shared/order-chat/needs-assistant.js';
import { driverOrderPartyPayload, PartyFieldError } from '../ui/order-party-form.js';
import type { CustomerRole, DeliveryFeePayer } from '../../modules/orders/parties.js';
import { detectOrderService, filterServiceDraft, marketplaceServiceFromOutlets } from '../ui/order-service-schema.js';
import { draftWhatsapp } from '../ui/whatsapp.js';
import { ApiError, get, isUnreachable, post } from '../ui/api.js';
import { backHead, badge, button, capitalizeWords, card, errorState, field, type Field, openDialog, showIssues, skeleton, toast, withBusy } from '../ui/components.js';
import { applyValues, clearDraft, collectValues, loadDraft, saveDraft } from '../ui/drafts.js';
import { h, mount } from '../ui/dom.js';
import { cameraField } from '../ui/camera-field.js';
import { lineLabel, lineMoney, localPhone, rupiah } from '../ui/format.js';
import { icon } from '../ui/icons.js';
import { getCached, peekCached } from '../ui/offline-cache.js';
import { enqueue, StorageUnavailableError, type ResolveOutlet } from '../ui/offline-queue.js';
import { LOCAL_ORDER_PREFIX } from './queued-order.js';
import { attachRegionCombobox, type RegionLoad } from '../ui/region-combobox.js';
import { attachRegionSuggestion } from '../ui/region-suggest-ui.js';
import { regionQuick } from '../ui/region-quick.js';
import { unlockGps } from '../ui/gps-guard.js';
import { locationReporter } from '../ui/location-reporter.js';
import { switchOnBid } from './driver-bid.js';
import { warmGps } from '../ui/gps.js';
import { addressSuggestions } from '../ui/address-suggest.js';
import { addClearButton } from '../ui/clear-button.js';
import { itemSizeHint, needsDimensions, openItemCheckDialog, type ItemCheck, type ItemSizeHint, type SizeTier } from './item-check-dialog.js';
import { shareLinkRow } from './order-share.js';
import { OUTLET_NAME_FORMAT_HINT, guardOutletName } from '../ui/outlet-name.js';

type Family = 'MARKETPLACE' | 'DELIVERY' | 'RIDE';
type FormData = {
  services: { code: string; name: string; service_family: Family }[]; regions: { name: string; tariff_types: string[] }[]; cancel_reasons: { code: string; label: string; fee_percent: number }[];
  night_window: { starts_at: string; ends_at: string } | null; charges: { code: string; name: string }[]; units: { service_family: Family; name: string }[]; can_create: boolean; item_size_tiers: SizeTier[];
};
type Outlet = { id: string; name: string; address: string; region_name: string | null; service_family?: string | null };
type Extras = { outlets: Outlet[] };
type Quote = { delivery_fee: number; additional_charge: number; product_subtotal?: number; total_amount: number; lines: { code: string; label: string; amount: number }[]; commission_percent: number; commission_amount: number };
type CustomerHit = { name: string; whatsapp: string; address: string | null; region_name: string | null };
type Created = { id: string; order_code: string; total_amount: number; customer_name: string; customer_whatsapp: string; invoice: { number: string }; portal_url: string; portal_link: string; portal_message: string; portal_expires_at: string };

const DRAFT_KEY = 'driver-order-form';
const PICKUP_LABEL: Record<Family, string> = { RIDE: 'Alamat Jemput', MARKETPLACE: 'Alamat Pembelian', DELIVERY: 'Alamat Pengambilan' };
/** The address title follows the service: Food is an Outlet, Shop is a Toko (Owner, 5 Okt 2026). */
const pickupTitleFor = (serviceCode: string, family: Family): string => (serviceCode === 'ED_FOOD' ? 'Alamat Outlet' : serviceCode === 'ED_SHOP' ? 'Alamat Toko' : PICKUP_LABEL[family]);
const STOP_LABEL: Record<Family, string> = { RIDE: 'Titik', MARKETPLACE: 'Outlet', DELIVERY: 'Titik' };
const ADD_STOP_LABEL: Record<Family, string> = { RIDE: 'Tambah Tempat', MARKETPLACE: 'Tambah Outlet/Toko', DELIVERY: 'Tambah Tempat' };
const OUTLET_LABEL = 'Nama Toko/Resto';
// An Ed Shop place counts Jumlah Item in its own row, so the driver does not type the count twice (Owner, 2 Nov 2026).
/** What the driver writes in Catatan, by service (Cak Ed, 22 Nov 2026, poin 1). */
const NOTES_HINT: Record<string, string> = {
  ED_FOOD: 'Contoh: Nasi Goreng 2 Porsi Pedas, Es Teh 2', ED_SHOP: 'Contoh: Beras 5 Kg 1 Sak, Minyak Goreng 2 Liter', ED_SEND: 'Contoh: Dokumen 1 Map, Titip Ke Satpam',
  ED_BIKE: 'Contoh: 1 Penumpang, Baju Merah, Jemput Depan Gerbang', ED_CAR: 'Contoh: 3 Penumpang, Bawa 2 Koper, Jemput Depan Gerbang',
};
const COUNT_LABEL: Record<string, string> = { ED_FOOD: 'Jumlah Pesanan', ED_SHOP: 'Jumlah Item', ED_SEND: 'Jumlah Barang', ED_BIKE: 'Jumlah Penumpang', ED_CAR: 'Jumlah Penumpang' };
// Malam dan luar jam dihitung otomatis dari jam operasional (server); waktu tunggu diukur saat pickup. Hujan dan PP tetap manual.
const CHARGE_SWITCHES = [{ code: 'RAIN', flag: 'rain', label: 'Charge Hujan' }, { code: 'ROUND_TRIP', flag: 'round_trip', label: 'Pulang-pergi (PP)' }] as const;
const PARKING_OPTIONS = [{ value: '0', label: 'Tidak' }, { value: '2000', label: 'Rp2.000' }, { value: '3000', label: 'Rp3.000' }, { value: '5000', label: 'Rp5.000' }, { value: 'custom', label: 'Nominal Lain' }];
const MAX_STOPS = 10;


/** Compares WhatsApp numbers regardless of how they are typed: 0812…, 62812…, +62812…. */
const phoneDigits = (value: string): string => { const digits = value.replace(/\D/g, ''); return digits.startsWith('0') ? '62' + digits.slice(1) : digits; };

/** A number field with the shared − / + pill (see ui/number-stepper.ts). Money steps by Rp500, counts by 1. */
function stepperField(options: { name: string; label: string; value: number; step?: number; max?: number; money?: boolean; hint?: string }): Field {
  const base = field({ name: options.name, label: options.label, type: 'number', min: 0, ...(options.max === undefined ? {} : { max: options.max }), inputmode: 'numeric', value: String(options.value), money: options.money === true, ...(options.hint === undefined ? {} : { hint: options.hint }) });
  base.input.addEventListener('input', () => { const n = Number(base.input.value); if (Number.isFinite(n) && n < 0) base.input.value = '0'; });
  return base;
}

type Suggestion<T> = { label: string; detail?: string; data: T };
type SuggestField<T> = Field & { results(): Suggestion<T>[]; setTone(tone: 'found' | 'new' | null): void; refresh(): void };

/**
 * Text field with live suggestions and a colour hint: green when what was typed is an existing record, orange when
 * it is new, nothing while the typed text is too short. Picking a suggestion, or typing an exact match, hands the record
 * to `onMatch` so the rest of the form fills in immediately; emptying the field calls `onCleared` so it resets again.
 * Uses a custom dropdown (not <datalist>) so it can float above the sticky action bar and show the hint colours.
 */
export function suggestField<T>(options: {
  name: string; label: string; type?: string; inputmode?: string; placeholder?: string; hint?: string; required?: boolean; capitalize?: boolean; maxlength?: number;
  measure?: (typed: string) => number; minChars: number; search: (typed: string) => Promise<Suggestion<T>[]>; isExact: (typed: string, item: Suggestion<T>) => boolean;
  foundText: string; newText: string; onMatch: (item: Suggestion<T>, picked: boolean) => void; onCleared: () => void; display?: (item: Suggestion<T>) => string;
}): SuggestField<T> {
  const base = field({ name: options.name, label: options.label, maxlength: options.maxlength ?? 160, ...(options.type ? { type: options.type } : {}), ...(options.inputmode ? { inputmode: options.inputmode } : {}), ...(options.required ? { required: true } : {}), ...(options.placeholder === undefined ? {} : { placeholder: options.placeholder }), ...(options.hint === undefined ? {} : { hint: options.hint }), ...(options.capitalize ? { capitalize: true } : {}) });
  base.input.setAttribute('autocomplete', 'off');
  let items: Suggestion<T>[] = [];
  let timer = 0;
  let token = 0;
  const dropdown = h('div', { class: 'ce-combo-dropdown', hidden: true });
  // Wrapped so the dropdown floats right under the input instead of pushing later fields down the page.
  const wrap = h('div', { class: 'ce-combo-wrap' });
  base.input.replaceWith(wrap);
  wrap.append(base.input, dropdown);
  addClearButton(wrap, base.input as HTMLInputElement);
  const status = h('small', { class: 'ce-hint', role: 'status' });
  base.root.append(status);
  const measure = options.measure ?? ((typed: string) => typed.length);

  function setTone(tone: 'found' | 'new' | null): void {
    status.className = 'ce-hint' + (tone === 'found' ? ' ce-hint-success' : tone === 'new' ? ' ce-hint-warning' : '');
    status.textContent = tone === 'found' ? options.foundText : tone === 'new' ? options.newText : '';
  }
  function close(): void { dropdown.hidden = true; mount(dropdown); }
  function paint(): void {
    if (!items.length) { close(); return; }
    mount(dropdown, items.map((item) => h('button', { type: 'button', class: 'ce-combo-option', onClick: () => pick(item) }, item.label, item.detail ? h('small', { class: 'ce-combo-detail' }, item.detail) : null)));
    dropdown.hidden = false;
  }
  function pick(item: Suggestion<T>): void {
    window.clearTimeout(timer);
    token += 1;
    const display = options.display ? options.display(item) : item.label;
    base.input.value = options.capitalize ? capitalizeWords(display) : display;
    items = [];
    close();
    setTone('found');
    options.onMatch(item, true);
    base.input.dispatchEvent(new Event('input', { bubbles: true }));
  }
  function refresh(): void {
    window.clearTimeout(timer);
    if (items.length || !dropdown.hidden) { items = []; close(); }
    const typed = base.value();
    if (!typed) { token += 1; items = []; close(); setTone(null); options.onCleared(); return; }
    if (measure(typed) < options.minChars) { token += 1; items = []; close(); setTone(null); return; }
    const mine = ++token;
    // Same text on every letter: only touch the DOM when it changes, so typing stays smooth on slower phones (Owner, 2 Nov 2026).
    if (status.textContent !== 'Memeriksa data...') { status.className = 'ce-hint'; status.textContent = 'Memeriksa Data...'; }
    timer = window.setTimeout(() => {
      void options.search(typed).then((found) => {
        if (mine !== token) return;
        items = found;
        const exact = found.find((item) => options.isExact(typed, item));
        if (exact) { setTone('found'); items = []; options.onMatch(exact, false); }
        else setTone(found.length === 0 ? 'new' : null);
        paint();
      }, () => { if (mine === token) { items = []; close(); status.className = 'ce-hint'; status.textContent = 'Gagal Memeriksa Data. Coba Lagi.'; } });
    }, 250);
  }
  base.input.addEventListener('input', refresh);
  base.input.addEventListener('focus', () => { if (items.length) paint(); });
  // Delayed so a click on a dropdown option (which blurs the input first) still registers before the list disappears.
  base.input.addEventListener('blur', () => { window.setTimeout(() => { dropdown.hidden = true; }, 150); });
  return { ...base, results: () => items, setTone, refresh };
}

type SimilarOutlet = { id: string; name: string; address: string; region_name: string | null; similarity: number };
/** "Apakah yang dimaksud outlet ini?" Returns the outlet picked, NEW for a new outlet, or null when the driver closes the popup. */
function askSimilarOutlet(typed: string, candidates: SimilarOutlet[]): Promise<SimilarOutlet | 'NEW' | null> {
  return new Promise((resolve) => {
    let answered = false;
    const answer = (value: SimilarOutlet | 'NEW' | null) => { if (answered) return; answered = true; dialog.close(); resolve(value); };
    const choices = candidates.map((row) => h('button', { type: 'button', class: 'ce-similar-choice', onClick: () => answer(row) },
      h('span', { class: 'ce-similar-main' }, h('strong', null, row.name), h('small', { class: 'ce-hint' }, [row.address && row.address !== '-' ? row.address : '', row.region_name ?? ''].filter(Boolean).join(' · ') || 'Alamat Belum Ada')),
      h('span', { class: 'ce-similar-score' }, Math.round(row.similarity * 100) + '% Mirip')));
    const dialog = openDialog({
      title: 'Outlet Yang Sama?', variant: 'sheet', onClose: () => answer(null),
      body: [h('p', { class: 'ce-muted ce-keep' }, 'Nama "' + typed + '" Mirip Dengan Outlet Di Master Data. Ketuk Outlet Yang Dimaksud:'), h('div', { class: 'ce-stack' }, ...choices)],
      footer: button('Bukan, Simpan Sebagai Cabang Baru', { variant: 'secondary', icon: 'plus', full: true, onClick: () => answer('NEW') }),
    });
  });
}

export function renderDriverOrderForm(host: HTMLElement, app: AppContext, navigate: (path: string) => void): void {
  // The form's own sticky action bar sits right above the bottom nav; with the nav's raised "+" FAB also on
  // screen, the two visually collide. Hiding the nav here (same pattern as the order-detail page) gives the
  // form the full screen instead.
  host.dispatchEvent(new CustomEvent('ce:nav-visibility', { bubbles: true, detail: { visible: false } }));
  // GPS switched off during ON BID: the server refuses new orders, so say it before the form is filled in (Cak Ed, 22 Des 2026).
  if (locationReporter.gpsLost()) {
    mount(host, h('div', { class: 'ce-stack' }, backHead('Order Baru', () => navigate('/beranda'))));
    void unlockGps().then((on) => { if (!host.isConnected) return; if (on) renderDriverOrderForm(host, app, navigate); else navigate('/beranda'); });
    return;
  }
  mount(host, h('div', { class: 'ce-stack' }, skeleton(5)));
  // Outlets are only a suggestion extra, used when the driver types or picks one, so the form no longer waits for them:
  // the list is filled in place once it arrives.
  const extras: Extras = { outlets: [] };
  void getCached<Outlet[]>('driver/outlets').then((result) => { extras.outlets.push(...result.data); }, () => undefined);
  // Stale-while-revalidate (perf, 29 Nov 2026): the last form data stored on this phone draws the form at once while the
  // server's current copy is fetched behind it, so the skeleton no longer waits for a (sometimes slow) mobile round trip.
  // Only a copy that says the driver could create orders is trusted; anything else waits for the server.
  let drawn: FormData | null = null;
  const fresh = getCached<FormData>('driver/order-form');
  void peekCached<FormData>('driver/order-form').then((stored) => {
    if (stored && stored.can_create && !drawn) { drawn = stored; draw(stored, extras); }
  }, () => undefined);
  void fresh.then(({ data, fromCache }) => {
    if (drawn) {
      // Already on screen from the stored copy: a changed ON BID state re-renders; other changes are applied in place.
      if (!data.can_create) { renderDriverOrderForm(host, app, navigate); return; }
      Object.assign(drawn, data);
      return;
    }
    drawn = data; draw(data, extras);
    if (fromCache) toast('Tidak Ada Sinyal. Memakai Data Tarif Dan Daerah Terakhir Yang Tersimpan; Harga Final Dihitung Server Saat Terkirim.', 'info');
  }, (error: unknown) => { if (!drawn) mount(host, errorState(error instanceof Error ? error.message : 'Form Tidak Dapat Dimuat.', () => renderDriverOrderForm(host, app, navigate))); });

  function draw(form: FormData, extras: Extras): void {
    const regionNames = new Set(form.regions.map((region) => region.name.trim().toLowerCase()));
    const regionLoad: RegionLoad = { status: 'loading', retry: () => { void loadRegions(); }, listeners: new Set() };
    let pendingRegionApplications: (() => void)[] = [];
    let regionRequest = 0;
    async function loadRegions(): Promise<void> {
      const request = ++regionRequest;
      regionLoad.status = 'loading';
      regionLoad.listeners.forEach(update => update());
      try {
        const { data } = await getCached<FormData['regions']>('driver/order-regions');
        if (request !== regionRequest) return;
        form.regions = data;
        regionNames.clear();
        data.forEach(region => regionNames.add(region.name.trim().toLowerCase()));
        regionLoad.status = 'ready';
        const pending = pendingRegionApplications;
        pendingRegionApplications = [];
        pending.forEach(apply => apply());
      } catch {
        if (request !== regionRequest) return;
        regionLoad.status = 'error';
      }
      regionLoad.listeners.forEach(update => update());
    }
    const idempotencyKey = crypto.randomUUID();
    const draftGuard = new DraftGuard();
    let parserWriting = false;
    let quoteTimer = 0;
    let quoteToken = 0;
    const familyOf = (code: string): Family => form.services.find((item) => item.code === code)?.service_family ?? 'DELIVERY';

    if (!form.can_create) {
      // A popup over the page, closable with the X (or Ke Beranda), not a full page that traps the driver.
      mount(host, h('div', { class: 'ce-stack' }, backHead('Order Baru', () => navigate('/beranda'))));
      // Redesain 30 Nov 2026: penjelasan singkat dan satu tombol tindakan; pemeriksaan saldo minimal dan absen tetap dijalankan switchOnBid.
      let finished = false;
      warmGps();
      const turnOn: HTMLButtonElement = button('Aktifkan ON BID', { variant: 'primary', icon: 'power', full: true, onClick: () => {
        void switchOnBid(turnOn, () => { finished = true; dialog.close(); renderDriverOrderForm(host, app, navigate); });
      } });
      const dialog = openDialog({ title: 'ON BID Diperlukan', variant: 'sheet', body: h('div', { class: 'ce-stack ce-bid-popup' },
        h('span', { class: 'ce-bid-icon' }, icon('radar', { size: 28 })),
        h('p', { class: 'ce-bid-lead' }, 'Aktifkan ON BID Dulu Sebelum Membuat Order'),
        h('p', { class: 'ce-muted ce-desc-hide' }, 'Saldo Minimal Dan Absen Masuk Diperiksa Otomatis Saat Anda Menekan Tombol Di Bawah.')),
      footer: [turnOn, button('Nanti Saja', { variant: 'ghost', full: true, onClick: () => dialog.close() })],
      onClose: () => { if (!finished) navigate('/beranda'); } });
      return;
    }

    const asButtons = (count: number) => count > 0 && count <= 6;
    const f = {
      customer_name: field({ name: 'customer_name', label: 'Nama Pelanggan', required: true, maxlength: 120, capitalize: true }),
      recipient_name: field({ name: 'recipient_name', label: 'Nama Penerima', maxlength: 120, capitalize: true }),
      recipient_whatsapp: field({ name: 'recipient_whatsapp', label: 'WhatsApp Penerima (Opsional)', type: 'tel', maxlength: 30, inputmode: 'tel' }),
      destination_address: addressSuggestions(field({ name: 'destination.address', label: 'Alamat Tujuan', required: true, multiline: true, maxlength: 500, capitalize: true })),
      destination_region: field({ name: 'destination.region_name', label: 'Region Tujuan', required: true, maxlength: 120, capitalize: true }),
      service_code: field({ name: 'service_code', label: 'Jenis Layanan', required: true, buttons: asButtons(form.services.length), options: form.services.map((item) => ({ value: item.code, label: item.name })), value: form.services[0]?.code ?? '' }),
      tariff_type: field({ name: 'tariff_type', label: 'Tipe Tarif', required: true, buttons: true, options: [{ value: 'LAMKOT', label: 'LAMKOT' }, { value: 'NO_LAMKOT', label: 'NO LAMKOT' }], value: 'LAMKOT' }),
      route: field({ name: 'route', label: 'Rute', required: true, buttons: true, options: [{ value: 'BEDA_ARAH', label: 'Beda Arah' }, { value: 'SEARAH', label: 'Searah' }, { value: 'SEJALAN', label: 'Sejalan' }], value: 'BEDA_ARAH' }),
      // Multi-line so the Detail Pesanan block from the WhatsApp chat keeps one item per line (Owner, 2 Nov 2026).
      item_description: field({ name: 'item_description', label: 'Deskripsi Barang', multiline: true, maxlength: 1000, capitalize: true, quick: ['Dokumen', 'Paket Kecil', 'Makanan', 'Pakaian', 'Obat', 'Kunci / Kartu'] }),
      order_unit: field({ name: 'order_unit', label: 'Satuan', buttons: true, options: [{ value: 'Pcs', label: 'Pcs' }], value: 'Pcs' }),
      notes: field({ name: 'notes', label: 'Catatan Pengiriman', multiline: true, maxlength: 1000, capitalize: true, quick: ['Hubungi Dulu Sebelum Tiba', 'Titip Ke Satpam', 'Mudah Pecah', 'Jangan Dibalik', 'Taruh Di Depan Pintu'] }),
      payment_method: field({ name: 'payment_method', label: 'Metode Pembayaran', required: true, buttons: true, options: [{ value: 'CASH_COD', label: 'Tunai (COD)' }, { value: 'BANK_TRANSFER', label: 'Transfer' }], value: 'CASH_COD' }),
    };
    const order_count = stepperField({ name: 'order_count', label: 'Jumlah Pesanan', value: 0, max: 10000 });
    // Ed Shop only (Owner, 21 Okt 2026): kinds of product bought, charged per item above the master limit.
    const item_count = stepperField({ name: 'item_count', label: 'Jumlah Item', value: 0, max: 1000 });
    item_count.root.hidden = true;
    const parkingChoice = field({ name: 'parking', label: 'Parkir', buttons: true, options: PARKING_OPTIONS, value: '0' });
    // "Nominal lain" is a tab; while it is picked, the tab itself becomes the amount input. Any other tab puts it back.
    const customTab = parkingChoice.root.querySelector('[data-value="custom"]') as HTMLElement;
    const parkingInput = h('input', { type: 'number', inputmode: 'numeric', min: '0', max: '50000', step: '1000', placeholder: 'Rp', 'aria-label': 'Nominal Parkir Lain (Rp)' }) as HTMLInputElement;
    const parkingBox = numberStepper(parkingInput, { money: true, tab: true });
    parkingInput.addEventListener('input', () => { if (!parserWriting) draftGuard.edit('parking_amount'); scheduleQuote(); });
    parkingChoice.input.addEventListener('change', () => {
      const picked = parkingChoice.value() === 'custom';
      if (picked && customTab.isConnected) { customTab.replaceWith(parkingBox); parkingInput.focus(); }
      else if (!picked && parkingBox.isConnected) parkingBox.replaceWith(customTab);
      scheduleQuote();
    });
    const recipientName = f.recipient_name;
    const recipientPhone = f.recipient_whatsapp;
    const parkingAmount = (): number => (parkingChoice.value() === 'custom' ? Number(parkingInput.value) || 0 : Number(parkingChoice.value()) || 0);

    attachRegionCombobox(f.destination_region, () => form.regions, regionLoad);

    // Address-derived candidates never mutate a region: only the driver's button click does (ui/region-suggest-ui.ts).
    const regionSuggestion = (address: Field, region: Field): void => attachRegionSuggestion(address, region, () => form.regions.map((item) => item.name), { listeners: regionLoad.listeners });
    regionSuggestion(f.destination_address, f.destination_region);

    // Region master-data indicator: green when the typed name matches an active tariff region (or was set from a
    // known outlet/customer), blue when it looks like new data that will be added. `forceKnown` lets an autofill
    // (outlet match, customer lookup) assert the tone directly instead of relying on the text match.
    function regionStatus(fld: Field, explain: string): (forceKnown?: boolean) => void {
      const hint = h('small', { class: 'ce-hint' }, explain);
      fld.root.append(hint);
      const update = (forceKnown?: boolean) => {
        const value = fld.value();
        hint.className = 'ce-hint';
        if (!value) { hint.textContent = explain; return; }
        const known = forceKnown ?? regionNames.has(value.toLowerCase());
        hint.textContent = known ? 'Wilayah Sudah Ada Di Master Data.' : 'Wilayah Belum Ada Di Master Ongkir. Periksa Ejaan Atau Hubungi Admin.';
        hint.classList.add(known ? 'ce-hint-success' : 'ce-hint-info');
      };
      fld.input.addEventListener('input', () => update());
      regionLoad.listeners.add(() => update());
      return update;
    }
    const destinationRegionStatus = regionStatus(f.destination_region, 'Ketik Atau Pilih Dari Daftar Tarif Aktif. Ongkir Tujuan Dihitung Dari Master Data Region Ini.');

    function syncByTariff(): void {
      f.route.root.hidden = f.tariff_type.value() !== 'NO_LAMKOT';
    }
    // Tipe follows the master data of the first place and the destination (Owner, 21 Okt 2026); the driver can still change it by hand.
    function suggestTariff(): void {
      // More than one NO LAMKOT address, pickups and destinations together, switches the order to NO LAMKOT (Owner, 22 Okt 2026).
      const next = suggestTariffTypeForAddresses(form.regions, stops.map((stop) => stop.region.value()), [f.destination_region.value(), ...activeRecipients().map((item) => item.region.value())]);
      if (!next || next === f.tariff_type.value()) return;
      f.tariff_type.input.value = next;
      f.tariff_type.input.dispatchEvent(new Event('change', { bubbles: true }));
    }
    f.tariff_type.input.addEventListener('change', syncByTariff);
    syncByTariff();

    function unitsForService(code: string): { value: string; label: string }[] {
      const options = form.units.filter((item) => (item.service_family as string) === UNIT_GROUP[code]).map((item) => ({ value: item.name, label: item.name }));
      if (!options.length) return [{ value: 'Pcs', label: 'Pcs' }];
      // Ed Food: Porsi comes first, so the default satuan never lands on another one (Bungkus 21+ = 30%) when the total is 30+ porsi (Cak Ed, 7 Des 2026).
      return code === 'ED_FOOD' ? [...options.filter((item) => item.value === 'Porsi'), ...options.filter((item) => item.value !== 'Porsi')] : options;
    }

    const flagInputs = new Map<string, HTMLButtonElement>();
    const active = new Set(form.charges.map((item) => item.code));
    const switchAmount = new Map<string, HTMLElement>();
    function makeSwitch(code: string, flagName: string, label: string, checked = false): HTMLElement {
      const btn = h('button', { type: 'button', role: 'switch', class: 'ce-switch ce-switch-light', 'aria-checked': String(checked), 'aria-label': label }, h('span', { class: 'ce-switch-knob' })) as HTMLButtonElement;
      flagInputs.set(flagName, btn);
      const amount = h('small', { class: 'ce-switch-item-amount' }, '—');
      switchAmount.set(code, amount);
      btn.addEventListener('click', () => { btn.setAttribute('aria-checked', String(btn.getAttribute('aria-checked') !== 'true')); scheduleQuote(); saveNow(); });
      return h('div', { class: 'ce-switch-item' }, h('span', { class: 'ce-switch-item-label' }, label), btn, amount);
    }
    const flags = h('div', { class: 'ce-switch-group ce-switch-grid' }, CHARGE_SWITCHES.filter((item) => active.has(item.code)).map((item) =>
      makeSwitch(item.code, item.flag, item.label)));

    // Transfer proof: the driver may take it with the camera or pick it from the gallery (Owner decision, 4 Okt 2026).
    const proofCamera = cameraField({ label: 'Bukti Transfer', hint: 'Foto Bukti Transfer Pelanggan (JPG/PNG). Ambil Dari Kamera Atau Pilih Dari Galeri.', allowGallery: true });
    const proofField = proofCamera.root;
    proofField.hidden = true;


    const summary = h('div', { class: 'ce-inline-notice ce-inline-notice-danger', role: 'alert', hidden: true });
    const stats = { pembelian: h('div', { class: 'ce-stat' }), ongkir: h('div', { class: 'ce-stat' }), charge: h('div', { class: 'ce-stat' }), tagihan: h('div', { class: 'ce-stat ce-stat-tagihan' }) };
    const statBlock = (target: HTMLElement, label: string, value: string) => mount(target, h('span', { class: 'ce-stat-label' }, label), h('span', { class: 'ce-stat-value' }, value));
    // The charge breakdown is always visible under Pembelian (Owner, 4 Okt 2026), not hidden behind a fold.
    const chargeBox = h('div', { class: 'ce-quote', 'aria-live': 'polite' });
    const chargeCard = card('Rincian Charge Dan Biaya Tambahan', h('div', { class: 'ce-stack' }, parkingChoice.root, chargeBox));
    const submit = button('PROSES ORDER', { variant: 'primary', large: true, icon: 'check' });

    // ---- Alamat: one block per place on the route (Tambah Outlet/Toko) ------------------------------------
    type Stop = {
      id: number; fold: PlaceFold; note: HTMLElement; match: OutletMatch<Outlet>['kind'] | null; detail: Field; service: Field; quantity: Field; root: HTMLDetailsElement; outlet: SuggestField<Outlet>; address: Field; region: Field; purchase: Field; purchaseRow: HTMLElement; purchaseName: HTMLElement;
      resolvedOutletId: string | null; removeButton: HTMLButtonElement; regionUpdate: (forceKnown?: boolean) => void;
    };
    const stops: Stop[] = [];
    let stopSeq = 0;
    const stopsHost = h('div', { class: 'ce-stack' });
    const purchaseTotalRow = h('div', { class: 'ce-row-between ce-purchase-total' });
    const purchaseList = h('div', { class: 'ce-stack' });
    const familyNow = (): Family => familyOf(f.service_code.value());

    function fillFromOutlet(stop: Stop, known: Outlet): void {
      // Master data wins (Owner, 22 Okt 2026): address and region already typed or parsed are replaced; an empty master field never blanks them.
      if (known.address) stop.address.input.value = capitalizeWords(known.address);
      if (known.region_name) stop.region.input.value = known.region_name;
      for (const item of [stop.address, stop.region]) item.input.dispatchEvent(new Event('input', { bubbles: true }));
      stop.resolvedOutletId = known.id;
      stop.regionUpdate(known.region_name ? true : undefined);
      scheduleQuote();
    }

    function addStop(id = stopSeq += 1): Stop {
      stopSeq = Math.max(stopSeq, id);
      const stopRef: { current: Stop | null } = { current: null };
      const outlet = suggestField<Outlet>({
        name: 'stop' + id + '.outlet', label: OUTLET_LABEL, hint: OUTLET_NAME_FORMAT_HINT, placeholder: 'Ketik Nama, Pilih Yang Ada Atau Buat Baru', capitalize: true, minChars: 2,
        search: async (typed) => {
          // Without signal the outlets already seen on this phone answer instead.
          // Outlets are classified by service (Cak Ed, 1 Des 2026): a Food outlet does not show under Shop.
          const wanted = stopRef.current ? stopCode(stopRef.current, stops.indexOf(stopRef.current)) : f.service_code.value();
          const { data } = await get<{ id: string; name: string }[]>('driver/outlets?q=' + encodeURIComponent(typed) + (wanted === 'ED_FOOD' || wanted === 'ED_SHOP' ? '&service=' + wanted : ''), { timeoutMs: 8000, retry: false }).catch((error: unknown) => {
            if (isUnreachable(error)) return { data: extras.outlets.filter((row) => row.name.toLowerCase().includes(typed.trim().toLowerCase())).slice(0, 10) };
            throw error;
          });
          return data.map((row) => ({ label: row.name, data: extras.outlets.find((known) => known.id === row.id) ?? { id: row.id, name: row.name, address: '', region_name: null } }));
        },
        isExact: (typed, item) => item.label.trim().toLowerCase() === typed.trim().toLowerCase(),
        foundText: 'Toko Ditemukan.', newText: 'Outlet Baru. Cek Lagi Penulisan Namanya.',
        onMatch: (item) => {
          const stop = stopRef.current;
          if (!stop || !host.isConnected) return;
          if (item.data.address) fillFromOutlet(stop, item.data); else stop.resolvedOutletId = item.data.id;
        },
        onCleared: () => {
          const stop = stopRef.current;
          if (!stop) return;
          stop.resolvedOutletId = null;
          stop.address.input.value = ''; stop.region.input.value = '';
          stop.regionUpdate();
          scheduleQuote();
        },
      });
      guardOutletName(outlet);
      const address = addressSuggestions(field({ name: 'stop' + id + '.address', label: pickupTitleFor(f.service_code.value(), familyNow()), required: true, multiline: true, maxlength: 500, capitalize: true }));
      const region = field({ name: 'stop' + id + '.region', label: 'Region Asal', maxlength: 120, capitalize: true });
      attachRegionCombobox(region, () => form.regions, regionLoad);
      regionSuggestion(address, region);
      const regionUpdate = regionStatus(region, 'Ketik Atau Pilih Region Asal Pengambilan Barang.');
      // Each extra outlet or shop can be a different service (Food + Shop on one order, Owner 21 Okt 2026); the charges are priced per service at pickup.
      const service = field({ name: 'stop' + id + '.service', label: 'Layanan Tempat Ini', buttons: true, options: [{ value: 'ED_FOOD', label: 'Ed Food' }, { value: 'ED_SEND', label: 'Ed Send' }, { value: 'ED_SHOP', label: 'Ed Shop' }], value: '' });
      service.root.hidden = true;
      const purchase = stepperField({ name: 'stop' + id + '.purchase', label: 'Total Pembelian', value: 0, step: 1000, money: true, max: 100_000_000 });
      // Order banyak tempat: tiap tempat punya detail pesanannya sendiri (Cak Ed, 1 Jan 2027).
      const detail = field({ name: 'stop' + id + '.detail', label: 'Detail Pesanan', multiline: true, maxlength: 1000, capitalize: true });
      detail.root.hidden = true;
      // Porsi (Food) or order (Shop) at this place; the jumlah order of the whole order is the total over all places (Owner, 22 Okt 2026).
      const quantity = stepperField({ name: 'stop' + id + '.quantity', label: 'Jumlah Pesanan', value: 0, max: 10000 });
      quantity.root.hidden = true;
      const purchaseName = h('strong', null, '');
      const purchaseRow = h('div', { class: 'ce-purchase-row' }, h('div', { class: 'ce-field' }, h('label', null, 'Nama Outlet'), purchaseName), purchase.root);
      const removeButton = button('Hapus Tempat', { variant: 'ghost', size: 'sm', icon: 'x', onClick: () => removeStop(stop) });
      const note = h('div', { class: 'ce-stack ce-outlet-match', hidden: true });
      const fold = placeFold([outlet.root, note, address.root, regionQuick(region), detail.root, service.root, quantity.root, removeButton]);
      const root = fold.root;
      // Editing an address or region by hand means it is no longer the saved outlet's own data.
      outlet.input.addEventListener('input', () => { if (!outlet.results().length && stop.resolvedOutletId && !outlet.value()) stop.resolvedOutletId = null; repaintPurchaseNames(); });
      for (const node of [region.input]) node.addEventListener('input', () => { suggestTariff(); scheduleQuote(); });
      purchase.input.addEventListener('input', () => { repaintPurchaseTotal(); scheduleQuote(); });
      quantity.input.addEventListener('input', () => { repaintOrderTotal(); scheduleQuote(); });
      service.input.addEventListener('change', () => {
        const label = quantity.root.querySelector('label');
        if (label) label.firstChild!.textContent = COUNT_LABEL[service.value() || f.service_code.value()] ?? 'Jumlah Order';
        const detailLabel = stop.detail.root.querySelector('label');
        if (detailLabel && stops.indexOf(stop) > 0) detailLabel.firstChild!.textContent = orderDetailLabel(service.value() || f.service_code.value());
        item_count.root.hidden = !hasShopPlace();
        scheduleQuote();
      });
      const stop: Stop = { id, fold, note, match: null, detail, service, quantity, root, outlet, address, region, purchase, purchaseRow, purchaseName, resolvedOutletId: null, removeButton, regionUpdate };
      stopRef.current = stop;
      // Nama yang diketik ulang bukan lagi outlet yang dikenali dari chat.
      outlet.input.addEventListener('input', () => { if (!parserWriting && stop.match) showMatch(stop, null); });
      for (const type of ['input', 'change']) root.addEventListener(type, () => paintPlaceHead(stop));
      stops.push(stop);
      return stop;
    }
    /** Tempat tambahan yang dibuat dari chat, beserta nama yang ditulis, supaya ikut hilang atau berganti bersama chatnya. */
    const chatStops = new Map<Stop, { chat: string; shown: string }>();
    /** Detail per tempat yang ditulis chat; yang sudah diubah driver tidak ditimpa. */
    const chatDetails = new Map<Stop, string>();
    function fillPlaceDetails(places: readonly { items: readonly string[] }[]): void {
      stops.forEach((stop, index) => {
        const written = chatDetails.get(stop);
        if (written !== undefined && stop.detail.value() !== written) return;
        if (written === undefined && (stop.detail.value() || (index > 0 && !chatStops.has(stop)))) return;
        const text = places.length > 1 ? capitalizeWords((places[index]?.items ?? []).join('\n')) : '';
        stop.detail.input.value = text;
        if (text) chatDetails.set(stop, stop.detail.value()); else chatDetails.delete(stop);
      });
    }
    /** Detail semua tempat menjadi satu teks order; dipakai saat tempatnya lebih dari satu. */
    const perPlaceDetail = (): boolean => familyNow() === 'MARKETPLACE' && stops.length > 1 && !outletAny();
    const detailText = (): string => (perPlaceDetail() ? joinPlaceDetails(stops.map((stop) => ({ name: stop.outlet.value(), detail: stop.detail.value() }))) : f.item_description.value());
    function syncChatPlaces(places: readonly { name: string; items: readonly string[] }[]): void {
      const want = Math.max(1, Math.min(places.length, MAX_STOPS));
      let changed = false;
      // Detail dari chat dikosongkan dulu supaya tidak terbawa ke kolom satu tempat.
      if (places.length < 2) fillPlaceDetails([]);
      while (stops.length > want && chatStops.has(stops[stops.length - 1]!)) { chatStops.delete(stops.pop()!); changed = true; }
      for (let index = 1; index < want; index++) {
        const existing = stops[index];
        if (existing && !chatStops.has(existing)) continue;
        const stop = existing ?? addStop();
        const { outlet, address } = placeParts(places[index]!.name);
        const name = capitalizeWords(outlet);
        // Nama yang sudah diubah driver tidak ditimpa.
        if (existing && chatStops.get(stop)!.shown !== stop.outlet.value()) continue;
        if (existing && chatStops.get(stop)!.chat === name) continue;
        stop.outlet.input.value = name; stop.address.input.value = address ? capitalizeWords(address) : ''; stop.region.input.value = '';
        stop.resolvedOutletId = null;
        showMatch(stop, null);
        chatStops.set(stop, { chat: name, shown: stop.outlet.value() }); changed = true;
      }
      // Banyak tempat dari chat tampil ringkas; dibuka saat perlu.
      if (changed) { paintStops(); if (stops.length > 1) for (const stop of stops) stop.root.open = false; scheduleQuote(); }
      if (places.length > 1) fillPlaceDetails(places);
    }
    function paintPlaceHead(stop: Stop): void {
      const index = stops.indexOf(stop);
      if (index < 0) return;
      const market = familyNow() === 'MARKETPLACE';
      const meta = [stop.outlet.value() || stop.address.value() || 'Belum Diisi', perPlaceDetail() ? detailCount(stop.detail.value()) : null,
        stop.match === 'found' ? 'Terdaftar' : stop.match === 'new' ? 'Outlet Baru' : stop.match === 'choose' ? 'Pilih Outlet' : null,
        market && stop.outlet.value() && !stop.address.value() ? 'Alamat Kosong' : null, stop.address.value() && !stop.region.value() ? 'Region Kosong' : null].filter(Boolean).join(' · ');
      stop.fold.paint(STOP_LABEL[familyNow()] + ' ' + (index + 1), meta, stops.length > 1);
    }
    function showMatch(stop: Stop, match: OutletMatch<Outlet> | null): void {
      stop.match = match?.kind ?? null;
      outletMatchNote(stop.note, match, (chosen) => {
        // Pilihan driver menang atas chat yang dibaca ulang.
        stop.outlet.input.value = chosen.name;
        if (stops.indexOf(stop) === 0) for (const key of ['pickup_outlet_name', 'pickup_address', 'origin_region']) draftGuard.edit(key);
        const written = chatStops.get(stop);
        if (written) written.shown = stop.outlet.value();
        fillFromOutlet(stop, chosen);
        showMatch(stop, { kind: 'found', outlet: chosen });
        saveNow();
      });
      paintPlaceHead(stop);
    }
    async function searchOutlets(name: string, wanted: string): Promise<Outlet[]> {
      const service = wanted === 'ED_FOOD' || wanted === 'ED_SHOP' ? '&service=' + wanted : '';
      const search = (typed: string) => get<Outlet[]>('driver/outlets?q=' + encodeURIComponent(typed) + service, { timeoutMs: 8000, retry: false }).then((result) => result.data);
      // Kata pertama menjaring semua cabang merek itu; bila hasilnya terpotong, nama lengkapnya dicari juga.
      const first = name.split(/\s+/)[0]!;
      let rows: Outlet[];
      try {
        rows = await search(first.length >= 3 ? first : name);
        if (rows.length >= 30) rows = [...rows, ...await search(name)];
      } catch (error) {
        if (!isUnreachable(error)) throw error;
        rows = extras.outlets;
      }
      return [...new Map(rows.map((row) => [row.id, { ...row, address: row.address === '-' ? '' : row.address }])).values()];
    }
    /** Outlet yang ditulis chat dicocokkan dengan daftar; yang jelas mengisi alamat dan region sendiri. */
    async function matchStop(stop: Stop, street: string): Promise<void> {
      const name = stop.outlet.value();
      if (name.length < 2) { showMatch(stop, null); return; }
      let rows: Outlet[];
      try { rows = await searchOutlets(name, stopCode(stop, stops.indexOf(stop))); } catch { return; }
      if (!host.isConnected || !stops.includes(stop) || stop.outlet.value() !== name) return;
      const match = matchOutlet(name, street, rows);
      stop.resolvedOutletId = match.kind === 'found' ? match.outlet.id : null;
      if (match.kind === 'found') {
        const { address, region_name: region } = match.outlet;
        // Yang sudah diketik driver tidak ditimpa; jalan yang ditulis chat diganti alamat tersimpan.
        parserWriting = true;
        try {
          if (address && (!stop.address.value() || stop.address.value().toLowerCase() === street.toLowerCase())) { stop.address.input.value = capitalizeWords(address); stop.address.input.dispatchEvent(new Event('input', { bubbles: true })); }
          if (region && !stop.region.value()) { stop.region.input.value = region; stop.region.input.dispatchEvent(new Event('input', { bubbles: true })); stop.regionUpdate(true); }
        } finally { parserWriting = false; }
        scheduleQuote(); saveNow();
      }
      showMatch(stop, match);
    }
    function removeStop(stop: Stop): void {
      const index = stops.indexOf(stop);
      if (index <= 0) return;
      stops.splice(index, 1);
      paintStops(); scheduleQuote(); saveNow();
    }
    function repaintPurchaseTotal(): void {
      const total = stops.reduce((sum, stop) => sum + (Number(stop.purchase.value()) || 0), 0);
      mount(purchaseTotalRow, h('strong', null, 'Total Pembelian'), h('strong', null, rupiah(total)));
    }
    function repaintPurchaseNames(): void {
      stops.forEach((stop, index) => { const name = stop.outlet.value() || STOP_LABEL.MARKETPLACE + ' ' + (index + 1); if (stop.purchaseName.textContent !== name) stop.purchaseName.textContent = name; });
    }
    function repaintPurchases(): void {
      repaintPurchaseNames();
      mount(purchaseList, stops.map((stop) => stop.purchaseRow));
      repaintPurchaseTotal();
    }
    const addStopButton = button('Tambah Tempat', { icon: 'plus', full: true, onClick: () => { if (stops.length >= MAX_STOPS) { toast('Maksimal ' + MAX_STOPS + ' Tempat Per Order.', 'info'); return; } addStop(); paintStops(); scheduleQuote(); saveNow(); } });
    const pickupCardTitle = h('h3', null, PICKUP_LABEL.RIDE);
    // Outlet Menyusul (Cak Ed, 29 Nov 2026): the customer leaves the outlet to the driver. Only the search region is filled now; the outlet is set with Tetapkan Outlet once found.
    const outletMode = field({ name: 'outlet_mode', label: 'Outlet / Toko', buttons: true, options: [{ value: 'SET', label: 'Sudah Ditentukan' }, { value: 'ANY', label: 'Terserah' }], value: 'SET' });
    outletMode.root.hidden = true;
    const outletAny = (): boolean => !outletMode.root.hidden && outletMode.value() === 'ANY';
    const anyHint = h('small', { class: 'ce-hint ce-desc-hide', hidden: true }, 'Pelanggan Menyerahkan Pilihan Outlet Ke Anda. Isi Region Tempat Anda Mulai Mencari. Setelah Order Diproses, Tekan Mulai Mencari Outlet, Lalu Tetapkan Outlet Saat Sudah Ketemu. Ongkir Sementara Dihitung Dari Region Ini.');
    const pickupCard = h('section', { class: 'ce-card' }, h('header', { class: 'ce-card-head' }, pickupCardTitle), h('div', { class: 'ce-card-body' }, outletMode.root, anyHint, stopsHost, addStopButton));
    const purchaseCard = card('Pembelian', h('div', { class: 'ce-stack' }, purchaseList, purchaseTotalRow, h('small', { class: 'ce-hint ce-desc-hide' }, 'Total Pembelian Semua Outlet Ditagihkan Ke Pelanggan. Setoran Tetap Dari Ongkos Kirim.')));

    function paintStops(): void {
      const family = familyNow();
      const marketplaceOrder = ['ED_FOOD', 'ED_SHOP'].includes(f.service_code.value());
      outletMode.root.hidden = !marketplaceOrder;
      if (!marketplaceOrder && outletMode.value() !== 'SET') outletMode.input.value = 'SET';
      const any = outletAny();
      anyHint.hidden = !any;
      addStopButton.hidden = any;
      pickupCardTitle.textContent = pickupTitleFor(f.service_code.value(), family);
      addStopButton.lastChild!.textContent = f.service_code.value() === 'ED_SEND' ? 'Tambah Alamat Asal' : ADD_STOP_LABEL[family];
      stops.forEach((stop, index) => {
        stop.removeButton.hidden = index === 0;
        // Only an extra place of a Food or Shop order picks its own service; it defaults to the order's service.
        // An Ed Send order can also stop at an Ed Shop place to buy something on the way (Owner, 21 Okt 2026).
        const orderCode = f.service_code.value();
        // Owner, 1 Nov 2026: a Food, Shop or Send order can add a place of any of the three services.
        const stopServices = family === 'MARKETPLACE' || orderCode === 'ED_SEND' ? ['ED_FOOD', 'ED_SHOP', 'ED_SEND'] : [];
        stop.service.root.hidden = index === 0 || !stopServices.length;
        stop.service.root.querySelectorAll<HTMLElement>('[data-value]').forEach((choice) => { choice.hidden = !stopServices.includes(choice.dataset['value'] ?? ''); });
        if (stopServices.length && !stopServices.includes(stop.service.value())) { stop.service.input.value = orderCode; stop.service.input.dispatchEvent(new Event('change')); }
        stop.outlet.root.hidden = family !== 'MARKETPLACE' || (index === 0 && any);
        stop.address.root.hidden = index === 0 && any;
        const regionLabel = stop.region.root.querySelector('label');
        if (regionLabel) regionLabel.firstChild!.textContent = index === 0 && any ? 'Region Pencarian' : 'Region Asal';
        stop.quantity.root.hidden = true;
        const countText = stop.quantity.root.querySelector('label');
        if (countText) countText.firstChild!.textContent = COUNT_LABEL[index === 0 ? orderCode : stop.service.value() || orderCode] ?? 'Jumlah Order';
        const addressLabel = stop.address.root.querySelector('label');
        if (addressLabel) addressLabel.firstChild!.textContent = pickupTitleFor(f.service_code.value(), family);
      });
      // Satu tempat memakai kolom detail di bawah; lebih dari satu, tiap tempat punya kolomnya sendiri. Isiannya ikut pindah.
      const multi = perPlaceDetail();
      const first = stops[0];
      if (first) {
        if (multi && f.item_description.value() && !first.detail.value()) { first.detail.input.value = f.item_description.value(); f.item_description.input.value = ''; }
        else if (!multi && stops.length === 1 && first.detail.value() && !f.item_description.value()) { f.item_description.input.value = first.detail.value(); first.detail.input.value = ''; chatDetails.delete(first); }
      }
      stops.forEach((stop, index) => {
        stop.detail.root.hidden = !multi;
        const detailLabel = stop.detail.root.querySelector('label');
        if (detailLabel) detailLabel.firstChild!.textContent = orderDetailLabel(index > 0 && stop.service.value() ? stop.service.value() : f.service_code.value());
      });
      f.item_description.root.hidden = multi || (family === 'RIDE' && !f.item_description.value());
      mount(stopsHost, stops.map((stop) => stop.root));
      stops.forEach(paintPlaceHead);
      item_count.root.hidden = !hasShopPlace();
      purchaseCard.hidden = true; // Poin 1: Pembelian diisi di popup Pesanan Diambil.
      repaintPurchases();
      repaintOrderTotal();
    }

    // ---- Penerima: an Ed Send order can deliver to several places (Tambah tempat) and every recipient has their own Validasi Barang ----
    type CheckSlot = { check: ItemCheck | null; hint: ItemSizeHint | null; summary: HTMLElement; block: HTMLElement };
    function makeCheckSlot(): CheckSlot {
      const slot: CheckSlot = { check: null, hint: null, summary: h('div', { class: 'ce-inline-notice', role: 'status', hidden: true }), block: h('div', { class: 'ce-stack' }) };
      mount(slot.block, button('Validasi Barang', { icon: 'camera', full: true, onClick: () => {
        openItemCheckDialog({ tiers: form.item_size_tiers, initial: slot.check, hideDimensions: !needsDimensions(f.order_unit.value()), onSaved: (check, hint) => { slot.check = check; slot.hint = hint; drawCheckSlot(slot); scheduleQuote(); } });
      } }), slot.summary);
      return slot;
    }
    function drawCheckSlot(slot: CheckSlot): void {
      const check = slot.check;
      slot.summary.hidden = !check;
      if (!check) return;
      const hint = slot.hint ?? itemSizeHint(form.item_size_tiers, check);
      mount(slot.summary, h('div', null, 'Barang Tervalidasi: ' + check.size_class.toLowerCase() + ' · ' + check.length_cm + '×' + check.width_cm + '×' + check.height_cm + ' cm · ' + check.weight_kg + ' kg'),
        h('strong', null, 'Charge Ukuran/Berat: ' + rupiah(hint.charge) + (hint.ratio_percent > 0 ? ' Atau ' + hint.ratio_percent + '% Ongkir (Yang Lebih Besar)' : '')),
        button('Hapus Validasi', { variant: 'ghost', size: 'sm', icon: 'x', onClick: () => { slot.check = null; slot.hint = null; drawCheckSlot(slot); scheduleQuote(); } }));
    }
    const mainCheck = makeCheckSlot();
    type Recipient = { id: number; name: Field; phone: Field; address: Field; region: Field; slot: CheckSlot; root: HTMLElement; heading: HTMLElement };
    const recipients: Recipient[] = [];
    let recipientSeq = 0;
    const MAX_RECIPIENTS = 9;
    const recipientsHost = h('div', { class: 'ce-stack' });
    const activeRecipients = (): Recipient[] => (f.service_code.value() === 'ED_SEND' ? recipients : []);
    const checkSlots = (): CheckSlot[] => (f.service_code.value() === 'ED_SEND' ? [mainCheck, ...recipients.map((item) => item.slot)] : []);
    const mainRecipientHeading = h('strong', { class: 'ce-stop-title', hidden: true }, 'Penerima 1');
    function addRecipient(id = recipientSeq += 1): Recipient {
      recipientSeq = Math.max(recipientSeq, id);
      const name = field({ name: 'rcpt' + id + '.name', label: 'Nama Penerima', maxlength: 120, capitalize: true });
      const phone = field({ name: 'rcpt' + id + '.whatsapp', label: 'WhatsApp Penerima (Opsional)', type: 'tel', maxlength: 30, inputmode: 'tel' });
      const address = addressSuggestions(field({ name: 'rcpt' + id + '.address', label: 'Alamat Tujuan', required: true, multiline: true, maxlength: 500, capitalize: true }));
      const region = field({ name: 'rcpt' + id + '.region', label: 'Region Tujuan', required: true, maxlength: 120, capitalize: true });
      attachRegionCombobox(region, () => form.regions, regionLoad);
      regionSuggestion(address, region);
      regionStatus(region, 'Ketik Atau Pilih Dari Daftar Tarif Aktif. Ongkir Tempat Ini Dihitung Dari Master Data Region Ini.');
      const slot = makeCheckSlot();
      const heading = h('strong', { class: 'ce-stop-title' });
      const removeButton = button('Hapus', { variant: 'ghost', size: 'sm', icon: 'x', onClick: () => { recipients.splice(recipients.indexOf(item), 1); paintRecipients(); suggestTariff(); scheduleQuote(); saveNow(); } });
      const root = h('div', { class: 'ce-stop' }, h('div', { class: 'ce-row-between' }, heading, removeButton), name.root, phone.root, address.root, regionQuick(region), slot.block);
      const item: Recipient = { id, name, phone, address, region, slot, root, heading };
      region.input.addEventListener('input', () => { suggestTariff(); scheduleQuote(); });
      recipients.push(item);
      return item;
    }
    function paintRecipients(): void {
      mainRecipientHeading.hidden = recipients.length === 0;
      recipients.forEach((item, index) => { item.heading.textContent = 'Penerima ' + (index + 2); });
      mount(recipientsHost, recipients.map((item) => item.root));
    }
    const addRecipientButton = button('Tambah Tempat', { icon: 'plus', full: true, onClick: () => {
      if (recipients.length >= MAX_RECIPIENTS) { toast('Maksimal ' + (MAX_RECIPIENTS + 1) + ' Penerima Per Order.', 'info'); return; }
      addRecipient(); paintRecipients(); scheduleQuote(); saveNow();
    } });

    // ---- Pricing ----------------------------------------------------------------------------------------
    const flagValue = (name: string): boolean => flagInputs.get(name)?.getAttribute('aria-checked') === 'true';
    const purchaseTotal = (): number => (familyNow() === 'MARKETPLACE' ? stops.reduce((sum, stop) => sum + (Number(stop.purchase.value()) || 0), 0) : 0);
    // Food and Shop count porsi/order per place and the jumlah order is the total of all places (Owner, 22 Okt 2026); Send and rides use the one field.
    // Jumlah Item is asked whenever a Shop place is on the order, whether it is the order's own service or an added place (Owner, 1 Nov 2026).
    function hasShopPlace(): boolean { return f.service_code.value() === 'ED_SHOP' || (familyNow() === 'MARKETPLACE' || f.service_code.value() === 'ED_SEND' ? stops.some((stop, index) => index > 0 && stop.service.value() === 'ED_SHOP') : false); }
    const stopCode = (stop: Stop, index: number): string => (index === 0 ? f.service_code.value() : stop.service.value() || f.service_code.value());
    // Jumlah Item of a Food/Shop order is the Shop rows' count; Send and rides keep the separate field.
    const itemCountTotal = (): number => (familyNow() === 'MARKETPLACE' ? stops.reduce((sum, stop, index) => sum + (stopCode(stop, index) === 'ED_SHOP' ? Number(stop.quantity.value()) || 0 : 0), 0) : Number(item_count.value()) || 0);
    const orderCountTotal = (): number => (familyNow() === 'MARKETPLACE' ? stops.reduce((sum, stop) => sum + (Number(stop.quantity.value()) || 0), 0) : Number(order_count.value()) || 0);
    const orderTotalHint = h('small', { class: 'ce-hint', hidden: true });
    parkingChoice.root.after(orderTotalHint);
    function repaintOrderTotal(): void {
      orderTotalHint.hidden = familyNow() !== 'MARKETPLACE';
      orderTotalHint.textContent = 'Total Jumlah Order Semua Tempat: ' + orderCountTotal() + '. Charge jumlah order dihitung dari total ini.';
    }
    const pricing = () => ({
      service_code: f.service_code.value(), tariff_type: f.tariff_type.value(), route: f.route.value(), order_count: orderCountTotal(), item_count: hasShopPlace() ? itemCountTotal() : 0, extra_stops: stops.length - 1, waiting_minutes: 0, parking_amount: parkingAmount(),
      rain: flagValue('rain'), round_trip: flagValue('round_trip'),
    });
    const numbersOf = (slot: CheckSlot) => (slot.check ? { length_cm: slot.check.length_cm, width_cm: slot.check.width_cm, height_cm: slot.check.height_cm, weight_kg: slot.check.weight_kg } : null);
    const regionPart = (value: string): { region_name?: string } => (value.length >= 2 ? { region_name: value } : {});

    function drawQuote(quote: Quote | ApiError | null): void {
      const box = chargeBox;
      if (!quote) {
        // Without a destination the server cannot quote delivery yet, but the item-size charge is already known locally.
        const itemCharge = checkSlots().reduce((sum, slot) => sum + (slot.hint && !slot.hint.error ? slot.hint.charge : 0), 0);
        statBlock(stats.pembelian, 'Pembelian', rupiah(purchaseTotal())); statBlock(stats.ongkir, 'Ongkir', rupiah(0)); statBlock(stats.charge, 'Charge', rupiah(itemCharge)); statBlock(stats.tagihan, 'Tagihan', rupiah(purchaseTotal() + itemCharge));
        mount(box, h('small', { class: 'ce-hint' }, 'Isi Region Tujuan Untuk Melihat Estimasi Ongkir.'));
      } else if ('lines' in quote) {
        statBlock(stats.pembelian, 'Pembelian', rupiah(quote.product_subtotal ?? 0));
        statBlock(stats.ongkir, 'Ongkir', rupiah(quote.delivery_fee));
        statBlock(stats.charge, 'Charge', rupiah(quote.additional_charge));
        statBlock(stats.tagihan, 'Tagihan', rupiah(quote.total_amount));
        mount(box, ...quote.lines.map((line) => h('div', { class: 'ce-quote-line' }, h('span', null, lineLabel(line)), h('strong', null, lineMoney(line)))),
          h('div', { class: 'ce-quote-total' }, h('span', null, 'Total Tagihan Pelanggan'), h('strong', null, rupiah(quote.total_amount))),
          h('small', { class: 'ce-hint' }, 'Setoran Anda ' + quote.commission_percent + '% Dari Ongkos Kirim = ' + rupiah(quote.commission_amount) + '. Angka final dihitung ulang server saat order dibuat.'));
        for (const [code, node] of switchAmount) { const line = quote.lines.find((item) => item.code === code); node.textContent = line ? '+' + rupiah(line.amount) : '—'; }
      } else mount(box, h('div', { class: 'ce-quote-error' }, icon('alert', { size: 16 }), quote.message));
    }

    function scheduleQuote(): void {
      window.clearTimeout(quoteTimer);
      quoteTimer = window.setTimeout(() => {
        const destination = f.destination_region.value();
        if (destination.length < 2) { drawQuote(null); return; }
        void suggestRoute();
        const token = ++quoteToken;
        const numbers = f.service_code.value() === 'ED_SEND' ? numbersOf(mainCheck) : null;
        const extraDestinations = activeRecipients().map((item) => ({ ...regionPart(item.region.value()), ...(numbersOf(item.slot) ? { item_check: numbersOf(item.slot) } : {}) }));
        const marketplace = familyNow() === 'MARKETPLACE';
        const origin = stops[0]?.region.value();
        const selectedPhone = customerRole.value() === 'OTHER' ? otherPhone.value() : f.service_code.value() === 'ED_SEND' && customerRole.value() === 'RECIPIENT' ? recipientPhone.value() : customerPhone.value();
        void post<Quote>('driver/orders/quote', {
          ...pricing(), order_unit: f.order_unit.value() || 'Pcs', destination_region: destination, items: [],...(purchaseTotal() > 0 ? { purchase_amount: purchaseTotal() } : {}), ...(numbers ? { item_check: numbers } : {}),
          places: stops.map((stop, index) => ({ ...(index > 0 && stop.service.value() ? { service_code: stop.service.value() } : {}), ...regionPart(stop.region.value()), ...(marketplace && Number(stop.quantity.value()) > 0 ? { quantity: Number(stop.quantity.value()) } : {}) })),
          ...(extraDestinations.length ? { extra_destinations: extraDestinations } : {}),
          ...(Boolean(draftWhatsapp(selectedPhone)) ? { customer_whatsapp: selectedPhone } : {}), ...(origin ? { origin_region: origin } : {}),
        }).then(
          ({ data }) => { if (token === quoteToken) drawQuote(data); },
          (error: ApiError) => { if (token === quoteToken) drawQuote(error); },
        );
      }, 450);
    }
    // Rute by the system (Cak Ed, 8 Des 2026): from the regions only; the driver can still change it, and a change by hand stops the automatic filling.
    const routeHint = h('small', { class: 'ce-hint ce-ship-keep', hidden: true, 'aria-live': 'polite' });
    f.route.root.append(routeHint);
    let routeTouched = false;
    let suggestToken = 0;
    f.route.root.addEventListener('click', (event) => { if (event.isTrusted) { routeTouched = true; routeHint.textContent = 'Rute Dipilih Driver.'; } });
    async function suggestRoute(): Promise<void> {
      const origin = stops[0]?.region.value() ?? '';
      const destination = f.destination_region.value();
      const mine = ++suggestToken;
      if (f.tariff_type.value() !== 'NO_LAMKOT' || origin.length < 2 || destination.length < 2) { routeHint.hidden = true; return; }
      const extraRegions = [...stops.slice(1).map((stop) => stop.region.value()), ...activeRecipients().map((item) => item.region.value())].filter((value) => value.length >= 2);
      try {
        const { data } = await post<{ main_route: { route: 'BEDA_ARAH' | 'SEARAH' | 'SEJALAN'; basis: string } | null }>('driver/orders/route-suggest', { service_code: f.service_code.value(), origin_region: origin, destination_region: destination, extra_regions: extraRegions });
        if (mine !== suggestToken || !data.main_route) { routeHint.hidden = true; return; }
        const names = { BEDA_ARAH: 'Beda Arah', SEARAH: 'Searah', SEJALAN: 'Sejalan' };
        routeHint.hidden = false;
        if (routeTouched) { routeHint.textContent = 'Saran Sistem: ' + names[data.main_route.route] + '. Rute Dipilih Driver.'; return; }
        routeHint.textContent = 'Saran Sistem: ' + names[data.main_route.route] + (data.main_route.basis === 'JALAN' ? ' (Rute Jalan)' : ' (Perkiraan Garis Lurus)') + '. Bisa Diganti.';
        if (f.route.value() !== data.main_route.route) { f.route.input.value = data.main_route.route; f.route.input.dispatchEvent(new Event('change', { bubbles: true })); }
      } catch { if (mine === suggestToken) routeHint.hidden = true; }
    }
    f.destination_region.input.addEventListener('input', () => suggestTariff());
    for (const item of [f.service_code, f.tariff_type, f.route, f.destination_region] as Field[]) { item.input.addEventListener('input', scheduleQuote); item.input.addEventListener('change', scheduleQuote); }
    order_count.input.addEventListener('input', scheduleQuote);
    order_count.input.addEventListener('change', () => { if (f.service_code.value() === 'ED_BIKE' && !(Number(order_count.value()) >= 1)) { order_count.input.value = '1'; scheduleQuote(); } });
    item_count.input.addEventListener('input', scheduleQuote);

    // ---- Pelanggan: WhatsApp suggestions from 4 digits, green/orange hint, autofill and reset -------------
    // The found customer is remembered so that switching Pengirim / Penerima / Lainnya moves the saved address and region to the matching place (Owner, 23 Nov 2026).
    let matchedCustomer: CustomerHit | null = null;
    type Place = { address: Field; region: Field; update: (forceKnown?: boolean) => void };
    const sameText = (left: string, right: string): boolean => left.trim().toLowerCase() === right.trim().toLowerCase();
    const destinationPlace = (): Place => ({ address: f.destination_address, region: f.destination_region, update: destinationRegionStatus });
    const pickupPlace = (): Place | null => { const stop = stops[0]; return stop ? { address: stop.address, region: stop.region, update: stop.regionUpdate } : null; };
    /** Where the saved customer's own address belongs for the current service and role. */
    const customerPlace = (): Place | null => {
      if (f.service_code.value() !== 'ED_SEND') return destinationPlace();
      const role = customerRole.value();
      return role === 'SENDER' ? pickupPlace() : role === 'RECIPIENT' ? destinationPlace() : null;
    };
    const fireInput = (...items: Field[]) => { for (const item of items) item.input.dispatchEvent(new Event('input', { bubbles: true })); };
    const putCustomerPlace = (hit: CustomerHit, place: Place | null) => {
      if (!place) return;
      if (hit.address) place.address.input.value = capitalizeWords(hit.address);
      if (hit.region_name) place.region.input.value = hit.region_name;
      fireInput(place.address, place.region);
      place.update(hit.region_name ? true : undefined);
    };
    // Only values that came from the customer are removed again; anything the driver typed by hand stays.
    const removeCustomerPlace = (hit: CustomerHit, place: Place | null) => {
      if (!place) return;
      if (hit.address && sameText(place.address.value(), capitalizeWords(hit.address))) { place.address.input.value = ''; fireInput(place.address); }
      if (hit.region_name && sameText(place.region.value(), hit.region_name)) { place.region.input.value = ''; fireInput(place.region); }
      place.update();
    };
    let placedAt: Place | null = null;
    let placedRecipient = false;
    const syncCustomerRole = (): void => {
      const hit = matchedCustomer;
      if (!hit || f.service_code.value() !== 'ED_SEND') return;
      const next = customerPlace();
      const asRecipient = customerRole.value() === 'RECIPIENT';
      if (placedAt && placedAt.address !== next?.address) removeCustomerPlace(hit, placedAt);
      if (placedRecipient && !asRecipient) {
        if (recipientName.value() && sameText(recipientName.value(), capitalizeWords(hit.name))) { recipientName.input.value = ''; fireInput(recipientName); }
        if (recipientPhone.value() && phoneDigits(recipientPhone.value()) === phoneDigits(hit.whatsapp)) { recipientPhone.input.value = ''; fireInput(recipientPhone); }
      }
      putCustomerPlace(hit, next);
      if (asRecipient) {
        if (!recipientName.value()) { recipientName.input.value = capitalizeWords(hit.name); fireInput(recipientName); }
        if (!recipientPhone.value()) { recipientPhone.input.value = localPhone(hit.whatsapp); fireInput(recipientPhone); }
      }
      placedAt = next;
      placedRecipient = asRecipient;
      scheduleQuote();
    };
    const clearCustomerFields = () => {
      matchedCustomer = null; placedAt = null; placedRecipient = false;
      for (const item of [f.customer_name, f.destination_address, f.destination_region]) { item.input.value = ''; item.input.dispatchEvent(new Event('input', { bubbles: true })); }
      const pickup = pickupPlace();
      if (pickup) { pickup.address.input.value = ''; pickup.region.input.value = ''; fireInput(pickup.address, pickup.region); pickup.update(); }
      destinationRegionStatus();
      scheduleQuote();
    };
    const fillCustomer = (hit: CustomerHit) => {
      // Master data wins (Owner, 22 Okt 2026): what is stored for the customer replaces typed or parsed values; empty master fields keep them.
      matchedCustomer = hit;
      f.customer_name.input.value = capitalizeWords(hit.name);
      fireInput(f.customer_name);
      placedAt = null; placedRecipient = false;
      if (f.service_code.value() === 'ED_SEND') syncCustomerRole();
      else { placedAt = destinationPlace(); putCustomerPlace(hit, placedAt); }
      scheduleQuote();
    };
    const customerPhone = suggestField<CustomerHit>({
      name: 'customer_whatsapp', label: 'Nomor WhatsApp Pelanggan', type: 'tel', inputmode: 'tel', required: true, placeholder: 'Contoh: 081234567890', maxlength: 20,
      measure: (typed) => typed.replace(/\D/g, '').length, minChars: 4,
      search: async (typed) => {
        const { data } = await getCached<CustomerHit[]>('driver/customers/search?q=' + encodeURIComponent(typed), 8000).catch((error: unknown) => {
          if (isUnreachable(error)) return { data: [] as CustomerHit[] };
          throw error;
        });
        return data.map((row) => ({ label: row.name, detail: localPhone(row.whatsapp), data: row }));
      },
      isExact: (typed, item) => phoneDigits(typed) === phoneDigits(item.data.whatsapp),
      display: (item) => localPhone(item.data.whatsapp),
      foundText: 'Pelanggan Ditemukan', newText: 'Pelanggan Baru Nih',
      onMatch: (item) => fillCustomer(item.data),
      onCleared: clearCustomerFields,
    });
    const otherName = field({ name: 'other_customer_name', label: 'Nama Pelanggan Yang Memesan', maxlength: 120, capitalize: true });
    const otherPhone = field({ name: 'other_customer_whatsapp', label: 'Nomor WhatsApp Pelanggan Yang Memesan', type: 'tel', inputmode: 'tel', maxlength: 30 });
    const deliveryFeePayer = field({ name: 'delivery_fee_payer', label: 'Pembayaran Ongkir', buttons: true, options: [{ value: 'SENDER', label: 'Pengirim' }, { value: 'RECIPIENT', label: 'Penerima' }] });
    const roleField = (send: boolean) => field({ name: 'customer_role', label: 'Pelanggan (Pemilik Riwayat, Reward, Dan Invoice)', required: true, buttons: true,
      options: send ? [{ value: 'SENDER', label: 'Pengirim' }, { value: 'RECIPIENT', label: 'Penerima' }, { value: 'OTHER', label: 'Lainnya' }] : [{ value: 'CUSTOMER', label: 'Pelanggan' }, { value: 'OTHER', label: 'Lainnya' }],
      value: send ? 'SENDER' : 'CUSTOMER' });
    let roleIsSend = f.service_code.value() === 'ED_SEND';
    let customerRole = roleField(roleIsSend);
    function syncOtherCustomer(): void {
      const other = customerRole.value() === 'OTHER';
      otherName.root.hidden = otherPhone.root.hidden = !other;
      otherName.input.required = otherPhone.input.required = other;
    }
    customerRole.input.addEventListener('change', syncOtherCustomer);
    customerRole.input.addEventListener('change', syncCustomerRole);
    syncOtherCustomer();
    otherPhone.input.addEventListener('input', scheduleQuote);
    recipientPhone.input.addEventListener('input', scheduleQuote);

    const parseText = field({ name: 'chat', label: 'Chat Pelanggan', multiline: true, maxlength: 4000, placeholder: 'Tempel Chat WhatsApp Pelanggan Di Sini…' });
    const parseNote = h('div', { class: 'ce-inline-notice', role: 'status', hidden: true });
    const chatTarget = (key: string): Field | undefined => {
      const stop = stops[0];
      if (key === 'order_count') return familyNow() === 'MARKETPLACE' ? stop?.quantity : order_count;
      const elsewhere: Record<string, Field | undefined> = { customer_whatsapp: customerPhone, delivery_fee_payer: deliveryFeePayer, pickup_address: stop?.address, pickup_outlet_name: stop?.outlet, origin_region: stop?.region, purchase_amount: stop?.purchase, parking_amount: parkingChoice };
      return key in elsewhere ? elsewhere[key] : (f as Record<string, Field>)[key];
    };
    /** Isian yang ditulis dari chat dan isi kolomnya sebelum itu, supaya sisa chat pelanggan A tidak ikut ke order pelanggan B. */
    let fromChat = new Map<Field['input'], { key: string; before: string; written: string }>();
    let chatRead = false;
    /** Sudah ada chat yang diterapkan: chat berikutnya (atau ubahannya) menentukan semua kolom yang bisa diisi dari chat. */
    let applied = false;
    const chatDefaults = new Map<string, string>();
    let pickedRegion: { text: string; value: string } | null = null;
    // Parsing runs by itself once chat is pasted (Owner, 6 Okt 2026): no separate "Isi form otomatis" button.
    const CHAT_COLUMNS = ['customer_name', 'customer_whatsapp', 'recipient_name', 'recipient_whatsapp', 'delivery_fee_payer', 'pickup_outlet_name', 'pickup_address', 'origin_region', 'destination_address', 'destination_region', 'item_description', 'notes', 'payment_method', 'purchase_amount', 'parking_amount', 'order_count', 'order_unit'];
    /** Kolom yang tidak disebut chat kembali ke isi awalnya. */
    function clearColumns(keep: ReadonlySet<Field['input']>, generation: number, skip: readonly string[] = []): void {
      for (const key of CHAT_COLUMNS) {
        const node = chatTarget(key)?.input; const initial = chatDefaults.get(key) ?? '';
        if (!node || keep.has(node) || skip.includes(key) || node.value === initial || !draftGuard.accept(generation, key)) continue;
        if (key === 'parking_amount') { node.value = initial; node.dispatchEvent(new Event('change', { bubbles: true })); } else putChat(node, key, initial);
      }
    }
    function clearChat(): void {
      pendingRegionApplications = [];
      parseText.setError(null);
      parseNote.hidden = true;
      chatRead = false; pickedRegion = null;
      if (!applied) return;
      syncChatPlaces([]);
      if (stops[0]) showMatch(stops[0], null);
      draftGuard.release(['service_code']);
      const generation = draftGuard.begin();
      parserWriting = true;
      try { clearColumns(new Set(), generation); } finally { parserWriting = false; }
      for (const part of [f.customer_name, customerPhone, recipientName, recipientPhone, stops[0]?.outlet, stops[0]?.address, stops[0]?.region, f.destination_address, f.destination_region, f.notes, f.payment_method, deliveryFeePayer, stops[0]?.purchase]) part?.root.querySelector(':scope > .ce-chat-mark')?.remove();
      fromChat = new Map(); applied = false;
      scheduleQuote(); saveNow();
    }
    const runParse = (): void => {
      const text = parseText.value();
      parseText.setError(null);
      const generation = draftGuard.begin();
      pendingRegionApplications = [];
      if (text.length < 10) { parseText.setError('Tempel Chat Minimal 10 Karakter.'); return; }
      const available = form.services.map(service => service.code);
      const detected = detectOrderService(text, available);
      // Ed Food and Ed Shop share one template: only a known outlet with a set family settles it (Cak Ed, 24 Nov 2026).
      const outletService = !detected.code && !detected.conflict && detected.family === 'MARKETPLACE' ? marketplaceServiceFromOutlets(text, extras.outlets) : null;
      const classification = outletService && available.includes(outletService) ? { ...detected, code: outletService } : detected;
      const activeService = (draftGuard.protected('service_code') ? f.service_code.value() : null) || classification.code;
      if (!activeService) { chatRead = false; askService(classification); return; }
      // AI hanya cadangan terakhir (Cak Ed, 23-24 Des 2026): diminta setelah pembacaan di HP tampil dan ternyata belum lengkap.
      const mirror = applied;
      let answer: ParsedChat | null = null;
      let ai: 'idle' | 'waiting' | 'done' | 'failed' = 'idle';

      const applyChat = (): void => {
        if (!host.isConnected || !draftGuard.accept(generation, '')) return;
        const regionsReady = form.regions.length > 0;
        const draft = readOrderChat(text, activeService, { available, regions: regionsReady ? regionIndex(form.regions.map(region => region.name), form.regions.filter(region => region.tariff_types.includes('LAMKOT')).map(region => region.name)) : null });
        if (pickedRegion?.text === text) draft.fields.destination_region = pickedRegion.value;
        const read = answer ? { ...draft.fields, ...aiFields(draft.fields, answer, activeService) } : draft.fields;
        const ride = familyOf(activeService) === 'RIDE';
        const { item_description: detail, notes, ...rest } = read;
        // Cak Ed, 1 Jan 2027: pesanan/belanja/barang mengisi kolom detailnya sendiri; info penumpang tetap di Catatan.
        // Banyak tempat: detailnya mengisi kolom tiap tempat, bukan satu kolom gabungan.
        const perPlace = familyOf(activeService) === 'MARKETPLACE' && (draft.reading.places?.length ?? 0) > 1;
        const values: Record<string, string> = { ...rest, service_code: activeService, notes: (ride ? [detail, notes] : [notes]).filter((part): part is string => Boolean(part)).map(capitalizeWords).join('\n').slice(0, 1000),
          ...(!ride && !perPlace && detail ? { item_description: capitalizeWords(detail).slice(0, 1000) } : {}) };
        if (!regionsReady) { delete values.destination_region; delete values.origin_region; }
        const summary = orderChatSummary({ fields: read, reading: draft.reading }, activeService, regionsReady);
        if (answer) { summary.checks = aiChecks(summary.checks, answer); if (regionsReady) summary.regions = answer.destination.region_candidates; }
        parserWriting = true;
        try { writeChat(values, summary.checks, generation, mirror, regionsReady); } finally { parserWriting = false; }
        chatRead = true; applied = true;
        if (familyOf(activeService) === 'MARKETPLACE') {
          syncChatPlaces(draft.reading.places ?? []);
          stops.forEach((item, index) => {
            const written = draft.reading.places?.[index];
            if (index === 0 ? !values.pickup_outlet_name || draftGuard.protected('pickup_outlet_name') : !chatStops.has(item)) { if (index === 0) showMatch(item, null); return; }
            void matchStop(item, capitalizeWords(index === 0 ? values.pickup_address ?? '' : placeParts(written?.name ?? '').address ?? ''));
          });
        }
        const stop = stops[0];
        markFieldChecks({ customer_name: f.customer_name, customer_phone: customerPhone, recipient_name: recipientName, recipient_phone: recipientPhone, outlet: stop?.outlet, pickup: stop?.address, pickup_region: stop?.region,
          destination: f.destination_address, destination_region: f.destination_region, items: ride ? f.notes : perPlace ? stop?.detail ?? f.item_description : f.item_description, schedule: f.notes, payment: f.payment_method, payer: deliveryFeePayer, purchase: stop?.purchase }, summary.checks);
        const regions = regionChoices(summary.regions);
        parseNote.hidden = false;
        const title = ai === 'waiting' ? 'AI Sedang Melengkapi…' : 'Saran Agent Cak Ed Diterima';
        const readBy = answer ? answer.read_by : ai === 'failed' ? 'LOCAL_AI_FAILED' : 'LOCAL';
        mount(parseNote, chatReport({ title, readBy, checks: summary.checks, missing: summary.missing, unread: answer ? answer.unread : draft.reading.unread,
          regions: regions.length ? { ask: f.destination_region.value() ? 'Region Lain Yang Mirip:' : 'Region Belum Pasti. Pilih:', options: regions, onPick: (value) => {
            // Pilihan ini milik chat ini: bertahan saat chat yang sama dibaca ulang, tidak ikut ke chat pelanggan berikutnya.
            pickedRegion = { text, value };
            const node = f.destination_region.input;
            parserWriting = true;
            try { fromChat.set(node, { key: 'destination_region', before: fromChat.get(node)?.before ?? node.value, written: value }); putChat(node, 'destination_region', value); } finally { parserWriting = false; }
            scheduleQuote(); toast('Region Tujuan Dipilih.', 'success');
          } } : null }));
      };
      const local = readOrderChat(text, activeService, { available });
      if (needsAssistant(local.reading) && navigator.onLine) ai = 'waiting';
      applyChat();
      if (ai === 'waiting') {
        void post<ParsedChat>('driver/orders/parse', { text, service_code: activeService }, { timeoutMs: 20_000 }).then(
          ({ data }) => { answer = data; ai = 'done'; },
          // AI yang dimatikan bukan kegagalan yang perlu diketahui driver.
          (error: unknown) => { ai = error instanceof ApiError && error.code === 'AI_PARSER_DISABLED' ? 'idle' : 'failed'; },
        ).then(() => {
          if (parseText.value() === text) applyChat();
          // Chat sudah diubah: laporan "sedang melengkapi" untuk chat lama tidak boleh tertinggal.
          else if (draftGuard.accept(generation, '')) parseNote.hidden = true;
        });
      }
      // Daftar region dimuat menyusul; begitu ada, chat yang sama dicocokkan sekali lagi.
      if (!form.regions.length) pendingRegionApplications.push(applyChat);
    };
    function writeChat(values: Record<string, string>, checks: ChatCheckItem[], generation: number, mirror: boolean, regionsReady: boolean): void {
      const written: typeof fromChat = new Map();
      const { service_code: service, ...rest } = filterServiceDraft(values, values.service_code!);
      const entries = Object.entries(rest).filter(([, value]) => value);
      // Layanan lebih dulu karena menentukan kolomnya, lalu sisa chat sebelumnya dibersihkan (mengosongkan nama tempat ikut mengosongkan alamatnya), baru isian baru ditulis.
      if (service && draftGuard.accept(generation, 'service_code')) putChat(f.service_code.input, 'service_code', service);
      const targets = new Set(entries.map(([key]) => chatTarget(key)?.input));
      if (mirror) clearColumns(new Set([...targets].filter((node): node is Field['input'] => node !== undefined)), generation, regionsReady ? [] : ['destination_region', 'origin_region']);
      else for (const [node, old] of fromChat) if (!targets.has(node) && node.isConnected && node.value === old.written && draftGuard.accept(generation, old.key)) putChat(node, old.key, old.before);
      for (const [key, value] of entries) {
        const target = chatTarget(key);
        if (!target) continue;
        const node = target.input;
        const capitalize = ['customer_name', 'recipient_name', 'pickup_outlet_name', 'pickup_address', 'destination_address'].includes(key);
        const phone = key === 'customer_whatsapp' || key === 'recipient_whatsapp';
        const next = phone ? draftWhatsapp(value) : capitalize ? capitalizeWords(value) : value;
        if (!next) continue;
        if (!draftGuard.accept(generation, key)) {
          // Ketikan driver selalu menang, tetapi bedanya dengan chat disebutkan.
          const same = phone ? phoneDigits(node.value) === phoneDigits(next) : node.value.trim().toLowerCase() === next.toLowerCase();
          if (!(node instanceof HTMLSelectElement) && node.value.trim() && !same) checks.push({ field: null, label: fieldLabel(target), reason: 'Isian Anda dipertahankan. Di chat: "' + next + '".' });
          continue;
        }
        if (key !== 'parking_amount' && node instanceof HTMLSelectElement && !Array.from(node.options).some(option => option.value === next)) continue;
        const before = fromChat.get(node)?.before ?? node.value;
        putChat(node, key, next);
        written.set(node, { key, before, written: node.value });
      }
      fromChat = written;
      scheduleQuote();
    }
    function putChat(node: Field['input'], key: string, value: string): void {
      if (key === 'parking_amount') {
        parkingChoice.input.value = PARKING_OPTIONS.some(option => option.value === value) ? value : 'custom';
        parkingChoice.input.dispatchEvent(new Event('change', { bubbles: true }));
        if (parkingChoice.value() === 'custom') { parkingInput.value = value; parkingInput.dispatchEvent(new Event('input', { bubbles: true })); }
        return;
      }
      node.value = value;
      if (key !== 'customer_whatsapp' && key !== 'pickup_outlet_name') node.dispatchEvent(new Event(node instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
      if (key === 'pickup_outlet_name') {
        stops[0]!.resolvedOutletId = extras.outlets.find(outlet => outlet.name.toLowerCase() === value.toLowerCase())?.id ?? null;
        stops[0]!.outlet.refresh();
      }
      if (key === 'destination_region') destinationRegionStatus(value ? true : undefined);
      if (key === 'origin_region') stops[0]!.regionUpdate(value ? true : undefined);
    }
    /** Layanan belum jelas: driver memilih sekali, lalu chat yang sama langsung dibaca untuk layanan itu. */
    function askService(guess: ReturnType<typeof detectOrderService>): void {
      const codes = guess.conflict ? null : guess.family === 'MARKETPLACE' ? ['ED_FOOD', 'ED_SHOP'] : guess.family === 'RIDE' ? ['ED_BIKE', 'ED_CAR'] : null;
      const known = form.services.filter(service => !codes || codes.includes(service.code));
      const reason = guess.conflict ? 'Jenis Layanan Bertentangan. Pilih Layanan, Isian Chat Langsung Diterapkan.' : codes ? 'Form Ini Dipakai Dua Layanan. Pilih Salah Satu, Isian Chat Langsung Diterapkan.' : 'Jenis Layanan Belum Jelas. Pilih Layanan, Isian Chat Langsung Diterapkan.';
      parseNote.hidden = false;
      mount(parseNote, h('span', {}, reason), h('div', { class: 'ce-choice-row' }, ...(known.length ? known : form.services).map(service => button(service.name, { variant: 'secondary', onClick: () => {
        f.service_code.input.value = service.code;
        f.service_code.input.dispatchEvent(new Event('change', { bubbles: true }));
        runParse();
      } }))));
    }
    // Tiap layanan punya kolom sendiri: driver mengganti layanan setelah chat terbaca, chat yang sama dibaca ulang untuk layanan itu.
    f.service_code.input.addEventListener('change', () => { if (!parserWriting && chatRead && parseText.value().length >= 10) setTimeout(runParse, 0); });
    // Tempel sits to the right of the chat box: it pastes the clipboard into the box (Owner, 5 Okt 2026).
    const pasteChat = button('', { variant: 'ghost', icon: 'paste', label: 'Tempel Chat Dari Papan Klip', onClick: () => {
      if (!navigator.clipboard?.readText) { toast('Tidak Dapat Membaca Papan Klip. Tekan Lama Pada Kotak Chat Lalu Pilih Tempel.', 'info'); return; }
      void navigator.clipboard.readText().then((text) => { const area = parseText.input as HTMLTextAreaElement; area.value = text.slice(0, 4000); area.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertFromPaste' })); area.focus(); }, () => toast('Tidak Bisa Membaca Papan Klip. Tekan Lama Kolom Chat Lalu Pilih Tempel.', 'info'));
    } });
    // A paste into the box (long-press Tempel) parses straight away too.
    // Chat diubah berarti chat yang berlaku: ketikan sebelumnya di kolom lain ikut diganti (Cak Ed, 23 Des 2026). Layanan pilihan driver tetap.
    const chatWatch = watchChat(parseText.input as HTMLTextAreaElement, { read: () => { if (!host.isConnected) return; draftGuard.release(['service_code']); runParse(); }, clear: clearChat });
    // The paste icon sits inside the chat box at its top-right, one tap pastes and fills the form (Owner, 6 Okt 2026).
    const pasteBox = h('div', { class: 'ce-paste-box' }, h('div', { class: 'ce-paste-inside' }, pasteChat));
    parseText.input.replaceWith(pasteBox);
    pasteBox.prepend(parseText.input);
    const chatRow = h('div', { class: 'ce-paste-field' }, parseText.root);
    const parserCard = card('Isi Dari Chat Pelanggan', [chatRow, parseNote]);

    // Which parts of the charge section apply depends on the service.
    const countLabel = order_count.root.querySelector('label');
    function syncFamily(): void {
      const code = f.service_code.value();
      const ride = code === 'ED_BIKE' || code === 'ED_CAR';
      const send = code === 'ED_SEND';
      if (send !== roleIsSend) {
        const replacement = roleField(send);
        customerRole.root.replaceWith(replacement.root);
        customerRole = replacement;
        roleIsSend = send;
        customerRole.input.addEventListener('change', syncOtherCustomer);
        customerRole.input.addEventListener('change', syncCustomerRole);
        customerRole.input.addEventListener('change', syncFamily);
      }
      syncOtherCustomer();
      deliveryFeePayer.root.hidden = !send;
      paymentCard.hidden = !send;
      const notesLabel = f.notes.root.querySelector('label');
      if (notesLabel) notesLabel.firstChild!.textContent = ride ? 'Info Penumpang' : 'Catatan';
      const detailLabel = f.item_description.root.querySelector('label');
      if (detailLabel) detailLabel.firstChild!.textContent = code === 'ED_RANDOM' ? 'Butuh Bantuan Apa?' : orderDetailLabel(code);
      f.item_description.input.setAttribute('placeholder', NOTES_HINT[code] ?? '');
      f.notes.input.setAttribute('placeholder', ride ? NOTES_HINT[code]! : 'Catatan Tambahan (Opsional)');
      deliveryFeePayer.input.required = send;
      // The recipient's WhatsApp stays optional unless the recipient is the customer who owns the invoice (Owner, 22 Okt 2026).
      recipientName.input.required = send && (customerRole.value() === 'RECIPIENT' || deliveryFeePayer.value() === 'RECIPIENT');
      recipientPhone.input.required = send && customerRole.value() === 'RECIPIENT';
      // Only the customer's own number is required; on a Send order that is the sender's unless the customer is someone else or the recipient.
      customerPhone.input.required = !send || customerRole.value() === 'SENDER';
      for (const item of [recipientName, recipientPhone, customerPhone]) {
        const label = item.root.querySelector('label');
        const star = label?.querySelector('.ce-required');
        if (item.input.required && !star) label?.append(h('span', { class: 'ce-required' }, ' *'));
        else if (!item.input.required) star?.remove();
      }
      const phoneLabel = customerPhone.root.querySelector('label');
      if (phoneLabel) phoneLabel.firstChild!.textContent = send ? 'Nomor WhatsApp Pengirim' : 'Nomor WhatsApp Pelanggan';
      const nameLabel = f.customer_name.root.querySelector('label');
      if (nameLabel) nameLabel.firstChild!.textContent = send ? 'Nama Pengirim' : 'Nama Pelanggan';
      // Ed Send (Owner, 22 Okt 2026): Pelanggan holds the customer role, sender and pickup address(es); Penerima holds the recipient(s) and destination(s).
      if (send) {
        customerCardBody.replaceChildren(customerRole.root, otherName.root, otherPhone.root, customerPhone.root, f.customer_name.root, stopsHost, addStopButton);
        recipientCardBody.replaceChildren(mainRecipientHeading, recipientName.root, recipientPhone.root, destinationFields, mainCheck.block, recipientsHost, addRecipientButton);
        formNode.insertBefore(destinationCard, purchaseCard);
        formNode.insertBefore(recipientCard, purchaseCard);
      } else {
        customerCardBody.replaceChildren(customerPhone.root, f.customer_name.root, customerRole.root, recipientName.root, recipientPhone.root, otherName.root, otherPhone.root, ...(ride ? [] : [destinationFields]));
        pickupCardBody.replaceChildren(outletMode.root, anyHint, stopsHost, addStopButton);
        if (ride) { destinationCardBody.append(destinationFields); formNode.insertBefore(pickupCard, purchaseCard); formNode.insertBefore(destinationCard, purchaseCard); }
        else { formNode.insertBefore(pickupCard, purchaseCard); formNode.insertBefore(destinationCard, pickupCard); }
      }
      pickupCard.hidden = send;
      recipientCard.hidden = !send;
      destinationCard.hidden = !ride;
      recipientName.root.hidden = recipientPhone.root.hidden = code !== 'ED_SEND';
      const family = familyOf(code);
      if (countLabel) countLabel.firstChild!.textContent = COUNT_LABEL[code] ?? 'Jumlah Order';
      item_count.root.hidden = !hasShopPlace();
      if (code !== 'ED_SEND' && mainCheck.check) { mainCheck.check = null; mainCheck.hint = null; drawCheckSlot(mainCheck); }
      order_count.root.hidden = family === 'MARKETPLACE';
      const bike = code === 'ED_BIKE';
      if (bike && order_count.root.parentElement !== passengerBody) passengerBody.append(order_count.root);
      else if (!bike && order_count.root.parentElement === passengerBody) extrasFold.querySelector('.ce-two')?.prepend(order_count.root);
      passengerCard.hidden = !bike;
      if (bike && !(Number(order_count.value()) >= 1)) order_count.input.value = '1';
      repaintOrderTotal();
      const unitOptions = unitsForService(code);
      // order_unit is a button-group field; rebuild it in place so options always match the selected service family.
      const current = f.order_unit.value();
      if (!parserWriting || !draftGuard.protected('order_unit')) {
        const rebuilt = field({ name: 'order_unit', label: 'Satuan', buttons: true, options: unitOptions, value: unitOptions.some((item) => item.value === current) ? current : unitOptions[0]!.value });
        f.order_unit.root.replaceWith(rebuilt.root);
        f.order_unit = rebuilt;
      }
      paintStops();
      scheduleQuote();
    }
    f.service_code.input.addEventListener('change', syncFamily);
    outletMode.input.addEventListener('change', () => {
      if (outletAny() && stops.length > 1) { stops.splice(1); toast('Tempat Tambahan Dihapus. Tambahkan Setelah Outlet Ditetapkan.', 'info'); }
      paintStops(); scheduleQuote(); saveNow();
    });
    customerRole.input.addEventListener('change', syncFamily);
    deliveryFeePayer.input.addEventListener('change', syncFamily);

    // A function, not a static array: f.order_unit is replaced whenever the service family changes (fresh button options), so this must always read the current one.
    const allFields = (): Field[] => [customerPhone, f.customer_name, customerRole, recipientName, recipientPhone, otherName, otherPhone, deliveryFeePayer, f.destination_address, f.destination_region, ...activeRecipients().flatMap((item) => [item.address, item.region]), f.service_code, f.tariff_type, f.route, ...stops.map((stop) => stop.address), ...stops.map((stop) => stop.detail), order_count, f.order_unit, parkingChoice, f.item_description, f.notes, f.payment_method];
    const extrasFold = h('details', { class: 'ce-fold ce-fold-card' },
      h('summary', null, 'Detail Barang & Charge Khusus'),
      h('div', { class: 'ce-stack' },
        h('div', { class: 'ce-two' }, order_count.root, f.order_unit.root),
        item_count.root,
        flags));
    // Satuan, jumlah, deskripsi, charge hujan dan PP diisi nanti di popup Pesanan diambil dan kartu charge (Owner, 1 Nov 2026); field tetap ada agar parser, draf, dan kirim order tidak berubah.
    extrasFold.hidden = true;
    const draftNotice = h('div', { class: 'ce-inline-notice', role: 'status', hidden: true }, h('span', null, 'Draf Order Sebelumnya Dipulihkan.'),
      button('Mulai Dari Awal', { variant: 'ghost', size: 'sm', onClick: () => { clearDraft(DRAFT_KEY); renderDriverOrderForm(host, app, navigate); } }));
    const destinationFields = h('div', { class: 'ce-stack' }, f.destination_address.root, regionQuick(f.destination_region));
    const customerCard = card('Pelanggan', [customerPhone.root, f.customer_name.root, customerRole.root, f.recipient_name.root, f.recipient_whatsapp.root, otherName.root, otherPhone.root, destinationFields]);
    const customerCardBody = customerCard.querySelector('.ce-card-body')!;
    const destinationCard = card('Tujuan', destinationFields);
    const destinationCardBody = destinationCard.querySelector('.ce-card-body')!;
    const recipientCard = card('Penerima', []);
    recipientCard.hidden = true;
    const recipientCardBody = recipientCard.querySelector('.ce-card-body')!;
    const pickupCardBody = pickupCard.querySelector('.ce-card-body')!;
    const serviceCard = card('Layanan', [f.service_code.root, f.tariff_type.root, f.route.root]);
    const paymentCard = card('Pembayaran Ongkir', [deliveryFeePayer.root, f.payment_method.root, proofField]);
    const notesCard = card('Detail Dan Catatan', [f.item_description.root, f.notes.root]);
    // Ed Bike (Cak Ed, 1 Des 2026): section Penumpang with only the passenger count, default 1. It is the same order_count field the charge tiers read.
    const passengerCard = card('Penumpang', []);
    passengerCard.hidden = true;
    const passengerBody = passengerCard.querySelector('.ce-card-body')!;
    for (const step of [serviceCard, customerCard, destinationCard, recipientCard, pickupCard, passengerCard, notesCard]) step.classList.add('ce-ostep');
    const formNode = h('form', { class: 'ce-form ce-order-form', novalidate: true },
      draftNotice, summary, parserCard,
      // Redesain 30 Nov 2026: empat langkah bernomor dengan urutan yang sama untuk semua layanan: Layanan, Pelanggan, Alamat, Catatan.
      serviceCard,
      customerCard, destinationCard, recipientCard,
      pickupCard,
      // Detail pembelian, pembayaran, dan catatan harus terlihat agar hasil parser dapat ditinjau dan dikirim.
      purchaseCard, chargeCard, extrasFold, paymentCard, passengerCard, notesCard,
    );
    // Cak Ed, 22 Nov 2026 (poin 1): the first form only takes who, where and which service. Pembelian, charges, parking, payment and
    // the jumlah pesanan are filled later in the Pesanan Diambil popup and the order page; the fields stay so the parser and drafts still work.
    purchaseCard.hidden = true;
    chargeCard.hidden = true;
    f.payment_method.root.hidden = true;
    proofField.hidden = true;
    submit.type = 'button';
    submit.addEventListener('click', () => formNode.requestSubmit());
    const actionBar = h('div', { class: 'ce-sticky-action' },
      h('div', { class: 'ce-sticky-stats' }, stats.pembelian, stats.ongkir, stats.charge, stats.tagihan),
      submit);

    // ---- Draft: everything typed survives a tab kill or an accidental leave ------------------------------
    let saveTimer = 0;
    function saveNow(): void {
      window.clearTimeout(saveTimer);
      saveTimer = window.setTimeout(() => {
        const values = collectValues(formNode);
        delete values['chat'];
        values['_stops'] = stops.map((stop) => stop.id).join(',');
        values['_recipients'] = recipients.map((item) => item.id).join(',');
        for (const [name, node] of flagInputs) values['_flag.' + name] = node.getAttribute('aria-checked') === 'true' ? '1' : '';
        saveDraft(DRAFT_KEY, values);
      }, 300);
    }
    const markEdited = (event: Event): void => {
      if (parserWriting) return;
      const node = event.target as HTMLInputElement;
      if (node === parseText.input) return;
      let key = canonicalDraftField(node.name);
      if (node === customerPhone.input) key = 'customer_whatsapp';
      if (node === stops[0]?.address.input) key = 'pickup_address';
      if (node === stops[0]?.outlet.input) key = 'pickup_outlet_name';
      if (key) draftGuard.edit(key);
    };
    formNode.addEventListener('input', markEdited, true);
    formNode.addEventListener('change', markEdited, true);
    formNode.addEventListener('input', saveNow);
    formNode.addEventListener('change', saveNow);

    function finish(): void { window.clearTimeout(saveTimer); clearDraft(DRAFT_KEY); }

    /** Opens any fold around the problem, scrolls it to the middle of the screen and focuses it when it is a text box. */
    function revealProblem(target: HTMLElement, item?: Field): void {
      for (let fold = target.closest('details'); fold; fold = fold.parentElement?.closest('details') ?? null) fold.open = true;
      target.scrollIntoView({ block: 'center', behavior: 'smooth' });
      if (item && !item.input.hidden) item.input.focus({ preventScroll: true });
    }

    formNode.addEventListener('submit', (event) => {
      event.preventDefault();
      chatWatch.cancel();
      draftGuard.stop();
      const all = allFields();
      for (const item of all) item.setError(null);
      summary.hidden = true;
      const missing = all.filter((item) => item.input.required && !item.root.hidden && !item.root.closest('[hidden]') && item.value() === '');
      const needsProof = false;
      if (missing.length || needsProof) {
        for (const item of missing) item.setError('Wajib Diisi.');
        summary.hidden = false;
        summary.textContent = needsProof && !missing.length ? 'Unggah Bukti Transfer Terlebih Dahulu.' : 'Lengkapi ' + (missing.length + (needsProof ? 1 : 0)) + ' Isian Wajib Yang Ditandai Merah.';
        // The first problem in page order is shown in the middle of the screen, above the sticky bar (Owner, 22 Okt 2026).
        const targets: HTMLElement[] = [...missing.map((item) => item.root), ...(needsProof ? [proofField] : [])];
        const first = targets.sort((left, right) => (left.compareDocumentPosition(right) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))[0]!;
        revealProblem(first, missing.find((item) => item.root === first));
        return;
      }
      if (outletAny() && !stops[0]!.region.value()) {
        stops[0]!.region.setError('Region Pencarian Wajib Diisi.');
        summary.hidden = false; summary.textContent = 'Isi Region Tempat Anda Mulai Mencari Outlet.';
        revealProblem(stops[0]!.region.root, stops[0]!.region);
        return;
      }
      // The server needs an address of at least 5 characters and a region of at least 2: say so on the field instead of a bare server error.
      const tooShort: Array<{ item: Field; message: string }> = [];
      const checkLength = (item: Field, minimum: number, message: string): void => { const value = item.value(); if (value && value.length < minimum && !item.root.hidden) tooShort.push({ item, message }); };
      for (const stop of stops) { checkLength(stop.address, 5, 'Alamat Minimal 5 Huruf.'); checkLength(stop.region, 2, 'Region Minimal 2 Huruf.'); }
      if (perPlaceDetail() && stops[0] && detailText().length > 1000) { checkLength(stops[0].detail, Number.MAX_SAFE_INTEGER, 'Detail Semua Tempat Maksimal 1000 Huruf. Singkat Dulu.'); }
      checkLength(f.destination_address, 5, 'Alamat Tujuan Minimal 5 Huruf.'); checkLength(f.destination_region, 2, 'Region Tujuan Minimal 2 Huruf.');
      for (const item of activeRecipients()) { checkLength(item.address, 5, 'Alamat Tujuan Minimal 5 Huruf.'); checkLength(item.region, 2, 'Region Tujuan Minimal 2 Huruf.'); }
      if (tooShort.length) {
        for (const problem of tooShort) problem.item.setError(problem.message);
        summary.hidden = false; summary.textContent = 'Perbaiki ' + tooShort.length + ' Isian Yang Ditandai Merah.';
        const first = tooShort.map((problem) => problem.item).sort((left, right) => (left.root.compareDocumentPosition(right.root) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))[0]!;
        revealProblem(first.root, first);
        return;
      }
      let partyPayload: ReturnType<typeof driverOrderPartyPayload>;
      try {
        const send = f.service_code.value() === 'ED_SEND';
        partyPayload = driverOrderPartyPayload({
          service_code: f.service_code.value(), customer_role: customerRole.value() as CustomerRole,
          ...(send ? { sender: { name: f.customer_name.value(), whatsapp: customerPhone.value() } } : { service_recipient: { name: f.customer_name.value(), whatsapp: customerPhone.value() } }),
          ...(send && (recipientName.value() || recipientPhone.value()) ? { service_recipient: { name: recipientName.value(), whatsapp: recipientPhone.value() } } : {}),
          ...(customerRole.value() === 'OTHER' ? { other_customer: { name: otherName.value(), whatsapp: otherPhone.value() } } : {}),
          ...(send && deliveryFeePayer.value() ? { delivery_fee_payer: deliveryFeePayer.value() as DeliveryFeePayer } : {}),
        });
      } catch (error) {
        summary.hidden = false;
        summary.textContent = error instanceof Error ? error.message : 'Periksa Data Pelanggan Dan Pembayar Ongkir.';
        const problem = error instanceof PartyFieldError ? all.find((item) => item.name === error.field) : undefined;
        if (problem) { problem.setError(error instanceof Error ? error.message : 'Periksa Isian Ini.'); revealProblem(problem.root, problem); }
        else summary.scrollIntoView({ block: 'center', behavior: 'smooth' });
        return;
      }
      const extras = activeRecipients();
      for (const item of extras) {
        if (item.phone.value() && !draftWhatsapp(item.phone.value())) {
          item.phone.setError('Nomor WhatsApp Tidak Valid. Kosongkan Jika Tidak Ada.');
          summary.hidden = false; summary.textContent = 'Periksa Nomor WhatsApp Penerima.';
          revealProblem(item.phone.root, item.phone);
          return;
        }
      }
      const family = familyNow();
      const namedStops = family === 'MARKETPLACE' && !outletAny() ? stops.filter((stop) => stop.outlet.value() && !stop.resolvedOutletId) : [];
      void withBusy(submit, async () => {
        // A brand-new outlet gets its id from the server (driver/outlets/resolve). Without signal that step is kept in the
        // queue and done just before the order is sent, so a new outlet no longer blocks saving the order.
        let keepOffline = !navigator.onLine;
        if (!keepOffline) {
          try {
            for (const stop of namedStops) {
              const body = { name: stop.outlet.value(), address: stop.address.value(), ...(stop.region.value() ? { region_name: stop.region.value() } : {}) };
              try {
                const { data } = await post<Outlet>('driver/outlets/resolve', body, { timeoutMs: 15_000 });
                stop.resolvedOutletId = data.id;
                // The server cleans the name and marks a branch ("Brand - Desa"); the form shows what was saved.
                if (data.name && data.name !== stop.outlet.value()) stop.outlet.input.value = data.name;
              } catch (error) {
                // Poin 24 (Cak Ed, 22 Nov 2026): a name like an outlet already in the master asks whether it is the same outlet.
                if (!(error instanceof ApiError) || error.code !== 'OUTLET_SIMILAR') throw error;
                const candidates = ((error.details as { candidates?: SimilarOutlet[] } | undefined)?.candidates ?? []);
                const picked = await askSimilarOutlet(body.name, candidates);
                if (picked === null) throw new ApiError('Pilih Outlet Yang Sama Atau Simpan Sebagai Outlet Baru.', 0, 'CANCELLED');
                if (picked === 'NEW') {
                  const { data } = await post<Outlet>('driver/outlets/resolve', { ...body, confirm_new: true }, { timeoutMs: 15_000 });
                  stop.resolvedOutletId = data.id;
                  if (data.name && data.name !== stop.outlet.value()) stop.outlet.input.value = data.name;
                } else {
                  stop.outlet.input.value = picked.name;
                  stop.resolvedOutletId = picked.id;
                  if (picked.address && picked.address !== '-') stop.address.input.value = picked.address;
                }
              }
            }
          } catch (error) {
            if (isUnreachable(error)) keepOffline = true; else throw error;
          }
        }
        const stopPayload = (stop: Stop) => ({
          ...((family === 'MARKETPLACE' || f.service_code.value() === 'ED_SEND') && stops.indexOf(stop) > 0 && stop.service.value() && stop.service.value() !== f.service_code.value() ? { service_code: stop.service.value() } : {}),
          ...(family === 'MARKETPLACE' && stop.resolvedOutletId ? { outlet_id: stop.resolvedOutletId } : {}), ...(family === 'MARKETPLACE' && stop.outlet.value() ? { outlet_name: stop.outlet.value() } : {}),
          address: stop.address.value(), ...(stop.region.value() ? { region_name: stop.region.value() } : {}),
          ...(family === 'MARKETPLACE' && Number(stop.purchase.value()) > 0 ? { purchase_amount: Number(stop.purchase.value()) } : {}),
          ...(family === 'MARKETPLACE' && Number(stop.quantity.value()) > 0 ? { quantity: Number(stop.quantity.value()) } : {}),
        });
        const [first, ...rest] = stops;
        const payload = {
          ...pricing(), ...partyPayload,
          pickup: outletAny() ? { outlet_pending: true as const, region_name: first!.region.value() } : stopPayload(first!), extra_pickups: outletAny() ? [] : rest.map(stopPayload), items: [],
          destination: { address: f.destination_address.value(), region_name: f.destination_region.value() },
          order_unit: f.order_unit.value() || 'Pcs', ...(detailText() && (perPlaceDetail() || !f.item_description.root.hidden) ? { item_description: detailText() } : {}), ...(f.notes.value() ? { notes: f.notes.value() } : {}),
          // The payment method is chosen on the order page now (poin 1): a new order starts as Tunai.
          payment_method: 'CASH_COD',
          ...(mainCheck.check && f.service_code.value() === 'ED_SEND' ? { item_check: mainCheck.check } : {}),
          ...(extras.length ? { extra_destinations: extras.map((item) => ({
            address: item.address.value(), region_name: item.region.value(), ...(item.name.value() ? { recipient_name: item.name.value() } : {}),
            ...(item.phone.value() ? { recipient_whatsapp: draftWhatsapp(item.phone.value())! } : {}), ...(item.slot.check ? { item_check: item.slot.check } : {}),
          })) } : {}),
        };
        const localRef = crypto.randomUUID();
        const unresolved: ResolveOutlet[] = namedStops.filter((stop) => !stop.resolvedOutletId).map((stop) => ({
          slot: stops.indexOf(stop) === 0 ? 'pickup' as const : stops.indexOf(stop) - 1,
          body: { name: stop.outlet.value(), address: stop.address.value(), ...(stop.region.value() ? { region_name: stop.region.value() } : {}), ...(['ED_FOOD', 'ED_SHOP'].includes(stopCode(stop, stops.indexOf(stop))) ? { service_code: stopCode(stop, stops.indexOf(stop)) } : {}) },
        }));
        const label = partyPayload.customer_name + ' — ' + f.destination_region.value();
        /** Keeps the order on the phone. Only says "saved" once the phone has really written it. */
        const saveOffline = async (): Promise<void> => {
          try {
            await enqueue('driver-order-create', 'POST', 'driver/orders', payload, label, { idempotencyKey, ref: localRef, ...(unresolved.length ? { resolveOutlets: unresolved } : {}) });
          } catch (error) {
            if (error instanceof StorageUnavailableError) { summary.hidden = false; summary.textContent = 'Order Belum Tersimpan: ' + error.message + ' Kosongkan Ruang Di HP Lalu Kirim Lagi. Isian Anda Masih Ada Di Layar.'; return; }
            throw error;
          }
          finish();
          drawQueued(partyPayload.customer_name, localRef);
        };
        if (keepOffline) { await saveOffline(); return; }
        try {
          const { data } = await post<Created>('driver/orders', payload, { idempotencyKey, timeoutMs: 30_000 });
          finish();
          drawDone(data);
        } catch (error) {
          // A timeout (weak signal) may still have reached the server: the queued copy reuses the same key, so it is never created twice.
          if (isUnreachable(error)) { await saveOffline(); return; }
          throw error;
        }
      }, (error) => {
        // Server field names use dots (destination.address); match them to the labelled inputs.
        // Server paths that do not equal an input's name (Penerima 2, extra pickups, the parties block) are matched here.
        const resolveIssue = (path: string): Field | undefined => {
          const part = /^(extra_destinations|extra_pickups)\.(\d+)\.(\w+)$/.exec(path);
          if (part) {
            const index = Number(part[2]);
            if (part[1] === 'extra_destinations') {
              const item = activeRecipients()[index];
              return item ? { address: item.address, region_name: item.region, recipient_name: item.name, recipient_whatsapp: item.phone }[part[3] as 'address'] : undefined;
            }
            const stop = stops[index + 1];
            return stop ? (part[3] === 'address' ? stop.address : part[3] === 'region_name' ? stop.region : undefined) : undefined;
          }
          if (path === 'pickup.address') return stops[0]?.address;
          if (path === 'pickup.region_name') return stops[0]?.region;
          if (/^parties\.service_recipient\.whatsapp$/.test(path)) return recipientPhone;
          if (/^parties\.service_recipient\.name$/.test(path)) return recipientName;
          if (/^parties\.sender\.whatsapp$/.test(path)) return customerPhone;
          if (/^parties\.sender\.name$/.test(path)) return f.customer_name;
          if (/^parties\.other_customer\.whatsapp$/.test(path)) return otherPhone;
          if (/^parties\.other_customer\.name$/.test(path)) return otherName;
          return undefined;
        };
        if (showIssues(all, error, resolveIssue)) {
          summary.hidden = false; summary.textContent = 'Periksa Isian Yang Ditandai Merah.';
          const bad = formNode.querySelector<HTMLElement>('[aria-invalid="true"]');
          if (bad) revealProblem(bad.closest<HTMLElement>('.ce-field') ?? bad);
          return;
        }
        // No input matched: name the server's fields so the driver is not left with a bare "Input tidak valid".
        const named = [...new Set(error.issues.map((issue) => issue.field).filter(Boolean))];
        summary.hidden = false; summary.textContent = error.code === 'VALIDATION_ERROR' && named.length ? error.message + ' Periksa: ' + named.join(', ') + '.' : error.message;
        summary.scrollIntoView({ block: 'center', behavior: 'smooth' });
      });
    });

    /** Order accepted locally but not yet sent to the server (AC-DRV-007): no order code or invoice link exists
     * until the queue flushes, so this is deliberately a different, more limited screen than drawDone. */
    function drawQueued(customerName: string, localRef: string): void {
      mount(host, h('div', { class: 'ce-stack' },
        h('div', { class: 'ce-success' }, icon('history', { size: 32 }), h('h1', { class: 'ce-page-title' }, 'Order Disimpan, Menunggu Koneksi'),
          h('p', { class: 'ce-muted ce-keep' }, 'Order Untuk ' + customerName + ' Akan Dikirim Otomatis Begitu Perangkat Tersambung Internet Kembali. Kode Order Dan Link Invoice Baru Tersedia Setelah Terkirim — Pantau Lewat Lencana "Antrian Offline".')),
        button('Buka Order', { variant: 'primary', full: true, icon: 'route', onClick: () => navigate('/order/' + LOCAL_ORDER_PREFIX + localRef) }),
        button('Ke Beranda', { full: true, icon: 'home', onClick: () => navigate('/beranda') }),
        button('Buat Order Lagi', { full: true, icon: 'plus', onClick: () => renderDriverOrderForm(host, app, navigate) })));
    }

    function drawDone(order: Created): void {
      const link = order.portal_link;
      const message = order.portal_message;
      const family = familyNow();
      mount(host, h('div', { class: 'ce-stack' },
        h('div', { class: 'ce-success' }, icon('check', { size: 32 }), h('h1', { class: 'ce-page-title' }, 'Order Dibuat'), h('p', { class: 'ce-muted ce-keep' }, order.order_code + ' · Invoice ' + order.invoice.number + ' · ' + rupiah(order.total_amount))),
        card('Kirim Invoice Ke Pelanggan', shareLinkRow(link, message, order.customer_whatsapp, 'Link Berlaku Sampai ' + new Date(order.portal_expires_at).toLocaleDateString('id-ID', { timeZone: 'Asia/Jakarta' }) + '. Simpan atau kirim sekarang; link ini hanya ditampilkan sekali.')),
        button('Buka Order', { variant: 'primary', full: true, icon: 'route', onClick: () => navigate('/order/' + order.id) }),
        button('Buat Order Lagi', { full: true, icon: 'plus', onClick: () => renderDriverOrderForm(host, app, navigate) }),
        badge('Progress Order Dimulai Dari Menuju ' + PICKUP_LABEL[family], 'info', 'progress')));
    }

    // ---- First paint (restoring a saved draft if there is one) --------------------------------------------
    const saved = loadDraft(DRAFT_KEY);
    const savedStops = (saved?.['_stops'] ?? '').split(',').map(Number).filter((value) => Number.isInteger(value) && value > 0);
    if (savedStops.length) for (const id of savedStops) addStop(id); else addStop();
    for (const key of CHAT_COLUMNS) chatDefaults.set(key, chatTarget(key)?.input.value ?? '');
    const page = h('div', { class: 'ce-stack ce-has-sticky' },
      // The bottom nav is hidden on this page (its raised FAB collides with the sticky action bar below), so this
      // is the only way back; the draft is already auto-saved, so leaving loses nothing.
      h('div', { class: 'ce-form-head' }, backHead('Order Baru', () => navigate('/beranda'))),
      formNode, actionBar);
    mount(host, page);
    // The space under the form follows the real height of the sticky bar, so there is neither a gap to scroll through
    // nor a button hidden behind it. While a text field is focused (phone keyboard open) the bar folds down to the
    // total and the button, leaving room for the keyboard.
    const reserve = (): void => { page.style.paddingBottom = actionBar.offsetHeight + 16 + 'px'; };
    const isTyping = (node: EventTarget | null): boolean => node instanceof HTMLElement && node.matches('textarea, input:not([type="checkbox"]):not([type="radio"]):not([type="file"]):not([type="button"])');
    formNode.addEventListener('focusin', (event) => { if (isTyping(event.target)) actionBar.classList.add('is-compact'); });
    formNode.addEventListener('focusout', (event) => { if (!isTyping((event as FocusEvent).relatedTarget)) actionBar.classList.remove('is-compact'); });
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(reserve).observe(actionBar);
    reserve();
    syncFamily();
    drawCheckSlot(mainCheck);
    if (saved) {
      for (const id of (saved['_recipients'] ?? '').split(',').map(Number).filter((value) => Number.isInteger(value) && value > 0)) addRecipient(id);
      paintRecipients();
      // Two passes: the first may switch the service (which rebuilds the unit buttons), the second fills what that rebuilt.
      const restored = applyValues(formNode, saved);
      applyValues(formNode, saved);
      for (const [name, node] of flagInputs) node.setAttribute('aria-checked', saved['_flag.' + name] === '1' ? 'true' : 'false');
      if (restored) { draftNotice.hidden = false; syncFamily(); }
      else clearDraft(DRAFT_KEY);
    }
    repaintPurchases();
    void loadRegions();
    scheduleQuote();
  }
}
