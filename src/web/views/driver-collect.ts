import type { AppContext } from '../session.js';
import { get, post, type ApiError } from '../ui/api.js';
import { badge, button, card, clearIssues, emptyState, errorState, field, friendlyError, showIssues, skeleton, toast, withBusy, type Tone } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { authImage } from '../ui/files.js';
import { dateTime, rupiah } from '../ui/format.js';
import { icon } from '../ui/icons.js';
import { attachRegionCombobox, type RegionOption } from '../ui/region-combobox.js';
import { halfHourOptions } from '../ui/time-options.js';
import { readPosition } from './attendance-dialog.js';
import { photoField } from './register.js';

type Me = { enabled: boolean; fee_amount: number; counts: { SUBMITTED: number; APPROVED: number; REJECTED: number } };
type Submission = {
  id: string; name: string; service_family: 'FOOD' | 'SHOP'; address: string; region_name: string; latitude: number; longitude: number; whatsapp_number: string | null; owner_whatsapp: string | null; open_time: string | null; close_time: string | null;
  front_photo_file_id: string; menu_photo_file_id: string | null; status: 'SUBMITTED' | 'APPROVED' | 'REJECTED'; fee_amount: number; review_note: string | null; submitted_at: string;
};

export const SUBMISSION_STATUS: Record<Submission['status'], { label: string; tone: Tone }> = {
  SUBMITTED: { label: 'Menunggu persetujuan', tone: 'warning' }, APPROVED: { label: 'Disetujui', tone: 'success' }, REJECTED: { label: 'Ditolak', tone: 'danger' },
};
export const FAMILY_LABEL: Record<Submission['service_family'], string> = { FOOD: 'Ed Food', SHOP: 'Ed Shop' };

/**
 * Owner, 21 Okt 2026 (poin 23): collect data outlet Food and Shop. Only drivers an Admin designated can open this; the
 * fee they earn per outlet is credited to their saldo once an Admin approves the data.
 */
export function renderDriverCollect(host: HTMLElement, _app: AppContext, navigate: (path: string) => void): void {
  mount(host, h('div', { class: 'ce-stack' }, skeleton(5)));

  async function load(): Promise<void> {
    try {
      const { data: me } = await get<Me>('driver/collector');
      if (!me.enabled) {
        mount(host, h('div', { class: 'ce-stack' }, emptyState('shield', 'Belum ditunjuk sebagai collector', 'Hubungi Admin jika Anda ingin membantu mengumpulkan data outlet.', button('Kembali ke Beranda', { onClick: () => navigate('/beranda') }))));
        return;
      }
      const [{ data: list }, regions] = await Promise.all([get<Submission[]>('driver/collector/outlets?limit=30'), get<RegionOption[]>('driver/order-regions').catch(() => null)]);
      draw(me, list, regions?.data ?? []);
    } catch (error) {
      mount(host, errorState(error instanceof Error ? error.message : 'Collect data tidak dapat dimuat.', () => renderDriverCollect(host, _app, navigate)));
    }
  }

  function draw(me: Me, list: Submission[], regions: RegionOption[]): void {
    const idempotencyKey = { value: crypto.randomUUID() };
    let position: { latitude: number; longitude: number } | null = null;
    const f = {
      name: field({ name: 'name', label: 'Nama outlet / toko', required: true, maxlength: 120, capitalize: true }),
      service_family: field({ name: 'service_family', label: 'Jenis outlet', required: true, buttons: true, options: [{ value: 'FOOD', label: 'Ed Food' }, { value: 'SHOP', label: 'Ed Shop' }] }),
      address: field({ name: 'address', label: 'Alamat lengkap', required: true, multiline: true, maxlength: 500, capitalize: true }),
      region_name: field({ name: 'region_name', label: 'Region ongkir', required: true, maxlength: 120, capitalize: true, hint: 'Ketik atau pilih dari daftar region ongkir.' }),
      whatsapp_number: field({ name: 'whatsapp_number', label: 'Nomor WhatsApp outlet / toko (opsional)', type: 'tel', inputmode: 'tel', maxlength: 24, placeholder: '08xxxxxxxxxx', hint: 'Untuk menerima pesanan dari driver.' }),
      owner_whatsapp: field({ name: 'owner_whatsapp', label: 'Nomor WhatsApp penanggung jawab / pemilik (opsional)', type: 'tel', inputmode: 'tel', maxlength: 24, placeholder: '08xxxxxxxxxx', hint: 'Data cadangan bila pemilik nanti ingin bergabung.' }),
      open_time: field({ name: 'open_time', label: 'Jam buka (WIB)', required: true, options: halfHourOptions(), placeholder: 'Pilih jam buka', hint: 'Pilih jam dan menit (per 30 menit).' }),
      close_time: field({ name: 'close_time', label: 'Jam tutup (WIB)', required: true, options: halfHourOptions(), placeholder: 'Pilih jam tutup', hint: 'Pilih jam dan menit; 24:00 untuk tengah malam.' }),
    };
    attachRegionCombobox(f.region_name, () => regions);
    const front = photoField('front_photo', 'Foto tampak depan', { required: true, hint: 'Foto bagian depan outlet / toko, jelas dan tidak buram.' });
    const menu = photoField('menu_photo', 'Foto menu (jika ada)', { hint: 'Kosongkan bila outlet tidak punya menu.' });
    const locationText = h('span', null, 'Titik lokasi belum diambil.');
    const locationNote = h('p', { class: 'ce-location', role: 'status' }, icon('pin', { size: 16 }), locationText);
    const locationButton = button('Ambil titik lokasi saat ini', { icon: 'pin', full: true, onClick: (_event, target) => {
      void withBusy(target, async () => {
        const result = await readPosition();
        position = { latitude: result.latitude, longitude: result.longitude };
        locationText.textContent = 'Titik lokasi tersimpan (' + result.latitude.toFixed(5) + ', ' + result.longitude.toFixed(5) + ', akurasi ±' + result.accuracy_m + ' m).';
      }).catch((error: unknown) => toast(error instanceof Error ? error.message : 'Lokasi belum tersedia.', 'error'));
    } });
    const fields = [f.name, f.service_family, f.address, f.region_name, f.whatsapp_number, f.owner_whatsapp, f.open_time, f.close_time, front, menu];

    const submit = button('Kirim data outlet', { variant: 'primary', icon: 'check', full: true, onClick: (_event, target) => {
      clearIssues(fields);
      if (!position) { toast('Ambil titik lokasi outlet terlebih dahulu. Berdirilah di depan outlet.', 'error'); return; }
      if (!front.value()) { front.setError('Foto tampak depan wajib diisi.'); return; }
      void withBusy(target, async () => {
        await post('driver/collector/outlets', {
          name: f.name.value(), service_family: f.service_family.value(), address: f.address.value(), region_name: f.region_name.value(),
          ...(f.whatsapp_number.value().trim() ? { whatsapp_number: f.whatsapp_number.value().trim() } : {}),
          ...(f.owner_whatsapp.value().trim() ? { owner_whatsapp: f.owner_whatsapp.value().trim() } : {}),
          open_time: f.open_time.value().trim(), close_time: f.close_time.value().trim(),
          latitude: position!.latitude, longitude: position!.longitude, front_photo: front.value(), ...(menu.value() ? { menu_photo: menu.value() } : {}),
        }, { idempotencyKey: idempotencyKey.value });
        toast('Data outlet terkirim. Fee masuk saldo setelah disetujui Admin.', 'success');
        renderDriverCollect(host, _app, navigate);
      }, (error: ApiError) => { if (!showIssues(fields, error)) toast(friendlyError(error), 'error'); });
    } });

    const form = card('Kirim data outlet baru', h('div', { class: 'ce-stack' }, f.name.root, f.service_family.root, f.address.root, f.region_name.root, f.open_time.root, f.close_time.root, f.whatsapp_number.root, f.owner_whatsapp.root, h('div', { class: 'ce-field' }, locationNote, locationButton), front.root, menu.root, submit));
    const summary = card('Fee Anda', [
      h('p', null, 'Setiap outlet yang disetujui Admin menambah saldo Anda sebesar ', h('strong', null, rupiah(me.fee_amount)), '.'),
      h('div', { class: 'ce-badges' }, badge(me.counts.SUBMITTED + ' menunggu', 'warning'), badge(me.counts.APPROVED + ' disetujui', 'success'), badge(me.counts.REJECTED + ' ditolak', 'danger')),
    ]);
    const history = card('Riwayat kiriman', list.length
      ? h('div', { class: 'ce-list' }, list.map((item) => {
        const status = SUBMISSION_STATUS[item.status];
        return h('article', { class: 'ce-list-item' },
          h('div', null, h('strong', null, item.name), h('small', null, FAMILY_LABEL[item.service_family] + ' · ' + item.region_name), item.open_time && item.close_time ? h('small', null, 'Buka ' + item.open_time + ' – ' + item.close_time + ' WIB') : null,
            h('small', null, dateTime(item.submitted_at)),
            item.review_note ? h('small', null, 'Catatan Admin: ' + item.review_note) : null, badge(status.label, status.tone),
            h('div', { class: 'ce-doc-grid' }, authImage(item.front_photo_file_id, 'Tampak depan ' + item.name), item.menu_photo_file_id ? authImage(item.menu_photo_file_id, 'Menu ' + item.name) : null)),
          h('strong', { class: 'ce-money' }, item.status === 'REJECTED' ? '—' : rupiah(item.fee_amount)));
      }))
      : emptyState('file', 'Belum ada kiriman', 'Data outlet yang Anda kirim akan tampil di sini.'));

    mount(host, h('div', { class: 'ce-stack' }, button('Beranda', { variant: 'ghost', icon: 'back', onClick: () => navigate('/beranda') }), summary, form, history));
  }

  void load();
}

