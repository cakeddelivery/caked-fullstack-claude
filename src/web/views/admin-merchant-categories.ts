import { del, get, patch, post } from '../ui/api.js';
import { badge, button, confirmDialog, emptyState, field, openDialog, toast, withBusy } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';

type Category = { id: string; merchant_type: 'FOOD' | 'SHOP'; name: string; status: 'ACTIVE' | 'INACTIVE'; sort_order: number };

const TYPE_LABEL: Record<string, string> = { FOOD: 'Food (makanan dan minuman)', SHOP: 'Shop (toko dan belanja)' };

/**
 * Kategori usaha Merchant in the master data (Owner, 5 Okt 2026): the Owner adds, renames, reorders, deactivates, and removes
 * categories for Food and Shop. Merchants pick from the active ones at registration.
 */
export function merchantCategoriesTab(panel: HTMLElement, canWrite: boolean): void {
  const list = h('div', { class: 'ce-stack' }, h('p', { class: 'ce-muted' }, 'Memuat kategori…'));
  const add = canWrite ? button('Tambah kategori', { variant: 'primary', icon: 'plus', onClick: () => openEditor(null) }) : null;
  mount(panel, h('div', { class: 'ce-stack' }, h('div', { class: 'ce-row-between' }, h('p', { class: 'ce-muted' }, 'Pilihan kategori yang tampil saat merchant mendaftar.'), add), list));

  async function load(): Promise<void> {
    try {
      const { data } = await get<Category[]>('admin/merchant-categories');
      paint(data);
    } catch (error) {
      mount(list, h('p', { class: 'ce-inline-notice ce-inline-notice-danger' }, error instanceof Error ? error.message : 'Kategori belum dapat dimuat.'));
    }
  }

  function paint(rows: Category[]): void {
    if (!rows.length) { mount(list, emptyState('sliders', 'Belum ada kategori', 'Tambahkan kategori untuk Food dan Shop.')); return; }
    const groups = (['FOOD', 'SHOP'] as const).map((type) => {
      const items = rows.filter((row) => row.merchant_type === type);
      return h('section', { class: 'ce-stack' }, h('h3', null, TYPE_LABEL[type]),
        items.length ? items.map((row) => h('div', { class: 'ce-list-item' },
          h('div', null, h('strong', null, row.name), h('small', null, 'Urutan ' + row.sort_order)),
          h('div', { class: 'ce-actions-row' },
            badge(row.status === 'ACTIVE' ? 'Aktif' : 'Nonaktif', row.status === 'ACTIVE' ? 'success' : 'neutral'),
            canWrite ? button('Ubah', { variant: 'ghost', size: 'sm', onClick: () => openEditor(row) }) : null))) : h('p', { class: 'ce-muted' }, 'Belum ada kategori.'));
    });
    mount(list, groups);
  }

  function openEditor(current: Category | null): void {
    const name = field({ name: 'name', label: 'Nama kategori', required: true, maxlength: 80, capitalize: true, value: current?.name ?? '' });
    const type = field({ name: 'merchant_type', label: 'Jenis usaha', required: true, buttons: true, options: [{ value: 'FOOD', label: 'Food' }, { value: 'SHOP', label: 'Shop' }], value: current?.merchant_type ?? 'FOOD' });
    const order = field({ name: 'sort_order', label: 'Urutan tampil', type: 'number', inputmode: 'numeric', min: 0, max: 999, value: String(current?.sort_order ?? 99) });
    const status = field({ name: 'status', label: 'Status', buttons: true, options: [{ value: 'ACTIVE', label: 'Aktif' }, { value: 'INACTIVE', label: 'Nonaktif' }], value: current?.status ?? 'ACTIVE' });
    const save = button(current ? 'Simpan perubahan' : 'Tambah kategori', { variant: 'primary', icon: 'check', full: true });
    const removeButton = current ? button('Hapus kategori', { variant: 'danger', icon: 'cross', full: true }) : null;
    const body = [name.root, ...(current ? [] : [type.root]), order.root, ...(current ? [status.root] : [])];
    const dialog = openDialog({ title: current ? 'Ubah kategori' : 'Tambah kategori', variant: 'drawer', body: [h('div', { class: 'ce-stack' }, ...body), ...(removeButton ? [removeButton] : [])], footer: save });

    save.addEventListener('click', () => {
      if (!name.value().trim()) { name.setError('Isi nama kategori.'); return; }
      void withBusy(save, async () => {
        try {
          if (current) await patch('admin/merchant-categories/' + current.id, { name: name.value().trim(), sort_order: Number(order.value()) || 0, status: status.value() });
          else await post('admin/merchant-categories', { merchant_type: type.value(), name: name.value().trim(), sort_order: Number(order.value()) || 0 });
          dialog.close();
          toast('Kategori disimpan.', 'success');
          await load();
        } catch (error) {
          toast(error instanceof Error ? error.message : 'Kategori belum tersimpan.', 'error');
        }
      });
    });
    removeButton?.addEventListener('click', () => {
      void (async () => {
        if (!current) return;
        const ok = await confirmDialog('Hapus kategori', 'Kategori "' + current.name + '" tidak lagi ditawarkan di pendaftaran. Merchant yang sudah memakainya tidak berubah.', 'Hapus', true);
        if (!ok) return;
        try { await del('admin/merchant-categories/' + current.id); dialog.close(); toast('Kategori dihapus.', 'success'); await load(); }
        catch (error) { toast(error instanceof Error ? error.message : 'Kategori belum dihapus.', 'error'); }
      })();
    });
    void type;
  }

  void load();
}
