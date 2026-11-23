import { post } from '../ui/api.js';
import { button, field, type Field, openDialog, toast, withBusy } from '../ui/components.js';
import { cameraField } from '../ui/camera-field.js';
import { h } from '../ui/dom.js';
import { rupiah } from '../ui/format.js';
import { UNIT_GROUP, type Family } from './order-meta.js';
import { openItemCheckDialog, type ItemCheck, type SizeTier } from './item-check-dialog.js';
import { pickupWord, stopLabel, type ExtraPlace } from './order-extras.js';

/** What the driver enters when the order reaches Pesanan Diambil, or later when it edits the charges. Mirrors the server's pickupDetailsSchema. */
export type PickupDetails = {
  order_count?: number; item_count?: number; rain?: boolean; round_trip?: boolean; parking_amount?: number; parking_by_place?: number[]; item_description?: string; rain_photo?: string;
  item_check?: ItemCheck; purchases?: { name: string; amount: number; quantity: number; unit: string; service_code?: string; place_index?: number }[];
};

/** A purchase already stored on the order, used to pre-fill the rows when the driver edits them. */
export type StoredPurchase = { name: string; quantity: number; unit: string | null; amount: number };

export type PickupOrder = {
  service_code?: string | null; service_family: Family | null;
  pickup: { address: string; service_code?: string | null | undefined; outlet_name?: string | null | undefined; parking_amount?: number | undefined; quantity?: number | undefined; additional?: (ExtraPlace & { parking_amount?: number | undefined; quantity?: number | undefined; service_code?: string | null | undefined })[] };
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

/** Panjang, Lebar and Tinggi in Validasi Barang are asked only for the Dus Karton satuan (Cak Ed, 23 Nov 2026). */
const isDusKarton = (unit: string): boolean => /dus\s*karton/i.test(unit);
const SERVICE_NAME: Record<string, string> = { ED_FOOD: 'Ed Food', ED_SHOP: 'Ed Shop', ED_SEND: 'Ed Send' };
const PARKING_OPTIONS = [{ value: '0', label: 'Tidak' }, { value: '2000', label: 'Rp2.000' }, { value: '3000', label: 'Rp3.000' }, { value: '5000', label: 'Rp5.000' }, { value: 'custom', label: 'Nominal Lain' }];
const FIXED_PARKING = new Set(['0', '2000', '3000', '5000']);
const COUNT_LABEL: Record<string, string> = { ED_FOOD: 'Jumlah Pesanan', ED_SHOP: 'Jumlah Order', ED_SEND: 'Jumlah Barang', ED_BIKE: 'Jumlah Penumpang', ED_CAR: 'Jumlah Penumpang' };

/** Parkir: four fixed choices, and "Nominal lain" turns into an amount input while it is picked (same as the order form). */
function parkingPicker(initial = 0): { root: HTMLElement; amount: () => number } {
  const known = FIXED_PARKING.has(String(initial));
  const choice = field({ name: 'parking', label: 'Parkir', buttons: true, options: PARKING_OPTIONS, value: known ? String(initial) : 'custom' });
  const customTab = choice.root.querySelector('[data-value="custom"]') as HTMLElement;
  const amountInput = h('input', { type: 'number', inputmode: 'numeric', min: '0', max: '50000', step: '1000', placeholder: 'Rp', 'aria-label': 'Nominal Parkir Lain (Rp)', class: 'ce-tab ce-tab-input' }) as HTMLInputElement;
  if (!known && initial > 0) { amountInput.value = String(initial); customTab.replaceWith(amountInput); }
  choice.input.addEventListener('change', () => {
    const picked = choice.value() === 'custom';
    if (picked && customTab.isConnected) { customTab.replaceWith(amountInput); amountInput.focus(); }
    else if (!picked && amountInput.isConnected) amountInput.replaceWith(customTab);
  });
  return { root: choice.root, amount: () => (choice.value() === 'custom' ? Number(amountInput.value) || 0 : Number(choice.value()) || 0) };
}

/** A plain on/off switch in the same style as the order form's charge switches. Exported for the charge card on the order detail. */
export function switchRow(label: string, on = false): { root: HTMLElement; on: () => boolean; button: HTMLButtonElement } {
  const btn = h('button', { type: 'button', role: 'switch', class: 'ce-switch ce-switch-light', 'aria-checked': String(on) }, h('span', { class: 'ce-switch-knob' })) as HTMLButtonElement;
  btn.addEventListener('click', () => btn.setAttribute('aria-checked', String(btn.getAttribute('aria-checked') !== 'true')));
  return { root: h('div', { class: 'ce-switch-item' }, h('span', { class: 'ce-switch-item-label' }, label), btn), on: () => btn.getAttribute('aria-checked') === 'true', button: btn };
}

/**
 * The popup behind "Pesanan diambil" (Owner, 5 Okt 2026; changed 6 Okt 2026): one block per outlet with its purchase (jumlah,
 * satuan, total) and its own parkir, then the nota photo, the item details, and Validasi Barang for Ed Send. Charge hujan and PP
 * live on the order detail's charge card. `mode: 'edit'` reuses the same rows after pickup, without a new nota photo.
 */
export function openPickupDialog(options: { order: PickupOrder; tiers: readonly SizeTier[]; mode?: 'pickup' | 'edit'; onConfirm: (details: PickupDetails, photo: string) => Promise<void> }): void {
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

  const nota = cameraField({ label: 'Foto Nota', hint: 'Ambil Foto Nota Langsung Dari Kamera.' });
  const count = field({ name: 'order_count', label: COUNT_LABEL[code] ?? 'Jumlah Order', type: 'number', inputmode: 'numeric', min: 0, required: !editing, value: code === 'ED_BIKE' && !editing ? '1' : '' });
  count.input.setAttribute('placeholder', '0');
  // Ed Shop has two counts (Owner, 21 Okt 2026): Jumlah Item = kinds of product bought, charged per item above the master limit.
  const placeServiceCodes = [order.pickup.service_code ?? code, ...(order.pickup.additional ?? []).map((place) => place.service_code ?? code)];
  const isShop = placeServiceCodes.includes('ED_SHOP');
  const mixedServices = new Set(placeServiceCodes).size > 1;
  // Purchases and the per-outlet parkir are Food and Shop only; a plain Send has one place and one parkir (Owner, 6 Okt 2026).
  // An Ed Send order that also stops at an Ed Shop place gets one block per place (Owner, 21 Okt 2026).
  const hasPlaces = isMarketplace || mixedServices;
  // Send's satuan comes from the master data of the delivery family; it sets the quantity tier (Owner, 6 Okt 2026).
  const unitField = field({ name: 'order_unit', label: 'Satuan', options: units.map((unit) => ({ value: unit, label: unit })), value: units[0]! });
  const description = field({ name: 'item_description', label: 'Deskripsi Barang', multiline: true, maxlength: 1000, capitalize: true, required: !editing, value: order.item_description ?? '' });

  // Validasi Barang for Ed Send: the same camera check the form used to show, now done at pickup.
  let check: ItemCheck | null = null;
  const checkSummary = h('small', { class: 'ce-hint' }, 'Belum Divalidasi.');
  const checkButton = button('Validasi Barang', { variant: 'secondary', icon: 'camera', full: true, onClick: () => {
    openItemCheckDialog({ tiers: options.tiers, initial: check, hideDimensions: !isDusKarton(isSend ? unitField.value() : rows[0]?.unit.value ?? ''), onSaved: (saved) => {
      check = saved;
      checkSummary.textContent = 'Tervalidasi: ' + saved.size_class.toLowerCase() + ' · ' + saved.length_cm + '×' + saved.width_cm + '×' + saved.height_cm + ' cm · ' + saved.weight_kg + ' kg';
      // Gemini's suggestion, shown for comparison only. The measured size above is what gets charged.
      void post<{ size_class: string; confidence: number; reason: string }>('driver/item-check/assess', { photo: saved.photo }).then(({ data }) => {
        checkSummary.textContent += ' · Saran AI: ' + data.size_class.toLowerCase() + ' (' + Math.round(data.confidence * 100) + '%) — ' + data.reason + ' Keputusan Tetap Di Anda.';
      }, () => undefined);
    } });
  } });

  // One block per place on the route: the first is the order's own pickup, the rest are the extra outlets or shops.
  type PlaceRow = { optional: boolean; index: number; service: string; name: string; qty: HTMLInputElement; unit: HTMLSelectElement; amount: HTMLInputElement; parking: ReturnType<typeof parkingPicker> };
  const rows: PlaceRow[] = [];
  const placeParking = new Map<number, ReturnType<typeof parkingPicker>>();
  const stored = new Map((order.purchases ?? []).map((row) => [row.name, row]));
  // Poin 13: a customer's Marketplace order is fixed from the app; the first place only takes additions (more of the same outlet's goods).
  const fixedItems = order.fixed_items ?? [];
  const fixedTotal = fixedItems.reduce((sum, item) => sum + item.amount, 0);
  const places = [
    { label: stopLabel(order.pickup.outlet_name, order.pickup.address), parking: order.pickup.parking_amount ?? 0, service: order.pickup.service_code ?? code, quantity: order.pickup.quantity ?? 0 },
    ...(order.pickup.additional ?? []).map((place) => ({ label: stopLabel(place.outlet_name, place.address), parking: place.parking_amount ?? 0, service: place.service_code ?? code, quantity: place.quantity ?? 0 })),
  ];
  const totalRow = h('strong', null, rupiah(0));
  const refreshTotal = (): void => { totalRow.textContent = rupiah(fixedTotal + rows.reduce((sum, row) => sum + (Number(row.amount.value) || 0), 0)); };
  const unitSelect = (list: string[], value: string): HTMLSelectElement => field({ name: 'unit', label: 'Satuan', options: list.map((unit) => ({ value: unit, label: unit })), value }).input as HTMLSelectElement;
  // Pickup: only the outlet the driver is going to now. Editing shows every outlet.
  const shown = editing || places.length < 2 ? places.map((_place, index) => index) : [Math.min(order.picked ?? 0, places.length - 1)];
  const showSend = isSend && (editing || shown.some((index) => places[index]!.service === 'ED_SEND'));
  // Validasi Barang: required for Ed Send, optional for Ed Food and Ed Shop, hidden for Bike and Car (Cak Ed, 23 Nov 2026).
  const showCheck = showSend;
  // Ed Food and Ed Shop have no Rincian Order: the purchase rows per outlet or shop already say it all (Cak Ed, 23 Nov 2026).
  const noRincian = !isSend && (code === 'ED_FOOD' || code === 'ED_SHOP');
  const placeBlocks = shown.map((index) => {
    const place = places[index]!;
    const name = word + ' ' + (index + 1) + ' — ' + place.label;
    // Rows saved before the outlet name was added match by their place order.
    const previous = stored.get(name) ?? (order.purchases ?? [])[index];
    const buysHere = place.service !== 'ED_SEND';
    if (!buysHere) {
      // The Send place has no purchase; only its parkir is asked, and the Send fields sit under Rincian order.
      const sendParking = parkingPicker(place.parking);
      placeParking.set(index, sendParking);
      return h('div', { class: 'ce-purchase-block' }, h('strong', { class: 'ce-purchase-outlet' }, place.label + ' · ' + (SERVICE_NAME[place.service] ?? place.service)), h('div', { class: 'ce-purchase-parking' }, sendParking.root));
    }
    // An Ed Shop place asks Jumlah Item in place of Jumlah Pesanan, so the driver types the count once (Owner, 2 Nov 2026).
    const shopPlace = place.service === 'ED_SHOP';
    const countLabel = shopPlace ? 'Jumlah Item' : 'Jumlah Pesanan';
    const qty = h('input', { type: 'number', inputmode: 'numeric', min: '0', max: '10000', step: '1', class: 'ce-tab-input', 'aria-label': countLabel + ' ' + place.label }) as HTMLInputElement;
    // The number typed when the order was made shows again here instead of an empty field (Owner, 1 Nov 2026). The place's own count
    // comes first: a purchase typed on the order form used to be saved with quantity 1, which showed 1 instead of 4 (Owner, 2 Nov 2026).
    const fixedHere = index === 0 && fixedItems.length > 0;
    qty.value = fixedHere ? '' : place.quantity > 0 ? String(place.quantity) : previous ? String(previous.quantity) : shopPlace && order.item_count && shown.length === 1 ? String(order.item_count) : '';
    qty.placeholder = '0';
    const amount = h('input', { type: 'number', inputmode: 'numeric', min: '0', max: '100000000', step: '1000', class: 'ce-tab-input', 'aria-label': 'Total Pembelian ' + place.label }) as HTMLInputElement;
    amount.value = previous && !fixedHere ? String(previous.amount) : '';
    amount.placeholder = '0';
    const placeUnits = unitsFor(place.service);
    const unit = unitSelect(placeUnits, previous?.unit && placeUnits.includes(previous.unit) ? previous.unit : placeUnits[0]!);
    const parking = parkingPicker(place.parking);
    amount.addEventListener('input', refreshTotal);
    rows.push({ optional: fixedHere, index, service: place.service, name, qty, unit, amount, parking });
    placeParking.set(index, parking);
    return h('div', { class: 'ce-purchase-block' },
      h('strong', { class: 'ce-purchase-outlet' }, place.label + (mixedServices ? ' · ' + (SERVICE_NAME[place.service] ?? place.service) : '')),
      fixedHere ? h('div', { class: 'ce-stack' },
        h('small', { class: 'ce-hint' }, 'Pesanan Pelanggan (Tetap, Tidak Perlu Diisi Ulang)'),
        ...fixedItems.map((item) => h('div', { class: 'ce-row-between' }, h('span', null, item.name + ' × ' + item.quantity), h('span', null, rupiah(item.amount)))),
        h('div', { class: 'ce-row-between' }, h('strong', null, 'Subtotal Pesanan'), h('strong', null, rupiah(fixedTotal))),
        h('small', { class: 'ce-hint' }, 'Isi Baris Di Bawah Hanya Bila Pelanggan Menambah Pesanan Di Tempat Ini.')) : null,
      h('div', { class: 'ce-purchase-line' },
        h('div', { class: 'ce-field' }, h('label', null, countLabel), qty),
        h('div', { class: 'ce-field' }, h('label', null, 'Satuan'), unit),
        h('div', { class: 'ce-field' }, h('label', null, 'Total Pembelian'), h('div', { class: 'ce-money-input' }, h('span', null, 'Rp'), amount))),
      h('div', { class: 'ce-purchase-parking' }, parking.root));
  });
  refreshTotal();
  const required = rows.some((row) => !row.optional);

  // Bike and Car have no outlets: one parkir for the trip.
  const soloParking = hasPlaces ? null : parkingPicker(order.pickup.parking_amount ?? 0);

  const hasDetails = (!(isMarketplace || (isSend && !showSend)) || showSend) && !noRincian;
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
  const dialog = openDialog({
    title: editing ? 'Ubah Pembelian' : 'Pesanan Diambil', variant: 'sheet', onClose: nota.stop,
    body: [
      hasPlaces ? h('div', { class: 'ce-card-section' }, h('h3', null, 'Pembelian Per ' + word.toLowerCase()), h('div', { class: 'ce-stack' }, placeBlocks,
        h('div', { class: 'ce-row-between' }, h('span', null, 'Total Pembelian'), totalRow))) : null,
      editing || isSend ? null : nota.root,
      soloParking ? h('div', { class: 'ce-card-section' }, h('h3', null, 'Parkir'), soloParking.root) : null,
      hasDetails ? h('div', { class: 'ce-card-section' }, h('h3', null, 'Rincian Order'), h('div', { class: 'ce-stack' },
        isMarketplace || (isSend && !showSend) ? null : h('div', { class: 'ce-two' }, h('div', { class: 'ce-field' }, count.root), isSend ? unitField.root : null),
        isMarketplace || (isSend && !showSend) ? null : description.root,
        showCheck ? h('div', { class: 'ce-stack' }, checkButton, checkSummary) : null)) : null,
    ],
    // The progress appeal stays under the one main button (poin 3 and 4).
    footer: [confirm, h('small', { class: 'ce-hint ce-progress-appeal' }, 'Sesuaikan Progress Dengan Kondisi Lapangan.')],
  });

  confirm.addEventListener('click', () => {
    const incomplete = (row: PlaceRow): boolean => !(Number(row.qty.value) >= 1) || !row.unit.value || !(Number(row.amount.value) > 0);
    // An addition row stays empty when the customer added nothing; once one field is typed, all three are needed.
    const touched = (row: PlaceRow): boolean => !row.optional || Boolean(row.qty.value) || Boolean(row.amount.value);
    if (rows.some((row) => touched(row) && incomplete(row))) {
      toast('Lengkapi Jumlah, Satuan, Dan Total Pembelian Untuk Setiap ' + word.toLowerCase() + '.', 'error');
      return;
    }
    // Rincian Order is mandatory on every service (Cak Ed, 23 Nov 2026): each empty column is named and focused.
    if (!editing && hasDetails) {
      const detailsShown = !(isMarketplace || (isSend && !showSend));
      const missing = (target: Field, text: string): void => {
        target.setError(text);
        toast(text, 'error');
        target.input.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
        target.input.focus({ preventScroll: true });
      };
      count.setError(null); description.setError(null); unitField.setError(null);
      if (detailsShown && !(Number(count.input.value) >= 1)) return missing(count, (COUNT_LABEL[code] ?? 'Jumlah Order') + ' Wajib Diisi (Minimal 1).');
      if (detailsShown && isSend && !unitField.value()) return missing(unitField, 'Satuan Wajib Dipilih.');
      if (detailsShown && !description.value()) return missing(description, 'Deskripsi Barang Wajib Diisi.');
      if (showSend && !check) { checkSummary.textContent = 'Validasi Barang Wajib Dilakukan.'; toast('Validasi Barang Wajib Dilakukan.', 'error'); checkButton.scrollIntoView?.({ block: 'center', behavior: 'smooth' }); return; }
    }
    // Places not shown keep their saved parkir; the shown ones take the new value.
    const parkingByPlace = places.map((place, index) => placeParking.get(index)?.amount() ?? place.parking);
    const parkingTotal = hasPlaces ? parkingByPlace.reduce((sum, value) => sum + value, 0) : soloParking!.amount();
    const optionalNames = new Set(rows.filter((row) => row.optional).map((row) => row.name));
    const details: PickupDetails = {
      parking_amount: parkingTotal,
      ...(hasPlaces ? { parking_by_place: parkingByPlace } : {}),
      ...(isMarketplace || (isSend && !showSend) || noRincian ? {} : { order_count: Number(count.input.value) || 0 }),
      // Jumlah Item is the Shop places' count: typed rows replace their saved values, places not shown keep theirs.
      ...(isShop ? { item_count: shopItemCount() } : {}),
      ...(showSend ? { order_unit: unitField.value() } : {}),
      ...(editing && hasPlaces ? { purchases_replace: true } : {}),
      ...(!isMarketplace && !(isSend && !showSend) && !noRincian && description.value().trim() ? { item_description: description.value().trim() } : {}),
      ...(showCheck && check ? { item_check: check } : {}),
      ...(hasPlaces ? { purchases: rows.map((row) => ({ name: row.name, amount: Number(row.amount.value) || 0, quantity: Number(row.qty.value) || 1, unit: row.unit.value, place_index: row.index, ...(mixedServices ? { service_code: row.service } : {}) })).filter((row) => row.amount > 0 || (required && !optionalNames.has(row.name))) } : {}),
    };
    void withBusy(confirm, async () => {
      try {
        await options.onConfirm(details, editing ? '' : nota.value());
        nota.stop();
        dialog.close();
      } catch (error) {
        toast(error instanceof Error ? error.message : 'Pesanan Belum Dapat Diproses.', 'error');
        throw error;
      }
    }).catch(() => undefined);
  });
}
