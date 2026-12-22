import type { AppContext } from '../session.js';
import { get } from '../ui/api.js';
import { badge, card, dataTable, emptyState, errorState, pageHead, progressBar, skeleton } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { dateTime } from '../ui/format.js';

type KeyUsage = { key_hash: string; label: string; details: number; autocomplete: number; limit: number; active: boolean; blocked: boolean };
type Usage = { google: { period: string; limit: number; keys: KeyUsage[]; next_rotation_at: string } | null; photon: { configured: boolean; used: number } };

/**
 * Pemakaian Saran Alamat (Cak Ed, 8 Des 2026): Google Places is the main source; the quota bar counts Place Details (the billed call) against the monthly limit of each key.
 * When no key is left the form uses Photon, so the Owner sees both counts here.
 */
export function renderOwnerPlacesUsage(host: HTMLElement, _app: AppContext): void {
  const body = h('div', { class: 'ce-stack' }, skeleton(3));

  async function load(): Promise<void> {
    try {
      const { data } = await get<Usage>('owner/places-usage');
      const google = data.google;
      mount(body,
        google
          ? card('Google Places Bulan ' + google.period, h('div', { class: 'ce-stack' },
            dataTable(
              [{ label: 'Kunci', title: true }, { label: 'Status' }, { label: 'Pengambilan Titik' }, { label: 'Saran Diketik' }],
              google.keys.map((key) => [
                h('strong', null, key.label),
                key.blocked ? badge('Ditolak Google', 'danger') : key.details >= key.limit ? badge('Kuota Habis', 'warning') : key.active ? badge('Aktif Minggu Ini', 'success') : badge('Cadangan', 'neutral'),
                h('div', { class: 'ce-stack' }, progressBar(key.limit ? (key.details / key.limit) * 100 : 0, key.details + ' dari ' + key.limit)),
                String(key.autocomplete),
              ]),
            ),
            h('small', { class: 'ce-hint ce-desc-hide' }, 'Kunci Berganti Otomatis Tiap Senin 00.00 WIB; Berikutnya ' + dateTime(google.next_rotation_at) + '. Kunci Yang Kuotanya Habis Atau Ditolak Google Dilewati. Bila Semua Habis, Saran Alamat Memakai Photon.')))
          : emptyState('pin', 'Google Belum Diaktifkan', 'Isi GOOGLE_PLACES_API_KEYS Di Konfigurasi Server. Sementara Itu Saran Alamat Memakai Photon.'),
        card('Photon (Cadangan)', h('p', null, data.photon.configured ? 'Aktif. Dipakai ' + data.photon.used + ' Kali Bulan Ini.' : 'Belum Diaktifkan (PHOTON_URL Kosong).')),
      );
    } catch (error) {
      mount(body, errorState(error instanceof Error ? error.message : 'Pemakaian Belum Dapat Dimuat.', () => { void load(); }));
    }
  }

  mount(host, h('div', { class: 'ce-stack' }, pageHead('Saran Alamat', 'Pemakaian Kuota Google Places Bulan Ini Dan Cadangan Photon.'), body));
  void load();
}
