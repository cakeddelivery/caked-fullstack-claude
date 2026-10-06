import { post } from '../ui/api.js';
import { button, field, openDialog, toast, withBusy } from '../ui/components.js';
import { cameraField } from '../ui/camera-field.js';
import { h } from '../ui/dom.js';
import { rupiah } from '../ui/format.js';
import { type Family } from './order-meta.js';
import { openItemCheckDialog, type ItemCheck, type SizeTier } from './item-check-dialog.js';
import { pickupWord, type ExtraPlace } from './order-extras.js';

/** What the driver enters when the order reaches Pesanan Diambil, or later when it edits the charges. Mirrors the server's pickupDetailsSchema. */
export type PickupDetails = {
  order_count?: number; rain?: boolean; round_trip?: boolean; parking_amount?: number; item_description?: string;
  item_check?: ItemCheck; purchases?: { name: string; amount: number; quantity: number; unit: string }[];
};

/** A purchase already stored on the order, used to pre-fill the rows when the driver edits them. */
export type StoredPurchase = { name: string; quantity: number; unit: string | null; amount: number };

export type PickupOrder = {
  service_code?: string | null; service_family: Family | null; pickup: { address: string; additional?: ExtraPlace[] };
  lines: { kind: string; label: string; amount: number }[]; item_description: string | null;
  /** Satuan options for this service family (Owner master data). */
  units?: string[];
  purchases?: StoredPurchase[];
};

const PARKING_OPTIONS = [{ value: '0', label: 'Tidak' }, { value: '2000', label: 'Rp2.000' }, { value: '3000', label: 'Rp3.000' }, { value: '5000', label: 'Rp5.000' }, { value: 'custom', label: 'Nominal lain' }];
const COUNT_LABEL: Record<string, string> = { ED_FOOD: 'Jumlah Pesanan', ED_SHOP: 'Jumlah Item', ED_SEND: 'Jumlah Barang', ED_BIKE: 'Jumlah Penumpang', ED_CAR: 'Jumlah Penumpang' };
/** Shop and Send must have every purchase column filled before the step can be confirmed (Owner, 6 Okt 2026). */
const PURCHASE_REQUIRED = new Set(['ED_SHOP', 'ED_SEND']);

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

/** A plain on/off switch in the same style as the order form's charge switches. Exported for the charge card on the order detail. */
export function switchRow(label: string, on = false): { root: HTMLElement; on: () => boolean; button: HTMLButtonElement } {
  const btn = h('button', { type: 'button', role: 'switch', class: 'ce-switch ce-switch-light', 'aria-checked': String(on) }, h('span', { class: 'ce-switch-knob' })) as HTMLButtonElement;
  btn.addEventListener('click', () => btn.setAttribute('aria-checked', String(btn.getAttribute('aria-checked') !== 'true')));
  return { root: h('div', { class: 'ce-switch-item' }, h('span', { class: 'ce-switch-item-label' }, label), btn), on: () => btn.getAttribute('aria-checked') === 'true', button: btn };
}

/**
 * The popup behind "Pesanan diambil" (Owner, 5 Okt 2026; order changed 6 Okt 2026): first the purchase per outlet (quantity,
 * satuan, total), then the nota photo, parkir, the item details and Validasi Barang for Ed Send. Charge hujan and PP moved to the
 * order detail's charge card. `mode: 'edit'` reuses the same rows after pickup, without a new nota photo.
 */
export function openPickupDialog(options: { order: PickupOrder; tiers: readonly SizeTier[]; mode?: 'pickup' | 'edit'; onConfirm: (details: PickupDetails, photo: string) => Promise<void> }): void {
  const { order } = options;
  const editing = options.mode === 'edit';
  const code = order.service_code ?? '';
  const family = order.service_family;
  const isMarketplace = family === 'MARKETPLACE';
  const isSend = code === 'ED_SEND';
  const hasPurchases = isMarketplace || isSend;
  const required = PURCHASE_REQUIRED.has(code);
  const word = pickupWord(code, family);
  const units = order.units?.length ? order.units : ['Pcs'];

  const nota = cameraField({ label: 'Foto nota', hint: 'Ambil foto nota langsung dari kamera.' });
  const parking = parkingPicker();
  const count = field({ name: 'order_count', label: COUNT_LABEL[code] ?? 'Jumlah Order', type: 'number', inputmode: 'numeric', min: 0, value: '0' });
  const description = field({ name: 'item_description', label: 'Deskripsi barang', multiline: true, maxlength: 1000, capitalize: true, value: order.item_description ?? '' });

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
  type PurchaseRow = { name: string; qty: HTMLInputElement; unit: HTMLSelectElement; amount: HTMLInputElement };
  const rows: PurchaseRow[] = [];
  const stored = new Map((order.purchases ?? []).map((row) => [row.name, row]));
  const placeNames = [order.pickup.address, ...(order.pickup.additional ?? []).map((place) => place.outlet_name ?? place.address)];
  const totalRow = h('strong', null, rupiah(0));
  const refreshTotal = (): void => { totalRow.textContent = rupiah(rows.reduce((sum, row) => sum + (Number(row.amount.value) || 0), 0)); };
  const unitSelect = (value: string): HTMLSelectElement => {
    const select = field({ name: 'unit', label: 'Satuan', options: units.map((unit) => ({ value: unit, label: unit })), value }).input as HTMLSelectElement;
    return select;
  };
  const purchaseBlocks = placeNames.map((placeName, index) => {
    const name = word + ' ' + (index + 1) + ' — ' + placeName;
    const previous = stored.get(name);
    const qty = h('input', { type: 'number', inputmode: 'numeric', min: '0', max: '10000', step: '1', class: 'ce-tab-input', 'aria-label': 'Jumlah pesanan ' + placeName }) as HTMLInputElement;
    qty.value = String(previous?.quantity ?? 0);
    const amount = h('input', { type: 'number', inputmode: 'numeric', min: '0', max: '100000000', step: '1000', class: 'ce-tab-input', 'aria-label': 'Total pembelian ' + placeName }) as HTMLInputElement;
    amount.value = String(previous?.amount ?? 0);
    const unit = unitSelect(previous?.unit && units.includes(previous.unit) ? previous.unit : units[0]!);
    amount.addEventListener('input', refreshTotal);
    rows.push({ name, qty, unit, amount });
    return h('div', { class: 'ce-purchase-block' },
      h('strong', { class: 'ce-purchase-outlet' }, placeName),
      h('div', { class: 'ce-purchase-line' },
        h('div', { class: 'ce-field' }, h('label', null, 'Jumlah Pesanan'), qty),
        h('div', { class: 'ce-field' }, h('label', null, 'Satuan'), unit),
        h('div', { class: 'ce-field' }, h('label', null, 'Total Pembelian'), h('div', { class: 'ce-money-input' }, h('span', null, 'Rp'), amount))));
  });
  refreshTotal();

  const confirm = button(editing ? 'Simpan rincian' : 'Pesanan diambil', { variant: 'primary', icon: 'check', full: true });
  const dialog = openDialog({
    title: editing ? 'Ubah pembelian' : 'Pesanan diambil', variant: 'sheet', onClose: nota.stop,
    body: [
      hasPurchases ? h('div', { class: 'ce-card-section' }, h('h3', null, 'Pembelian per ' + word.toLowerCase()), h('div', { class: 'ce-stack' }, purchaseBlocks,
        h('div', { class: 'ce-row-between' }, h('span', null, 'Total pembelian'), totalRow))) : null,
      editing ? null : nota.root,
      h('div', { class: 'ce-card-section' }, h('h3', null, 'Parkir'), parking.root),
      h('div', { class: 'ce-card-section' }, h('h3', null, 'Rincian order'), h('div', { class: 'ce-stack' },
        isMarketplace ? null : h('div', { class: 'ce-field' }, count.root),
        isMarketplace ? null : description.root,
        isSend ? h('div', { class: 'ce-stack' }, checkButton, checkSummary) : null)),
    ],
    footer: confirm,
  });

  confirm.addEventListener('click', () => {
    if (required && rows.some((row) => !(Number(row.qty.value) >= 1) || !row.unit.value || !(Number(row.amount.value) > 0))) {
      toast('Lengkapi jumlah pesanan, satuan, dan total pembelian untuk setiap outlet.', 'error');
      return;
    }
    const details: PickupDetails = {
      parking_amount: parking.amount(),
      ...(isMarketplace ? {} : { order_count: Number(count.input.value) || 0 }),
      ...(!isMarketplace && description.value().trim() ? { item_description: description.value().trim() } : {}),
      ...(isSend && check ? { item_check: check } : {}),
      ...(hasPurchases ? { purchases: rows.map((row) => ({ name: row.name, amount: Number(row.amount.value) || 0, quantity: Number(row.qty.value) || 1, unit: row.unit.value })).filter((row) => row.amount > 0 || required) } : {}),
    };
    void withBusy(confirm, async () => {
      try {
        await options.onConfirm(details, editing ? '' : nota.value());
        nota.stop();
        dialog.close();
      } catch (error) {
        toast(error instanceof Error ? error.message : 'Pesanan belum dapat diproses.', 'error');
        throw error;
      }
    }).catch(() => undefined);
  });
}
