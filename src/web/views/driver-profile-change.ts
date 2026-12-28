import { ApiError, post } from '../ui/api.js';
import { field, formDialog, type Field } from '../ui/components.js';
import { photoField } from './register.js';
import { withRegionList } from '../ui/outlet-point-tools.js';

export type ProfileForChange = {
  email: string | null; address_text: string | null; region_name: string | null; bank_name: string | null; bank_account_masked: string | null;
  documents: { type: string; expires_on: string | null }[];
  vehicles: { brand_model: string; plate_number: string; manufacture_year: number | null }[];
};

/** Every self-service edit becomes a request; nothing changes until an admin approves it. */
export function openProfileChange(profile: ProfileForChange, onDone: () => void): void {
  const vehicle = profile.vehicles[0];
  const doc = (type: string) => profile.documents.find((item) => item.type === type);
  const docHint = (type: string, label: string) => doc(type) ? 'Foto ' + label + ' Saat Ini Sudah Tersimpan. Unggah Hanya Bila Diperbarui.' : 'Unggah Bila ' + label + ' diperbarui.';
  const email = field({ name: 'email', label: 'Email', type: 'email', maxlength: 160, value: profile.email ?? '', autocomplete: 'email' });
  const address = field({ name: 'address_text', label: 'Alamat', multiline: true, maxlength: 500, value: profile.address_text ?? '', capitalize: true });
  const region = field({ name: 'region_name', label: 'Wilayah', maxlength: 120, value: profile.region_name ?? '', capitalize: true });
  withRegionList(region);
  const bankName = field({ name: 'bank_name', label: 'Nama Bank', maxlength: 80, value: profile.bank_name ?? '', hint: 'Isi Nama Bank Dan Nomor Rekening Bersamaan Bila Ingin Mengganti Rekening.', capitalize: true, quickMode: 'set', quick: ['BCA', 'BRI', 'BNI', 'Mandiri', 'BSI', 'DANA'] });
  const bankNumber = field({ name: 'bank_account_number', label: 'Nomor Rekening Baru', inputmode: 'numeric', maxlength: 30, placeholder: 'Kosongkan Bila Tidak Diganti', hint: profile.bank_account_masked ? 'Rekening Saat Ini: ' + (profile.bank_name ?? '') + ' ' + profile.bank_account_masked + '. Isi hanya bila diganti.' : '' });
  const brand = field({ name: 'vehicle_brand_model', label: 'Merk / Tipe Motor', maxlength: 120, value: vehicle?.brand_model ?? '', capitalize: true, quickMode: 'set', quick: ['Honda Beat', 'Honda Vario', 'Honda Scoopy', 'Yamaha Mio', 'Yamaha NMAX'] });
  const plate = field({ name: 'plate_number', label: 'Nomor Plat', maxlength: 12, value: vehicle?.plate_number ?? '' });
  plate.input.addEventListener('blur', () => { plate.input.value = plate.input.value.toUpperCase().replace(/\s+/g, ' ').trim(); });
  const year = field({ name: 'vehicle_year', label: 'Tahun Pembuatan', type: 'number', inputmode: 'numeric', min: 1990, value: vehicle?.manufacture_year ? String(vehicle.manufacture_year) : '' });
  const simPhoto = photoField('sim_photo', 'Foto SIM Baru', { hint: docHint('SIM', 'SIM') });
  const simDate = field({ name: 'sim_expires_on', label: 'SIM Berlaku Sampai', type: 'date', value: doc('SIM')?.expires_on ?? '' });
  const stnkPhoto = photoField('stnk_photo', 'Foto STNK Baru', { hint: docHint('STNK', 'STNK') });
  const stnkDate = field({ name: 'stnk_expires_on', label: 'STNK Berlaku Sampai', type: 'date', value: doc('STNK')?.expires_on ?? '' });
  const motorPhoto = photoField('vehicle_photo', 'Foto Motor Baru', { hint: 'Opsional.' });
  const key = crypto.randomUUID();
  const fields: Field[] = [email, address, region, bankName, bankNumber, brand, plate, year, simPhoto, simDate, stnkPhoto, stnkDate, motorPhoto];

  formDialog({
    title: 'Ajukan Perubahan Data', fields, submitLabel: 'Kirim Ke Admin', successMessage: 'Permintaan Terkirim. Data Berubah Setelah Admin Memverifikasi.',
    about: 'Hanya Isian Yang Anda Ubah Yang Dikirim. Data Lama Tetap Berlaku Sampai Admin Menyetujui.',
    onSubmit: async () => {
      const body: Record<string, string | number> = {};
      const changed = (item: Field, current: string | null | undefined, name: string) => { if (item.value() && item.value() !== (current ?? '')) body[name] = item.value(); };
      changed(email, profile.email, 'email'); changed(address, profile.address_text, 'address_text'); changed(region, profile.region_name, 'region_name');
      if (bankNumber.value()) { body.bank_account_number = bankNumber.value(); body.bank_name = bankName.value(); }
      changed(brand, vehicle?.brand_model, 'vehicle_brand_model'); changed(plate, vehicle?.plate_number, 'plate_number');
      if (year.value() && Number(year.value()) !== vehicle?.manufacture_year) body.vehicle_year = Number(year.value());
      for (const [photoItem, name] of [[simPhoto, 'sim_photo'], [stnkPhoto, 'stnk_photo'], [motorPhoto, 'vehicle_photo']] as const) if (photoItem.value()) body[name] = photoItem.value();
      // Dates start filled with the current expiry; they only travel with a new photo, and changing a date alone is explained instead of rejected by the server.
      for (const [photoItem, dateItem, label, type, name] of [[simPhoto, simDate, 'SIM', 'SIM', 'sim_expires_on'], [stnkPhoto, stnkDate, 'STNK', 'STNK', 'stnk_expires_on']] as const) {
        const changedDate = dateItem.value() && dateItem.value() !== (doc(type)?.expires_on ?? '');
        if (changedDate && !photoItem.value()) { photoItem.setError('Unggah Foto ' + label + ' Baru Bersama Masa Berlakunya.'); throw new ApiError('Unggah Foto ' + label + ' Baru Bersama Masa Berlaku Yang Baru.', 400, 'VALIDATION_ERROR'); }
        if (photoItem.value() && dateItem.value()) body[name] = dateItem.value();
      }
      if (!Object.keys(body).length) throw new ApiError('Belum Ada Data Yang Diubah.', 400, 'VALIDATION_ERROR');
      await post('driver/profile-changes', body, { idempotencyKey: key, timeoutMs: 45_000 });
      onDone();
    },
  });
}
