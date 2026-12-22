import { button, toast } from './components.js';
import { h } from './dom.js';
import { compressImage, frameToDataUrl } from './files.js';

export type CameraField = {
  root: HTMLElement;
  /** The compressed photo as a data URL, or '' when none was taken yet. */
  value: () => string;
  /** Turns the camera off. Call when the form or dialog that holds the field closes. */
  stop: () => void;
  /** Opens the camera again after `stop()` when no photo was taken yet (a field that was hidden and shown again). */
  restart: () => void;
  /** With `shutterOutside`: the "Ambil foto" button, for the caller to place (e.g. pinned in a dialog footer). It shows itself only while the camera is live. */
  shutter?: HTMLButtonElement;
};

/**
 * Photo capture that opens the device camera live and takes the picture inside the app.
 * `allowGallery` adds a "Pilih dari galeri" option; nota and serah terima photos leave it off so only a fresh photo counts.
 * If the browser refuses the camera, the field says so and (without the gallery option) offers nothing else, rather than a file picker.
 */
export function cameraField(options: { label: string; hint: string; allowGallery?: boolean; shutterOutside?: boolean }): CameraField {
  let photo = '';
  let stream: MediaStream | null = null;

  const video = h('video', { class: 'ce-camera', autoplay: true, playsinline: true, muted: true, hidden: true });
  const preview = h('img', { class: 'ce-camera', alt: 'Pratinjau ' + options.label, hidden: true });
  const note = h('small', { class: 'ce-hint ce-desc-hide', role: 'status' }, options.hint);
  const frame = h('div', { class: 'ce-camera-frame' }, video, preview);

  const stop = (): void => { stream?.getTracks().forEach((track) => track.stop()); stream = null; };
  const showPhoto = (dataUrl: string): void => {
    photo = dataUrl; preview.src = dataUrl; preview.hidden = false; video.hidden = true;
    open.hidden = true; take.hidden = true; retake.hidden = false;
    if (gallery) gallery.hidden = true;
    stop();
  };

  async function startCamera(): Promise<void> {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      video.srcObject = stream; video.hidden = false;
      open.hidden = true; take.hidden = false;
      note.textContent = options.hint;
    } catch {
      note.textContent = 'Kamera Tidak Bisa Dibuka. Izinkan Akses Kamera Untuk Situs Ini Di Browser, Lalu Coba Lagi.' + (options.allowGallery ? ' Anda Juga Bisa Memilih Foto Dari Galeri.' : '');
      open.hidden = false;
    }
  }

  // The camera opens by itself once the field is on screen (Owner, 6 Okt 2026); this button only appears when the browser refused it.
  const open = button('Coba Lagi', { icon: 'camera', variant: 'secondary', full: true, onClick: () => { void startCamera(); } });
  open.hidden = true;
  // Dengan shutterOutside, Ambil Foto berdampingan dengan tombol aksi utama di footer: dibuat outline supaya tidak mirip tombol utama (Cak Ed, 30 Nov 2026).
  const take = button('Ambil Foto', { icon: 'camera', variant: options.shutterOutside ? 'secondary' : 'primary', full: true, onClick: () => {
    if (!video.videoWidth) { toast('Kamera Belum Siap. Tunggu Sebentar.', 'info'); return; }
    showPhoto(frameToDataUrl(video));
  } });
  const retake = button('Ulangi Foto', { icon: 'refresh', variant: 'ghost', full: true, onClick: () => {
    photo = ''; preview.hidden = true; retake.hidden = true;
    if (gallery) gallery.hidden = false;
    void startCamera();
  } });
  take.hidden = true; retake.hidden = true;
  // The shutter sits inside the viewfinder, white with purple text (Owner, 6 Okt 2026).
  if (!options.shutterOutside) { take.classList.add('ce-camera-take'); frame.append(take); }
  // Starts the camera the first time the field is actually visible, so a hidden section does not ask for the camera early.
  let autoStarted = false;
  const autoStart = (): void => { if (autoStarted) return; autoStarted = true; void startCamera(); };

  let gallery: HTMLButtonElement | null = null;
  const picker = h('input', { type: 'file', accept: 'image/jpeg,image/png', hidden: true });
  if (options.allowGallery) {
    gallery = button('Pilih Dari Galeri', { icon: 'upload', variant: 'ghost', full: true, onClick: () => picker.click() });
    picker.addEventListener('change', () => {
      const file = picker.files?.[0];
      if (!file) return;
      stop();
      void compressImage(file, 1280, 420_000).then(showPhoto, (error: unknown) => {
        picker.value = '';
        toast(error instanceof Error ? error.message : 'Foto Tidak Dapat Diproses.', 'error');
      });
    });
  }

  const root = h('div', { class: 'ce-field' },
    h('label', null, options.label),
    frame, note,
    h('div', { class: 'ce-actions-row' }, open, retake, gallery),
    picker);
  if (typeof IntersectionObserver === 'undefined') queueMicrotask(autoStart);
  else {
    const observer = new IntersectionObserver((entries) => { if (entries.some((entry) => entry.isIntersecting)) { observer.disconnect(); autoStart(); } });
    queueMicrotask(() => observer.observe(root));
  }
  return { root, value: () => photo, stop, restart: () => { if (autoStarted && !stream && !photo) void startCamera(); }, ...(options.shutterOutside ? { shutter: take } : {}) };
}
