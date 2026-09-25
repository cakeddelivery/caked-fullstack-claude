import type { AppContext } from '../session.js';
import { ApiError, get, patch, post } from '../ui/api.js';
import { badge, button, emptyState, errorState, field, formDialog, skeleton, type Field } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';

type Branch = { id: string; name: string; address: string; latitude: number | null; longitude: number | null; operating_status: 'OPEN' | 'CLOSED'; verification_status: 'PENDING' | 'VERIFIED' | 'REJECTED' };

const withValue = (item: Field, value: string): Field => { item.input.value = value; return item; };

function openBranch(branch: Branch | null, onSaved: () => void): void {
  const name = field({ name: 'name', label: 'Nama cabang', required: true, maxlength: 120, value: branch?.name ?? '', capitalize: true });
  const address = field({ name: 'address', label: 'Alamat', required: true, multiline: true, maxlength: 500, value: branch?.address ?? '', capitalize: true });
  const fields = branch ? [name, address, withValue(field({ name: 'operating_status', label: 'Status buka', buttons: true, options: [{ value: 'OPEN', label: 'Buka' }, { value: 'CLOSED', label: 'Tutup' }] }), branch.operating_status)] : [name, address];
  formDialog({
    title: branch ? 'Ubah cabang' : 'Tambah cabang', fields, submitLabel: 'Simpan', successMessage: 'Cabang disimpan.',
    onSubmit: async () => {
      const body: Record<string, string> = { name: name.value(), address: address.value() };
      const statusField = fields[2];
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
          h('div', null, h('strong', null, row.name), h('small', null, row.address)),
          h('div', { class: 'ce-row' }, badge(row.operating_status === 'OPEN' ? 'Buka' : 'Tutup', row.operating_status === 'OPEN' ? 'success' : 'neutral'), button('Ubah', { size: 'sm', icon: 'sliders', onClick: () => openBranch(row, load) })),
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
