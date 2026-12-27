import { button, keyValues, openDialog } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { bestPosition } from '../ui/best-position.js';
import { readGps } from '../ui/gps.js';
import { diagnoseLocation, type Office, type PermissionAnswer } from '../../shared/office-check.js';

export type { Office };

const mapLink = (label: string, at: { latitude: number; longitude: number }): HTMLElement =>
  h('a', { href: 'https://maps.google.com/?q=' + at.latitude + ',' + at.longitude, target: '_blank', rel: 'noopener' }, label);

const PERMISSION_LABEL: Record<PermissionAnswer, string> = { granted: 'Diizinkan', denied: 'Ditolak', prompt: 'Belum Ditanyakan', unknown: 'Tidak Diketahui' };

async function permissionNow(): Promise<PermissionAnswer> {
  try { return (await navigator.permissions.query({ name: 'geolocation' })).state; } catch { return 'unknown'; }
}

export function openLocationPermissionDialog(office: Office | null): void {
  const body = h('div', { class: 'ce-stack' });
  const again = button('Cek Ulang', { variant: 'primary', icon: 'pin', full: true, onClick: () => { void check(); } });
  async function check(): Promise<void> {
    again.disabled = true;
    mount(body, h('p', { class: 'ce-muted ce-keep', role: 'status' }, 'Membaca Lokasi… Izinkan Bila Ditanya.'));
    const position = await bestPosition(8_000);
    // Only a failure needs a reason: the second reading says whether it is the permission, the GPS or a rough signal.
    const reading = position ? null : await readGps();
    const found = position ?? (reading?.on ? reading.position : null);
    const permission = await permissionNow();
    const result = diagnoseLocation({ permission: found ? 'granted' : permission, position: found, fault: reading && !reading.on ? reading.fault : null, office });
    mount(body,
      h('p', { class: 'ce-inline-notice ce-keep', role: 'status' }, result.verdict),
      keyValues([
        ['Izin Lokasi', found ? PERMISSION_LABEL.granted : PERMISSION_LABEL[permission]],
        ['GPS HP', found ? 'Terbaca' : 'Belum Terbaca'],
        ['Akurasi', found ? '±' + found.accuracy_m + ' m' : '—'],
        ['Jarak Ke Kantor', result.distance === null ? '—' : result.distance + ' m' + (office ? ' (batas ' + office.radius_m + ' m)' : '')],
      ]),
      result.steps.length ? h('ol', { class: 'ce-stack' }, result.steps.map((step) => h('li', null, step))) : null,
      found ? h('p', { class: 'ce-keep' }, mapLink('Lihat Posisi Saya', found), office ? ' · ' : null, office ? mapLink('Lihat Titik Kantor', office) : null) : null);
    again.disabled = false;
  }
  openDialog({ title: 'Izin Lokasi', variant: 'drawer', body: h('div', { class: 'ce-stack' }, body, again) });
  void check();
}
