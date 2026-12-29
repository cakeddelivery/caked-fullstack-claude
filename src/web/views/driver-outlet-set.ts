import { ApiError, get, isUnreachable, post } from '../ui/api.js';
import { cachedUnder, getCached } from '../ui/offline-cache.js';
import { cameraField } from '../ui/camera-field.js';
import { button, field, keyValues, openDialog, toast, withBusy } from '../ui/components.js';
import { h } from '../ui/dom.js';
import { attachRegionCombobox } from '../ui/region-combobox.js';
import { addressSuggestions } from '../ui/address-suggest.js';
import { readPosition, type Position } from './attendance-dialog.js';
import { suggestField } from './driver-order-form.js';
import { OUTLET_NAME_FORMAT_HINT, guardOutletName } from '../ui/outlet-name.js';

type OutletHit = { id: string; name: string; address: string; region_name: string | null; latitude?: number | null; longitude?: number | null };
type Similar = { id: string; name: string; address: string; region_name: string | null; similarity: number };

/** Search limit of Outlet Menyusul (Cak Ed, 29 Nov 2026): the same 60 minutes the server alerts Admin OPS at. */
export const OUTLET_SEARCH_MINUTES = 60;

/** Minutes left of the search window, never below zero; null while the search has not started. */
export function searchMinutesLeft(startedAt: string | null | undefined, now = Date.now()): number | null {
  if (!startedAt) return null;
  return Math.max(0, OUTLET_SEARCH_MINUTES - Math.floor((now - new Date(startedAt).getTime()) / 60_000));
}

/**
 * Tetapkan Outlet (Cak Ed, 29 Nov 2026, Outlet Menyusul): the driver names the outlet found for an order the customer left open.
 * Outlet Terdata picks from the master; Outlet Baru saves the outlet first (the server asks when a similar name exists). Standing at
 * the outlet with a camera photo is the proof, and the server checks the phone's position against the outlet's point.
 */
export async function openSetOutletDialog(order: { id: string; searchRegion: string | null }, onDone: () => Promise<void>): Promise<void> {
  const regions = await getCached<{ regions: { name: string; tariff_types: string[] }[] }>('driver/order-form').then(({ data }) => data.regions).catch(() => [] as { name: string; tariff_types: string[] }[]);
  const mode = field({ name: 'outlet_mode', label: 'Outlet', buttons: true, options: [{ value: 'LISTED', label: 'Outlet Terdata' }, { value: 'NEW', label: 'Outlet Baru' }], value: 'LISTED' });
  let picked: OutletHit | null = null;
  let confirmNew = false;
  const listed = suggestField<OutletHit>({
    name: 'outlet_search', label: 'Cari Di Daftar Outlet / Merchant', placeholder: 'Ketik Nama Outlet', capitalize: true, minChars: 2,
    search: async (typed) => {
      const { data } = await get<OutletHit[]>('driver/outlets?q=' + encodeURIComponent(typed), { timeoutMs: 8000, retry: false }).catch(async (error: unknown) => {
        if (isUnreachable(error)) return { data: (await cachedUnder<OutletHit>('driver/outlets')).filter((row) => row.name.toLowerCase().includes(typed.trim().toLowerCase())).slice(0, 10) };
        throw error;
      });
      return data.map((row) => ({ label: row.name, data: row, ...(row.address && row.address !== '-' ? { detail: row.address } : {}) }));
    },
    isExact: (typed, item) => item.label.trim().toLowerCase() === typed.trim().toLowerCase(),
    foundText: 'Outlet Ditemukan.', newText: 'Belum Ada Di Daftar. Pilih Outlet Baru Bila Memang Outlet Baru.',
    onMatch: (item) => { picked = item.data; syncPhoto(); regionFor.hidden = Boolean(item.data.region_name); if (item.data.region_name) region.input.value = item.data.region_name; },
    onCleared: () => { picked = null; syncPhoto(); },
  });
  const name = field({ name: 'new_name', label: 'Nama Outlet Baru', maxlength: 160, capitalize: true, hint: OUTLET_NAME_FORMAT_HINT });
  guardOutletName(name);
  // "Simpan lagi" confirms only the name the warning was about.
  name.input.addEventListener('input', () => { confirmNew = false; });
  const address = addressSuggestions(field({ name: 'new_address', label: 'Alamat Outlet Baru', multiline: true, maxlength: 500, capitalize: true }));
  const region = field({ name: 'outlet_region', label: 'Region Outlet', maxlength: 120, capitalize: true, value: order.searchRegion ?? '', hint: 'Ongkir Dihitung Ulang Dari Region Ini. Boleh Region Mana Pun.' });
  attachRegionCombobox(region, () => regions);
  const newBox = h('div', { class: 'ce-stack', hidden: true }, name.root, address.root);
  const regionFor = h('div', { class: 'ce-stack' }, region.root);
  const gps = h('small', { class: 'ce-hint', role: 'status' }, 'Membaca Lokasi...');
  let position: Position | null = null;
  const readGps = async (): Promise<void> => {
    try { position = await readPosition(); gps.textContent = 'Lokasi Terbaca, Akurasi ±' + position.accuracy_m + ' m.'; }
    catch (error) { position = null; gps.textContent = error instanceof Error ? error.message : 'Lokasi Tidak Tersedia.'; }
  };
  void readGps();
  const photo = cameraField({ label: 'Foto Tampak Depan Outlet', hint: 'Dibutuhkan Untuk Outlet Baru Atau Outlet Yang Belum Punya Titik. Ambil Foto Langsung Dari Kamera Di Depan Outlet. Foto Dari Galeri Tidak Diterima.', shutterOutside: true });
  photo.root.hidden = true;
  // The photo is asked for a new outlet, and for a listed outlet that has no point yet (the server needs one of the two to place it).
  const needsPhoto = (): boolean => mode.value() === 'NEW' || Boolean(picked && (picked.latitude === null || picked.latitude === undefined || picked.longitude === null || picked.longitude === undefined));
  let photoOn = false;
  function syncPhoto(): void {
    const want = needsPhoto();
    photo.root.hidden = !want;
    if (want && !photoOn) photo.restart();
    if (!want && photoOn) { photo.stop(); if (photo.shutter) photo.shutter.hidden = true; }
    photoOn = want;
  }
  mode.input.addEventListener('change', () => { const isNew = mode.value() === 'NEW'; syncPhoto(); newBox.hidden = !isNew; listed.root.hidden = isNew; regionFor.hidden = !isNew && Boolean(picked?.region_name); });
  const save = button('Simpan Outlet', { variant: 'primary', icon: 'check', full: true });
  const dialog = openDialog({
    title: 'Tetapkan Outlet', variant: 'sheet', onClose: () => photo.stop(),
    body: [
      keyValues([['Wilayah Pencarian', order.searchRegion ?? '—']]),
      mode.root, listed.root, newBox, regionFor, gps, photo.root,
      h('small', { class: 'ce-hint ce-desc-hide' }, 'Outlet Hanya Bisa Ditetapkan Sekali. Bila Salah, Pakai Ganti Outlet Dengan Alasan Dan Foto. Ongkir Naik Lebih Dari Rp20.000 Menunggu Persetujuan Admin OPS.'),
    ],
    footer: [photo.shutter ?? null, save],
  });
  async function resolveNew(): Promise<OutletHit | null> {
    const body = { name: name.value().trim(), address: address.value().trim(), ...(region.value().trim() ? { region_name: region.value().trim() } : {}) };
    try {
      const { data } = await post<OutletHit>('driver/outlets/resolve', confirmNew ? { ...body, confirm_new: true } : body, { timeoutMs: 15_000 });
      return data;
    } catch (error) {
      if (error instanceof ApiError && error.code === 'OUTLET_SIMILAR') {
        const candidates = ((error.details as { candidates?: Similar[] } | undefined)?.candidates ?? []).slice(0, 3);
        toast('Ada Outlet Bernama Mirip: ' + candidates.map((row) => row.name).join(', ') + '. Pilih Lewat Outlet Terdata, Atau Tekan Simpan Lagi Untuk Tetap Membuat Outlet Baru.', 'info');
        confirmNew = true;
        return null;
      }
      throw error;
    }
  }
  save.addEventListener('click', () => {
    const isNew = mode.value() === 'NEW';
    if (isNew) { name.setError(null); address.setError(null); }
    if (isNew && name.value().trim().length < 2) { name.setError('Isi Nama Outlet.'); return; }
    if (isNew && address.value().trim().length < 5) { address.setError('Isi Alamat Outlet, Minimal 5 Karakter.'); return; }
    if (!isNew && !picked) { listed.setError('Pilih Outlet Dari Daftar.'); return; }
    if (!region.root.closest('[hidden]') && region.value().trim().length < 2 && (isNew || !picked?.region_name)) { region.setError('Isi Region Outlet.'); return; }
    const image = needsPhoto() ? photo.value() : null;
    if (needsPhoto() && !image) { toast('Ambil Foto Tampak Depan Outlet Dari Kamera.', 'error'); return; }
    void withBusy(save, async () => {
      if (!position) await readGps();
      if (!position) { toast('Lokasi Belum Terbaca. Aktifkan GPS Lalu Coba Lagi.', 'error'); return; }
      const outlet = isNew ? await resolveNew() : picked;
      if (!outlet) return;
      await post('driver/orders/' + order.id + '/outlet', {
        outlet_id: outlet.id, ...(region.value().trim() && !outlet.region_name ? { region_name: region.value().trim() } : {}), ...(image ? { photo: image } : {}),
        latitude: position.latitude, longitude: position.longitude, accuracy_m: position.accuracy_m,
      }, { timeoutMs: 30_000 });
      toast('Outlet Ditetapkan. Ongkir Dihitung Ulang.', 'success');
      dialog.close();
      await onDone();
    }, (error) => { toast(error.message, 'error'); });
  });
}
