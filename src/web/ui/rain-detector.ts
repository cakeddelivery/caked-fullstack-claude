import { post } from './api.js';
import { field } from './components.js';
import { h } from './dom.js';
import { RAIN_SOURCE, rainPlace, rainSummary, type RainFinding } from './rain-text.js';

type Reading = RainFinding & { /** Regions that are not on Peta Region, so nobody knows where to look for their rain. */ unmapped: string[] };
export type RainDetector = { root: HTMLElement; on(): boolean; reason(): string; refresh(): void; setError(message: string | null): void };

/**
 * Charge hujan detector for Admin and Owner (Cak Ed, 29 Nov 2026): after the region (or map point) is known the server reads the rain at the
 * pickup and at the destination (the strongest counts), and the switch follows the reading ("Otomatis"). The admin can overrule it; switching it on while the
 * reading says dry or is missing asks for a reason, which the server keeps with the order.
 */
export function rainDetector(options: { pickupRegion: () => string; destinationRegion: () => string; point?: () => { latitude: number; longitude: number } | null; onChange: () => void; /** false: the reading is shown as information only and never moves the switch (Cek Ongkir). Default true. */ auto?: boolean }): RainDetector {
  const rain = field({ name: 'rain', label: 'Charge Hujan', buttons: true, options: [{ value: 'no', label: 'Tidak' }, { value: 'yes', label: 'Ya' }], value: 'no' });
  const reason = field({ name: 'rain_reason', label: 'Alasan Menyalakan Charge Hujan', required: true, multiline: true, maxlength: 300, capitalize: true, hint: 'Satelit Tidak Mencatat Hujan; Alasan Disimpan Di Riwayat Order.' });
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
      const missing = data.unmapped.length ? ' Region ' + data.unmapped.join(' Dan ') + ' Belum Ada Di Peta Region.' : '';
      if (!data.available) status.textContent = (options.auto === false ? 'Info Cuaca: ' : 'Otomatis: ') + 'Data Satelit Tidak Tersedia.' + missing + ' Pilih Manual.';
      else {
        status.textContent = (options.auto === false ? 'Info Cuaca: ' : 'Otomatis: ') + rainSummary(data) + ' · ' + rainPlace(data) + '.' + missing + (options.auto === false ? ' Pilih Charge Hujan Manual.' : '') + ' ' + RAIN_SOURCE;
        // The reading drives the switch until the admin touches it by hand.
        if (options.auto !== false && !touched) setSwitch(data.raining ? 'yes' : 'no');
      }
      syncReason();
      options.onChange();
    } catch {
      if (mine !== token) return;
      reading = null;
      status.textContent = 'Data Satelit Tidak Tersedia. Pilih Manual.';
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
