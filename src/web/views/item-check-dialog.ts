import { button, field, openDialog, toast } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { frameToDataUrl } from '../ui/files.js';
import { rupiah } from '../ui/format.js';

export type SizeClass = 'KECIL' | 'SEDANG' | 'BESAR';
export type SizeTier = { kind: 'DIMENSION' | 'WEIGHT'; min_value: number; max_value: number; amount: number };
export type ItemCheck = { photo: string; size_class: SizeClass; length_cm: number; width_cm: number; height_cm: number; weight_kg: number };
export type ItemSizeHint = { volumetric_kg: number; dimension_charge: number; weight_charge: number; charge: number; basis: 'DIMENSION' | 'WEIGHT' | 'NONE'; error: string | null };

const VOLUMETRIC_DIVISOR = 6000;
const SIZE_CLASSES: { value: SizeClass; label: string; hint: string }[] = [
  { value: 'KECIL', label: 'Kecil', hint: 'Muat di pangkuan atau jok depan, lebih kecil dari separuh jok belakang motor.' },
  { value: 'SEDANG', label: 'Sedang', hint: 'Memenuhi jok belakang motor, masih aman diikat tanpa menutupi lampu.' },
  { value: 'BESAR', label: 'Besar', hint: 'Melebihi jok belakang motor atau menutupi sebagian badan motor.' },
];

/** Mirrors computeItemSize in src/modules/pricing/item-size.ts: the server recomputes and is the only source of the real charge. */
export function itemSizeHint(tiers: readonly SizeTier[], values: { length_cm: number; width_cm: number; height_cm: number; weight_kg: number }): ItemSizeHint {
  const volumetric = Math.round(((values.length_cm * values.width_cm * values.height_cm) / VOLUMETRIC_DIVISOR) * 100) / 100;
  const find = (kind: SizeTier['kind'], value: number): { amount: number; error: string | null } => {
    const own = tiers.filter((tier) => tier.kind === kind);
    if (!own.length) return { amount: 0, error: null };
    const ceiling = Math.max(...own.map((tier) => tier.max_value));
    if (value > ceiling) return { amount: 0, error: (kind === 'DIMENSION' ? 'Berat volumetrik ' + volumetric + ' kg' : 'Berat ' + value + ' kg') + ' melebihi batas ' + ceiling + ' untuk Ed Send. Hubungi Admin.' };
    const tier = own.find((row) => value >= row.min_value && (value < row.max_value || (value === ceiling && row.max_value === ceiling)));
    return { amount: tier?.amount ?? 0, error: null };
  };
  const dimension = find('DIMENSION', volumetric);
  const weight = find('WEIGHT', values.weight_kg);
  const charge = Math.max(dimension.amount, weight.amount);
  return { volumetric_kg: volumetric, dimension_charge: dimension.amount, weight_charge: weight.amount, charge, basis: charge === 0 ? 'NONE' : dimension.amount >= weight.amount ? 'DIMENSION' : 'WEIGHT', error: dimension.error ?? weight.error };
}

/** Ed Send "Validasi Barang": camera-only photo beside the motorbike, size class, dimensions and weight. */
export function openItemCheckDialog(options: { tiers: readonly SizeTier[]; initial: ItemCheck | null; onSaved: (check: ItemCheck, hint: ItemSizeHint) => void }): void {
  let photo = options.initial?.photo ?? '';
  let sizeClass: SizeClass | '' = options.initial?.size_class ?? '';
  let stream: MediaStream | null = null;

  const video = h('video', { class: 'ce-camera', autoplay: true, playsinline: true, muted: true, hidden: true });
  const preview = h('img', { class: 'ce-camera', alt: 'Foto barang di atas motor', hidden: true });
  const cameraNote = h('small', { class: 'ce-hint' }, 'Letakkan barang di atas motor lalu foto, supaya ukurannya bisa dibandingkan.');
  const capture = button('Ambil foto barang', { icon: 'camera', variant: 'primary', full: true });
  const retake = button('Foto ulang', { icon: 'refresh', full: true });
  retake.hidden = true;

  const sizeButtons = SIZE_CLASSES.map((item) => h('button', { type: 'button', class: 'ce-tab', 'data-value': item.value, 'aria-pressed': 'false', onClick: () => { sizeClass = item.value; paintSize(); refresh(); } }, item.label));
  const sizeHint = h('small', { class: 'ce-hint' }, 'Pilih ukuran barang dibanding motor Anda.');
  const length = field({ name: 'length_cm', label: 'Panjang (cm)', type: 'number', required: true, min: 0, inputmode: 'decimal', ...(options.initial ? { value: String(options.initial.length_cm) } : {}) });
  const width = field({ name: 'width_cm', label: 'Lebar (cm)', type: 'number', required: true, min: 0, inputmode: 'decimal', ...(options.initial ? { value: String(options.initial.width_cm) } : {}) });
  const height = field({ name: 'height_cm', label: 'Tinggi (cm)', type: 'number', required: true, min: 0, inputmode: 'decimal', ...(options.initial ? { value: String(options.initial.height_cm) } : {}) });
  const weight = field({ name: 'weight_kg', label: 'Berat (kg)', type: 'number', required: true, min: 0, inputmode: 'decimal', ...(options.initial ? { value: String(options.initial.weight_kg) } : {}) });
  const result = h('div', { class: 'ce-inline-notice', role: 'status' }, 'Isi panjang, lebar, tinggi, dan berat untuk melihat charge.');
  let body: HTMLElement | null = null;
  const save = button('Simpan validasi', { variant: 'primary', icon: 'check', full: true });
  save.disabled = true;

  const numbers = () => ({ length_cm: Number(length.value()) || 0, width_cm: Number(width.value()) || 0, height_cm: Number(height.value()) || 0, weight_kg: Number(weight.value()) || 0 });
  function paintSize(): void {
    for (const node of sizeButtons) node.setAttribute('aria-pressed', String(node.dataset.value === sizeClass));
    sizeHint.textContent = SIZE_CLASSES.find((item) => item.value === sizeClass)?.hint ?? 'Pilih ukuran barang dibanding motor Anda.';
  }
  function refresh(): void {
    // Rewriting the charge text changes the height under the cursor: keep the sheet where the person is typing.
    const scrolled = body?.scrollTop ?? 0;
    paint();
    if (body) body.scrollTop = scrolled;
  }
  function paint(): void {
    const values = numbers();
    const complete = values.length_cm > 0 && values.width_cm > 0 && values.height_cm > 0 && values.weight_kg > 0;
    if (!complete) { mount(result, 'Isi panjang, lebar, tinggi, dan berat untuk melihat charge.'); result.className = 'ce-inline-notice'; save.disabled = true; return; }
    const hint = itemSizeHint(options.tiers, values);
    result.className = 'ce-inline-notice' + (hint.error ? ' ce-inline-notice-danger' : '');
    mount(result, hint.error ?? [
      h('div', null, 'Dimensi: ' + values.length_cm + '×' + values.width_cm + '×' + values.height_cm + ' ÷ 6000 = ' + hint.volumetric_kg + ' kg → ' + rupiah(hint.dimension_charge)),
      h('div', null, 'Berat: ' + values.weight_kg + ' kg → ' + rupiah(hint.weight_charge)),
      h('strong', null, 'Charge berlaku (yang terbesar): ' + rupiah(hint.charge) + (hint.basis === 'NONE' ? '' : hint.basis === 'DIMENSION' ? ' · dari dimensi' : ' · dari berat')),
    ]);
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
      cameraNote.textContent = 'Kamera tidak bisa dibuka. Izinkan akses kamera untuk situs ini di browser, lalu ketuk Ambil foto barang lagi.';
    }
  }
  capture.addEventListener('click', () => {
    if (!stream) { void startCamera(); return; }
    if (!video.videoWidth) { toast('Kamera belum siap. Tunggu sebentar.', 'info'); return; }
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
      h('div', { class: 'ce-field' }, h('label', null, 'Ukuran dibanding motor', h('span', { class: 'ce-required' }, ' *')), h('div', { class: 'ce-tabs', role: 'group' }, sizeButtons), sizeHint),
      h('div', { class: 'ce-three' }, length.root, width.root, height.root),
      weight.root, result,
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
    const hint = itemSizeHint(options.tiers, values);
    if (hint.error) return;
    options.onSaved({ photo, size_class: sizeClass, ...values }, hint);
    dialog.close();
  });
  paintSize();
  if (photo) { preview.src = photo; preview.hidden = false; capture.hidden = true; retake.hidden = false; } else void startCamera();
  refresh();
}
