import type { AppContext } from '../session.js';
import { ApiError, get, patch, post, put } from '../ui/api.js';
import { badge, button, emptyState, errorState, field, formDialog, openDialog, skeleton, toast, withBusy, type Field } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';

type Branch = { id: string; name: string; address: string; latitude: number | null; longitude: number | null; operating_status: 'OPEN' | 'CLOSED'; verification_status: 'PENDING' | 'VERIFIED' | 'REJECTED'; opens_at: string | null; closes_at: string | null };
type DayHours = { day_of_week: number; opens_at: string; closes_at: string };
const DAY_LABEL = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];

const withValue = (item: Field, value: string): Field => { item.input.value = value; return item; };

/** Owner decision, 27 Sep 2026: an opt-in per-day-of-week override of the branch's single daily schedule above —
 * a day left unchecked here just keeps using that single opens_at/closes_at, exactly as before. */
function openWeeklyHours(branch: Branch, onSaved: () => void): void {
  const body = h('div', { class: 'ce-stack' }, skeleton(2));
  const submit = button('Simpan jadwal', { variant: 'primary', icon: 'check', full: true });
  const dialog = openDialog({ title: 'Jadwal Mingguan · ' + branch.name, variant: 'sheet', body, footer: submit });
  const rows: { checkbox: HTMLInputElement; opens: Field; closes: Field }[] = [];

  void get<DayHours[]>('merchant/branches/' + branch.id + '/hours').then(({ data }) => {
    const byDay = new Map(data.map((row) => [row.day_of_week, row]));
    mount(body,
      h('p', { class: 'ce-muted' }, 'Centang hari yang jamnya berbeda dari jadwal harian di atas (' + (branch.opens_at ?? '—') + '–' + (branch.closes_at ?? '—') + '). Hari yang tidak dicentang tetap memakai jadwal harian itu.'),
      DAY_LABEL.map((label, day) => {
        const existing = byDay.get(day);
        const checkbox = h('input', { type: 'checkbox', checked: Boolean(existing) });
        const opens = field({ name: 'opens_' + day, label: 'Buka', type: 'time', value: existing?.opens_at ?? '08:00' });
        const closes = field({ name: 'closes_' + day, label: 'Tutup', type: 'time', value: existing?.closes_at ?? '20:00' });
        opens.root.hidden = closes.root.hidden = !existing;
        checkbox.addEventListener('change', () => { opens.root.hidden = closes.root.hidden = !checkbox.checked; });
        rows.push({ checkbox, opens, closes });
        return h('div', { class: 'ce-list-item' }, h('label', { class: 'ce-qty-stepper' }, checkbox, h('span', null, label)), h('div', { class: 'ce-row' }, opens.root, closes.root));
      }));
  }, (error: unknown) => mount(body, errorState(error instanceof Error ? error.message : 'Jadwal tidak dapat dimuat.')));

  submit.addEventListener('click', () => {
    void withBusy(submit, async () => {
      const hours = rows.map((row, day) => ({ checked: row.checkbox.checked, day_of_week: day, opens_at: row.opens.value(), closes_at: row.closes.value() })).filter((row) => row.checked);
      await put('merchant/branches/' + branch.id + '/hours', { hours: hours.map(({ day_of_week, opens_at, closes_at }) => ({ day_of_week, opens_at, closes_at })) });
      toast('Jadwal mingguan disimpan.', 'success');
      dialog.close();
      onSaved();
    });
  });
}

function openBranch(branch: Branch | null, onSaved: () => void): void {
  const name = field({ name: 'name', label: 'Nama cabang', required: true, maxlength: 120, value: branch?.name ?? '', capitalize: true });
  const address = field({ name: 'address', label: 'Alamat', required: true, multiline: true, maxlength: 500, value: branch?.address ?? '', capitalize: true });
  const opensAt = field({ name: 'opens_at', label: 'Jam buka', type: 'time', value: branch?.opens_at ?? '', hint: 'Kosongkan bila tidak ingin dijadwalkan otomatis.' });
  const closesAt = field({ name: 'closes_at', label: 'Jam tutup', type: 'time', value: branch?.closes_at ?? '' });
  const fields = branch
    ? [name, address, opensAt, closesAt, withValue(field({ name: 'operating_status', label: 'Status buka sementara', buttons: true, options: [{ value: 'OPEN', label: 'Buka' }, { value: 'CLOSED', label: 'Tutup' }] }), branch.operating_status)]
    : [name, address, opensAt, closesAt];
  formDialog({
    title: branch ? 'Ubah cabang' : 'Tambah cabang', fields, submitLabel: 'Simpan', successMessage: 'Cabang disimpan.',
    intro: 'Jam buka/tutup dipakai otomatis untuk menutup pesanan Marketplace di luar jam tersebut. Status "Tutup sementara" terpisah, untuk libur atau tutup mendadak.',
    onSubmit: async () => {
      const body: Record<string, string | null> = { name: name.value(), address: address.value() };
      if (branch) { body.opens_at = opensAt.value() || null; body.closes_at = closesAt.value() || null; }
      else { if (opensAt.value()) body.opens_at = opensAt.value(); if (closesAt.value()) body.closes_at = closesAt.value(); }
      const statusField = fields[4];
      if (statusField) body.operating_status = statusField.value();
      if (branch) await patch('merchant/branches/' + branch.id, body); else await post('merchant/branches', body);
      onSaved();
    },
  });
}

export function renderMerchantBranches(host: HTMLElement, _app: AppContext): void {
  mount(host, h('div', { class: 'ce-stack' }, skeleton(3)));
  void load();

  async function load(): Promise<void> {
    try {
      const { data } = await get<Branch[]>('merchant/branches');
      const list = h('div', { class: 'ce-list' },
        data.length ? data.map((row) => h('article', { class: 'ce-list-item' },
          h('div', null, h('strong', null, row.name), h('small', null, row.address), row.opens_at && row.closes_at ? h('small', null, 'Jam buka: ' + row.opens_at + '–' + row.closes_at) : null),
          h('div', { class: 'ce-row' }, badge(row.operating_status === 'OPEN' ? 'Buka' : 'Tutup sementara', row.operating_status === 'OPEN' ? 'success' : 'neutral'),
            button('Jadwal', { size: 'sm', icon: 'history', onClick: () => openWeeklyHours(row, load) }),
            button('Ubah', { size: 'sm', icon: 'sliders', onClick: () => openBranch(row, load) })),
        )) : emptyState('pin', 'Belum ada cabang', 'Tambah cabang pertama supaya bisa mulai isi produk.'));
      mount(host, h('div', { class: 'ce-stack' },
        h('h1', { class: 'ce-page-title' }, 'Cabang'),
        button('Tambah cabang', { variant: 'primary', icon: 'plus', full: true, onClick: () => openBranch(null, load) }),
        list,
      ));
    } catch (error) {
      if (error instanceof ApiError && error.code === 'FORBIDDEN') { mount(host, emptyState('shield', 'Lengkapi profil dulu', 'Buat profil usaha di menu Profil sebelum menambah cabang.')); return; }
      mount(host, errorState(error instanceof Error ? error.message : 'Cabang tidak dapat dimuat.', load));
    }
  }
}
