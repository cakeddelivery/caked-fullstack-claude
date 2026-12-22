import { button, field, openDialog, toast } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { frameToDataUrl } from '../ui/files.js';
import { rupiah } from '../ui/format.js';

export type SizeClass = 'KECIL' | 'SEDANG' | 'BESAR';
export type SizeTier = { kind: 'DIMENSION' | 'WEIGHT' | 'SIDE'; min_value: number; max_value: number; amount: number; ratio_percent?: number };
export type ItemCheck = { photo: string; size_class: SizeClass; length_cm: number; width_cm: number; height_cm: number; weight_kg: number };
/** `charge` is the starting amount, or the real charge once the ongkir is given; `ratio_percent` is the share of the ongkir some tier of this item also charges (0 = none). */
export type ItemSizeHint = { volumetric_kg: number; dimension_charge: number; weight_charge: number; side_charge: number; charge: number; ratio_percent: number; basis: 'DIMENSION' | 'WEIGHT' | 'SIDE' | 'NONE'; longest_side_cm: number; error: string | null };

const VOLUMETRIC_DIVISOR = 6000;
const SIZE_CLASSES: { value: SizeClass; label: string; hint: string }[] = [
  { value: 'KECIL', label: 'Kecil', hint: 'Muat Di Pangkuan Atau Jok Depan, Lebih Kecil Dari Separuh Jok Belakang Motor.' },
  { value: 'SEDANG', label: 'Sedang', hint: 'Memenuhi Jok Belakang Motor, Masih Aman Diikat Tanpa Menutupi Lampu.' },
  { value: 'BESAR', label: 'Besar', hint: 'Melebihi Jok Belakang Motor Atau Menutupi Sebagian Badan Motor.' },
];

/** Mirrors computeItemSize in src/modules/pricing/item-size.ts: the server recomputes and is the only source of the real charge. */
export function itemSizeHint(tiers: readonly SizeTier[], values: { length_cm: number; width_cm: number; height_cm: number; weight_kg: number }, ongkir = 0): ItemSizeHint {
  const volumetric = Math.round(((values.length_cm * values.width_cm * values.height_cm) / VOLUMETRIC_DIVISOR) * 100) / 100;
  // A tier charges the larger of its Rp amount and its share of the ongkir, rounded up to Rp1.000 (Cak Ed, 1 Des 2026).
  const worth = (amount: number, ratio: number): number => Math.max(amount, ratio > 0 ? Math.ceil((ongkir * ratio) / 100 / 1000) * 1000 : 0);
  const find = (kind: SizeTier['kind'], value: number, clampToTop = false): { amount: number; ratio: number; error: string | null } => {
    const own = tiers.filter((tier) => tier.kind === kind);
    if (!own.length) return { amount: 0, ratio: 0, error: null };
    const ceiling = Math.max(...own.map((tier) => tier.max_value));
    if (value > ceiling && clampToTop) { const top = own.filter((tier) => tier.max_value === ceiling); return { amount: Math.max(...top.map((tier) => worth(tier.amount, tier.ratio_percent ?? 0))), ratio: Math.max(...top.map((tier) => tier.ratio_percent ?? 0)), error: null }; }
    if (value > ceiling) return { amount: 0, ratio: 0, error: (kind === 'SIDE' ? 'Sisi Terpanjang ' + value + ' cm' : kind === 'DIMENSION' ? 'Berat Volumetrik ' + volumetric + ' kg' : 'Berat ' + value + ' kg') + ' Melebihi Batas ' + ceiling + (kind === 'SIDE' ? ' cm' : '') + ' Untuk Ed Send. Hubungi Admin.' };
    const tier = own.find((row) => value >= row.min_value && (value < row.max_value || (value === ceiling && row.max_value === ceiling)));
    return { amount: worth(tier?.amount ?? 0, tier?.ratio_percent ?? 0), ratio: tier?.ratio_percent ?? 0, error: null };
  };
  const longest = Math.max(values.length_cm, values.width_cm, values.height_cm);
  const sideFrom = Math.min(...tiers.filter((tier) => tier.kind === 'SIDE').map((tier) => tier.min_value));
  const sideApplies = longest >= sideFrom;
  const side = sideApplies ? find('SIDE', longest) : { amount: 0, ratio: 0, error: null };
  const dimension = find('DIMENSION', volumetric, sideApplies);
  const weight = find('WEIGHT', values.weight_kg);
  const charge = Math.max(dimension.amount, weight.amount, side.amount);
  const ratio = Math.max(dimension.ratio, weight.ratio, side.ratio);
  const basis = charge === 0 && ratio === 0 ? 'NONE' : side.amount >= dimension.amount && side.amount >= weight.amount ? 'SIDE' : dimension.amount >= weight.amount ? 'DIMENSION' : 'WEIGHT';
  return { volumetric_kg: volumetric, dimension_charge: dimension.amount, weight_charge: weight.amount, side_charge: side.amount, charge, ratio_percent: ratio, basis, longest_side_cm: longest, error: side.error ?? dimension.error ?? weight.error };
}

/** Panjang, Lebar and Tinggi in Validasi Barang are asked only for the Dus Karton and Besi/Pipa/Kayu satuan (Cak Ed, 23 Nov, 1 Des and 8 Des 2026). */
export const needsDimensions = (unit: string): boolean => /dus\s*karton|besi|pipa|kayu/i.test(unit);

/** Ed Send "Validasi Barang": camera-only photo beside the motorbike, size class, dimensions and weight. */
export function openItemCheckDialog(options: { tiers: readonly SizeTier[]; initial: ItemCheck | null; /** Any satuan other than Dus Karton: Panjang, Lebar and Tinggi are hidden and only the weight counts (Cak Ed, 23 Nov 2026). */ hideDimensions?: boolean; /** The ongkir of the order when it is known, so the charge shown already counts the share of the ongkir. */ ongkir?: number; onSaved: (check: ItemCheck, hint: ItemSizeHint) => void }): void {
  let photo = options.initial?.photo ?? '';
  let sizeClass: SizeClass | '' = options.initial?.size_class ?? '';
  let stream: MediaStream | null = null;

  const video = h('video', { class: 'ce-camera', autoplay: true, playsinline: true, muted: true, hidden: true });
  const preview = h('img', { class: 'ce-camera', alt: 'Foto Barang Di Atas Motor', hidden: true });
  const cameraNote = h('small', { class: 'ce-hint ce-desc-hide' }, 'Letakkan Barang Di Atas Motor Lalu Foto, Supaya Ukurannya Bisa Dibandingkan.');
  const capture = button('Ambil Foto Barang', { icon: 'camera', variant: 'secondary', full: true });
  const retake = button('Foto Ulang', { icon: 'refresh', full: true });
  retake.hidden = true;

  const sizeButtons = SIZE_CLASSES.map((item) => h('button', { type: 'button', class: 'ce-tab', 'data-value': item.value, 'aria-pressed': 'false', onClick: () => { sizeClass = item.value; paintSize(); refresh(); } }, item.label));
  const sizeHint = h('small', { class: 'ce-hint ce-desc-hide' }, 'Pilih Ukuran Barang Dibanding Motor Anda.');
  const length = field({ name: 'length_cm', label: 'Panjang (Cm)', type: 'number', required: true, min: 0, inputmode: 'decimal', ...(options.initial ? { value: String(options.initial.length_cm) } : {}) });
  const width = field({ name: 'width_cm', label: 'Lebar (Cm)', type: 'number', required: true, min: 0, inputmode: 'decimal', ...(options.initial ? { value: String(options.initial.width_cm) } : {}) });
  const height = field({ name: 'height_cm', label: 'Tinggi (Cm)', type: 'number', required: true, min: 0, inputmode: 'decimal', ...(options.initial ? { value: String(options.initial.height_cm) } : {}) });
  const weight = field({ name: 'weight_kg', label: 'Berat (Kg)', type: 'number', required: true, min: 0, inputmode: 'decimal', ...(options.initial ? { value: String(options.initial.weight_kg) } : {}) });
  const result = h('div', { class: 'ce-inline-notice', role: 'status' }, 'Pilih Ukuran Barang Dibanding Motor.');
  const sizeRow = h('div', { class: 'ce-three' }, length.root, width.root, height.root);
  let body: HTMLElement | null = null;
  const save = button('Simpan Validasi', { variant: 'primary', icon: 'check', full: true });
  save.disabled = true;

  const flatUnit = Boolean(options.hideDimensions);
  // Bertahap (Cak Ed, 8 Des 2026): Kecil needs no numbers; Sedang asks the weight only; Besar asks the weight, and P/L/T only for Dus Karton and Besi/Pipa/Kayu.
  const askWeight = (): boolean => sizeClass === 'SEDANG' || sizeClass === 'BESAR';
  const askDimensions = (): boolean => sizeClass === 'BESAR' && !flatUnit;
  const flat = (): boolean => !askDimensions();
  // The API wants a positive size; a hidden one is sent as the smallest allowed value, which has no charge of its own.
  const numbers = () => ({ length_cm: flat() ? 0.1 : Number(length.value()) || 0, width_cm: flat() ? 0.1 : Number(width.value()) || 0, height_cm: flat() ? 0.1 : Number(height.value()) || 0, weight_kg: askWeight() ? Number(weight.value()) || 0 : 0.1 });
  function paintSize(): void {
    for (const node of sizeButtons) node.setAttribute('aria-pressed', String(node.dataset.value === sizeClass));
    sizeHint.textContent = SIZE_CLASSES.find((item) => item.value === sizeClass)?.hint ?? 'Pilih Ukuran Barang Dibanding Motor Anda.';
  }
  function refresh(): void {
    // Rewriting the charge text changes the height under the cursor: keep the sheet where the person is typing.
    const scrolled = body?.scrollTop ?? 0;
    paint();
    if (body) body.scrollTop = scrolled;
  }
  function paint(): void {
    const values = numbers();
    sizeRow.hidden = !askDimensions();
    weight.root.hidden = !askWeight();
    const complete = Boolean(sizeClass) && (flat() || (values.length_cm > 0 && values.width_cm > 0 && values.height_cm > 0)) && values.weight_kg > 0;
    if (!complete) { mount(result, !sizeClass ? 'Pilih Ukuran Barang Dibanding Motor.' : askDimensions() ? 'Isi Panjang, Lebar, Tinggi, Dan Berat Untuk Melihat Charge.' : 'Isi Berat Untuk Melihat Charge.'); result.className = 'ce-inline-notice'; save.disabled = true; return; }
    const hint = itemSizeHint(options.tiers, values, options.ongkir ?? 0);
    result.className = 'ce-inline-notice' + (hint.error ? ' ce-inline-notice-danger' : '');
    const sideShown = hint.side_charge > 0 || hint.basis === 'SIDE' || options.tiers.some((tier) => tier.kind === 'SIDE' && hint.longest_side_cm >= tier.min_value);
    mount(result, hint.error ?? (!askWeight() ? [h('strong', null, 'Ukuran Kecil: Tidak Ada Charge Ukuran, Tidak Perlu Isi Angka.')] : [
      flat() ? null : h('div', null, 'Dimensi: ' + values.length_cm + '×' + values.width_cm + '×' + values.height_cm + ' ÷ 6000 = ' + hint.volumetric_kg + ' kg → ' + rupiah(hint.dimension_charge)),
      h('div', null, 'Berat: ' + values.weight_kg + ' kg → ' + rupiah(hint.weight_charge)),
      sideShown ? h('div', null, 'Sisi Terpanjang ' + hint.longest_side_cm + ' Cm → ' + rupiah(hint.side_charge)) : null,
      hint.ratio_percent > 0 && !options.ongkir ? h('div', null, 'Termasuk Opsi ' + hint.ratio_percent + '% Dari Ongkir, Dihitung Saat Ongkir Diketahui.') : null,
      h('strong', null, 'Charge Berlaku (Yang Terbesar): ' + rupiah(hint.charge) + (hint.basis === 'NONE' ? '' : hint.basis === 'SIDE' ? ' · Dari Panjang Sisi' : hint.basis === 'DIMENSION' ? ' · Dari Dimensi' : ' · Dari Berat')),
    ]));
    save.disabled = Boolean(hint.error) || !photo || !sizeClass;
  }
  for (const item of [length, width, height, weight]) item.input.addEventListener('input', refresh);

  const stop = () => { stream?.getTracks().forEach((track) => track.stop()); stream = null; };
  const showPhoto = (dataUrl: string) => { photo = dataUrl; preview.src = dataUrl; preview.hidden = false; video.hidden = true; capture.hidden = true; retake.hidden = false; refresh(); };
  async function startCamera(): Promise<void> {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      video.srcObject = stream; video.hidden = false;
    } catch {
      // Camera only: no gallery or device file picker. The owner must allow the camera, then retry.
      cameraNote.textContent = 'Kamera Tidak Bisa Dibuka. Izinkan Akses Kamera Untuk Situs Ini Di Browser, Lalu Ketuk Ambil Foto Barang Lagi.';
    }
  }
  capture.addEventListener('click', () => {
    if (!stream) { void startCamera(); return; }
    if (!video.videoWidth) { toast('Kamera Belum Siap. Tunggu Sebentar.', 'info'); return; }
    showPhoto(frameToDataUrl(video)); stop();
  });
  retake.addEventListener('click', () => {
    photo = ''; preview.hidden = true; retake.hidden = true; capture.hidden = false; refresh();
    void startCamera();
  });

  const dialog = openDialog({
    title: 'Validasi Barang', variant: 'sheet', onClose: stop, dirty: () => Boolean(photo) && !options.initial,
    body: [
      h('div', { class: 'ce-camera-frame ce-camera-frame-compact' }, video, preview), cameraNote, capture, retake,
      h('div', { class: 'ce-field' }, h('label', null, 'Ukuran Dibanding Motor', h('span', { class: 'ce-required' }, ' *')), h('div', { class: 'ce-tabs', role: 'group' }, sizeButtons), sizeHint),
      sizeRow, weight.root, result,
    ],
    footer: save,
  });
  body = dialog.root.querySelector<HTMLElement>('.ce-dialog-body');
  // With the phone keyboard open, the box being typed in stays in view instead of the sheet jumping back to the photo (Owner, 22 Okt 2026).
  const keepFocusVisible = (): void => {
    const active = document.activeElement;
    if (active instanceof HTMLInputElement && dialog.root.contains(active)) active.scrollIntoView({ block: 'center' });
  };
  dialog.root.addEventListener('focusin', (event) => { if (event.target instanceof HTMLInputElement) window.setTimeout(keepFocusVisible, 300); });
  window.visualViewport?.addEventListener('resize', keepFocusVisible);
  dialog.root.addEventListener('close', () => window.visualViewport?.removeEventListener('resize', keepFocusVisible));
  void startCamera();
  save.addEventListener('click', () => {
    const values = numbers();
    if (!photo || !sizeClass) return;
    const hint = itemSizeHint(options.tiers, values, options.ongkir ?? 0);
    if (hint.error) return;
    options.onSaved({ photo, size_class: sizeClass, ...values }, hint);
    dialog.close();
  });
  paintSize();
  if (photo) { preview.src = photo; preview.hidden = false; capture.hidden = true; retake.hidden = false; } else void startCamera();
  refresh();
}
