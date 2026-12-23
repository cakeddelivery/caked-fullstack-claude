import { ApiError, get, patch } from '../ui/api.js';
import { badge, button, field, openDialog, hubHead, toast, withBusy, type Field } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { type AppContext } from '../session.js';

type PersonRow = { id: string; display_name: string; user_type: string; status: string; whatsapp_number?: string | null; email?: string | null };
type Area = { id: string; name: string };
type PersonDetail = {
  id: string; display_name: string; user_type: string; status: string; whatsapp_number: string; email: string | null;
  driver: { nik: string | null; username: string | null; area_id: string; area_name: string; vehicle: { brand_model: string; plate_number: string; manufacture_year: number | null } | null } | null;
};

const ROLE_LABEL: Record<string, string> = { DRIVER: 'Driver', OWNER: 'Owner', OPS_ADMIN: 'Ops Admin', HRD: 'HRD', FINANCE_ADMIN: 'Finance Admin', MERCHANT: 'Merchant', CUSTOMER: 'Customer', DUTY_PHONE: 'HP Cak Ed' };

/**
 * Data Pengguna (Owner decision, 5 Okt 2026): the Owner can change every person's details, drivers included. Role and
 * access changes stay on the governed path below this page. Saving needs the PIN of the Owner (see api.ts).
 */
export function renderOwnerPeople(host: HTMLElement, _app: AppContext): void {
  let rows: PersonRow[] = [];
  let areas: Area[] = [];
  const search = field({ name: 'q', label: 'Cari Nama', type: 'search', placeholder: 'Ketik Kata Kunci…', maxlength: 120 });
  const list = h('div', { class: 'ce-stack' }, h('p', { class: 'ce-muted ce-keep' }, 'Memuat Daftar Pengguna…'));

  function paint(): void {
    const term = search.value().trim().toLowerCase();
    const shown = rows.filter((row) => !term || row.display_name.toLowerCase().includes(term));
    if (!shown.length) { mount(list, h('p', { class: 'ce-muted ce-keep' }, rows.length ? 'Tidak Ada Pengguna Dengan Nama Itu.' : 'Belum Ada Pengguna.')); return; }
    mount(list, shown.map((row) => h('button', { type: 'button', class: 'ce-list-item ce-tappable-row', onClick: () => { void openEdit(row.id); } },
      h('div', null, h('strong', null, row.display_name), h('small', null, (ROLE_LABEL[row.user_type] ?? row.user_type) + ' · ' + (row.status === 'ACTIVE' ? 'aktif' : 'nonaktif'))),
      badge(row.status === 'ACTIVE' ? 'Aktif' : 'Nonaktif', row.status === 'ACTIVE' ? 'success' : 'neutral'))));
  }

  async function load(): Promise<void> {
    try {
      const { data } = await get<PersonRow[]>('owner/users?limit=50');
      rows = data;
      paint();
    } catch (error) {
      mount(list, h('p', { class: 'ce-inline-notice ce-inline-notice-danger' }, error instanceof Error ? error.message : 'Daftar Pengguna Belum Dapat Dimuat.'));
    }
  }

  async function openEdit(userId: string): Promise<void> {
    let person: PersonDetail;
    try {
      ({ data: person } = await get<PersonDetail>('owner/people/' + encodeURIComponent(userId)));
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Data Pengguna Belum Dapat Dibuka.', 'error');
      return;
    }
    const name = field({ name: 'display_name', label: 'Nama Lengkap', required: true, maxlength: 120, value: person.display_name });
    const phone = field({ name: 'whatsapp_number', label: 'Nomor WhatsApp', type: 'tel', required: true, maxlength: 30, value: person.whatsapp_number });
    const email = field({ name: 'email', label: 'Email (Untuk Masuk Dengan Google)', type: 'email', maxlength: 200, value: person.email ?? '' });
    const fields: Field[] = [name, phone, email];
    let nik: Field | null = null; let username: Field | null = null; let areaSelect: Field | null = null; let brand: Field | null = null; let plate: Field | null = null; let year: Field | null = null;
    if (person.driver) {
      nik = field({ name: 'nik', label: 'NIK (16 Digit)', inputmode: 'numeric', maxlength: 16, minlength: 16, value: person.driver.nik ?? '' });
      username = field({ name: 'username', label: 'Username (Nama Panggilan Di Peta)', maxlength: 30, hint: 'Huruf, Angka, Titik, Atau Garis Bawah. Kosongkan Untuk Memakai Nama Lengkap.', value: person.driver.username ?? '' });
      areaSelect = field({ name: 'area_id', label: 'Area Driver', options: areas.map((area) => ({ value: area.id, label: area.name })), value: person.driver.area_id });
      brand = field({ name: 'brand_model', label: 'Merek Dan Model Kendaraan', maxlength: 120, value: person.driver.vehicle?.brand_model ?? '' });
      plate = field({ name: 'plate_number', label: 'Nomor Polisi', maxlength: 20, value: person.driver.vehicle?.plate_number ?? '' });
      year = field({ name: 'manufacture_year', label: 'Tahun Pembuatan', type: 'number', inputmode: 'numeric', min: 1990, max: 2100, value: String(person.driver.vehicle?.manufacture_year ?? '') });
      fields.push(nik, username, areaSelect, brand, plate, year);
    }
    const save = button('Simpan Perubahan', { variant: 'primary', icon: 'check', full: true });
    const dialog = openDialog({
      title: person.display_name, variant: 'drawer',
      body: [
        h('p', { class: 'ce-muted ce-keep' }, (ROLE_LABEL[person.user_type] ?? person.user_type) + ' · Peran Dan Akses Tidak Diubah Di Sini.'),
        ...fields.map((item) => item.root),
      ],
      footer: save,
    });
    save.addEventListener('click', () => {
      const payload: Record<string, unknown> = {};
      if (name.value().trim() !== person.display_name) payload.display_name = name.value().trim();
      if (phone.value().trim() !== person.whatsapp_number) payload.whatsapp_number = phone.value().trim();
      if (email.value().trim() !== (person.email ?? '')) payload.email = email.value().trim() || undefined;
      if (person.driver && nik && username && areaSelect && brand && plate && year) {
        const driver: Record<string, unknown> = {};
        if (nik.value().trim() !== (person.driver.nik ?? '')) driver.nik = nik.value().trim();
        if (username.value().trim() !== (person.driver.username ?? '')) driver.username = username.value().trim() || null;
        if (areaSelect.value() !== person.driver.area_id) driver.area_id = areaSelect.value();
        const vehicleChanged = brand.value().trim() !== (person.driver.vehicle?.brand_model ?? '') || plate.value().trim() !== (person.driver.vehicle?.plate_number ?? '') || (year.value() || '') !== String(person.driver.vehicle?.manufacture_year ?? '');
        if (vehicleChanged && brand.value().trim() && plate.value().trim()) driver.vehicle = { brand_model: brand.value().trim(), plate_number: plate.value().trim(), ...(year.value() ? { manufacture_year: Number(year.value()) } : {}) };
        if (Object.keys(driver).length) payload.driver = driver;
      }
      if (!Object.keys(payload).length) { toast('Tidak Ada Yang Diubah.', 'info'); return; }
      void withBusy(save, async () => {
        try {
          await patch('owner/people/' + encodeURIComponent(person.id), payload);
          dialog.close();
          toast('Data Pengguna Diperbarui.', 'success');
          await load();
        } catch (error) {
          const message = error instanceof ApiError || error instanceof Error ? error.message : 'Perubahan Belum Tersimpan.';
          toast(message, 'error');
        }
      });
    });
  }

  search.input.addEventListener('input', paint);
  mount(host, h('div', { class: 'ce-stack' }, hubHead('Ubah Data Akun, Driver, Dan Kendaraan. Peran Dan Akses Diatur Di Bagian Bawah.'), search.root, list));
  void get<Area[]>('admin/areas').then(({ data }) => { areas = data; }, () => undefined);
  void load();
}
