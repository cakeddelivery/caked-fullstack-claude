import { splitPlaces, type ChatPlace } from '../../shared/order-chat/places.js';
import { joinPlaceDetails, orderDetailLabel } from '../../shared/order-detail.js';
import { placeParts } from '../../shared/order-chat/places.js';
import { matchOutlet, type OutletCandidate, type OutletMatch } from '../../shared/outlet-match.js';
import { detailCount, outletMatchNote, placeFold, type PlaceFold } from '../ui/place-fold.js';
import { isOnePlaceService } from '../../shared/cash-service.js';
import { cashFields } from './cash-service.js';
import { get, post } from '../ui/api.js';
import { badge, button, capitalizeWords, card, field, keyValues, openDialog, showIssues, toast, withBusy, type Field } from '../ui/components.js';
import { chatReport, fieldLabel, markFieldChecks } from '../ui/chat-report.js';
import { h, mount } from '../ui/dom.js';
import { addressSuggestions } from '../ui/address-suggest.js';
import { rupiah } from '../ui/format.js';
import { manualOrderDraft, regionChoices, type ManualValues, type ParsedChat } from '../ui/order-manual-draft.js';
import { watchChat } from '../ui/chat-sync.js';
import { attachRegionCombobox, type RegionOption } from '../ui/region-combobox.js';
import { attachRegionSuggestion } from '../ui/region-suggest-ui.js';
import { regionLocator } from '../ui/region-locator.js';
import { rainDetector } from '../ui/rain-detector.js';
import { shareLinkRow } from './order-share.js';
import { photoField } from './register.js';

type DriverOption = { id: string; driver_code: string; full_name: string; bid_status: string; operational_state?: string; gacor?: boolean; rating_summary?: { average?: number; count?: number } | null };
type Created = { status?: string; id: string; order_code: string; total_amount: number; customer_name: string; customer_whatsapp: string; portal_url: string; portal_link: string; portal_message: string; portal_expires_at: string; invoice: { number: string } };
type Quote = { delivery_fee: number; additional_charge: number; product_subtotal: number; reward_discount: number; total_amount: number };

const SERVICES = [{ value: 'ED_FOOD', label: 'Ed Food' }, { value: 'ED_BIKE', label: 'Ed Bike' }, { value: 'ED_SEND', label: 'Ed Send' }, { value: 'ED_SHOP', label: 'Ed Shop' }, { value: 'ED_CASH', label: 'Tarik/Setor Tunai' }, { value: 'ED_CAR', label: 'Ed Car' }, { value: 'ED_RANDOM', label: 'Ed-Random' }];
const PICKUP_LABEL: Record<string, string> = { ED_FOOD: 'Alamat Pembelian (Toko/Resto)', ED_SHOP: 'Alamat Pembelian (Toko)', ED_BIKE: 'Alamat Jemput', ED_CAR: 'Alamat Jemput', ED_SEND: 'Alamat Pengambilan Barang', ED_RANDOM: 'Lokasi Bantuan' };

/**
 * "Order manual" (Owner request, 28 Sep 2026): an admin keys in an order that arrived by WhatsApp or phone. It becomes an
 * ordinary order at WAITING_ADMIN with the fare read from the destination region, exactly like a Customer-portal order;
 * the admin then assigns a driver from the order list, and the invoice link can be sent to the customer straight away.
 */
export type ManualOrderHandle = {
  isOpen: () => boolean;
  /** Menambah teks ke kolom chat lalu membacanya; isian yang sudah diketik admin dipertahankan. */
  addChat: (text: string) => void;
  whatsapp: () => string;
  setWhatsapp: (value: string) => void;
  chatLength: () => number;
  chatText: () => string;
};
/** Dipakai panel samping: menambahkan sesuatu di layar "Order Dibuat", dan membuat order berikutnya lewat panel. */
export type ManualOrderOptions = {
  onDone?: (order: { order_code: string; portal_message: string; customer_name: string }) => HTMLElement;
  again?: () => void;
  /** Panel samping di samping WhatsApp Web (Cak Ed, 30 Des 2026): tanpa kolom total pembelian, metode pembayaran,
   * bukti transfer, dan catatan; admin memilih Tunjuk Driver atau Lelang Gacor dulu per order. */
  panel?: boolean;
  /** Draf per akun di panel, supaya PC bersama tidak menampilkan draf admin sebelumnya. */
  draftKey?: string;
};

export function openAdminOrderDialog(navigate: (path: string) => void, onCreated?: () => void, options: ManualOrderOptions = {}): ManualOrderHandle {
  const panel = options.panel === true;
  const idempotencyKey = crypto.randomUUID();
  const service = field({ name: 'service_code', label: 'Jenis Layanan', required: true, buttons: true, options: SERVICES, value: 'ED_FOOD' });
  const whatsapp = field({ name: 'customer_whatsapp', label: 'Nomor WhatsApp Pelanggan', type: 'tel', required: true, inputmode: 'tel', placeholder: 'Contoh: 081234567890' });
  const name = field({ name: 'customer_name', label: 'Nama Pelanggan', required: true, maxlength: 120, capitalize: true });
  const pickup = addressSuggestions(field({ name: 'pickup.address', label: PICKUP_LABEL.ED_FOOD!, required: true, multiline: true, maxlength: 500, capitalize: true }));
  const pickupRegion = field({ name: 'pickup.region_name', label: 'Region Asal (Opsional)', maxlength: 120, capitalize: true });
  // Order banyak tempat (Cak Ed, 1 Jan 2027): tempat kedua dan seterusnya; chat yang menyebut beberapa tempat mengisinya sendiri.
  type Place = { address: Field; region: Field; detail: Field; root: HTMLDetailsElement; fold: PlaceFold; note: HTMLElement; match: OutletMatch<OutletCandidate>['kind'] | null; outlet: string | null; written: string | null; writtenDetail: string };
  let places: Place[] = [];
  const placeRows = h('div', { class: 'ce-stack' });
  const addPlaceButton = button('Tambah Tempat', { icon: 'plus', full: true, onClick: () => { if (places.length >= 9) { toast('Maksimal 10 Tempat Per Order.', 'info'); return; } addPlace(null); void refreshQuote(); } });
  const placesBox = h('div', { class: 'ce-stack' }, placeRows, addPlaceButton);
  const paintPlaces = (): void => {
    places.forEach((place, index) => { const label = place.address.root.querySelector('label'); if (label) label.firstChild!.textContent = 'Tempat ' + (index + 2) + ' (Nama Dan Alamat)'; });
    mount(placeRows, places.map((place) => place.root));
    paintDetails();
    paintHeads();
  };
  // Tiap tempat punya detail pesanannya sendiri (Cak Ed, 1 Jan 2027); satu tempat memakai kolom detail biasa dan isiannya ikut pindah.
  const pickupDetail = field({ name: 'pickup.detail', label: 'Detail Tempat 1', multiline: true, maxlength: 1000, capitalize: true });
  let pickupWritten = ''; let perPlaceShown = false;
  const firstNote = h('div', { class: 'ce-stack ce-outlet-match', hidden: true });
  const firstFold = placeFold([pickup.root, firstNote, pickupRegion.root, pickupDetail.root], '');
  for (const type of ['input', 'change']) firstFold.root.addEventListener(type, () => paintHeads());
  const perPlace = (): boolean => shoppingService() && places.length > 0;
  // ---- Lipat per tempat dan outlet terdaftar (Cak Ed, 1 Jan 2027) ----
  let firstMatch: OutletMatch<OutletCandidate>['kind'] | null = null;
  const headMeta = (address: string, detail: string, match: string | null, region: string): string => [address.split(',')[0] || 'Belum Diisi', detailCount(detail),
    match === 'found' ? 'Terdaftar' : match === 'new' ? 'Outlet Baru' : match === 'choose' ? 'Pilih Outlet' : null, region ? null : 'Region Kosong'].filter(Boolean).join(' · ');
  function paintHeads(): void {
    const multi = perPlace();
    firstFold.paint('Tempat 1', headMeta(pickup.value(), pickupDetail.value(), firstMatch, pickupRegion.value()), multi);
    places.forEach((place, index) => place.fold.paint('Tempat ' + (index + 2), headMeta(place.address.value(), place.detail.value(), place.match, place.region.value()), true));
  }
  /** Outlet terdaftar menulis alamat (nama lalu jalannya) dan region; isian chat itu tetap dikenali sebagai isian chat. */
  function useOutlet(place: Place | null, outlet: OutletCandidate): void {
    const address = capitalizeWords(outlet.address ? outlet.name + ', ' + outlet.address : outlet.name);
    const addressField = place ? place.address : pickup; const regionField = place ? place.region : pickupRegion;
    const untouched = place ? place.address.value() === place.written : filled.get(pickup) === pickup.value();
    addressField.input.value = address;
    if (outlet.region_name) regionField.input.value = outlet.region_name;
    if (place) { place.outlet = outlet.name; if (untouched) place.written = address; }
    else { if (untouched) { filled.set(pickup, address); if (outlet.region_name) filled.set(pickupRegion, outlet.region_name); } }
    void refreshQuote();
  }
  function showMatch(place: Place | null, match: OutletMatch<OutletCandidate> | null): void {
    if (place) place.match = match?.kind ?? null; else firstMatch = match?.kind ?? null;
    outletMatchNote(place ? place.note : firstNote, match, (chosen) => { useOutlet(place, chosen); showMatch(place, { kind: 'found', outlet: chosen }); });
    paintHeads();
  }
  /** Tempat yang ditulis chat dicocokkan dengan Daftar Outlet; hanya kecocokan yang jelas yang mengisi sendiri. */
  async function matchPlace(place: Place | null, name: string, street: string): Promise<void> {
    const addressField = place ? place.address : pickup; const before = addressField.value();
    if (name.length < 2) return;
    const search = (typed: string) => get<OutletCandidate[]>('admin/outlets?status=ACTIVE&limit=30&q=' + encodeURIComponent(typed)).then((result) => result.data);
    const first = name.split(/\s+/)[0]!;
    let rows: OutletCandidate[];
    try {
      rows = await search(first.length >= 3 ? first : name);
      if (rows.length >= 30) rows = [...rows, ...await search(name)];
    } catch { return; }
    if (!form.isConnected || addressField.value() !== before || (place && !places.includes(place))) return;
    const match = matchOutlet(name, street, [...new Map(rows.map((row) => [row.id, { ...row, address: row.address === '-' ? '' : row.address }])).values()]);
    const current = place ? place.region.value() : pickupRegion.value();
    if (match.kind === 'found' && (!current || current === match.outlet.region_name)) useOutlet(place, match.outlet);
    showMatch(place, match);
  }
  const detailText = (): string => (perPlace()
    ? [joinPlaceDetails([{ name: pickup.value(), detail: pickupDetail.value() }, ...places.map((place) => ({ name: place.address.value(), detail: place.detail.value() }))]), panel && item.value() ? 'Keterangan: ' + item.value() : ''].filter(Boolean).join('\n')
    : item.value());
  function paintDetails(): void {
    const code = service.value(); const multi = perPlace();
    if (multi && !perPlaceShown && item.value() && !pickupDetail.value()) { pickupDetail.input.value = item.value(); item.input.value = ''; }
    else if (!multi && perPlaceShown && pickupDetail.value() && !item.value()) { item.input.value = pickupDetail.value(); pickupDetail.input.value = ''; }
    perPlaceShown = multi;
    const named = (part: Field, text: string): void => { const label = part.root.querySelector('label'); if (label) label.firstChild!.textContent = text; };
    pickupDetail.root.hidden = !multi;
    named(pickupDetail, orderDetailLabel(code) + ' Tempat 1');
    places.forEach((place, index) => named(place.detail, orderDetailLabel(code) + ' Tempat ' + (index + 2)));
    // Di panel, keterangan pelanggan yang berlaku untuk semua tempat tetap punya kolomnya.
    if (multi) { item.root.hidden = !panel; named(item, 'Keterangan Tambahan (Opsional)'); }
    else if (['ED_FOOD', 'ED_SHOP', 'ED_SEND', 'ED_RANDOM'].includes(code)) { item.root.hidden = false; named(item, code === 'ED_RANDOM' ? 'Butuh Bantuan Apa?' : orderDetailLabel(code)); }
  }
  function addPlace(written: string | null): void {
    const address = field({ name: 'extra_pickups.' + (places.length + 1) + '.address', label: 'Tempat', required: true, multiline: true, maxlength: 500, capitalize: true });
    const placeRegion = field({ name: 'extra_pickups.' + (places.length + 1) + '.region_name', label: 'Region Tempat Ini (Opsional)', maxlength: 120, capitalize: true });
    const detail = field({ name: 'extra_pickups.' + (places.length + 1) + '.detail', label: 'Detail', multiline: true, maxlength: 1000, capitalize: true });
    const note = h('div', { class: 'ce-stack ce-outlet-match', hidden: true });
    const remove = button('Hapus Tempat', { variant: 'ghost', size: 'sm', icon: 'x', onClick: () => { places = places.filter((item) => item !== place); paintPlaces(); void refreshQuote(); } });
    const fold = placeFold([address.root, note, placeRegion.root, detail.root, remove]);
    const place: Place = { address, region: placeRegion, detail, written: null, writtenDetail: '', outlet: null, match: null, note, fold, root: fold.root };
    // Alamat yang diketik ulang bukan lagi outlet yang dikenali dari chat.
    address.input.addEventListener('input', (event) => { if (event.isTrusted) { place.outlet = null; showMatch(place, null); } });
    for (const type of ['input', 'change']) place.root.addEventListener(type, () => paintHeads());
    if (written !== null) { address.input.value = capitalizeWords(written); place.written = address.value(); }
    attachRegionCombobox(placeRegion, () => regionOptions);
    placeRegion.input.addEventListener('change', () => { void refreshQuote(); });
    places.push(place);
    paintPlaces();
  }
  /** Tempat dari chat mengikuti chatnya; yang ditambah atau diubah admin tetap. */
  function syncPlaces(chatPlaces: readonly ChatPlace[]): void {
    const many = chatPlaces.length > 1;
    showMatch(null, null);
    if (pickupDetail.value() === pickupWritten) pickupDetail.input.value = '';
    pickupWritten = '';
    places = places.filter((place) => place.written === null || place.address.value() !== place.written || place.detail.value() !== place.writtenDetail);
    const have = new Set(places.map((place) => place.address.value().toLowerCase()));
    const lines = (place: ChatPlace): string => capitalizeWords(place.items.join('\n'));
    if (many) {
      // Detail dari chat mengisi kolom tiap tempat; tidak ada isian gabungan yang perlu dipindah.
      perPlaceShown = true;
      if (!pickupDetail.value()) { pickupDetail.input.value = lines(chatPlaces[0]!); pickupWritten = pickupDetail.value(); }
      for (const chatPlace of chatPlaces.slice(1, 10)) {
        if (places.length >= 9 || have.has(chatPlace.name.toLowerCase())) continue;
        addPlace(chatPlace.name);
        const added = places[places.length - 1]!;
        added.detail.input.value = lines(chatPlace); added.writtenDetail = added.detail.value();
      }
    }
    paintPlaces();
    if (many) {
      firstFold.root.open = false;
      for (const place of places) place.root.open = false;
      const parts = (written: string): [string, string] => { const { outlet, address } = placeParts(written); return [outlet, address ?? '']; };
      void matchPlace(null, ...parts(chatPlaces[0]!.name));
      for (const place of places) if (place.written !== null) void matchPlace(place, ...parts(chatPlaces.find((item) => capitalizeWords(item.name) === place.written)?.name ?? place.written));
    }
  }
  const shoppingService = (): boolean => service.value() === 'ED_FOOD' || service.value() === 'ED_SHOP';
  const destination = addressSuggestions(field({ name: 'destination.address', label: 'Alamat Tujuan', required: true, multiline: true, maxlength: 500, capitalize: true }));
  const region = field({ name: 'destination.region_name', label: 'Region Tujuan', required: true, maxlength: 120, capitalize: true, hint: 'Ongkir Dihitung Dari Region Tujuan.' });
  const purchase = field({ name: 'purchase_amount', label: 'Total Pembelian (Rp)', type: 'number', min: 0, inputmode: 'numeric', hint: 'Harga Barang/Makanan Yang Ditagihkan Ke Pelanggan. Kosongkan Bila Belum Diketahui.' });
  const recipientName = field({ name: 'recipient.name', label: 'Nama Penerima', maxlength: 120, capitalize: true });
  const recipientWhatsapp = field({ name: 'recipient.whatsapp', label: 'WhatsApp Penerima', type: 'tel', inputmode: 'tel' });
  const item = field({ name: 'item_description', label: 'Detail Barang', multiline: true, maxlength: 1000, capitalize: true });
  const passengers = field({ name: 'passenger_count', label: 'Jumlah Penumpang', required: true, options: [1, 2, 3, 4, 5, 6].map((count) => ({ value: String(count), label: count + ' orang' })) });
  const schedule = field({ name: 'scheduled_pickup_at', label: 'Jadwal Jemput (Opsional)', type: 'datetime-local' });
  const payment = field({ name: 'payment_method', label: 'Metode Pembayaran', required: true, buttons: true, options: [{ value: 'CASH_COD', label: 'Tunai (COD)' }, { value: 'BANK_TRANSFER', label: 'Transfer' }], value: 'CASH_COD' });
  const proof = photoField('payment_proof', 'Bukti Transfer (Opsional)', { hint: 'Unggah Bila Pelanggan Sudah Mengirim Bukti; Bisa Ditambahkan Nanti.' });
  // One step (Cak Ed, 30 Nov 2026): a driver chosen here is assigned as soon as the order is made; empty keeps the usual flow.
  const driver = field({ name: 'driver_id', label: panel ? 'Driver Yang Ditunjuk' : 'Driver (Opsional)', options: [{ value: '', label: panel ? 'Pilih Driver ON BID' : 'Tanpa Driver (Tugaskan Nanti)' }], value: '', hint: 'Hanya Driver ON BID. Bila Dipilih, Order Langsung Ditugaskan Ke Driver Ini.' });
  const assignment = field({ name: 'assignment_mode', label: 'Penunjukan Driver', buttons: true, value: 'AUCTION_GACOR', options: [
    { value: 'AUCTION_GACOR', label: 'Lelang: Gacor Dulu' }, { value: 'MANUAL', label: 'Admin Tunjuk Driver' },
  ], hint: 'Lelang Menawarkan Ke Driver Gacor Dulu, Lalu Antrean STAY, Lalu Rating 4,5 Ke Atas.' });
  const dispatchNote = h('p', { class: 'ce-hint ce-keep', hidden: !panel }, 'Memeriksa Saklar Dispatch…');
  if (panel) void get<{ enabled: boolean }>('admin/orders/dispatch-status').then(({ data }) => {
    dispatchNote.textContent = data.enabled
      ? 'Saklar Dispatch Global: Aktif. Lelang Berjalan Untuk Order Ini.'
      : 'Saklar Dispatch Global: Mati. Pilihan Lelang Di Sini Tetap Menjalankan Lelang Untuk Order Ini Saja.';
  }, () => { dispatchNote.textContent = 'Status Saklar Dispatch Tidak Terbaca. Pilihan Lelang Di Sini Tetap Berlaku Per Order.'; });
  const syncAssignment = (): void => { driver.root.hidden = panel && assignment.value() !== 'MANUAL'; if (panel && assignment.value() !== 'MANUAL') driver.input.value = ''; };
  assignment.input.addEventListener('change', syncAssignment);
  void get<DriverOption[]>('admin/drivers?status=ACTIVE&limit=100').then(({ data }) => {
    for (const item of data.filter((row) => row.bid_status === 'ON_BID')) {
      const rating = item.rating_summary?.average ? ' · ★' + Number(item.rating_summary.average).toFixed(1).replace('.', ',') : '';
      driver.input.append(h('option', { value: item.id }, item.driver_code + ' — ' + item.full_name + (item.gacor ? ' · GACOR' : item.operational_state === 'STAY' ? ' · STAY' : ' · Sedang Jalan') + rating));
    }
  }, () => undefined);
  const notes = field({ name: 'notes', label: 'Catatan (Opsional)', multiline: true, maxlength: 1000, capitalize: true });
  let regionOptions: RegionOption[] = [];
  attachRegionCombobox(region, () => regionOptions);
  attachRegionCombobox(pickupRegion, () => regionOptions);
  const regionNames = (): string[] => regionOptions.map((option) => option.name);
  attachRegionSuggestion(destination, region, regionNames, { quietWhenNone: true });
  attachRegionSuggestion(pickup, pickupRegion, regionNames, { quietWhenNone: true });
  void get<RegionOption[]>('marketplace/service-regions?detail=1', { anonymous: true }).then(({ data }) => { regionOptions = data; }, () => undefined);
  // Peta Region tahap B (Cak Ed, 30 Nov 2026, admin dan Owner): Lokasi Saya first, the map as an option, the region field when nothing is found.
  const point = regionLocator(region, { mineHint: 'Lokasi Saya Membaca Posisi Perangkat Ini. Bila Anda Tidak Di Alamat Tujuan, Pilih Di Peta.' });

  // WhatsApp draft (AC-OPS-009): the reader only fills the form below and lists what is unsure; the order exists only after the admin presses 'PROSES ORDER'.
  const chat = field({ name: 'chat', label: 'Chat WhatsApp Pelanggan', multiline: true, maxlength: 4000, placeholder: 'Tempel Chat WhatsApp Pelanggan Di Sini…' });
  const draftReport = h('div', { class: 'ce-inline-notice', role: 'status', hidden: true });
  const targets: Record<keyof ManualValues, Field> = { service, customer_whatsapp: whatsapp, customer_name: name, recipient_name: recipientName, recipient_whatsapp: recipientWhatsapp, pickup, pickup_region: pickupRegion, destination, region, item, passengers, schedule, purchase, payment, notes };
  /** Isian terakhir dari chat; dipakai untuk membedakannya dari yang diketik atau diubah admin. */
  const filled = new Map<Field, string>();
  const setField = (part: Field, value: string): void => {
    part.input.value = value;
    // Alamat dari chat tidak dicarikan di layanan saran alamat: pencarian itu berkuota dan hanya berguna saat orang mengetik.
    if (part !== pickup && part !== destination) part.input.dispatchEvent(new Event('input', { bubbles: true }));
    part.input.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const CAPITALIZED: ReadonlySet<keyof ManualValues> = new Set(['customer_name', 'recipient_name', 'pickup', 'destination', 'item', 'notes']);

  let applying = false;
  // Setelah chat pernah dibaca, chat yang diubah atau dihapus menentukan isian chat, termasuk yang sempat diketik admin (Cak Ed, 23 Des 2026).
  const initial = new Map<Field, string>(Object.values(targets).map((part) => [part, part.value()]));
  let chatRead = false; let pickedService: string | null = null; let readTurn = 0;
  const reread = h('div', { class: 'ce-choice-row', hidden: true });

  function applyChat(data: ParsedChat, keepEdits: boolean, since?: ReadonlyMap<Field, string>): void {
    applying = true;
    try { fillFromChat(data, keepEdits, since); } finally { applying = false; }
    const chatPlaces = shoppingService() ? splitPlaces(chat.value())?.places ?? [] : [];
    syncPlaces(chatPlaces);
    // Satu outlet yang ditulis chat juga dicocokkan dengan Daftar Outlet.
    if (chatPlaces.length < 2 && shoppingService() && data.pickup.outlet_name && filled.get(pickup) === pickup.value()) void matchPlace(null, data.pickup.outlet_name, data.pickup.address ?? '');
    void refreshQuote();
  }
  /** `since`: isi kolom saat chat yang diubah mulai dibaca; kolom yang diketik sesudah itu tidak ditimpa. Tanpa `since`, ketikan admin dipertahankan seperti biasa. */
  function fillFromChat(data: ParsedChat, keepEdits: boolean, since?: ReadonlyMap<Field, string>): void {
    const draft = manualOrderDraft(data);
    const values = { ...draft.values, payment: draft.values.payment || 'CASH_COD' };
    // Panel tidak punya kolom Catatan: keterangan pelanggan ikut ke kolom detail supaya tidak hilang (Cak Ed, 1 Jan 2027).
    if (panel && ['ED_FOOD', 'ED_SHOP', 'ED_SEND', 'ED_RANDOM'].includes(values.service || service.value())) values.item = [values.item, data.notes].filter(Boolean).join('\n').slice(0, 1000);
    const checks = [...draft.checks];
    // Banyak tempat: detailnya mengisi kolom tiap tempat; kolom gabungan hanya untuk keterangan tambahan di panel.
    if (['ED_FOOD', 'ED_SHOP'].includes(values.service || service.value()) && (splitPlaces(chat.value())?.places.length ?? 0) > 1) values.item = panel ? (data.notes ?? '').slice(0, 1000) : '';
    // Titik peta milik alamat sebelumnya tidak boleh ikut ke chat pelanggan lain.
    if (!keepEdits && point.point() && values.destination.toLowerCase() !== destination.value().toLowerCase()) point.clear();
    for (const [key, part] of Object.entries(targets) as [keyof ManualValues, Field][]) {
      // Panel has no purchase/payment/notes columns (Cak Ed, 30 Des 2026): parser values for them never enter.
      if (panel && (key === 'purchase' || key === 'payment' || key === 'notes')) continue;
      const value = CAPITALIZED.has(key) ? capitalizeWords(values[key]) : values[key];
      const current = part.value(); const typed = current !== '' && current.toLowerCase() !== (filled.get(part) ?? '').toLowerCase();
      if (key === 'service' && !value) continue;
      if (since) {
        if (part.value() !== since.get(part)) continue;
        setField(part, value || initial.get(part)!);
        if (value) filled.set(part, part.value()); else filled.delete(part);
        continue;
      }
      if (value === '') {
        // Sisa chat sebelumnya dibersihkan; yang diketik admin tetap dan disebutkan.
        if (current && !typed) setField(part, '');
        else if (current && !part.root.hidden) checks.push({ field: null, label: fieldLabel(part), reason: 'Tidak ada di chat, isian Anda dipertahankan.' });
        filled.delete(part);
        continue;
      }
      if (keepEdits && typed && key !== 'service') continue;
      setField(part, value);
      filled.set(part, part.value());
    }
    point.showManual();
    syncService();
    markFieldChecks({ service, customer_name: name, customer_phone: whatsapp, recipient_name: recipientName, recipient_phone: recipientWhatsapp, outlet: pickup, pickup, pickup_region: pickupRegion, destination, destination_region: region, items: item.root.hidden ? notes : item, payment, passengers, schedule: schedule.root.hidden ? notes : schedule, purchase }, checks);
    const regions = regionChoices(data.destination.region_candidates);
    mount(draftReport, chatReport({
      title: 'Draf Dari Chat, Belum Menjadi Order', readBy: data.read_by, checks, missing: draft.missing, unread: data.unread, assumptions: data.assumptions,
      services: data.service_code ? null : { ask: 'Layanan Belum Jelas. Pilih Untuk Membaca Ulang:', options: SERVICES, onPick: (value) => { void readAs(value); } },
      regions: regions.length ? { ask: values.region ? 'Region Lain Yang Mirip:' : 'Region Belum Pasti. Pilih:', options: regions, onPick: (value) => { setField(region, value); filled.set(region, region.value()); point.showManual(); toast('Region Tujuan Dipilih.', 'success'); } } : null,
    }));
    reread.hidden = true; draftReport.append(reread);
    draftReport.hidden = false;
  }
  // Tiap layanan punya kolom sendiri: bila admin mengganti layanannya, chat yang sama bisa dibaca ulang untuk layanan itu.
  service.input.addEventListener('change', () => {
    const picked = SERVICES.find((option) => option.value === service.value());
    if (applying || !filled.size || !picked || chat.value().length < 10) return;
    reread.hidden = picked.value === filled.get(service);
    mount(reread, button('Baca Ulang Chat Sebagai ' + picked.label, { size: 'sm', icon: 'star', onClick: () => { void readAs(picked.value); } }));
  });
  async function readChat(code: string | null, keepEdits: boolean, resync = false): Promise<void> {
    const turn = ++readTurn; const text = chat.value();
    const since = resync ? new Map(Object.values(targets).map((part) => [part, part.value()])) : undefined;
    const { data } = await post<ParsedChat>('admin/orders/parse', { text, ...(code ? { service_code: code } : {}) }, { timeoutMs: 40_000 });
    // Jawaban untuk chat yang sudah diubah atau dihapus dibuang.
    if (turn !== readTurn || text !== chat.value()) return;
    applyChat(data, keepEdits, since);
    chatRead = true;
    if (!resync) toast('Form Terisi Dari Chat. Periksa Sebelum Membuat Order.', 'success');
  }
  function clearChat(): void {
    readTurn++;
    draftReport.hidden = true; chat.setError(null);
    if (!chatRead) return;
    chatRead = false; pickedService = null;
    syncPlaces([]);
    applying = true;
    try {
      for (const [key, part] of Object.entries(targets) as [keyof ManualValues, Field][]) if (key !== 'service') setField(part, initial.get(part)!);
    } finally { applying = false; }
    filled.clear(); point.clear(); point.showManual(); syncService(); markFieldChecks({ service, customer_name: name, customer_phone: whatsapp, recipient_name: recipientName, recipient_phone: recipientWhatsapp, outlet: pickup, pickup, pickup_region: pickupRegion, destination, destination_region: region, items: item, payment, passengers, schedule, purchase }, []);
  }
  const readFailed = (error: Error): void => { mount(draftReport, error.message); draftReport.hidden = false; };
  const readAs = (code: string): Promise<void> => { pickedService = code; return withBusy(readButton, () => readChat(code, true), readFailed); };
  const readButton = button('Isi Form Otomatis', { icon: 'star', onClick: () => {
    chat.setError(null);
    if (chat.value().length < 10) { chat.setError('Tempel Chat Minimal 10 Karakter.'); return; }
    chatWatch.cancel(); pickedService = null;
    void withBusy(readButton, () => readChat(null, false), readFailed);
  } });
  const chatWatch = watchChat(chat.input as HTMLTextAreaElement, { read: () => { if (chatRead && form.isConnected) void readChat(pickedService, false, true).catch(readFailed); }, clear: clearChat });
  const draftCard = h('div', { class: 'ce-stack', hidden: true }, chat.root, readButton, draftReport);
  void get<{ enabled: boolean }>('admin/order-parser').then(({ data }) => { draftCard.hidden = !data.enabled; }, () => undefined);

  // Charge hujan: weather at the pickup region, else the destination point or region; the admin can overrule it (Cak Ed, 29 Nov 2026).
  const rain = rainDetector({ pickupRegion: () => pickupRegion.value(), destinationRegion: () => region.value(), point: () => point.point(), onChange: () => { void refreshQuote(); } });
  const summary = h('div', { class: 'ce-inline-notice', role: 'alert', hidden: true });
  const quoteBox = h('div', { class: 'ce-inline-notice', role: 'status' }, 'Isi Region Tujuan Untuk Melihat Estimasi Tagihan.');
  const cashPart = cashFields({ driverAccount: true });
  const submit = button('PROSES ORDER', { variant: 'primary', large: true, icon: 'check', type: 'submit' });

  const numberOrUndefined = (value: string): number | undefined => (value === '' || !Number.isFinite(Number(value)) ? undefined : Number(value));
  const purchaseValue = (): number | undefined => (!panel && ['ED_FOOD', 'ED_SHOP'].includes(service.value()) ? numberOrUndefined(purchase.value()) : undefined);
  let quoteToken = 0;
  async function refreshQuote(): Promise<void> {
    if (region.value().length < 2) return;
    const token = ++quoteToken;
    try {
      const { data } = await post<Quote>('admin/orders/quote', { service_code: service.value(), destination_region: region.value(), ...(shoppingService() && places.length ? { ...(pickupRegion.value() ? { pickup_region: pickupRegion.value() } : {}), extra_pickups: places.map((place) => (place.region.value() ? { region_name: place.region.value() } : {})) } : {}), ...(purchaseValue() !== undefined ? { purchase_amount: purchaseValue() } : {}), ...(rain.on() ? { rain: true } : {}), ...(whatsapp.value() ? { customer_whatsapp: whatsapp.value() } : {}) });
      if (token !== quoteToken) return;
      mount(quoteBox, keyValues([['Ongkos Kirim', rupiah(data.delivery_fee)], ...(data.additional_charge > 0 ? [['Biaya Tambahan', rupiah(data.additional_charge)] as const] : []), ...(data.product_subtotal > 0 ? [['Pembelian', rupiah(data.product_subtotal)] as const] : []), ...(data.reward_discount > 0 ? [['Voucher Pelanggan', '- ' + rupiah(data.reward_discount)] as const] : []), ['Total Tagihan', rupiah(data.total_amount)]]));
    } catch (error) { if (token === quoteToken) mount(quoteBox, error instanceof Error ? error.message : 'Estimasi Tidak Dapat Dimuat.'); }
  }

  function syncService(): void {
    const code = service.value();
    const label = pickup.root.querySelector('label');
    if (label) label.firstChild!.textContent = PICKUP_LABEL[code] ?? 'Alamat Jemput';
    purchase.root.hidden = panel || !(code === 'ED_FOOD' || code === 'ED_SHOP');
    for (const part of [recipientName, recipientWhatsapp]) part.root.hidden = code !== 'ED_SEND';
    item.root.hidden = !['ED_FOOD', 'ED_SHOP', 'ED_SEND', 'ED_RANDOM'].includes(code);
    item.input.required = code === 'ED_SEND' || code === 'ED_RANDOM';
    cashPart.root.hidden = code !== 'ED_CASH';
    placesBox.hidden = !shoppingService();
    // Tarik/Setor Tunai decides how it is paid from the transaction itself. The panel never asks payment at all.
    payment.root.hidden = panel || code === 'ED_CASH';
    proof.root.hidden = panel;
    notes.root.hidden = panel;
    assignment.root.hidden = !panel;
    syncAssignment();
    const itemLabel = item.root.querySelector('label');
    if (itemLabel) itemLabel.firstChild!.textContent = code === 'ED_RANDOM' ? 'Butuh Bantuan Apa?' : orderDetailLabel(code);
    const star = itemLabel?.querySelector('.ce-required');
    if (item.input.required && !star) itemLabel?.append(h('span', { class: 'ce-required' }, ' *'));
    else if (!item.input.required) star?.remove();
    const destinationLabel = destination.root.querySelector('label');
    if (destinationLabel) destinationLabel.firstChild!.textContent = code === 'ED_RANDOM' ? 'Lokasi Bantuan' : code === 'ED_CASH' ? (cashPart.kind() === 'SETOR' ? 'Alamat Pengambilan Dana' : cashPart.kind() === 'TARIK' ? 'Alamat Pengantaran Dana' : 'Alamat Pelanggan') : 'Alamat Tujuan';
    passengers.root.hidden = code !== 'ED_CAR' && code !== 'ED_BIKE';
    schedule.root.hidden = code !== 'ED_CAR' && code !== 'ED_RANDOM';
    // Ed-Random is done at one place (Cak Ed, 13 Des 2026): the form asks only for the Lokasi Bantuan, which doubles as the pickup.
    const single = isOnePlaceService(code);
    pickup.root.hidden = single; pickupRegion.root.hidden = single;
    pickup.input.required = !single;
    destination.input.required = true;
    paintDetails();
    void refreshQuote();
  }
  service.input.addEventListener('change', syncService);
  cashPart.onChange(syncService);
  region.input.addEventListener('change', () => { void refreshQuote(); });
  purchase.input.addEventListener('change', () => { void refreshQuote(); });
  // The voucher a customer saved belongs to their number.
  whatsapp.input.addEventListener('change', () => { void refreshQuote(); });
  for (const part of [region, pickupRegion]) { part.input.addEventListener('input', () => rain.refresh()); part.input.addEventListener('change', () => rain.refresh()); }
  rain.root.addEventListener('change', () => { void refreshQuote(); });
  payment.input.addEventListener('change', () => undefined);

  // Same order of sections as the driver's Order Baru form (Cak Ed, 29 Nov 2026): chat, Layanan, Pelanggan, Rute, then the admin-only part;
  // the estimate and PROSES ORDER sit in a Ringkasan panel (a column on desktop, a bar at the bottom on phones).
  const serviceCard = card('1. Layanan', h('div', { class: 'ce-stack' }, service.root));
  const customerCard = card('2. Pelanggan', h('div', { class: 'ce-stack' }, whatsapp.root, name.root, recipientName.root, recipientWhatsapp.root));
  const routeCard = card('3. Rute', h('div', { class: 'ce-stack' }, firstFold.root, placesBox, destination.root, point.root, cashPart.root, item.root, passengers.root, schedule.root, purchase.root));
  const adminCard = card('4. Khusus Admin', h('div', { class: 'ce-stack' }, assignment.root, dispatchNote, driver.root, rain.root, payment.root, proof.root, notes.root));
  const side = h('aside', { class: 'ce-om-side' }, h('div', { class: 'ce-card ce-om-summary' }, h('h3', { class: 'ce-om-summary-title' }, 'Ringkasan'), quoteBox, submit));
  const form = h('form', { class: 'ce-form ce-om-form', novalidate: true }, summary, h('div', { class: 'ce-om-grid' },
    h('div', { class: 'ce-stack ce-om-main' }, draftCard, serviceCard, customerCard, routeCard, adminCard), side));
  syncService();
  const dialog = openDialog({ title: panel ? 'Convert Chat Jadi Order' : 'Order Manual', variant: 'drawer', body: form, draftKey: options.draftKey ?? 'admin-order-create' });

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    chatWatch.cancel(); readTurn++;
    const all: Field[] = [service, whatsapp, name, ...(isOnePlaceService(service.value()) ? [] : [pickup]), destination, region, ...(service.value() === 'ED_CASH' ? cashPart.fields() : []), ...(service.value() === 'ED_SEND' || service.value() === 'ED_RANDOM' ? [item] : []), ...(service.value() === 'ED_CAR' || service.value() === 'ED_BIKE' ? [passengers] : []), ...(shoppingService() ? places.map((place) => place.address) : [])];
    for (const part of all) part.setError(null);
    pickupDetail.setError(null);
    summary.hidden = true;
    if (panel && assignment.value() === 'MANUAL' && !driver.value()) driver.setError('Pilih Driver Yang Ditunjuk.'); else driver.setError(null);
    const missing = all.filter((part) => part.input.required && part.value() === '');
    if (panel && assignment.value() === 'MANUAL' && !driver.value()) { summary.hidden = false; summary.textContent = 'Pilih Driver Yang Ditunjuk, Atau Ganti Ke Lelang Gacor.'; driver.input.focus(); return; }
    if (missing.length) { for (const part of missing) part.setError('Wajib Diisi.'); summary.hidden = false; summary.textContent = 'Lengkapi ' + missing.length + ' Isian Wajib.'; missing[0]!.input.focus(); return; }
    if (perPlace() && detailText().length > 1000) { pickupDetail.setError('Detail Semua Tempat Maksimal 1000 Huruf. Singkat Dulu.'); summary.hidden = false; summary.textContent = 'Detail Semua Tempat Terlalu Panjang.'; return; }
    const code = service.value();
    const hasRecipient = code === 'ED_SEND' && recipientName.value() && recipientWhatsapp.value();
    const payload = {
      service_code: code, customer_name: name.value(), customer_whatsapp: whatsapp.value(),
      pickup: isOnePlaceService(code) ? { address: destination.value(), region_name: region.value() } : { address: pickup.value(), ...(pickupRegion.value() ? { region_name: pickupRegion.value() } : {}) },
      destination: { address: destination.value(), region_name: region.value(), ...(point.point() ? { latitude: Number(point.point()!.latitude.toFixed(6)), longitude: Number(point.point()!.longitude.toFixed(6)) } : {}) },
      ...(shoppingService() && places.length ? { extra_pickups: places.map((place) => ({ outlet_name: (place.outlet ?? place.address.value()).slice(0, 160), address: place.address.value(), ...(place.region.value() ? { region_name: place.region.value() } : {}) })) } : {}),
      ...(purchaseValue() !== undefined ? { purchase_amount: purchaseValue() } : {}),
      ...(panel ? { assignment_mode: assignment.value(), entry_source: 'PANEL' as const } : {}),
      ...(driver.value() ? { driver_id: driver.value() } : {}),
      ...(rain.on() ? { rain: true, ...(rain.reason() ? { rain_reason: rain.reason() } : {}) } : {}),
      ...(code === 'ED_SEND' || code === 'ED_RANDOM' || ((code === 'ED_FOOD' || code === 'ED_SHOP') && detailText()) ? { item_description: detailText() } : {}), ...(code === 'ED_BIKE' && passengers.value() ? { passenger_count: Number(passengers.value()) } : {}), ...(hasRecipient ? { recipient: { name: recipientName.value(), whatsapp: recipientWhatsapp.value() } } : {}),
      ...(code === 'ED_RANDOM' && schedule.value() ? { scheduled_pickup_at: new Date(schedule.value()).toISOString() } : {}),
      ...(code === 'ED_CAR' ? { passenger_count: Number(passengers.value()), ...(schedule.value() ? { scheduled_pickup_at: new Date(schedule.value()).toISOString() } : {}) } : {}),
      ...(code === 'ED_CASH' && cashPart.value() ? { cash: cashPart.value() } : {}),
      // Panel: no payment/proof/notes columns — cash on delivery by default, nothing uploaded, no notes sent.
      payment_method: panel || code === 'ED_CASH' ? 'CASH_COD' : payment.value(), ...(!panel && proof.value() ? { payment_proof: proof.value() } : {}), ...(!panel && notes.value() ? { notes: notes.value() } : {}),
    };
    void withBusy(submit, async () => {
      const { data } = await post<Created>('admin/orders', payload, { idempotencyKey, timeoutMs: 45_000 });
      onCreated?.();
      const link = data.portal_link;
      const message = data.portal_message;
      dialog.close();
      const done = openDialog({ title: 'Order Dibuat', variant: 'drawer', body: h('div', { class: 'ce-stack' },
        h('div', { class: 'ce-success' }, h('h2', { class: 'ce-page-title' }, data.order_code), h('p', { class: 'ce-muted ce-keep' }, rupiah(data.total_amount) + ' · Invoice ' + data.invoice.number), payload.driver_id ? badge('Ditugaskan', 'success', 'check') : panel && assignment.value() === 'AUCTION_GACOR' ? badge('Lelang Gacor Berjalan', 'info', 'star') : badge('Menunggu Admin', 'info', 'stay')),
        h('p', { class: 'ce-muted ce-keep' }, payload.driver_id ? 'Order Sudah Ditugaskan Ke Driver. Kirim Invoice Ke Pelanggan:' : panel && assignment.value() === 'AUCTION_GACOR' ? 'Order Ditawarkan Ke Driver Gacor Dulu. Kirim Invoice Ke Pelanggan:' : 'Tugaskan Driver Dari Daftar Order. Kirim Invoice Ke Pelanggan:'),
        shareLinkRow(link, message, data.customer_whatsapp, 'Link Berlaku Sampai ' + new Date(data.portal_expires_at).toLocaleDateString('id-ID', { timeZone: 'Asia/Jakarta' }) + '. Simpan atau kirim sekarang; link ini hanya ditampilkan sekali.'),
        options.onDone?.(data) ?? null,
        button('Buka Di Daftar Order', { variant: 'primary', icon: 'package', onClick: () => { done.close(); navigate('/order?q=' + data.order_code); } }),
        button('Buat Order Lagi', { full: true, icon: 'plus', onClick: () => { done.close(); if (options.again) options.again(); else openAdminOrderDialog(navigate, onCreated); } })) });
    }, (error) => {
      if (showIssues(all, error)) { summary.hidden = false; summary.textContent = 'Periksa Isian Yang Ditandai Merah.'; return; }
      if ((error as { code?: string }).code === 'RAIN_REASON_REQUIRED') rain.setError('Wajib Diisi.');
      summary.hidden = false; summary.textContent = error.message;
    });
  });
  return {
    isOpen: () => dialog.root.isConnected && dialog.root.open && !dialog.root.matches('.is-closing, .is-leaving'),
    addChat(text) {
      chat.input.value = chat.value() ? chat.value() + '\n' + text : text;
      // Menyimpan draf, dan bila chat sudah pernah dibaca, membacanya ulang tanpa menimpa ketikan admin.
      chat.input.dispatchEvent(new Event('input', { bubbles: true }));
      if (chatRead || chat.value().length < 10) return;
      chatWatch.cancel();
      void withBusy(readButton, () => readChat(null, true), readFailed);
    },
    whatsapp: () => whatsapp.value(),
    setWhatsapp: (value) => { setField(whatsapp, value); },
    chatLength: () => chat.value().length,
    chatText: () => chat.value(),
  };
}
