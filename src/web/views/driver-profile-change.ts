import { ApiError, get, post } from '../ui/api.js';
import { badge, button, card, emptyState, field, formDialog, skeleton, type Field, type Tone } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { dateTime } from '../ui/format.js';
import { photoField } from './register.js';

export type ProfileForChange = {
  email: string | null; address_text: string | null; region_name: string | null; bank_name: string | null;
  vehicles: { brand_model: string; plate_number: string; manufacture_year: number | null }[];
};
type Change = { id: string; status: 'PENDING' | 'APPROVED' | 'REJECTED'; categories: { code: string; label: string }[]; submitted_at: string; reviewed_at: string | null; review_note: string | null };

const STATUS: Record<string, { label: string; tone: Tone }> = { PENDING: { label: 'Menunggu verifikasi admin', tone: 'warning' }, APPROVED: { label: 'Disetujui', tone: 'success' }, REJECTED: { label: 'Ditolak', tone: 'danger' } };

/** Every self-service edit becomes a request; nothing changes until an admin approves it. */
export function openProfileChange(profile: ProfileForChange, onDone: () => void): void {
  const vehicle = profile.vehicles[0];
  const email = field({ name: 'email', label: 'Email', type: 'email', maxlength: 160, value: profile.email ?? '', autocomplete: 'email' });
  const address = field({ name: 'address_text', label: 'Alamat', multiline: true, maxlength: 500, value: profile.address_text ?? '', capitalize: true });
  const region = field({ name: 'region_name', label: 'Wilayah', maxlength: 120, value: profile.region_name ?? '', capitalize: true });
  const bankName = field({ name: 'bank_name', label: 'Nama bank', maxlength: 80, value: profile.bank_name ?? '', hint: 'Isi nama bank dan nomor rekening bersamaan bila ingin mengganti rekening.', capitalize: true });
  const bankNumber = field({ name: 'bank_account_number', label: 'Nomor rekening baru', inputmode: 'numeric', maxlength: 30, placeholder: 'Kosongkan bila tidak diganti' });
  const brand = field({ name: 'vehicle_brand_model', label: 'Merk / tipe motor', maxlength: 120, value: vehicle?.brand_model ?? '', capitalize: true });
  const plate = field({ name: 'plate_number', label: 'Nomor plat', maxlength: 12, value: vehicle?.plate_number ?? '' });
  const year = field({ name: 'vehicle_year', label: 'Tahun pembuatan', type: 'number', inputmode: 'numeric', min: 1990, value: vehicle?.manufacture_year ? String(vehicle.manufacture_year) : '' });
  const simPhoto = photoField('sim_photo', 'Foto SIM baru', { hint: 'Unggah bila SIM diperbarui.' });
  const simDate = field({ name: 'sim_expires_on', label: 'SIM berlaku sampai', type: 'date' });
  const stnkPhoto = photoField('stnk_photo', 'Foto STNK baru', { hint: 'Unggah bila STNK diperbarui.' });
  const stnkDate = field({ name: 'stnk_expires_on', label: 'STNK berlaku sampai', type: 'date' });
  const selfie = photoField('selfie_photo', 'Foto selfie baru', { hint: 'Opsional.', camera: true });
  const motorPhoto = photoField('vehicle_photo', 'Foto motor baru', { hint: 'Opsional.' });
  const key = crypto.randomUUID();
  const fields: Field[] = [email, address, region, bankName, bankNumber, brand, plate, year, simPhoto, simDate, stnkPhoto, stnkDate, selfie, motorPhoto];

  formDialog({
    title: 'Ajukan perubahan data', fields, submitLabel: 'Kirim ke admin', successMessage: 'Permintaan terkirim. Data berubah setelah admin memverifikasi.',
    intro: 'Hanya isian yang Anda ubah yang dikirim. Data lama tetap berlaku sampai admin menyetujui.',
    onSubmit: async () => {
      const body: Record<string, string | number> = {};
      const changed = (item: Field, current: string | null | undefined, name: string) => { if (item.value() && item.value() !== (current ?? '')) body[name] = item.value(); };
      changed(email, profile.email, 'email'); changed(address, profile.address_text, 'address_text'); changed(region, profile.region_name, 'region_name');
      if (bankNumber.value()) { body.bank_account_number = bankNumber.value(); body.bank_name = bankName.value(); }
      changed(brand, vehicle?.brand_model, 'vehicle_brand_model'); changed(plate, vehicle?.plate_number, 'plate_number');
      if (year.value() && Number(year.value()) !== vehicle?.manufacture_year) body.vehicle_year = Number(year.value());
      for (const [photoItem, name] of [[simPhoto, 'sim_photo'], [stnkPhoto, 'stnk_photo'], [selfie, 'selfie_photo'], [motorPhoto, 'vehicle_photo']] as const) if (photoItem.value()) body[name] = photoItem.value();
      if (simDate.value()) body.sim_expires_on = simDate.value();
      if (stnkDate.value()) body.stnk_expires_on = stnkDate.value();
      if (!Object.keys(body).length) throw new ApiError('Belum ada data yang diubah.', 400, 'VALIDATION_ERROR');
      await post('driver/profile-changes', body, { idempotencyKey: key, timeoutMs: 45_000 });
      onDone();
    },
  });
}

/** Pending request banner plus history, shown on the profile screen. */
export function changeRequestsCard(profile: ProfileForChange, onChanged: () => void): HTMLElement {
  const body = h('div', { class: 'ce-stack' }, skeleton(2));
  const container = card('Perubahan data', body, { collapsible: true });
  void (async () => {
    try {
      const { data } = await get<Change[]>('driver/profile-changes?limit=5');
      const pending = data.find((item) => item.status === 'PENDING');
      mount(body,
        pending ? h('div', { class: 'ce-inline-notice', role: 'status' }, 'Permintaan perubahan (' + pending.categories.map((item) => item.label).join(', ') + ') sedang diverifikasi admin.') : button('Ajukan perubahan data', { variant: 'primary', icon: 'sliders', full: true, onClick: () => openProfileChange(profile, onChanged) }),
        data.length ? h('div', { class: 'ce-list' }, data.map((item) => {
          const status = STATUS[item.status]!;
          return h('article', { class: 'ce-list-item' }, h('div', null, h('strong', null, item.categories.map((category) => category.label).join(', ')), h('small', null, dateTime(item.submitted_at)), item.review_note ? h('small', null, 'Catatan admin: ' + item.review_note) : null, badge(status.label, status.tone)));
        })) : emptyState('file', 'Belum ada permintaan', 'Data Anda diubah lewat verifikasi admin agar tetap akurat.'),
      );
    } catch (error) { mount(body, h('p', { class: 'ce-muted' }, error instanceof Error ? error.message : 'Riwayat tidak dapat dimuat.')); }
  })();
  return container;
}
