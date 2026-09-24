import type { AppContext } from '../session.js';
import { get, post, type ApiError } from '../ui/api.js';
import { badge, button, card, errorState, field, skeleton, showIssues, toast, withBusy, type Field } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { compressImage } from '../ui/files.js';
import { rupiah } from '../ui/format.js';
import { icon } from '../ui/icons.js';
import { shareLinkRow } from './order-share.js';

type FormData = {
  services: { code: string; name: string }[]; regions: { name: string; tariff_types: string[] }[]; cancel_reasons: { code: string; label: string; fee_percent: number }[];
  night_window: { starts_at: string; ends_at: string } | null; charges: { code: string; name: string }[]; can_create: boolean;
};
type Outlet = { id: string; name: string; address: string; region_name: string | null };
type Product = { id: string; name: string; unit: string; price: number };
type Extras = { outlets: Outlet[]; products: Product[]; parser: boolean };
type Parsed = {
  service_code: string | null; customer_name: string | null; customer_whatsapp: string | null; customer_known: boolean; pickup: { outlet_id: string | null; address: string | null };
  destination: { address: string | null; region_name: string | null }; items: { product_id: string; quantity: number }[]; item_description: string | null; payment_method: string | null; notes: string | null; confidence: number | null; warnings: string[];
};
type Quote = { delivery_fee: number; additional_charge: number; product_subtotal?: number; total_amount: number; lines: { code: string; label: string; amount: number }[]; commission_percent: number; commission_amount: number };
type Created = { id: string; order_code: string; total_amount: number; customer_name: string; customer_whatsapp: string; invoice: { number: string }; portal_url: string; portal_expires_at: string };

const UNITS = ['Pcs', 'Box', 'Paket', 'Karton', 'Porsi'];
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
    const chosenItems = new Map<string, number>();

    if (!form.can_create) {
      mount(host, h('div', { class: 'ce-stack' }, h('h1', { class: 'ce-page-title' }, 'Order Baru'), card('ON BID diperlukan', h('p', { class: 'ce-muted' }, 'Aktifkan status ON BID di Beranda sebelum menambah order.')), button('Ke Beranda', { variant: 'primary', full: true, onClick: () => navigate('/beranda') })));
      return;
    }

    const regionList = h('datalist', { id: 'region-options' }, form.regions.map((region) => h('option', { value: region.name })));
    const asButtons = (count: number) => count > 0 && count <= 5;
    const f = {
      customer_whatsapp: field({ name: 'customer_whatsapp', label: 'Nomor WhatsApp pelanggan', type: 'tel', required: true, inputmode: 'tel', placeholder: 'Contoh: 081234567890' }),
      customer_name: field({ name: 'customer_name', label: 'Nama pelanggan', required: true, maxlength: 120 }),
      destination_address: field({ name: 'destination.address', label: 'Alamat tujuan', required: true, multiline: true, maxlength: 500 }),
      destination_region: field({ name: 'destination.region_name', label: 'Region tujuan', required: true, maxlength: 120, hint: 'Ketik atau pilih dari daftar tarif aktif. Ongkir tujuan dihitung dari master data region ini.' }),
      service_code: field({ name: 'service_code', label: 'Jenis layanan', required: true, buttons: asButtons(form.services.length), options: form.services.map((item) => ({ value: item.code, label: item.name })), value: form.services[0]?.code ?? '' }),
      tariff_type: field({ name: 'tariff_type', label: 'Tipe tarif', required: true, buttons: true, options: [{ value: 'LAMKOT', label: 'LAMKOT' }, { value: 'NO_LAMKOT', label: 'NO LAMKOT' }], value: 'LAMKOT' }),
      route: field({ name: 'route', label: 'Rute', required: true, buttons: true, options: [{ value: 'BEDA_ARAH', label: 'Beda arah' }, { value: 'SEARAH', label: 'Searah' }, { value: 'SEJALAN', label: 'Sejalan' }], value: 'BEDA_ARAH' }),
      outlet: field({ name: 'pickup.outlet_id', label: 'Outlet / toko langganan', options: extras.outlets.map((item) => ({ value: item.id, label: item.name })), placeholder: 'Tidak memakai outlet (isi alamat manual)' }),
      pickup_address: field({ name: 'pickup.address', label: 'Alamat jemput / ambil', required: true, multiline: true, maxlength: 500 }),
      pickup_region: field({ name: 'pickup.region_name', label: 'Region asal', maxlength: 120, hint: 'Wajib untuk tarif NO LAMKOT. Ongkir asal dihitung dari master data region ini.' }),
      item_description: field({ name: 'item_description', label: 'Deskripsi barang', maxlength: 1000 }),
      order_count: field({ name: 'order_count', label: 'Jumlah order', type: 'number', min: 0, max: 10000, inputmode: 'numeric', value: '1' }),
      order_unit: field({ name: 'order_unit', label: 'Satuan', buttons: true, options: UNITS.map((unit) => ({ value: unit, label: unit })), value: 'Pcs' }),
      extra_stops: field({ name: 'extra_stops', label: 'Tambah tempat (titik)', type: 'number', min: 0, max: 1000, inputmode: 'numeric', value: '0' }),
      waiting_minutes: field({ name: 'waiting_minutes', label: 'Waktu tunggu (menit)', type: 'number', min: 0, max: 1440, inputmode: 'numeric', value: '0', hint: 'Blok 30 menit; blok pertama gratis.' }),
      notes: field({ name: 'notes', label: 'Catatan pengiriman', multiline: true, maxlength: 1000 }),
      payment_method: field({ name: 'payment_method', label: 'Metode pembayaran', required: true, buttons: true, options: [{ value: 'CASH_COD', label: 'Tunai (COD)' }, { value: 'BANK_TRANSFER', label: 'Transfer' }], value: 'CASH_COD' }),
    };
    f.destination_region.input.setAttribute('list', 'region-options');
    f.pickup_region.input.setAttribute('list', 'region-options');
    const syncPickupRegion = () => { f.pickup_region.root.hidden = f.tariff_type.value() !== 'NO_LAMKOT'; };
    f.tariff_type.input.addEventListener('change', syncPickupRegion);
    syncPickupRegion();

    const flagInputs = new Map<string, HTMLInputElement>();
    const flag = (code: string, label: string, checked = false): HTMLElement => {
      const input = h('input', { type: 'checkbox', id: 'flag-' + code, checked });
      flagInputs.set(code, input);
      input.addEventListener('change', scheduleQuote);
      return h('label', { class: 'ce-check', for: 'flag-' + code }, input, h('span', null, label));
    };
    const active = new Set(form.charges.map((item) => item.code));
    const flags = h('div', { class: 'ce-checks' },
      active.has('NIGHT') ? flag('night', 'Charge malam', insideNight(form.night_window)) : null, active.has('RAIN') ? flag('rain', 'Charge hujan') : null,
      active.has('OUT_OF_OPERATION') ? flag('out_of_operation', 'Luar jam operasional') : null, active.has('ROUND_TRIP') ? flag('round_trip', 'Pulang-pergi (PP)') : null);

    const proofNote = h('small', { class: 'ce-hint' }, 'Foto bukti transfer pelanggan (JPG/PNG).');
    const proofPreview = h('img', { class: 'ce-photo-preview', alt: 'Pratinjau bukti transfer', hidden: true });
    const proofInput = h('input', { type: 'file', accept: 'image/jpeg,image/png', id: 'proof-input' });
    const proofField = h('div', { class: 'ce-field', hidden: true }, h('label', { for: 'proof-input' }, 'Bukti transfer', h('span', { class: 'ce-required' }, ' (wajib)')), proofInput, proofPreview, proofNote);
    proofInput.addEventListener('change', () => {
      const file = proofInput.files?.[0];
      paymentProof = ''; proofPreview.hidden = true;
      if (!file) return;
      void compressImage(file, 1280, 420_000).then((dataUrl) => { paymentProof = dataUrl; proofPreview.src = dataUrl; proofPreview.hidden = false; }, (error: unknown) => { proofInput.value = ''; toast(error instanceof Error ? error.message : 'Foto tidak dapat diproses.', 'error'); });
    });
    f.payment_method.input.addEventListener('change', () => { proofField.hidden = f.payment_method.value() !== 'BANK_TRANSFER'; });

    const summary = h('div', { class: 'ce-inline-notice', role: 'alert', hidden: true });
    const quoteBox = h('div', { class: 'ce-quote', 'aria-live': 'polite' }, h('small', { class: 'ce-hint' }, 'Isi region tujuan untuk melihat estimasi ongkir.'));
    const submit = button('Buat order dan terbitkan invoice', { variant: 'primary', type: 'submit', full: true, large: true, icon: 'check' });

    const itemList = () => [...chosenItems.entries()].map(([product_id, quantity]) => ({ product_id, quantity }));
    const number = (item: Field): number => Math.max(0, Math.floor(Number(item.value()) || 0));
    const flagValue = (code: string): boolean => flagInputs.get(code)?.checked ?? false;
    const pricing = () => ({
      service_code: f.service_code.value(), tariff_type: f.tariff_type.value(), route: f.route.value(), order_count: number(f.order_count), extra_stops: number(f.extra_stops), waiting_minutes: number(f.waiting_minutes),
      night: flagValue('night'), rain: flagValue('rain'), out_of_operation: flagValue('out_of_operation'), round_trip: flagValue('round_trip'),
    });

    function drawQuote(quote: Quote | ApiError | null): void {
      if (!quote) { mount(quoteBox, h('small', { class: 'ce-hint' }, 'Isi region tujuan untuk melihat estimasi ongkir.')); return; }
      if ('lines' in quote) {
        mount(quoteBox,
          ...quote.lines.map((line) => h('div', { class: 'ce-quote-line' }, h('span', null, line.label), h('strong', null, rupiah(line.amount)))),
          h('div', { class: 'ce-quote-total' }, h('span', null, 'Total tagihan pelanggan'), h('strong', null, rupiah(quote.total_amount))),
          h('small', { class: 'ce-hint' }, 'Komisi Anda ' + quote.commission_percent + '% dari ongkos kirim = ' + rupiah(quote.commission_amount) + '. Angka final dihitung ulang server saat order dibuat.'));
      } else mount(quoteBox, h('div', { class: 'ce-quote-error' }, icon('alert', { size: 16 }), quote.message));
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
    for (const item of [f.service_code, f.tariff_type, f.route, f.destination_region, f.pickup_region, f.order_count, f.extra_stops, f.waiting_minutes]) { item.input.addEventListener('input', scheduleQuote); item.input.addEventListener('change', scheduleQuote); }

    f.outlet.input.addEventListener('change', () => {
      const chosen = extras.outlets.find((item) => item.id === f.outlet.value());
      if (!chosen) return;
      f.pickup_address.input.value = chosen.address;
      if (chosen.region_name) f.pickup_region.input.value = chosen.region_name;
      scheduleQuote();
    });

    const productPick = field({ name: 'product_pick', label: 'Produk katalog', options: extras.products.map((item) => ({ value: item.id, label: item.name + ' — ' + rupiah(item.price) })), placeholder: 'Pilih produk…' });
    const productQty = field({ name: 'product_qty', label: 'Jumlah', type: 'number', min: 1, max: 999, inputmode: 'numeric', value: '1' });
    const itemsList = h('div', { class: 'ce-list' });
    function drawItems(): void {
      mount(itemsList, [...chosenItems.entries()].map(([id, quantity]) => {
        const product = extras.products.find((item) => item.id === id);
        return h('article', { class: 'ce-list-item' }, h('div', null, h('strong', null, product?.name ?? 'Produk'), h('small', null, quantity + ' × ' + rupiah(product?.price ?? 0) + ' = ' + rupiah((product?.price ?? 0) * quantity))),
          button('Hapus', { variant: 'ghost', icon: 'x', onClick: () => { chosenItems.delete(id); drawItems(); scheduleQuote(); } }));
      }));
    }
    const addItem = button('Tambah produk', { icon: 'plus', onClick: () => {
      const id = productPick.value();
      if (!id) { productPick.setError('Pilih produk.'); return; }
      productPick.setError(null);
      chosenItems.set(id, Math.min(999, (chosenItems.get(id) ?? 0) + Math.max(1, Math.floor(Number(productQty.value()) || 1))));
      productPick.input.value = '';
      productQty.input.value = '1';
      drawItems(); scheduleQuote();
    } });
    const productCard = extras.products.length ? card('Produk katalog (opsional)', [productPick.root, productQty.root, addItem, itemsList, h('small', { class: 'ce-hint' }, 'Harga produk dihitung server dan ditambahkan ke tagihan pelanggan. Komisi tetap dari ongkos kirim.')]) : null;

    // AI helper: the proposal only pre-fills the form; the driver still reviews everything before submitting.
    const parseText = field({ name: 'chat', label: 'Chat pelanggan', multiline: true, maxlength: 4000, placeholder: 'Tempel chat WhatsApp pelanggan di sini…' });
    const parseNote = h('div', { class: 'ce-inline-notice', role: 'status', hidden: true });
    const parseButton = button('Isi form otomatis', { icon: 'star', full: true, onClick: (_event, target) => {
      const text = parseText.value();
      parseText.setError(null);
      if (text.length < 10) { parseText.setError('Tempel chat minimal 10 karakter.'); return; }
      void withBusy(target, async () => {
        const { data } = await post<Parsed>('driver/orders/parse', { text }, { timeoutMs: 40_000 });
        if (data.service_code) f.service_code.input.value = data.service_code;
        if (data.customer_name) f.customer_name.input.value = data.customer_name;
        if (data.customer_whatsapp) f.customer_whatsapp.input.value = data.customer_whatsapp;
        if (data.pickup.outlet_id) f.outlet.input.value = data.pickup.outlet_id;
        if (data.pickup.address) f.pickup_address.input.value = data.pickup.address;
        if (data.destination.address) f.destination_address.input.value = data.destination.address;
        if (data.destination.region_name) f.destination_region.input.value = data.destination.region_name;
        if (data.item_description) f.item_description.input.value = data.item_description;
        if (data.notes) f.notes.input.value = data.notes;
        if (data.payment_method) { f.payment_method.input.value = data.payment_method; proofField.hidden = data.payment_method !== 'BANK_TRANSFER'; }
        chosenItems.clear();
        for (const item of data.items) chosenItems.set(item.product_id, item.quantity);
        drawItems(); scheduleQuote();
        parseNote.hidden = false;
        parseNote.textContent = 'Form terisi dari chat' + (data.confidence === null ? '' : ' (keyakinan ' + Math.round(data.confidence * 100) + '%)') + '. Periksa semua isian sebelum membuat order.' + (data.warnings.length ? ' ' + data.warnings.join(' ') : '');
        toast('Form terisi otomatis. Periksa kembali sebelum membuat order.', 'success');
      }, (error) => { parseNote.hidden = false; parseNote.textContent = error.message; });
    } });
    const parserCard = extras.parser ? card('Isi dari chat pelanggan (AI)', [parseText.root, parseButton, parseNote, h('small', { class: 'ce-hint' }, 'AI hanya membantu mengisi form. Chat tidak disimpan.')]) : null;

    const all: Field[] = Object.values(f);
    const extrasFold = h('details', { class: 'ce-fold ce-fold-card' },
      h('summary', null, 'Rincian charge & biaya tambahan'),
      h('div', { class: 'ce-stack' },
        f.item_description.root,
        h('div', { class: 'ce-two' }, f.order_count.root, f.order_unit.root),
        h('div', { class: 'ce-two' }, f.extra_stops.root, f.waiting_minutes.root),
        flags));
    const formNode = h('form', { class: 'ce-form', novalidate: true },
      summary, regionList, parserCard,
      card('Pelanggan', [f.customer_whatsapp.root, f.customer_name.root, f.destination_address.root, f.destination_region.root]),
      card('Layanan', [f.service_code.root, f.tariff_type.root, f.route.root]),
      card('Alamat jemput', [f.outlet.root, f.pickup_address.root, f.pickup_region.root]),
      productCard,
      extrasFold,
      card('Catatan', [f.notes.root]),
      card('Pembayaran', [f.payment_method.root, proofField]),
      card('Estimasi tagihan', quoteBox),
    );
    submit.type = 'button';
    submit.addEventListener('click', () => formNode.requestSubmit());
    const actionBar = h('div', { class: 'ce-sticky-action' }, submit);

    formNode.addEventListener('submit', (event) => {
      event.preventDefault();
      for (const item of all) item.setError(null);
      summary.hidden = true;
      const missing = all.filter((item) => item.input.required && item.value() === '');
      if (f.payment_method.value() === 'BANK_TRANSFER' && !paymentProof) { summary.hidden = false; summary.textContent = 'Unggah bukti transfer terlebih dahulu.'; return; }
      if (missing.length) { for (const item of missing) item.setError('Wajib diisi.'); summary.hidden = false; summary.textContent = 'Lengkapi ' + missing.length + ' isian wajib.'; missing[0]!.input.focus(); return; }
      const payload = {
        ...pricing(), customer_name: f.customer_name.value(), customer_whatsapp: f.customer_whatsapp.value(),
        pickup: { ...(f.outlet.value() ? { outlet_id: f.outlet.value() } : {}), address: f.pickup_address.value(), ...(f.pickup_region.value() ? { region_name: f.pickup_region.value() } : {}) }, items: itemList(),
        destination: { address: f.destination_address.value(), region_name: f.destination_region.value() },
        order_unit: f.order_unit.value() || 'Pcs', ...(f.item_description.value() ? { item_description: f.item_description.value() } : {}), ...(f.notes.value() ? { notes: f.notes.value() } : {}),
        payment_method: f.payment_method.value(), ...(f.payment_method.value() === 'BANK_TRANSFER' ? { payment_proof: paymentProof } : {}),
      };
      void withBusy(submit, async () => {
        const { data } = await post<Created>('driver/orders', payload, { idempotencyKey, timeoutMs: 45_000 });
        drawDone(data);
      }, (error) => {
        // Server field names use dots (destination.address); match them to the labelled inputs.
        if (showIssues(all, error)) { summary.hidden = false; summary.textContent = 'Periksa isian yang ditandai merah.'; return; }
        summary.hidden = false; summary.textContent = error.message;
      });
    });

    function drawDone(order: Created): void {
      const link = window.location.origin + order.portal_url;
      const message = 'Halo ' + order.customer_name + ', berikut invoice pesanan Anda di Cak Ed (' + order.order_code + '): ' + link;
      mount(host, h('div', { class: 'ce-stack' },
        h('div', { class: 'ce-success' }, icon('check', { size: 32 }), h('h1', { class: 'ce-page-title' }, 'Order dibuat'), h('p', { class: 'ce-muted' }, order.order_code + ' · Invoice ' + order.invoice.number + ' · ' + rupiah(order.total_amount))),
        card('Kirim invoice ke pelanggan', shareLinkRow(link, message, order.customer_whatsapp, 'Link berlaku sampai ' + new Date(order.portal_expires_at).toLocaleDateString('id-ID') + '. Simpan atau kirim sekarang; link ini hanya ditampilkan sekali.')),
        button('Buka order', { variant: 'primary', full: true, icon: 'route', onClick: () => navigate('/order/' + order.id) }),
        button('Buat order lagi', { full: true, icon: 'plus', onClick: () => renderDriverOrderForm(host, app, navigate) }),
        badge('Progress order dimulai dari Menuju Pickup', 'info', 'progress')));
    }

    mount(host, h('div', { class: 'ce-stack ce-has-sticky' }, h('h1', { class: 'ce-page-title' }, 'Order Baru'), formNode, actionBar));
    scheduleQuote();
  }
}
