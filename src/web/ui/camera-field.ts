import { cameraFault, openCamera } from './camera.js';
import { button, toast } from './components.js';
import { h } from './dom.js';
import { compressImage, frameToDataUrl } from './files.js';
import { icon } from './icons.js';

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
 * If the browser refuses the camera, the field says why and (without the gallery option) offers nothing else, rather than a file picker.
 * `fit` keeps the viewfinder low enough to see it whole in a dialog, `torch` offers the phone's light where it has one, `photoSide` is the longest
 * side of the saved photo, and `onChange` hears of every new photo ('' when the driver starts over). `manual` is for an optional photo:
 * the camera stays off behind a button with that text until the driver presses it (Cak Ed, 28 Des 2026).
 */
export function cameraField(options: { label: string; hint: string; manual?: string; allowGallery?: boolean; shutterOutside?: boolean; fit?: boolean; torch?: boolean; photoSide?: number; onChange?: (photo: string) => void }): CameraField {
  let photo = '';
  let stream: MediaStream | null = null;
  /** Goes up at every start and stop: a camera that only answers after the dialog was closed is switched off at once instead of staying on. */
  let turn = 0;

  const video = h('video', { class: 'ce-camera', autoplay: true, playsinline: true, muted: true, hidden: true });
  const preview = h('img', { class: 'ce-camera', alt: 'Pratinjau ' + options.label, hidden: true });
  const note = h('small', { class: 'ce-hint ce-desc-hide', role: 'status' }, options.hint);
  // Never a hint: hints are hidden on phones, and a driver with a refused camera saw only a black box (22 Des 2026).
  const fault = h('p', { class: 'ce-inline-notice ce-inline-notice-danger', role: 'alert', hidden: true });
  const torch = h('button', { type: 'button', class: 'ce-camera-torch', 'aria-pressed': 'false', hidden: true, onClick: () => { void light(torch.getAttribute('aria-pressed') !== 'true'); } }, icon('sun', { size: 16 }), 'Senter');
  const frame = h('div', { class: options.fit ? 'ce-camera-frame ce-camera-frame-portrait' : 'ce-camera-frame' }, video, preview, torch);

  const stop = (): void => { turn += 1; stream?.getTracks().forEach((track) => track.stop()); stream = null; torch.hidden = true; torch.setAttribute('aria-pressed', 'false'); };
  const showPhoto = (dataUrl: string): void => {
    photo = dataUrl; preview.src = dataUrl; preview.hidden = false; video.hidden = true; frame.hidden = false; fault.hidden = true;
    open.hidden = true; take.hidden = true; retake.hidden = false;
    if (gallery) gallery.hidden = true;
    stop();
    options.onChange?.(dataUrl);
  };
  const showFault = (text: string): void => {
    fault.textContent = text + (options.allowGallery ? ' Anda Juga Bisa Memilih Foto Dari Galeri.' : '');
    fault.hidden = false; frame.hidden = true; take.hidden = true; open.hidden = false;
  };

  /** Rain and a nota cannot be seen on a dark photo; Android phones let the page use their light. */
  async function light(on: boolean): Promise<void> {
    // `torch` is not in TypeScript's list of camera settings yet.
    await stream?.getVideoTracks()[0]?.applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] }).then(() => torch.setAttribute('aria-pressed', String(on)), () => { torch.hidden = true; });
  }

  async function startCamera(): Promise<void> {
    const mine = ++turn;
    open.hidden = true; fault.hidden = true; frame.hidden = false;
    try {
      const opened = await openCamera();
      if (mine !== turn) { opened.getTracks().forEach((track) => track.stop()); return; }
      stream = opened;
      const track = opened.getVideoTracks()[0];
      // The phone takes the camera away when another app needs it or the screen was off for long: the picture would freeze.
      track?.addEventListener('ended', () => {
        if (mine !== turn) return;
        stop(); showFault('Kamera Terputus. Tekan Coba Lagi.');
      });
      video.srcObject = opened; video.hidden = false; take.hidden = false;
      torch.hidden = !(options.torch && (track?.getCapabilities?.() as { torch?: boolean } | undefined)?.torch);
    } catch (error) {
      if (mine === turn) showFault(cameraFault(error));
    }
  }

  // The camera opens by itself once the field is on screen (Owner, 6 Okt 2026); this button only appears when the browser refused it.
  const open = button('Coba Lagi', { icon: 'camera', variant: 'secondary', full: true, onClick: () => { void startCamera(); } });
  open.hidden = true;
  // Dengan shutterOutside, Ambil Foto berdampingan dengan tombol aksi utama di footer: dibuat outline supaya tidak mirip tombol utama (Cak Ed, 30 Nov 2026).
  const take = button('Ambil Foto', { icon: 'camera', variant: options.shutterOutside ? 'secondary' : 'primary', full: true, onClick: () => {
    if (!video.videoWidth) { toast('Kamera Belum Siap. Tunggu Sebentar.', 'info'); return; }
    showPhoto(frameToDataUrl(video, options.photoSide));
  } });
  const retake = button('Ulangi Foto', { icon: 'refresh', variant: 'ghost', full: true, onClick: () => {
    photo = ''; preview.hidden = true; retake.hidden = true;
    if (gallery) gallery.hidden = false;
    options.onChange?.('');
    void startCamera();
  } });
  take.hidden = true; retake.hidden = true;
  const start = options.manual ? button(options.manual, { icon: 'camera', variant: 'secondary', full: true, onClick: () => { start!.hidden = true; void startCamera(); } }) : null;
  if (start) frame.hidden = true;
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
    fault, frame, note,
    h('div', { class: 'ce-actions-row' }, start, open, retake, gallery),
    picker);
  if (!options.manual && typeof IntersectionObserver === 'undefined') queueMicrotask(autoStart);
  else if (!options.manual) {
    const observer = new IntersectionObserver((entries) => { if (entries.some((entry) => entry.isIntersecting)) { observer.disconnect(); autoStart(); } });
    queueMicrotask(() => observer.observe(root));
  }
  return { root, value: () => photo, stop, restart: () => { if (autoStarted && !stream && !photo) void startCamera(); }, ...(options.shutterOutside ? { shutter: take } : {}) };
}
