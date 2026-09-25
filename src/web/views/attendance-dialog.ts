import { post } from '../ui/api.js';
import { button, field, openDialog, toast, withBusy } from '../ui/components.js';
import { h } from '../ui/dom.js';
import { compressImage, frameToDataUrl } from '../ui/files.js';
import { icon } from '../ui/icons.js';

export type Geofence = { name: string; latitude: string; longitude: string; radius_m: number; enforced: boolean } | null;
export type Position = { latitude: number; longitude: number; accuracy_m: number };

/** Straight-line distance for display only; the server decides whether the attendance is accepted. */
export function distanceMeters(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }): number {
  const rad = (value: number) => (value * Math.PI) / 180;
  const h1 = Math.sin(rad(b.latitude - a.latitude) / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(rad(b.longitude - a.longitude) / 2) ** 2;
  return Math.round(2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h1))));
}

export function readPosition(): Promise<Position> {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) { reject(new Error('Perangkat ini tidak mendukung GPS.')); return; }
    navigator.geolocation.getCurrentPosition(
      (result) => resolve({ latitude: result.coords.latitude, longitude: result.coords.longitude, accuracy_m: Math.round(result.coords.accuracy) }),
      (error) => reject(new Error(error.code === error.PERMISSION_DENIED ? 'Izin lokasi ditolak. Aktifkan izin lokasi di pengaturan peramban.' : 'Lokasi belum tersedia. Coba lagi di tempat terbuka.')),
      { enableHighAccuracy: true, timeout: 12_000, maximumAge: 30_000 },
    );
  });
}

export function describeDistance(geofence: Geofence, position: Position | null): { text: string; inside: boolean | null } {
  if (!geofence) return { text: 'Geofence belum diatur untuk area Anda.', inside: null };
  if (!position) return { text: 'Lokasi belum diperiksa.', inside: null };
  const distance = distanceMeters(position, { latitude: Number(geofence.latitude), longitude: Number(geofence.longitude) });
  const inside = distance <= geofence.radius_m;
  const km = (value: number) => (value / 1000).toFixed(1) + ' km';
  return { text: (inside ? 'Dalam jangkauan ' : 'Di luar jangkauan ') + geofence.name + ' (' + km(distance) + ' / ' + km(geofence.radius_m) + ')', inside };
}

/** Live selfie + GPS. The camera falls back to a file picker where the browser refuses camera access. */
export function openAttendanceDialog(options: { type: 'CHECK_IN' | 'CHECK_OUT'; geofence: Geofence; onDone: () => void }): void {
  const isIn = options.type === 'CHECK_IN';
  const idempotencyKey = crypto.randomUUID();
  let photo = '';
  let position: Position | null = null;
  let stream: MediaStream | null = null;

  const video = h('video', { class: 'ce-camera', autoplay: true, playsinline: true, muted: true, hidden: true });
  const preview = h('img', { class: 'ce-camera', alt: 'Hasil foto absensi', hidden: true });
  const cameraNote = h('small', { class: 'ce-hint' }, 'Menyalakan kamera…');
  const locationNote = h('p', { class: 'ce-location', role: 'status' }, icon('pin', { size: 16 }), h('span', null, 'Mengambil lokasi…'));
  const note = field({ name: 'location_note', label: 'Catatan lokasi (opsional)', maxlength: 300, capitalize: true });
  const capture = button('Ambil foto', { icon: 'camera', variant: 'primary', full: true });
  const retake = button('Foto ulang', { icon: 'refresh', full: true });
  retake.hidden = true;
  const picker = h('input', { type: 'file', accept: 'image/jpeg,image/png', capture: 'user', hidden: true });
  const submit = button(isIn ? 'Kirim absen masuk' : 'Kirim absen pulang', { variant: 'primary', icon: 'check', full: true });
  submit.disabled = true;

  const stop = () => { stream?.getTracks().forEach((track) => track.stop()); stream = null; };
  const refresh = () => {
    const blocked = !photo || (options.geofence?.enforced === true && !position);
    submit.disabled = blocked;
  };
  const showPhoto = (dataUrl: string) => {
    photo = dataUrl; preview.src = dataUrl; preview.hidden = false; video.hidden = true; capture.hidden = true; retake.hidden = false; refresh();
  };

  const dialog = openDialog({
    title: isIn ? 'Absen masuk' : 'Absen pulang', variant: 'sheet', onClose: stop,
    body: [
      h('div', { class: 'ce-camera-frame' }, video, preview),
      cameraNote, capture, retake, picker,
      locationNote, note.root,
    ],
    footer: submit,
  });

  async function startCamera(): Promise<void> {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false });
      video.srcObject = stream; video.hidden = false; cameraNote.textContent = 'Arahkan wajah ke kamera lalu ambil foto.';
    } catch {
      cameraNote.textContent = 'Kamera tidak dapat dipakai. Pilih foto dari kamera perangkat.';
      if (capture.lastChild) capture.lastChild.textContent = 'Buka kamera perangkat';
      capture.dataset.fallback = 'true';
    }
  }
  async function locate(): Promise<void> {
    const setText = (text: string) => { locationNote.lastElementChild!.textContent = text; };
    try { position = await readPosition(); setText(describeDistance(options.geofence, position).text + ' · akurasi ±' + position.accuracy_m + ' m'); }
    catch (error) { position = null; setText(error instanceof Error ? error.message : 'Lokasi tidak tersedia.'); }
    refresh();
  }

  capture.addEventListener('click', () => {
    if (capture.dataset.fallback === 'true') { picker.click(); return; }
    if (!video.videoWidth) { toast('Kamera belum siap. Tunggu sebentar.', 'info'); return; }
    showPhoto(frameToDataUrl(video)); stop();
  });
  picker.addEventListener('change', () => {
    const file = picker.files?.[0];
    if (!file) return;
    void compressImage(file, 960, 300_000).then(showPhoto, (error: unknown) => toast(error instanceof Error ? error.message : 'Foto tidak dapat diproses.', 'error'));
  });
  retake.addEventListener('click', () => {
    photo = ''; preview.hidden = true; retake.hidden = true; capture.hidden = false; refresh();
    if (capture.dataset.fallback !== 'true') void startCamera();
  });
  submit.addEventListener('click', () => {
    void withBusy(submit, async () => {
      await post('driver/attendance', { type: options.type, photo, ...(position ? { latitude: position.latitude, longitude: position.longitude, accuracy_m: position.accuracy_m } : {}), ...(note.value() ? { location_note: note.value() } : {}) }, { idempotencyKey, timeoutMs: 45_000 });
      toast(isIn ? 'Absen masuk tercatat.' : 'Absen pulang tercatat.', 'success');
      dialog.close();
      options.onDone();
    });
  });

  void startCamera();
  void locate();
}
