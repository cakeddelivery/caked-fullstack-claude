import type { AppContext } from '../session.js';
import { get, post, type ApiError } from '../ui/api.js';
import { backHead, badge, button, card, clearIssues, emptyState, errorState, field, friendlyError, showIssues, skeleton, toast, type Tone, withBusy } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { authImage } from '../ui/files.js';
import { dateTime, rupiah } from '../ui/format.js';
import { icon } from '../ui/icons.js';
import { attachRegionCombobox, type RegionOption } from '../ui/region-combobox.js';
import { halfHourOptions } from '../ui/time-options.js';
import { readPosition } from './attendance-dialog.js';
import { photoField } from './register.js';
import { OUTLET_NAME_FORMAT_HINT } from '../ui/outlet-name.js';

type Me = { enabled: boolean; fee_amount: number; counts: { SUBMITTED: number; APPROVED: number; REJECTED: number } };
type Submission = {
  id: string; name: string; service_family: 'FOOD' | 'SHOP'; address: string; region_name: string; latitude: number; longitude: number; whatsapp_number: string | null; owner_whatsapp: string | null; open_time: string | null; close_time: string | null;
  front_photo_file_id: string; menu_photo_file_id: string | null; status: 'SUBMITTED' | 'APPROVED' | 'REJECTED'; fee_amount: number; review_note: string | null; submitted_at: string;
};

export const SUBMISSION_STATUS: Record<Submission['status'], { label: string; tone: Tone }> = {
  SUBMITTED: { label: 'Menunggu Persetujuan', tone: 'warning' }, APPROVED: { label: 'Disetujui', tone: 'success' }, REJECTED: { label: 'Ditolak', tone: 'danger' },
};
export const FAMILY_LABEL: Record<Submission['service_family'], string> = { FOOD: 'Ed Food', SHOP: 'Ed Shop' };

/**
 * Owner, 21 Okt 2026 (poin 23): collect data outlet Food and Shop. Only drivers an Admin designated can open this; the
 * fee they earn per outlet is credited to their saldo once an Admin approves the data.
 */
export function renderDriverCollect(host: HTMLElement, _app: AppContext, navigate: (path: string) => void): void {
  const head = (): HTMLElement => backHead('Collect Data Outlet', () => navigate('/beranda'));
  mount(host, h('div', { class: 'ce-stack' }, head(), skeleton(5)));

  async function load(): Promise<void> {
    try {
      const { data: me } = await get<Me>('driver/collector');
      if (!me.enabled) {
        mount(host, h('div', { class: 'ce-stack' }, head(), emptyState('shield', 'Belum Ditunjuk Sebagai Collector', 'Hubungi Admin Jika Anda Ingin Membantu Mengumpulkan Data Outlet.')));
        return;
      }
      const [{ data: list }, regions] = await Promise.all([get<Submission[]>('driver/collector/outlets?limit=30'), get<RegionOption[]>('driver/order-regions').catch(() => null)]);
      draw(me, list, regions?.data ?? []);
    } catch (error) {
      mount(host, errorState(error instanceof Error ? error.message : 'Collect Data Tidak Dapat Dimuat.', () => renderDriverCollect(host, _app, navigate)));
    }
  }

  function draw(me: Me, list: Submission[], regions: RegionOption[]): void {
    const idempotencyKey = { value: crypto.randomUUID() };
    let position: { latitude: number; longitude: number } | null = null;
    const f = {
      name: field({ name: 'name', label: 'Nama Outlet / Toko', hint: OUTLET_NAME_FORMAT_HINT, required: true, maxlength: 120, capitalize: true }),
      service_family: field({ name: 'service_family', label: 'Jenis Outlet', required: true, buttons: true, options: [{ value: 'FOOD', label: 'Ed Food' }, { value: 'SHOP', label: 'Ed Shop' }] }),
      address: field({ name: 'address', label: 'Alamat Lengkap', required: true, multiline: true, maxlength: 500, capitalize: true }),
      region_name: field({ name: 'region_name', label: 'Region Ongkir', required: true, maxlength: 120, capitalize: true, hint: 'Ketik Atau Pilih Dari Daftar Region Ongkir.' }),
      whatsapp_number: field({ name: 'whatsapp_number', label: 'Nomor WhatsApp Outlet / Toko (Opsional)', type: 'tel', inputmode: 'tel', maxlength: 24, placeholder: '08xxxxxxxxxx', hint: 'Untuk Menerima Pesanan Dari Driver.' }),
      owner_whatsapp: field({ name: 'owner_whatsapp', label: 'Nomor WhatsApp Penanggung Jawab / Pemilik (Opsional)', type: 'tel', inputmode: 'tel', maxlength: 24, placeholder: '08xxxxxxxxxx', hint: 'Data Cadangan Bila Pemilik Nanti Ingin Bergabung.' }),
      open_time: field({ name: 'open_time', label: 'Jam Buka (WIB)', required: true, options: halfHourOptions(), placeholder: 'Pilih Jam Buka', hint: 'Pilih Jam Dan Menit (Per 30 Menit).' }),
      close_time: field({ name: 'close_time', label: 'Jam Tutup (WIB)', required: true, options: halfHourOptions(), placeholder: 'Pilih Jam Tutup', hint: 'Pilih Jam Dan Menit; 24:00 Untuk Tengah Malam.' }),
    };
    attachRegionCombobox(f.region_name, () => regions);
    // One tap fills both opening and closing time; the dropdowns stay for other hours (Cak Ed, 9 Des 2026).
    const HOURS: readonly (readonly [string, string, string])[] = [['08.00–21.00', '08:00', '21:00'], ['09.00–22.00', '09:00', '22:00'], ['10.00–22.00', '10:00', '22:00'], ['24 Jam', '00:00', '24:00']];
    const hourChips = h('div', { class: 'ce-quick-chips', role: 'group', 'aria-label': 'Pola Jam Buka Dan Tutup' }, HOURS.map(([label, open, close]) => h('button', { type: 'button', class: 'ce-quick-chip', 'aria-pressed': 'false', 'data-open': open, 'data-close': close, onClick: () => {
      for (const [item, value] of [[f.open_time, open], [f.close_time, close]] as const) { item.input.value = value; item.input.dispatchEvent(new Event('input', { bubbles: true })); item.input.dispatchEvent(new Event('change', { bubbles: true })); }
    } }, label)));
    const paintHours = (): void => { for (const chip of Array.from(hourChips.children)) chip.setAttribute('aria-pressed', String((chip as HTMLElement).dataset.open === f.open_time.input.value && (chip as HTMLElement).dataset.close === f.close_time.input.value)); };
    f.open_time.input.addEventListener('change', paintHours); f.close_time.input.addEventListener('change', paintHours);
    const sameOwner = h('div', { class: 'ce-quick-chips' }, h('button', { type: 'button', class: 'ce-quick-chip', 'aria-pressed': 'false', onClick: () => {
      f.owner_whatsapp.input.value = f.whatsapp_number.input.value; f.owner_whatsapp.input.dispatchEvent(new Event('input', { bubbles: true }));
    } }, 'Sama Dengan WA Outlet'));
    const front = photoField('front_photo', 'Foto Tampak Depan', { required: true, hint: 'Foto Bagian Depan Outlet / Toko, Jelas Dan Tidak Buram.' });
    const menu = photoField('menu_photo', 'Foto Menu (Jika Ada)', { hint: 'Kosongkan Bila Outlet Tidak Punya Menu.' });
    const locationText = h('span', null, 'Titik Lokasi Belum Diambil.');
    const locationNote = h('p', { class: 'ce-location', role: 'status' }, icon('pin', { size: 16 }), locationText);
    const locationButton = button('Ambil Titik Lokasi Saat Ini', { icon: 'pin', full: true, onClick: (_event, target) => {
      void withBusy(target, async () => {
        const result = await readPosition();
        position = { latitude: result.latitude, longitude: result.longitude };
        locationText.textContent = 'Titik Lokasi Tersimpan (' + result.latitude.toFixed(5) + ', ' + result.longitude.toFixed(5) + ', Akurasi ±' + result.accuracy_m + ' m).';
      }).catch((error: unknown) => toast(error instanceof Error ? error.message : 'Lokasi Belum Tersedia.', 'error'));
    } });
    const fields = [f.name, f.service_family, f.address, f.region_name, f.whatsapp_number, f.owner_whatsapp, f.open_time, f.close_time, front, menu];

    const submit = button('Kirim Data Outlet', { variant: 'primary', icon: 'check', full: true, onClick: (_event, target) => {
      clearIssues(fields);
      if (!position) { toast('Ambil Titik Lokasi Outlet Terlebih Dahulu. Berdirilah Di Depan Outlet.', 'error'); return; }
      if (!front.value()) { front.setError('Foto Tampak Depan Wajib Diisi.'); return; }
      void withBusy(target, async () => {
        await post('driver/collector/outlets', {
          name: f.name.value(), service_family: f.service_family.value(), address: f.address.value(), region_name: f.region_name.value(),
          ...(f.whatsapp_number.value().trim() ? { whatsapp_number: f.whatsapp_number.value().trim() } : {}),
          ...(f.owner_whatsapp.value().trim() ? { owner_whatsapp: f.owner_whatsapp.value().trim() } : {}),
          open_time: f.open_time.value().trim(), close_time: f.close_time.value().trim(),
          latitude: position!.latitude, longitude: position!.longitude, front_photo: front.value(), ...(menu.value() ? { menu_photo: menu.value() } : {}),
        }, { idempotencyKey: idempotencyKey.value });
        toast('Data Outlet Terkirim. Fee Masuk Saldo Setelah Disetujui Admin.', 'success');
        renderDriverCollect(host, _app, navigate);
      }, (error: ApiError) => { if (!showIssues(fields, error)) toast(friendlyError(error), 'error'); });
    } });

    const form = card('Kirim Data Outlet Baru', h('div', { class: 'ce-stack' }, f.name.root, f.service_family.root, f.address.root, f.region_name.root, hourChips, f.open_time.root, f.close_time.root, f.whatsapp_number.root, f.owner_whatsapp.root, sameOwner, h('div', { class: 'ce-field' }, locationNote, locationButton), front.root, menu.root, submit));
    const summary = card('Fee Anda', [
      h('p', null, 'Setiap Outlet Yang Disetujui Admin Menambah Saldo Anda Sebesar ', h('strong', null, rupiah(me.fee_amount)), '.'),
      h('div', { class: 'ce-badges' }, badge(me.counts.SUBMITTED + ' menunggu', 'warning'), badge(me.counts.APPROVED + ' disetujui', 'success'), badge(me.counts.REJECTED + ' ditolak', 'danger')),
    ]);
    const history = card('Riwayat Kiriman', list.length
      ? h('div', { class: 'ce-list' }, list.map((item) => {
        const status = SUBMISSION_STATUS[item.status];
        return h('article', { class: 'ce-list-item' },
          h('div', null, h('strong', null, item.name), h('small', null, FAMILY_LABEL[item.service_family] + ' · ' + item.region_name), item.open_time && item.close_time ? h('small', null, 'Buka ' + item.open_time + ' – ' + item.close_time + ' WIB') : null,
            h('small', null, dateTime(item.submitted_at)),
            item.review_note ? h('small', null, 'Catatan Admin: ' + item.review_note) : null, badge(status.label, status.tone),
            h('div', { class: 'ce-doc-grid' }, authImage(item.front_photo_file_id, 'Tampak Depan ' + item.name), item.menu_photo_file_id ? authImage(item.menu_photo_file_id, 'Menu ' + item.name) : null)),
          h('strong', { class: 'ce-money' }, item.status === 'REJECTED' ? '—' : rupiah(item.fee_amount)));
      }))
      : emptyState('file', 'Belum Ada Kiriman', 'Data Outlet Yang Anda Kirim Akan Tampil Di Sini.'));

    mount(host, h('div', { class: 'ce-stack' }, head(), summary, form, history));
  }

  void load();
}

