import { getCached } from '../ui/offline-cache.js';
import { badge, button, card, keyValues, openDialog, toast, withBusy } from '../ui/components.js';
import { cameraField } from '../ui/camera-field.js';
import { h, mount } from '../ui/dom.js';
import { dateTime } from '../ui/format.js';
import { effectiveNext, refToken } from '../ui/offline-logic.js';
import { discard, enqueue, forOrder, list, orderIdForRef, StorageUnavailableError, subscribe } from '../ui/offline-queue.js';
import { readPosition } from './attendance-dialog.js';
import { type Family, PAYMENT_LABEL, nextActionLabel, stepsOfFamily } from './order-meta.js';

/** Path id of an order that exists only on this phone so far (created offline, not yet sent). */
export const LOCAL_ORDER_PREFIX = 'lokal-';

type Payload = {
  customer_name?: string; service_code?: string; payment_method?: string; notes?: string;
  pickup?: { address?: string; outlet_name?: string; region_name?: string };
  destination?: { address?: string; region_name?: string };
};

/**
 * An order created without signal. It has no order code, price or invoice until the server accepts it, but the driver can
 * keep working it: the next steps (berangkat, tiba, ambil, antar, selesai) are queued behind the order and sent in order
 * once it exists. The server still prices it and checks balance when the order is sent.
 */
export function renderQueuedOrder(host: HTMLElement, ref: string, navigate: (path: string) => void): void {
  host.dispatchEvent(new CustomEvent('ce:nav-visibility', { bubbles: true, detail: { visible: false } }));
  let family: Family | null = null;
  void getCached<{ services: { code: string; service_family: Family }[] }>('driver/order-form').then(({ data }) => { family = data.services.find((item) => item.code === serviceCode())?.service_family ?? null; draw(); }, () => undefined);

  const createItem = () => list().find((item) => item.kind === 'driver-order-create' && item.ref === ref);
  const serviceCode = (): string | null => ((createItem()?.body as Payload | undefined)?.service_code ?? null);
  const waiting = () => forOrder(refToken(ref)).filter((item) => item.kind === 'driver-progress');

  const unsubscribe = subscribe(() => { if (!host.isConnected) { unsubscribe(); return; } draw(); });

  function draw(): void {
    const sent = orderIdForRef(ref);
    const item = createItem();
    if (sent && !item) { unsubscribe(); navigate('/order/' + sent); return; }
    if (!item) {
      mount(host, h('div', { class: 'ce-stack' }, button('Kembali', { variant: 'ghost', icon: 'back', onClick: () => navigate('/riwayat') }),
        card('Order Tidak Ditemukan', h('p', { class: 'ce-muted' }, 'Order Ini Sudah Dibuang Dari Antrian Offline.'))));
      return;
    }
    const payload = item.body as Payload;
    const steps: readonly string[] = stepsOfFamily(family);
    const queued = waiting();
    const last = queued.length ? (queued[queued.length - 1]!.body as { progress_type: string }).progress_type : 'ASSIGNED';
    // With several pickup places the steps repeat per place, so their order cannot be worked out here: those wait until the order is sent.
    const multi = (((payload as { extra_pickups?: unknown[] }).extra_pickups ?? []).length > 0);
    const next = item.status === 'conflict' || multi ? null : effectiveNext(steps, 'GOING_TO_PICKUP', last);
    // The nota and purchase popup of Ed Food/Shop/Send needs the order to exist on the server, so those orders wait for it at this step.
    const needsServer = next === 'PICKED_UP' && (family === 'MARKETPLACE' || serviceCode() === 'ED_SEND');
    const nextControl = next === null ? null
      : needsServer ? h('small', { class: 'ce-hint' }, 'Langkah Ambil Pesanan Mengisi Nota Dan Pembelian Sehingga Perlu Sinyal. Setelah Order Terkirim, Lanjutkan Dari Detail Order.')
      : button(nextActionLabel(next, family, serviceCode()), { variant: 'primary', large: true, full: true, icon: 'progress', onClick: (_event, target) => {
        if (next === 'COMPLETED' || (next === 'PICKED_UP' && family !== 'RIDE' && family !== 'TASK')) openStep(next); else void withBusy(target, () => queueStep(next));
      } });
    mount(host, h('div', { class: 'ce-stack' },
      h('div', { class: 'ce-row-between' }, button('Kembali', { variant: 'ghost', icon: 'back', onClick: () => navigate('/riwayat') }), badge(item.status === 'conflict' ? 'Perlu Ditinjau' : 'Menunggu Sinkron', item.status === 'conflict' ? 'danger' : 'info', item.status === 'conflict' ? 'alert' : 'progress')),
      h('h1', { class: 'ce-page-title' }, payload.customer_name ?? item.label),
      h('p', { class: 'ce-muted' }, item.status === 'conflict' ? (item.error ?? 'Order Ditolak Server.') + ' Buka Antrian Offline Untuk Coba Lagi Atau Buang.'
        : 'Disimpan Di HP ' + dateTime(new Date(item.queuedAt).toISOString()) + '. Kode Order, Harga Dan Link Invoice Muncul Setelah Terkirim; Server Yang Menghitung Harga Dan Memeriksa Saldo.'),
      card('Order', keyValues([
        ['Alamat Ambil', payload.pickup?.outlet_name ? payload.pickup.outlet_name + ' — ' + (payload.pickup.address ?? '') : payload.pickup?.address ?? '—'],
        ['Tujuan', (payload.destination?.address ?? '—') + (payload.destination?.region_name ? ' (' + payload.destination.region_name + ')' : '')],
        ['Pembayaran', PAYMENT_LABEL[payload.payment_method ?? ''] ?? payload.payment_method ?? '—'],
        ...(payload.notes ? [['Catatan', payload.notes] as const] : []),
      ])),
      card('Progress Menunggu Sinkron', queued.length
        ? h('div', { class: 'ce-list' }, queued.map((step) => h('article', { class: 'ce-list-item' }, h('div', null, h('strong', null, nextActionLabel((step.body as { progress_type: string }).progress_type, family, serviceCode())), h('br', null, h('small', { class: 'ce-hint' }, dateTime(new Date(step.queuedAt).toISOString())))))))
        : h('p', { class: 'ce-muted ce-keep' }, 'Belum Ada Langkah Yang Dicatat.')),
      multi ? h('small', { class: 'ce-hint' }, 'Order Dengan Banyak Tempat: Progress Dilanjutkan Dari Detail Order Setelah Terkirim.') : null,
      nextControl,
      button('Buang Order Ini', { variant: 'ghost', icon: 'x', full: true, onClick: () => {
        const dialog = openDialog({ title: 'Buang Order Ini?', body: h('p', { class: 'ce-muted' }, 'Order Belum Terkirim Ke Server, Jadi Tidak Akan Pernah Dibuat. Langkah Progress Yang Sudah Dicatat Ikut Dibuang.'),
          footer: [button('Batal', { onClick: () => dialog.close() }), button('Ya, Buang', { variant: 'primary', onClick: () => { discard(item.id); dialog.close(); navigate('/riwayat'); } })] });
      } })));
  }

  async function position(): Promise<{ latitude: number; longitude: number; accuracy_m: number } | null> {
    return Promise.race([readPosition().catch(() => null), new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 2500))]);
  }

  async function queueStep(step: string, photo = ''): Promise<void> {
    const where = await position();
    const body = { progress_type: step, expected_version: 0, ...(where ? { latitude: where.latitude, longitude: where.longitude, accuracy_m: where.accuracy_m } : {}), ...(photo ? { evidence_photo: photo } : {}) };
    try {
      await enqueue('driver-progress', 'POST', 'driver/orders/' + refToken(ref) + '/progress', body, (createItem()?.label ?? 'Order') + ' — ' + nextActionLabel(step, family, serviceCode()), { refreshVersion: true });
      toast('Progress Dicatat Di HP Dan Terkirim Otomatis Setelah Order Terkirim.', 'info');
    } catch (error) {
      toast(error instanceof StorageUnavailableError ? 'Progress Belum Tersimpan: ' + error.message : 'Progress Belum Tersimpan.', 'error');
    }
  }

  function openStep(step: string): void {
    const evidence = cameraField({ label: step === 'COMPLETED' ? 'Foto Serah Terima (Opsional)' : 'Foto Bukti Pengambilan', hint: 'Ambil Foto Langsung Dari Kamera. Foto Dari Galeri Tidak Diterima.', shutterOutside: true });
    const confirm = button(nextActionLabel(step, family, serviceCode()), { variant: 'primary', icon: 'check', full: true });
    const dialog = openDialog({ title: nextActionLabel(step, family, serviceCode()), variant: 'sheet', onClose: evidence.stop, body: [h('p', { class: 'ce-muted' }, 'Dicatat Di HP, Terkirim Otomatis Saat Tersambung.'), evidence.root], footer: [evidence.shutter ?? null, confirm] });
    confirm.addEventListener('click', () => { void withBusy(confirm, async () => { await queueStep(step, evidence.value()); dialog.close(); }); });
  }

}

/** Orders created offline and still on this phone, as list rows (Riwayat and Beranda), above the real orders. */
export function queuedOrderRows(navigate: (path: string) => void): HTMLElement[] {
  return list().filter((item) => item.kind === 'driver-order-create' && item.ref).map((item) => {
    const payload = item.body as Payload;
    const open = () => navigate('/order/' + LOCAL_ORDER_PREFIX + item.ref);
    return h('article', { class: 'ce-list-item ce-order-card ce-tappable-row', role: 'button', tabindex: '0', onClick: open, onKeydown: (event: KeyboardEvent) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); open(); } } },
      h('div', { class: 'ce-oc-main' }, h('strong', null, payload.customer_name ?? item.label), h('small', null, payload.destination?.address ?? ''), h('small', null, 'Disimpan Di HP · ' + dateTime(new Date(item.queuedAt).toISOString()))),
      h('div', { class: 'ce-oc-side' }, badge(item.status === 'conflict' ? 'Perlu Ditinjau' : 'Menunggu Sinkron', item.status === 'conflict' ? 'danger' : 'info', item.status === 'conflict' ? 'alert' : 'progress')));
  });
}
