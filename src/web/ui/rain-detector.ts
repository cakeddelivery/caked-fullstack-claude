import { post } from './api.js';
import { field } from './components.js';
import { h } from './dom.js';

type Reading = {
  available: boolean; raining: boolean; mm: number | null; mm_per_hour: number | null;
  basis: 'POINT' | 'PICKUP_REGION' | 'DESTINATION_REGION' | null; region_name: string | null;
};
export type RainDetector = { root: HTMLElement; on(): boolean; reason(): string; refresh(): void; setError(message: string | null): void };

const BASIS: Record<string, string> = { POINT: 'titik lokasi', PICKUP_REGION: 'region asal', DESTINATION_REGION: 'region tujuan' };
const decimal = (value: number): string => String(value).replace('.', ',');

/**
 * Charge hujan detector for Admin and Owner (Cak Ed, 29 Nov 2026): after the region (or map point) is known the server reads the weather at the
 * pickup, falling back to the destination, and the switch follows the reading ("Otomatis"). The admin can overrule it; switching it on while the
 * reading says dry or is missing asks for a reason, which the server keeps with the order.
 */
export function rainDetector(options: { pickupRegion: () => string; destinationRegion: () => string; point?: () => { latitude: number; longitude: number } | null; onChange: () => void; /** false: the reading is shown as information only and never moves the switch (Cek Ongkir). Default true. */ auto?: boolean }): RainDetector {
  const rain = field({ name: 'rain', label: 'Charge Hujan', buttons: true, options: [{ value: 'no', label: 'Tidak' }, { value: 'yes', label: 'Ya' }], value: 'no' });
  const reason = field({ name: 'rain_reason', label: 'Alasan Menyalakan Charge Hujan', required: true, multiline: true, maxlength: 300, capitalize: true, hint: 'Data Cuaca Tidak Mencatat Hujan; Alasan Disimpan Di Riwayat Order.' });
  const status = h('small', { class: 'ce-hint ce-ship-keep', 'aria-live': 'polite' }, 'Isi Region Untuk Cek Cuaca Otomatis.');
  reason.root.hidden = true;
  let reading: Reading | null = null;
  let touched = false;
  let timer = 0;
  let token = 0;

  const syncReason = (): void => { reason.root.hidden = !(rain.value() === 'yes' && !(reading?.available && reading.raining)); };
  const setSwitch = (value: 'yes' | 'no'): void => { rain.input.value = value; rain.input.dispatchEvent(new Event('change', { bubbles: true })); };

  async function lookup(): Promise<void> {
    const pickup = options.pickupRegion().trim();
    const destination = options.destinationRegion().trim();
    const point = options.point?.() ?? null;
    const mine = ++token;
    if (!point && pickup.length < 2 && destination.length < 2) { reading = null; status.textContent = 'Isi Region Untuk Cek Cuaca Otomatis.'; syncReason(); return; }
    status.textContent = 'Memeriksa Cuaca…';
    try {
      const { data } = await post<Reading>('admin/rain-lookup', {
        ...(pickup.length >= 2 ? { pickup_region: pickup } : {}), ...(destination.length >= 2 ? { destination_region: destination } : {}),
        ...(point ? { latitude: Number(point.latitude.toFixed(6)), longitude: Number(point.longitude.toFixed(6)) } : {}),
      });
      if (mine !== token) return;
      reading = data;
      if (!data.available) status.textContent = 'Otomatis: Data Cuaca Tidak Tersedia. Pilih Manual.';
      else {
        const where = data.basis ? ' (' + (BASIS[data.basis] ?? '') + (data.region_name ? ' ' + data.region_name : '') + ')' : '';
        status.textContent = (options.auto === false ? 'Info Cuaca: ' : 'Otomatis: ') + (data.raining ? 'Hujan Terdeteksi' : 'Tidak Hujan') + ' · ' + decimal(data.mm_per_hour ?? 0) + ' mm/jam' + where + '.' + (options.auto === false ? ' Pilih Charge Hujan Manual.' : '');
        // The reading drives the switch until the admin touches it by hand.
        if (options.auto !== false && !touched) setSwitch(data.raining ? 'yes' : 'no');
      }
      syncReason();
      options.onChange();
    } catch {
      if (mine !== token) return;
      reading = null;
      status.textContent = 'Otomatis: Data Cuaca Tidak Tersedia. Pilih Manual.';
      syncReason();
    }
  }

  const schedule = (): void => { window.clearTimeout(timer); timer = window.setTimeout(() => { void lookup(); }, 500); };
  rain.input.addEventListener('change', syncReason);
  // A change made by the admin's own tap (a trusted event) ends the automatic following; programmatic ones are dispatched untrusted.
  rain.root.addEventListener('click', (event) => { if (event.isTrusted) { touched = true; syncReason(); } });

  const root = h('div', { class: 'ce-stack' }, rain.root, status, reason.root);
  return {
    root, on: () => rain.value() === 'yes', reason: () => reason.value().trim(), refresh: schedule,
    setError: (message) => { reason.setError(message); if (message) reason.root.hidden = false; },
  };
}
