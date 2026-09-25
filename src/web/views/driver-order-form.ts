import type { AppContext } from '../session.js';
import { ApiError, get, post } from '../ui/api.js';
import { badge, button, capitalizeWords, card, errorState, field, skeleton, showIssues, toast, withBusy, type Field } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { compressImage } from '../ui/files.js';
import { localPhone, rupiah } from '../ui/format.js';
import { icon } from '../ui/icons.js';
import { enqueue } from '../ui/offline-queue.js';
import { shareLinkRow } from './order-share.js';

type Family = 'MARKETPLACE' | 'DELIVERY' | 'RIDE';
type FormData = {
  services: { code: string; name: string; service_family: Family }[]; regions: { name: string; tariff_types: string[] }[]; cancel_reasons: { code: string; label: string; fee_percent: number }[];
  night_window: { starts_at: string; ends_at: string } | null; charges: { code: string; name: string }[]; units: { service_family: Family; name: string }[]; can_create: boolean;
};
type Outlet = { id: string; name: string; address: string; region_name: string | null };
type Product = { id: string; name: string; unit: string; price: number };
type Extras = { outlets: Outlet[]; products: Product[]; parser: boolean };
type Parsed = {
  service_code: string | null; customer_name: string | null; customer_whatsapp: string | null; customer_known: boolean; pickup: { outlet_id: string | null; address: string | null };
  destination: { address: string | null; region_name: string | null }; items: { product_id: string; quantity: number }[]; item_description: string | null; payment_method: string | null; notes: string | null; confidence: number | null; warnings: string[];
};
type Quote = { delivery_fee: number; additional_charge: number; product_subtotal?: number; total_amount: number; lines: { code: string; label: string; amount: number }[]; commission_percent: number; commission_amount: number };
type KnownCustomer = { known: boolean; name: string | null; address: string | null; region_name: string | null };
type Created = { id: string; order_code: string; total_amount: number; customer_name: string; customer_whatsapp: string; invoice: { number: string }; portal_url: string; portal_expires_at: string };

const WAITING_OPTIONS = [{ value: '30', label: '30 menit' }, { value: '60', label: '1 jam' }, { value: '90', label: '1,5 jam' }, { value: '120', label: '2 jam' }, { value: '150', label: '2,5 jam' }, { value: '180', label: '3 jam' }];
const PICKUP_LABEL: Record<Family, string> = { RIDE: 'Alamat Jemput', MARKETPLACE: 'Alamat Pembelian', DELIVERY: 'Alamat Pengambilan' };
const OUTLET_LABEL: Record<Family, string> = { MARKETPLACE: 'Nama Toko/Resto', DELIVERY: 'Outlet / toko langganan', RIDE: 'Outlet / toko langganan' };
const CHARGE_SWITCHES = [{ code: 'NIGHT', flag: 'night', label: 'Charge malam' }, { code: 'RAIN', flag: 'rain', label: 'Charge hujan' }, { code: 'OUT_OF_OPERATION', flag: 'out_of_operation', label: 'Luar jam operasional' }, { code: 'ROUND_TRIP', flag: 'round_trip', label: 'Pulang-pergi (PP)' }] as const;
const minutes = (value: string): number => { const [h1, m1] = value.split(':').map(Number); return (h1 ?? 0) * 60 + (m1 ?? 0); };

/** True when the clock is inside the configured night window (used only to suggest the night charge). */
function insideNight(window: FormData['night_window']): boolean {
  if (!window) return false;
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date());
  const now = minutes(parts);
  const start = minutes(window.starts_at);
  const end = minutes(window.ends_at);
  return start <= end ? now >= start && now < end : now >= start || now < end;
}

/** A number field flanked by −/+ buttons. Never goes negative; `step` sets the increment (e.g. 1000 for prices). */
function stepperField(options: { name: string; label: string; value: number; step?: number; max?: number; money?: boolean; hint?: string }): Field {
  const step = options.step ?? 1;
  const base = field({ name: options.name, label: options.label, type: 'number', min: 0, ...(options.max === undefined ? {} : { max: options.max }), inputmode: 'numeric', value: String(options.value), ...(options.hint === undefined ? {} : { hint: options.hint }) });
  const clamp = (value: number) => Math.max(0, Math.min(options.max ?? Number.MAX_SAFE_INTEGER, value));
  const setValue = (value: number) => { base.input.value = String(clamp(value)); base.input.dispatchEvent(new Event('input', { bubbles: true })); base.input.dispatchEvent(new Event('change', { bubbles: true })); };
  const minus = button('−', { onClick: () => setValue((Number(base.input.value) || 0) - step) });
  const plus = button('+', { onClick: () => setValue((Number(base.input.value) || 0) + step) });
  base.input.addEventListener('input', () => { const n = Number(base.input.value); if (Number.isFinite(n) && n < 0) base.input.value = '0'; });
  const prefix = options.money ? h('span', { class: 'ce-stepper-prefix' }, 'Rp') : null;
  const trailing = Array.from(base.root.children).slice(2);
  const root = h('div', { class: 'ce-field' }, base.root.children[0]!, h('div', { class: 'ce-stepper' }, minus, prefix, base.input, plus), ...trailing);
  return { ...base, root };
}

/**
 * Text field with suggestions fetched from the server; picking or typing a brand-new name is both fine — resolved on blur/submit.
 * Uses a custom dropdown (not <datalist>) so it can show a scrollable 3-row list and a colored "new vs. existing" hint, neither of which the native datalist UI allows.
 */
function comboField(options: { name: string; label: string; placeholder?: string; hint?: string; fetchUrl: string; capitalize?: boolean }): Field & { suggestions(): { id: string; name: string }[] } {
  const base = field({ name: options.name, label: options.label, maxlength: 160, ...(options.placeholder === undefined ? {} : { placeholder: options.placeholder }), ...(options.hint === undefined ? {} : { hint: options.hint }), ...(options.capitalize ? { capitalize: true } : {}) });
  base.input.setAttribute('autocomplete', 'off');
  let items: { id: string; name: string }[] = [];
  let timer = 0;
  const dropdown = h('div', { class: 'ce-combo-dropdown', hidden: true });
  // Wrapped so the dropdown can float (position: absolute) right under the input, above the sticky action bar, instead of pushing later fields down the page.
  const wrap = h('div', { class: 'ce-combo-wrap' });
  base.input.replaceWith(wrap);
  wrap.append(base.input, dropdown);

  function choose(name: string): void {
    window.clearTimeout(timer);
    base.input.value = name;
    items = [];
    mount(dropdown);
    dropdown.hidden = true;
    base.input.dispatchEvent(new Event('change', { bubbles: true }));
  }
  // The "new data" notice lives inside the same floating panel as the suggestions (not a separate line below the input), so the two never overlap.
  function paint(): void {
    const q = base.value();
    if (q.length < 2) { dropdown.hidden = true; mount(dropdown); return; }
    const isNew = !items.some((item) => item.name.trim().toLowerCase() === q.trim().toLowerCase());
    const rows: HTMLElement[] = [];
    if (isNew) rows.push(h('div', { class: 'ce-combo-status ce-combo-status-new' }, 'Data baru akan ditambahkan'));
    rows.push(...items.map((item) => h('button', { type: 'button', class: 'ce-combo-option', onClick: () => choose(item.name) }, item.name)));
    mount(dropdown, rows);
    dropdown.hidden = false;
  }
  base.input.addEventListener('input', () => {
    window.clearTimeout(timer);
    const q = base.value();
    if (q.length < 2) { items = []; paint(); return; }
    timer = window.setTimeout(() => {
      void get<{ id: string; name: string }[]>(options.fetchUrl + '?q=' + encodeURIComponent(q)).then(({ data }) => { items = data; paint(); }, () => {});
    }, 300);
  });
  base.input.addEventListener('focus', () => { if (base.value().length >= 2) paint(); });
  // Delayed so a click on a dropdown option (which blurs the input first) still registers before the list disappears.
  base.input.addEventListener('blur', () => { window.setTimeout(() => { dropdown.hidden = true; }, 150); });
  return { ...base, suggestions: () => items };
}

export function renderDriverOrderForm(host: HTMLElement, app: AppContext, navigate: (path: string) => void): void {
  mount(host, h('div', { class: 'ce-stack' }, skeleton(5)));
  void Promise.all([
    get<FormData>('driver/order-form'),
    get<Outlet[]>('driver/outlets').then((result) => result.data, () => [] as Outlet[]),
    get<Product[]>('driver/products').then((result) => result.data, () => [] as Product[]),
    get<{ enabled: boolean }>('driver/order-parser').then((result) => result.data.enabled, () => false),
  ]).then(([{ data }, outlets, products, parser]) => draw(data, { outlets, products, parser }), (error: unknown) => mount(host, errorState(error instanceof Error ? error.message : 'Form tidak dapat dimuat.', () => renderDriverOrderForm(host, app, navigate))));

  function draw(form: FormData, extras: Extras): void {
    const idempotencyKey = crypto.randomUUID();
    let paymentProof = '';
    let quoteTimer = 0;
    let quoteToken = 0;
    const chosenItems = new Map<string, { name: string; price: number; quantity: number }>();
    const familyOf = (code: string): Family => form.services.find((item) => item.code === code)?.service_family ?? 'DELIVERY';

    if (!form.can_create) {
      mount(host, h('div', { class: 'ce-stack' }, h('h1', { class: 'ce-page-title' }, 'Order Baru'), card('ON BID diperlukan', h('p', { class: 'ce-muted' }, 'Aktifkan status ON BID di Beranda sebelum menambah order.')), button('Ke Beranda', { variant: 'primary', full: true, onClick: () => navigate('/beranda') })));
      return;
    }

    const regionList = h('datalist', { id: 'region-options' }, form.regions.map((region) => h('option', { value: region.name })));
    const asButtons = (count: number) => count > 0 && count <= 6;
    const f = {
      customer_whatsapp: field({ name: 'customer_whatsapp', label: 'Nomor WhatsApp pelanggan', type: 'tel', required: true, inputmode: 'tel', placeholder: 'Contoh: 081234567890' }),
      customer_name: field({ name: 'customer_name', label: 'Nama pelanggan', required: true, maxlength: 120, capitalize: true }),
      destination_address: field({ name: 'destination.address', label: 'Alamat tujuan', required: true, multiline: true, maxlength: 500, capitalize: true }),
      destination_region: field({ name: 'destination.region_name', label: 'Region tujuan', required: true, maxlength: 120, capitalize: true }),
      service_code: field({ name: 'service_code', label: 'Jenis layanan', required: true, buttons: asButtons(form.services.length), options: form.services.map((item) => ({ value: item.code, label: item.name })), value: form.services[0]?.code ?? '' }),
      tariff_type: field({ name: 'tariff_type', label: 'Tipe tarif', required: true, buttons: true, options: [{ value: 'LAMKOT', label: 'LAMKOT' }, { value: 'NO_LAMKOT', label: 'NO LAMKOT' }], value: 'LAMKOT' }),
      route: field({ name: 'route', label: 'Rute', required: true, buttons: true, options: [{ value: 'BEDA_ARAH', label: 'Beda arah' }, { value: 'SEARAH', label: 'Searah' }, { value: 'SEJALAN', label: 'Sejalan' }], value: 'BEDA_ARAH' }),
      pickup_address: field({ name: 'pickup.address', label: 'Alamat jemput / ambil', required: true, multiline: true, maxlength: 500, capitalize: true }),
      pickup_region: field({ name: 'pickup.region_name', label: 'Region asal', maxlength: 120, capitalize: true }),
      item_description: field({ name: 'item_description', label: 'Deskripsi barang', maxlength: 1000, capitalize: true }),
      order_unit: field({ name: 'order_unit', label: 'Satuan', buttons: true, options: [{ value: 'Pcs', label: 'Pcs' }], value: 'Pcs' }),
      notes: field({ name: 'notes', label: 'Catatan pengiriman', multiline: true, maxlength: 1000, capitalize: true }),
      payment_method: field({ name: 'payment_method', label: 'Metode pembayaran', required: true, buttons: true, options: [{ value: 'CASH_COD', label: 'Tunai (COD)' }, { value: 'BANK_TRANSFER', label: 'Transfer' }], value: 'CASH_COD' }),
    };
    const order_count = stepperField({ name: 'order_count', label: 'Jumlah order', value: 0, max: 10000, hint: 'Otomatis dari jumlah produk yang ditambahkan.' });
    const orderCountButtons = order_count.root.querySelectorAll('button');
    const extra_stops = stepperField({ name: 'extra_stops', label: 'Tambah tempat (titik)', value: 0, max: 1000, hint: 'Setiap titik tambahan dikenai charge tetap per titik.' });
    const waiting_minutes = field({ name: 'waiting_minutes', label: 'Waktu tunggu', buttons: true, options: WAITING_OPTIONS, value: '30' });
    const outlet = comboField({ name: 'pickup.outlet_name', label: OUTLET_LABEL.MARKETPLACE, placeholder: 'Ketik nama, pilih yang ada atau buat baru', fetchUrl: 'driver/outlets', capitalize: true });
    let resolvedOutletId: string | null = null;

    f.destination_region.input.setAttribute('list', 'region-options');
    f.pickup_region.input.setAttribute('list', 'region-options');

    // Region master-data indicator: green when the typed name matches an active tariff region (or was set from a
    // known outlet/customer), blue when it looks like new data that will be added. `forceKnown` lets an autofill
    // (outlet match, customer lookup) assert the tone directly instead of relying on the text match.
    const regionNames = new Set(form.regions.map((region) => region.name.trim().toLowerCase()));
    function regionStatus(fld: Field, explain: string): (forceKnown?: boolean) => void {
      const hint = h('small', { class: 'ce-hint' }, explain);
      fld.root.append(hint);
      return (forceKnown) => {
        const value = fld.value();
        hint.className = 'ce-hint';
        if (!value) { hint.textContent = explain; return; }
        const known = forceKnown ?? regionNames.has(value.toLowerCase());
        hint.textContent = known ? 'Wilayah sudah ada di master data.' : 'Wilayah baru, akan ditambahkan sebagai data baru.';
        hint.classList.add(known ? 'ce-hint-success' : 'ce-hint-info');
      };
    }
    const destinationRegionStatus = regionStatus(f.destination_region, 'Ketik atau pilih dari daftar tarif aktif. Ongkir tujuan dihitung dari master data region ini.');
    const pickupRegionStatus = regionStatus(f.pickup_region, 'Ketik atau pilih region asal pengambilan barang.');
    f.destination_region.input.addEventListener('input', () => destinationRegionStatus());
    f.pickup_region.input.addEventListener('input', () => pickupRegionStatus());

    function syncByTariff(): void {
      f.route.root.hidden = f.tariff_type.value() !== 'NO_LAMKOT';
    }
    f.tariff_type.input.addEventListener('change', syncByTariff);
    syncByTariff();

    function unitsForFamily(family: Family): { value: string; label: string }[] {
      const options = form.units.filter((item) => item.service_family === family).map((item) => ({ value: item.name, label: item.name }));
      return options.length ? options : [{ value: 'Pcs', label: 'Pcs' }];
    }

    const flagInputs = new Map<string, HTMLButtonElement>();
    const active = new Set(form.charges.map((item) => item.code));
    const switchAmount = new Map<string, HTMLElement>();
    function makeSwitch(code: string, flagName: string, label: string, checked = false): HTMLElement {
      const btn = h('button', { type: 'button', role: 'switch', class: 'ce-switch ce-switch-light', 'aria-checked': String(checked) }, h('span', { class: 'ce-switch-knob' })) as HTMLButtonElement;
      flagInputs.set(flagName, btn);
      const amount = h('small', { class: 'ce-switch-item-amount' }, '—');
      switchAmount.set(code, amount);
      btn.addEventListener('click', () => { btn.setAttribute('aria-checked', String(btn.getAttribute('aria-checked') !== 'true')); scheduleQuote(); });
      return h('div', { class: 'ce-switch-item' }, h('span', { class: 'ce-switch-item-label' }, label), btn, amount);
    }
    const flags = h('div', { class: 'ce-switch-group' }, CHARGE_SWITCHES.filter((item) => active.has(item.code)).map((item) =>
      makeSwitch(item.code, item.flag, item.label, item.code === 'NIGHT' ? insideNight(form.night_window) : false)));

    const proofNote = h('small', { class: 'ce-hint' }, 'Foto bukti transfer pelanggan (JPG/PNG).');
    const proofPreview = h('img', { class: 'ce-photo-preview', alt: 'Pratinjau bukti transfer', hidden: true });
    const proofInput = h('input', { type: 'file', accept: 'image/jpeg,image/png', id: 'proof-input' });
    const proofField = h('div', { class: 'ce-field', hidden: true }, h('label', { for: 'proof-input' }, 'Bukti transfer', h('span', { class: 'ce-required' }, ' *')), proofInput, proofPreview, proofNote);
    proofInput.addEventListener('change', () => {
      const file = proofInput.files?.[0];
      paymentProof = ''; proofPreview.hidden = true;
      if (!file) return;
      void compressImage(file, 1280, 420_000).then((dataUrl) => { paymentProof = dataUrl; proofPreview.src = dataUrl; proofPreview.hidden = false; }, (error: unknown) => { proofInput.value = ''; toast(error instanceof Error ? error.message : 'Foto tidak dapat diproses.', 'error'); });
    });
    f.payment_method.input.addEventListener('change', () => { proofField.hidden = f.payment_method.value() !== 'BANK_TRANSFER'; });

    const summary = h('div', { class: 'ce-inline-notice', role: 'alert', hidden: true });
    const stats = { pembelian: h('div', { class: 'ce-stat' }), ongkir: h('div', { class: 'ce-stat' }), charge: h('div', { class: 'ce-stat' }), tagihan: h('div', { class: 'ce-stat ce-stat-tagihan' }) };
    const statBlock = (host: HTMLElement, label: string, value: string) => mount(host, h('span', { class: 'ce-stat-label' }, label), h('span', { class: 'ce-stat-value' }, value));
    const quoteDetails = h('details', { class: 'ce-fold' }, h('summary', null, 'Rincian lengkap'), h('div', { class: 'ce-quote', 'aria-live': 'polite' }));
    const submit = button('PROSES ORDER', { variant: 'primary', large: true, icon: 'check' });

    const itemList = () => [...chosenItems.entries()].map(([product_id, item]) => ({ product_id, quantity: item.quantity }));
    const flagValue = (name: string): boolean => flagInputs.get(name)?.getAttribute('aria-checked') === 'true';
    const pricing = () => ({
      service_code: f.service_code.value(), tariff_type: f.tariff_type.value(), route: f.route.value(), order_count: Number(order_count.value()) || 0, extra_stops: Number(extra_stops.value()) || 0, waiting_minutes: Number(waiting_minutes.value()) || 0,
      night: flagValue('night'), rain: flagValue('rain'), out_of_operation: flagValue('out_of_operation'), round_trip: flagValue('round_trip'),
    });

    function drawQuote(quote: Quote | ApiError | null): void {
      const box = quoteDetails.lastElementChild as HTMLElement;
      if (!quote) {
        statBlock(stats.pembelian, 'Pembelian', rupiah(0)); statBlock(stats.ongkir, 'Ongkir', rupiah(0)); statBlock(stats.charge, 'Charge', rupiah(0)); statBlock(stats.tagihan, 'Tagihan', rupiah(0));
        mount(box, h('small', { class: 'ce-hint' }, 'Isi region tujuan untuk melihat estimasi ongkir.'));
      } else if ('lines' in quote) {
        statBlock(stats.pembelian, 'Pembelian', rupiah(quote.product_subtotal ?? 0));
        statBlock(stats.ongkir, 'Ongkir', rupiah(quote.delivery_fee));
        statBlock(stats.charge, 'Charge', rupiah(quote.additional_charge));
        statBlock(stats.tagihan, 'Tagihan', rupiah(quote.total_amount));
        mount(box, ...quote.lines.map((line) => h('div', { class: 'ce-quote-line' }, h('span', null, line.label), h('strong', null, rupiah(line.amount)))),
          h('div', { class: 'ce-quote-total' }, h('span', null, 'Total tagihan pelanggan'), h('strong', null, rupiah(quote.total_amount))),
          h('small', { class: 'ce-hint' }, 'Komisi Anda ' + quote.commission_percent + '% dari ongkos kirim = ' + rupiah(quote.commission_amount) + '. Angka final dihitung ulang server saat order dibuat.'));
        for (const [code, node] of switchAmount) { const line = quote.lines.find((item) => item.code === code); node.textContent = line ? '+' + rupiah(line.amount) : '—'; }
      } else mount(box, h('div', { class: 'ce-quote-error' }, icon('alert', { size: 16 }), quote.message));
    }

    function scheduleQuote(): void {
      window.clearTimeout(quoteTimer);
      quoteTimer = window.setTimeout(() => {
        const destination = f.destination_region.value();
        if (destination.length < 2) { drawQuote(null); return; }
        const token = ++quoteToken;
        void post<Quote>('driver/orders/quote', { ...pricing(), destination_region: destination, items: itemList(), ...(/^(\+62|62|0)8\d{7,12}$/.test(f.customer_whatsapp.value().replace(/[ ()-]/g, '')) ? { customer_whatsapp: f.customer_whatsapp.value() } : {}), ...(f.pickup_region.value() ? { origin_region: f.pickup_region.value() } : {}) }).then(
          ({ data }) => { if (token === quoteToken) drawQuote(data); },
          (error: ApiError) => { if (token === quoteToken) drawQuote(error); },
        );
      }, 450);
    }
    for (const item of [f.service_code, f.tariff_type, f.route, f.destination_region, f.pickup_region] as Field[]) { item.input.addEventListener('input', scheduleQuote); item.input.addEventListener('change', scheduleQuote); }
    order_count.input.addEventListener('input', scheduleQuote);
    extra_stops.input.addEventListener('input', scheduleQuote);
    waiting_minutes.input.addEventListener('change', scheduleQuote);

    outlet.input.addEventListener('change', () => {
      const match = outlet.suggestions().find((item) => item.name.trim().toLowerCase() === outlet.value().trim().toLowerCase());
      const known = match ? extras.outlets.find((item) => item.id === match.id) : undefined;
      if (known) { f.pickup_address.input.value = capitalizeWords(known.address); if (known.region_name) f.pickup_region.input.value = known.region_name; resolvedOutletId = known.id; }
      else resolvedOutletId = null;
      pickupRegionStatus(known && known.region_name ? true : undefined);
      scheduleQuote();
    });

    // Master-data autofill: an existing customer's name plus their most recently used destination, keyed by WhatsApp number.
    let lookupToken = 0;
    async function lookupCustomerByWhatsapp(): Promise<void> {
      const value = f.customer_whatsapp.value().replace(/[ ()-]/g, '');
      if (!/^(\+62|62|0)8\d{7,12}$/.test(value)) return;
      const token = ++lookupToken;
      try {
        const { data } = await get<KnownCustomer>('driver/customers/lookup?whatsapp=' + encodeURIComponent(value));
        if (token !== lookupToken) return;
        if (!data.known) return;
        if (data.name && !f.customer_name.value()) f.customer_name.input.value = capitalizeWords(data.name);
        if (data.address && !f.destination_address.value()) f.destination_address.input.value = capitalizeWords(data.address);
        if (data.region_name && !f.destination_region.value()) { f.destination_region.input.value = data.region_name; destinationRegionStatus(true); }
        toast('Pelanggan terdaftar ditemukan, data terisi otomatis.', 'success');
        scheduleQuote();
      } catch { /* lookup is a convenience only; a failure just leaves the form for manual entry */ }
    }
    f.customer_whatsapp.input.addEventListener('blur', () => { void lookupCustomerByWhatsapp(); });

    const productName = comboField({ name: 'product_name', label: 'Nama produk', placeholder: 'Ketik nama produk', fetchUrl: 'driver/products', capitalize: true });
    const productPrice = stepperField({ name: 'product_price', label: 'Harga', value: 0, step: 1000, money: true, max: 100_000_000 });
    const productQty = stepperField({ name: 'product_qty', label: 'Jumlah', value: 1, max: 999 });
    productName.input.addEventListener('change', () => {
      const match = productName.suggestions().find((item) => item.name.trim().toLowerCase() === productName.value().trim().toLowerCase());
      const known = match ? extras.products.find((item) => item.id === match.id) : undefined;
      if (known) productPrice.input.value = String(known.price);
    });
    const itemsList = h('div', { class: 'ce-list' });
    const totalPembelianRow = h('div', { class: 'ce-row-between' });
    function drawItems(): void {
      mount(itemsList, [...chosenItems.entries()].map(([id, item]) => h('article', { class: 'ce-list-item' },
        h('div', null, h('strong', null, item.name), h('small', null, item.quantity + ' × ' + rupiah(item.price) + ' = ' + rupiah(item.price * item.quantity))),
        button('Hapus', { variant: 'ghost', icon: 'x', onClick: () => { chosenItems.delete(id); drawItems(); scheduleQuote(); } }))));
      const total = [...chosenItems.values()].reduce((sum, item) => sum + item.price * item.quantity, 0);
      mount(totalPembelianRow, h('strong', null, 'Total Pembelian'), h('strong', null, rupiah(total)));
      syncItemDerived();
    }
    const addProduct = button('Tambah produk', { variant: 'primary', icon: 'plus', onClick: (_event, target) => {
      const name = productName.value();
      if (!name) { productName.setError('Isi nama produk.'); return; }
      productName.setError(null);
      void withBusy(target, async () => {
        const match = productName.suggestions().find((item) => item.name.trim().toLowerCase() === name.trim().toLowerCase());
        const known = match ? extras.products.find((item) => item.id === match.id) : undefined;
        const price = Number(productPrice.value()) || 0;
        const quantity = Math.max(1, Math.floor(Number(productQty.value()) || 1));
        const resolved = known ?? (await post<Product>('driver/products/resolve', { name, price, unit: f.order_unit.value() || 'Pcs' })).data;
        if (!extras.products.some((item) => item.id === resolved.id)) extras.products.push(resolved);
        const existing = chosenItems.get(resolved.id);
        chosenItems.set(resolved.id, { name: resolved.name, price: resolved.price, quantity: (existing?.quantity ?? 0) + quantity });
        productName.input.value = ''; productPrice.input.value = '0'; productQty.input.value = '1';
        drawItems(); scheduleQuote();
      }, (error) => toast(error.message, 'error'));
    } });
    const productCard = h('div', { id: 'produk-card' }, card('Produk', h('div', { class: 'ce-stack' },
      productName.root, productPrice.root, productQty.root, addProduct, itemsList, totalPembelianRow,
      h('small', { class: 'ce-hint' }, 'Harga produk dihitung server dan ditambahkan ke tagihan pelanggan. Komisi tetap dari ongkos kirim.'))));

    // AI helper: the proposal only pre-fills the form; the driver still reviews everything before submitting.
    const parseText = field({ name: 'chat', label: 'Chat pelanggan', multiline: true, maxlength: 4000, placeholder: 'Tempel chat WhatsApp pelanggan di sini…' });
    const parseNote = h('div', { class: 'ce-inline-notice', role: 'status', hidden: true });
    const parseButton = button('Isi form otomatis', { icon: 'star', full: true, onClick: (_event, target) => {
      const text = parseText.value();
      parseText.setError(null);
      if (text.length < 10) { parseText.setError('Tempel chat minimal 10 karakter.'); return; }
      void withBusy(target, async () => {
        const { data } = await post<Parsed>('driver/orders/parse', { text }, { timeoutMs: 40_000 });
        if (data.service_code) { f.service_code.input.value = data.service_code; syncFamily(); }
        if (data.customer_name) f.customer_name.input.value = capitalizeWords(data.customer_name);
        if (data.customer_whatsapp) f.customer_whatsapp.input.value = localPhone(data.customer_whatsapp);
        if (data.pickup.address) f.pickup_address.input.value = capitalizeWords(data.pickup.address);
        if (data.destination.address) f.destination_address.input.value = capitalizeWords(data.destination.address);
        if (data.destination.region_name) f.destination_region.input.value = data.destination.region_name;
        if (data.item_description) f.item_description.input.value = capitalizeWords(data.item_description);
        if (data.notes) f.notes.input.value = capitalizeWords(data.notes);
        if (data.payment_method) { f.payment_method.input.value = data.payment_method; proofField.hidden = data.payment_method !== 'BANK_TRANSFER'; }
        drawItems(); scheduleQuote();
        parseNote.hidden = false;
        parseNote.textContent = 'Form terisi dari chat' + (data.confidence === null ? '' : ' (keyakinan ' + Math.round(data.confidence * 100) + '%)') + '. Periksa semua isian sebelum membuat order.' + (data.warnings.length ? ' ' + data.warnings.join(' ') : '');
        toast('Form terisi otomatis. Periksa kembali sebelum membuat order.', 'success');
      }, (error) => { parseNote.hidden = false; parseNote.textContent = error.message; });
    } });
    const parserCard = extras.parser ? card('Isi dari chat pelanggan (AI)', [parseText.root, parseButton, parseNote, h('small', { class: 'ce-hint' }, 'AI hanya membantu mengisi form. Chat tidak disimpan.')]) : null;

    const pickupCardTitle = h('h3', null, PICKUP_LABEL.RIDE);
    const pickupCardBody = h('div', { class: 'ce-card-body' }, outlet.root, f.pickup_address.root, f.pickup_region.root);
    const pickupCard = h('section', { class: 'ce-card' }, h('header', { class: 'ce-card-head' }, pickupCardTitle), pickupCardBody);

    // Deskripsi barang & jumlah order are both derived, never typed directly, for Food/Shop (from the Produk list);
    // Send keeps deskripsi barang editable (filled by the AI Parser instead) and Car/Bike hide it entirely — none
    // of them use jumlah order, so it stays locked at 0.
    function syncItemDerived(): void {
      const family = familyOf(f.service_code.value());
      const marketplace = family === 'MARKETPLACE';
      order_count.root.hidden = !marketplace;
      order_count.input.value = String(marketplace ? [...chosenItems.values()].reduce((sum, item) => sum + item.quantity, 0) : 0);
      (order_count.input as HTMLInputElement).readOnly = true;
      for (const btn of Array.from(orderCountButtons)) btn.disabled = true;
      f.item_description.root.hidden = family === 'RIDE';
      (f.item_description.input as HTMLInputElement).readOnly = marketplace;
      if (marketplace) f.item_description.input.value = [...chosenItems.values()].map((item) => capitalizeWords(item.name) + ' x' + item.quantity).join(', ');
    }

    function syncFamily(): void {
      const family = familyOf(f.service_code.value());
      pickupCardTitle.textContent = PICKUP_LABEL[family];
      outlet.root.hidden = family !== 'MARKETPLACE';
      const outletLabel = outlet.root.querySelector('label');
      if (outletLabel) outletLabel.firstChild!.textContent = OUTLET_LABEL[family];
      productCard.hidden = family !== 'MARKETPLACE';
      const unitOptions = unitsForFamily(family);
      // order_unit is a button-group field; rebuild it in place so options always match the selected service family.
      const current = f.order_unit.value();
      const rebuilt = field({ name: 'order_unit', label: 'Satuan', buttons: true, options: unitOptions, value: unitOptions.some((item) => item.value === current) ? current : unitOptions[0]!.value });
      f.order_unit.root.replaceWith(rebuilt.root);
      f.order_unit = rebuilt;
      syncItemDerived();
      scheduleQuote();
    }
    f.service_code.input.addEventListener('change', syncFamily);

    // A function, not a static array: f.order_unit is replaced whenever the service family changes (fresh button options), so this must always read the current one.
    const allFields = (): Field[] => [f.customer_whatsapp, f.customer_name, f.destination_address, f.destination_region, f.service_code, f.tariff_type, f.route, f.pickup_address, f.pickup_region, order_count, f.order_unit, extra_stops, waiting_minutes, f.item_description, f.notes, f.payment_method];
    const extrasFold = h('details', { class: 'ce-fold ce-fold-card' },
      h('summary', null, 'Rincian charge & biaya tambahan'),
      h('div', { class: 'ce-stack' },
        f.item_description.root,
        h('div', { class: 'ce-two' }, order_count.root, f.order_unit.root),
        h('div', { class: 'ce-two' }, extra_stops.root, waiting_minutes.root),
        flags));
    const formNode = h('form', { class: 'ce-form', novalidate: true },
      summary, regionList, parserCard,
      card('Pelanggan', [f.customer_whatsapp.root, f.customer_name.root, f.destination_address.root, f.destination_region.root]),
      card('Layanan', [f.service_code.root, f.tariff_type.root, f.route.root]),
      pickupCard,
      productCard,
      extrasFold,
      card('Pembayaran', [f.payment_method.root, proofField]),
      card('Catatan', [f.notes.root]),
      quoteDetails,
    );
    submit.type = 'button';
    submit.addEventListener('click', () => formNode.requestSubmit());
    const actionBar = h('div', { class: 'ce-sticky-action' },
      h('div', { class: 'ce-sticky-stats' }, stats.pembelian, stats.ongkir, stats.charge, stats.tagihan),
      submit);

    formNode.addEventListener('submit', (event) => {
      event.preventDefault();
      const all = allFields();
      for (const item of all) item.setError(null);
      summary.hidden = true;
      const missing = all.filter((item) => item.input.required && item.value() === '');
      if (f.payment_method.value() === 'BANK_TRANSFER' && !paymentProof) { summary.hidden = false; summary.textContent = 'Unggah bukti transfer terlebih dahulu.'; return; }
      if (missing.length) { for (const item of missing) item.setError('Wajib diisi.'); summary.hidden = false; summary.textContent = 'Lengkapi ' + missing.length + ' isian wajib.'; missing[0]!.input.focus(); return; }
      const family = familyOf(f.service_code.value());
      // A brand-new outlet only gets an id from the server (driver/outlets/resolve), so offline drafting is limited
      // to an existing outlet or no outlet at all (AC-DRV-007's "limited" offline mode, not full offline-first).
      if (!navigator.onLine && family === 'MARKETPLACE' && outlet.value() && !resolvedOutletId) {
        summary.hidden = false; summary.textContent = 'Outlet baru memerlukan koneksi internet untuk disimpan. Pilih outlet yang sudah pernah dipakai, atau coba lagi setelah online.';
        return;
      }
      void withBusy(submit, async () => {
        if (navigator.onLine && family === 'MARKETPLACE' && outlet.value() && !resolvedOutletId) {
          const { data } = await post<Outlet>('driver/outlets/resolve', { name: outlet.value(), address: f.pickup_address.value(), ...(f.pickup_region.value() ? { region_name: f.pickup_region.value() } : {}) });
          resolvedOutletId = data.id;
        }
        const payload = {
          ...pricing(), customer_name: f.customer_name.value(), customer_whatsapp: f.customer_whatsapp.value(),
          pickup: { ...(resolvedOutletId ? { outlet_id: resolvedOutletId } : {}), address: f.pickup_address.value(), ...(f.pickup_region.value() ? { region_name: f.pickup_region.value() } : {}) }, items: itemList(),
          destination: { address: f.destination_address.value(), region_name: f.destination_region.value() },
          order_unit: f.order_unit.value() || 'Pcs', ...(f.item_description.value() ? { item_description: f.item_description.value() } : {}), ...(f.notes.value() ? { notes: f.notes.value() } : {}),
          payment_method: f.payment_method.value(), ...(f.payment_method.value() === 'BANK_TRANSFER' ? { payment_proof: paymentProof } : {}),
        };
        if (!navigator.onLine) {
          enqueue('driver-order-create', 'POST', 'driver/orders', payload, f.customer_name.value() + ' — ' + f.destination_region.value());
          drawQueued();
          return;
        }
        try {
          const { data } = await post<Created>('driver/orders', payload, { idempotencyKey, timeoutMs: 45_000 });
          drawDone(data);
        } catch (error) {
          if (error instanceof ApiError && error.code === 'NETWORK') {
            enqueue('driver-order-create', 'POST', 'driver/orders', payload, f.customer_name.value() + ' — ' + f.destination_region.value());
            drawQueued();
            return;
          }
          throw error;
        }
      }, (error) => {
        // Server field names use dots (destination.address); match them to the labelled inputs.
        if (showIssues(all, error)) { summary.hidden = false; summary.textContent = 'Periksa isian yang ditandai merah.'; return; }
        summary.hidden = false; summary.textContent = error.message;
      });
    });

    /** Order accepted locally but not yet sent to the server (AC-DRV-007): no order code or invoice link exists
     * until the queue flushes, so this is deliberately a different, more limited screen than drawDone. */
    function drawQueued(): void {
      mount(host, h('div', { class: 'ce-stack' },
        h('div', { class: 'ce-success' }, icon('history', { size: 32 }), h('h1', { class: 'ce-page-title' }, 'Order disimpan, menunggu koneksi'),
          h('p', { class: 'ce-muted' }, 'Order untuk ' + f.customer_name.value() + ' akan dikirim otomatis begitu perangkat tersambung internet kembali. Kode order dan link invoice baru tersedia setelah terkirim — pantau lewat lencana "Antrian offline".')),
        button('Ke Beranda', { variant: 'primary', full: true, icon: 'home', onClick: () => navigate('/beranda') }),
        button('Buat order lagi', { full: true, icon: 'plus', onClick: () => renderDriverOrderForm(host, app, navigate) })));
    }

    function drawDone(order: Created): void {
      const link = window.location.origin + order.portal_url;
      const message = 'Halo ' + order.customer_name + ', berikut invoice pesanan Anda di Cak Ed (' + order.order_code + '): ' + link;
      const family = familyOf(f.service_code.value());
      mount(host, h('div', { class: 'ce-stack' },
        h('div', { class: 'ce-success' }, icon('check', { size: 32 }), h('h1', { class: 'ce-page-title' }, 'Order dibuat'), h('p', { class: 'ce-muted' }, order.order_code + ' · Invoice ' + order.invoice.number + ' · ' + rupiah(order.total_amount))),
        card('Kirim invoice ke pelanggan', shareLinkRow(link, message, order.customer_whatsapp, 'Link berlaku sampai ' + new Date(order.portal_expires_at).toLocaleDateString('id-ID') + '. Simpan atau kirim sekarang; link ini hanya ditampilkan sekali.')),
        button('Buka order', { variant: 'primary', full: true, icon: 'route', onClick: () => navigate('/order/' + order.id) }),
        button('Buat order lagi', { full: true, icon: 'plus', onClick: () => renderDriverOrderForm(host, app, navigate) }),
        badge('Progress order dimulai dari Menuju ' + PICKUP_LABEL[family], 'info', 'progress')));
    }

    mount(host, h('div', { class: 'ce-stack ce-has-sticky' }, h('h1', { class: 'ce-page-title' }, 'Order Baru'), formNode, actionBar));
    syncFamily();
    drawItems();
    scheduleQuote();
  }
}
