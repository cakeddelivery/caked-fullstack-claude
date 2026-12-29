import { ApiError, post } from '../ui/api.js';
import { numberStepper } from '../ui/number-stepper.js';
import { button, field, type Field, openDialog, toast, withBusy } from '../ui/components.js';
import { cameraField } from '../ui/camera-field.js';
import { notaFill, type NotaResult } from '../../shared/nota-total.js';
import { notaNamesOutlet } from '../../shared/nota-owner.js';
import { purchaseForPlace, type PurchasePlace } from '../../shared/purchase-rows.js';
import { readNota, type NotaReading } from '../ui/nota-ocr.js';
import { h } from '../ui/dom.js';
import { rupiah } from '../ui/format.js';
import { UNIT_GROUP, type Family } from './order-meta.js';
import { needsDimensions, openItemCheckDialog, type ItemCheck, type SizeTier } from './item-check-dialog.js';
import { pickupWord, stopLabel, type ExtraPlace } from './order-extras.js';

/** What the driver enters when the order reaches Pesanan Diambil, or later when it edits the charges. Mirrors the server's pickupDetailsSchema. */
export type PickupDetails = {
  order_count?: number; item_count?: number; rain?: boolean; round_trip?: boolean; parking_amount?: number; parking_by_place?: number[]; item_description?: string; rain_photo?: string; rain_photo_info?: { taken_at: string; latitude?: number; longitude?: number; accuracy_m?: number };
  goods?: { count: number; unit: string }; item_check?: ItemCheck; purchases?: { name: string; amount: number; quantity: number; unit?: string; service_code?: string; place_index?: number }[];
};

/** A purchase already stored on the order, used to pre-fill the rows when the driver edits them. */
export type StoredPurchase = { name: string; quantity: number; unit: string | null; amount: number; service_code?: string | null };

export type PickupOrder = {
  service_code?: string | null; service_family: Family | null;
  pickup: { goods?: { count: number; unit: string } | undefined; address: string; service_code?: string | null | undefined; outlet_name?: string | null | undefined; parking_amount?: number | undefined; quantity?: number | undefined; additional?: (ExtraPlace & { parking_amount?: number | undefined; quantity?: number | undefined; service_code?: string | null | undefined })[] };
  /** Outlets already picked up: the popup shows the next one only (Owner, 6 Okt 2026). Not used when editing. */
  picked?: number;
  lines: { kind: string; label: string; amount: number }[]; item_description: string | null;
  /** Every active satuan from the Owner's master data; each place only lists the ones of its own service (Owner, 2 Nov 2026). */
  units?: { service_family: string; name: string }[];
  purchases?: StoredPurchase[];
  /** What the customer ordered from the Marketplace (poin 13): fixed, shown read-only; the driver only adds to it. */
  fixed_items?: { name: string; quantity: number; amount: number }[];
  /** Jumlah item already saved on the order (Ed Shop). */
  item_count?: number;
};

/** Satuan "Hewan" on Ed Send asks which pet it is (Cak Ed, 29 Nov 2026). The choice is kept as the start of the item description. */
const DEFAULT_PETS = ['Ayam', 'Kucing', 'Kelinci', 'Kura-kura', 'Ular', 'Bunglon'];
const isHewan = (unit: string): boolean => unit.trim().toLowerCase() === 'hewan';
const PET_PREFIX = /^Hewan: ([^.]+)\.\s*/;
const SERVICE_NAME: Record<string, string> = { ED_FOOD: 'Ed Food', ED_SHOP: 'Ed Shop', ED_SEND: 'Ed Send' };
const PARKING_OPTIONS = [{ value: '0', label: 'Tidak' }, { value: '2000', label: 'Rp2.000' }, { value: '3000', label: 'Rp3.000' }, { value: '5000', label: 'Rp5.000' }, { value: 'custom', label: 'Nominal Lain' }];
const FIXED_PARKING = new Set(['0', '2000', '3000', '5000']);
const COUNT_LABEL: Record<string, string> = { ED_FOOD: 'Jumlah Pesanan', ED_SHOP: 'Jumlah Order', ED_SEND: 'Jumlah Barang', ED_BIKE: 'Jumlah Penumpang', ED_CAR: 'Jumlah Penumpang' };

/** Names the columns the server refused, so a driver sees "Total Pembelian Tidak Valid" and not a bare "Input tidak valid" (30 Nov 2026). */
const ISSUE_LABELS: [RegExp, string][] = [
  [/purchases\.\d+\.name$/, 'Nama Tempat'], [/purchases\.\d+\.amount$/, 'Total Pembelian'], [/purchases\.\d+\.quantity$/, 'Jumlah'], [/purchases\.\d+\.unit$/, 'Satuan'],
  [/parking/, 'Parkir'], [/order_count$/, 'Jumlah Order'], [/item_count$/, 'Jumlah Item'], [/goods/, 'Jumlah Barang'], [/item_description$/, 'Deskripsi Barang'],
  [/order_unit$/, 'Satuan'], [/item_check/, 'Validasi Barang'], [/evidence_photo$/, 'Foto Nota'], [/latitude|longitude|accuracy/, 'Lokasi'],
];
export function pickupErrorText(error: unknown): string {
  if (error instanceof ApiError && error.code === 'VALIDATION_ERROR' && error.issues.length) {
    const named = [...new Set(error.issues.map((issue) => ISSUE_LABELS.find(([pattern]) => pattern.test(issue.field))?.[1] ?? issue.field.split('.').pop() ?? '').filter(Boolean))];
    if (named.length) return 'Input Tidak Valid: ' + named.join(', ') + '. Periksa Isian Tersebut.';
  }
  return error instanceof Error ? error.message : 'Pesanan Belum Dapat Diproses.';
}

/** Parkir: four fixed choices, and "Nominal lain" turns into an amount input while it is picked (same as the order form). */
function parkingPicker(initial = 0): { root: HTMLElement; amount: () => number } {
  const known = FIXED_PARKING.has(String(initial));
  const choice = field({ name: 'parking', label: 'Parkir', buttons: true, options: PARKING_OPTIONS, value: known ? String(initial) : 'custom' });
  const customTab = choice.root.querySelector('[data-value="custom"]') as HTMLElement;
  const amountInput = h('input', { type: 'number', inputmode: 'numeric', min: '0', max: '50000', step: '1000', placeholder: 'Rp', 'aria-label': 'Nominal Parkir Lain (Rp)' }) as HTMLInputElement;
  const amountBox = numberStepper(amountInput, { money: true, tab: true });
  if (!known && initial > 0) { amountInput.value = String(initial); customTab.replaceWith(amountBox); }
  choice.input.addEventListener('change', () => {
    const picked = choice.value() === 'custom';
    if (picked && customTab.isConnected) { customTab.replaceWith(amountBox); amountInput.focus(); }
    else if (!picked && amountBox.isConnected) amountBox.replaceWith(customTab);
  });
  return { root: choice.root, amount: () => (choice.value() === 'custom' ? Number(amountInput.value) || 0 : Number(choice.value()) || 0) };
}

/** A plain on/off switch in the same style as the order form's charge switches. Exported for the charge card on the order detail. */
export function switchRow(label: string, on = false): { root: HTMLElement; on: () => boolean; button: HTMLButtonElement } {
  const btn = h('button', { type: 'button', role: 'switch', class: 'ce-switch ce-switch-light', 'aria-checked': String(on), 'aria-label': label }, h('span', { class: 'ce-switch-knob' })) as HTMLButtonElement;
  btn.addEventListener('click', () => btn.setAttribute('aria-checked', String(btn.getAttribute('aria-checked') !== 'true')));
  return { root: h('div', { class: 'ce-switch-item' }, h('span', { class: 'ce-switch-item-label' }, label), btn), on: () => btn.getAttribute('aria-checked') === 'true', button: btn };
}

/** Baris total dengan latar sendiri, supaya tidak terbaca sebagai nominal outlet di atasnya (Cak Ed, 29 Des 2026). */
export const purchaseTotalBar = (label: string, amount: string | HTMLElement, note: string | null = null): HTMLElement =>
  h('div', { class: 'ce-purchase-sum' }, h('div', null, h('strong', null, label), note ? h('small', null, note) : null), typeof amount === 'string' ? h('strong', null, amount) : amount);

/**
 * The popup behind "Pesanan diambil" (Owner, 5 Okt 2026; changed 6 Okt 2026): one block per outlet with its purchase (jumlah,
 * satuan, total) and its own parkir, then the nota photo, the item details, and Validasi Barang for Ed Send. Charge hujan and PP
 * live on the order detail's charge card. `mode: 'edit'` reuses the same rows after pickup, without a new nota photo.
 */
/** The satuan buttons wrap onto more lines inside the popup instead of squeezing their labels (Cak Ed, 13 Des 2026). */
const wrapTabs = <T extends { root: HTMLElement }>(box: T): T => { box.root.querySelector('.ce-tabs')?.classList.add('ce-tabs-wrap'); return box; };

export function openPickupDialog(options: { /** Order yang sedang diambil; dibutuhkan cadangan AI pembaca nota. */ orderId?: string; order: PickupOrder; tiers: readonly SizeTier[]; mode?: 'pickup' | 'edit'; onConfirm: (details: PickupDetails, photo: string) => Promise<void> }): void {
  const { order } = options;
  const editing = options.mode === 'edit';
  const code = order.service_code ?? '';
  const family = order.service_family;
  const isMarketplace = family === 'MARKETPLACE';
  const isSend = code === 'ED_SEND';
  const word = pickupWord(code, family);
  const unitsFor = (service: string): string[] => {
    const list = (order.units ?? []).filter((unit) => unit.service_family === UNIT_GROUP[service]).map((unit) => unit.name);
    return list.length ? list : ['Pcs'];
  };
  const units = unitsFor(code);

  // Foto Nota opsional dan paling atas: total dan jumlahnya dibaca untuk mengisi kolom Food, Shop, dan Send (Cak Ed, 28 Des 2026).
  let onNota: (photo: string) => void = () => undefined;
  const nota = cameraField({ label: 'Foto Nota (Opsional)', hint: 'Ambil Foto Nota Langsung Dari Kamera.', manual: 'Foto Nota', fit: true, torch: true, photoSide: 1600, onChange: (photo) => onNota(photo) });
  const notaNote = h('small', { class: 'ce-hint ce-keep', role: 'status', hidden: true });
  // Setiap kolom yang diisi dari nota diberi tanda, karena total menjadi tagihan dan jumlah ikut menentukan charge.
  const mark = (): HTMLElement => h('small', { class: 'ce-hint ce-keep', hidden: true }, 'Dari Nota, Mohon Dicek.');
  const rowMark = mark();
  const countMark = mark();
  const goodsMark = mark();
  const payMark = mark();
  const sendCountMark = mark();
  const count = field({ name: 'order_count', label: COUNT_LABEL[code] ?? 'Jumlah Order', type: 'number', inputmode: 'numeric', min: 0, required: !editing, value: code === 'ED_BIKE' && !editing ? '1' : '', quickMode: 'set', quick: ['1', '2', '3', '4', '5'] });
  count.input.setAttribute('placeholder', '0');
  // Ed Shop has two counts (Owner, 21 Okt 2026): Jumlah Item = kinds of product bought, charged per item above the master limit.
  const placeServiceCodes = [order.pickup.service_code ?? code, ...(order.pickup.additional ?? []).map((place) => place.service_code ?? code)];
  const isShop = placeServiceCodes.includes('ED_SHOP');
  const mixedServices = new Set(placeServiceCodes).size > 1;
  // Purchases and the per-outlet parkir are Food and Shop only; a plain Send has one place and one parkir (Owner, 6 Okt 2026).
  // An Ed Send order that also stops at an Ed Shop place gets one block per place (Owner, 21 Okt 2026).
  const hasPlaces = isMarketplace || mixedServices;
  // Send's satuan comes from the master data of the delivery family; it sets the quantity tier (Owner, 6 Okt 2026).
  const unitField = wrapTabs(field({ name: 'order_unit', label: 'Satuan', buttons: units.length <= 6, options: units.map((unit) => ({ value: unit, label: unit })), value: units[0]! }));
  const savedPet = PET_PREFIX.exec(order.item_description ?? '')?.[1] ?? null;
  // The pet list is master data (Pengaturan > Satuan, keluarga Jenis Hewan); the built-in six only fill in when it is empty (Owner, 1 Des 2026).
  const masterPets = (order.units ?? []).filter((unit) => unit.service_family === 'HEWAN').map((unit) => unit.name);
  const PET_OPTIONS = masterPets.length ? masterPets : DEFAULT_PETS;
  const petField = field({ name: 'pet_kind', label: 'Jenis Hewan', buttons: PET_OPTIONS.length <= 6, options: PET_OPTIONS.map((pet) => ({ value: pet, label: pet })), value: savedPet && PET_OPTIONS.includes(savedPet) ? savedPet : PET_OPTIONS[0]! });
  const description = field({ name: 'item_description', label: 'Deskripsi Barang', multiline: true, maxlength: 1000, capitalize: true, required: !editing, value: (order.item_description ?? '').replace(PET_PREFIX, ''), quick: ['Dokumen', 'Paket Kecil', 'Makanan', 'Pakaian', 'Obat', 'Kunci / Kartu'] });
  const syncPet = (): void => { petField.root.style.display = isSend && isHewan(unitField.value()) ? '' : 'none'; };
  unitField.input.addEventListener('change', syncPet);
  if (isSend && savedPet && units.some(isHewan)) { unitField.input.value = units.find(isHewan)!; unitField.input.dispatchEvent(new Event('change', { bubbles: true })); }
  syncPet();
  // Ed Shop Rincian Order (Cak Ed, 29 Nov 2026): total barang and its satuan, only the satuan of Ed Shop. Recorded, not priced.
  const shopUnits = unitsFor('ED_SHOP');
  const savedGoods = order.pickup.goods;
  const goodsCount = field({ name: 'goods_count', label: 'Jumlah Barang', type: 'number', inputmode: 'numeric', min: 1, required: !editing, value: savedGoods ? String(savedGoods.count) : editing ? '' : '1', quickMode: 'set', quick: ['1', '2', '3', '4', '5'] });
  goodsCount.input.setAttribute('placeholder', '0');
  const goodsUnit = wrapTabs(field({ name: 'goods_unit', label: 'Satuan', buttons: shopUnits.length <= 6, options: shopUnits.map((unit) => ({ value: unit, label: unit })), value: savedGoods && shopUnits.includes(savedGoods.unit) ? savedGoods.unit : shopUnits[0]! }));
  // Ed Send Total Pembayaran: what the driver pays the sender first, paid back by the receiver (Cak Ed, 29 Nov 2026). It is saved as a purchase row.
  type SendPay = { index: number; name: string; amount: HTMLInputElement; mark: HTMLElement };
  const sendPays: SendPay[] = [];
  const payField = (input: HTMLInputElement, notaMark: HTMLElement): HTMLElement => h('div', { class: 'ce-field' }, h('label', null, 'Total Pembayaran'), h('div', { class: 'ce-money-input' }, h('span', null, 'Rp'), numberStepper(input, { money: true })), notaMark,
    h('small', { class: 'ce-hint ce-desc-hide' }, 'Isi Bila Anda Membayar Dulu Ke Pengirim; Penerima Yang Menggantinya. Kosongkan Bila Tidak Ada.'));

  // Validasi Barang for Ed Send: the same camera check the form used to show, now done at pickup.
  let check: ItemCheck | null = null;
  const checkSummary = h('small', { class: 'ce-hint' }, 'Belum Divalidasi.');
  const checkButton = button('Validasi Barang', { variant: 'secondary', icon: 'camera', full: true, onClick: () => {
    openItemCheckDialog({ tiers: options.tiers, initial: check, hideDimensions: !needsDimensions(isSend ? unitField.value() : rows[0]?.unit.value ?? ''), ongkir: order.lines.filter((line) => line.kind === 'DELIVERY_FEE').reduce((sum, line) => sum + line.amount, 0), onSaved: (saved) => {
      check = saved;
      checkSummary.textContent = 'Tervalidasi: ' + saved.size_class.toLowerCase() + ' · ' + saved.length_cm + '×' + saved.width_cm + '×' + saved.height_cm + ' cm · ' + saved.weight_kg + ' kg';
      // Gemini's suggestion, shown for comparison only. The measured size above is what gets charged.
      void post<{ size_class: string; confidence: number; reason: string }>('driver/item-check/assess', { photo: saved.photo }).then(({ data }) => {
        checkSummary.textContent += ' · Saran AI: ' + data.size_class.toLowerCase() + ' (' + Math.round(data.confidence * 100) + '%) — ' + data.reason + ' Keputusan Tetap Di Anda.';
      }, () => undefined);
    } });
  } });

  // One block per place on the route: the first is the order's own pickup, the rest are the extra outlets or shops.
  type PlaceRow = { optional: boolean; /** Ubah Pembelian sebelum outlet ini diambil: boleh dikosongkan. */ later: boolean; index: number; service: string; name: string; qty: HTMLInputElement; unit: HTMLSelectElement; amount: HTMLInputElement; parking: ReturnType<typeof parkingPicker> };
  const rows: PlaceRow[] = [];
  const placeParking = new Map<number, ReturnType<typeof parkingPicker>>();
  const stored = new Map((order.purchases ?? []).map((row) => [row.name, row]));
  // Angka 1 bawaan (Cak Ed, 29 Des 2026) bukan ketikan driver: hasil baca nota boleh menggantinya selama belum disentuh.
  const defaulted = new Set<HTMLInputElement>();
  if (!editing && !savedGoods) defaulted.add(goodsCount.input as HTMLInputElement);
  // Poin 13: a customer's Marketplace order is fixed from the app; the first place only takes additions (more of the same outlet's goods).
  const fixedItems = order.fixed_items ?? [];
  const fixedTotal = fixedItems.reduce((sum, item) => sum + item.amount, 0);
  const pickupPlaces: PurchasePlace[] = [order.pickup, ...(order.pickup.additional ?? [])];
  const places = [
    { label: stopLabel(order.pickup.outlet_name, order.pickup.address), parking: order.pickup.parking_amount ?? 0, service: order.pickup.service_code ?? code, quantity: order.pickup.quantity ?? 0 },
    ...(order.pickup.additional ?? []).map((place) => ({ label: stopLabel(place.outlet_name, place.address), parking: place.parking_amount ?? 0, service: place.service_code ?? code, quantity: place.quantity ?? 0 })),
  ];
  const soloPay = h('input', { type: 'number', inputmode: 'numeric', min: '0', max: '100000000', step: '1000', class: 'ce-tab-input', 'aria-label': 'Total Pembayaran' }) as HTMLInputElement;
  const soloPayName = word + ' 1 — ' + places[0]!.label;
  soloPay.value = stored.get(soloPayName)?.amount ? String(stored.get(soloPayName)!.amount) : '';
  soloPay.placeholder = '0';
  const totalRow = h('strong', null, rupiah(0));
  const refreshTotal = (): void => { totalRow.textContent = rupiah(fixedTotal + rows.reduce((sum, row) => sum + (Number(row.amount.value) || 0), 0)); };
  const unitSelect = (list: string[], value: string): HTMLSelectElement => field({ name: 'unit', label: 'Satuan', options: list.map((unit) => ({ value: unit, label: unit })), value }).input as HTMLSelectElement;
  // Pickup: only the outlet the driver is going to now. Editing shows every outlet.
  const shown = editing || places.length < 2 ? places.map((_place, index) => index) : [Math.min(order.picked ?? 0, places.length - 1)];
  const showSend = isSend && (editing || shown.some((index) => places[index]!.service === 'ED_SEND'));
  // Validasi Barang: required for Ed Send, optional for Ed Food and Ed Shop, hidden for Bike and Car (Cak Ed, 23 Nov 2026).
  const showCheck = showSend;
  // A Send place inside a Food or Shop order has no purchase rows, so its Jumlah Barang and Satuan (Send master data) are asked in a section of their own (Cak Ed, 7 Des 2026).
  const sendStop = !isSend && !isMarketplace && shown.some((index) => places[index]!.service === 'ED_SEND');
  const sendUnits = (order.units ?? []).filter((unit) => unit.service_family === UNIT_GROUP.ED_SEND).map((unit) => unit.name);
  const sendCount = field({ name: 'send_count', label: 'Jumlah Barang', type: 'number', inputmode: 'numeric', min: 1, required: !editing, value: '', quickMode: 'set', quick: ['1', '2', '3', '4', '5'] });
  sendCount.input.setAttribute('placeholder', '0');
  const sendUnit = wrapTabs(field({ name: 'send_unit', label: 'Satuan', buttons: (sendUnits.length || 1) <= 6, options: (sendUnits.length ? sendUnits : ['Pcs']).map((unit) => ({ value: unit, label: unit })), value: (sendUnits.length ? sendUnits : ['Pcs'])[0]! }));
  // Ed Food and Ed Shop have no Rincian Order: the purchase rows per outlet or shop already say it all (Cak Ed, 23 Nov 2026).
  const noRincian = !isSend && (code === 'ED_FOOD' || code === 'ED_SHOP');
  const placeBlocks = shown.map((index) => {
    const place = places[index]!;
    const name = word + ' ' + (index + 1) + ' — ' + place.label;
    const previous = purchaseForPlace(order.purchases ?? [], pickupPlaces, word, index);
    const buysHere = place.service !== 'ED_SEND';
    if (!buysHere) {
      // The Send place has no purchase; only its parkir is asked, and the Send fields sit under Rincian order.
      const sendParking = parkingPicker(place.parking);
      placeParking.set(index, sendParking);
      const pay = h('input', { type: 'number', inputmode: 'numeric', min: '0', max: '100000000', step: '1000', class: 'ce-tab-input', 'aria-label': 'Total Pembayaran ' + place.label }) as HTMLInputElement;
      pay.value = stored.get(name)?.amount ? String(stored.get(name)!.amount) : '';
      pay.placeholder = '0';
      const paid: SendPay = { index, name, amount: pay, mark: mark() };
      if (mixedServices) sendPays.push(paid);
      return h('div', { class: 'ce-purchase-block' }, h('strong', { class: 'ce-purchase-outlet' }, place.label + ' · ' + (SERVICE_NAME[place.service] ?? place.service)),
        mixedServices ? payField(pay, paid.mark) : null, h('div', { class: 'ce-purchase-parking' }, sendParking.root));
    }
    // An Ed Shop place asks Jumlah Item in place of Jumlah Pesanan, so the driver types the count once (Owner, 2 Nov 2026).
    const shopPlace = place.service === 'ED_SHOP';
    const countLabel = shopPlace ? 'Jumlah Item' : 'Jumlah Pesanan';
    const qty = h('input', { type: 'number', inputmode: 'numeric', min: '0', max: '10000', step: '1', class: 'ce-tab-input', 'aria-label': countLabel + ' ' + place.label }) as HTMLInputElement;
    // The number typed when the order was made shows again here instead of an empty field (Owner, 1 Nov 2026). The place's own count
    // comes first: a purchase typed on the order form used to be saved with quantity 1, which showed 1 instead of 4 (Owner, 2 Nov 2026).
    const fixedHere = index === 0 && fixedItems.length > 0;
    qty.value = fixedHere ? '' : place.quantity > 0 ? String(place.quantity) : previous ? String(previous.quantity) : shopPlace && order.item_count && shown.length === 1 ? String(order.item_count) : '';
    const later = editing && index >= (order.picked ?? places.length);
    if (!fixedHere && !later && !qty.value) { qty.value = '1'; defaulted.add(qty); }
    qty.placeholder = '0';
    const amount = h('input', { type: 'number', inputmode: 'numeric', min: '0', max: '100000000', step: '1000', class: 'ce-tab-input', 'aria-label': 'Total Pembelian ' + place.label }) as HTMLInputElement;
    amount.value = previous && !fixedHere ? String(previous.amount) : '';
    amount.placeholder = '0';
    const placeUnits = unitsFor(place.service);
    const unit = unitSelect(placeUnits, previous?.unit && placeUnits.includes(previous.unit) ? previous.unit : placeUnits[0]!);
    const parking = parkingPicker(place.parking);
    amount.addEventListener('input', refreshTotal);
    if (later) amount.addEventListener('input', () => { if (Number(amount.value) > 0 && !qty.value) qty.value = '1'; });
    rows.push({ optional: fixedHere, later, index, service: place.service, name, qty, unit, amount, parking });
    placeParking.set(index, parking);
    return h('div', { class: 'ce-purchase-block' },
      h('strong', { class: 'ce-purchase-outlet' }, place.label + (mixedServices ? ' · ' + (SERVICE_NAME[place.service] ?? place.service) : '')),
      fixedHere ? h('div', { class: 'ce-stack' },
        h('small', { class: 'ce-hint ce-keep' }, 'Pesanan Pelanggan (Tetap, Tidak Perlu Diisi Ulang)'),
        ...fixedItems.map((item) => h('div', { class: 'ce-row-between' }, h('span', null, item.name + ' × ' + item.quantity), h('span', null, rupiah(item.amount)))),
        h('div', { class: 'ce-row-between' }, h('strong', null, 'Subtotal Pesanan'), h('strong', null, rupiah(fixedTotal))),
        h('small', { class: 'ce-hint ce-desc-hide' }, 'Isi Baris Di Bawah Hanya Bila Pelanggan Menambah Pesanan Di Tempat Ini.')) : null,
      h('div', { class: 'ce-purchase-line' },
        h('div', { class: 'ce-field' }, h('label', null, countLabel), numberStepper(qty)),
        h('div', { class: 'ce-field' }, h('label', null, 'Satuan'), unit),
        h('div', { class: 'ce-field' }, h('label', null, 'Total Pembelian'), h('div', { class: 'ce-money-input' }, h('span', null, 'Rp'), numberStepper(amount, { money: true })))),
      !editing && !fixedHere ? rowMark : null,
      h('div', { class: 'ce-purchase-parking' }, parking.root));
  });
  refreshTotal();
  const required = rows.some((row) => !row.optional);

  // Bike and Car have no outlets: one parkir for the trip.
  const soloParking = hasPlaces ? null : parkingPicker(order.pickup.parking_amount ?? 0);
  // Judul bagian sudah 'Parkir'; label kolom yang sama disembunyikan agar tidak tampil dua kali (redesain 30 Nov 2026).
  soloParking?.root.querySelector(':scope > label')?.setAttribute('hidden', '');

  const pureSend = isSend && showSend && !mixedServices;
  const hasDetails = (!(isMarketplace || (isSend && !showSend)) || showSend) && !noRincian;
  // Ed Shop: Rincian Order sits under the purchase rows, with Jumlah Barang and the Ed Shop satuan.
  // A customer's Marketplace order already counts its items, so the driver is not asked for the goods count (Cak Ed, 1 Des 2026).
  const showGoods = code === 'ED_SHOP' && fixedItems.length === 0;
  // Shop places not shown in this popup (picked up earlier) keep the count they were saved with.
  const shopItemCount = (): number => {
    const typed = rows.filter((row) => row.service === 'ED_SHOP');
    const typedIndexes = new Set(typed.map((row) => row.index));
    const earlier = places.reduce((sum, place, index) => sum + (place.service === 'ED_SHOP' && !typedIndexes.has(index) ? (stored.get(word + ' ' + (index + 1) + ' — ' + place.label)?.quantity ?? 0) : 0), 0);
    // The customer's own items are part of the count and never typed again (poin 13).
    const fixedCount = fixedItems.length;
    const total = fixedCount + earlier + typed.reduce((sum, row) => sum + (Number(row.qty.value) || 0), 0);
    return total > 0 ? total : order.item_count ?? 0;
  };
  const confirm = button(editing ? 'Simpan Rincian' : 'Pesanan Diambil', { variant: 'primary', icon: 'check', full: true });

  // Satu nota untuk satu tempat yang sedang diambil: hanya kolom tempat itu yang diisi. Pesanan Marketplace yang sudah tetap tidak
  // dibaca karena notanya memuat pesanan itu juga; Bike dan Car tidak punya kolomnya.
  type NotaTarget = { input: HTMLInputElement; label: string; mark: HTMLElement; money?: boolean; from: (nota: NotaResult) => number | null };
  const targets: NotaTarget[] = [];
  if (options.orderId && !editing && (hasPlaces || isSend)) {
    const row = hasPlaces && rows.length === 1 && !rows[0]!.optional ? rows[0]! : null;
    if (row) {
      const shop = row.service === 'ED_SHOP';
      targets.push({ input: row.qty, label: shop ? 'Jumlah Item' : 'Jumlah Pesanan', mark: rowMark, from: (read) => (shop ? read.items : read.quantity) });
      targets.push({ input: row.amount, label: 'Total Pembelian', mark: rowMark, money: true, from: (read) => read.total });
      // Jumlah Barang di Rincian Order untuk seluruh order, jadi hanya dari nota bila tempat belinya satu.
      if (showGoods && places.length === 1) targets.push({ input: goodsCount.input as HTMLInputElement, label: 'Jumlah Barang', mark: goodsMark, from: (read) => read.quantity });
    }
    const sendHere = places[shown[0]!]!.service === 'ED_SEND';
    if (sendHere && sendStop) targets.push({ input: sendCount.input as HTMLInputElement, label: 'Jumlah Barang', mark: sendCountMark, from: (read) => read.quantity });
    if (sendHere && isSend) targets.push({ input: count.input as HTMLInputElement, label: 'Jumlah Barang', mark: countMark, from: (read) => read.quantity });
    const sendPay = sendHere ? (pureSend ? { amount: soloPay, mark: payMark } : sendPays.find((entry) => entry.index === shown[0])) : undefined;
    if (sendPay) targets.push({ input: sendPay.amount, label: 'Total Pembayaran', mark: sendPay.mark, money: true, from: (read) => read.total });
  }
  const hadDefault = new Set(defaulted);
  for (const input of hadDefault) input.addEventListener('input', () => defaulted.delete(input));
  const nowValue = (input: HTMLInputElement): string => (defaulted.has(input) ? '' : input.value);
  let notaTurn = 0;
  const filled = new Map<HTMLInputElement, string>();
  const shownValue = (target: NotaTarget, value: number): string => target.label + ' ' + (target.money ? rupiah(value) : String(value));
  const markRow = (): void => {
    const parts = targets.filter((target) => target.mark === rowMark && filled.has(target.input)).map((target) => (target.money ? 'Total' : 'Jumlah'));
    rowMark.textContent = parts.join(' Dan ') + ' Dari Nota, Mohon Dicek.';
    rowMark.hidden = !parts.length;
  };
  const unmark = (target: NotaTarget): void => {
    filled.delete(target.input);
    if (target.mark === rowMark) markRow(); else target.mark.hidden = true;
  };
  for (const target of targets) target.input.addEventListener('input', () => { if (filled.has(target.input) && target.input.value !== filled.get(target.input)) unmark(target); });
  const fill = (target: NotaTarget, value: number): void => {
    filled.set(target.input, String(value));
    target.input.value = String(value);
    target.input.dispatchEvent(new Event('input', { bubbles: true }));
    if (target.mark === rowMark) markRow(); else target.mark.hidden = false;
  };
  // Foto memenuhi layar HP: bawa driver ke angka yang harus dicek.
  const reveal = (target: NotaTarget): void => { target.input.closest('.ce-purchase-block, .ce-field')?.scrollIntoView?.({ block: 'center', behavior: 'smooth' }); };
  // Order beberapa outlet: nota yang tidak menyebut outlet ini bisa jadi milik outlet lain, jadi angkanya menunggu driver menekan Pakai.
  const nameOf = (place: PurchasePlace): string => place.outlet_name || place.address.split(',')[0]!;
  const report = (read: NotaReading): void => {
    if (read.total === null) { notaNote.replaceChildren('Nota Tidak Terbaca, Isi Kolom Secara Manual.'); return; }
    const done: string[] = [];
    const differs: { target: NotaTarget; value: number }[] = [];
    const unread: string[] = [];
    let first: NotaTarget | null = null;
    const here = pickupPlaces[shown[0]!]!;
    const doubtful = places.length > 1 && places[shown[0]!]!.service !== 'ED_SEND' && !notaNamesOutlet(read.text ?? '', nameOf(here));
    for (const target of targets) {
      const value = target.from(read);
      if (value === null) { if (!nowValue(target.input)) unread.push(target.label); continue; }
      const action = notaFill(nowValue(target.input), filled.get(target.input) ?? '', value);
      if (action === 'SUGGEST' || (action === 'FILL' && doubtful)) differs.push({ target, value });
      else if (action === 'FILL') { fill(target, value); done.push(shownValue(target, value)); first ??= target; }
    }
    const lines: (string | HTMLElement)[] = [];
    const say = (text: string): void => { lines.push(h('span', { class: 'ce-nota-line' }, text)); };
    if (done.length) say('Nota Terbaca: ' + done.join(', ') + '. Mohon Dicek.');
    if (differs.length) {
      if (doubtful) {
        const other = pickupPlaces.find((place, index) => index !== shown[0] && notaNamesOutlet(read.text ?? '', nameOf(place)));
        say(other ? 'Nota Ini Tampaknya Milik ' + nameOf(other) + ', Bukan ' + nameOf(here) + '.' : 'Nama ' + nameOf(here) + ' Tidak Terbaca Di Nota. Pastikan Notanya Benar.');
      }
      const use = button('Pakai', { variant: 'ghost', onClick: () => { for (const item of differs) fill(item.target, item.value); use.remove(); reveal(differs[0]!.target); } });
      say('Di Nota Tertulis ' + differs.map((item) => shownValue(item.target, item.value)).join(', ') + '.');
      lines.push(use);
    }
    if (unread.length) say(unread.join(' Dan ') + ' Tidak Terbaca Jelas, Mohon Dicek.');
    // Ed Send dihitung per satuan yang diantar, sedangkan nota mencatat barang belanjaan: keduanya bisa berbeda.
    if (targets.some((target) => (target.mark === countMark || target.mark === sendCountMark) && filled.has(target.input))) say('Cek Jumlah Barang Sesuai Satuan Yang Dikirim.');
    // Nota Ed Send bisa sudah dibayar pelanggan sendiri: mengisinya berarti penerima ditagih.
    if (targets.some((target) => target.label === 'Total Pembayaran' && filled.has(target.input))) say('Kosongkan Total Pembayaran Bila Anda Tidak Membayar Dulu.');
    if (!lines.length) say('Isian Cocok Dengan Nota.');
    notaNote.replaceChildren(...lines);
    if (first) reveal(first);
  };
  if (targets.length) onNota = (photo) => {
    const turn = ++notaTurn;
    // Foto diganti: angka dari nota lama ikut dibuang selama driver belum mengubahnya.
    for (const target of targets) {
      if (!filled.has(target.input)) continue;
      const untouched = target.input.value === filled.get(target.input);
      unmark(target);
      if (untouched) {
        const base = hadDefault.has(target.input);
        target.input.value = base ? '1' : '';
        target.input.dispatchEvent(new Event('input', { bubbles: true }));
        if (base) defaulted.add(target.input);
      }
    }
    notaNote.hidden = !photo;
    if (!photo) return;
    notaNote.replaceChildren('Membaca Nota…');
    void readNota(options.orderId!, photo, () => turn === notaTurn).then((read) => { if (turn === notaTurn) report(read); });
  };

  const dialog = openDialog({
    title: editing ? 'Ubah Pembelian' : 'Pesanan Diambil', variant: 'sheet', onClose: () => { notaTurn += 1; nota.stop(); },
    body: [
      editing ? null : h('div', { class: 'ce-stack' }, nota.root, notaNote),
      hasPlaces ? h('div', { class: 'ce-card-section' }, h('h3', null, 'Pembelian Per ' + word.toLowerCase()), h('div', { class: 'ce-stack' }, placeBlocks,
        purchaseTotalBar(shown.length > 1 ? 'Total Semua ' + (word === 'Outlet' || word === 'Toko' ? word : 'Tempat') : 'Total Pembelian', totalRow))) : null,
      showGoods ? h('div', { class: 'ce-card-section' }, h('h3', null, 'Rincian Order'), h('div', { class: 'ce-stack' }, h('div', { class: 'ce-field' }, goodsCount.root, goodsMark), goodsUnit.root)) : null,
      sendStop ? h('div', { class: 'ce-card-section' }, h('h3', null, 'Rincian Barang Ed Send'), h('div', { class: 'ce-stack' }, h('div', { class: 'ce-field' }, sendCount.root, sendCountMark), sendUnit.root)) : null,
      soloParking ? h('div', { class: 'ce-card-section' }, h('h3', null, 'Parkir'), soloParking.root) : null,
      hasDetails ? h('div', { class: 'ce-card-section' }, h('h3', null, 'Rincian Order'), h('div', { class: 'ce-stack' },
        isMarketplace || (isSend && !showSend) ? null : h('div', { class: 'ce-stack' }, h('div', { class: 'ce-field' }, count.root, countMark), isSend ? unitField.root : null),
        isSend && showSend ? petField.root : null,
        isSend && showSend && !mixedServices ? payField(soloPay, payMark) : null,
        isMarketplace || (isSend && !showSend) ? null : description.root,
        showCheck ? h('div', { class: 'ce-stack' }, checkButton, checkSummary) : null)) : null,
    ],
    // The progress appeal stays under the one main button (poin 3 and 4).
    footer: [confirm, h('small', { class: 'ce-hint ce-progress-appeal' }, 'Sesuaikan Progress Dengan Kondisi Lapangan.')],
  });

  confirm.addEventListener('click', () => {
    const incomplete = (row: PlaceRow): boolean => !(Number(row.qty.value) >= 1) || !row.unit.value || !(Number(row.amount.value) > 0);
    // An addition row stays empty when the customer added nothing; once one field is typed, all three are needed.
    const touched = (row: PlaceRow): boolean => (row.later ? Number(row.amount.value) > 0 : !row.optional || Boolean(row.qty.value) || Boolean(row.amount.value));
    if (rows.some((row) => touched(row) && incomplete(row))) {
      toast('Lengkapi Jumlah, Satuan, Dan Total Pembelian Untuk Setiap ' + word.toLowerCase() + '.', 'error');
      return;
    }
    const missing = (target: Field, text: string): void => {
      target.setError(text);
      toast(text, 'error');
      target.input.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
      target.input.focus({ preventScroll: true });
    };
    sendCount.setError(null);
    if (!editing && sendStop && !(Number(sendCount.input.value) >= 1)) return missing(sendCount, 'Jumlah Barang Wajib Diisi (Minimal 1).');
    goodsCount.setError(null);
    if (!editing && showGoods && !(Number(goodsCount.input.value) >= 1)) return missing(goodsCount, 'Jumlah Barang Wajib Diisi (Minimal 1).');
    // Rincian Order is mandatory on every service (Cak Ed, 23 Nov 2026): each empty column is named and focused.
    if (!editing && hasDetails) {
      const detailsShown = !(isMarketplace || (isSend && !showSend));
      count.setError(null); description.setError(null); unitField.setError(null);
      if (detailsShown && !(Number(count.input.value) >= 1)) return missing(count, (COUNT_LABEL[code] ?? 'Jumlah Order') + ' Wajib Diisi (Minimal 1).');
      if (detailsShown && isSend && !unitField.value()) return missing(unitField, 'Satuan Wajib Dipilih.');
      if (detailsShown && !description.value()) return missing(description, 'Deskripsi Barang Wajib Diisi.');
      if (showSend && !check) { checkSummary.textContent = 'Validasi Barang Wajib Dilakukan.'; toast('Validasi Barang Wajib Dilakukan.', 'error'); checkButton.scrollIntoView?.({ block: 'center', behavior: 'smooth' }); return; }
    }
    // Places not shown keep their saved parkir; the shown ones take the new value.
    const parkingByPlace = places.map((place, index) => placeParking.get(index)?.amount() ?? place.parking);
    const parkingTotal = hasPlaces ? parkingByPlace.reduce((sum, value) => sum + value, 0) : soloParking!.amount();
    const optionalNames = new Set(rows.filter((row) => row.optional || row.later).map((row) => row.name));
    // Ed Send Total Pembayaran rows: only the ones with an amount are sent; an editing popup replaces all rows, so a cleared amount removes its row.
    const payRows = (pureSend ? [{ name: soloPayName, amount: soloPay }] : sendPays).map((row) => ({ name: row.name, amount: Number(row.amount.value) || 0 })).filter((row) => row.amount > 0).map((row) => ({ ...row, quantity: 1, service_code: 'ED_SEND' as const }));
    const placeRows = hasPlaces ? rows.map((row) => ({ name: row.name, amount: Number(row.amount.value) || 0, quantity: Number(row.qty.value) || 1, unit: row.unit.value, place_index: row.index, ...(mixedServices ? { service_code: row.service } : {}) })).filter((row) => row.amount > 0 || (required && !optionalNames.has(row.name))) : [];
    const purchaseList = [...placeRows, ...payRows];
    const details: PickupDetails = {
      parking_amount: parkingTotal,
      ...(hasPlaces ? { parking_by_place: parkingByPlace } : {}),
      ...(isMarketplace || (isSend && !showSend) || noRincian ? {} : { order_count: Number(count.input.value) || 0 }),
      // Jumlah Item is the Shop places' count: typed rows replace their saved values, places not shown keep theirs.
      ...(isShop ? { item_count: shopItemCount() } : {}),
      ...(showSend ? { order_unit: unitField.value() } : {}),
      ...(sendStop && Number(sendCount.input.value) >= 1 ? { order_count: Number(sendCount.input.value), order_unit: sendUnit.value() } : {}),
      ...(editing && (hasPlaces || pureSend) ? { purchases_replace: true } : {}),
      ...(showGoods && Number(goodsCount.input.value) >= 1 ? { goods: { count: Number(goodsCount.input.value), unit: goodsUnit.value() } } : {}),
      ...(!isMarketplace && !(isSend && !showSend) && !noRincian && description.value().trim() ? { item_description: (isSend && isHewan(unitField.value()) ? 'Hewan: ' + petField.value() + '. ' : '') + description.value().trim() } : {}),
      ...(showCheck && check ? { item_check: check } : {}),
      ...(purchaseList.length || (editing && (hasPlaces || pureSend)) ? { purchases: purchaseList } : {}),
    };
    void withBusy(confirm, async () => {
      try {
        await options.onConfirm(details, editing ? '' : nota.value());
        nota.stop();
        dialog.close();
      } catch (error) {
        toast(pickupErrorText(error), 'error');
        throw error;
      }
    }, () => undefined).catch(() => undefined);
  });
}
