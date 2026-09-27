import type { AppContext } from '../session.js';
import { ApiError, get, patch, post } from '../ui/api.js';
import { badge, button, emptyState, errorState, field, formDialog, skeleton, type Field } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';

type Branch = { id: string; name: string; address: string; latitude: number | null; longitude: number | null; operating_status: 'OPEN' | 'CLOSED'; verification_status: 'PENDING' | 'VERIFIED' | 'REJECTED'; opens_at: string | null; closes_at: string | null };

const withValue = (item: Field, value: string): Field => { item.input.value = value; return item; };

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
          h('div', { class: 'ce-row' }, badge(row.operating_status === 'OPEN' ? 'Buka' : 'Tutup sementara', row.operating_status === 'OPEN' ? 'success' : 'neutral'), button('Ubah', { size: 'sm', icon: 'sliders', onClick: () => openBranch(row, load) })),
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
