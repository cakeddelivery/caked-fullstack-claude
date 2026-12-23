import { post } from '../ui/api.js';
import { button, field, openDialog, toast, withBusy } from '../ui/components.js';
import { h } from '../ui/dom.js';
import { compressImage, frameToDataUrl, purpleShare } from '../ui/files.js';
import { readGps, RECENT_MS, type Position } from '../ui/gps.js';
import { icon } from '../ui/icons.js';
import { createJacketCheck } from '../ui/jacket.js';

export type Geofence = { name: string; latitude: string; longitude: string; radius_m: number; enforced: boolean } | null;
export type { Position } from '../ui/gps.js';

/** Straight-line distance for display only; the server decides whether the attendance is accepted. */
export function distanceMeters(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }): number {
  const rad = (value: number) => (value * Math.PI) / 180;
  const h1 = Math.sin(rad(b.latitude - a.latitude) / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(rad(b.longitude - a.longitude) / 2) ** 2;
  return Math.round(2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h1))));
}

export function readPosition(): Promise<Position> {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) { reject(new Error('Perangkat Ini Tidak Mendukung GPS.')); return; }
    navigator.geolocation.getCurrentPosition(
      (result) => resolve({ latitude: result.coords.latitude, longitude: result.coords.longitude, accuracy_m: Math.round(result.coords.accuracy) }),
      (error) => reject(new Error(error.code === error.PERMISSION_DENIED ? 'Izin Lokasi Ditolak. Aktifkan Izin Lokasi Di Pengaturan Peramban.' : 'Lokasi Belum Tersedia. Coba Lagi Di Tempat Terbuka.')),
      { enableHighAccuracy: true, timeout: 12_000, maximumAge: 30_000 },
    );
  });
}

export function describeDistance(geofence: Geofence, position: Position | null): { text: string; inside: boolean | null } {
  if (!geofence) return { text: 'Lokasi Terbaca', inside: null };
  if (!position) return { text: 'Lokasi Belum Diperiksa.', inside: null };
  const distance = distanceMeters(position, { latitude: Number(geofence.latitude), longitude: Number(geofence.longitude) });
  const inside = distance <= geofence.radius_m;
  const km = (value: number) => (value / 1000).toFixed(1) + ' km';
  return { text: (inside ? 'Dalam Jangkauan ' : 'Di Luar Jangkauan ') + geofence.name + ' (' + km(distance) + ' / ' + km(geofence.radius_m) + ')', inside };
}

/** Live selfie + GPS. The camera falls back to a file picker where the browser refuses camera access. */
export function openAttendanceDialog(options: { type: 'CHECK_IN' | 'CHECK_OUT'; geofence: Geofence; position?: Position | null; onDone: (position: Position | null) => void }): void {
  const isIn = options.type === 'CHECK_IN';
  const idempotencyKey = crypto.randomUUID();
  let photo = '';
  let purplePercent: number | null = null;
  const jacket = createJacketCheck();
  let verdict: ReturnType<typeof jacket.judge> | null = null;
  let position: Position | null = options.position ?? null;
  let stream: MediaStream | null = null;

  const video = h('video', { class: 'ce-camera ce-camera-mirror', autoplay: true, playsinline: true, muted: true, hidden: true });
  const preview = h('img', { class: 'ce-camera', alt: 'Hasil Foto Absensi', hidden: true });
  // Where the face and the jacket belong in the picture.
  const guide = h('div', { class: 'ce-camera-guide', 'aria-hidden': 'true', hidden: true }, h('span', { class: 'ce-camera-guide-face' }, h('b', null, 'Wajah')), h('span', { class: 'ce-camera-guide-jacket' }, h('b', null, 'Jaket')));
  const cameraNote = h('small', { class: 'ce-hint' }, 'Menyalakan Kamera…');
  const dresscodeNote = h('p', { class: 'ce-inline-notice', role: 'status', hidden: true });
  const locationNote = h('p', { class: 'ce-location', role: 'status' }, icon('pin', { size: 16 }), h('span', null, 'Mengambil Lokasi…'));
  const relocate = button('Baca Ulang Lokasi', { icon: 'refresh', full: true, onClick: () => { void locate(); } });
  relocate.hidden = true;
  const note = field({ name: 'location_note', label: 'Catatan Lokasi (Opsional)', maxlength: 300, capitalize: true });
  const capture = button('Ambil Foto', { icon: 'camera', variant: 'primary', full: true });
  const retake = button('Foto Ulang', { icon: 'refresh', full: true });
  retake.hidden = true;
  const picker = h('input', { type: 'file', accept: 'image/jpeg,image/png', capture: 'user', hidden: true });
  const submit = button('Kirim Absen', { variant: 'primary', icon: 'check', full: true });
  submit.disabled = true;
  submit.hidden = true;

  const stop = () => { stream?.getTracks().forEach((track) => track.stop()); stream = null; video.srcObject = null; };
  const refresh = () => {
    // Absen masuk needs the phone's position (Cak Ed, 22 Des 2026); the server refuses it without one.
    // The photo has to show the jacket too, or be the second try.
    submit.disabled = !photo || (!position && (isIn || options.geofence?.enforced === true)) || (isIn && (verdict === null || verdict === 'RETAKE'));
  };
  const showPhoto = (dataUrl: string) => {
    photo = dataUrl; preview.src = dataUrl; preview.hidden = false; video.hidden = true; guide.hidden = true; capture.hidden = true; retake.hidden = false; submit.hidden = false; cameraNote.hidden = true; refresh();
    if (!isIn) return;
    purplePercent = null; verdict = null; dresscodeNote.hidden = true; refresh();
    void purpleShare(dataUrl).catch(() => null).then((percent) => {
      if (photo !== dataUrl) return;
      purplePercent = percent;
      verdict = jacket.judge(percent);
      dresscodeNote.hidden = false;
      dresscodeNote.className = 'ce-inline-notice' + (verdict === 'RETAKE' ? ' ce-inline-notice-danger' : verdict === 'MARKED' ? ' ce-inline-notice-warning' : '');
      dresscodeNote.textContent = verdict === 'JACKET' ? 'Jaket Terdeteksi. Hari Ini Dihitung Memakai Jaket.'
        : verdict === 'RETAKE' ? 'Jaket Belum Terlihat. Pakai Jaket Cak Ed, Cari Tempat Terang, Lalu Foto Ulang.'
          : 'Jaket Masih Belum Terlihat. Foto Boleh Dikirim, Tetapi Ditandai Tanpa Jaket Untuk Admin.';
      refresh();
    });
  };

  const dialog = openDialog({
    title: isIn ? 'Absen Masuk' : 'Absen Pulang', variant: 'sheet', onClose: stop, dirty: () => Boolean(photo),
    body: [
      h('div', { class: 'ce-camera-frame ce-camera-frame-portrait' }, video, preview, isIn ? guide : null),
      cameraNote, dresscodeNote, picker,
      locationNote, relocate, note.root,
    ],
    // The step the driver is at stays in reach on a small phone: take the photo, then send it or take another.
    footer: h('div', { class: 'ce-camera-actions' }, capture, retake, submit),
  });

  async function startCamera(): Promise<void> {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false });
      // Closed while the phone was still asking: never leave the camera on.
      if (!dialog.root.open) { stop(); return; }
      video.srcObject = stream; video.hidden = false; guide.hidden = false; cameraNote.textContent = isIn ? 'Paskan Wajah Dan Jaket Ke Garis, Lalu Ambil Foto.' : 'Arahkan Wajah Ke Kamera Lalu Ambil Foto.';
    } catch {
      cameraNote.textContent = 'Kamera Tidak Dapat Dipakai. Pilih Foto Dari Kamera Perangkat.';
      if (capture.lastChild) capture.lastChild.textContent = 'Buka Kamera Perangkat';
      capture.dataset.fallback = 'true';
    }
  }
  async function locate(): Promise<void> {
    const setText = (text: string) => { locationNote.lastElementChild!.textContent = text; };
    if (!position) {
      relocate.hidden = true; setText('Mengambil Lokasi…');
      const reading = await readGps(undefined, true, RECENT_MS);
      position = reading.on ? reading.position : null;
    }
    setText(position ? describeDistance(options.geofence, position).text + ' · Akurasi ±' + position.accuracy_m + ' m' : 'Lokasi Belum Terbaca. Nyalakan GPS HP, Lalu Baca Ulang.');
    relocate.hidden = Boolean(position);
    refresh();
  }

  capture.addEventListener('click', () => {
    if (capture.dataset.fallback === 'true') { picker.click(); return; }
    if (!video.videoWidth) { toast('Kamera Belum Siap. Tunggu Sebentar.', 'info'); return; }
    showPhoto(frameToDataUrl(video)); stop();
  });
  picker.addEventListener('change', () => {
    const file = picker.files?.[0];
    if (!file) return;
    void compressImage(file, 960, 300_000).then(showPhoto, (error: unknown) => toast(error instanceof Error ? error.message : 'Foto Tidak Dapat Diproses.', 'error'));
  });
  retake.addEventListener('click', () => {
    photo = ''; purplePercent = null; verdict = null; dresscodeNote.hidden = true; preview.hidden = true; retake.hidden = true; submit.hidden = true; capture.hidden = false; cameraNote.hidden = false; refresh();
    if (capture.dataset.fallback !== 'true') void startCamera();
  });
  submit.addEventListener('click', () => {
    void withBusy(submit, async () => {
      await post('driver/attendance', { type: options.type, photo, ...(isIn && purplePercent !== null ? { dresscode_purple_percent: purplePercent } : {}), ...(position ? { latitude: position.latitude, longitude: position.longitude, accuracy_m: position.accuracy_m } : {}), ...(note.value() ? { location_note: note.value() } : {}) }, { idempotencyKey, timeoutMs: 45_000 });
      toast(isIn ? 'Absen Masuk Tercatat.' : 'Absen Pulang Tercatat.', 'success');
      dialog.close();
      options.onDone(position);
    });
  });

  void startCamera();
  void locate();
}
