import { get, post, type ApiError } from '../ui/api.js';
import { badge, button, card, toast, withBusy, type Tone } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { worstLevel, withSliders, type Check, type Harmony } from '../ui/profile-photo-logic.js';

/**
 * "Ganti Foto Profil": a guided selfie that becomes a chest-up photo in the Cak Ed jacket on a plain white background.
 * Everything heavy (face detection, cut-out, light matching) runs on the phone, so the raw selfie is never uploaded;
 * only the finished picture is sent, as an ordinary change request that an admin approves like any other photo.
 * The photo tools are loaded only when this screen opens, so the rest of the portal stays light.
 */

import type * as PhotoTools from '../ui/profile-photo.js';
type Tools = typeof PhotoTools;
type Stage = 'intro' | 'camera' | 'checking' | 'result';

const LEVEL_TONE: Record<Check['level'], Tone> = { ok: 'success', warn: 'warning', block: 'danger' };
const TIPS = [
  'Cari Tempat Terang. Hadapkan Wajah Ke Sumber Cahaya, Jangan Membelakangi Jendela Atau Lampu.',
  'Lihat Lurus Ke Lensa Kamera Depan, Mata Terbuka, Kepala Tegak.',
  'Lepas Helm, Topi, Masker, Dan Kacamata Hitam. Rambut Jangan Menutupi Wajah.',
  'Bahu Dan Leher Ikut Masuk Bingkai. Pegang HP Setinggi Mata.',
  'Berkerudung? Aktifkan Pilihan Memakai Kerudung Di Layar Hasil, Kerudung Akan Menutupi Sebagian Jaket.',
];

export function renderProfilePhoto(host: HTMLElement, options: { onBack: () => void; onDone: () => void }): void {
  let stage: Stage = 'intro';
  let stream: MediaStream | null = null;
  let tools: Tools | null = null;
  let template: HTMLImageElement | null = null;
  let source: HTMLCanvasElement | null = null;
  let analysis: ReturnType<Tools['analyzeSelfie']> | null = null;
  let result: HTMLCanvasElement | null = null;
  let bright = 0; let warm = 0; let hijab = false; let base: Harmony | null = null;
  let pending = false;
  const idempotencyKey = crypto.randomUUID();

  const stopCamera = (): void => { stream?.getTracks().forEach((track) => track.stop()); stream = null; };
  const leave = (action: () => void): void => { stopCamera(); source = null; analysis = null; result = null; action(); };
  const goto = (next: Stage): void => { stage = next; draw(); };
  const head = (): HTMLElement => h('div', { class: 'ce-row-between' }, button('Kembali', { variant: 'ghost', icon: 'back', onClick: () => leave(options.onBack) }), h('strong', null, 'Ganti Foto Profil'));

  function checkRows(checks: readonly Check[], onlyIssues: boolean): HTMLElement {
    const rows = checks.filter((item) => !onlyIssues || item.level !== 'ok');
    return h('div', { class: 'ce-stack' }, rows.map((item) => h('article', { class: 'ce-list-item ce-dw-row' },
      h('div', null, h('strong', null, item.label), item.hint ? h('small', null, item.hint) : null),
      h('div', { class: 'ce-dw-row-side' }, badge(item.level === 'ok' ? 'Baik' : item.level === 'warn' ? 'Perhatian' : 'Perlu Diulang', LEVEL_TONE[item.level])))));
  }

  function drawIntro(): HTMLElement {
    return h('div', { class: 'ce-stack' }, head(),
      card('Foto Profil Berjaket', [
        h('p', { class: 'ce-muted' }, 'Ambil Selfie Terbaik Anda. Aplikasi Menempatkan Kepala Anda Di Atas Jaket Cak Ed Dengan Latar Putih Polos, Cahayanya Disesuaikan Agar Senada.'),
        h('ul', { class: 'ce-tips' }, TIPS.map((tip) => h('li', null, tip))),
        h('p', { class: 'ce-hint' }, icon('shield', { size: 14 }), ' Foto Asli Tidak Dikirim. Hanya Hasil Akhir Yang Diunggah Dan Berlaku Setelah Admin Memverifikasi.'),
      ]),
      pending
        ? h('div', { class: 'ce-inline-notice', role: 'status' }, 'Masih Ada Permintaan Perubahan Yang Sedang Diverifikasi Admin. Tunggu Sampai Selesai Sebelum Mengganti Foto.')
        : button('Mulai Selfie', { variant: 'primary', icon: 'camera', full: true, large: true, onClick: () => { void startCamera(); } }));
  }

  async function startCamera(): Promise<void> {
    goto('camera');
    // Load the photo tools while the driver is lining up the shot.
    void ensureTools().catch(() => undefined);
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 960 } }, audio: false });
      const video = host.querySelector<HTMLVideoElement>('video.ce-camera');
      if (video) { video.srcObject = stream; void video.play().catch(() => undefined); }
      host.querySelector<HTMLElement>('[data-camera-take]')?.removeAttribute('hidden');
    } catch {
      host.querySelector<HTMLElement>('[data-camera-fallback]')?.removeAttribute('hidden');
    }
  }

  async function ensureTools(): Promise<Tools> {
    if (!tools) tools = await import('../ui/profile-photo.js');
    return tools;
  }

  function drawCamera(): HTMLElement {
    const video = h('video', { class: 'ce-camera', autoplay: true, playsinline: true, muted: true });
    const take = button('Ambil Selfie', { icon: 'camera', variant: 'primary', onClick: () => {
      if (!video.videoWidth) { toast('Kamera Belum Siap. Tunggu Sebentar.', 'info'); return; }
      void ensureTools().then((loaded) => { source = loaded.snapshot(video); stopCamera(); void check(); }, () => toast('Alat Pengolah Foto Tidak Dapat Dimuat. Periksa Sinyal Lalu Coba Lagi.', 'error'));
    } });
    take.classList.add('ce-camera-take'); take.setAttribute('data-camera-take', ''); take.hidden = true;
    const frame = h('div', { class: 'ce-camera-frame ce-camera-frame-selfie' }, video, h('div', { class: 'ce-selfie-guide', 'aria-hidden': 'true' }), take);
    const picker = h('input', { type: 'file', accept: 'image/jpeg,image/png', capture: 'user', hidden: true });
    picker.addEventListener('change', () => {
      const file = picker.files?.[0];
      if (!file) return;
      void Promise.all([ensureTools(), createImageBitmap(file, { imageOrientation: 'from-image' })]).then(([loaded, bitmap]) => { source = loaded.snapshot(bitmap); bitmap.close(); void check(); }, () => toast('Foto Tidak Dapat Dibuka. Gunakan Foto JPG Atau PNG.', 'error'));
    });
    const fallback = h('div', { class: 'ce-stack', hidden: true, 'data-camera-fallback': '' },
      h('div', { class: 'ce-inline-notice', role: 'status' }, 'Kamera Tidak Bisa Dibuka Di Aplikasi. Izinkan Akses Kamera Di Browser, Atau Ambil Foto Dengan Kamera Depan HP Di Bawah Ini.'),
      button('Buka Kamera HP', { variant: 'secondary', icon: 'camera', full: true, onClick: () => picker.click() }), picker);
    return h('div', { class: 'ce-stack' }, head(), frame,
      h('p', { class: 'ce-hint' }, 'Posisikan Wajah Di Dalam Oval, Bahu Ikut Terlihat, Lalu Ketuk Ambil Selfie.'),
      fallback, button('Batal', { variant: 'ghost', full: true, onClick: () => { stopCamera(); goto('intro'); } }));
  }

  async function check(): Promise<void> {
    goto('checking');
    try {
      const loaded = await ensureTools();
      const [engine, tpl] = await Promise.all([loaded.loadEngine(), template ? Promise.resolve(template) : loaded.loadTemplate()]);
      template = tpl;
      // Let the "checking" screen paint before the heavy work starts.
      await new Promise((resolve) => window.setTimeout(resolve, 30));
      analysis = loaded.analyzeSelfie(engine, source!);
      bright = 0; warm = 0; hijab = false;
      base = analysis.face ? loaded.autoHarmonyOf(analysis) : null;
      result = analysis.face && worstLevel(analysis.checks) !== 'block' ? loaded.composeProfile(source!, analysis, template, base!) : null;
      goto('result');
    } catch (error) {
      mount(host, h('div', { class: 'ce-stack' }, head(),
        h('div', { class: 'ce-inline-notice ce-inline-notice-danger', role: 'alert' }, h('span', null, error instanceof Error && /SIMD|WebAssembly|wasm/i.test(error.message) ? 'HP Ini Belum Mendukung Fitur Foto Berjaket.' : 'Foto Tidak Dapat Diproses. Periksa Sinyal Lalu Coba Lagi.')),
        button('Ulangi Selfie', { variant: 'primary', full: true, onClick: () => { void startCamera(); } })));
    }
  }

  function drawChecking(): HTMLElement {
    return h('div', { class: 'ce-stack' }, head(), h('div', { class: 'ce-empty', role: 'status' }, icon('camera', { size: 32 }), h('strong', null, 'Memeriksa Foto'),
      h('p', null, 'Mengecek Wajah, Cahaya, Dan Ketajaman. Pertama Kali Perlu Mengunduh Alat Pengolah Foto Sekitar 10 MB, Sinyal Lambat Bisa Sampai Satu Menit.')));
  }

  function drawResult(): HTMLElement {
    const checks = analysis?.checks ?? [];
    const level = worstLevel(checks);
    const retake = button('Ulangi Selfie', { variant: level === 'block' ? 'primary' : 'secondary', icon: 'refresh', full: true, onClick: () => { void startCamera(); } });
    if (!result || level === 'block') {
      return h('div', { class: 'ce-stack' }, head(), card('Selfie Perlu Diulang', [checkRows(checks, true)]), retake);
    }
    const preview = h('img', { class: 'ce-pp-preview', alt: 'Pratinjau Foto Profil Berjaket', src: result.toDataURL('image/jpeg', 0.9) });
    let busy = false; let again = false;
    const redo = (): void => {
      if (busy) { again = true; return; }
      busy = true;
      window.requestAnimationFrame(() => {
        try { result = tools!.composeProfile(source!, analysis!, template!, withSliders(base!, bright, warm), { hijab }); preview.src = result.toDataURL('image/jpeg', 0.9); } finally { busy = false; if (again) { again = false; redo(); } }
      });
    };
    const slider = (id: string, label: string, low: string, high: string, get: () => number, set: (value: number) => void): HTMLElement => {
      const input = h('input', { id, type: 'range', min: '-100', max: '100', step: '5', value: String(Math.round(get() * 100)) });
      input.addEventListener('input', () => { set(Number(input.value) / 100); redo(); });
      return h('div', { class: 'ce-field' }, h('label', { for: id }, label), input, h('div', { class: 'ce-row-between ce-hint' }, h('small', null, low), h('small', null, high)));
    };
    const reset = button('Cahaya Otomatis', { variant: 'ghost', icon: 'refresh', full: true, onClick: () => { bright = 0; warm = 0; mount(controls, ...controlRows()); redo(); } });
    const scarfBox = h('input', { id: 'pp-hijab', type: 'checkbox' });
    scarfBox.addEventListener('change', () => { hijab = scarfBox.checked; redo(); });
    const scarf = h('label', { class: 'ce-pp-scarf', for: 'pp-hijab' }, scarfBox, h('span', null, h('strong', null, 'Memakai Kerudung'), h('small', null, 'Kerudung Menutupi Sebagian Jaket, Leher Tidak Ditampilkan.')));
    const controls = h('div', { class: 'ce-stack' });
    const controlRows = (): HTMLElement[] => [
      slider('pp-bright', 'Cahaya Wajah', 'Lebih Gelap', 'Lebih Terang', () => bright, (value) => { bright = value; }),
      slider('pp-warm', 'Warna Wajah', 'Lebih Dingin', 'Lebih Hangat', () => warm, (value) => { warm = value; }),
      reset,
    ];
    mount(controls, ...controlRows());
    const send = button('Pakai Foto Ini', { variant: 'primary', icon: 'check', full: true, large: true, onClick: (_event, self) => {
      void withBusy(self, async () => {
        await post('driver/profile-changes', { selfie_photo: result!.toDataURL('image/jpeg', 0.86) }, { idempotencyKey, timeoutMs: 45_000 });
        toast('Permintaan Terkirim. Foto Berubah Setelah Admin Memverifikasi.', 'success');
        leave(options.onDone);
      }, (error: ApiError) => toast(error.code === 'CHANGE_REQUEST_PENDING' ? 'Masih Ada Permintaan Perubahan Yang Menunggu Verifikasi Admin.' : error.message, 'error'));
    } });
    return h('div', { class: 'ce-stack' }, head(), h('div', { class: 'ce-pp-stage' }, preview),
      level === 'warn' ? card('Perhatian', checkRows(checks, true)) : null,
      card('Pilihan Busana', scarf),
      card('Atur Cahaya', controls, { className: 'ce-pp-light' }),
      h('p', { class: 'ce-hint' }, 'Cahaya Wajah Sudah Disesuaikan Otomatis Dengan Jaket. Geser Bila Masih Terlihat Beda.'),
      send, retake);
  }

  function draw(): void {
    mount(host, stage === 'intro' ? drawIntro() : stage === 'camera' ? drawCamera() : stage === 'checking' ? drawChecking() : drawResult());
  }

  mount(host, h('div', { class: 'ce-stack' }, head(), h('div', { class: 'ce-skeleton', 'aria-hidden': 'true' })));
  // A pending change request blocks a new one on the server too; saying so up front saves a wasted selfie.
  void get<{ status: string }[]>('driver/profile-changes?limit=5').then(({ data }) => { pending = data.some((item) => item.status === 'PENDING'); }, () => { pending = false; }).finally(draw);
}
