import { post } from '../ui/api.js';
import { button, field, openDialog, toast, withBusy } from '../ui/components.js';
import { cameraField } from '../ui/camera-field.js';
import { h } from '../ui/dom.js';
import { rupiah } from '../ui/format.js';
import { type Family } from './order-meta.js';
import { openItemCheckDialog, type ItemCheck, type SizeTier } from './item-check-dialog.js';
import { pickupWord, type ExtraPlace } from './order-extras.js';

/** What the driver enters when the order reaches Pesanan Diambil. Mirrors the server's pickupDetailsSchema. */
export type PickupDetails = {
  order_count?: number; rain?: boolean; round_trip?: boolean; parking_amount?: number; item_description?: string;
  item_check?: ItemCheck; purchases?: { name: string; amount: number }[];
};

export type PickupOrder = {
  service_code?: string | null; service_family: Family | null; pickup: { address: string; additional?: ExtraPlace[] };
  lines: { kind: string; label: string; amount: number }[]; item_description: string | null;
};

const PARKING_OPTIONS = [{ value: '0', label: 'Tidak' }, { value: '2000', label: 'Rp2.000' }, { value: '3000', label: 'Rp3.000' }, { value: '5000', label: 'Rp5.000' }, { value: 'custom', label: 'Nominal lain' }];
const COUNT_LABEL: Record<string, string> = { ED_FOOD: 'Jumlah Pesanan', ED_SHOP: 'Jumlah Item', ED_SEND: 'Jumlah Barang', ED_BIKE: 'Jumlah Penumpang', ED_CAR: 'Jumlah Penumpang' };

/** Parkir: four fixed choices, and "Nominal lain" turns into an amount input while it is picked (same as the order form). */
function parkingPicker(): { root: HTMLElement; amount: () => number } {
  const choice = field({ name: 'parking', label: 'Parkir', buttons: true, options: PARKING_OPTIONS, value: '0' });
  const customTab = choice.root.querySelector('[data-value="custom"]') as HTMLElement;
  const amountInput = h('input', { type: 'number', inputmode: 'numeric', min: '0', max: '50000', step: '1000', placeholder: 'Rp', 'aria-label': 'Nominal parkir lain (Rp)', class: 'ce-tab ce-tab-input' }) as HTMLInputElement;
  choice.input.addEventListener('change', () => {
    const picked = choice.value() === 'custom';
    if (picked && customTab.isConnected) { customTab.replaceWith(amountInput); amountInput.focus(); }
    else if (!picked && amountInput.isConnected) amountInput.replaceWith(customTab);
  });
  return { root: choice.root, amount: () => (choice.value() === 'custom' ? Number(amountInput.value) || 0 : Number(choice.value()) || 0) };
}

/** A plain on/off switch in the same style as the order form's charge switches. */
function switchRow(label: string): { root: HTMLElement; on: () => boolean } {
  const btn = h('button', { type: 'button', role: 'switch', class: 'ce-switch ce-switch-light', 'aria-checked': 'false' }, h('span', { class: 'ce-switch-knob' })) as HTMLButtonElement;
  btn.addEventListener('click', () => btn.setAttribute('aria-checked', String(btn.getAttribute('aria-checked') !== 'true')));
  return { root: h('div', { class: 'ce-switch-item' }, h('span', { class: 'ce-switch-item-label' }, label), btn), on: () => btn.getAttribute('aria-checked') === 'true' };
}

/**
 * The popup behind "Pesanan diambil" (Owner, 5 Okt 2026): nota photo (camera only), parkir, jumlah order, deskripsi,
 * hujan and PP, Validasi Barang for Ed Send, and the purchase total of each outlet or shop. Confirming sends them all
 * with the progress step, and the server re-prices the order.
 */
export function openPickupDialog(options: { order: PickupOrder; tiers: readonly SizeTier[]; onConfirm: (details: PickupDetails, photo: string) => Promise<void> }): void {
  const { order } = options;
  const code = order.service_code ?? '';
  const family = order.service_family;
  const isMarketplace = family === 'MARKETPLACE';
  const isSend = code === 'ED_SEND';
  const word = pickupWord(code, family);

  const nota = cameraField({ label: 'Foto nota', hint: 'Ambil foto nota langsung dari kamera.' });
  const parking = parkingPicker();
  const count = field({ name: 'order_count', label: COUNT_LABEL[code] ?? 'Jumlah Order', type: 'number', inputmode: 'numeric', min: 0, value: '0' });
  const description = field({ name: 'item_description', label: 'Deskripsi barang', multiline: true, maxlength: 1000, capitalize: true, value: order.item_description ?? '' });
  const rain = switchRow('Charge hujan');
  const roundTrip = switchRow('Pulang-pergi (PP)');

  // Validasi Barang for Ed Send: the same camera check the form used to show, now done at pickup.
  let check: ItemCheck | null = null;
  const checkSummary = h('small', { class: 'ce-hint' }, 'Belum divalidasi.');
  const checkButton = button('Validasi Barang', { variant: 'secondary', icon: 'camera', full: true, onClick: () => {
    openItemCheckDialog({ tiers: options.tiers, initial: check, onSaved: (saved) => {
      check = saved;
      checkSummary.textContent = 'Tervalidasi: ' + saved.size_class.toLowerCase() + ' · ' + saved.length_cm + '×' + saved.width_cm + '×' + saved.height_cm + ' cm · ' + saved.weight_kg + ' kg';
      // Gemini's suggestion, shown for comparison only. The measured size above is what gets charged.
      void post<{ size_class: string; confidence: number; reason: string }>('driver/item-check/assess', { photo: saved.photo }).then(({ data }) => {
        checkSummary.textContent += ' · Saran AI: ' + data.size_class.toLowerCase() + ' (' + Math.round(data.confidence * 100) + '%) — ' + data.reason + ' Keputusan tetap di Anda.';
      }, () => undefined);
    } });
  } });

  // Purchase per outlet or shop: the first place is the order's own pickup, the rest are the extra places.
  const places: { name: string; input: HTMLInputElement }[] = [];
  const existing = new Map(order.lines.filter((line) => line.kind === 'PRODUCT' && line.label.startsWith('Pembelian: ')).map((line) => [line.label.slice('Pembelian: '.length), line.amount]));
  const placeNames = [order.pickup.address, ...(order.pickup.additional ?? []).map((place) => place.outlet_name ?? place.address)];
  const totalRow = h('strong', null, rupiah(0));
  const refreshTotal = (): void => { totalRow.textContent = rupiah(places.reduce((sum, place) => sum + (Number(place.input.value) || 0), 0)); };
  const purchaseRows = placeNames.map((placeName, index) => {
    const name = word + ' ' + (index + 1) + ' — ' + placeName;
    const input = h('input', { type: 'number', inputmode: 'numeric', min: '0', max: '100000000', step: '1000', class: 'ce-tab-input' }) as HTMLInputElement;
    input.value = String(existing.get(name) ?? 0);
    input.addEventListener('input', refreshTotal);
    places.push({ name, input });
    return h('div', { class: 'ce-purchase-row' }, h('div', { class: 'ce-field' }, h('label', null, name)), input);
  });
  refreshTotal();

  const confirm = button('Pesanan diambil', { variant: 'primary', icon: 'check', full: true });
  const dialog = openDialog({
    title: 'Pesanan diambil', variant: 'sheet', onClose: nota.stop,
    body: [
      nota.root,
      h('div', { class: 'ce-card-section' }, h('h3', null, 'Parkir'), parking.root),
      h('div', { class: 'ce-card-section' }, h('h3', null, 'Rincian order'), h('div', { class: 'ce-stack' },
        h('div', { class: 'ce-field' }, count.root),
        isMarketplace ? null : description.root,
        rain.root, roundTrip.root,
        isSend ? h('div', { class: 'ce-stack' }, checkButton, checkSummary) : null)),
      isMarketplace ? h('div', { class: 'ce-card-section' }, h('h3', null, 'Pembelian per ' + word.toLowerCase()), h('div', { class: 'ce-stack' }, purchaseRows,
        h('div', { class: 'ce-row-between' }, h('span', null, 'Total pembelian'), totalRow))) : null,
    ],
    footer: confirm,
  });

  confirm.addEventListener('click', () => {
    const details: PickupDetails = {
      order_count: Number(count.input.value) || 0,
      rain: rain.on(), round_trip: roundTrip.on(), parking_amount: parking.amount(),
      ...(!isMarketplace && description.value().trim() ? { item_description: description.value().trim() } : {}),
      ...(isSend && check ? { item_check: check } : {}),
      ...(isMarketplace ? { purchases: places.map((place) => ({ name: place.name, amount: Number(place.input.value) || 0 })).filter((row) => row.amount > 0) } : {}),
    };
    void withBusy(confirm, async () => {
      try {
        await options.onConfirm(details, nota.value());
        nota.stop();
        dialog.close();
      } catch (error) {
        toast(error instanceof Error ? error.message : 'Pesanan belum dapat diproses.', 'error');
        throw error;
      }
    }).catch(() => undefined);
  });
}
