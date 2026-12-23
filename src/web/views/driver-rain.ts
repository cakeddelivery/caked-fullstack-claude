import { post } from '../ui/api.js';
import { cameraField } from '../ui/camera-field.js';
import { button, card, confirmDialog, openDialog, toast, withBusy } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { photoAdvice, RAIN_SOURCE, rainAdvice, rainSummary, type RainCheck, type RainFinding, type RainPhotoCheck } from '../ui/rain-text.js';
import { readPosition, type Position } from './attendance-dialog.js';
import type { PickupDetails } from './pickup-dialog.js';

export type RainOrder = {
  id: string; status: string; charge_flags?: { rain: boolean } | undefined; rain_identified?: (RainFinding & { at: string }) | null | undefined; rain_request?: { status: 'PENDING' | 'REVIEWED' } | null | undefined;
};
type Hooks = {
  /** The charges of this order can be changed now (from Pesanan Diambil until it is finished). */
  canChange: () => boolean;
  stepName: (step: string) => string;
  save: (details: PickupDetails) => Promise<'sent' | 'queued' | 'failed'>;
  /** After the one-tap charge: the order is read again. */
  changed: () => Promise<void>;
};

/** A new satellite picture comes every 10 minutes, so the page asks again after that, also when the driver comes back from Google Maps. */
const FRESH_MS = 10 * 60_000;
const LOOK_EVERY_MS = 30_000;
const POSITION_WAIT_MS = 8_000;
const quickPosition = (): Promise<Position | null> => Promise.race([readPosition().catch(() => null), new Promise<null>((resolve) => window.setTimeout(() => resolve(null), POSITION_WAIT_MS))]);
const pointOf = (position: Position | null) => (position ? { latitude: position.latitude, longitude: position.longitude } : {});

/**
 * Charge hujan on the driver's order page (Cak Ed, 16 to 29 Nov 2026; audit 22 Des 2026: "padahal hujan tapi charge hujan tidak aktif"). The rain is
 * read by itself at every step and shown at the top of the page as soon as the satellite sees some. One reading serves the whole page: every redraw
 * shows it, and a redraw while it is being read no longer leaves "Mengecek Cuaca" standing.
 */
export function driverRain(orderId: string, hooks: Hooks) {
  const notice = h('div', { class: 'ce-stack', hidden: true, 'aria-live': 'polite' });
  const tools = h('div', { class: 'ce-stack' });
  let order: RainOrder | null = null;
  let check: RainCheck | null = null;
  let problem = '';
  let asked = 0;
  let asking: Promise<void> | null = null;
  let timer = 0;

  const over = (): boolean => !order || ['COMPLETED', 'CANCELLED', 'FAILED'].includes(order.status);
  /** Nothing to advise: finished, already charged, or an older photo request waits for Admin. */
  const settled = (): boolean => over() || Boolean(order!.charge_flags?.rain) || order!.rain_request?.status === 'PENDING';

  function read(): Promise<void> {
    asking ??= (async () => {
      try {
        const position = await quickPosition();
        check = (await post<RainCheck>('driver/orders/' + orderId + '/rain-check', pointOf(position))).data;
        problem = '';
      } catch (error) {
        problem = navigator.onLine && error instanceof Error ? error.message : 'Tidak Ada Sinyal, Cuaca Belum Bisa Dicek.';
      }
      asked = Date.now(); asking = null;
      paint();
    })();
    paint();
    return asking;
  }
  const readIfOld = (): void => { if (!settled() && !document.hidden && Date.now() - asked >= FRESH_MS) void read(); };

  async function apply(target: HTMLButtonElement): Promise<void> {
    await withBusy(target, async () => {
      try {
        await post('driver/orders/' + orderId + '/rain-check', { ...pointOf(await quickPosition()), apply: true });
        toast('Charge Hujan Diaktifkan.', 'success');
        await hooks.changed();
      } catch (error) {
        toast(error instanceof Error ? error.message : 'Charge Hujan Belum Aktif.', 'error');
        await read();
      }
    });
  }

  function paint(): void {
    const advice = check && !settled() ? rainAdvice(check, { canChange: hooks.canChange(), stepName: hooks.stepName }) : null;
    const act = !advice?.action ? null : advice.action === 'APPLY'
      ? () => button('Aktifkan Charge Hujan', { variant: 'primary', icon: 'check', full: true, onClick: (_event, target) => { void apply(target); } })
      : () => button('Nyalakan Charge Hujan Dan Ambil Foto', { variant: 'primary', icon: 'camera', full: true, onClick: () => { void changeByHand(true); } });

    // The charge card sits far down the page; rain on this trip or close by is said at the top.
    const urgent = advice && check && (check.raining || check.level === 'NEAR') ? advice : null;
    notice.hidden = !urgent;
    mount(notice, urgent ? card(urgent.title, h('div', { class: 'ce-stack' }, h('p', { class: 'ce-keep' }, urgent.text), act?.() ?? null), { className: 'ce-rain-notice' }) : null);

    if (settled()) { mount(tools, order?.rain_request?.status === 'PENDING' && !over() ? h('small', { class: 'ce-hint ce-keep' }, 'Pengajuan Charge Hujan Menunggu Keputusan Admin.') : null); return; }
    const again = button('Cek Ulang Cuaca', { variant: 'secondary', icon: 'radar', onClick: () => { void read(); } });
    again.disabled = Boolean(asking);
    mount(tools,
      asking ? h('small', { class: 'ce-hint ce-keep' }, 'Mengecek Cuaca Di Lokasi Anda…')
        : problem ? h('small', { class: 'ce-hint ce-keep' }, problem + ' Jika Hujan, Nyalakan Charge Hujan Dan Ambil Foto.')
          : advice ? h('small', { class: 'ce-hint ce-keep' }, h('strong', null, advice.title + '. '), advice.text) : null,
      h('div', { class: 'ce-actions-row' }, again),
      h('small', { class: 'ce-hint ce-keep' }, RAIN_SOURCE));
  }

  /**
   * Charge hujan changed by hand, on or off (Cak Ed, 22 and 23 Nov 2026): the driver confirms first, then takes a live camera photo.
   * HRD, Ops Admin and Owner get a WhatsApp about the change. Resolves false when nothing was changed.
   */
  async function changeByHand(turnOn: boolean): Promise<boolean> {
    const known = check ?? order?.rain_identified ?? null;
    const sure = await confirmDialog('Yakin ' + (turnOn ? 'Menyalakan' : 'Mematikan') + ' Charge Hujan?',
      (known ? 'Data Satelit: ' + rainSummary(known) + '. ' : '') + 'Perubahan Ini Dikirim Ke HRD, Admin OPS, Dan Owner Sebagai Order Anomali Untuk Dicek, Dan Wajib Disertai Foto Dari Kamera.', 'Ya, Lanjut Ambil Foto');
    if (!sure) return false;
    return new Promise((resolve) => {
      let takenAt = '';
      let position: Promise<Position | null> = quickPosition();
      const guide = turnOn ? 'Arahkan Ke Jalan Basah, Genangan, Atau Butiran Hujan.' : 'Foto Jalan Dan Langit Yang Menunjukkan Hujan Sudah Reda.';
      // The answer about the photo takes the place of the instruction above it: below the photo it would fall off a small screen.
      const message = h('p', { class: 'ce-inline-notice', role: 'status' }, guide);
      const say = (tone: '' | 'success' | 'warning', text: string): void => { message.className = 'ce-inline-notice' + (tone ? ' ce-inline-notice-' + tone : ''); message.textContent = text || guide; };

      /** The time and place belong to the shutter, not to the moment of sending: a photo kept on a phone without signal arrives later. */
      async function taken(value: string): Promise<void> {
        say('', '');
        if (!value) { position = quickPosition(); return; }
        takenAt = new Date().toISOString();
        if (!navigator.onLine) return;
        say('', 'Memeriksa Foto…');
        const answer = await post<{ checked: boolean; verdict: RainPhotoCheck['verdict'] | null; reason: string | null }>('driver/orders/' + orderId + '/rain-photo-check', { photo: value }).then(({ data }) => photoAdvice(data, turnOn), () => null);
        if (photo.value() === value) say(answer?.tone ?? '', answer?.text ?? '');
      }

      const photo = cameraField({ label: 'Foto Kondisi Cuaca', hint: 'Foto Dari Galeri Tidak Diterima.', shutterOutside: true, fit: true, torch: true, photoSide: 1280, onChange: (value) => { void taken(value); } });
      const send = button(turnOn ? 'Nyalakan Charge Hujan' : 'Matikan Charge Hujan', { variant: 'primary', icon: 'check', full: true, onClick: () => {
        void withBusy(send, async () => {
          const value = photo.value();
          if (!value) { toast('Ambil Foto Dulu.', 'error'); return; }
          const result = await hooks.save({ rain: turnOn, rain_photo: value, rain_photo_info: { taken_at: takenAt, ...((await position) ?? {}) } });
          // Nothing was sent or kept: the photo stays on screen so the driver can try again.
          if (result === 'failed') return;
          resolve(true); dialog.close();
        }).catch((error: unknown) => toast(error instanceof Error ? error.message : 'Charge Hujan Belum Tersimpan.', 'error'));
      } });
      const dialog = openDialog({ title: turnOn ? 'Nyalakan Charge Hujan' : 'Matikan Charge Hujan', variant: 'sheet', onClose: () => { photo.stop(); resolve(false); }, body: [message, photo.root], footer: [photo.shutter ?? null, send] });
    });
  }

  const back = (): void => { if (notice.isConnected || tools.isConnected) readIfOld(); };
  /** Runs while the page is open; it ends by itself once the router has taken the page away. */
  function watch(): void {
    if (timer) return;
    let away = 0;
    document.addEventListener('visibilitychange', back);
    timer = window.setInterval(() => {
      away = notice.isConnected || tools.isConnected ? 0 : away + 1;
      // The chat of this order is drawn over the page; after a minute without it the driver is elsewhere.
      if (away >= 2) { window.clearInterval(timer); timer = 0; document.removeEventListener('visibilitychange', back); return; }
      readIfOld();
    }, LOOK_EVERY_MS);
  }

  return {
    notice, tools, changeByHand,
    /** Called at every draw of the page with the order as it is now. */
    show(next: RainOrder): void {
      const moved = order !== null && order.status !== next.status;
      order = next;
      // A new step is a new place: what was read before it is kept on screen until the new reading is there.
      if (moved) asked = 0;
      if (!settled()) { watch(); if (!asking && Date.now() - asked >= FRESH_MS) { void read(); return; } }
      paint();
    },
  };
}
